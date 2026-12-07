import hashlib
import json
from types import SimpleNamespace

import pytest
from app import stgcn


def install(tmp_path,monkeypatch):
    model=tmp_path/'stgcn'/stgcn.MODEL_NAME;model.parent.mkdir()
    model.write_bytes(b'synthetic-model-not-real-onnx')
    action={'file':f'stgcn/{stgcn.MODEL_NAME}','sha256':hashlib.sha256(model.read_bytes()).hexdigest(),
            'classes':list(stgcn.CLASSES),'phases':['ready','down','up']}
    manifest=tmp_path/'manifest.json';manifest.write_text(json.dumps({'action':action}))
    monkeypatch.setenv('MOTIONLAB_MODEL_DIR',str(tmp_path))
    monkeypatch.setattr(stgcn,'_SESSION',None);monkeypatch.setattr(stgcn,'_MODEL_SHA256',None)
    return model,manifest,action


def test_model_bytes_must_match_manifest_and_missing_file_still_disables_model(tmp_path,monkeypatch):
    model,_,action=install(tmp_path,monkeypatch)
    data,fingerprint=stgcn.verified_model()
    assert data==model.read_bytes() and fingerprint==action['sha256']
    model.write_bytes(data+b'changed')
    with pytest.raises(ValueError,match='manifest'):stgcn.verified_model()
    model.unlink()
    assert not stgcn.available()


@pytest.mark.parametrize('field,value',[('classes',['deadlift','squat','bench_press']),('phases',['up','down','ready']),
                                     ('file','../different.onnx'),('sha256',None)])
def test_manifest_identity_mismatch_is_rejected(tmp_path,monkeypatch,field,value):
    _,manifest,action=install(tmp_path,monkeypatch)
    action[field]=value;manifest.write_text(json.dumps({'action':action}))
    with pytest.raises(ValueError,match='manifest'):stgcn.verified_model()


def test_ort_receives_verified_bytes_and_wrong_io_is_never_cached(tmp_path,monkeypatch):
    import onnxruntime as ort
    model,_,action=install(tmp_path,monkeypatch)
    calls=[]
    nodes=[SimpleNamespace(name=n,shape=s,type='tensor(float)') for n,s in
           [('pose_window',[1,4,32,17,1]),('action_logits',[1,3]),('phase_logits',[1,3,3])]]
    candidate=SimpleNamespace(get_inputs=lambda:nodes[:1],get_outputs=lambda:nodes[1:])
    def factory(data,**kwargs):calls.append(data);return candidate
    monkeypatch.setattr(ort,'InferenceSession',factory)
    nodes[2].shape=[1,3,4]
    with pytest.raises(ValueError,match='입력·출력'):stgcn.session()
    assert stgcn._SESSION is None
    nodes[2].shape=[1,3,3]
    assert stgcn.session() is candidate
    assert calls[-1]==model.read_bytes()
    assert stgcn.model_fingerprint()==action['sha256']
