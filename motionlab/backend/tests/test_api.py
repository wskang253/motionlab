from pathlib import Path
import base64
import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from app.main import create_app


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
    return create_app(tmp_path / 'data', start_worker=False)


def upload(client, video, key='one'):
    return client.post('/api/sessions/upload', files={'file': ('clip.mp4', video, 'video/mp4')},
                       data={'exercise': 'squat', 'title': 'API verification'}, headers={'Idempotency-Key': key})


def test_upload_owner_isolation_idempotency_range_delete(app, video):
    with TestClient(app) as client:
        response = upload(client, video)
        assert response.status_code == 201
        sid = response.json()['session']['id']
        assert upload(client, video).json()['session']['id'] == sid
        assert len(client.get('/api/sessions').json()['sessions']) == 1
        with TestClient(app) as stranger:
            assert stranger.get('/api/sessions').json()['sessions'] == []
            assert stranger.get(f'/api/sessions/{sid}').status_code == 404
            assert stranger.delete(f'/api/sessions/{sid}').status_code == 404
        response = client.get(f'/api/sessions/{sid}/video', headers={'Range': 'bytes=2-12'})
        assert response.status_code == 206 and response.content == video[2:13]
        assert response.headers['content-range'] == f'bytes 2-12/{len(video)}'
        assert client.get(f'/api/sessions/{sid}/video', headers={'Range': 'bytes=999999-'}).status_code == 416
        assert client.delete(f'/api/sessions/{sid}').status_code == 200
        assert client.get(f'/api/sessions/{sid}/video').status_code == 404
        assert not list(app.state.storage.videos.iterdir())


def test_cancel_retry_prevents_stale_worker_completion(app, video):
    with TestClient(app) as client:
        sid = upload(client, video).json()['session']['id']
        job = app.state.storage.claim_next()
        assert app.state.storage.is_current(sid, job['generation'])
        assert client.post(f'/api/sessions/{sid}/cancel').json()['session']['status'] == 'cancelled'
        assert not app.state.storage.complete(sid, job['generation'], {'rep_count': 0, 'duration_seconds': 1})
        assert client.post(f'/api/sessions/{sid}/retry').json()['session']['status'] == 'queued'
        next_job = app.state.storage.claim_next()
        assert next_job['generation'] > job['generation']


def test_direct_upload_one_use_ticket_and_media_signature(app, video):
    with TestClient(app) as client:
        issued = client.post('/api/uploads/ticket', json={'filename':'clip.mp4', 'bytes':len(video),
            'exercise':'squat', 'request_key':'direct'}).json()
        url = '/api/uploads/direct?ticket=' + issued['ticket']
        with TestClient(app) as anonymous:
            response = anonymous.post(url, files={'file': ('clip.mp4', video, 'video/mp4')})
            assert response.status_code == 201
            assert anonymous.post(url, files={'file': ('clip.mp4', video)}).status_code == 401
        sid = response.json()['session']['id']
        assert client.get(f'/api/sessions/{sid}').status_code == 200
        owner = app.state.storage.owner_for_token(client.cookies.get('motionlab_owner'))
        token = app.state.tickets.media_token(owner, sid, 'session')
        assert client.get('/media/' + token).content == video
        assert client.get('/media/' + token + 'tampered').status_code == 401


def test_validation_and_private_reference(app, video):
    with TestClient(app) as client:
        assert client.post('/api/sessions/upload', files={'file': ('x.mp4', b'not-video')}, data={'exercise':'squat'}).status_code == 400
        assert client.post('/api/sessions/upload', files={'file': ('x.exe', b'bad')}, data={'exercise':'squat'}).status_code == 415
        response = client.post('/api/references', files={'file': ('clip.mp4', video)}, data={'exercise':'squat'})
        rid = response.json()['reference']['id']
        assert client.get(f'/api/references/{rid}').status_code == 200
        assert client.get(f'/api/sessions/{rid}').status_code == 404
        assert len(client.get('/api/references').json()['references']) == 1


def test_persistence_across_app_restart(tmp_path, video, monkeypatch):
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN', raising=False)
    root = tmp_path / 'persistent'
    with TestClient(create_app(root, start_worker=False)) as first:
        sid = upload(first, video).json()['session']['id']
        cookie = first.cookies.get('motionlab_owner')
    with TestClient(create_app(root, start_worker=False)) as second:
        second.cookies.set('motionlab_owner', cookie)
        assert second.get(f'/api/sessions/{sid}/video').content == video


def test_websocket_protocol_ticket_and_timestamp(app, monkeypatch):
    class TestEngine:
        ready = True
        def ensure_loaded(self): return True
        def estimate(self, image, tracker=None):
            from app.inference import PoseResult
            return PoseResult(None, None, 'no_person')
        def detect(self, image): return np.empty((0, 4))  # nobody in view: the live search keeps waiting
        def status(self): return 'test only'
    monkeypatch.setattr('app.main._engine', lambda: TestEngine())
    ok, jpeg = cv2.imencode('.jpg', np.zeros((64,64,3), dtype=np.uint8))
    assert ok
    with TestClient(app) as client:
        ticket = client.post('/api/live/ticket', json={'exercise':'squat'}).json()['ticket']
        with client.websocket_connect('/ws/live?ticket=' + ticket) as socket:
            assert socket.receive_json()['type'] == 'ready'
            frame = {'type':'frame', 'timestamp':0, 'image':base64.b64encode(jpeg).decode()}
            socket.send_json(frame)
            result = socket.receive_json()
            assert result['type'] == 'result' and result['frame']['target']['state'] == 'searching'
            socket.send_json(frame)
            assert socket.receive_json()['type'] == 'error'
            socket.send_json({'type':'stop'})
            assert socket.receive_json()['type'] == 'stopped'


def test_media_recorder_without_frame_count(tmp_path, monkeypatch):
    from app.media import validate_video
    class Capture:
        def __init__(self, *_): self.index = 0
        def isOpened(self): return True
        def get(self, prop):
            return {cv2.CAP_PROP_FPS:10, cv2.CAP_PROP_FRAME_COUNT:-1,
                    cv2.CAP_PROP_POS_MSEC:max(0,self.index-1)*100}.get(prop,0)
        def read(self):
            self.index += 1
            return (True,np.zeros((64,64,3),dtype=np.uint8)) if self.index<=10 else (False,None)
        def release(self): pass
    monkeypatch.setattr(cv2, 'VideoCapture', Capture)
    info = validate_video(tmp_path / 'recorded.webm')
    assert info['frames'] == 10 and info['duration'] == pytest.approx(1)


def test_comparison_link_persists_and_is_owner_scoped(app, video):
    with TestClient(app) as client:
        sid = upload(client, video).json()['session']['id']
        ref = client.post('/api/references',files={'file':('expert.mp4',video)},data={'exercise':'squat'}).json()['reference']['id']
        endpoint = f'/api/sessions/{sid}/reference'
        assert client.post(endpoint,json={'reference_id':ref}).status_code == 200
        assert client.get(f'/api/sessions/{sid}').json()['reference_id'] == ref
        with TestClient(app) as other:
            assert other.post(endpoint,json={'reference_id':ref}).status_code == 404
            other_sid = upload(other,video,'other').json()['session']['id']
            assert other.post(f'/api/sessions/{other_sid}/reference',json={'reference_id':ref}).status_code == 404
        wrong = client.post('/api/references',files={'file':('bench.mp4',video)},data={'exercise':'bench_press'}).json()['reference']['id']
        assert client.post(endpoint,json={'reference_id':wrong}).status_code == 400
        assert client.get(f'/api/sessions/{sid}').json()['reference_id'] == ref
        assert client.post(endpoint,json={'reference_id':sid}).status_code == 400  # a record cannot be its own comparison
        assert client.delete(f'/api/references/{ref}').status_code == 200
        assert client.get(f'/api/sessions/{sid}').json()['reference_id'] is None


def test_comparison_link_survives_restart(tmp_path, video, monkeypatch):
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN',raising=False)
    root=tmp_path/'comparison'
    with TestClient(create_app(root,start_worker=False)) as client:
        sid=upload(client,video).json()['session']['id']
        rid=client.post('/api/references',files={'file':('expert.mp4',video)},data={'exercise':'squat'}).json()['reference']['id']
        client.post(f'/api/sessions/{sid}/reference',json={'reference_id':rid}).raise_for_status()
        token=client.cookies.get('motionlab_owner')
    with TestClient(create_app(root,start_worker=False)) as client:
        client.cookies.set('motionlab_owner',token)
        assert client.get(f'/api/sessions/{sid}').json()['reference_id']==rid
        assert client.post(f'/api/sessions/{sid}/reference',json={'reference_id':None}).status_code==200
        assert client.get(f'/api/sessions/{sid}').json()['reference_id'] is None


VERCEL = 'https://motionlab-demo.vercel.app'
TUNNEL = 'https://abc-def.trycloudflare.com'


@pytest.fixture
def vercel_app(tmp_path, monkeypatch):
    """Mirror run_demo.py --vercel: API behind a tunnel, browser origin is the Vercel production URL."""
    monkeypatch.setenv('INFERENCE_PROXY_TOKEN', 'proxy-secret')
    monkeypatch.setenv('BACKEND_PUBLIC_URL', TUNNEL)
    monkeypatch.setenv('FRONTEND_ORIGINS', VERCEL + ',http://127.0.0.1:3030')
    monkeypatch.setenv('STORAGE_MODE', 'local')
    return create_app(tmp_path / 'data', start_worker=False)


def test_vercel_mode_config_cors_and_direct_upload(vercel_app, video):
    proxy = {'x-proxy-token': 'proxy-secret', 'x-forwarded-proto': 'https'}
    with TestClient(vercel_app, base_url='https://testserver') as client:  # Secure cookie needs https
        assert client.get('/api/sessions').status_code == 401  # tunnel URL alone is not enough
        assert client.get('/api/health').status_code == 200    # serverStatus() works without the key
        config_response = client.get('/api/config', headers=proxy)
        config = config_response.json()
        assert config['direct_upload'] is True and config['websocket_url'] == TUNNEL.replace('https', 'wss') + '/ws/live'
        # /config creates this owner's cookie; later requests reuse it without rotation.
        assert 'secure' in config_response.headers['set-cookie'].lower()
        assert client.get('/api/sessions', headers=proxy).status_code == 200
        issued = client.post('/api/uploads/ticket', headers=proxy, json={'filename': 'clip.mp4', 'bytes': len(video),
                                                                         'exercise': 'squat'}).json()
        assert issued['upload_url'].startswith(TUNNEL + '/api/uploads/direct?ticket=')
        path = issued['upload_url'][len(TUNNEL):]
        allowed = client.options(path, headers={'origin': VERCEL, 'access-control-request-method': 'POST'})
        assert allowed.headers.get('access-control-allow-origin') == VERCEL
        denied = client.options(path, headers={'origin': 'https://evil.example', 'access-control-request-method': 'POST'})
        assert 'access-control-allow-origin' not in denied.headers
        with TestClient(vercel_app) as browser:  # direct upload: no cookie, no proxy key, only the ticket
            response = browser.post(path, headers={'origin': VERCEL}, files={'file': ('clip.mp4', video, 'video/mp4')})
        assert response.status_code == 201 and response.headers['access-control-allow-origin'] == VERCEL
        sid = response.json()['session']['id']
        detail = client.get(f'/api/sessions/{sid}', headers=proxy).json()
        assert detail['video_url'].startswith(TUNNEL + '/media/')
        assert client.get(detail['video_url'][len(TUNNEL):], headers={'origin': VERCEL}).content == video


def test_vercel_mode_websocket_origin(vercel_app):
    from starlette.websockets import WebSocketDisconnect
    with TestClient(vercel_app) as client:
        for origin, code in (('https://evil.example', 4403), (VERCEL, 4401)):  # Vercel origin passes, bad ticket fails
            with pytest.raises(WebSocketDisconnect) as closed:
                with client.websocket_connect('/ws/live?ticket=invalid', headers={'origin': origin}):
                    pass
            assert closed.value.code == code


def test_deploy_vercel_dry_run_redacts_secrets(tmp_path):
    import os, subprocess, sys
    script = Path(__file__).resolve().parents[2] / 'scripts' / 'deploy_vercel.py'
    env = {**os.environ, 'INFERENCE_PROXY_TOKEN': 'proxy-secret-value', 'VERCEL_TOKEN': 'vercel-secret-value',
           'VERCEL_PROJECT_URL': 'motionlab-demo.vercel.app/', 'PYTHONUTF8': '1'}
    result = subprocess.run([sys.executable, '-X', 'utf8', str(script), '--api-url', TUNNEL + '/', '--dry-run'],
                            env=env, capture_output=True, text=True, encoding='utf-8', timeout=60)
    assert result.returncode == 0, result.stderr
    output = result.stdout + result.stderr
    assert 'proxy-secret-value' not in output and 'vercel-secret-value' not in output
    assert 'vercel env add INFERENCE_API_URL production' in output and f'(stdin: {TUNNEL})' in output
    assert 'vercel env add INFERENCE_PROXY_TOKEN production' in output and '<INFERENCE_PROXY_TOKEN>' in output
    assert 'vercel deploy --prod --yes --token <VERCEL_TOKEN>' in output

@pytest.mark.parametrize('seconds,accepted', [(61,True),(179,True),(180,True),(181,False)])
@pytest.mark.parametrize('known_count',[True,False])
def test_three_minute_upload_duration_boundary(tmp_path,monkeypatch,seconds,accepted,known_count):
    from app.media import validate_video
    class Capture:
        def __init__(self,*_): self.index=0
        def isOpened(self): return True
        def get(self,prop):
            return {cv2.CAP_PROP_FPS:10,cv2.CAP_PROP_FRAME_COUNT:seconds*10 if known_count else -1,
                    cv2.CAP_PROP_POS_MSEC:max(0,self.index-1)*100}.get(prop,0)
        def read(self):
            self.index+=1
            return (True,np.zeros((64,64,3),dtype=np.uint8)) if self.index<=seconds*10 else (False,None)
        def release(self): pass
    monkeypatch.setattr(cv2,'VideoCapture',Capture)
    if accepted: assert validate_video(tmp_path/'set.webm')['duration']==pytest.approx(seconds)
    else:
        with pytest.raises(ValueError,match='180'): validate_video(tmp_path/'set.webm')

def test_upload_ticket_90mb_boundary_and_live_remains_bounded():
    from app.schemas import UploadTicketRequest
    from pydantic import ValidationError
    from app.media import MAX_UPLOAD_BYTES,MAX_RAW_UPLOAD_BYTES,MAX_DURATION_SECONDS
    # stored files stay <= 90MB; phone uploads up to 300MB are accepted and converted (2026-11-08)
    assert MAX_DURATION_SECONDS==180 and MAX_UPLOAD_BYTES==90*1024*1024 and MAX_RAW_UPLOAD_BYTES==300*1024*1024
    body=dict(filename='set.mp4',bytes=MAX_RAW_UPLOAD_BYTES,exercise='squat',kind='session',request_key='boundary')
    assert UploadTicketRequest(**body).bytes==MAX_RAW_UPLOAD_BYTES
    with pytest.raises(ValidationError): UploadTicketRequest(**{**body,'bytes':MAX_RAW_UPLOAD_BYTES+1})
