import json
import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from app.main import create_app
from app.plate import progress_knots


@pytest.fixture
def setup(tmp_path, monkeypatch):
    monkeypatch.delenv('INFERENCE_PROXY_TOKEN', raising=False)
    monkeypatch.delenv('BACKEND_PUBLIC_URL', raising=False)
    path=tmp_path/'clip.mp4'
    writer=cv2.VideoWriter(str(path),cv2.VideoWriter_fourcc(*'mp4v'),10.,(64,64))
    for _ in range(10):writer.write(np.zeros((64,64,3),dtype=np.uint8))
    writer.release()
    app=create_app(tmp_path/'data',start_worker=False)
    with TestClient(app) as client:
        yield app,client,path.read_bytes()


def test_plate_options_survive_direct_ticket_queue_retry_and_ownership(setup):
    app,client,video=setup
    options={'plate_mm':350,'height_cm':171,'load_kg':62.5}
    issued=client.post('/api/uploads/ticket',json={'exercise':'squat','filename':'clip.mp4','bytes':len(video),'plate_options':options}).json()
    r=client.post('/api/uploads/direct?ticket='+issued['ticket'],files={'file':('clip.mp4',video,'video/mp4')})
    assert r.status_code==201
    session=r.json()['session'];assert session['plate_options']==options
    job=app.state.storage.claim_next();assert json.loads(job['plate_options'])==options
    client.post(f"/api/sessions/{session['id']}/cancel")
    retry=client.post(f"/api/sessions/{session['id']}/retry").json()['session']
    assert retry['plate_options']==options and retry['status']=='queued'
    with TestClient(app) as other:
        assert other.get(f"/api/sessions/{session['id']}").status_code==404


@pytest.mark.parametrize('options',[{'plate_mm':0},{'plate_mm':1001},{'load_kg':-1},{'height_cm':251},{'plate_mm':float('nan')},{'plate_mm':450,'unknown':1}])
def test_invalid_calibration_rejected_before_queue(setup,options):
    app,client,video=setup
    r=client.post('/api/sessions/upload',files={'file':('clip.mp4',video,'video/mp4')},data={'exercise':'squat','plate_options':json.dumps(options)})
    assert r.status_code==422
    assert app.state.storage.claim_next() is None


def test_reference_calibration_is_independent(setup):
    app,client,video=setup
    r=client.post('/api/references',files={'file':('clip.mp4',video,'video/mp4')},data={'exercise':'bench_press','plate_options':json.dumps({'plate_mm':400})})
    assert r.status_code==201
    reference=r.json()['reference']
    assert reference['plate_options']=={'plate_mm':400,'load_kg':None,'height_cm':None}
    assert json.loads(app.state.storage.claim_next()['plate_options'])['plate_mm']==400


def test_height_mapping_is_monotonic_with_plate_jitter():
    rep={'start':0,'far_in':2,'far_out':3,'back':5}
    t,p=progress_knots(rep,np.arange(0,5.1,.5),np.array([0,1,2,1.8,3,3,3,2,1.1,1.2,0]))
    assert p[0]==0 and p[-1]==1
    assert all(a<=b for a,b in zip(p,p[1:]))
    assert all(a<=b for a,b in zip(t,t[1:]))


def test_first_auto_record_uses_plate_load_but_preserves_later_user_edit(setup):
    app,client,video=setup
    r=client.post('/api/sessions/upload',files={'file':('clip.mp4',video,'video/mp4')},data={'exercise':'squat','plate_options':json.dumps({'plate_mm':450,'load_kg':70})})
    assert r.status_code==201
    job=app.state.storage.claim_next()
    result={'rep_count':5,'duration_seconds':1,'plate':{'options':{'plate_mm':450,'load_kg':70}}}
    assert app.state.storage.complete(job['id'],job['generation'],result)
    with app.state.storage.connection() as db:
        entry=db.execute('SELECT weight_kg FROM workout_entries WHERE session_id=?',(job['id'],)).fetchone()
        assert entry['weight_kg']==70
        db.execute('UPDATE workout_entries SET weight_kg=80 WHERE session_id=?',(job['id'],))
        app.state.storage._upsert_auto_entry(db,job,result)
        assert db.execute('SELECT weight_kg FROM workout_entries WHERE session_id=?',(job['id'],)).fetchone()['weight_kg']==80
