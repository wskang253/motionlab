"""Team template3 report data rebuilt from saved MotionLab plate analyses."""
import json
import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import plate as plate_module
from app.main import create_app
from app.plate import progress_knots
from app.plate_report import build_report, video_view


def synthetic(n=5, down=1.0, knee_bottom=80., fps=24., plate_mm=450., height_cm=None):
    """A squat set: plate depth goes 0 -> 50 cm -> 0 per rep; 3D knee bends to knee_bottom degrees."""
    reps, frames, pose = [], [], []
    t0, up, pause = .5, .8, .1
    for i in range(n):
        s = t0 + i * (down + pause + up + .6)
        reps.append(dict(n=i + 1, set=1, start=s, far_in=s + down, far_out=s + down + pause, back=s + down + pause + up,
                         rom_cm=50., down=down, pause=pause, far_pause=pause, up=up, velocity_m_s=.5 / up * (1 - .03 * i),
                         blank='', far_dist_m=.5))
    duration = reps[-1]['back'] + 1

    def depth_at(t):
        for r in reps:
            if r['start'] <= t <= r['far_in']:
                return 50 * (t - r['start']) / (r['far_in'] - r['start'])
            if r['far_in'] < t < r['far_out']:
                return 50.
            if r['far_out'] <= t <= r['back']:
                return 50 * (r['back'] - t) / (r['back'] - r['far_out'])
        return 0.

    times = np.arange(0, duration, 1 / fps)
    depth = np.array([depth_at(t) for t in times])
    for t, d in zip(times, depth):
        frames.append(dict(time=float(t), center=[500., 300 + 4 * d], box=[450., 250 + 4 * d, 550., 350 + 4 * d],
                           depth_cm=float(d), source='det'))
    for r in reps:
        r['knots'] = progress_knots(r, times, depth)
        r['loss_pct'], r['power_w'] = 0., None
    for t in np.arange(0, duration, 1 / 12):
        bend = depth_at(t) / 50  # 0 standing, 1 bottom
        knee = math.radians(180 - (180 - knee_bottom) * bend)
        knee_y, shin = .45, .45
        q = [[0., 0., 0.] for _ in range(17)]
        for hip, kn, an in ((1, 2, 3), (4, 5, 6)):
            q[hip], q[kn] = [0., 0., 0.], [0., knee_y, 0.]
            # knee->hip points up (y down camera space); rotate by the knee angle for the shin
            q[an] = [shin * math.sin(knee), knee_y - shin * math.cos(knee), 0.]
        for sh in (11, 14):
            q[sh] = [.1 * bend, -.5, 0]
        q[9], q[10] = [.1 * bend, -.6, 0], [.1 * bend, -.7, 0]
        for j in (12, 13, 15, 16):
            q[j] = [.2, -.3, 0]
        kp = [[.5, .1 + .05 * k, .9] for k in range(17)]
        pose.append(dict(time=float(t), keypoints=kp, keypoints3d=q, foot_keypoints=[[.5, .95, .9]] * 6, quality=.9))
    return dict(schema_version=2, engine='plate+rtmpose', fps=12., source_fps=fps, duration_seconds=duration,
                frames=pose, plate=dict(version=1, options=dict(plate_mm=plate_mm, load_kg=None, height_cm=height_cm),
                                        width=1000, height=800, tracking_ratio=1., frames=frames, repetitions=reps,
                                        geometry=dict(angle_deg=20., angle_reliable=True, distance_m=2.)))


def test_slower_lowering_and_deeper_knee_become_numbered_findings():
    report = build_report('squat', synthetic(down=1.6, knee_bottom=70.), synthetic(down=1.0, knee_bottom=95.))
    json.dumps(report, allow_nan=False)
    keys = {s['key'] for s in report['sentences']}
    assert any(k.startswith('vs_ref.down') for k in keys)
    cards = report['findings']['cards']
    assert [c['no'] for c in cards] == list(range(1, len(cards) + 1))
    assert any('내리는' in c['text'] for c in cards)
    assert any(c.get('key') == 'knee' and '더 굽혔습니다' in c['text'] for c in cards)
    knee = report['angle_judgments']['FAR']['knee']
    assert knee['hit'] and knee['mu'] < knee['mr']
    assert len(report['user']['reps']) == 5 and report['user']['reps'][0]['mid_down'] is not None


def test_record_only_report_has_no_reference_cards_and_no_fabricated_reference():
    report = build_report('squat', synthetic(), None)
    assert report['has_ref'] is False and report['ref'] is None
    assert all(c['kind'] != 'ref' for c in report['findings']['cards'])
    assert report['angle_judgments']['FAR']['knee']['mr'] is None


def test_old_results_without_far_dist_do_not_report_zero_rep_skip():
    old = synthetic()
    for r in old['plate']['repetitions']:
        r.pop('far_dist_m'); r.pop('far_pause')
    report = build_report('squat', old, None)
    assert not any('0개' in s['text'] for s in report['sentences'])


def test_missing_pose_stays_missing_not_zero_angle():
    a = synthetic()
    a['frames'] = []
    view = video_view(a)
    assert all(q is None for q in view['j3'])
    report = build_report('squat', a, None)
    assert report['angle_judgments']['FAR']['knee']['mu'] is None


def test_bench_uses_team_core_exercise_key(monkeypatch, tmp_path):
    seen = {}

    def fake(path, exercise, **kw):
        seen['exercise'] = exercise
        raise RuntimeError('stop')
    import app.plate_vendor.jobs as jobs
    monkeypatch.setattr(jobs, 'process_video', fake)
    monkeypatch.setattr(plate_module, 'validate_video', lambda p: {'duration': 1})
    model = tmp_path / 'm.onnx'; model.write_bytes(b'x')
    monkeypatch.setenv('MOTIONLAB_PLATE_MODEL', str(model))
    with pytest.raises(RuntimeError):
        plate_module.analyze_plate_video(tmp_path / 'v.mp4', 'bench_press', {'plate_mm': 450})
    assert seen['exercise'] == 'bench'
    from app.plate_vendor.core.judge.session import REST
    assert seen['exercise'] in REST


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN', raising=False)
    monkeypatch.delenv('BACKEND_PUBLIC_URL', raising=False)
    import cv2
    path = tmp_path / 'clip.mp4'
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*'mp4v'), 10., (64, 64))
    for _ in range(10):
        writer.write(np.zeros((64, 64, 3), dtype=np.uint8))
    writer.release()
    app = create_app(tmp_path / 'data', start_worker=False)
    with TestClient(app) as client:
        yield app, client, path.read_bytes()


def _complete(app, client, video, analysis, kind='session', options=None):
    url = '/api/sessions/upload' if kind == 'session' else '/api/references'
    r = client.post(url, files={'file': ('clip.mp4', video, 'video/mp4')},
                    data={'exercise': 'squat', 'plate_options': json.dumps(options or {'plate_mm': 450})})
    assert r.status_code == 201
    job = app.state.storage.claim_next()
    assert app.state.storage.complete(job['id'], job['generation'], {**analysis, 'rep_count': 5})
    return job['id']


def test_plate_report_endpoint_uses_linked_reference_and_owner_scope(api):
    app, client, video = api
    mine = _complete(app, client, video, synthetic(down=1.6))
    ref = _complete(app, client, video, synthetic(down=1.0), kind='reference')
    single = client.get(f'/api/sessions/{mine}/plate-report').json()['report']
    assert single['has_ref'] is False
    assert client.post(f'/api/sessions/{mine}/reference', json={'reference_id': ref}).status_code == 200
    linked = client.get(f'/api/sessions/{mine}/plate-report').json()
    assert linked['reference_id'] == ref and linked['report']['has_ref'] is True
    with TestClient(app) as other:
        assert other.get(f'/api/sessions/{mine}/plate-report').status_code == 404


def test_linked_plate_record_of_another_exercise_says_exercise_mismatch(api):
    """Review 2026-12-07: a linked record that has a plate result but another exercise (RV-10) is not compared and is
    reported as exercise_mismatch; it used to read no_plate."""
    app, client, video = api
    mine = _complete(app, client, video, synthetic(down=1.6))
    ref = _complete(app, client, video, synthetic(down=1.0), kind='reference')
    assert client.post(f'/api/sessions/{mine}/reference', json={'reference_id': ref}).status_code == 200
    with app.state.storage.connection() as db:  # e.g. a sure recognition that differed, or a changed exercise
        db.execute("UPDATE sessions SET exercise='deadlift' WHERE id=?", (ref,))
    report = client.get(f'/api/sessions/{mine}/plate-report').json()['report']
    assert report['has_ref'] is False and report['ref_issue'] == 'exercise_mismatch'


def test_plate_options_requeue_completed_only_and_keep_owner(api):
    app, client, video = api
    mine = _complete(app, client, video, synthetic())
    r = client.post(f'/api/sessions/{mine}/plate-options', json={'plate_mm': 420, 'load_kg': 60, 'height_cm': None})
    assert r.status_code == 200
    session = r.json()['session']
    assert session['status'] == 'queued' and session['plate_options']['plate_mm'] == 420
    assert client.post(f'/api/sessions/{mine}/plate-options', json={'plate_mm': 400}).status_code == 409
    assert client.post(f'/api/sessions/{mine}/plate-options', json={'plate_mm': 0}).status_code == 422
    with TestClient(app) as other:
        assert other.post(f'/api/sessions/{mine}/plate-options', json={'plate_mm': 400}).status_code == 404
    job = app.state.storage.claim_next()
    assert json.loads(job['plate_options'])['plate_mm'] == 420


def test_replaced_result_file_is_queued_for_cleanup(api):
    app, client, video = api
    store = app.state.storage
    sid = _complete(app, client, video, synthetic())
    with store.connection() as db:
        old = db.execute('SELECT analysis_path FROM sessions WHERE id=?', (sid,)).fetchone()['analysis_path']
    assert client.post(f'/api/sessions/{sid}/plate-options', json={'plate_mm': 420}).status_code == 200
    job = store.claim_next()
    assert store.complete(job['id'], job['generation'], {**synthetic(plate_mm=420.), 'rep_count': 5})
    with store.connection() as db:
        new = db.execute('SELECT analysis_path FROM sessions WHERE id=?', (sid,)).fetchone()['analysis_path']
        assert new != old and db.execute('SELECT 1 FROM garbage WHERE path=?', (old,)).fetchone()
    store.sweep_garbage()
    from pathlib import Path
    assert not Path(old).exists() and Path(new).exists()
    report = client.get(f'/api/sessions/{sid}/plate-report').json()['report']
    assert report['user']['geo'] is not None  # new generation recomputed, not the cached old one


def test_degenerate_track_hides_geometry_instead_of_failing():
    a = synthetic()
    for f in a['plate']['frames']:
        f['box'] = None
    report = build_report('squat', a, None)
    assert report['user']['geo'] is None and report['findings']['cards'] is not None


def _tilted(analysis, degrees):
    """Same set seen by a camera pitched down by ``degrees`` (rotation about the camera x axis).
    Only the standing frames keep confident 2D knees, like a real set where the bent frames fail the standing test."""
    c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    for f in analysis['frames']:
        bent = abs(f['keypoints3d'][3][0]) > 1e-9
        f['keypoints3d'] = [[x, y * c - z * s, y * s + z * c] for x, y, z in f['keypoints3d']]
        if bent:
            f['keypoints'] = [[x, y, .2 if k in (13, 14) else conf] for k, (x, y, conf) in enumerate(f['keypoints'])]
    return analysis


def _lean(j3):
    """Team trunk_lean on one j3 frame (MP ids 11/12 shoulders, 23/24 hips)."""
    p = {j: np.asarray(v) for j, v in zip([0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28], j3)}
    v = (p[11] + p[12]) / 2 - (p[23] + p[24]) / 2
    return math.degrees(math.atan2(math.hypot(v[0], v[2]), v[1]))


def test_tilted_camera_is_levelled_by_the_standing_frame_basis():
    flat = video_view(_tilted(synthetic(), 0.))
    tilted = video_view(_tilted(synthetic(), 25.))
    standing = 0  # t=0: before the first rep
    assert _lean(flat['j3'][standing]) < 1
    # Before the team body_basis port this read ~25 degrees (camera y assumed vertical).
    assert _lean(tilted['j3'][standing]) < 1
    report = build_report('squat', _tilted(synthetic(), 25.), None)
    pose = report['user']['pose3d']
    assert pose['upright'] and len(pose['basis']) == 3
    up = np.asarray(pose['basis'][1])
    assert abs(np.linalg.norm(up) - 1) < 1e-6 and up[1] < -.85  # camera "down" axis tilted by the pitch


def test_without_standing_frames_the_camera_axis_is_kept():
    a = synthetic()
    for f in a['frames']:
        f['keypoints'] = [[x, y, .2] for x, y, _ in f['keypoints']]
    pose = build_report('squat', a, None)['user']['pose3d']
    assert not pose['upright']
    assert np.allclose(pose['basis'][1], [0, -1, 0])
