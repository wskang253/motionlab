"""Plate + pose path switch (team presentation 2026-11-19): plate reps while the plate is detected (+0.5 s), joint reps elsewhere."""
import pytest

from app import count_paths, plate
from app.count_paths import combine, plate_active, seen_intervals


def test_detections_merge_into_runs_and_klt_frames_are_not_detections():
    times = [0, .1, .2, .3, 1.5, 1.6, 2.0]
    sources = ['det', 'det_low', 'klt', 'det', 'det', 'lost', 'det']
    assert seen_intervals(times, sources) == [[0., .3], [1.5, 2.0]]  # 1.5 -> 2.0 gap 0.4 ≤ 0.5 merges
    assert seen_intervals([0, 1], ['klt', 'rim']) == []


@pytest.mark.parametrize('t,active', [(-.1, False), (0., True), (.8, True), (.8001, False), (1.4, False), (2.5, True), (2.51, False)])
def test_plate_path_stays_active_half_a_second_after_the_last_detection(t, active):
    assert plate_active([[0., .3], [1.5, 2.0]], t) is active


def test_each_repetition_counts_only_when_its_own_path_is_active():
    intervals = [[0., 4.], [10., 14.]]  # plate hidden 4.5-10 s
    plate_reps = [{'start': 0, 'back': 2.}, {'start': 2, 'back': 4.2}, {'start': 5, 'back': 7.}, {'start': 11, 'back': 13.}]
    joint_reps = [{'start': 0, 'end': 2.1}, {'start': 5, 'end': 6.}, {'start': 7, 'end': 9.}, {'start': 11, 'end': 13.1}]
    counted_plate, counted_joint, _ = combine(plate_reps, joint_reps, intervals, tail=False)
    assert [r['back'] for r in counted_plate] == [2., 4.2, 13.]  # 7.0 completed while the plate was hidden
    assert [r['end'] for r in counted_joint] == [6., 9.]


def _fake_video(monkeypatch, tmp_path, *, detected_until, joint_ends):
    import app.plate_vendor.jobs as jobs
    monkeypatch.setattr(plate, 'validate_video', lambda p: {'duration': 10.})
    monkeypatch.setattr(plate, 'model_path', lambda: tmp_path / 'plate.onnx')
    monkeypatch.setattr(plate, 'model_digest', lambda p: 'digest')
    (tmp_path / 'plate.onnx').write_bytes(b'x')
    values = {'start': 0., 'far_in': 1., 'far_out': 1.2, 'back': 2., 'down': 1., 'up': .8, 'rom_m': .5, 'v_mean': .6, 'blank': 0}
    rows = [{'t': t / 10, 'plate': {'used': t / 10 <= detected_until, 'box': [100, 100, 200, 200], 'center': [150, 150],
                                    'src': 'det' if t / 10 <= detected_until else 'lost'}} for t in range(100)]
    monkeypatch.setattr(jobs, 'process_video', lambda *a, **k: (
        {'plate_frames': 100, 'frames': 100, 'sets': [{'set': 1, 'rep_values': [values], 'sentences': []}],
         'width': 640, 'height': 480}, rows, {'t': [0., 1., 2.], 'y': [.5, .1, .5]}))
    joint_reps = [{'index': i + 1, 'start': end - 1., 'end': end, 'duration': 1.,
                   'phases': [{'name': 'down', 'start': end - 1., 'end': end - .5}], 'quality': .9, 'metrics': {'x': 1}}
                  for i, end in enumerate(joint_ends)]
    frames = [{'time': t / 10, 'quality': .9} for t in range(100)]
    monkeypatch.setattr(plate, 'analyze_video', lambda *a, **k: {'rep_count': len(joint_reps), 'repetitions': joint_reps,
                                                                  'frames': frames, 'feedback': []})


def test_upload_result_adds_joint_repetitions_from_the_plate_gap(monkeypatch, tmp_path):
    _fake_video(monkeypatch, tmp_path, detected_until=3., joint_ends=[2.1, 4., 5.])  # plate hidden after 3.5 s; set ends by 5.0 s
    result = plate.analyze_plate_video(tmp_path / 'v.mp4', 'squat', {'plate_mm': 450})
    assert result['count_source'] == 'plate' and result['rep_count'] == 3
    assert [r['source'] for r in result['repetitions']] == ['plate', 'joint', 'joint']
    assert [r['index'] for r in result['repetitions']] == [0, 1, 2]
    assert len(result['plate']['repetitions']) == 1  # plate measurements stay plate-only
    paths = result['count_paths']
    assert paths['version'] == count_paths.VERSION and paths['hold_s'] == .5
    assert (paths['plate_reps'], paths['plate_counted'], paths['joint_added'], paths['plate_dropped']) == (1, 1, 2, [])
    review = result['count_review']
    assert review['joint_added'] == 2 and review['plate_count'] == 1 and review['difference'] == 0
    assert '관절 2회' in review['message'] and '합친 3회' in review['message']
    assert [f['rep_count'] for f in result['frames'] if f['time'] in (3.9, 4., 5.)] == [1, 2, 3]
    assert result['pose_rep_count'] == 3 and len(result['pose_repetitions']) == 3


def test_plate_visible_throughout_keeps_the_plate_count(monkeypatch, tmp_path):
    _fake_video(monkeypatch, tmp_path, detected_until=9.9, joint_ends=[2.1, 5.])
    result = plate.analyze_plate_video(tmp_path / 'v.mp4', 'bench_press', {'plate_mm': 450})
    assert result['rep_count'] == 1 and [r['source'] for r in result['repetitions']] == ['plate']
    assert result['count_review']['status'] == 'mismatch' and '원판 기준 1회와 관절 기준 2회' in result['count_review']['message']


def test_plate_repetition_finished_after_the_hold_is_replaced_by_the_joint_path(monkeypatch, tmp_path):
    _fake_video(monkeypatch, tmp_path, detected_until=1.0, joint_ends=[2.2])  # plate rep completes at 2.0 > 1.0 + 0.5
    result = plate.analyze_plate_video(tmp_path / 'v.mp4', 'deadlift', {'plate_mm': 450})
    assert result['rep_count'] == 1 and [r['source'] for r in result['repetitions']] == ['joint']
    assert result['plate']['repetitions'] == [] and result['count_paths']['plate_dropped'] == [[0., 2.]]


def test_no_counted_repetition_on_either_path_keeps_the_joint_result(monkeypatch, tmp_path):
    _fake_video(monkeypatch, tmp_path, detected_until=1.0, joint_ends=[])
    result = plate.analyze_plate_video(tmp_path / 'v.mp4', 'squat', {'plate_mm': 450})
    assert result['count_source'] == 'joint' and result['plate_fallback']['reason'] == 'no_reps'
    assert result['count_paths']['plate_dropped'] == [[0., 2.]]


def test_joint_repetitions_long_after_the_last_plate_repetition_are_not_counted(monkeypatch, tmp_path):
    """1.1.0: the bar is racked, the plate leaves the picture and the lifter keeps moving (fixed test list: stu10_9)."""
    _fake_video(monkeypatch, tmp_path, detected_until=3., joint_ends=[2.1, 4., 7., 9.])
    result = plate.analyze_plate_video(tmp_path / 'v.mp4', 'bench_press', {'plate_mm': 450})
    paths = result['count_paths']
    assert paths['tail_until'] == 5.  # last plate rep at 2.0 s + max(2 s, 1.5 × 2 s)
    assert paths['joint_after_set'] == [[6., 7.], [8., 9.]] and paths['joint_added'] == 1
    assert result['rep_count'] == 2 and [r['source'] for r in result['repetitions']] == ['plate', 'joint']
    assert result['count_review']['difference'] == 2 - 4


@pytest.mark.parametrize('lengths,limit', [([1., 1.2, 1.], 12. + 2.), ([3., 4., 3.], 12. + 4.5)])
def test_after_set_limit_follows_the_repetition_length(lengths, limit):
    reps = [{'start': 10. - n, 'back': 10.} for n in lengths[:-1]] + [{'start': 12. - lengths[-1], 'back': 12.}]
    assert count_paths.tail_limit(reps) == pytest.approx(limit)
    assert count_paths.tail_limit([]) is None


def test_no_counted_plate_repetition_means_no_after_set_limit():
    _, joint, after = combine([], [{'start': 0, 'end': 30.}], [])
    assert len(joint) == 1 and after == []
