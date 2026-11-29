"""VCK guide items applied 2026-11-06: public error messages, single-flight plate computation, one version source."""
import json
import threading
import time

from app import plate_report
from app.errors import GENERIC, public_message, raised_by_app
from app.version import APP_VERSION
from app.workouts import date_range
from test_plate_report import synthetic, api, _complete  # noqa: F401  (fixture reuse)


def test_our_messages_pass_and_library_messages_are_hidden():
    from datetime import date
    try:
        date_range('2026-11-06', '2026-11-01', date(2026, 11, 6))
    except ValueError as error:
        assert raised_by_app(error)
        assert public_message(error) == '시작일이 종료일보다 늦습니다.'
    try:
        json.loads('{not json')
    except ValueError as error:  # JSONDecodeError from the standard library: may describe internals
        assert not raised_by_app(error)
        assert public_message(error) == GENERIC
        assert public_message(error, '분석 처리 중 오류가 발생했습니다.') == '분석 처리 중 오류가 발생했습니다.'
    assert public_message(ValueError('직접 만든 안내')) == '직접 만든 안내'  # never raised: constructed by our code


def test_health_reports_the_single_version_source(api):
    _, client, _ = api
    assert client.get('/api/health').json()['version'] == APP_VERSION


def test_concurrent_report_requests_compute_once(api, monkeypatch):
    app, client, video = api
    sid = _complete(app, client, video, synthetic())
    owner = app.state.storage.owner_for_token(client.cookies.get('motionlab_owner'))
    calls, real = [], plate_report.build_report

    def slow(*args):
        calls.append(1)
        time.sleep(.3)  # long enough for every thread to reach the cache check before the first finishes
        return real(*args)

    monkeypatch.setattr(plate_report, 'build_report', slow)
    results = []
    threads = [threading.Thread(target=lambda: results.append(app.state.plate_pair(sid, owner, 'report')[0])) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert len(calls) == 1 and len(results) == 4
    assert all(r is results[0] for r in results)
    app.state.plate_pair(sid, owner, 'report')
    assert len(calls) == 1  # later requests hit the cache


def test_our_messages_pass_in_the_frozen_exe_where_file_names_are_relative():
    """PyInstaller records co_filename as a relative 'app\media.py'; the module name still says it is ours."""
    ours = {'__name__': 'app.media'}
    exec(compile("def fail():\n    raise ValueError('영상은 180초 이하여야 합니다.')\n", 'app\media.py', 'exec'), ours)
    library = {'__name__': 'cv2.thing'}
    exec(compile("def fail():\n    raise ValueError('C:/secret/path broke')\n", 'cv2\thing.py', 'exec'), library)
    for namespace, shown in ((ours, True), (library, False)):
        try:
            namespace['fail']()
        except ValueError as error:
            assert raised_by_app(error) is shown
            assert (public_message(error) != GENERIC) is shown
