"""Repetition-count accuracy on the team's labelled exercise dataset (dataset/new_labels.csv + dataset/new_dataset/<type>/).

Labels: one row per video — type (squat | benchpress | deadlift), file name, quality (high | medium | low: the team's 상/중/하
filming-quality grade, see "dataset 분류기준.xlsx"), rep count, then three source-frame numbers per repetition (start, middle,
end). Cells marked '미결' (undecided) leave that repetition's timing out; its count still counts.

Two steps, so counting rules can be changed and re-scored in seconds:
  1. pose  — run the real upload pipeline (analyze_video, current model and tracker, no 3D) once per video and cache the frames
             (keypoints, tracking reason) plus whether the upload scan would ask the user to pick a person. Resumable: videos
             whose cache matches the current model are skipped.
  2. score — replay the cached keypoints through the current ExerciseCounter and compare with the labels: count error (MAE,
             exact, within one, bias) and repetition timing (a predicted repetition matches a labelled one when it contains
             the labelled middle frame — labels start a repetition while the person still stands still, the counter only
             once the angle starts to change, so interval IoU would reject correct repetitions), per exercise × quality and
             for single-repetition clips vs. multi-repetition sets.
Everything stays on this PC; the videos are people's recordings and must not be uploaded or committed.

  python scripts/evaluate_dataset.py pose  --dataset ../../dataset --cache ../../work/dataset_eval/cache
  python scripts/evaluate_dataset.py score --dataset ../../dataset --cache ../../work/dataset_eval/cache --out ../../work/dataset_eval

Fixed evaluation lists (2026-11-13): --subset takes a CSV with a `key` column ("type/file name"), e.g. the team's
plate_pipeline/results/midterm/test_membership.csv (73 held-out videos); --eligible-only keeps its plate_eligible rows (61).
The whole dataset was used while the counting rules were tuned, so "all" is development data; the subset is the team's
fixed test list (same people and sessions also appear outside it, so it is not an independent sample either).
Besides the count metrics (MAE, exact, within one = the team's OBO) the score has the team's completion-event metric:
labelled end times against predicted repetition end times, order-preserving one-to-one within 0.5 s, pooled TP/FP/FN.
--events-clock takes the team's gt_clock.csv so the labelled end times are the same numbers the team used.
"""
from __future__ import annotations
import argparse
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path
import sys
import time
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.analysis import analyze_video  # noqa: E402
from app.counter import RULES_VERSION, ExerciseCounter  # noqa: E402
from app.inference import PoseEngine  # noqa: E402
from app.selection import scan_people  # noqa: E402

EXERCISE = {"squat": "squat", "benchpress": "bench_press", "bench_press": "bench_press", "deadlift": "deadlift"}
QUALITIES = ("high", "medium", "low")


def read_labels(dataset: Path) -> list[dict]:
    """Rows of new_labels.csv with the video path (None when missing), count, complete (start, middle, end) frame triples."""
    files = {p.name: p for p in (dataset / "new_dataset").rglob("*") if p.is_file()}
    labels = []
    with open(dataset / "new_labels.csv", encoding="utf-8-sig", newline="") as handle:
        rows = csv.reader(handle)
        next(rows)
        for row in rows:
            if len(row) < 4 or not row[1].strip():
                continue
            cells = [c.strip() for c in row[4:] if c.strip()]
            numbers = [float(c) if c.replace(".", "", 1).isdigit() else None for c in cells]
            triples = [numbers[i:i + 3] for i in range(0, len(numbers) - 2, 3)]
            try:
                count = int(float(row[3]))
            except ValueError:
                count = None
            labels.append({"type": row[0].strip(), "exercise": EXERCISE.get(row[0].strip()), "name": row[1].strip(),
                           "quality": row[2].strip(), "count": count, "path": files.get(row[1].strip()),
                           "triples": [t for t in triples if None not in t and t[0] <= t[1] <= t[2]],
                           "undecided": any(n is None for n in numbers)})
    return labels


def label_key(label: dict) -> str:
    """The team's video key: label type folder / file name."""
    return f"{label['type']}/{label['name']}"


def read_subset(path: Path, eligible_only: bool = False) -> set[str]:
    """Keys of a fixed evaluation list (CSV with a `key` column; `plate_eligible` True/False when --eligible-only is used)."""
    with open(path, encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    if not rows or "key" not in rows[0]:
        raise ValueError("The subset CSV needs a 'key' column.")
    if eligible_only and "plate_eligible" not in rows[0]:
        raise ValueError("--eligible-only needs a 'plate_eligible' column in the subset CSV.")
    return {r["key"].strip() for r in rows if r["key"].strip() and (not eligible_only or r["plate_eligible"].strip() == "True")}


def read_event_clock(path: Path) -> dict[str, list[float]]:
    """The team's labelled completion times per key (gt_clock.csv: key, clock_origin_s, gt_events as a JSON list)."""
    with open(path, encoding="utf-8-sig", newline="") as handle:
        return {r["key"].strip(): [float(v) for v in json.loads(r["gt_events"])] for r in csv.DictReader(handle)}


def event_match(truth: list[float], predicted: list[float], tolerance: float = .5) -> tuple[int, int, int, list[float]]:
    """The team's completion-event matching (plate_pipeline eval/mc/baseline.matching, equal to v40 decode.match_events):
    order-preserving one-to-one pairs within `tolerance` seconds, most pairs first, then the least total |error|.
    Returns (tp, fp, fn, delays) where delays are predicted - labelled for the matched pairs."""
    n, m = len(truth), len(predicted)
    best = [[None] * (m + 1) for _ in range(n + 1)]
    best[0][0] = (0, 0., [])
    better = lambda a, b: a if b is None or (a[0], -a[1]) > (b[0], -b[1]) else b
    for i in range(n + 1):
        for j in range(m + 1):
            if i == j == 0:
                continue
            choice = best[i - 1][j] if i else None
            if j:
                choice = better(best[i][j - 1], choice)
            if i and j and abs(truth[i - 1] - predicted[j - 1]) <= tolerance:
                before = best[i - 1][j - 1]
                choice = better((before[0] + 1, before[1] + abs(predicted[j - 1] - truth[i - 1]), before[2] + [(i - 1, j - 1)]), choice)
            best[i][j] = choice
    pairs = best[n][m][2]
    return len(pairs), m - len(pairs), n - len(pairs), [predicted[j] - truth[i] for i, j in pairs]


def cache_file(cache: Path, label: dict) -> Path:
    return cache / f"{label['type']}__{label['name']}.json"


def pose_step(labels: list[dict], cache: Path, engine: PoseEngine) -> None:
    cache.mkdir(parents=True, exist_ok=True)
    todo = [l for l in labels if l["path"] is not None and l["exercise"]]
    started = time.perf_counter()
    for number, label in enumerate(todo, 1):
        target = cache_file(cache, label)
        if target.is_file():
            try:
                if json.loads(target.read_text(encoding="utf-8")).get("model_version") == engine.model_version:
                    continue
            except (ValueError, OSError):
                pass
        item = {"name": label["name"], "type": label["type"], "model_version": engine.model_version}
        began = time.perf_counter()
        try:
            selection = scan_people(label["path"], engine)
            result = analyze_video(label["path"], label["exercise"], engine=engine, with_3d=False)
            item.update(
                source_fps=result["source_fps"], fps=result["fps"], width=result["width"], height=result["height"],
                duration=result["duration_seconds"], rep_count=result["rep_count"], valid_frame_ratio=result["valid_frame_ratio"],
                repetitions=[{k: r[k] for k in ("start", "end", "duration")} for r in result["repetitions"]],
                asks_person=selection is not None, people=len(selection["candidates"]) if selection else 1,
                reasons=result["tracking_diagnostics"]["reason_counts"], person=result["tracking_diagnostics"]["person"],
                frames=[{"t": f["time"], "kp": np.round(np.asarray(f["keypoints"]), 4).tolist() if f["keypoints"] else [],
                         "r": f["tracking_reason"]} for f in result["frames"]])
        except Exception as error:  # an unsupported video (too long, too large, unreadable) is reported, not fatal
            item["error"] = f"{type(error).__name__}: {error}"
        item["seconds"] = round(time.perf_counter() - began, 2)
        target.write_text(json.dumps(item, ensure_ascii=False), encoding="utf-8")
        elapsed = time.perf_counter() - started
        outcome = item.get("error") or f"reps {item['rep_count']} / label {label['count']}"
        print(f"[{number}/{len(todo)}] {label['type']} {label['name']}: {outcome} ({item['seconds']} s, {elapsed / 60:.1f} min so far)",
              flush=True)


def replay(item: dict, exercise: str) -> tuple[int, list[dict]]:
    """Count again from the cached keypoints with the current rules (no pose model needed)."""
    counter = ExerciseCounter(exercise, aspect_ratio=item["width"] / item["height"])
    for frame in item["frames"]:
        counter.update(frame["kp"] or None, frame["t"])
    return counter.rep_count, counter.repetitions


def match(predicted: list[tuple[float, float]], truth: list[tuple[float, float, float]]) -> int:
    """One-to-one matches: a predicted (start, end) contains a labelled (start, middle, end) middle frame; nearest centres first."""
    pairs = sorted((abs((ps + pe) / 2 - tm), i, j) for i, (ps, pe) in enumerate(predicted)
                   for j, (_, tm, _) in enumerate(truth) if ps <= tm <= pe)
    used_p, used_t, matched = set(), set(), 0
    for _, i, j in pairs:
        if i not in used_p and j not in used_t:
            used_p.add(i); used_t.add(j); matched += 1
    return matched


def summarise(rows: list[dict]) -> dict:
    """Count metrics over `rows` ({count, predicted, timed, timed_predicted, timed_truth, matched, event?, ...}).
    within_one is the team's OBO. event_* pools the completion-event matches (event_match) of the rows that have them."""
    errors = np.array([r["predicted"] - r["count"] for r in rows], dtype=float)
    timed = [r for r in rows if r["timed"]]
    predicted, truth, matched = (sum(r[k] for r in timed) for k in ("timed_predicted", "timed_truth", "matched"))
    evented = [r["event"] for r in rows if r.get("event")]
    tp, fp, fn = (sum(e[k] for e in evented) for k in ("tp", "fp", "fn"))
    delays = np.array([d for e in evented for d in e["delays"]], dtype=float)
    ratios = [r["valid_frame_ratio"] for r in rows if r.get("valid_frame_ratio") is not None]
    return {"videos": len(rows), "labelled_reps": int(sum(r["count"] for r in rows)), "predicted_reps": int(sum(r["predicted"] for r in rows)),
            "mae": round(float(np.abs(errors).mean()), 3) if len(rows) else None,
            "exact": round(float((errors == 0).mean()), 3) if len(rows) else None,
            "within_one": round(float((np.abs(errors) <= 1).mean()), 3) if len(rows) else None,
            "bias": round(float(errors.mean()), 3) if len(rows) else None,
            "zero_predicted": sum(r["predicted"] == 0 for r in rows),
            "timing_precision": round(matched / predicted, 3) if predicted else None,
            "timing_recall": round(matched / truth, 3) if truth else None,
            "event_videos": len(evented), "event_tp": int(tp), "event_fp": int(fp), "event_fn": int(fn),
            "event_f1": round(2 * tp / (2 * tp + fp + fn), 3) if 2 * tp + fp + fn else None,
            "delay_median": round(float(np.median(delays)), 3) if len(delays) else None,
            "delay_abs_p95": round(float(np.percentile(np.abs(delays), 95)), 3) if len(delays) else None,
            "valid_frame_ratio": round(float(np.mean(ratios)), 3) if ratios else None,
            "asks_person": sum(bool(r.get("asks_person")) for r in rows)}


def event_row(key: str, timed: bool, truth: list[tuple[float, float, float]], ends: list[float],
              clock: dict[str, list[float]] | None) -> dict | None:
    """Completion-event match of one video: the team's labelled end times when `clock` has the key (every completed
    label, also for clips with an undecided one), else the labelled end frames of a fully timed video; None otherwise."""
    if clock and key in clock:
        labelled, source = clock[key], "team_clock"
    elif timed:
        labelled, source = [t[2] for t in truth], "label_frames"
    else:
        return None
    tp, fp, fn, delays = event_match(sorted(labelled), sorted(ends))
    return {"tp": tp, "fp": fp, "fn": fn, "delays": [round(d, 3) for d in delays], "source": source}


def score_step(labels: list[dict], cache: Path, out: Path | None, clock: dict[str, list[float]] | None = None,
               name: str = "score.json") -> dict:
    rows, skipped = [], Counter()
    for label in labels:
        if label["path"] is None or not label["exercise"] or label["count"] is None:
            skipped["no video or count"] += 1
            continue
        target = cache_file(cache, label)
        if not target.is_file():
            skipped["not posed yet"] += 1
            continue
        item = json.loads(target.read_text(encoding="utf-8"))
        if "error" in item:
            skipped[item["error"].split(":")[0]] += 1
            continue
        predicted, repetitions = replay(item, label["exercise"])
        truth = [tuple(frame / item["source_fps"] for frame in t) for t in label["triples"]]
        timed = len(truth) == label["count"] and not label["undecided"]
        rows.append({"name": label["name"], "type": label["type"], "quality": label["quality"], "count": label["count"],
                     "predicted": predicted, "valid_frame_ratio": item["valid_frame_ratio"], "asks_person": item["asks_person"],
                     "timed": timed, "timed_truth": len(truth) if timed else 0, "timed_predicted": predicted if timed else 0,
                     "matched": match([(r["start"], r["end"]) for r in repetitions], truth) if timed else 0,
                     "event": event_row(label_key(label), timed, truth, [r["end"] for r in repetitions], clock),
                     "reasons": item["reasons"]})
    groups = defaultdict(list)
    for row in rows:
        groups["all"].append(row)
        groups[row["type"]].append(row)
        groups[f"{row['type']}/{row['quality']}"].append(row)
        groups[f"all/{row['quality']}"].append(row)
        groups[f"{row['type']}/{'single' if row['count'] == 1 else 'multi'}"].append(row)
    summary = {"rules_version": RULES_VERSION, "skipped": dict(skipped),
               "groups": {key: summarise(value) for key, value in sorted(groups.items())}}
    if out:
        out.mkdir(parents=True, exist_ok=True)
        (out / name).write_text(json.dumps({**summary, "videos": rows}, ensure_ascii=False, indent=1), encoding="utf-8")
    return summary


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("step", choices=("pose", "score"))
    parser.add_argument("--dataset", type=Path, default=ROOT.parents[1] / "dataset")
    parser.add_argument("--cache", type=Path, default=ROOT.parents[1] / "work" / "dataset_eval" / "cache")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--types", help="comma list of label types (squat,benchpress,deadlift)")
    parser.add_argument("--quality", help="comma list of high,medium,low")
    parser.add_argument("--limit", type=int, help="first N matching videos per type (for a quick check)")
    parser.add_argument("--subset", type=Path, help="CSV with a 'key' column (type/file name): score only these videos")
    parser.add_argument("--eligible-only", action="store_true", help="with --subset: only rows whose plate_eligible is True")
    parser.add_argument("--events-clock", type=Path, help="the team's gt_clock.csv: labelled completion times per key")
    args = parser.parse_args()
    labels = read_labels(args.dataset)
    if args.eligible_only and not args.subset:
        parser.error("--eligible-only needs --subset")
    if args.subset:
        keys = read_subset(args.subset, args.eligible_only)
        labels = [l for l in labels if label_key(l) in keys]
        missing = sorted(keys - {label_key(l) for l in labels})
        if missing:
            print(f"subset keys without a label row: {missing}", file=sys.stderr)
    if args.types:
        labels = [l for l in labels if l["type"] in args.types.split(",")]
    if args.quality:
        labels = [l for l in labels if l["quality"] in args.quality.split(",")]
    if args.limit:
        per_type = Counter()
        labels = [l for l in labels if (per_type.update([l["type"]]) or per_type[l["type"]] <= args.limit)]
    if args.step == "pose":
        engine = PoseEngine()
        if not engine.ensure_loaded():
            raise SystemExit(engine.status())
        pose_step(labels, args.cache, engine)
    else:
        # A subset score never overwrites the whole-dataset score.json in the same folder.
        name = f"score-{args.subset.stem}{'-eligible' if args.eligible_only else ''}.json" if args.subset else "score.json"
        summary = score_step(labels, args.cache, args.out, read_event_clock(args.events_clock) if args.events_clock else None, name)
        print(json.dumps(summary, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
