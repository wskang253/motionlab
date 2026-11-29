"""Compare installed RTMPose candidates and person-tracking modes on local videos with the real analysis pipeline.

There is no labelled ground truth yet (improvement list A2), so this is NOT an accuracy test. Per model × mode × video it
reports how often joints were tracked, how many repetitions the rules found, joint confidence, heel/toe visibility, frame-to-frame
jitter of the primary angle and CPU time. `--live` adds a webcam-like timing pass (640 px wide JPEG frames, detector + pose time
only), `--live-interleaved` the same timing with the given model@cadence settings alternated over several rounds (laptop clocks
drift with heat, so sequential passes are not comparable), and `--stress` a synthetic second person who appears mid-video (a
composite, not a real multi-person recording).
Everything runs locally; nothing is uploaded and source videos/results are not modified.

  python scripts/compare_pose_models.py --from-db --live --stress --out ../../work/model-comparison
  python scripts/compare_pose_models.py --from-db --modes "" --models rtmpose-m-halpe26 \
      --live-interleaved rtmpose-s-coco17@1,rtmpose-m-halpe26@1,rtmpose-m-halpe26@2,rtmpose-s-coco17@2 --out ../../work/model-comparison
"""
from __future__ import annotations
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.analysis import analyze_video  # noqa: E402
from app.counter import RULES, SIDES, joint_angle  # noqa: E402
from app.inference import PersonTracker, PoseEngine  # noqa: E402

MODES = {"legacy": {"track": False}, "track": {"track": True, "detect_every": 1},
         "track-skip2": {"track": True, "detect_every": 2}, "track-skip3": {"track": True, "detect_every": 3}}
ARMS, LEGS = (5, 6, 7, 8, 9, 10), (11, 12, 13, 14, 15, 16)


def videos_from_db(database: Path) -> list[dict]:
    """Completed uploads in the local store, identical files listed once (read-only)."""
    connection = sqlite3.connect(f"file:{database.as_posix()}?mode=ro", uri=True)
    seen, videos = set(), []
    for title, exercise, path in connection.execute(
            "select title, exercise, video_path from sessions where status='completed' order by title, created_at"):
        file = Path(path)
        if not file.is_file():
            continue
        digest = hashlib.sha256(file.read_bytes()).hexdigest()
        if digest not in seen:
            seen.add(digest)
            videos.append({"label": title, "exercise": exercise, "path": str(file)})
    connection.close()
    return videos


def primary_series(frames: list[dict], exercise: str, aspect: float) -> list[tuple[float, float | None]]:
    """Raw (unsmoothed) primary angle per frame on the more confident side, like the counter's side choice."""
    metric, series = RULES[exercise]["metric"], []
    for frame in frames:
        points = np.asarray(frame["keypoints"]) if frame["keypoints"] else None
        value = None
        if points is not None:
            best = max(SIDES.values(), key=lambda side: float(np.min(points[list(side[metric]), 2])))
            triple = best[metric]
            if float(np.min(points[list(triple), 2])) >= .35:
                pixel = points[:, :2] * np.array([aspect, 1.])
                value = joint_angle(*(pixel[i] for i in triple))
        series.append((frame["time"], value))
    return series


def jitter(series: list[tuple[float, float | None]]) -> float | None:
    """Median |second difference| of the primary angle over consecutive tracked frames (degrees): noise proxy, lower = steadier."""
    values = [abs(c - 2 * b + a) for (ta, a), (tb, b), (tc, c) in zip(series, series[1:], series[2:])
              if a is not None and b is not None and c is not None and tc - ta <= .35]
    return round(float(np.median(values)), 2) if values else None


def summarize(result: dict, exercise: str, seconds: float) -> dict:
    frames, metric = result["frames"], RULES[exercise]["metric"]
    tracked = [f for f in frames if f["keypoints"]]
    points = [np.asarray(f["keypoints"]) for f in tracked]
    primary = [max(float(np.min(p[list(side[metric]), 2])) for side in SIDES.values()) for p in points]
    feet = [np.asarray(f["foot_keypoints"]) for f in tracked if f.get("foot_keypoints")]
    # a foot "counts" when heel and big toe of at least one side are confident (what the foot metrics need)
    foot_ok = [any(min(foot[toe, 2], foot[heel, 2]) >= .35 for toe, heel in ((0, 4), (1, 5))) for foot in feet]
    timing = result["tracking_diagnostics"].get("timing_ms", {})
    pct = lambda values, q: round(float(np.percentile(values, q)), 3) if values else None
    return {
        "frames": len(frames), "valid_frame_ratio": result["valid_frame_ratio"], "rep_count": result["rep_count"],
        "reasons": result["tracking_diagnostics"]["reason_counts"], "person": result["tracking_diagnostics"]["person"],
        "primary_conf_p5_p50": [pct(primary, 5), pct(primary, 50)],
        "arm_conf_mean": round(float(np.mean([p[list(ARMS), 2].mean() for p in points])), 3) if points else None,
        "leg_conf_mean": round(float(np.mean([p[list(LEGS), 2].mean() for p in points])), 3) if points else None,
        "foot_ok_ratio": round(sum(foot_ok) / len(tracked), 3) if feet and tracked else None,
        "foot_conf_mean": round(float(np.mean([foot[:, 2].mean() for foot in feet])), 3) if feet else None,
        "jitter_deg": jitter(primary_series(frames, exercise, result["width"] / result["height"])),
        "detector_ms": timing.get("detector", {}).get("mean"), "detector_runs": timing.get("detector", {}).get("runs"),
        "pose_ms": timing.get("pose", {}).get("mean"), "wall_ms_per_frame": round(seconds * 1000 / max(len(frames), 1), 1),
    }


def live_timing(engine: PoseEngine, videos: list[dict], detect_every: int, samples: int) -> dict:
    """Webcam-like: frames resized to 640 px wide and JPEG(0.75) round-tripped like the browser does, one tracker per video."""
    durations = []
    for video in videos:
        capture = cv2.VideoCapture(video["path"])
        total = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
        tracker = PersonTracker(detect_every)
        for index in np.linspace(0, total - 1, min(samples, total)).astype(int):
            capture.set(cv2.CAP_PROP_POS_FRAMES, int(index))
            ok, image = capture.read()
            if not ok:
                continue
            scale = min(1., 640 / image.shape[1])
            image = cv2.resize(image, (round(image.shape[1] * scale), round(image.shape[0] * scale)))
            image = cv2.imdecode(cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 75])[1], cv2.IMREAD_COLOR)
            started = time.perf_counter()
            engine.estimate(image, tracker)
            durations.append((time.perf_counter() - started) * 1000)
        capture.release()
    return {"detect_every": detect_every, "frames": len(durations), "mean_ms": round(float(np.mean(durations)), 1),
            "p95_ms": round(float(np.percentile(durations, 95)), 1)} if durations else {}


def stress_video(source: str, directory: Path, appear: float = 3.) -> Path:
    """Composite: the original frame on the left and, from `appear` seconds, a mirrored 85% copy on the right (a second person
    about 72% of the target's area, which the per-frame rule treats as ambiguous)."""
    capture = cv2.VideoCapture(source)
    fps, width, height = capture.get(cv2.CAP_PROP_FPS), int(capture.get(3)), int(capture.get(4))
    path = directory / "stress.mp4"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (width * 2, height))
    index = 0
    while True:
        ok, image = capture.read()
        if not ok:
            break
        canvas = np.zeros((height, width * 2, 3), dtype=np.uint8)
        canvas[:, :width] = image
        if index / fps >= appear:
            copy = cv2.resize(cv2.flip(image, 1), (int(width * .85), int(height * .85)))
            canvas[height - copy.shape[0]:, width + (width - copy.shape[1]) // 2:width + (width - copy.shape[1]) // 2 + copy.shape[1]] = copy
        writer.write(canvas)
        index += 1
    capture.release()
    writer.release()
    return path


def markdown(report: dict) -> str:
    lines = ["# RTMPose 후보·인물 추적 비교 (정답 라벨 없음: 정확도 평가가 아님)", "",
             f"- 장비: {report['machine']} · CPU 추론(onnxruntime)", f"- 영상: " + ", ".join(f"{v['label']}({v['exercise']})" for v in report["videos"]), "",
             "| 모델 | 모드 | 영상 | 유효 프레임 | 반복 | 주관절 신뢰도 p5/p50 | 팔 신뢰도 | 다리 신뢰도 | 발 지표 가능 | 떨림(°) | 검출 ms(횟수) | 포즈 ms | 프레임당 ms |",
             "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for row in report["runs"]:
        s = row["summary"]
        lines.append(f"| {row['model']} | {row['mode']} | {row['video']} | {s['valid_frame_ratio']:.0%} | {s['rep_count']} | "
                     f"{s['primary_conf_p5_p50'][0]}/{s['primary_conf_p5_p50'][1]} | {s['arm_conf_mean']} | {s['leg_conf_mean']} | "
                     f"{'-' if s['foot_ok_ratio'] is None else format(s['foot_ok_ratio'], '.0%')} | {s['jitter_deg']} | "
                     f"{s['detector_ms']}({s['detector_runs']}) | {s['pose_ms']} | {s['wall_ms_per_frame']} |")
    if report.get("live"):
        lines += ["", "## 실시간 조건(640px JPEG) 검출+포즈 시간 · 순차 측정", "", "| 모델 | 검출 주기 | 프레임 | 평균 ms | p95 ms |", "|---|---|---|---|---|"]
        lines += [f"| {r['model']} | {r['detect_every']} | {r['frames']} | {r['mean_ms']} | {r['p95_ms']} |" for r in report["live"]]
    if report.get("live_interleaved"):
        block = report["live_interleaved"]
        lines += ["", f"## 실시간 조건(640px JPEG) 검출+포즈 시간 · 번갈아 {block['rounds']}회 측정", "", "| 설정 | 회차별 평균 ms | 평균 ms |", "|---|---|---|"]
        lines += [f"| {key} | {' / '.join(map(str, value['means']))} | {value['mean_of_means']} |" for key, value in block["results"].items()]
    if report.get("stress"):
        lines += ["", "## 합성 시나리오: 3초 뒤 두 번째 사람 등장", "", "| 모델 | 모드 | 유효 프레임 | 반복 | 다른 사람과 함께 유지 | multiple_people 프레임 |", "|---|---|---|---|---|---|"]
        lines += [f"| {r['model']} | {r['mode']} | {r['summary']['valid_frame_ratio']:.0%} | {r['summary']['rep_count']} | "
                  f"{r['summary']['person'].get('kept_with_others', '-')} | {r['summary']['reasons'].get('multiple_people', 0)} |" for r in report["stress"]]
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video", action="append", default=[], help="EXERCISE:LABEL:PATH")
    parser.add_argument("--from-db", action="store_true", help="completed uploads in backend/data (deduplicated)")
    parser.add_argument("--models", help="comma list from manifest pose_models (default: all installed)")
    parser.add_argument("--modes", default="legacy,track", help="comma list of " + ",".join(MODES))
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--live-samples", type=int, default=40)
    parser.add_argument("--live-interleaved", help="comma list of MODEL@DETECT_EVERY timed alternately, e.g. rtmpose-s-coco17@1,rtmpose-m-halpe26@2")
    parser.add_argument("--rounds", type=int, default=3)
    parser.add_argument("--stress", action="store_true")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    videos = videos_from_db(ROOT / "data" / "motionlab.sqlite3") if args.from_db else []
    for spec in args.video:
        exercise, label, path = spec.split(":", 2)  # the path may contain a drive colon
        videos.append({"label": label, "exercise": exercise, "path": path})
    if not videos:
        parser.error("no videos: use --from-db or --video")
    manifest = json.loads((ROOT / "models" / "manifest.json").read_text(encoding="utf-8"))
    installed = [name for name, entry in manifest.get("pose_models", {}).items() if (ROOT / "models" / entry["file"]).is_file()]
    models = args.models.split(",") if args.models else installed
    modes = [mode for mode in args.modes.split(",") if mode]  # --modes "" skips the analysis runs
    report = {"machine": f"{sys.platform} cpu_count={os.cpu_count()}", "videos": videos, "runs": [], "live": [], "stress": []}
    for name in models:
        engine = PoseEngine(pose_name=name)
        if not engine.ensure_loaded():
            raise SystemExit(engine.status())
        for mode in modes:
            for video in videos:
                started = time.perf_counter()
                result = analyze_video(Path(video["path"]), video["exercise"], engine=engine, with_3d=False, **MODES[mode])
                summary = summarize(result, video["exercise"], time.perf_counter() - started)
                report["runs"].append({"model": name, "mode": mode, "video": video["label"], "exercise": video["exercise"], "summary": summary})
                print(f"{name:18} {mode:12} {video['label']:9} valid={summary['valid_frame_ratio']:.0%} reps={summary['rep_count']} "
                      f"feet={summary['foot_ok_ratio']} jitter={summary['jitter_deg']} ms/frame={summary['wall_ms_per_frame']}", flush=True)
        if args.live:
            for every in (1, 2, 3):
                report["live"].append({"model": name, **live_timing(engine, videos, every, args.live_samples)})
        if args.stress:
            squat = next((v for v in videos if v["exercise"] == "squat"), None)
            if squat:
                with tempfile.TemporaryDirectory() as directory:
                    path = stress_video(squat["path"], Path(directory))
                    for mode in ("legacy", "track"):
                        result = analyze_video(path, "squat", engine=engine, with_3d=False, **MODES[mode])
                        report["stress"].append({"model": name, "mode": mode, "summary": summarize(result, "squat", 0.)})
    if args.live_interleaved:
        configs = [(spec.rsplit("@", 1)[0], int(spec.rsplit("@", 1)[1])) for spec in args.live_interleaved.split(",")]
        engines = {name: PoseEngine(pose_name=name) for name in {name for name, _ in configs}}
        for engine in engines.values():
            if not engine.ensure_loaded():
                raise SystemExit(engine.status())
        means: dict[str, list[float]] = {f"{name}@{every}": [] for name, every in configs}
        for round_index in range(args.rounds):  # reverse every other round so no setting always runs first or last
            for name, every in configs if round_index % 2 == 0 else configs[::-1]:
                timing = live_timing(engines[name], videos, every, args.live_samples)
                means[f"{name}@{every}"].append(timing["mean_ms"])
                print(f"round {round_index + 1} {name}@{every}: {timing['mean_ms']} ms", flush=True)
        report["live_interleaved"] = {"rounds": args.rounds, "samples_per_video": args.live_samples,
                                     "results": {key: {"means": value, "mean_of_means": round(float(np.mean(value)), 1)} for key, value in means.items()}}
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "comparison.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    (args.out / "comparison.md").write_text(markdown(report), encoding="utf-8")
    print(f"written: {args.out / 'comparison.md'}")


if __name__ == "__main__":
    main()
