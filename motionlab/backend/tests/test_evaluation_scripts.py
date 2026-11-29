"""scripts/evaluate_dataset.py and scripts/evaluate_pipeline.py: label reading, fixed evaluation lists, the team's
completion-event matching and the summaries. No model and no video is used: results are synthetic records."""
import json
from pathlib import Path
import sys
import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
try:
    import evaluate_dataset as dataset_eval
    import evaluate_pipeline as pipeline_eval
finally:
    sys.path.remove(str(SCRIPTS))

HEADER = "type,name,quality,count," + ",".join(f"L{i}" for i in range(1, 10))


@pytest.fixture
def dataset(tmp_path):
    root = tmp_path / "dataset"
    for folder, name in (("squat", "a.mp4"), ("squat", "b.mp4"), ("deadlift", "c.mp4")):
        (root / "new_dataset" / folder).mkdir(parents=True, exist_ok=True)
        (root / "new_dataset" / folder / name).write_bytes(b"")
    (root / "new_labels.csv").write_text("\n".join([
        HEADER,
        "squat,a.mp4,high,2,0,30,60,60,90,120,,,",
        "squat,b.mp4,low,3,17,65,99,142,186,227,259,299,미결",  # the last repetition's end is undecided
        "deadlift,c.mp4,medium,1,10,20,30,,,,,,",
        "benchpress,missing.mp4,medium,2,0,10,20,20,30,40,,,",
    ]) + "\n", encoding="utf-8")
    return root


def test_labels_keep_the_count_and_only_complete_triples(dataset):
    labels = {dataset_eval.label_key(l): l for l in dataset_eval.read_labels(dataset)}
    assert labels["squat/a.mp4"]["triples"] == [[0, 30, 60], [60, 90, 120]] and not labels["squat/a.mp4"]["undecided"]
    undecided = labels["squat/b.mp4"]
    assert undecided["count"] == 3 and len(undecided["triples"]) == 2 and undecided["undecided"]
    assert labels["deadlift/c.mp4"]["exercise"] == "deadlift" and labels["benchpress/missing.mp4"]["path"] is None


def test_subset_and_event_clock_files(tmp_path):
    members = tmp_path / "members.csv"
    members.write_text("key,type,plate_eligible\nsquat/a.mp4,squat,True\nsquat/b.mp4,squat,False\n", encoding="utf-8")
    assert dataset_eval.read_subset(members) == {"squat/a.mp4", "squat/b.mp4"}
    assert dataset_eval.read_subset(members, eligible_only=True) == {"squat/a.mp4"}
    plain = tmp_path / "plain.csv"
    plain.write_text("key\nsquat/a.mp4\n", encoding="utf-8")
    with pytest.raises(ValueError):
        dataset_eval.read_subset(plain, eligible_only=True)
    with pytest.raises(ValueError):
        dataset_eval.read_subset(dataset_file(tmp_path, "name\nx\n"))
    clock = tmp_path / "clock.csv"
    clock.write_text('key,clock_origin_s,gt_events\nsquat/a.mp4,0.0,"[2.0, 4.0]"\nsquat/b.mp4,0.03,[3.3]\n', encoding="utf-8")
    assert dataset_eval.read_event_clock(clock) == {"squat/a.mp4": [2.0, 4.0], "squat/b.mp4": [3.3]}


def dataset_file(folder, text):
    path = folder / "other.csv"
    path.write_text(text, encoding="utf-8")
    return path


def test_event_match_is_order_preserving_one_to_one_within_half_a_second():
    # most pairs first, then the least total error: 3.0 pairs with 3.2 (0.2), not with 2.6 (0.4)
    tp, fp, fn, delays = dataset_eval.event_match([1.0, 2.0, 3.0], [1.1, 2.6, 3.2])
    assert (tp, fp, fn) == (2, 1, 1) and delays == pytest.approx([0.1, 0.2])
    assert dataset_eval.event_match([1.0], [1.5])[:3] == (1, 0, 0)  # the tolerance is inclusive
    assert dataset_eval.event_match([1.0], [1.51])[:3] == (0, 1, 1)
    assert dataset_eval.event_match([1.0, 1.2], [1.1])[:3] == (1, 0, 1)  # one prediction never matches two labels
    assert dataset_eval.event_match([], [1.0]) == (0, 1, 0, [])
    assert dataset_eval.event_match([1.0, 2.0], []) == (0, 0, 2, [])


def test_summary_pools_events_and_averages_counts_like_the_team_report():
    # the same numbers as the team's eval/midterm/test_metrics.py: MAE 1.5, exact 0, OBO 0.5, events 2/2/1, F1 4/7
    rows = [dict(count=2, predicted=1, timed=False, timed_predicted=0, timed_truth=0, matched=0,
                 event=dict(tp=1, fp=0, fn=1, delays=[-.2])),
            dict(count=1, predicted=3, timed=False, timed_predicted=0, timed_truth=0, matched=0,
                 event=dict(tp=1, fp=2, fn=0, delays=[.4]))]
    summary = dataset_eval.summarise(rows)
    assert (summary["videos"], summary["mae"], summary["exact"], summary["within_one"]) == (2, 1.5, 0.0, 0.5)
    assert (summary["event_tp"], summary["event_fp"], summary["event_fn"]) == (2, 2, 1)
    assert summary["event_f1"] == round(4 / 7, 3) and summary["delay_median"] == pytest.approx(.1)
    empty = dataset_eval.summarise([dict(count=1, predicted=1, timed=False, timed_predicted=0, timed_truth=0, matched=0, event=None)])
    assert empty["event_videos"] == 0 and empty["event_f1"] is None and empty["valid_frame_ratio"] is None


def test_event_row_prefers_the_team_clock_and_needs_complete_labels_otherwise():
    truth = [(0., 1., 2.), (2., 3., 4.)]
    by_frames = dataset_eval.event_row("squat/a.mp4", True, truth, [2.1, 4.3], None)
    assert (by_frames["tp"], by_frames["fp"], by_frames["fn"], by_frames["source"]) == (2, 0, 0, "label_frames")
    assert dataset_eval.event_row("squat/b.mp4", False, truth, [2.1], None) is None  # an undecided label, no team clock
    by_clock = dataset_eval.event_row("squat/b.mp4", False, truth, [3.4, 9.0], {"squat/b.mp4": [3.3]})
    assert (by_clock["tp"], by_clock["fp"], by_clock["fn"], by_clock["source"]) == (1, 1, 0, "team_clock")


def result(source, count, reps, joint=None, **extra):
    """An analyze_plate_video result with only the fields describe() reads."""
    spans = lambda items: [dict(start=s, end=e, duration=e - s) for s, e in items]
    data = dict(rep_count=count, repetitions=spans(reps), source_fps=30., fps=15., duration_seconds=12., valid_frame_ratio=.9,
                count_source=source, **extra)
    if source == "plate":
        data.update(pose_rep_count=len(joint), pose_repetitions=spans(joint), rules_version="plate-rules",
                    count_review=dict(status="consistent" if len(joint) == count else "mismatch", plate_count=count, joint_count=len(joint)),
                    plate=dict(tracking_ratio=.97, repetitions=[dict(start=s, back=e) for s, e in reps]))
    return data


def test_describe_keeps_the_path_and_both_counts():
    plate = pipeline_eval.describe(result("plate", 2, [(0., 2.), (2., 4.)], joint=[(.1, 2.1)]))
    assert (plate["count"], plate["source"], plate["joint_count"], plate["review"], plate["tracking"]) == (2, "plate", 1, "mismatch", .97)
    assert plate["plate_reps"] == [[0., 2.], [2., 4.]] and plate["joint_reps"] == [[.1, 2.1]] and plate["fallback"] is None
    fallback = pipeline_eval.describe(result("joint", 1, [(.5, 3.)], plate_fallback=dict(reason="person_selection", tracking_ratio=.8),
        plate_association=dict(status="unverified", reason="insufficient_evidence", repetitions=[dict(passed=True), dict(passed=False)])))
    assert (fallback["count"], fallback["joint_count"], fallback["fallback"], fallback["association"]) == (1, 1, "person_selection", "unverified")
    assert fallback["association_reps"] == [True, False] and fallback["plate_reps"] == [] and fallback["tracking"] == .8


def test_wrist_visibility_counts_confident_wrists_inside_the_plate_repetitions():
    def frame(time, left, right):
        points = [[.5, .5, .9]] * 17
        points[9], points[10] = [.4, .5, left], [.6, .5, right]
        return dict(time=time, keypoints=points)
    pose = dict(frames=[frame(0., .9, .1), frame(1., .2, .3), frame(2., .1, .6), dict(time=3., keypoints=[]), frame(9., .9, .9)])
    inside = pipeline_eval.wrist_visibility(pose, [[0., 3.]])  # the frame at 9 s is outside the repetition
    assert inside == {"frames": 4, "with_pose": 3, "confident_share": .5, "median_best": .6}
    assert pipeline_eval.wrist_visibility(pose, [])["frames"] == 5  # no plate repetition: the whole video
    assert pipeline_eval.wrist_visibility(dict(frames=[]), []) == {"frames": 0, "with_pose": 0, "confident_share": None, "median_best": None}


def test_pipeline_score_groups_by_method_path_and_selection(dataset, tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    versions = {"plate_rules": "x"}
    a = pipeline_eval.describe(result("plate", 2, [(0., 2.), (2., 4.)], joint=[(0., 2.1), (2.2, 4.2)]))
    b = pipeline_eval.describe(result("joint", 3, [(.5, 3.3), (4.7, 7.6), (8.6, 10.)],
        plate_fallback=dict(reason="person_selection", tracking_ratio=.8), plate_association=dict(status="unverified", repetitions=[])))
    c = pipeline_eval.describe(result("plate", 2, [(0., .6), (.7, 1.)], joint=[(.3, 1.)]))  # the plate counts one too many
    records = [dict(key="squat/a.mp4", asks_person=False, final=a, plate_only=dict(count=2, reps=a["plate_reps"], tracking=.97), versions=versions, total_seconds=1.),
               dict(key="squat/b.mp4", asks_person=True, final=dict(b, count=99), plate_only=dict(count=0, reps=[], tracking=0.), versions=versions),
               dict(key="squat/b.mp4", asks_person=True, final=b, plate_only=dict(count=2, reps=[[.5, 3.3], [4.7, 7.6]], tracking=.8), versions=versions, total_seconds=2.),
               dict(key="deadlift/c.mp4", asks_person=False, final=c, plate_only=dict(count=2, reps=c["plate_reps"], tracking=.97), versions=versions, total_seconds=3.)]
    (out / "videos.jsonl").write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in records) + "\n", encoding="utf-8")
    assert pipeline_eval.load_records(out)["squat/b.mp4"]["final"]["count"] == 3  # the later record of a key wins

    labels = dataset_eval.read_labels(dataset)
    summary = pipeline_eval.score_step(labels, out, {"squat/b.mp4": [3.3, 7.566]}, eligible={"squat/a.mp4", "deadlift/c.mp4"})
    groups = summary["groups"]
    assert summary["skipped"] == {"not run": 1}  # benchpress/missing.mp4 has a label but no record
    assert groups["integrated"]["all"]["videos"] == 3 and groups["integrated"]["all"]["mae"] == round(1 / 3, 3)
    assert groups["joint"]["all"]["exact"] == 1.0 and groups["plate_only"]["all"]["exact"] == round(1 / 3, 3)
    assert groups["integrated"]["path:plate"]["videos"] == 2 and groups["integrated"]["path:joint:person_selection"]["videos"] == 1
    assert groups["integrated"]["selected"]["videos"] == 1 and groups["integrated"]["eligible"]["videos"] == 2
    assert groups["integrated"]["not_eligible"]["videos"] == 1 and "eligible/type:deadlift" in groups["integrated"]
    # completion events: a (label frames, both within 0.5 s), b (team clock, 2 of its 3 ends match), c (1 label, 2 plate ends)
    assert (groups["integrated"]["all"]["event_tp"], groups["integrated"]["all"]["event_fp"], groups["integrated"]["all"]["event_fn"]) == (5, 2, 0)
    assert summary["agreement"]["all"] == {"both": 1, "same_count": 1, "joint_only": 2}
    assert summary["agreement"]["selected"] == {"joint_only": 1, "same_count": 0}
    assert summary["selection"] == {"person_selection | unfiltered track: not recorded": {"videos": 1, "integrated_right": 1, "joint_right": 1, "plate_only_right": 0}}
    assert summary["seconds"] == 6.0 and not summary["mixed_versions"]
    text = (out / "summary.md").read_text(encoding="utf-8")
    assert "| all | integrated | 3 |" in text and "| joint:person_selection | 1 |" in text
    saved = json.loads((out / "score.json").read_text(encoding="utf-8"))
    assert {row["key"] for row in saved["videos"]["integrated"]} == {"squat/a.mp4", "squat/b.mp4", "deadlift/c.mp4"}
