"""CUDA bundles load their own DLLs and missing GPU support cannot break CPU startup."""
from pathlib import Path
from types import SimpleNamespace
import sys

import pytest

from app import gpu_runtime, onnx_device


def test_frozen_cuda_loader_keeps_dll_directory_and_preloads_once(tmp_path, monkeypatch):
    import onnxruntime as ort
    directory = tmp_path / 'cuda'
    directory.mkdir()
    monkeypatch.setattr(sys, 'frozen', True, raising=False)
    monkeypatch.setattr(sys, '_MEIPASS', str(tmp_path), raising=False)
    calls, handles = [], []
    monkeypatch.setattr(gpu_runtime, '_DLL_HANDLES', handles)
    monkeypatch.setattr(gpu_runtime.os, 'add_dll_directory', lambda p: ('cookie', p))
    monkeypatch.setattr(ort, 'preload_dlls', lambda **kw: calls.append(kw), raising=False)
    gpu_runtime.prepare_cuda.cache_clear()
    try:
        gpu_runtime.prepare_cuda()
        gpu_runtime.prepare_cuda()
        assert calls == [{'directory': str(directory)}]
        assert handles == [('cookie', str(directory))]
    finally:
        gpu_runtime.prepare_cuda.cache_clear()


@pytest.mark.parametrize('forced', [False, True])
def test_pose_gpu_initialization_failure_keeps_cpu(monkeypatch, forced):
    cpu = SimpleNamespace(get_providers=lambda: ['CPUExecutionProvider'])
    monkeypatch.setattr(onnx_device, 'providers', lambda: ['CUDAExecutionProvider', 'CPUExecutionProvider'])
    if forced:
        monkeypatch.setenv('MOTIONLAB_ONNX_PROVIDERS', 'CUDAExecutionProvider')
    else:
        monkeypatch.delenv('MOTIONLAB_ONNX_PROVIDERS', raising=False)
    def make(path, providers, threads):
        if providers[0] == 'CUDAExecutionProvider':
            raise RuntimeError('CUDA DLL or driver missing')
        return cpu
    monkeypatch.setattr(onnx_device, '_make', make)
    assert onnx_device.session('missing-gpu.onnx') is cpu
    assert onnx_device.DECISIONS['missing-gpu.onnx']['provider'] == 'CPU'


def test_missing_nvidia_driver_diagnostics_does_not_claim_gpu_ready(monkeypatch, tmp_path):
    import ctypes
    monkeypatch.setattr(gpu_runtime, 'prepare_cuda', lambda: None)
    def missing(*a, **kw):
        raise OSError('no NVIDIA driver')
    monkeypatch.setattr(ctypes, 'WinDLL', missing)
    report = gpu_runtime.diagnose_cuda(tmp_path)
    assert report['gpu_ready'] is False
    assert report['reason'] == 'nvidia_driver_unavailable'
    assert report['cpu_fallback_available'] is True
    assert report['models'] == []


def test_bundle_verifier_rejects_corruption_and_path_escape(tmp_path):
    import json
    scripts = str(Path(__file__).resolve().parents[1] / 'scripts')
    sys.path.insert(0, scripts)
    try:
        from cuda_bundle import verify, digest
        dll = tmp_path / 'runtime.dll'
        dll.write_bytes(b'known runtime')
        manifest = tmp_path / 'gpu-runtime.json'
        manifest.write_text(json.dumps({'files': [{'path': 'runtime.dll', 'sha256': digest(dll)}]}))
        verify(tmp_path)
        dll.write_bytes(b'corrupted')
        with pytest.raises(RuntimeError):
            verify(tmp_path)
        manifest.write_text(json.dumps({'files': [{'path': '../outside.dll', 'sha256': 'x'}]}))
        with pytest.raises(RuntimeError):
            verify(tmp_path)
    finally:
        sys.path.remove(scripts)


def test_duplicate_nvidia_copies_removed_only_when_identical(tmp_path):
    scripts = str(Path(__file__).resolve().parents[1] / 'scripts')
    sys.path.insert(0, scripts)
    try:
        from cuda_bundle import drop_duplicate_copies
        cuda, extra = tmp_path / '_internal' / 'cuda', tmp_path / '_internal' / 'nvidia' / 'cublas' / 'bin'
        cuda.mkdir(parents=True)
        extra.mkdir(parents=True)
        (cuda / 'cublas64_12.dll').write_bytes(b'same')
        (extra / 'cublas64_12.dll').write_bytes(b'same')
        (extra / 'other.dll').write_bytes(b'not bundled')
        with pytest.raises(RuntimeError):
            drop_duplicate_copies(tmp_path)
        assert extra.is_dir()
        (extra / 'other.dll').unlink()
        assert drop_duplicate_copies(tmp_path) == 4
        assert not (tmp_path / '_internal' / 'nvidia').exists() and (cuda / 'cublas64_12.dll').is_file()
        assert drop_duplicate_copies(tmp_path) == 0
    finally:
        sys.path.remove(scripts)
