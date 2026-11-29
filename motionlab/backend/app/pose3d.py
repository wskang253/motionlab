"""Optional real VideoPose3D lifting, COCO17 input -> Human3.6M17 output.

The official model implementation and CC BY-NC license are downloaded together
by scripts/download_models.py --with-3d. No heuristic or zero-depth fallback.

Runtime: the same weights exported to ONNX (scripts/export_videopose3d_onnx.py, max |diff| vs PyTorch recorded in
the manifest) run on ONNX Runtime without importing PyTorch, on the best available provider (CUDA, DirectML, CPU).
If the ONNX file is absent the original PyTorch path is used. POSE3D_BACKEND=onnx|torch|auto (default auto).
"""
from __future__ import annotations
import hashlib
import importlib.util
import json
import os
import threading
import time
import numpy as np
from .inference import MODEL_DIR

H36M_CONNECTIONS = [[0, 1], [1, 2], [2, 3], [0, 4], [4, 5], [5, 6], [0, 7], [7, 8], [8, 9], [9, 10], [8, 11], [11, 12], [12, 13], [8, 14], [14, 15], [15, 16]]
_model = None
_backend = ""
_lock = threading.RLock()
_error: str | None = None
_retry_after = 0.0
_failures = 0
ONNX_NAME = "videopose3d_h36m_243.onnx"
from .onnx_device import PROVIDER_ORDER, onnx_providers  # noqa: E402,F401  (shared device choice; re-exported for tests)


def _sha256(path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _choice() -> str:
    mode = os.getenv("POSE3D_BACKEND", "auto").lower()
    if mode in ("onnx", "torch"):
        return mode
    return "onnx" if (MODEL_DIR / "videopose3d" / ONNX_NAME).is_file() else "torch"


def status() -> tuple[str, str]:
    directory = MODEL_DIR / "videopose3d"
    have = (directory / ONNX_NAME).is_file() if _choice() == "onnx" else (directory / "pretrained_h36m_detectron_coco.bin").is_file()
    if not have:
        return "unavailable", "VideoPose3D 가중치 미설치. 2D 결과만 표시합니다. 설치: download_models.py --with-3d"
    if _error and time.monotonic() < _retry_after:
        return "unavailable", _error
    return "ready", "VideoPose3D 공개 가중치 · Human3.6M 골격 · 골반 기준 카메라 좌표 추정값"


class _OnnxModel:
    """Callable like the torch model on numpy input (1, frames+242, 17, 2) -> (1, frames, 17, 3)."""

    def __init__(self, path):
        from . import onnx_device
        self.session = onnx_device.session(path, threads=max(1, min(4, os.cpu_count() or 1)))
        self.provider = self.session.get_providers()[0]

    def __call__(self, batch: np.ndarray) -> np.ndarray:
        return self.session.run(None, {"keypoints2d": batch})[0]


def _load():
    global _model, _backend
    if _model is not None:
        return _model
    if _choice() == "onnx":
        path = MODEL_DIR / "videopose3d" / ONNX_NAME
        manifest = json.loads((MODEL_DIR / "manifest.json").read_text(encoding="utf-8"))
        expected = manifest["pose3d"]["files"].get(ONNX_NAME, {}).get("sha256")
        if not expected or _sha256(path) != expected:
            raise ValueError(f"VideoPose3D ONNX 파일 해시 불일치 또는 미기록: {ONNX_NAME}")
        _model = _OnnxModel(path)
        _backend = f"ONNX Runtime {_model.provider.replace('ExecutionProvider', '')}"
        return _model
    _model = _load_torch()
    _backend = "PyTorch CPU"
    return _model


def _load_torch():
    import torch
    directory = MODEL_DIR / "videopose3d"
    manifest = json.loads((MODEL_DIR / "manifest.json").read_text(encoding="utf-8"))
    files = manifest["pose3d"]["files"]
    for name in ("model.py", "pretrained_h36m_detectron_coco.bin"):
        path = directory / name
        if hashlib.sha256(path.read_bytes()).hexdigest() != files[name]["sha256"]:
            raise ValueError(f"VideoPose3D 파일 해시 불일치: {name}")
    spec = importlib.util.spec_from_file_location("motionlab_videopose3d_model", directory / "model.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    model = module.TemporalModel(17, 2, 17, [3, 3, 3, 3, 3], causal=False, dropout=.25, channels=1024)
    # Explicit safe allowlist for the numpy RNG state in the official checkpoint.
    reconstruct = np.core.multiarray._reconstruct
    allowed = [(reconstruct, "numpy.core.multiarray._reconstruct"), np.ndarray, np.dtype]
    if hasattr(np, "dtypes"):
        allowed.extend([np.dtypes.UInt32DType, np.dtypes.Float64DType])
    else:
        allowed.extend([type(np.dtype(np.uint32)), type(np.dtype(np.float64))])
    with torch.serialization.safe_globals(allowed):
        checkpoint = torch.load(directory / "pretrained_h36m_detectron_coco.bin", map_location="cpu", weights_only=True)
    model.load_state_dict(checkpoint["model_pos"], strict=True)
    model.eval()
    torch.set_num_threads(min(4, torch.get_num_threads()))

    def run(batch: np.ndarray) -> np.ndarray:
        with torch.inference_mode():
            return model(torch.from_numpy(batch)).cpu().numpy()
    run.torch_module = model  # the export script needs the module itself
    return run


def lift_frames(frames: list[dict], aspect_ratio: float, is_cancelled=lambda: False) -> tuple[str, str]:
    """Mutates valid frames with real predictions; rejects unreliable sequences.

Predictions are relative to the root, camera-space, Human3.6M order (NOT COCO).
Short missing 2D gaps are interpolated on a 25Hz timeline only inside valid
segments, then predictions are sampled back at original media timestamps.
"""
    global _error, _model, _backend, _retry_after, _failures
    state, message = status()
    if state != "ready":
        return state, message
    try:
        with _lock:
            model = _load()
            valid = [i for i, f in enumerate(frames) if len(f["keypoints"]) == 17
                     and np.mean(np.asarray(f["keypoints"])[5:, 2] >= .3) >= .8]
            if len(valid) < 5:
                return "unavailable", "3D 추론을 위한 연속된 신뢰 가능한 관절 좌표가 부족합니다."
            segments: list[list[int]] = []
            for index in valid:
                if not segments or frames[index]["time"] - frames[segments[-1][-1]]["time"] > .35:
                    segments.append([])
                segments[-1].append(index)
            count = 0
            for segment in segments:
                if len(segment) < 5 or is_cancelled():
                    continue
                times = np.asarray([frames[i]["time"] for i in segment])
                poses = np.asarray([frames[i]["keypoints"] for i in segment], dtype=np.float32)[..., :2]
                # Equivalent to official normalize_screen_coordinates(pixelXY,w,h).
                poses[..., 0] = poses[..., 0] * 2 - 1
                poses[..., 1] = (poses[..., 1] * 2 - 1) / aspect_ratio
                grid = np.arange(times[0], times[-1] + .0001, 1 / 25.)
                resampled = np.stack([np.interp(grid, times, poses[:, joint, axis]) for joint in range(17) for axis in range(2)], axis=1).reshape(-1, 17, 2).astype(np.float32)
                padded = np.pad(resampled, ((121, 121), (0, 0), (0, 0)), mode="edge")
                predictions = []
                for offset in range(0, len(grid), 128):
                    if is_cancelled():
                        return "unavailable", "3D 분석이 취소되었습니다."
                    size = min(128, len(grid) - offset)
                    predictions.append(model(np.ascontiguousarray(padded[offset:offset + size + 242][None], dtype=np.float32))[0])
                result = np.concatenate(predictions)
                result = result - result[:, :1, :]  # explicit root-relative representation
                for n, index in enumerate(segment):
                    point = np.stack([np.interp(times[n], grid, result[:, joint, axis]) for joint in range(17) for axis in range(3)]).reshape(17, 3)
                    if np.isfinite(point).all():
                        frames[index]["keypoints3d"] = point.round(6).tolist()
                        count += 1
            if not count:
                return "unavailable", "연속된 관절 추적 구간이 없어 3D 결과를 만들지 않았습니다."
            _error, _retry_after, _failures = None, 0.0, 0
            return "ready", f"VideoPose3D 실제 추론({_backend}) · Human3.6M17 · 골반 기준 카메라 좌표. RTMPose 입력은 학습 당시 Detectron 입력과 달라 정확도가 검증되지 않았습니다."
    except Exception as exc:
        from .errors import public_message
        _error = "VideoPose3D 로드/추론 실패: " + public_message(exc, "3D 모델을 불러오거나 실행하지 못했습니다.")
        _model, _backend = None, ''
        _failures += 1
        # Retry later; every new load still verifies the manifest hashes. No invalid weights are accepted.
        _retry_after = time.monotonic() + min(300, 5 * 2 ** min(_failures - 1, 6))
        for frame in frames:
            frame.pop('keypoints3d', None)
        return "unavailable", _error
