"""완전 오프라인판 (app/offline.py): one loopback origin serves the exported screens, /version and the API."""
import pytest
from fastapi.testclient import TestClient

from app.offline import BUILD_FILE, create_offline_app, cross_site_write

PORT = 47300
BASE = f'http://127.0.0.1:{PORT}'


@pytest.fixture
def offline(tmp_path):
    web = tmp_path / 'web'
    (web / '_next').mkdir(parents=True)
    (web / 'index.html').write_text('<!doctype html><title>MotionLab</title>', encoding='utf-8')
    (web / '_next' / 'app.js').write_text('console.log(1)', encoding='utf-8')
    (web / BUILD_FILE).write_text('0.1.0+test-offline', encoding='utf-8')
    app = create_offline_app(web, PORT, tmp_path / 'data', start_worker=False)
    with TestClient(app, base_url=BASE) as client:
        yield client


def test_serves_screens_version_and_api_on_one_origin(offline):
    page = offline.get('/?view=upload')
    assert page.status_code == 200 and 'MotionLab' in page.text
    assert page.headers['x-frame-options'] == 'DENY' and 'frame-ancestors' in page.headers['content-security-policy']
    assert offline.get('/_next/app.js').status_code == 200
    assert offline.get('/version').json() == {'build': '0.1.0+test-offline'}
    health = offline.get('/api/health')
    assert health.status_code == 200 and health.json()['storage_mode'] == 'local'
    assert 'x-frame-options' not in health.headers  # API keeps its own headers
    assert offline.get('/api/no-such-route').status_code == 404  # API misses are not answered with the page


def test_other_hosts_and_sites_are_refused(offline):
    assert offline.get('/', headers={'host': f'evil.example:{PORT}'}).status_code == 403  # DNS rebinding
    assert offline.get('/', headers={'host': f'localhost:{PORT}'}).status_code == 200
    assert offline.post('/api/workouts/demo', headers={'origin': 'https://evil.example'}).status_code == 403
    assert offline.post('/api/workouts/demo', headers={'sec-fetch-site': 'cross-site'}).status_code == 403


def test_no_signup_or_login_one_local_user(offline, tmp_path):
    body = {'username': 'offline_user', 'password': 'offline-pass-1'}
    for path in ('/api/auth/signup', '/api/auth/login', '/api/auth/logout'):
        r = offline.post(path, json=body, headers={'origin': BASE})
        assert r.status_code == 404 and '회원가입·로그인이 없습니다' in r.json()['detail']
    me = offline.get('/api/auth/me').json()['user']
    assert me['username'] == 'local' and me['display_name'] == '이 PC'
    # Any browser cookie is replaced: a stranger's token or none at all both read the same local user.
    assert offline.get('/api/auth/me', cookies={'motionlab_owner': 'someone-else'}).json()['user']['id'] == me['id']
    assert 'set-cookie' not in offline.get('/api/sessions').headers  # the token never goes to the browser
    token = (tmp_path / 'data' / '.offline-owner').read_text(encoding='utf-8')
    assert len(token) > 30


def test_local_user_survives_restart_and_adopts_an_earlier_account(tmp_path):
    from app.storage import Storage
    store = Storage(tmp_path / 'data')
    owner, _ = store.create_owner()
    store.signup(owner, 'earlier', 'earlier', 'x')  # made by a build that still had sign-up
    web = tmp_path / 'web'; web.mkdir(); (web / 'index.html').write_text('x', encoding='utf-8')
    ids = []
    for _ in range(2):
        with TestClient(create_offline_app(web, PORT, tmp_path / 'data', start_worker=False), base_url=BASE) as c:
            ids.append(c.get('/api/auth/me').json()['user']['username'])
    assert ids == ['earlier', 'earlier']


def test_cross_site_rule_matches_the_web_proxy():
    origins = {BASE}
    assert not cross_site_write('GET', {'origin': 'https://evil.example'}, origins)
    assert cross_site_write('POST', {'sec-fetch-site': 'same-site'}, origins)
    assert not cross_site_write('POST', {'sec-fetch-site': 'same-origin', 'origin': BASE + '/'}, origins)
    assert not cross_site_write('DELETE', {}, origins)  # non-browser clients send neither header


def test_missing_export_is_reported(tmp_path):
    with pytest.raises(FileNotFoundError):
        create_offline_app(tmp_path / 'missing', PORT, tmp_path / 'data', start_worker=False)


def test_quick_edit_is_only_touched_on_a_real_console(monkeypatch):
    """2026-11-30: a click in the console window (QuickEdit "선택") froze the app at 0%. run_offline turns QuickEdit off;
    without a console (tests, pipes) or off Windows it does nothing and says so."""
    import importlib, sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
    try:
        run_offline = importlib.import_module('run_offline')
    finally:
        sys.path.pop(0)
    assert isinstance(run_offline.disable_quick_edit(), bool)  # True in a real console window, False when piped
    monkeypatch.setattr(run_offline.os, 'name', 'posix')
    assert run_offline.disable_quick_edit() is False


def launcher():
    import importlib, sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
    try:
        return importlib.import_module('run_offline')
    finally:
        sys.path.pop(0)


def test_first_start_waits_patiently_and_points_to_the_log():
    """2026-12-07 review: the first start took 68 s and the console called 120 s a failure. Now it reports progress,
    asks to keep waiting after 2 minutes and only gives up (pointing to the log file) after 10."""
    run_offline = launcher()
    assert '분석 모델을 준비' in run_offline.wait_message(30) and '(30초)' in run_offline.wait_message(30.9)
    slow = run_offline.wait_message(run_offline.SLOW_SECONDS)
    assert '그대로 기다려' in slow and '오류' in slow and 'logs' not in slow
    late = run_offline.wait_message(run_offline.GIVE_UP_SECONDS)
    assert '10분' in late and f'logs\\{run_offline.LOG_NAME}' in late
    assert run_offline.SLOW_SECONDS < run_offline.GIVE_UP_SECONDS


def test_errors_and_analysis_lines_are_kept_in_the_data_folder(tmp_path, monkeypatch):
    """Errors used to vanish with the black window: they now go to <data>/logs/motionlab.log as well (rotated, UTF-8),
    with the analysis start/end lines; the window still shows only warnings and errors."""
    import logging, logging.handlers, sys
    run_offline = launcher()
    root, motionlab = logging.getLogger(), logging.getLogger('motionlab')
    saved = root.handlers[:], root.level, motionlab.level, sys.excepthook
    try:
        path = run_offline.setup_log(tmp_path / 'data')
        assert path == tmp_path / 'data' / 'logs' / 'motionlab.log'
        added = [h for h in root.handlers if h not in saved[0]]
        rotating = next(h for h in added if isinstance(h, logging.handlers.RotatingFileHandler))
        console = next(h for h in added if type(h) is logging.StreamHandler)
        assert rotating.maxBytes == run_offline.LOG_BYTES and rotating.backupCount == run_offline.LOG_KEEP
        assert console.level == logging.WARNING
        motionlab.info('Analysis s1 started (squat, upload)')
        logging.getLogger('motionlab.inference').debug('not kept')
        logging.getLogger('uvicorn').warning('기록 경고')
        sys.excepthook(RuntimeError, RuntimeError('boom'), None)
        for handler in added:
            handler.flush()
        text = path.read_text(encoding='utf-8')
        assert 'Analysis s1 started' in text and '기록 경고' in text and 'Unhandled error' in text and 'boom' in text
        assert 'not kept' not in text
    finally:
        for handler in root.handlers[:]:
            if handler not in saved[0]:
                root.removeHandler(handler)
                handler.close()
        root.setLevel(saved[1])
        motionlab.setLevel(saved[2])
        sys.excepthook = saved[3]
