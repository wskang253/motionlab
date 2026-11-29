"""Measure real plate inference on one device; run each device in a fresh process.

From motionlab/backend:
  .venv-helper/Scripts/python.exe scripts/check_plate_device.py VIDEO --exercise squat --device auto --output REPORT.json
Reports contain derived measurements/hashes, never video or model data. No network or stored-record writes.
"""
import argparse
import hashlib
import json
import logging
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', type=Path)
    parser.add_argument('--exercise', required=True, choices=['squat', 'bench', 'deadlift'])
    parser.add_argument('--device', default='auto', choices=['auto', 'cpu', 'cuda', 'dml'])
    parser.add_argument('--plate-mm', type=float, default=450.)
    parser.add_argument('--model', type=Path, default=Path(__file__).resolve().parents[1] / 'models/plate/plate_tiny.onnx')
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--repeat', type=int, default=1, choices=range(1, 4))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    import onnxruntime as ort
    from app.plate_device import runtime
    from app.plate_vendor.jobs import process_video
    start = time.perf_counter()
    runtime(args.model, args.device)
    load_seconds = time.perf_counter() - start
    logging.info('Plate session preparation: %.3fs', load_seconds)
    result, rows, _ = process_video(args.video, args.exercise, plate_mm=args.plate_mm,
                                   model=str(args.model), device=args.device)
    report = dict(video_sha256=sha(args.video), model_sha256=sha(args.model),
                  exercise=args.exercise, plate_mm=args.plate_mm, ort_version=ort.__version__,
                  available_providers=ort.get_available_providers(), seconds=round(time.perf_counter()-start, 3),
                  execution=result['detector_execution'], frames=result['frames'], plate_frames=result['plate_frames'],
                  repetitions=[rep for group in result['sets'] for rep in group['rep_values']])
    report['session_load_seconds'] = round(load_seconds, 3)
    report['rep_count'] = len(report['repetitions'])
    # CPU runs can be compared exactly without disclosing any frames.
    report['tracking_sha256'] = hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()
    report['warm_runs'] = []
    for _ in range(args.repeat - 1):
        warm_start = time.perf_counter()
        warm, _, _ = process_video(args.video, args.exercise, plate_mm=args.plate_mm,
                                   model=str(args.model), device=args.device)
        report['warm_runs'].append(dict(seconds=round(time.perf_counter()-warm_start, 3),
                                       execution=warm['detector_execution'],
                                       rep_count=sum(len(s['rep_values']) for s in warm['sets'])))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')
    print(json.dumps({key: report[key] for key in ('seconds', 'session_load_seconds', 'execution', 'frames', 'rep_count', 'warm_runs')}, ensure_ascii=False))


if __name__ == '__main__':
    main()
