"""Count accuracy of the current upload pipeline (what a user gets today) on the team's labelled dataset.

evaluate_dataset.py replays the joint counter from cached keypoints. This script runs the real upload path per video:
person scan -> (when the scan would ask the user, the first candidate is taken as the user's choice: the person at a
detected plate, else the largest; before 2026-12-07 always the largest) ->
analyze_plate_video (plate first; wrist-plate association for a selected person; the joint result when the plate gives no
repetition or the association is not supported). It records which path produced the count and, from the same run, the
joint count. For videos with a selected person the plate tracker also runs once without the person filter, so the
plate-only count (what the team's own evaluation measures) exists for every video.

  run    one JSON line per video in <out>/videos.jsonl. Resumable: finished videos are skipped unless a pipeline version
         (pose model, counting rules, plate rules, association rule, analysis fps, plate model) changed.
  score  <out>/score.json and summary.md: integrated / joint / plate_only by exercise, filming quality, path, selection.

The first candidate is an assumption (the labels do not say who lifts); `score` reports the selected videos separately.
Videos stay on this PC. Outputs hold file names, counts and times only.

  python scripts/evaluate_pipeline.py run   --subset <test_membership.csv> --out ../../work/pipeline_eval
  python scripts/evaluate_pipeline.py score --subset <test_membership.csv> --events-clock <gt_clock.csv> --out ../../work/pipeline_eval
"""
from __future__ import annotations
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from evaluate_dataset import event_row, label_key, match, read_event_clock, read_labels, read_subset, summarise  # noqa: E402

PLATE_MM = 450.  # the team's evaluation default; the dataset has no measured plate diameters
METHODS = ("integrated", "joint", "plate_only")
COMPLETE = ("start", "far_in", "far_out", "back", "down", "up")  # a plate repetition analyze_plate_video counts


def versions(engine) -> dict:
    from app import count_paths, counter, plate, plate_association, stgcn
    from app.analysis import ANALYSIS_FPS, DETECT_EVERY
    return {"pose_model": engine.model_version, "counter_rules": counter.RULES_VERSION, "plate_rules": plate.RULES_VERSION,
            "count_model": stgcn.VERSION if stgcn.available() else None,
            "association": plate_association.VERSION, "count_paths": count_paths.VERSION, "analysis_fps": ANALYSIS_FPS,
            "plate_model": plate.model_digest(plate.model_path())[:16], "plate_mm": PLATE_MM,
            "selection": "first_candidate:plate_near_else_largest",  # 2026-12-07: scan_people offers the person at the plate first
            **({"detect_every": DETECT_EVERY} if DETECT_EVERY != 1 else {})}  # MOTIONLAB_DETECT_EVERY trials (default 1 stays out)


def spans(repetitions: list[dict], end: str = "end") -> list[list[float]]:
    return [[round(float(r["start"]), 3), round(float(r[end]), 3)] for r in repetitions]


def describe(result: dict) -> dict:
    """What the evaluation needs from one analyze_plate_video result (no keypoints, no frames)."""
    source = result.get("count_source") or "joint"
    fallback, association, review, plate = (result.get(k) or {} for k in ("plate_fallback", "plate_association", "count_review", "plate"))
    joint = result.get("pose_repetitions", result["repetitions"]) if source == "plate" else result["repetitions"]
    return {"count": int(result["rep_count"]), "source": source, "reps": spans(result["repetitions"]),
            "joint_count": int(result["pose_rep_count"] if source == "plate" else result["rep_count"]), "joint_reps": spans(joint),
            "fallback": fallback.get("reason"), "association": association.get("status"), "association_reason": association.get("reason"),
            "association_reps": [bool(r.get("passed")) for r in association.get("repetitions", [])],
            "association_evidence": [r.get("evidence") for r in association.get("repetitions", [])],
            "review": review.get("status"), "tracking": plate.get("tracking_ratio", fallback.get("tracking_ratio")),
            "plate_reps": spans(plate.get("repetitions", []), "back"), "rules": result.get("rules_version"),
            "source_fps": result["source_fps"], "fps": result["fps"], "duration": result["duration_seconds"],
            "valid_frame_ratio": result["valid_frame_ratio"], "paths": result.get("count_paths"),
            "rep_sources": [r.get("source") for r in result["repetitions"]] if source == "plate" else None}


def wrist_visibility(pose: dict, reps: list[list[float]]) -> dict:
    """How often the selected person's wrists are confident enough for the association rule, inside the plate
    repetitions (the whole video when there is none)."""
    from app.plate_association import MIN_CONFIDENCE
    inside = [f for f in pose["frames"] if not reps or any(start <= f["time"] <= end for start, end in reps)]
    best = sorted(max(f["keypoints"][9][2], f["keypoints"][10][2]) for f in inside if f.get("keypoints") and len(f["keypoints"]) == 17)
    return {"frames": len(inside), "with_pose": len(best),
            "confident_share": round(sum(b >= MIN_CONFIDENCE for b in best) / len(inside), 4) if inside else None,
            "median_best": round(float(best[len(best) // 2]), 4) if best else None}


def plate_only(path: Path, exercise: str, pose: dict | None = None) -> dict:
    """The plate tracker alone (no person filter): completed repetitions as analyze_plate_video counts them.

    With `pose` (the selected person's analysis) it also reports what the wrist-plate rule says about this unfiltered
    track and how visible the wrists are, so the rule can be studied without running the videos again."""
    from app.plate import model_path
    from app.plate_vendor.jobs import process_video
    result, rows, _ = process_video(path, "bench" if exercise == "bench_press" else exercise, plate_mm=PLATE_MM,
                                    model=str(model_path()), device="cpu", pose=False)
    reps = [v for group in result["sets"] for v in group["rep_values"] if all(v.get(k) is not None for k in COMPLETE)]
    found = {"count": len(reps), "reps": spans(reps, "back"), "tracking": round(result["plate_frames"] / max(1, result["frames"]), 4)}
    if pose is not None:
        from app.plate_association import check_association
        numbered = [dict(n=n, start=v["start"], back=v["back"]) for n, v in enumerate(reps, 1)]
        association = check_association(pose, rows, numbered, result["width"], result["height"])
        found["association"] = {"status": association["status"], "reason": association["reason"], "repetitions": association["repetitions"]}
        found["wrists"] = wrist_visibility(pose, found["reps"])
    return found


def load_records(out: Path) -> dict[str, dict]:
    """The last record per key (a video is appended again when a pipeline version changed)."""
    log, records = out / "videos.jsonl", {}
    if log.is_file():
        for line in log.read_text(encoding="utf-8").splitlines():
            if line.strip():
                record = json.loads(line)
                records[record["key"]] = record
    return records


def run_step(labels: list[dict], out: Path) -> None:
    from app.inference import get_engine
    from app.plate import analyze_plate_video
    from app.selection import scan_people
    engine = get_engine()
    if not engine.ensure_loaded():
        raise SystemExit(engine.status())
    current = versions(engine)
    out.mkdir(parents=True, exist_ok=True)
    done = load_records(out)
    todo = [l for l in labels if l["path"] is not None and l["exercise"] and not (
        (old := done.get(label_key(l))) and old.get("versions") == current and "error" not in old)]
    print(f"{len(todo)} of {len(labels)} videos to run; versions {json.dumps(current)}", flush=True)
    started = time.perf_counter()
    for number, label in enumerate(todo, 1):
        record = {"key": label_key(label), "type": label["type"], "quality": label["quality"], "label_count": label["count"],
                  "versions": current}
        began = time.perf_counter()
        try:
            selection = scan_people(label["path"], engine)
            target = None if selection is None else {"candidate": 0, "time": selection["time"], "box": selection["candidates"][0]["box"]}
            record.update(asks_person=selection is not None, candidates=len(selection["candidates"]) if selection else 1)
            scanned = time.perf_counter()
            result = analyze_plate_video(label["path"], label["exercise"], {"plate_mm": PLATE_MM}, target=target)
            final = record["final"] = describe(result)
            analysed = time.perf_counter()
            # Without a selected person no filter was applied, so the run's own plate result is the plate-only result,
            # unless the squat low-tracking rule replaced it with the joint result (then the plate tracker runs again).
            if target is not None or final["fallback"] == "low_plate_tracking":
                record["plate_only"] = plate_only(label["path"], label["exercise"], result if target is not None else None)
            else:
                record["plate_only"] = {"count": len(final["plate_reps"]), "reps": final["plate_reps"], "tracking": final["tracking"]}
            del result
            record["seconds"] = {"scan": round(scanned - began, 2), "analysis": round(analysed - scanned, 2),
                                 "plate_only": round(time.perf_counter() - analysed, 2)}
        except Exception as error:  # an unreadable or too long video is reported, not fatal
            record["error"] = f"{type(error).__name__}: {str(error)[:200]}"
        record["total_seconds"] = round(time.perf_counter() - began, 2)
        with (out / "videos.jsonl").open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")
        outcome = record.get("error") or (f"{record['final']['count']} ({record['final']['source']}"
                                          f"{':' + record['final']['fallback'] if record['final']['fallback'] else ''}) / label {label['count']}")
        print(f"[{number}/{len(todo)}] {record['key']}: {outcome} ({record['total_seconds']} s, "
              f"{(time.perf_counter() - started) / 60:.1f} min so far)", flush=True)


def build_rows(labels: list[dict], records: dict[str, dict], clock: dict | None, eligible: set[str] | None):
    rows, skipped = {name: [] for name in METHODS}, Counter()
    for label in labels:
        key, record = label_key(label), records.get(label_key(label))
        if label["count"] is None or not label["exercise"]:
            skipped["no label count"] += 1
        elif record is None:
            skipped["not run"] += 1
        elif "error" in record:
            skipped[record["error"].split(":")[0]] += 1
        else:
            final = record["final"]
            truth = [tuple(frame / final["source_fps"] for frame in triple) for triple in label["triples"]]
            timed = len(truth) == label["count"] and not label["undecided"]
            base = {"key": key, "type": label["type"], "quality": label["quality"], "count": label["count"], "timed": timed,
                    "asks_person": record["asks_person"], "eligible": None if eligible is None else key in eligible,
                    "path": "plate" if final["source"] == "plate" else f"joint:{final['fallback']}",
                    "association": final["association"], "review": final["review"], "valid_frame_ratio": final["valid_frame_ratio"]}
            methods = {"integrated": (final["count"], final["reps"]), "joint": (final["joint_count"], final["joint_reps"]),
                       "plate_only": (record["plate_only"]["count"], record["plate_only"]["reps"])}
            for name, (count, reps) in methods.items():
                rows[name].append({**base, "predicted": count, "timed_truth": len(truth) if timed else 0,
                                   "timed_predicted": count if timed else 0,
                                   "matched": match([tuple(r) for r in reps], truth) if timed else 0,
                                   "event": event_row(key, timed, truth, [r[1] for r in reps], clock)})
    return rows, skipped


def groups_of(row: dict) -> list[str]:
    names = ["all", f"type:{row['type']}", f"quality:{row['quality']}", f"path:{row['path']}",
             "selected" if row["asks_person"] else "not_selected"]
    if row["eligible"] is not None:
        scope = "eligible" if row["eligible"] else "not_eligible"
        names += [scope, f"{scope}/type:{row['type']}"]
    return names


def agreement(rows: dict[str, list[dict]]) -> dict:
    """Per video: is the plate-only count right, is the joint count right (both from the same run)?"""
    table = defaultdict(Counter)
    for plate, joint in zip(rows["plate_only"], rows["joint"]):
        right = (plate["predicted"] == plate["count"], joint["predicted"] == joint["count"])
        kind = {(True, True): "both", (True, False): "plate_only", (False, True): "joint_only", (False, False): "neither"}[right]
        for group in ("all", f"type:{plate['type']}", "selected" if plate["asks_person"] else "not_selected"):
            table[group][kind] += 1
            table[group]["same_count"] += plate["predicted"] == joint["predicted"]
    return {group: dict(counts) for group, counts in sorted(table.items())}


def selection_table(labels: list[dict], records: dict[str, dict]) -> dict:
    """Videos with a selected person: what the upload path did (plate kept, or why it fell back) against what the same
    wrist-plate rule says on the unfiltered plate track, with how many counts were right."""
    table = defaultdict(Counter)
    for label in labels:
        record = records.get(label_key(label))
        if not record or "error" in record or not record.get("asks_person") or label["count"] is None:
            continue
        final, plate = record["final"], record["plate_only"]
        current = "plate kept" if final["source"] == "plate" else (final["association_reason"] or final["fallback"] or "fallback")
        unfiltered = (plate.get("association") or {}).get("status", "not recorded")
        row = table[f"{current} | unfiltered track: {unfiltered}"]
        row["videos"] += 1
        row["integrated_right"] += final["count"] == label["count"]
        row["joint_right"] += final["joint_count"] == label["count"]
        row["plate_only_right"] += plate["count"] == label["count"]
    return {group: dict(counts) for group, counts in sorted(table.items())}


def markdown(summary: dict) -> str:
    lines = ["# Current upload pipeline: count evaluation", "",
             f"versions: `{json.dumps(summary['versions'], ensure_ascii=False)}`", "",
             f"skipped: {summary['skipped'] or 'none'}", ""]
    scopes = [g for g in ("all", "eligible", "not_eligible", "type:squat", "type:benchpress", "type:deadlift",
                          "eligible/type:squat", "eligible/type:benchpress", "eligible/type:deadlift",
                          "selected", "not_selected") if g in summary["groups"]["integrated"]]
    lines += ["| scope | method | videos | MAE | exact | within one | bias | zero | event F1 | TP/FP/FN |", "|---|---|---:|---:|---:|---:|---:|---:|---:|---|"]
    for scope in scopes:
        for method in METHODS:
            s = summary["groups"][method][scope]
            lines.append(f"| {scope} | {method} | {s['videos']} | {s['mae']} | {s['exact']} | {s['within_one']} | {s['bias']} | "
                         f"{s['zero_predicted']} | {s['event_f1']} | {s['event_tp']}/{s['event_fp']}/{s['event_fn']} |")
    lines += ["", "| path (integrated) | videos | MAE | exact | within one |", "|---|---:|---:|---:|---:|"]
    for group, s in summary["groups"]["integrated"].items():
        if group.startswith("path:"):
            lines.append(f"| {group[5:]} | {s['videos']} | {s['mae']} | {s['exact']} | {s['within_one']} |")
    lines += ["", "| plate-only vs joint (same run) | both right | plate only | joint only | neither | same count |", "|---|---:|---:|---:|---:|---:|"]
    for group, c in summary["agreement"].items():
        lines.append(f"| {group} | {c.get('both', 0)} | {c.get('plate_only', 0)} | {c.get('joint_only', 0)} | {c.get('neither', 0)} | {c.get('same_count', 0)} |")
    if summary.get("selection"):
        lines += ["", "| selected person: upload path / same rule on the unfiltered track | videos | integrated right | joint right | plate-only right |",
                  "|---|---:|---:|---:|---:|"]
        for group, c in summary["selection"].items():
            lines.append(f"| {group} | {c['videos']} | {c['integrated_right']} | {c['joint_right']} | {c['plate_only_right']} |")
    return "\n".join(lines) + "\n"


def score_step(labels: list[dict], out: Path, clock: dict | None, eligible: set[str] | None) -> dict:
    records = load_records(out)
    rows, skipped = build_rows(labels, records, clock, eligible)
    grouped = {name: defaultdict(list) for name in METHODS}
    for name, items in rows.items():
        for row in items:
            for group in groups_of(row):
                grouped[name][group].append(row)
    found = [r["versions"] for r in records.values() if "versions" in r]
    summary = {"versions": found[-1] if found else None, "mixed_versions": len({json.dumps(v, sort_keys=True) for v in found}) > 1,
               "skipped": dict(skipped), "seconds": round(sum(r.get("total_seconds", 0) for r in records.values()), 1),
               "groups": {name: {group: summarise(items) for group, items in sorted(groups.items())} for name, groups in grouped.items()},
               "agreement": agreement(rows), "selection": selection_table(labels, records)}
    (out / "score.json").write_text(json.dumps({**summary, "videos": rows}, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "summary.md").write_text(markdown(summary), encoding="utf-8")
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=("run", "score"))
    parser.add_argument("--dataset", type=Path, default=ROOT.parents[1] / "dataset")
    parser.add_argument("--out", type=Path, default=ROOT.parents[1] / "work" / "pipeline_eval")
    parser.add_argument("--subset", type=Path, help="CSV with a 'key' column (type/file name): only these videos")
    parser.add_argument("--exclude", type=Path, help="CSV with a 'key' column: every video except these (development data)")
    parser.add_argument("--events-clock", type=Path, help="the team's gt_clock.csv: labelled completion times per key")
    parser.add_argument("--types", help="comma list of label types (squat,benchpress,deadlift)")
    parser.add_argument("--limit", type=int, help="first N matching videos per type (for a quick check)")
    args = parser.parse_args()
    labels = read_labels(args.dataset)
    eligible = None
    if args.subset:
        keys = read_subset(args.subset)
        labels = [l for l in labels if label_key(l) in keys]
        try:
            eligible = read_subset(args.subset, eligible_only=True)
        except ValueError:
            eligible = None
    if args.exclude:
        excluded = read_subset(args.exclude)
        labels = [l for l in labels if label_key(l) not in excluded]
    if args.types:
        labels = [l for l in labels if l["type"] in args.types.split(",")]
    if args.limit:
        per_type = Counter()
        labels = [l for l in labels if (per_type.update([l["type"]]) or per_type[l["type"]] <= args.limit)]
    if args.step == "run":
        run_step(labels, args.out)
    else:
        summary = score_step(labels, args.out, read_event_clock(args.events_clock) if args.events_clock else None, eligible)
        print(markdown(summary))


if __name__ == "__main__":
    main()
