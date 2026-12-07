"""Which hardware ONNX Runtime uses for the person detector, RTMPose and VideoPose3D.

The Azure server keeps the CPU (MOTIONLAB_ONNX_DEVICE unset = cpu), so server results do not change.
The offline launcher sets MOTIONLAB_ONNX_DEVICE=auto. Then, per model file, the best
installed GPU provider (CUDA via onnxruntime-gpu, else DirectML via onnxruntime-directml) is MEASURED against the CPU
at load time and the faster one is kept — a weak integrated GPU can be slower than the CPU (Intel UHD 2026-11-07:
whole analysis 98 s on DirectML vs 62 s on CPU). MOTIONLAB_ONNX_PROVIDERS (comma list) skips the measurement.

Plate sessions use app.plate_device, sharing the session options and timing helpers here.
Plate GPU failures restart the whole video on CPU; old saved results are never recomputed.

DirectML: sessions are never destroyed (destroying one while another is in use crashed the next run with
onnxruntime-directml 1.24.4 on Intel UHD), and the two required session options are set.
"""
from __future__ import annotations

import os
import time

import numpy as np

PROVIDER_ORDER = ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider")
LABELS = {"CUDAExecutionProvider": "CUDA", "DmlExecutionProvider": "DirectML", "CPUExecutionProvider": "CPU"}
_KEEP: list = []                     # DirectML sessions stay alive for the whole process
DECISIONS: dict[str, dict] = {}      # model file name -> {"provider", "gpu_ms", "cpu_ms"} (shown by the helper)


def auto_enabled() -> bool:
    return os.getenv("MOTIONLAB_ONNX_DEVICE", "cpu").strip().lower() == "auto"


def onnx_providers(available: list[str]) -> list[str]:
    wanted = [p.strip() for p in os.getenv("MOTIONLAB_ONNX_PROVIDERS", "").split(",") if p.strip()] or list(PROVIDER_ORDER)
    chosen = [p for p in wanted if p in available]
    return chosen if "CPUExecutionProvider" in chosen else chosen + ["CPUExecutionProvider"]


def providers() -> list[str]:
    """Candidate providers: the auto order on the helper, CPU only on the server."""
    if not auto_enabled():
        return ["CPUExecutionProvider"]
    import onnxruntime as ort
    return onnx_providers(ort.get_available_providers())


def _make(path, chosen: list[str], threads: int | None, *, allow_spinning: bool = True):
    import onnxruntime as ort
    if "CUDAExecutionProvider" in chosen:
        from .gpu_runtime import prepare_cuda
        prepare_cuda()
    options = ort.SessionOptions()
    if threads:
        options.intra_op_num_threads = threads
    if not allow_spinning:
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        options.add_session_config_entry("session.inter_op.allow_spinning", "0")
    if "DmlExecutionProvider" in chosen:
        options.enable_mem_pattern = False
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    created = ort.InferenceSession(str(path), options, providers=chosen)
    if "DmlExecutionProvider" in chosen:
        _KEEP.append(created)
    return created


def _sample(session, frames: int = 370):
    inp = session.get_inputs()[0]
    shape = [d if isinstance(d, int) else (frames if i == 1 else 1) for i, d in enumerate(inp.shape)]
    return {inp.name: np.random.default_rng(0).random(shape, dtype=np.float32)}


def _time(session, feed, runs: int = 3) -> float:
    for _ in range(2):  # warm-up (GPU kernels are compiled on the first runs)
        session.run(None, feed)
    start = time.perf_counter()
    for _ in range(runs):
        session.run(None, feed)
    return (time.perf_counter() - start) / runs * 1000


def session(path, threads: int | None = None):
    """CPU session on the server; on the helper the measured-faster of GPU and CPU (or the forced provider list)."""
    candidates = providers()
    if candidates[0] == "CPUExecutionProvider":
        return _make(path, candidates, threads)
    cpu = _make(path, ["CPUExecutionProvider"], threads)
    try:
        gpu = _make(path, candidates, threads)
        if gpu.get_providers()[0] == "CPUExecutionProvider":
            raise RuntimeError("GPU provider did not initialize")
        if os.getenv("MOTIONLAB_ONNX_PROVIDERS"):
            return gpu
        feed = _sample(cpu)
        gpu_ms, cpu_ms = _time(gpu, feed), _time(cpu, feed)
    except Exception:  # noqa: BLE001 - a GPU that cannot run the model simply is not used
        gpu_ms, cpu_ms = float("inf"), 0.0
    chosen = gpu if gpu_ms < cpu_ms * 0.9 else cpu  # gpu is only used after successful creation/timing
    DECISIONS[os.path.basename(str(path))] = {"provider": label(chosen.get_providers()),
                                              "gpu_ms": None if gpu_ms == float("inf") else round(gpu_ms, 1),
                                              "cpu_ms": round(cpu_ms, 1)}
    return chosen


def label(active: list[str] | tuple[str, ...]) -> str:
    return LABELS.get(active[0], active[0].replace("ExecutionProvider", "")) if active else "CPU"
