import time
import uuid
import pytest
from fastapi.testclient import TestClient
from app.main import create_app
from app.training import clean_draft, records

def payload():
    now = int(time.time()*1000)-100000
    plan = {'exercise':'squat','weight':60,'reps':5,'sets':1}
    return {'started':now,'ended':now+90000,'active':None,'plan':plan,
            'sets':[{**plan,'id':str(uuid.uuid4()),'started':now+10000,'ended':now+30000,'rest':999999},
                    {**plan,'id':str(uuid.uuid4()),'started':now+60000,'ended':now+80000,'rest':0}]}

def test_timing_validation_and_server_rest():
    body=payload(); cleaned=clean_draft(body)
    assert [s['rest'] for s in cleaned['sets']]==[10000,30000]
    body['sets'][1]['started']=body['started']
    with pytest.raises(ValueError): clean_draft(body)

def test_invalid_numbers_and_duplicate_sets():
    body=payload();body['sets'][0]['weight']=float('nan')
    with pytest.raises(ValueError):clean_draft(body)
    body=payload();body['sets'][1]['id']=body['sets'][0]['id']
    with pytest.raises(ValueError):clean_draft(body)

def test_pr_excludes_demo_and_compares_reps_at_same_weight():
    def r(i,w,reps,source='manual'):return {'id':str(i),'created_at':str(i),'date':'2026-01-01','exercise':'squat','weight_kg':w,'reps':reps,'source':source}
    result=records([r(1,100,5),r(2,200,8,'demo'),r(3,100,6),r(4,105,3),r(5,105,0)])
    assert [x['kinds'] for x in result]==[['무게'],['동일 무게 횟수']]

@pytest.fixture
def app(tmp_path,monkeypatch):
    for key in ['INFERENCE_PROXY_TOKEN','BACKEND_PUBLIC_URL','STORAGE_MODE']:monkeypatch.delenv(key,raising=False)
    return create_app(tmp_path/'data',start_worker=False)

def login(c,name):
    assert c.post('/api/auth/signup',json={'username':name,'password':'long-enough-pass9'}).status_code==201

def test_atomic_finish_idempotence_owner_isolation_and_durable_routine(app):
    key=str(uuid.uuid4());body=payload()
    with TestClient(app) as c:
        assert c.get('/api/training').status_code==401
        login(c,'training_one')
        rid=str(uuid.uuid4())
        assert c.put('/api/training/routines/'+rid,json={'name':'하체','exercises':[body['plan']]}).status_code==200
        assert c.put('/api/training/drafts/'+key,json={**body,'ended':None}).status_code==200
        assert c.post('/api/training/finish/'+key,json=body).status_code==200
        assert c.post('/api/training/finish/'+key,json=body).status_code==200
        result=c.get('/api/training').json()
        assert len(result['routines'])==1 and len(result['history'])==1 and not result['drafts']
        with app.state.storage.connection() as db:
            assert db.execute('SELECT COUNT(*) FROM workout_entries').fetchone()[0]==2
        assert c.put('/api/training/drafts/'+key,json=body).status_code==409
        with TestClient(app) as other:
            login(other,'training_two')
            assert other.get('/api/training').json()['history']==[]
            other.delete('/api/training/routine/'+rid)
        assert len(c.get('/api/training').json()['routines'])==1

def test_bad_video_rolls_back_entire_workout(app):
    with TestClient(app) as c:
        login(c,'training_bad');body=payload();body['sets'][1]['video']=str(uuid.uuid4())
        assert c.post('/api/training/finish/'+str(uuid.uuid4()),json=body).status_code==400
        with app.state.storage.connection() as db:
            assert db.execute('SELECT COUNT(*) FROM workout_entries').fetchone()[0]==0

def test_analysis_enriches_linked_manual_set_without_duplicating_or_overwriting(app):
    with TestClient(app) as c:
        login(c,'training_link');store=app.state.storage
        with store.connection() as db: owner=db.execute('SELECT owner_id FROM accounts').fetchone()[0]
        sid=str(uuid.uuid4());now='2026-11-01T00:00:00+00:00'
        with store.connection() as db:
            db.execute("""INSERT INTO sessions(id,owner_id,kind,title,exercise,input_type,filename,video_path,mime,bytes,duration_seconds,status,progress,stage,created_at,updated_at)
                VALUES(?,?,'session','test','squat','webcam','test.webm','test.webm','video/webm',10,1,'processing',10,'test',?,?)""",(sid,owner,now,now))
        body=payload();body['sets']=body['sets'][:1];body['sets'][0]['video']=sid
        assert c.post('/api/training/finish/'+str(uuid.uuid4()),json=body).status_code==200
        with store.connection() as db:
            row=dict(db.execute('SELECT * FROM sessions WHERE id=?',(sid,)).fetchone())
            store._upsert_auto_entry(db,row,{'rep_count':99,'valid_frame_ratio':.8,'repetitions':[]})
            entries=db.execute('SELECT * FROM workout_entries').fetchall()
            assert len(entries)==1 and entries[0]['reps']==5 and entries[0]['weight_kg']==60
