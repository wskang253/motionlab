import asyncio
import copy
import json
from types import SimpleNamespace
import numpy as np
import pytest
from fastapi.testclient import TestClient
from app import pose3d, plate
from app.main import create_app
from app.upload_guard import UploadGuard
from app.tickets import Tickets
from app.storage import Storage
from app.plate_report import build_report, feedback_bundle
from test_plate_report import synthetic


def test_mixed_dimensions_keep_observations_but_never_compare_angles():
    own=synthetic(down=1.6);ref=synthetic(down=1.)
    for frame in ref['frames']: frame.pop('keypoints3d')
    report=build_report('squat',own,ref)
    assert report['posture_comparison']['status']=='source_mismatch'
    assert report['has_ref']
    assert not any(c.get('key') in ('knee','hip','trunk') for c in report['findings']['cards'])
    for values in report['angle_judgments'].values():
        assert all(v['d'] is None and not v['hit'] for v in values.values())
    assert feedback_bundle('squat',own,ref)['findings']['per_rep_angles']=={}
    assert any('내리는' in c['text'] for c in report['findings']['cards'])


def test_selected_person_never_uses_plate_without_linked_repetitions(monkeypatch,tmp_path):
    import app.plate_vendor.jobs as jobs
    model=tmp_path/'model.onnx';model.write_bytes(b'test')
    monkeypatch.setattr(plate,'model_path',lambda:model)
    monkeypatch.setattr(plate,'validate_video',lambda p:{'duration':1})
    monkeypatch.setattr(jobs,'process_video',lambda *a,**kw:({'sets':[],'plate_frames':0,'frames':10},[],{}))
    target={'candidate':1,'time':.5,'box':[.5,0,1,1]}
    def joint(*a,**kw):
        assert kw['target']==target
        return {'rep_count':3,'repetitions':[],'frames':[],'feedback':[],'width':640,'height':480}
    monkeypatch.setattr(plate,'analyze_video',joint)
    result=plate.analyze_plate_video(tmp_path/'v.mp4','squat',{'plate_mm':450},target=target)
    assert result['count_source']=='joint' and result['rep_count']==3
    assert result['plate_fallback']['reason']=='person_selection'


# lift_frames reports 'unavailable' before loading when the weights are absent (they are not in the repository).
needs_3d_weights = pytest.mark.skipif(
    not any((pose3d.MODEL_DIR / 'videopose3d' / name).is_file() for name in (pose3d.ONNX_NAME, 'pretrained_h36m_detectron_coco.bin')),
    reason='VideoPose3D 가중치 없음(download_models.py --with-3d)')


@needs_3d_weights
def test_3d_transient_failure_recovers_after_backoff(monkeypatch):
    from test_pose3d_onnx import _frames
    now=[100.];calls=[]
    monkeypatch.setattr(pose3d.time,'monotonic',lambda:now[0])
    monkeypatch.setattr(pose3d,'_error',None);monkeypatch.setattr(pose3d,'_retry_after',0)
    monkeypatch.setattr(pose3d,'_failures',0);monkeypatch.setattr(pose3d,'_model',None)
    def load():
        calls.append(1)
        if len(calls)==1:raise OSError('temporary')
        return lambda batch:np.zeros((1,batch.shape[1]-242,17,3),dtype=np.float32)
    monkeypatch.setattr(pose3d,'_load',load)
    assert pose3d.lift_frames(_frames(),16/9)[0]=='unavailable'
    assert pose3d.lift_frames(_frames(),16/9)[0]=='unavailable' and len(calls)==1
    now[0]+=6
    assert pose3d.lift_frames(_frames(),16/9)[0]=='ready' and len(calls)==2


def test_invalid_upload_ticket_is_rejected_without_reading_body(tmp_path):
    store=Storage(tmp_path/'data');tickets=Tickets(store.root/'.signing-key');sent=[]
    async def downstream(*args):pytest.fail('multipart parser was reached')
    async def receive():pytest.fail('body was read')
    async def send(message):sent.append(message)
    guard=UploadGuard(downstream,store=store,tickets=tickets,max_bytes=100)
    asyncio.run(guard({'type':'http','path':'/api/uploads/direct','method':'POST','headers':[],
        'query_string':b'ticket=invalid'},receive,send))
    assert sent[0]['status']==401 and guard.active==0


def test_upload_admission_limits_concurrency_before_consuming_a_ticket(tmp_path):
    store=Storage(tmp_path/'data');tickets=Tickets(store.root/'.signing-key')
    owner,_=store.create_owner();sent=[]
    token=tickets.issue('upload',{'owner':owner,'kind':'session'},300)
    async def downstream(*args):pytest.fail('multipart parser was reached')
    async def receive():pytest.fail('body was read')
    async def send(message):sent.append(message)
    guard=UploadGuard(downstream,store=store,tickets=tickets,max_bytes=100);guard.active=guard.limit
    asyncio.run(guard({'type':'http','path':'/api/uploads/direct','method':'POST','headers':[],
        'query_string':('ticket='+token).encode()},receive,send))
    assert sent[0]['status']==429 and tickets.consume(token,'upload') is not None


def test_direct_upload_rejection_has_cors_and_mov_is_queued_without_conversion(tmp_path,monkeypatch):
    import app.main as main
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN',raising=False)
    monkeypatch.setenv('FRONTEND_ORIGINS','https://motionlab.example')
    monkeypatch.setattr(main,'needs_conversion',lambda *a:True)
    monkeypatch.setattr(main,'require_converter',lambda:None)
    monkeypatch.setattr(main,'convert_video',lambda *a:pytest.fail('converted within the upload request'))
    app=create_app(tmp_path/'data',start_worker=False)
    with TestClient(app) as client:
        bad=client.post('/api/uploads/direct?ticket=invalid',content=b'no body parsing',headers={'Origin':'https://motionlab.example'})
        assert bad.status_code==401 and bad.headers['Access-Control-Allow-Origin']=='https://motionlab.example'
        response=client.post('/api/sessions/upload',data={'exercise':'squat'},files={'file':('v.mov',b'raw','video/quicktime')})
        assert response.status_code==201,response.text
        job=app.state.storage.claim_next()
        assert job['pending_conversion']==1 and app.state.storage.safe_path(job['video_path']).read_bytes()==b'raw'


@needs_3d_weights
def test_repeated_inference_errors_increase_backoff(monkeypatch):
    from test_pose3d_onnx import _frames
    now=[100.]
    monkeypatch.setattr(pose3d.time,'monotonic',lambda:now[0])
    for name,value in [('_error',None),('_retry_after',0),('_failures',0),('_model',None)]:monkeypatch.setattr(pose3d,name,value)
    def fail(*a):raise OSError('transient inference error')
    monkeypatch.setattr(pose3d,'_load',lambda:fail)
    pose3d.lift_frames(_frames(),16/9);assert pose3d._retry_after==105
    now[0]=106;pose3d.lift_frames(_frames(),16/9);assert pose3d._retry_after==116


def test_retry_after_lost_response_does_not_duplicate_at_owner_quota(tmp_path,monkeypatch):
    import app.main as main
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN',raising=False)
    monkeypatch.setenv('MAX_SESSIONS_PER_OWNER','1')
    monkeypatch.setattr(main,'needs_conversion',lambda *a:False)
    monkeypatch.setattr(main,'validate_video',lambda *a:{'duration':1.})
    app=create_app(tmp_path/'data',start_worker=False)
    with TestClient(app) as client:
        form={'exercise':'squat'};file={'file':('a.mp4',b'clip','video/mp4')};headers={'Idempotency-Key':'stable-recording-id'}
        first=client.post('/api/sessions/upload',data=form,files=file,headers=headers)
        retry=client.post('/api/sessions/upload',data=form,files=file,headers=headers)
        assert first.status_code==retry.status_code==201 and first.json()['session']['id']==retry.json()['session']['id']
        ticket=client.post('/api/uploads/ticket',json={'exercise':'squat','filename':'a.mp4','bytes':4,'request_key':'stable-recording-id'})
        assert ticket.status_code==200,ticket.text
        again=client.post('/api/uploads/direct?ticket='+ticket.json()['ticket'],files=file)
        assert again.status_code==201 and again.json()['session']['id']==first.json()['session']['id']


def test_worker_recovers_claim_failure_without_restart(tmp_path,monkeypatch):
    app=create_app(tmp_path/'data',start_worker=False)
    calls=[]
    def claim():
        calls.append(1)
        if len(calls)==1:raise OSError('temporary database failure')
        app.state.stopping=True
        return None
    monkeypatch.setattr(app.state.storage,'claim_next',claim)
    asyncio.run(app.state.queue_worker(app))
    assert len(calls)==2 and app.state.worker_healthy


def test_conversion_is_durable_and_cannot_publish_after_cancel(tmp_path,monkeypatch):
    app=create_app(tmp_path/'data',start_worker=False);store=app.state.storage
    owner,_=store.create_owner();raw=tmp_path/'raw.mov';raw.write_bytes(b'raw')
    record=store.create_session(owner=owner,kind='session',title='t',exercise='squat',input_type='upload',
        filename='a.mov',temporary_path=raw,mime='video/quicktime',size=3,duration=0,request_key=None,pending_conversion=True)
    assert record['stage']=='영상 변환 대기'
    job=store.claim_next();store.recover_interrupted();job=store.claim_next()
    assert job['pending_conversion']==1
    store.cancel(job['id'],owner)
    converted=store.videos/'converted.mp4';converted.write_bytes(b'converted')
    assert store.finish_conversion(job['id'],job['generation'],converted,{'duration':1}) is None
    assert not converted.exists() and store.safe_path(job['video_path']).read_bytes()==b'raw'


def test_account_recovery_single_use_revokes_all_tokens_and_preserves_data(tmp_path,monkeypatch):
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN',raising=False)
    app=create_app(tmp_path/'data',start_worker=False)
    with TestClient(app) as one, TestClient(app) as two:
        assert one.post('/api/auth/signup',json={'username':'reviewer','password':'original-pass'}).status_code==201
        assert two.post('/api/auth/login',json={'username':'reviewer','password':'original-pass'}).status_code==200
        one.post('/api/workouts',json={'date':'2026-11-12','exercise':'squat','sets':1,'reps':5})
        assert one.post('/api/auth/recovery-code',json={'current_password':'wrong'}).status_code==401
        code=one.post('/api/auth/recovery-code',json={'current_password':'original-pass'}).json()['code']
        with app.state.storage.connection() as db:
            assert code not in str([tuple(r) for r in db.execute('SELECT * FROM account_recovery')])
        body={'username':'reviewer','code':code,'new_password':'replacement-pass'}
        assert two.post('/api/auth/recover',json=body).status_code==200
        assert one.get('/api/auth/me').json()['user'] is None
        assert two.post('/api/auth/recover',json=body).status_code==401
        assert one.post('/api/auth/login',json={'username':'reviewer','password':'replacement-pass'}).status_code==200
        assert len(one.get('/api/workouts?from=2026-11-12&to=2026-11-12').json()['entries'])==1
        assert one.post('/api/auth/password',json={'current_password':'replacement-pass','new_password':'third-password'}).status_code==200
        assert one.get('/api/auth/me').json()['user']['username']=='reviewer'
        assert one.post('/api/auth/logout-all',json={'current_password':'third-password'}).status_code==200
        assert one.get('/api/auth/me').json()['user'] is None
