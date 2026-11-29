"""Load bundled CUDA libraries without requiring a system CUDA Toolkit."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
import os
import sys

_DLL_HANDLES = []


def bundled_cuda_dir() -> Path | None:
    if not getattr(sys, 'frozen', False):
        return None
    root = Path(getattr(sys, '_MEIPASS', Path(sys.executable).parent / '_internal'))
    path = root / 'cuda'
    return path if path.is_dir() else None


@lru_cache(maxsize=1)
def prepare_cuda() -> None:
    import onnxruntime as ort
    directory = bundled_cuda_dir()
    if directory is not None:
        # Keep the cookie alive: cuDNN also loads engine/NVRTC DLLs lazily during Run.
        if os.name == 'nt':
            _DLL_HANDLES.append(os.add_dll_directory(str(directory)))
        ort.preload_dlls(directory=str(directory))
    elif hasattr(ort, 'preload_dlls'):
        ort.preload_dlls()  # source build: NVIDIA pip distributions or system runtime


def diagnose_cuda(models: Path) -> dict:
    """Explicit hardware probe only; synthetic inputs never become exercise records."""
    import ctypes
    import json
    import tempfile
    import numpy as np
    import onnxruntime as ort
    from .onnx_device import _sample

    report = dict(runtime=ort.__version__, available_providers=ort.get_available_providers(),
                  bundled_cuda=bundled_cuda_dir() is not None, gpu_ready=False,
                  cpu_fallback_available='CPUExecutionProvider' in ort.get_available_providers(), models=[])
    try:
        prepare_cuda()
        driver = ctypes.WinDLL('nvcuda.dll')
        status = driver.cuInit(0)
        if status:
            report['reason'] = f'cuda_driver_error_{status}'
            return report
        count = ctypes.c_int()
        if driver.cuDeviceGetCount(ctypes.byref(count)) or count.value < 1:
            report['reason'] = 'no_cuda_device'
            return report
        name = ctypes.create_string_buffer(256)
        driver.cuDeviceGetName(name, len(name), 0)
        report['gpu_name'] = name.value.decode('utf-8', 'replace')
    except (OSError, AttributeError):
        report['reason'] = 'nvidia_driver_unavailable'
        return report

    names = ['yolox-tiny.onnx', 'rtmpose-m-halpe26.onnx',
             'videopose3d/videopose3d_h36m_243.onnx', 'plate/plate_tiny.onnx']
    for name in names:
        item = dict(model=name, cuda_run=False)
        try:
            with tempfile.TemporaryDirectory(prefix='motionlab-cuda-probe-') as directory:
                options = ort.SessionOptions()
                options.enable_profiling = True
                options.profile_file_prefix = str(Path(directory) / 'profile')
                session = ort.InferenceSession(str(models / name), options,
                                               providers=['CUDAExecutionProvider', 'CPUExecutionProvider'])
                session.disable_fallback()
                item['providers'] = session.get_providers()
                outputs = session.run(None, _sample(session))
                profile = Path(session.end_profiling())
                events = json.loads(profile.read_text(encoding='utf-8'))
                item['cuda_kernel_events'] = sum(e.get('args', {}).get('provider') == 'CUDAExecutionProvider'
                                                for e in events)
                item['cuda_run'] = item['cuda_kernel_events'] > 0 and all(np.isfinite(out).all() for out in outputs)
                del session
        except Exception as error:
            item['error_type'] = type(error).__name__
        report['models'].append(item)
    report['gpu_ready'] = all(item['cuda_run'] for item in report['models'])
    report['reason'] = None if report['gpu_ready'] else 'model_cuda_probe_failed'
    return report
