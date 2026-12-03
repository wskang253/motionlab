"""2026-11-08 feature audit fixes: 0-rep handling, own-analysis status, upload conversion rules."""
import json

import pytest

from app import media, plate
from app.plate_report import build_report
from test_plate_report import synthetic, api, _complete  # noqa: F401  (fixture reuse)


# --- 0 reps -----------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize('frames,reason', [(0, 'no_plate'), (40, 'no_reps')])
def test_plate_upload_without_repetitions_keeps_the_joint_result(monkeypatch, tmp_path, frames, reason):
    """15 of 36 labelled videos used to end at 0 reps (or fail) while the joint counter found them."""
    import app.plate_vendor.jobs as jobs
    monkeypatch.setattr(plate, 'validate_video', lambda p: {'duration': 10.})
    monkeypatch.setattr(plate, 'model_path', lambda: tmp_path / 'plate.onnx')
    monkeypatch.setattr(plate, 'model_digest', lambda p: 'digest')
    (tmp_path / 'plate.onnx').write_bytes(b'x')
    monkeypatch.setattr(jobs, 'process_video', lambda *a, **k: (
        {'plate_frames': frames, 'frames': 100, 'sets': [], 'width': 640, 'height': 480}, [], {'t': [], 'y': []}))
    monkeypatch.setattr(plate, 'analyze_video', lambda *a, **k: {'rep_count': 4, 'repetitions': [{}] * 4, 'frames': [],
                                                                  'feedback': ['관절 메모']})
    result = plate.analyze_plate_video(tmp_path / 'v.mp4', 'squat', {'plate_mm': 450})
    assert result['rep_count'] == 4 and result['count_source'] == 'joint' and 'plate' not in result
    assert result['plate_fallback']['reason'] == reason and result['plate_fallback']['options']['plate_mm'] == 450
    assert result['feedback'][0] == plate.FALLBACK_NOTES[reason] and result['feedback'][1] == '관절 메모'


@pytest.mark.parametrize('exercise,plate_frames,joint_count,expected', [
    ('squat', 30, 3, 'joint'),        # tracked 30% and the joint counter found more: the joint count is recorded
    ('squat', 79, 3, 'joint'),        # just below the 0.8 threshold
    ('squat', 80, 3, 'plate'),        # at the threshold the plate count stays
    ('squat', 30, 1, 'plate'),        # the joint count is not above the plate count
    ('bench_press', 30, 3, 'plate'),  # bench press: the joint counter was worse there
    ('deadlift', 30, 3, 'plate'),
])
def test_squat_with_low_plate_tracking_records_the_larger_joint_count(monkeypatch, tmp_path, exercise, plate_frames, joint_count, expected):
    import app.plate_vendor.jobs as jobs
    monkeypatch.setattr(plate, 'validate_video', lambda p: {'duration': 4.})
    monkeypatch.setattr(plate, 'model_path', lambda: tmp_path / 'plate.onnx')
    monkeypatch.setattr(plate, 'model_digest', lambda p: 'digest')
    (tmp_path / 'plate.onnx').write_bytes(b'x')
    values = {'start': 0., 'far_in': 1., 'far_out': 1.2, 'back': 2., 'down': 1., 'up': .8, 'rom_m': .5, 'v_mean': .6, 'blank': 0}
    rows = [{'t': t / 10, 'plate': {'used': True, 'box': [100, 100, 200, 200], 'center': [150, 150], 'src': 'det'}} for t in range(40)]
    monkeypatch.setattr(jobs, 'process_video', lambda *a, **k: (
        {'plate_frames': plate_frames, 'frames': 100, 'sets': [{'set': 1, 'rep_values': [values], 'sentences': []}],
         'width': 640, 'height': 480, 'detector_execution': {'requested': 'auto', 'providers': ['CPUExecutionProvider'], 'fallback_reason': 'gpu_not_faster'}}, rows, {'t': [0., 1., 2.], 'y': [.5, .1, .5]}))
    # Joint repetitions end while the plate is detected (0-3.9 s), so the path switch adds none of them.
    joint_reps = [{'index': i + 1, 'start': i + .5, 'end': i + 1.5, 'duration': 1., 'phases': [], 'quality': .9, 'metrics': {}}
                  for i in range(joint_count)]
    joint = lambda *a, **k: {'rep_count': joint_count, 'repetitions': joint_reps, 'frames': [], 'feedback': ['관절 메모']}
    monkeypatch.setattr(plate, 'analyze_video', joint)
    result = plate.analyze_plate_video(tmp_path / 'v.mp4', exercise, {'plate_mm': 450})
    assert result['count_paths']['joint_added'] == 0 and result['count_paths']['plate_counted'] == 1
    assert result['plate_execution']['fallback_reason'] == 'gpu_not_faster'
    assert result['plate_execution']['providers'] == ['CPUExecutionProvider']
    assert result['count_source'] == expected
    if expected == 'joint':
        assert result['rep_count'] == joint_count and 'plate' not in result
        assert result['plate_fallback']['reason'] == 'low_plate_tracking' and result['plate_fallback']['plate_count'] == 1
        assert result['plate_fallback']['tracking_ratio'] == plate_frames / 100
        assert result['feedback'][0] == plate.FALLBACK_NOTES['low_plate_tracking'] and result['feedback'][1] == '관절 메모'
    else:
        assert result['rep_count'] == 1 and result['plate']['tracking_ratio'] == plate_frames / 100
        assert result['rules_version'] == plate.RULES_VERSION == 'team-plate-motionlab-1.5.0'


def test_reference_without_repetitions_keeps_my_values_and_says_why():
    ref = synthetic(down=1.0)
    ref['plate']['repetitions'] = []
    report = build_report('squat', synthetic(down=1.6), ref)
    json.dumps(report, allow_nan=False)
    assert report['has_ref'] is False and report['ref_issue'] == 'no_reps'
    knee = report['angle_judgments']['FAR']['knee']  # used to be blank whenever the reference had no repetition
    assert knee['mu'] is not None and knee['n'] == 5


def test_a_finished_reference_with_zero_reps_cannot_be_linked(api):
    app, client, video = api
    mine = _complete(app, client, video, synthetic())
    r = client.post('/api/references', files={'file': ('clip.mp4', video, 'video/mp4')},
                    data={'exercise': 'squat', 'plate_options': json.dumps({'plate_mm': 450})})
    job = app.state.storage.claim_next()
    assert app.state.storage.complete(job['id'], job['generation'], {**synthetic(), 'rep_count': 0})
    linked = client.post(f'/api/sessions/{mine}/reference', json={'reference_id': r.json()['reference']['id']})
    assert linked.status_code == 400 and '완료 반복' in linked.json()['detail']


def test_speed_loss_reads_the_same_on_the_card_and_in_the_ai_facts():
    from app.plate_report import feedback_bundle
    from app.plate_vendor.llm_feedback.payload import build_payload
    analysis = synthetic()
    report = build_report('squat', analysis, None)
    card = next(c for c in report['findings']['cards'] if c['kind'] == 'inset')
    fact = next(f for f in build_payload(feedback_bundle('squat', analysis, None))['facts'] if f['id'] == 'speed_change')
    assert card['text'] in fact['display_sentence'] and '회차' in card['text'] and 'rep' not in card['text']


# --- own analysis vs someone else's ------------------------------------------------------------------------------------

def test_health_says_when_the_running_analysis_is_mine(api):
    app, client, video = api
    sid = client.post('/api/sessions/upload', files={'file': ('clip.mp4', video, 'video/mp4')},
                      data={'exercise': 'squat', 'plate_options': json.dumps({'plate_mm': 450})}).json()['session']['id']
    app.state.storage.claim_next()  # now processing on the server
    assert client.get('/api/health').json()['busy_mine'] is False  # nothing holds the execution lock in this test
    real = app.state.execution_lock
    app.state.execution_lock = type('Held', (), {'locked': lambda self: True})()  # the worker is analysing
    try:
        assert client.get('/api/health').json()['busy_mine'] is True
        client.cookies.clear()
        assert client.get('/api/health').json()['busy_mine'] is False  # someone else (no cookie) is not told
    finally:
        app.state.execution_lock = real
    assert sid


# --- uploads -----------------------------------------------------------------------------------------------------------

def test_mov_and_large_files_are_converted_and_need_ffmpeg(monkeypatch, tmp_path):
    clip = tmp_path / 'a.mp4'
    clip.write_bytes(b'0')
    monkeypatch.setattr(media, '_tool', lambda name: None)
    monkeypatch.setattr(media, '_pyav', lambda: None)  # neither ffmpeg nor PyAV
    assert media.needs_conversion(clip, '.mov', 10)
    assert media.needs_conversion(clip, '.mp4', media.MAX_UPLOAD_BYTES + 1)
    assert not media.needs_conversion(clip, '.mp4', 10)  # no probe tool: validate_video decides as before
    with pytest.raises(ValueError, match='MP4'):
        media.convert_video(clip)
    monkeypatch.setattr(media, 'probe', lambda p: {'codec': 'hevc', 'width': 1920, 'height': 1080})
    assert media.needs_conversion(clip, '.mp4', 10)
    monkeypatch.setattr(media, 'probe', lambda p: {'codec': 'h264', 'width': 3840, 'height': 2160})
    assert media.needs_conversion(clip, '.mp4', 10)
    monkeypatch.setattr(media, 'probe', lambda p: {'codec': 'h264', 'width': 1080, 'height': 1920})
    assert not media.needs_conversion(clip, '.mp4', 10)


def test_live_recording_webm_with_the_time_base_as_frame_rate_is_converted(monkeypatch, tmp_path):
    """Chrome MediaRecorder WebM: OpenCV reports 1000 fps (the 1/1000 time base) and no frame count; it is converted to MP4
    first instead of failing validation (2026-12-03 user report: the live recording could not be saved)."""
    import cv2
    clip = tmp_path / 'live.webm'
    clip.write_bytes(b'0')
    rate = {'fps': 1000.}

    class Capture:
        def __init__(self, *_): pass
        def isOpened(self): return True
        def get(self, prop): return {cv2.CAP_PROP_FPS: rate['fps'], cv2.CAP_PROP_FRAME_COUNT: -9.2e18}.get(prop, 0)
        def release(self): pass
    monkeypatch.setattr(cv2, 'VideoCapture', Capture)
    monkeypatch.setattr(media, 'probe', lambda p: {'codec': 'vp8', 'width': 640, 'height': 480})
    assert media.unusable_rate(clip) and media.needs_conversion(clip, '.webm', 10)
    with pytest.raises(ValueError, match='재생 시간'):
        media.validate_video(clip)  # what the upload used to answer
    rate['fps'] = 30.
    assert not media.needs_conversion(clip, '.webm', 10)
    rate['fps'] = 1000.
    assert not media.needs_conversion(clip, '.mp4', 10)  # only WebM is checked this way

def test_mov_upload_without_ffmpeg_gets_a_clear_message(api, monkeypatch):
    app, client, video = api
    monkeypatch.setattr(media, '_tool', lambda name: None)
    monkeypatch.setattr(media, '_pyav', lambda: None)
    r = client.post('/api/sessions/upload', files={'file': ('IMG_0001.MOV', video, 'video/quicktime')},
                    data={'exercise': 'squat', 'plate_options': json.dumps({'plate_mm': 450})})
    assert r.status_code == 400 and 'MP4' in r.json()['detail']
    assert client.post('/api/sessions/upload', files={'file': ('a.avi', video, 'video/x-msvideo')},
                       data={'exercise': 'squat'}).status_code == 415



def _clip(path, codec='mpeg4', frames=12, rotation=0):
    """A tiny synthetic clip: a white square moving right on black, 24 fps, 128x96 coded pixels."""
    import av
    import numpy as np
    with av.open(str(path), 'w') as out:
        stream = out.add_stream(codec, rate=24)
        stream.width, stream.height, stream.pix_fmt = 128, 96, 'yuv420p'
        if rotation:
            stream.set_display_rotation(rotation)
        for i in range(frames):
            image = np.zeros((96, 128, 3), np.uint8)
            image[20:60, 8 + 6 * i:48 + 6 * i] = 255
            out.mux(stream.encode(av.VideoFrame.from_ndarray(image, format='rgb24')))
        out.mux(stream.encode(None))
    return path


def test_offline_without_ffmpeg_converts_mp4v_with_pyav(monkeypatch, tmp_path):
    """2026-11-30: an MPEG-4 Part 2 (mp4v) .mp4 played black in the offline edition (no ffmpeg/ffprobe, stored as-is).
    PyAV now probes it as not browser-playable and converts it to H.264 with the same frames and duration."""
    pytest.importorskip('av')
    if media._pyav() is None:
        pytest.skip('PyAV without libx264')
    import av
    monkeypatch.setattr(media, '_tool', lambda name: None)
    clip = _clip(tmp_path / 'bench.mp4')
    assert media.probe(clip)['codec'] == 'mpeg4'
    assert media.needs_conversion(clip, '.mp4', clip.stat().st_size)
    media.require_converter()
    out = media.convert_video(clip)
    with av.open(str(out)) as c:
        s = c.streams.video[0]
        assert (s.codec_context.name, s.width, s.height) == ('h264', 128, 96)
        assert sum(1 for _ in c.decode(s)) == 12
    assert not media.needs_conversion(out, '.mp4', out.stat().st_size)
    assert media.validate_video(out)['frames'] == 12
    with pytest.raises(ValueError, match='취소'):
        media.convert_video(clip, cancelled=lambda: True)


def test_pyav_conversion_applies_display_rotation(monkeypatch, tmp_path):
    """Like ffmpeg's autorotate: a phone clip stored landscape with a 90° display rotation becomes portrait pixels."""
    pytest.importorskip('av')
    if media._pyav() is None:
        pytest.skip('PyAV without libx264')
    import av
    monkeypatch.setattr(media, '_tool', lambda name: None)
    clip = _clip(tmp_path / 'phone.mp4', codec='libx264', rotation=-90)
    out = media.convert_video(clip)
    with av.open(str(out)) as c:
        frame = next(c.decode(video=0))
        assert (frame.width, frame.height, frame.rotation) == (96, 128, 0)
    assert media._fit(3840, 2160, 1920, 1080) == (1920, 1080) and media._fit(1080, 1920, 1920, 1080) == (1080, 1920)
    assert media._fit(640, 360, 1920, 1080) == (640, 360)


# --- 내 PC 분석 도우미 removed (2026-11-08): server or offline edition only ---------------------------------------------

def test_helper_routes_are_gone_and_uploads_always_queue_on_the_server(api):
    app, client, video = api
    paths = {r.path for r in app.routes}
    assert not any('local-' in p for p in paths)
    r = client.post('/api/sessions/upload', files={'file': ('clip.mp4', video, 'video/mp4')},
                    data={'exercise': 'squat', 'analyzer': 'local', 'plate_options': json.dumps({'plate_mm': 450})})
    session = r.json()['session']
    assert r.status_code == 201 and session['status'] == 'queued' and not session.get('analyzer')  # old field ignored


def test_records_left_waiting_for_a_helper_go_to_the_server_queue(tmp_path):
    from app.storage import Storage
    store = Storage(tmp_path)
    clip = tmp_path / 'v.mp4'
    clip.write_bytes(b'x')
    owner, _ = store.create_owner()
    row = store.create_session(owner=owner, kind='session', title='t', exercise='squat', input_type='upload', filename='v.mp4',
                               temporary_path=clip, mime='video/mp4', size=1, duration=1., request_key=None)
    with store.connection() as db:  # an old record a helper never finished
        db.execute("UPDATE sessions SET status='processing', analyzer='local' WHERE id=?", (row['id'],))
    assert store.requeue_stale_local(0) == 1
    with store.connection() as db:
        status, analyzer = db.execute('SELECT status, analyzer FROM sessions WHERE id=?', (row['id'],)).fetchone()
    assert status == 'queued' and analyzer is None
