import copy
from dataclasses import replace
from types import SimpleNamespace
import numpy as np
import pytest
from app.plate_association import check_association,detection_filter


def tracks():
    rows=[];frames=[]
    for t in np.linspace(0,2,41):
        y=200+100*np.sin(np.pi*t/2)
        box=[270,y-50,370,y+50]
        rows.append({'t':float(t),'plate':{'used':True,'box':box,'center':[320,y],'src':'det'},'dets':[[*box,.9]]})
        kp=[[.5,.5,.9] for _ in range(17)]
        kp[9]=[.48,(y-5)/480,.9];kp[10]=[.52,(y+5)/480,.9]
        frames.append({'time':float(t),'keypoints':kp,'quality':1.})
    pose={'frames':frames,'width':640,'height':480,'rep_count':2,'repetitions':[],'feedback':[]}
    reps=[{'n':1,'start':0.,'back':2.}]
    return pose,rows,reps


def test_matching_wrist_and_plate_paths_support_association():
    pose,rows,reps=tracks();result=check_association(pose,rows,reps,640,480)
    assert result['status']=='supported' and result['repetitions'][0]['evidence']['coverage']==1
    # Pure function: no rewriting of the selected person's pose or original count.
    assert pose['rep_count']==2


@pytest.mark.parametrize('failure',['far','opposite','still','hidden','gap','ambiguous','timing'])
def test_unrelated_or_insufficient_motion_never_supports_association(failure):
    pose,rows,reps=tracks()
    for i,frame in enumerate(pose['frames']):
        for k in (9,10):
            if failure=='far':frame['keypoints'][k][0]=.98
            elif failure=='opposite':frame['keypoints'][k][1]=(300-100*np.sin(np.pi*frame['time']/2))/480
            elif failure=='still':frame['keypoints'][k][1]=250/480
            elif failure=='hidden':frame['keypoints'][k][2]=.2
            elif failure=='gap' and 12<i<26:frame['keypoints'][k][2]=0
        if failure=='ambiguous':
            y=rows[i]['plate']['center'][1];rows[i]['dets'].append([270,y,370,y+110,.9])
        if failure=='timing':frame['time']+=10
    assert check_association(pose,rows,reps,640,480)['status']=='unverified'


def shifted(offset):
    """tracks() with both wrists moved by offset(time) pixels relative to the plate centre (plate diameter 100 px)."""
    pose,rows,reps=tracks()
    for frame,row in zip(pose['frames'],rows):
        for k in (9,10):frame['keypoints'][k][1]=(row['plate']['center'][1]+offset(frame['time']))/480
    return pose,rows,reps


def test_side_view_offset_between_wrist_and_near_plate_still_supports_association():
    # 1.1.0: from the side the near plate appears 0.5-0.8 diameters below the hands (development deadlifts).
    pose,rows,reps=shifted(lambda t:-75)
    result=check_association(pose,rows,reps,640,480)
    assert result['version']=='wrist-plate-1.1.0' and result['status']=='supported'
    assert result['repetitions'][0]['evidence']['coverage']==1
    pose,rows,reps=shifted(lambda t:-150)  # 1.5 diameters away is not this person's plate
    far=check_association(pose,rows,reps,640,480)
    assert far['status']=='unverified' and far['repetitions'][0]['evidence'] is None


def test_perspective_scale_between_wrist_and_plate_paths_is_absorbed_by_the_slope():
    # The hands are farther from the camera than the near plate, so the wrist travels fewer pixels (here 55%). Around a
    # constant offset that is a residual of about 0.25 diameters (rejected by 1.0.0); around the fitted line it is none.
    wave=lambda t:np.sin(np.pi*t/2)
    result=check_association(*shifted(lambda t:-45*wave(t)-40),640,480)
    evidence=result['repetitions'][0]['evidence']
    assert result['status']=='supported' and evidence['failed']==[]
    assert evidence['slope']==pytest.approx(.55,abs=.01) and evidence['offset_residual']<.02 and evidence['correlation']>.99
    # A wrist that travels far more than the plate is not holding this bar.
    faster=check_association(*shifted(lambda t:80*wave(t)),640,480)['repetitions'][0]['evidence']
    assert not faster['passed'] and faster['failed']==['slope'] and faster['slope']==pytest.approx(1.8,abs=.01)


def test_wrist_that_wobbles_around_the_plate_path_leaves_a_residual():
    result=check_association(*shifted(lambda t:30*np.sin(4*np.pi*t)),640,480)
    evidence=result['repetitions'][0]['evidence']
    assert result['status']=='unverified' and 'offset_residual' in evidence['failed'] and evidence['offset_residual']>.22


def test_person_gate_keeps_a_plate_below_the_wrist_within_the_vertical_limit():
    pose,rows,reps=tracks();gate=detection_filter(pose)
    below=SimpleNamespace(center=(320,275),size=(100,100))  # about 0.75 diameters under the wrists at t=0
    distant=SimpleNamespace(center=(320,350),size=(100,100))  # about 1.5 diameters
    assert gate([below,distant],0)==[below]


def test_person_gate_excludes_another_bar_and_uses_real_timestamps():
    pose,rows,reps=tracks();gate=detection_filter(pose)
    near=SimpleNamespace(center=(320,200),size=(100,100))
    far=SimpleNamespace(center=(630,450),size=(100,100))
    assert gate([near,far],0)==[near]
    assert gate([near],20)==[]


@pytest.mark.parametrize('linked',[True,False])
def test_selected_person_pipeline_keeps_plate_only_when_connection_passes(tmp_path,monkeypatch,linked):
    from app import plate
    from app.plate_vendor import jobs
    pose,rows,_=tracks()
    if not linked:
        for f in pose['frames']:
            for k in (9,10):f['keypoints'][k][1]=.05
    target={'candidate':1,'box':[.2,.1,.7,.9],'time':0}
    calls=[]
    def joint(*a,**kw):calls.append(kw['target']);return copy.deepcopy(pose)
    monkeypatch.setattr(plate,'analyze_video',joint)
    model=tmp_path/'plate.onnx';model.write_bytes(b'test');monkeypatch.setattr(plate,'model_path',lambda:model)
    monkeypatch.setattr(plate,'validate_video',lambda p:{'duration':2})
    values={'start':0,'far_in':1,'far_out':1,'back':2,'down':1,'up':1,'rom_m':.3,'v_mean':.3,'blank':0}
    def process(*a,**kw):
        assert callable(kw['detection_filter']) and kw['pose'] is False
        return ({'sets':[{'set':1,'rep_values':[values],'sentences':[]}],'plate_frames':41,'frames':41,'width':640,'height':480},
                rows,{'t':[0,1,2],'y':[.5,.2,.5]})
    monkeypatch.setattr(jobs,'process_video',process)
    out=plate.analyze_plate_video(tmp_path/'v.mp4','squat',{'plate_mm':450},target=target)
    assert calls==[target]  # never rerun or silently choose a different person
    assert out['count_source']==('plate' if linked else 'joint')
    assert ('plate' in out)==linked
    assert out['plate_association']['status']==('supported' if linked else 'unverified')
    assert out['rep_count']==(1 if linked else 2)


def test_detector_filter_receives_pts_not_frame_index(monkeypatch):
    from app.plate_vendor import jobs
    from app.plate_vendor.core.config import DEFAULT
    captured=[]
    monkeypatch.setattr(jobs.video,'frames',lambda p:iter([(5.2,np.zeros((8,8,3),dtype=np.uint8)),(5.45,np.zeros((8,8,3),dtype=np.uint8))]))
    def fake_pass(*a,**kw):return [],(8,8)
    monkeypatch.setattr(jobs,'_recognize_pass',fake_pass)
    from app.plate_vendor.core.recog import plate_pick
    monkeypatch.setattr(plate_pick,'choose_plate',lambda *a,**kw:(None,None,None))
    jobs.recognize('unused',detector=lambda *a:[],track_cfg=replace(DEFAULT.track,plate_pick=True),
        detection_filter=lambda det,t:captured.append(t) or det)
    assert captured==[5.2,5.45]
