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

Saved choices (2026-12-07): the measurement took about 59 s at every start of the offline app on Intel UHD (and chose the CPU
for every model). Each decision is saved in the data folder (device-choices.json, MOTIONLAB_DATA_DIR) under the model file,
its size and time, the thread count, the candidate providers and the ONNX Runtime version, and the next start opens only the
chosen session. Only a real GPU-vs-CPU comparison is saved; a saved GPU choice that no longer initialises is measured again.
Delete the file to measure again.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import threading
import time

import numpy as np

PROVIDER_ORDER = ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider")
LABELS = {"CUDAExecutionProvider": "CUDA", "DmlExecutionProvider": "DirectML", "CPUExecutionProvider": "CPU"}
_KEEP: list = []                     # DirectML sessions stay alive for the whole process
DECISIONS: dict[str, dict] = {}      # model file name -> {"provider", "gpu_ms", "cpu_ms"} (shown by the helper)
CHOICES_FILE = "device-choices.json"
_choices_lock = threading.Lock()
log = logging.getLogger(__name__)


def auto_enabled() -> bool:
    return os.getenv("MOTIONLAB_ONNX_DEVICE", "cpu").strip().lower() == "auto"


def _choices_path() -> Path | None:
    folder = os.getenv("MOTIONLAB_DATA_DIR", "").strip()
    return Path(folder) / CHOICES_FILE if folder else None


def choice_key(path, threads, candidates) -> str | None:
    """Identifies one measurement: the same model file, thread count, candidate providers and ONNX Runtime. None without a
    data folder (the hosted server, tests) or a readable model file: nothing is saved then."""
    if _choices_path() is None:
        return None
    import onnxruntime as ort
    try:
        stat = Path(path).stat()
    except OSError:
        return None
    return "|".join([Path(path).name, str(stat.st_size), str(stat.st_mtime_ns), str(threads or 0), ",".join(candidates),
                     getattr(ort, "__version__", "?")])


def saved_choice(key: str) -> dict | None:
    """A device decision saved by an earlier start, or None (no data folder, no file, unreadable file)."""
    path = _choices_path()
    if path is None:
        return None
    with _choices_lock:
        try:
            value = json.loads(path.read_text(encoding="utf-8")).get(key)
        except (OSError, ValueError, AttributeError):
            return None
    return value if isinstance(value, dict) and isinstance(value.get("provider"), str) else None


def save_choice(key: str, choice: dict) -> None:
    """Keep a measured decision for the next start; a failed write only means measuring again next time."""
    path = _choices_path()
    if path is None:
        return
    with _choices_lock:
        try:
            try:
                choices = json.loads(path.read_text(encoding="utf-8"))
                choices = choices if isinstance(choices, dict) else {}
            except (OSError, ValueError):
                choices = {}
            choices[key] = choice
            temporary = path.with_name(path.name + ".tmp")
            temporary.write_text(json.dumps(choices, ensure_ascii=False, indent=1), encoding="utf-8")
            os.replace(temporary, path)
        except OSError:
            log.warning("Could not save the device choice; it is measured again at the next start", exc_info=True)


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
    name = os.path.basename(str(path))
    key = None if os.getenv("MOTIONLAB_ONNX_PROVIDERS") else choice_key(path, threads, candidates)  # forced list: no measuring
    saved = saved_choice(key) if key else None
    if saved is not None:
        try:
            if saved["provider"] == "CPU":
                chosen = _make(path, ["CPUExecutionProvider"], threads)
            else:
                chosen = _make(path, candidates, threads)
                if label(chosen.get_providers()) != saved["provider"]:
                    raise RuntimeError("the saved GPU provider did not initialize")
            DECISIONS[name] = {**{k: saved.get(k) for k in ("provider", "gpu_ms", "cpu_ms")}, "saved": True}
            return chosen
        except Exception:  # noqa: BLE001 - driver or hardware changed: measure again below
            log.warning("Saved device choice for %s no longer applies; measuring again", name, exc_info=True)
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
    DECISIONS[name] = {"provider": label(chosen.get_providers()),
                       "gpu_ms": None if gpu_ms == float("inf") else round(gpu_ms, 1),
                       "cpu_ms": round(cpu_ms, 1)}
    if key and gpu_ms != float("inf"):  # only a real comparison is kept; a GPU that failed to start is tried again next time
        save_choice(key, dict(DECISIONS[name]))
    return chosen


def label(active: list[str] | tuple[str, ...]) -> str:
    return LABELS.get(active[0], active[0].replace("ExecutionProvider", "")) if active else "CPU"
