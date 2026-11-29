"""Export the official VideoPose3D checkpoint to ONNX and prove it matches PyTorch.

    backend\\.venv\\Scripts\\python.exe -X utf8 scripts/export_videopose3d_onnx.py [--check-only]

Same weights, same graph: only the file format changes (PyTorch .bin -> ONNX), so ONNX Runtime can run it on
CPU / GPU / browser without PyTorch. The frame axis is dynamic (the app feeds 1..128 output frames + 242 context).
Writes models/videopose3d/videopose3d_h36m_243.onnx and records its SHA-256, the source checkpoint hash and the
measured max difference in models/manifest.json. Refuses to record a file whose outputs differ by more than TOL.
The checkpoint itself is never modified (CC BY-NC 4.0 license unchanged).
"""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.inference import MODEL_DIR  # noqa: E402

NAME = 'videopose3d_h36m_243.onnx'
TOL = 1e-4          # metres-scale outputs; float32 reordering differences are ~1e-6
LENGTHS = (243, 244, 300, 370)  # 1, 2, 58 and 128 output frames (the app's batch sizes)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def compare(model, session, inputs):
    import torch
    worst = 0.0
    for x in inputs:
        with torch.inference_mode():
            ref = model(torch.from_numpy(x)).numpy()
        out = session.run(None, {'keypoints2d': x})[0]
        assert out.shape == ref.shape, (out.shape, ref.shape)
        worst = max(worst, float(np.abs(out - ref).max()))
    return worst


def sample_inputs(seed=7):
    rng = np.random.default_rng(seed)
    xs = [rng.normal(0, .3, (1, n, 17, 2)).astype(np.float32) for n in LENGTHS]
    # A smooth, pose-like sequence (screen-normalised coordinates in [-1, 1]) besides pure noise.
    t = np.linspace(0, 6 * np.pi, 370, dtype=np.float32)[:, None, None]
    base = rng.uniform(-.4, .4, (1, 17, 2)).astype(np.float32)
    xs.append((base + .15 * np.sin(t + np.arange(17)[None, :, None] * .3)).astype(np.float32)[None])
    return xs


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check-only', action='store_true', help='verify an existing ONNX file against PyTorch')
    args = parser.parse_args()
    import torch
    import onnxruntime as ort
    from app import pose3d
    model = pose3d._load_torch().torch_module  # the original PyTorch module; verifies model.py / checkpoint hashes
    target = MODEL_DIR / 'videopose3d' / NAME
    if not args.check_only:
        tmp = target.with_suffix('.onnx.tmp')
        dummy = torch.zeros(1, 370, 17, 2)
        started = time.monotonic()
        torch.onnx.export(model, (dummy,), str(tmp), input_names=['keypoints2d'], output_names=['pose3d'],
                          dynamic_axes={'keypoints2d': {1: 'frames_in'}, 'pose3d': {1: 'frames_out'}},
                          opset_version=17, do_constant_folding=True, dynamo=False)
        print(f'exported in {time.monotonic() - started:.1f}s')
    else:
        tmp = target
    session = ort.InferenceSession(str(tmp), providers=['CPUExecutionProvider'])
    worst = compare(model, session, sample_inputs())
    print(f'max |onnx - torch| over lengths {LENGTHS} + smooth sequence: {worst:.2e}')
    if worst > TOL:
        if tmp != target:
            tmp.unlink(missing_ok=True)
        sys.exit(f'ONNX output differs by {worst:.2e} > {TOL:.0e}; not recorded.')
    if tmp != target:
        tmp.replace(target)
    manifest_path = MODEL_DIR / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    files = manifest['pose3d']['files']
    files[NAME] = {'source': 'exported by backend/scripts/export_videopose3d_onnx.py',
                   'from_sha256': files['pretrained_h36m_detectron_coco.bin']['sha256'],
                   'sha256': sha256(target), 'opset': 17, 'torch': torch.__version__,
                   'max_abs_diff_vs_torch': float(f'{worst:.3e}')}
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'{target.name}: {target.stat().st_size / 1e6:.1f} MB, sha256 {files[NAME]["sha256"][:16]}..., manifest updated')


if __name__ == '__main__':
    main()
