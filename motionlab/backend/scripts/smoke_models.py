"""Run real inference on a local image/video; never a synthetic prediction test."""
import argparse
import json
from pathlib import Path
import sys
import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.inference import get_engine
from app.analysis import analyze_video

parser = argparse.ArgumentParser()
parser.add_argument("path", type=Path)
parser.add_argument("--exercise", choices=["squat", "bench_press", "deadlift"], default="squat")
parser.add_argument("--full", action="store_true")
parser.add_argument("--output", type=Path)
args = parser.parse_args()
engine = get_engine()
if not engine.ensure_loaded():
    raise SystemExit(engine.status())
print(engine.status(), flush=True)
if args.full:
    last = [-1]
    def progress(value, stage):
        bucket = int(value // 10)
        if bucket != last[0]:
            print(f"{int(value)}% {stage}", flush=True)
            last[0] = bucket
    result = analyze_video(args.path, args.exercise, progress)
    if args.output:
        args.output.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({k: v for k, v in result.items() if k not in {"frames", "repetitions"}}, ensure_ascii=False, indent=2))
else:
    image = cv2.imread(str(args.path))
    if image is None:
        cap = cv2.VideoCapture(str(args.path))
        ok, image = cap.read()
        cap.release()
        if not ok:
            raise SystemExit("Cannot decode input")
    points = engine.infer_frame(image)
    print(json.dumps({"detected": points is not None, "keypoints": points.tolist() if points is not None else []}))
