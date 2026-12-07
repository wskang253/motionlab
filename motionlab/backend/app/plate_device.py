"""Cached plate ONNX sessions, measured GPU selection and whole-video CPU recovery.

The GPU-vs-CPU comparison on the first real frame is saved in the data folder (onnx_device.save_choice, 2026-12-07) and the
next start of the offline app opens only the chosen session."""
from __future__ import annotations

import functools
import logging
import os
from pathlib import Path
import threading

from . import onnx_device

# Bounded CPU pool (no idle spinning). 4 threads (was 2) since 2026-12-07: plate model 45 -> 30 ms a frame on a 4-core i5,
# detections identical on 4 dataset videos; the plate and pose models never run at the same time (one analysis at a time).
THREADS = max(1, min(4, os.cpu_count() or 1))
CPU = "CPUExecutionProvider"
GPU = {"cuda": "CUDAExecutionProvider", "dml": "DmlExecutionProvider"}
log = logging.getLogger(__name__)


class PlateGpuFailed(RuntimeError):
    """The caller must restart tracking on CPU, not mix GPU and CPU frames."""


def configured_device() -> str:
    default = "auto" if onnx_device.auto_enabled() else "cpu"
    device = os.getenv("MOTIONLAB_PLATE_DEVICE", default).strip().lower()
    if device not in ("auto", "cuda", "dml", "cpu"):
        raise ValueError("MOTIONLAB_PLATE_DEVICE must be auto, cuda, dml or cpu")
    return device


class PlateRuntime:
    def __init__(self, path, device, candidates):
        self.path, self.device = path, device
        self.lock = threading.Lock()  # DirectML permits only one Run per session.
        self.reason = None
        self.gpu_ms = self.cpu_ms = None
        self.checked = device != "auto"
        self.sess = None
        gpus = [p for p in candidates if p != CPU]
        self.key = onnx_device.choice_key(path, THREADS, candidates) if device == "auto" and gpus else None
        saved = onnx_device.saved_choice(self.key) if self.key else None
        if saved is not None and saved["provider"] == "CPU":  # measured slower at an earlier start
            self.sess, self.checked = self._cpu(), True
            self.reason, self.gpu_ms, self.cpu_ms = saved.get("reason") or "gpu_not_faster", saved.get("gpu_ms"), saved.get("cpu_ms")
            return
        for provider in candidates:
            if provider == CPU:
                break
            try:
                session = onnx_device._make(path, [provider, CPU], THREADS, allow_spinning=False)
                session.disable_fallback()  # recovery belongs to the whole-video caller
                if provider not in session.get_providers():
                    self.reason = "gpu_initialization_failed"
                    continue
                self.sess = session
                break
            except Exception:
                log.warning("Plate GPU initialization failed; trying another device", exc_info=True)
                self.reason = "gpu_initialization_failed"
        if self.sess is None:
            self.sess = self._cpu()
            self.checked = True
            if device != "cpu" and self.reason is None:
                self.reason = "gpu_unavailable"
        elif saved is not None and onnx_device.label(self.sess.get_providers()) == saved["provider"]:
            self.checked, self.gpu_ms, self.cpu_ms = True, saved.get("gpu_ms"), saved.get("cpu_ms")  # measured faster earlier

    def _cpu(self):
        session = onnx_device._make(self.path, [CPU], THREADS, allow_spinning=False)
        session.disable_fallback()
        return session

    def get_inputs(self):
        return self.sess.get_inputs()

    def get_providers(self):
        return self.sess.get_providers()

    def status(self):
        return dict(requested=self.device, providers=self.get_providers(),
                    fallback_reason=self.reason, gpu_ms=self.gpu_ms, cpu_ms=self.cpu_ms)

    def run(self, outputs, feed):
        with self.lock:
            if not self.checked:
                cpu = self._cpu()
                # Use the first real preprocessed frame; no fabricated analysis output.
                self.cpu_ms = onnx_device._time(cpu, feed)
                try:
                    self.gpu_ms = onnx_device._time(self.sess, feed)
                except Exception:
                    self.sess, self.reason = cpu, "gpu_probe_failed"
                    log.warning("Plate GPU probe failed; using CPU", exc_info=True)
                else:
                    if self.gpu_ms >= self.cpu_ms * .9:
                        self.sess, self.reason = cpu, "gpu_not_faster"
                    else:
                        self.reason = None
                    if self.key:
                        onnx_device.save_choice(self.key, dict(provider=onnx_device.label(self.sess.get_providers()),
                                                               gpu_ms=self.gpu_ms, cpu_ms=self.cpu_ms, reason=self.reason))
                self.checked = True
                log.info("Plate device decision: %s", self.status())
            try:
                return self.sess.run(outputs, feed)
            except Exception as error:
                if self.get_providers()[0] == CPU:
                    raise
                # Cache the failed-device decision, so the next video does not retry it.
                self.sess = self._cpu()
                self.reason = "gpu_runtime_failed"
                log.warning("Plate GPU run failed; restart this video on CPU", exc_info=True)
                raise PlateGpuFailed("Restart plate tracking on CPU") from error


@functools.lru_cache(maxsize=4)
def _cached(path, size, mtime_ns, device, candidates):
    return PlateRuntime(path, device, candidates)


_cache_lock = threading.Lock()


def runtime(path, device="auto", providers=None):
    if device not in ("auto", "cuda", "dml", "cpu"):
        raise ValueError(f"Unknown detector device: {device}")
    import onnxruntime as ort
    available = ort.get_available_providers()
    wanted = ([CPU] if device == "cpu" else [GPU[device], CPU] if device in GPU
              else list(providers) if providers is not None else onnx_device.onnx_providers(available))
    candidates = tuple(p for p in wanted if p in available and p in (*GPU.values(), CPU))
    if CPU not in candidates:
        candidates += (CPU,)
    path = Path(path).resolve()
    stat = path.stat()
    # Serialize cache misses as well: repeated videos reuse the same DirectML session.
    with _cache_lock:
        return _cached(str(path), stat.st_size, stat.st_mtime_ns, device, candidates)
