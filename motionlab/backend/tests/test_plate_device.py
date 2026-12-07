"""Device faults must recover without mixing partial GPU tracks into CPU results."""
from types import SimpleNamespace

import numpy as np
import pytest

from app import plate_device as pd


class Session:
    def __init__(self, provider):
        self.provider, self.fail, self.disabled = provider, False, False

    def get_providers(self):
        return [self.provider] if self.provider == pd.CPU else [self.provider, pd.CPU]

    def disable_fallback(self):
        self.disabled = True

    def get_inputs(self):
        return [SimpleNamespace(name='images', shape=[1, 3, 416, 416])]

    def run(self, outputs, feed):
        if self.fail:
            raise RuntimeError('device lost')
        return [feed['images']]


@pytest.fixture
def sessions(monkeypatch):
    import onnxruntime as ort
    monkeypatch.setattr(ort, 'preload_dlls', lambda: None, raising=False)
    monkeypatch.delenv('MOTIONLAB_ONNX_PROVIDERS', raising=False)
    made = []

    def make(path, providers, threads, **options):
        assert threads == pd.THREADS  # 4 on a 4+ core PC (2026-12-07, was 2)
        assert options['allow_spinning'] is False
        session = Session(providers[0])
        made.append(session)
        return session

    monkeypatch.setattr(pd.onnx_device, '_make', make)
    monkeypatch.setattr(pd.onnx_device, '_time', lambda sess, feed: 10 if sess.provider == pd.CPU else 2)
    return made


FEED = {'images': np.zeros((1, 3, 416, 416), np.float32)}


@pytest.mark.parametrize('provider', [pd.GPU['dml'], pd.GPU['cuda']])
def test_faster_gpu_selected_once_and_runtime_failure_requires_restart(sessions, provider):
    runtime = pd.PlateRuntime('plate.onnx', 'auto', (provider, pd.CPU))
    runtime.run(None, FEED)
    assert runtime.get_providers()[0] == provider
    assert runtime.status()['gpu_ms'] == 2
    runtime.run(None, FEED)
    assert len(sessions) == 2  # repeated frames do not benchmark or allocate again
    sessions[0].fail = True
    with pytest.raises(pd.PlateGpuFailed):
        runtime.run(None, FEED)
    assert runtime.status()['fallback_reason'] == 'gpu_runtime_failed'
    assert runtime.get_providers() == [pd.CPU]
    runtime.run(None, FEED)  # later videos stay on CPU
    assert all(s.disabled for s in sessions)


def test_slow_gpu_selects_cpu(sessions, monkeypatch):
    monkeypatch.setattr(pd.onnx_device, '_time', lambda sess, feed: 10 if sess.provider == pd.CPU else 11)
    runtime = pd.PlateRuntime('plate.onnx', 'auto', (pd.GPU['dml'], pd.CPU))
    runtime.run(None, FEED)
    assert runtime.get_providers() == [pd.CPU]
    assert runtime.reason == 'gpu_not_faster'


def test_gpu_probe_failure_recovers_before_tracking_starts(sessions):
    runtime = pd.PlateRuntime('plate.onnx', 'auto', (pd.GPU['dml'], pd.CPU))
    def measure(sess, feed):
        if sess.provider != pd.CPU:
            raise RuntimeError('unsupported kernel')
        return 10
    from unittest.mock import patch
    with patch.object(pd.onnx_device, '_time', measure):
        runtime.run(None, FEED)
    assert runtime.reason == 'gpu_probe_failed'
    assert runtime.get_providers() == [pd.CPU]


@pytest.mark.parametrize('silent', [False, True])
def test_gpu_initialization_failure_or_silent_ort_fallback(monkeypatch, silent):
    def make(path, providers, threads, **options):
        if providers[0] != pd.CPU and not silent:
            raise RuntimeError('DLL missing')
        return Session(pd.CPU)
    monkeypatch.setattr(pd.onnx_device, '_make', make)
    runtime = pd.PlateRuntime('plate.onnx', 'auto', (pd.GPU['dml'], pd.CPU))
    runtime.run(None, FEED)
    assert runtime.reason == 'gpu_initialization_failed'
    assert runtime.get_providers() == [pd.CPU]


def test_no_gpu_and_cpu_errors_are_not_retried(sessions):
    runtime = pd.PlateRuntime('plate.onnx', 'auto', (pd.CPU,))
    assert runtime.reason == 'gpu_unavailable'
    sessions[0].fail = True
    with pytest.raises(RuntimeError, match='device lost') as error:
        runtime.run(None, FEED)
    assert not isinstance(error.value, pd.PlateGpuFailed)
    assert len(sessions) == 1


def test_cache_selection_and_explicit_cpu(tmp_path, sessions, monkeypatch):
    import onnxruntime as ort
    monkeypatch.setattr(ort, 'get_available_providers', lambda: [pd.GPU['dml'], pd.CPU])
    path = tmp_path / 'plate.onnx'
    path.write_bytes(b'model')
    first = pd.runtime(path)
    assert pd.runtime(path) is first
    assert pd.runtime(path, 'cpu').get_providers() == [pd.CPU]
    assert pd.runtime(path, 'cuda').reason == 'gpu_unavailable'
    monkeypatch.setenv('MOTIONLAB_ONNX_PROVIDERS', pd.CPU)
    assert pd.runtime(path).get_providers() == [pd.CPU]
    monkeypatch.delenv('MOTIONLAB_ONNX_PROVIDERS')
    path.write_bytes(b'new model version')
    assert pd.runtime(path) is not first


def test_hosted_defaults_cpu_offline_auto_and_override(monkeypatch):
    monkeypatch.delenv('MOTIONLAB_PLATE_DEVICE', raising=False)
    monkeypatch.delenv('MOTIONLAB_ONNX_DEVICE', raising=False)
    assert pd.configured_device() == 'cpu'
    monkeypatch.setenv('MOTIONLAB_ONNX_DEVICE', 'auto')
    assert pd.configured_device() == 'auto'
    monkeypatch.setenv('MOTIONLAB_PLATE_DEVICE', 'cpu')
    assert pd.configured_device() == 'cpu'
    monkeypatch.setenv('MOTIONLAB_PLATE_DEVICE', 'typo')
    with pytest.raises(ValueError):
        pd.configured_device()


def test_directml_sessions_disable_memory_patterns_and_parallel_runs(monkeypatch):
    import onnxruntime as ort
    captured = {}
    def make(path, options, providers):
        captured['options'] = options
        return Session(providers[0])
    monkeypatch.setattr(ort, 'InferenceSession', make)
    pd.onnx_device._make('plate.onnx', [pd.GPU['dml'], pd.CPU], 2, allow_spinning=False)
    assert captured['options'].enable_mem_pattern is False
    assert captured['options'].execution_mode == ort.ExecutionMode.ORT_SEQUENTIAL
    assert captured['options'].get_session_config_entry('session.intra_op.allow_spinning') == '0'
    assert captured['options'].get_session_config_entry('session.inter_op.allow_spinning') == '0'


def test_pipeline_discards_gpu_trace_and_restarts_cpu(monkeypatch):
    from app.plate_vendor import jobs
    calls = []
    class Detector:
        def __init__(self, path, device):
            self.device = device
            self.providers = [pd.CPU] if device == 'cpu' else [pd.GPU['cuda'], pd.CPU]
            self.sess = SimpleNamespace(status=lambda: dict(providers=self.providers, fallback_reason=None))
    def recognize(path, det, *args, **kwargs):
        calls.append(det.device)
        if det.device != 'cpu':
            raise pd.PlateGpuFailed('after some GPU frames')
        return [{'t': 0, 'plate': {'used': True}}]
    monkeypatch.setattr(jobs, 'OnnxPlateDetector', Detector)
    monkeypatch.setattr(jobs, 'recognize', recognize)
    monkeypatch.setattr(jobs.video, 'info', lambda p: SimpleNamespace(fps=30, width=100, height=100))
    monkeypatch.setattr(jobs, 'analyse', lambda *a, **kw: ([], {}))
    result, rows, _ = jobs.process_video('video', 'squat', model='plate', device='auto')
    assert calls == ['auto', 'cpu']
    assert len(rows) == result['frames'] == 1
    assert result['detector_execution']['fallback_reason'] == 'gpu_runtime_failed'
    assert result['detector_execution']['providers'] == [pd.CPU]
    def fail(*a, **kw):
        raise ValueError('cancelled or invalid video')
    monkeypatch.setattr(jobs, 'recognize', fail)
    with pytest.raises(ValueError, match='cancelled'):
        jobs.process_video('video', 'squat', model='plate', device='auto')
