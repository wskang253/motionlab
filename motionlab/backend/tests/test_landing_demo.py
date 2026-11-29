"""Public examples must preserve measured values and reject mismatched/malformed input."""
import copy
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

spec = importlib.util.spec_from_file_location('landing_demo', Path(__file__).resolve().parents[2] / 'scripts/make_landing_demo.py')
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)


def export():
    return {'session': {'title': 'not exported'}, 'analysis': {
        'exercise': 'squat', 'duration_seconds': 5,
        'frames': [{'time': 0, 'keypoints': [[.2, .4, .9]] * 17,
                    'keypoints3d': [[-.3, 1.2, -.1]] * 17, 'angles': {'knee': 123.4567, 'missing': None}}],
        'plate': {'width': 100, 'height': 50, 'options': {'plate_mm': 400, 'load_kg': 62.5},
                  'frames': [{'time': 0, 'center': [1, 1]}, {'time': .1, 'center': None}, {'time': .2, 'center': [50, 25]}],
                  'repetitions': [{'start': 1, 'far_in': 2, 'far_out': 2.2, 'back': 4,
                                   'rom_cm': 43.21, 'down': 1, 'pause': .2, 'up': 1.8, 'velocity_m_s': .24123,
                                   'knots': [[1, 1.5, 2, 2.2, 3, 4], [0, .1, .49, .51, .8, 1]]}]}}}


def test_measured_metadata_and_optional_pose_data_are_preserved_without_private_session():
    source = export()
    original = copy.deepcopy(source)
    out = demo.convert(source)
    assert source == original
    assert out['source'] == 'motionlab-offline-export'
    assert 'session' not in out
    assert (out['plate_mm'], out['load_kg']) == (400, 62.5)
    assert out['plate'] == [[0, .01, .02], [.2, .5, .5]]  # near-origin pixels also normalize
    assert out['frames'][0][1] == [[.2, .4, .9]] * 17
    assert out['frames3d'][0][1] == [[-.3, 1.2, -.1]] * 17
    assert out['angles'] == [[0, {'knee': 123.457}]]
    assert out['reps'][0]['knots'] == source['analysis']['plate']['repetitions'][0]['knots']
    assert out['reps'][0]['speed'] == .2412
    assert out['reps'][0]['rom'] == 43.21
    json.dumps(out, allow_nan=False)


def test_deadlift_keeps_lift_first_timestamps_but_down_up_metric_meanings():
    source = export()
    source['analysis']['exercise'] = 'deadlift'
    rep = source['analysis']['plate']['repetitions'][0]
    rep['down'], rep['up'] = 1.8, 1
    out = demo.convert(source)['reps'][0]
    assert (out['start'], out['bottom'], out['turn'], out['end']) == (1, 2, 2.2, 4)
    assert (out['down'], out['up']) == (1.8, 1)


@pytest.mark.parametrize('fps', [0, -1, float('nan'), float('inf'), True])
def test_invalid_fps_is_rejected(fps):
    with pytest.raises(ValueError, match='프레임'):
        demo.convert(export(), fps)


@pytest.mark.parametrize('field,value', [('width', 0), ('height', -2), ('width', 1.5), ('height', float('nan'))])
def test_invalid_dimensions_are_rejected(field, value):
    source = export()
    source['analysis']['plate'][field] = value
    with pytest.raises(ValueError):
        demo.convert(source)


@pytest.mark.parametrize('field,value', [('duration_seconds', 0), ('duration_seconds', float('nan'))])
def test_invalid_duration_is_rejected(field, value):
    source = export()
    source['analysis'][field] = value
    with pytest.raises(ValueError, match='영상 길이'):
        demo.convert(source)


@pytest.mark.parametrize('field,value', [('start', -1), ('far_in', 4.5), ('far_out', 1.8), ('back', 6),
                                       ('velocity_m_s', None), ('velocity_m_s', float('nan')), ('up', 0), ('rom_cm', 0)])
def test_invalid_rep_cannot_become_a_zero_or_reordered_measurement(field, value):
    source = export()
    source['analysis']['plate']['repetitions'][0][field] = value
    with pytest.raises(ValueError):
        demo.convert(source)


def test_overlapping_repetitions_and_decreasing_progress_are_rejected():
    source = export()
    source['analysis']['plate']['repetitions'].append(copy.deepcopy(source['analysis']['plate']['repetitions'][0]))
    with pytest.raises(ValueError, match='겹침'):
        demo.convert(source)
    source = export()
    source['analysis']['plate']['repetitions'][0]['knots'][1][3] = .2
    with pytest.raises(ValueError, match='단조'):
        demo.convert(source)


def test_real_fsm_fitted_boundaries_allow_small_reversal_and_neighbour_overlap():
    source = export()
    source['analysis']['exercise'] = 'bench_press'
    source['analysis']['duration_seconds'] = 11
    template = source['analysis']['plate']['repetitions'][0]
    timings = [(.268985, 1.518137, 1.450733, 2.424763),
               (2.5, 3.4, 3.6, 4.5),
               (4.55, 5.4, 5.7, 6.228365),
               (6.189633, 7, 7.2, 8.265405),
               (8.216191, 9, 9.2, 10)]
    source['analysis']['plate']['repetitions'] = [
        {**template, 'start': start, 'far_in': bottom, 'far_out': turn, 'back': end,
         'knots': [[start, bottom, bottom, end], [0, .49, .51, 1]]}
        for start, bottom, turn, end in timings]
    out = demo.convert(source)['reps']
    assert out[0]['turn'] == out[0]['bottom'] == 1.5181
    assert (out[2]['end'], out[3]['start']) == (6.2284, 6.1896)
    assert (out[3]['end'], out[4]['start']) == (8.2654, 8.2162)
    assert out[0]['knots'][0][1] == out[0]['knots'][0][2]  # duplicate times are measured data
    assert (out[0]['down'], out[0]['pause'], out[0]['up'], out[0]['speed']) == (1, .2, 1.8, .2412)
    source['analysis']['plate']['repetitions'][0]['far_out'] = 1.3
    with pytest.raises(ValueError, match='0.15초'):
        demo.convert(source)


def test_backend_nearest_frame_knots_can_extend_past_fitted_rep_bounds():
    source = export()
    rep = source['analysis']['plate']['repetitions'][0]
    rep['knots'] = [[.98, 1.5, 2, 2, 4.03], [0, .2, .49, .51, 1]]
    assert demo.convert(source)['reps'][0]['knots'] == rep['knots']
    rep['knots'][0][-1] = 4.16
    with pytest.raises(ValueError, match='진행률'):
        demo.convert(source)


@pytest.mark.parametrize('kp', [[[.2, .4, .9]] * 16, [[.2, .4, float('nan')]] * 17, [[.2, .4]] * 17, [[.2, .4, 1.1]] * 17])
def test_bad_pose_points_are_rejected(kp):
    source = export()
    source['analysis']['frames'][0]['keypoints'] = kp
    with pytest.raises(ValueError):
        demo.convert(source)


def test_thinning_keeps_corresponding_optional_frame_data_and_unknown_load():
    source = export()
    source['analysis']['plate']['options']['load_kg'] = None
    frame = source['analysis']['frames'][0]
    source['analysis']['frames'] = [{**copy.deepcopy(frame), 'time': t} for t in [0, .03, .1]]
    out = demo.convert(source, 10)
    assert [f[0] for f in out['frames']] == [0, .1]
    assert [f[0] for f in out['frames3d']] == [0, .1]
    assert [f[0] for f in out['angles']] == [0, .1]
    assert out['load_kg'] is None


def test_existing_asset_pair_is_untouched_until_explicit_overwrite(tmp_path):
    source = tmp_path / 'source.mp4'
    source.write_bytes(b'test-only content')
    out = tmp_path / 'public-demo'
    data = demo.convert(export())
    demo.write_pair(data, source, out, 'reference')
    json_file = out / 'squat-reference.json'
    video_file = out / 'squat-reference.mp4'
    before = (json_file.read_bytes(), video_file.read_bytes())
    source.write_bytes(b'replacement test-only content')
    with pytest.raises(ValueError, match='--overwrite'):
        demo.write_pair(data, source, out, 'reference')
    assert (json_file.read_bytes(), video_file.read_bytes()) == before
    demo.write_pair(data, source, out, 'reference', overwrite=True)
    assert video_file.read_bytes() == b'replacement test-only content'
    assert not list(out.glob('.*'))


def test_video_metadata_mismatch_is_rejected_and_capture_always_closed(tmp_path, monkeypatch):
    import cv2
    values = {cv2.CAP_PROP_FRAME_WIDTH: 100, cv2.CAP_PROP_FRAME_HEIGHT: 50,
              cv2.CAP_PROP_FPS: 30, cv2.CAP_PROP_FRAME_COUNT: 150}
    released = []
    capture = SimpleNamespace(isOpened=lambda: True, get=lambda key: values[key], release=lambda: released.append(True),
                              read=lambda: (True, SimpleNamespace(shape=(values[cv2.CAP_PROP_FRAME_HEIGHT], values[cv2.CAP_PROP_FRAME_WIDTH], 3))))
    monkeypatch.setattr(cv2, 'VideoCapture', lambda path: capture)
    data = demo.convert(export())
    demo.check_video(tmp_path / 'selected.mp4', data)
    values[cv2.CAP_PROP_FRAME_WIDTH] = 101
    with pytest.raises(ValueError, match='해상도'):
        demo.check_video(tmp_path / 'selected.mp4', data)
    values[cv2.CAP_PROP_FRAME_WIDTH] = 100
    values[cv2.CAP_PROP_FRAME_COUNT] = 300
    with pytest.raises(ValueError, match='길이'):
        demo.check_video(tmp_path / 'selected.mp4', data)
    assert len(released) == 3


def test_video_validation_uses_rotated_decoded_dimensions_instead_of_encoded_metadata(tmp_path, monkeypatch):
    import cv2
    values = {cv2.CAP_PROP_FRAME_WIDTH: 50, cv2.CAP_PROP_FRAME_HEIGHT: 100,
              cv2.CAP_PROP_FPS: 30, cv2.CAP_PROP_FRAME_COUNT: 150}
    capture = SimpleNamespace(isOpened=lambda: True, get=lambda key: values[key], release=lambda: None,
                              read=lambda: (True, SimpleNamespace(shape=(50, 100, 3))))
    monkeypatch.setattr(cv2, 'VideoCapture', lambda path: capture)
    demo.check_video(tmp_path / 'phone.mp4', demo.convert(export()))
