"""VideoPose3D on ONNX Runtime: provider choice, and the same 3D output as the PyTorch original."""
import copy
import math

import numpy as np
import pytest

from app import pose3d
from app.inference import MODEL_DIR

HAVE_BOTH = (MODEL_DIR / 'videopose3d' / pose3d.ONNX_NAME).is_file() and \
    (MODEL_DIR / 'videopose3d' / 'pretrained_h36m_detectron_coco.bin').is_file()


def test_best_hardware_first_and_cpu_always_last(monkeypatch):
    monkeypatch.delenv('MOTIONLAB_ONNX_PROVIDERS', raising=False)
    assert pose3d.onnx_providers(['CPUExecutionProvider']) == ['CPUExecutionProvider']
    assert pose3d.onnx_providers(['DmlExecutionProvider', 'CPUExecutionProvider']) == ['DmlExecutionProvider', 'CPUExecutionProvider']
    assert pose3d.onnx_providers(['CPUExecutionProvider', 'CUDAExecutionProvider', 'DmlExecutionProvider']) == \
        ['CUDAExecutionProvider', 'DmlExecutionProvider', 'CPUExecutionProvider']
    assert pose3d.onnx_providers(['AzureExecutionProvider', 'CPUExecutionProvider']) == ['CPUExecutionProvider']
    monkeypatch.setenv('MOTIONLAB_ONNX_PROVIDERS', 'CPUExecutionProvider')
    assert pose3d.onnx_providers(['CUDAExecutionProvider', 'CPUExecutionProvider']) == ['CPUExecutionProvider']


def _frames(n=90):
    """A squat-like COCO17 2D sequence (normalised image coordinates, confident joints)."""
    out = []
    for i in range(n):
        t = i / 30
        bend = .5 - .5 * math.cos(2 * math.pi * t / 2)
        pts = [[.5, .2 + .1 * bend, .9]] * 5 + [[.45, .3 + .1 * bend, .9], [.55, .3 + .1 * bend, .9],
                                                [.43, .42 + .08 * bend, .9], [.57, .42 + .08 * bend, .9],
                                                [.42, .5 + .05 * bend, .9], [.58, .5 + .05 * bend, .9],
                                                [.47, .55 + .1 * bend, .9], [.53, .55 + .1 * bend, .9],
                                                [.46 - .05 * bend, .72, .9], [.54 + .05 * bend, .72, .9],
                                                [.46, .9, .9], [.54, .9, .9]]
        out.append({'time': t, 'keypoints': [list(p) for p in pts]})
    return out


def _lift(backend, monkeypatch):
    monkeypatch.setenv('POSE3D_BACKEND', backend)
    monkeypatch.setattr(pose3d, '_model', None)
    monkeypatch.setattr(pose3d, '_error', None)
    frames = copy.deepcopy(_frames())
    state, message = pose3d.lift_frames(frames, 16 / 9)
    return state, message, frames


@pytest.mark.skipif(not HAVE_BOTH, reason='VideoPose3D checkpoint and exported ONNX file not installed')
def test_onnx_and_torch_give_the_same_3d(monkeypatch):
    s1, m1, torch_frames = _lift('torch', monkeypatch)
    s2, m2, onnx_frames = _lift('onnx', monkeypatch)
    assert s1 == s2 == 'ready'
    assert 'PyTorch' in m1 and 'ONNX Runtime' in m2
    a = np.array([f['keypoints3d'] for f in torch_frames])
    b = np.array([f['keypoints3d'] for f in onnx_frames])
    assert a.shape == b.shape == (90, 17, 3)
    assert np.abs(a - b).max() < 1e-4  # same weights; saved values are rounded to 6 decimals


@pytest.mark.skipif(not HAVE_BOTH, reason='VideoPose3D checkpoint and exported ONNX file not installed')
def test_a_tampered_onnx_file_is_refused(monkeypatch, tmp_path):
    import json
    import shutil
    (tmp_path / 'videopose3d').mkdir()
    shutil.copy(MODEL_DIR / 'videopose3d' / pose3d.ONNX_NAME, tmp_path / 'videopose3d' / pose3d.ONNX_NAME)
    manifest = json.loads((MODEL_DIR / 'manifest.json').read_text(encoding='utf-8'))
    manifest['pose3d']['files'][pose3d.ONNX_NAME]['sha256'] = '0' * 64
    (tmp_path / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
    monkeypatch.setattr(pose3d, 'MODEL_DIR', tmp_path)
    state, message, _ = _lift('onnx', monkeypatch)
    assert state == 'unavailable' and '해시' in message
