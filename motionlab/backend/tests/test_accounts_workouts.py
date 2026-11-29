from datetime import date, timedelta
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.workouts import compute_stats, demo_entries, metrics_from_analysis, seoul_date, seoul_today

TODAY = date(2026, 10, 27)
PASSWORD = 'correct-horse-9'


@pytest.fixture
def video(tmp_path):
    path = tmp_path / 'clip.mp4'
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*'mp4v'), 10., (64, 64))
    assert writer.isOpened()
    for _ in range(10):
        writer.write(np.zeros((64, 64, 3), dtype=np.uint8))
    writer.release()
    return path.read_bytes()


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN', raising=False)
    monkeypatch.delenv('BACKEND_PUBLIC_URL', raising=False)
    monkeypatch.setenv('STORAGE_MODE', 'local')
    application = create_app(tmp_path / 'data', start_worker=False)
    application.state.today = lambda: TODAY
    return application


@pytest.fixture
def real_today(app):
    """Auto entries take the real upload date (session created_at), so these tests use the real Seoul date, not TODAY."""
    app.state.today = seoul_today
    return seoul_today().isoformat()


def signup(client, username='runner', password=PASSWORD, **extra):
    return client.post('/api/auth/signup', json={'username': username, 'password': password, **extra})


def upload(client, video, key='one', exercise='squat'):
    return client.post('/api/sessions/upload', files={'file': ('clip.mp4', video, 'video/mp4')},
                       data={'exercise': exercise, 'title': 'workout'}, headers={'Idempotency-Key': key})


def analysis(reps=2, ratio=.9, joint='knee'):
    return {'rep_count': reps, 'duration_seconds': 6, 'valid_frame_ratio': ratio,
            'repetitions': [{'index': i + 1, 'duration': 2 + i, 'metrics': {f'min_{joint}_angle': 90 + 10 * i,
                             f'max_{joint}_angle': 170}} for i in range(reps)]}


def finish(app, sid, result=None):
    store = app.state.storage
    job = store.claim_next()
    assert job['id'] == sid
    assert store.complete(sid, job['generation'], result or analysis())


def test_signup_me_logout_login_and_validation(app):
    with TestClient(app) as client:
        assert client.get('/api/auth/me').json() == {'user': None}
        assert signup(client, 'ab').status_code == 400
        assert signup(client, 'Bad Name!').status_code == 400
        assert signup(client, password='short').status_code == 400
        assert signup(client, display_name='x' * 41).status_code == 400
        assert client.post('/api/auth/signup', content=b'not json', headers={'content-type': 'application/json'}).status_code == 400
        form = client.post('/api/auth/login', content=b'{"username":"x"}', headers={'content-type': 'text/plain'})
        assert form.status_code == 415  # cross-site forms cannot log a browser into another account
        response = signup(client, '  Runner_01 ', display_name='  러너 ')
        assert response.status_code == 201
        user = response.json()['user']
        assert user['username'] == 'runner_01' and user['display_name'] == '러너'
        assert 'password' not in str(response.json())
        assert client.get('/api/auth/me').json()['user']['id'] == user['id']
        assert signup(client, 'another').json()['detail'] == '이미 로그인되어 있습니다.'
        with TestClient(app) as other:
            assert signup(other, 'runner_01').status_code == 409
            assert signup(other, 'runner_01').json()['detail'] == '이미 사용 중인 아이디입니다.'
            assert other.get('/api/auth/me').json()['user'] is None
        account_cookie = client.cookies.get('motionlab_owner')
        assert client.post('/api/auth/logout').json() == {'ok': True}
        assert client.get('/api/auth/me').json()['user'] is None
        assert client.cookies.get('motionlab_owner') != account_cookie
        with TestClient(app) as stale:  # the logged-out token is revoked server side
            stale.cookies.set('motionlab_owner', account_cookie)
            assert stale.get('/api/auth/me').json()['user'] is None
        wrong = client.post('/api/auth/login', json={'username': 'runner_01', 'password': 'wrong-password'})
        unknown = client.post('/api/auth/login', json={'username': 'nobody', 'password': PASSWORD})
        assert wrong.status_code == unknown.status_code == 401
        assert wrong.json()['detail'] == unknown.json()['detail'] == '아이디 또는 비밀번호가 올바르지 않습니다.'
        login = client.post('/api/auth/login', json={'username': 'RUNNER_01', 'password': PASSWORD})
        assert login.status_code == 200 and login.json()['user']['id'] == user['id']
        assert client.get('/api/auth/me').json()['user']['username'] == 'runner_01'


def test_login_rate_limit(app):
    with TestClient(app, client=('127.0.0.1', 50000)) as client:  # local proxy peer: x-forwarded-for trusted
        signup(client, 'limited').raise_for_status()
        client.post('/api/auth/logout')
        for _ in range(5):
            assert client.post('/api/auth/login', json={'username': 'limited', 'password': 'nope-nope'}).status_code == 401
        blocked = client.post('/api/auth/login', json={'username': 'limited', 'password': PASSWORD})
        assert blocked.status_code == 429
        other_client = client.post('/api/auth/login', json={'username': 'limited', 'password': PASSWORD},
                                   headers={'x-forwarded-for': '203.0.113.9'})
        assert other_client.status_code == 200


def test_multi_browser_and_anonymous_merge(app, video, real_today):
    with TestClient(app) as first:
        sid = upload(first, video).json()['session']['id']
        signup(first, 'lifter').raise_for_status()
        assert first.get(f'/api/sessions/{sid}').status_code == 200  # analyses made before signup stay
        with TestClient(app) as second:
            anonymous_sid = upload(second, video, 'anon').json()['session']['id']
            finish(app, sid)
            finish(app, anonymous_sid)
            response = second.post('/api/auth/login', json={'username': 'lifter', 'password': PASSWORD})
            assert response.status_code == 200
            assert response.json()['merged'] == 2  # one session + its auto workout entry
            ids = {row['id'] for row in second.get('/api/sessions').json()['sessions']}
            assert ids == {sid, anonymous_sid}
            assert {row['id'] for row in first.get('/api/sessions').json()['sessions']} == ids
            assert len(first.get('/api/workouts').json()['entries']) == 2
            second.post('/api/auth/logout')
            assert second.get('/api/sessions').json()['sessions'] == []
            assert first.get('/api/auth/me').json()['user']['username'] == 'lifter'  # other browser stays in


def test_workouts_require_account_and_crud_isolation(app):
    with TestClient(app) as client:
        assert client.get('/api/workouts').status_code == 401
        assert client.get('/api/workouts').json()['detail'] == '로그인이 필요합니다.'
        assert client.post('/api/workouts', json={}).status_code == 401
        assert client.get('/api/workouts/stats').status_code == 401
        signup(client, 'owner_a').raise_for_status()
        body = {'date': '2026-10-26', 'exercise': 'squat', 'sets': 5, 'reps': 5, 'weight_kg': 80, 'rpe': 8,
                'memo': ' 무릎 컨디션 좋음 '}
        created = client.post('/api/workouts', json=body)
        assert created.status_code == 201
        entry = created.json()['entry']
        assert entry['source'] == 'manual' and entry['memo'] == '무릎 컨디션 좋음' and entry['session'] is None
        for bad in ({**body, 'sets': 0}, {**body, 'sets': 51}, {**body, 'reps': 501}, {**body, 'weight_kg': 1001},
                    {**body, 'rpe': 11}, {**body, 'date': '2026-13-01'}, {**body, 'exercise': 'curl'},
                    {**body, 'memo': 'x' * 501}, {**body, 'sets': 2.5}, {**body, 'extra': 1},
                    {k: v for k, v in body.items() if k != 'reps'}, {**body, 'duration_minutes': 601}):
            assert client.post('/api/workouts', json=bad).status_code == 400, bad
        assert client.post('/api/workouts', json={**body, 'session_id': 'missing'}).status_code == 404
        patched = client.patch(f'/api/workouts/{entry["id"]}', json={'weight_kg': 82.5, 'memo': None, 'rpe': None})
        assert patched.status_code == 200
        assert patched.json()['entry']['weight_kg'] == 82.5 and patched.json()['entry']['rpe'] is None
        assert client.patch(f'/api/workouts/{entry["id"]}', json={'sets': 0}).status_code == 400
        assert client.get('/api/workouts?from=2026-10-01&to=2026-10-31').json()['entries'][0]['id'] == entry['id']
        assert client.get('/api/workouts?from=2026-10-27&to=2026-10-31').json()['entries'] == []
        assert client.get('/api/workouts?from=2025-01-01&to=2026-10-31').status_code == 400  # > 400 days
        assert client.get('/api/workouts?from=2026-10-31&to=2026-10-01').status_code == 400
        assert client.get('/api/workouts?from=bad').status_code == 400
        with TestClient(app) as other:
            signup(other, 'owner_b').raise_for_status()
            assert other.get('/api/workouts').json()['entries'] == []
            assert other.patch(f'/api/workouts/{entry["id"]}', json={'sets': 3}).status_code == 404
            assert other.delete(f'/api/workouts/{entry["id"]}').status_code == 404
        assert client.delete(f'/api/workouts/{entry["id"]}').json() == {'ok': True}
        assert client.delete(f'/api/workouts/{entry["id"]}').status_code == 404


def test_auto_entry_on_completion_retry_and_delete(app, video, real_today):
    with TestClient(app) as client:
        signup(client, 'auto_user').raise_for_status()
        sid = upload(client, video).json()['session']['id']
        assert client.get('/api/workouts').json()['entries'] == []
        finish(app, sid, analysis(reps=2, ratio=.8765))
        entries = client.get('/api/workouts').json()['entries']
        assert len(entries) == 1
        auto = entries[0]
        assert auto['source'] == 'auto' and auto['session_id'] == sid and auto['sets'] == 1 and auto['reps'] == 2
        assert auto['date'] == seoul_date(client.get(f'/api/sessions/{sid}').json()['session']['created_at'])
        assert auto['metrics'] == {'primary_joint': 'knee', 'avg_rep_seconds': 2.5, 'min_angle': 95.0,
                                   'max_angle': 170.0, 'tracking': .8765}
        assert auto['session']['id'] == sid and auto['session']['status'] == 'completed'
        assert client.patch(f'/api/workouts/{auto["id"]}', json={'reps': 9}).status_code == 400
        assert client.patch(f'/api/workouts/{auto["id"]}', json={'date': '2026-01-01'}).status_code == 400
        edited = client.patch(f'/api/workouts/{auto["id"]}', json={'weight_kg': 60, 'sets': 3, 'memo': '첫 세트',
                                                                    'reps': 2}).json()['entry']
        assert edited['weight_kg'] == 60 and edited['sets'] == 3
        # Re-analysis (retry) refreshes reps/metrics but keeps what the user typed.
        store = app.state.storage
        with store.connection() as db:  # a later failure/retry cycle runs the worker again for this session
            db.execute("UPDATE sessions SET status='failed' WHERE id=?", (sid,))
        client.post(f'/api/sessions/{sid}/retry').raise_for_status()
        finish(app, sid, analysis(reps=3, ratio=.5))
        entries = client.get('/api/workouts').json()['entries']
        assert len(entries) == 1
        assert entries[0]['reps'] == 3 and entries[0]['weight_kg'] == 60 and entries[0]['sets'] == 3
        assert entries[0]['memo'] == '첫 세트' and entries[0]['metrics']['tracking'] == .5
        manual = client.post('/api/workouts', json={'date': real_today, 'exercise': 'squat', 'sets': 2,
                                                     'reps': 5, 'session_id': sid})
        assert manual.status_code == 201 and manual.json()['entry']['session']['id'] == sid
        assert client.post('/api/workouts', json={'date': real_today, 'exercise': 'deadlift', 'sets': 2,
                                                   'reps': 5, 'session_id': sid}).status_code == 400
        assert client.delete(f'/api/sessions/{sid}').status_code == 200
        remaining = client.get('/api/workouts').json()['entries']
        assert len(remaining) == 1 and remaining[0]['source'] == 'manual' and remaining[0]['session_id'] is None


def test_auto_entry_handles_zero_reps_and_missing_metrics(app, video, real_today):
    with TestClient(app) as client:
        sid = upload(client, video).json()['session']['id']
        finish(app, sid, {'rep_count': 0, 'duration_seconds': 3, 'valid_frame_ratio': None, 'repetitions': None})
        signup(client, 'zero').raise_for_status()  # anonymous entry becomes visible after signup
        entry = client.get('/api/workouts').json()['entries'][0]
        assert entry['reps'] == 0 and entry['metrics'] == {'primary_joint': 'knee'}
    assert metrics_from_analysis({'repetitions': [{'duration': float('nan'), 'metrics': 'bad'}]}, 'deadlift') == \
        {'primary_joint': 'hip'}


def test_stats_math_and_streaks():
    def entry(day, exercise='squat', sets=3, reps=5, weight=100., source='manual', metrics=None, session=None):
        return {'date': day, 'exercise': exercise, 'sets': sets, 'reps': reps, 'weight_kg': weight, 'source': source,
                'metrics': metrics, 'session_id': session, 'created_at': day + 'T00:00:00+00:00'}
    entries = [entry('2026-10-27'), entry('2026-10-26', 'bench_press', 5, 3, 60.), entry('2026-10-26', weight=None),
               entry('2026-10-25', 'deadlift', 1, 0, 140.), entry('2026-10-20', source='demo',
               metrics={'avg_rep_seconds': 2.1, 'min_angle': 88., 'tracking': .9}), entry('2026-10-19', session='s1')]
    days = [date.fromisoformat(e['date']) for e in entries]
    stats = compute_stats(entries, date(2026, 10, 15), date(2026, 10, 27), TODAY, days)
    summary = stats['summary']
    assert summary['workout_days'] == 5 and summary['total_sets'] == 3 + 5 + 3 + 1 + 3 + 3
    assert summary['total_reps'] == 15 + 15 + 15 + 0 + 15 + 15
    assert summary['total_volume_kg'] == 1500 + 900 + 0 + 0 + 1500 + 1500
    assert summary['current_streak'] == 3 and summary['longest_streak'] == 3
    assert summary['analyzed_sessions'] == 1 and summary['demo_entries'] == 1
    assert len(stats['daily']) == 13 and stats['daily'][-1]['date'] == '2026-10-27'
    oct26 = next(d for d in stats['daily'] if d['date'] == '2026-10-26')
    assert oct26 == {'date': '2026-10-26', 'sets': 8, 'reps': 30, 'volume_kg': 900., 'exercises': ['squat', 'bench_press'],
                     'entries': 2}
    squat = next(e for e in stats['by_exercise'] if e['exercise'] == 'squat')
    assert squat['days'] == 4 and squat['best_weight_kg'] == 100 and squat['est_1rm_kg'] == round(100 * (1 + 5 / 30), 1)
    deadlift = next(e for e in stats['by_exercise'] if e['exercise'] == 'deadlift')
    # 0 reps is not a lift: neither a best weight nor an estimate (same rule as the stats screen)
    assert deadlift['best_weight_kg'] is None and deadlift['est_1rm_kg'] is None and deadlift['strength_demo'] is False
    assert squat['strength_demo'] is False
    assert [w['week_start'] for w in stats['weekly']] == ['2026-10-12', '2026-10-19', '2026-10-26']
    assert stats['weekly'][1]['days'] == 3 and stats['weekly'][2]['volume_kg'] == 2400
    assert stats['trends'] == [{'date': '2026-10-20', 'exercise': 'squat', 'avg_rep_seconds': 2.1, 'min_angle': 88.,
                                'tracking': .9, 'source': 'demo'}]
    # Real lifts win over heavier dummy ones; dummy-only exercises are flagged.
    mixed = compute_stats([entry('2026-10-26', weight=80.), entry('2026-10-25', weight=150., source='demo'),
                           entry('2026-10-24', 'bench_press', 3, 5, 70., source='demo')],
                          date(2026, 10, 15), date(2026, 10, 27), TODAY, days)
    squat2 = next(e for e in mixed['by_exercise'] if e['exercise'] == 'squat')
    bench2 = next(e for e in mixed['by_exercise'] if e['exercise'] == 'bench_press')
    assert (squat2['best_weight_kg'], squat2['est_1rm_kg'], squat2['strength_demo']) == (80, round(80 * (1 + 5 / 30), 1), False)
    assert (bench2['best_weight_kg'], bench2['strength_demo']) == (70, True)
    # Rounds half up like the screen; a weightless auto entry is no real lift, so the dummy one still counts (flagged).
    halves = compute_stats([entry('2026-10-26', 'squat', 3, 3, 67.5), entry('2026-10-26', 'deadlift', 1, 1, 62.25),
                            entry('2026-10-25', 'bench_press', 3, 5, None, source='auto'), entry('2026-10-24', 'bench_press', 3, 5, 60., source='demo')],
                           date(2026, 10, 15), date(2026, 10, 27), TODAY, days)
    by = {e['exercise']: e for e in halves['by_exercise']}
    assert by['squat']['est_1rm_kg'] == 74.3 and by['deadlift']['best_weight_kg'] == 62.3
    assert (by['bench_press']['best_weight_kg'], by['bench_press']['strength_demo']) == (60, True)
    yesterday = compute_stats([], date(2026, 10, 1), TODAY, TODAY, [date(2026, 10, 25), date(2026, 10, 26)])
    assert yesterday['summary']['current_streak'] == 2 and yesterday['summary']['workout_days'] == 0
    stale = compute_stats([], date(2026, 10, 1), TODAY, TODAY, [date(2026, 10, 24), date(2026, 10, 25)])
    assert stale['summary']['current_streak'] == 0


def test_stats_endpoint_and_demo_seed_clear(app):
    with TestClient(app) as client:
        assert client.post('/api/workouts/demo').status_code == 401
        signup(client, 'demo_user').raise_for_status()
        client.post('/api/workouts', json={'date': '2026-10-27', 'exercise': 'squat', 'sets': 3, 'reps': 5,
                                           'weight_kg': 100}).raise_for_status()
        assert client.post('/api/workouts/demo', json={'weeks': 3}).status_code == 400
        assert client.post('/api/workouts/demo', json={'weeks': 13}).status_code == 400
        created = client.post('/api/workouts/demo').json()['created']
        assert created > 20
        assert client.post('/api/workouts/demo', json={'weeks': 8}).json()['created'] == created  # replaced, not doubled
        entries = client.get('/api/workouts?from=2026-08-01&to=2026-10-27').json()['entries']
        demo = [e for e in entries if e['source'] == 'demo']
        assert len(demo) == created and all('더미' in e['memo'] for e in demo)
        assert all(e['date'] <= '2026-10-27' for e in demo)
        stats = client.get('/api/workouts/stats?from=2026-08-01&to=2026-10-27').json()
        assert stats['summary']['demo_entries'] == created
        assert stats['range'] == {'from': '2026-08-01', 'to': '2026-10-27'}
        assert len(stats['trends']) == created
        default = client.get('/api/workouts/stats').json()
        assert default['range'] == {'from': (TODAY - timedelta(days=41)).isoformat(), 'to': '2026-10-27'}
        assert client.delete('/api/workouts/demo').json() == {'deleted': created}
        left = client.get('/api/workouts?from=2026-08-01&to=2026-10-27').json()['entries']
        assert [e['source'] for e in left] == ['manual']


def test_demo_generator_is_deterministic_and_plausible():
    first, second = demo_entries('account-1', 8, TODAY), demo_entries('account-1', 8, TODAY)
    assert first == second and first != demo_entries('account-2', 8, TODAY)
    limits = {'squat': (40, 100, 70, 110), 'bench_press': (30, 80, 60, 100), 'deadlift': (60, 140, 50, 90)}
    weeks = {date.fromisoformat(e['date']).isocalendar()[1] for e in first}
    assert len(weeks) == 8
    days_per_week = {}
    for item in first:
        low, high, angle_low, angle_high = limits[item['exercise']]
        assert low <= item['weight_kg'] <= high and 3 <= item['sets'] <= 5 and 3 <= item['reps'] <= 10
        assert 1.8 <= item['metrics']['avg_rep_seconds'] <= 3.5 and .75 <= item['metrics']['tracking'] <= .98
        assert angle_low <= item['metrics']['min_angle'] <= angle_high
        days_per_week.setdefault(date.fromisoformat(item['date']).isocalendar()[1], set()).add(item['date'])
    last_week = max(days_per_week)  # current week is cut at today (no future dates)
    assert all(3 <= len(days) <= 4 for week, days in days_per_week.items() if week != last_week)
    squats = [e['weight_kg'] for e in sorted(first, key=lambda e: e['date']) if e['exercise'] == 'squat']
    assert squats[-1] > squats[0]  # progressive overload


def test_own_session_comparison_and_reference_detail(app, video):
    with TestClient(app) as client:
        a = upload(client, video, 'a').json()['session']['id']
        b = upload(client, video, 'b').json()['session']['id']
        bench = upload(client, video, 'c', 'bench_press').json()['session']['id']
        assert client.get(f'/api/sessions/{a}/reference-detail').status_code == 404
        assert client.post(f'/api/sessions/{a}/reference', json={'reference_id': b}).status_code == 200
        detail = client.get(f'/api/sessions/{a}').json()
        assert detail['reference_id'] == b and detail['reference_kind'] == 'session'
        linked = client.get(f'/api/sessions/{a}/reference-detail').json()
        assert linked['kind'] == 'session' and linked['record']['id'] == b and linked['analysis'] is None
        assert linked['video_url'] == f'/api/sessions/{b}/video'
        assert client.post(f'/api/sessions/{a}/reference', json={'reference_id': bench}).status_code == 400
        assert client.post(f'/api/sessions/{a}/reference', json={'reference_id': a}).status_code == 400
        rid = client.post('/api/references', files={'file': ('expert.mp4', video)},
                          data={'exercise': 'squat'}).json()['reference']['id']
        client.post(f'/api/sessions/{a}/reference', json={'reference_id': rid}).raise_for_status()
        linked = client.get(f'/api/sessions/{a}/reference-detail').json()
        assert linked['kind'] == 'reference' and linked['record']['id'] == rid
        assert linked['video_url'] == f'/api/references/{rid}/video'
        client.post(f'/api/sessions/{a}/reference', json={'reference_id': b}).raise_for_status()
        with TestClient(app) as stranger:
            assert stranger.get(f'/api/sessions/{a}/reference-detail').status_code == 404
            own = upload(stranger, video, 'x').json()['session']['id']
            assert stranger.post(f'/api/sessions/{own}/reference', json={'reference_id': a}).status_code == 404
        assert client.delete(f'/api/sessions/{b}').status_code == 200
        assert client.get(f'/api/sessions/{a}').json()['reference_id'] is None


def test_seed_demo_script(tmp_path, monkeypatch):
    import os, subprocess, sys
    from pathlib import Path
    script = Path(__file__).resolve().parents[1] / 'scripts' / 'seed_demo.py'
    env = {**os.environ, 'MOTIONLAB_DATA_DIR': str(tmp_path / 'seed'), 'MOTIONLAB_DEMO_PASSWORD': 'seed-secret-pw',
           'PYTHONUTF8': '1', 'STORAGE_MODE': 'local'}
    for _ in range(2):  # second run refreshes instead of failing
        result = subprocess.run([sys.executable, '-X', 'utf8', str(script), '--weeks', '6'], env=env,
                                capture_output=True, text=True, encoding='utf-8', timeout=120)
        assert result.returncode == 0, result.stderr
        assert 'seed-secret-pw' not in result.stdout + result.stderr and 'demo' in result.stdout
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN', raising=False)
    with TestClient(create_app(tmp_path / 'seed', start_worker=False)) as client:
        login = client.post('/api/auth/login', json={'username': 'demo', 'password': 'seed-secret-pw'})
        assert login.status_code == 200
        entries = client.get('/api/workouts').json()['entries']  # default: last 42 days
        assert entries and all(e['source'] == 'demo' for e in entries)


def test_login_throttle_counts_parallel_attempts(app):
    import asyncio
    import httpx
    with TestClient(app) as client:
        signup(client, 'victim').raise_for_status()

    async def burst():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url='http://t') as browser:
            return await asyncio.gather(*(browser.post('/api/auth/login', json={'username': 'victim',
                                          'password': f'wrong-{i:04d}xx'}) for i in range(12)))
    codes = sorted(response.status_code for response in asyncio.run(burst()))
    assert codes == [401] * 5 + [429] * 7  # in-flight guesses are reserved before the scrypt check


def test_login_throttle_rules_and_spoofed_forwarded_for(app):
    from app.accounts import LoginThrottle
    throttle = LoginThrottle(limit=5, username_limit=3, client_limit=4)
    for i in range(3):  # attacker rotates addresses
        assert throttle.attempt('target', f'10.0.0.{i}') is not None
    assert throttle.attempt('target', '10.0.0.0') is None  # failed before and the username is under attack
    stamp = throttle.attempt('target', '203.0.113.7')  # the real owner has no failures of their own
    assert stamp is not None
    throttle.succeeded('target', '203.0.113.7', stamp)
    assert throttle.attempt('target', '203.0.113.7') is not None  # a good login released its reservation
    for name in ('a1', 'a2', 'a3', 'a4'):  # one address spraying many usernames
        throttle.attempt(name, '198.51.100.1')
    assert throttle.attempt('a5', '198.51.100.1') is None
    assert throttle.attempt('*', 'x') is not None and throttle.attempt('x', '*') is not None  # tagged keys
    app.state.login_throttle = LoginThrottle(username_limit=3)
    with TestClient(app) as owner:
        signup(owner, 'target').raise_for_status()
        owner.post('/api/auth/logout')
        with TestClient(app, client=('127.0.0.1', 50001)) as attacker:
            for i in range(3):
                assert attacker.post('/api/auth/login', json={'username': 'target', 'password': 'nope-nope'},
                                     headers={'x-forwarded-for': f'10.0.0.{i}'}).status_code == 401
        good = owner.post('/api/auth/login', json={'username': 'target', 'password': PASSWORD})
        assert good.status_code == 200  # no lockout of the owner by someone else's failures
    app.state.login_throttle = LoginThrottle()
    with TestClient(app) as remote:  # not our proxy: a rotating x-forwarded-for is ignored
        codes = [remote.post('/api/auth/login', json={'username': 'target', 'password': 'nope-nope'},
                             headers={'x-forwarded-for': f'10.1.0.{i}'}).status_code for i in range(6)]
        assert codes == [401] * 5 + [429]


def test_password_reset_revokes_tokens_and_old_hashes_upgrade(app):
    from app.accounts import SCRYPT_P, hash_password
    store = app.state.storage
    with TestClient(app) as client:
        signup(client, 'resetme').raise_for_status()
        store.set_password('resetme', hash_password(PASSWORD, p=1))  # older, weaker settings
        assert client.get('/api/auth/me').json()['user'] is None  # signed out by the reset
        assert client.post('/api/auth/login', json={'username': 'resetme', 'password': PASSWORD}).status_code == 200
        assert store.account_by_username('resetme')['password_hash'].split('$')[3] == str(SCRYPT_P)
        assert client.get('/api/auth/me').json()['user']['username'] == 'resetme'  # upgrade keeps the login


def test_backfill_auto_entries_once_for_earlier_analyses(app, video, real_today):
    store = app.state.storage
    with TestClient(app) as client:
        first = upload(client, video, 'old1').json()['session']['id']
        second = upload(client, video, 'old2').json()['session']['id']
        finish(app, first, analysis(reps=2))
        finish(app, second, analysis(reps=4))
        with store.connection() as db:  # as before this release: completed analyses, no workout log
            db.execute("DELETE FROM workout_entries")
            path = db.execute("SELECT analysis_path FROM sessions WHERE id=?", (second,)).fetchone()[0]
        Path(path).unlink()  # missing JSON falls back to the stored rep count
        assert store.backfill_auto_entries() == 2
        assert store.backfill_auto_entries() == 0
        signup(client, 'veteran').raise_for_status()
        entries = {entry['session_id']: entry for entry in client.get('/api/workouts').json()['entries']}
        assert set(entries) == {first, second} and {e['source'] for e in entries.values()} == {'auto'}
        assert entries[first]['metrics']['avg_rep_seconds'] == 2.5 and entries[second]['reps'] == 4
        assert entries[second]['metrics'] == {'primary_joint': 'knee', 'tracking': .9}
        client.delete(f'/api/workouts/{entries[first]["id"]}').raise_for_status()
        assert store.backfill_auto_entries() == 0  # a deleted auto entry is not recreated on restart
        assert len(client.get('/api/workouts').json()['entries']) == 1


def test_upload_ticket_and_media_follow_login_merge(app, video):
    with TestClient(app) as account:
        signup(account, 'ticketed').raise_for_status()
        with TestClient(app) as browser:
            issued = browser.post('/api/uploads/ticket', json={'filename': 'clip.mp4', 'bytes': len(video),
                                                               'exercise': 'squat'}).json()
            old_owner = app.state.storage.owner_for_token(browser.cookies.get('motionlab_owner'))
            assert browser.post('/api/auth/login', json={'username': 'ticketed', 'password': PASSWORD}).status_code == 200
            response = browser.post('/api/uploads/direct?ticket=' + issued['ticket'],
                                    files={'file': ('clip.mp4', video, 'video/mp4')})
            assert response.status_code == 201
            sid = response.json()['session']['id']
            assert sid in {row['id'] for row in account.get('/api/sessions').json()['sessions']}
            owner = app.state.storage.owner_for_token(account.cookies.get('motionlab_owner'))
            assert app.state.storage.resolve_owner(old_owner) == owner  # media links of the old owner too
            assert app.state.storage.resolve_owner('unknown-owner') is None


def test_login_merge_respects_account_limits(app, video, monkeypatch):
    monkeypatch.setenv('MAX_SESSIONS_PER_OWNER', '2')
    with TestClient(app) as account:
        signup(account, 'capped').raise_for_status()
        upload(account, video, 'mine').raise_for_status()
        with TestClient(app) as browser:
            ids = [upload(browser, video, f'anon{i}').json()['session']['id'] for i in range(2)]
            refused = browser.post('/api/auth/login', json={'username': 'capped', 'password': PASSWORD})
            assert refused.status_code == 409 and '보관 한도 2개' in refused.json()['detail']
            assert browser.get('/api/auth/me').json()['user'] is None  # still anonymous, records untouched
            assert {row['id'] for row in browser.get('/api/sessions').json()['sessions']} == set(ids)
            browser.delete(f'/api/sessions/{ids[0]}').raise_for_status()
            merged = browser.post('/api/auth/login', json={'username': 'capped', 'password': PASSWORD})
            assert merged.status_code == 200 and merged.json()['merged'] == 1
        assert len(account.get('/api/sessions').json()['sessions']) == 2
