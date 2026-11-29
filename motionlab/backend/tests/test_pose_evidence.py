"""Independent geometry examples and no fabricated ground truth in EV-6 tools."""
from copy import deepcopy
import json
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import audit_pose_evidence as ev


def analysis():
    kp = [[0., 0., .9] for _ in range(17)]
    # Pixel vectors from the knee: (0,-100) and (100,0), therefore 90 degrees.
    kp[11], kp[13], kp[15] = [.5, 0., .9], [.5, 1., .9], [1., 1., .9]
    # Set right joints degenerate, so the left is the only usable knee.
    q = [[float(i), 0., 0.] for i in range(17)]
    return dict(exercise='squat', plate=dict(width=200,height=100),
                frames=[dict(time=i/10,keypoints=kp,keypoints3d=q) for i in range(6)])


def test_aspect_correction_and_missing_points():
    a = analysis()
    a['frames'][0]['keypoints'][15] = [1., 0., .9]
    # Pixel vectors (0,-100), (100,-100): 45 degrees. Normalized-coordinate angle would differ.
    angle, reason = ev.observation(a,0,'left','knee')
    assert angle == pytest.approx(45.) and reason is None
    a['frames'][0]['keypoints'][15][2] = .34
    assert ev.observation(a,0,'left','knee') == (None,'low_confidence')
    del a['plate']
    assert ev.observation(a,0,'left','knee') == (None,'missing_dimensions')


def test_bone_stability_is_translation_invariant_and_not_accuracy():
    a = analysis()
    for i,f in enumerate(a['frames']):
        f['keypoints3d'] = [[p[0]+i*10,p[1]-i*5,p[2]+i] for p in f['keypoints3d']]
    result = ev.bone_stability(a)
    assert result['valid_3d_frames'] == 6
    assert all(b['p90_relative_deviation'] == 0 for b in result['bones'])
    a['frames'] = a['frames'][:4]
    assert all(b['p90_relative_deviation'] is None for b in ev.bone_stability(a)['bones'])


@pytest.fixture
def sheet(tmp_path):
    path = tmp_path/'a.json'
    path.write_text(json.dumps(analysis()),encoding='utf-8')
    sources=tmp_path/'sources.json'
    sources.write_text(json.dumps([dict(id='one',analysis='a.json')]),encoding='utf-8')
    return ev.worksheet(sources)


def test_unlabelled_sheet_cannot_produce_zero_error_or_predictions(sheet):
    assert all(r['manual_angle_deg'] is None and 'predicted_deg' not in r for r in sheet['rows'])
    result=ev.score(sheet)['groups']['all']
    assert result['scored']==0 and result['mae_deg'] is None
    assert result['skipped']=={'unlabelled':len(sheet['rows'])}


def test_manual_angle_score_and_immutable_frame(sheet):
    row=sheet['rows'][0]
    row.update(frame_index=0,time=0,metric='knee',side='left',manual_angle_deg=80,annotator='reviewer-a')
    result=ev.score(sheet)['groups']['all']
    assert result['scored']==1 and result['mae_deg']==pytest.approx(10)
    row['time']=.2
    with pytest.raises(ValueError,match='frame/time'):
        ev.score(sheet)


def test_3d_and_invalid_manual_labels_rejected(sheet):
    row=sheet['rows'][0]
    row['coordinate_space']='3d'
    with pytest.raises(ValueError,match='2D labels'):
        ev.score(sheet)
    row['coordinate_space']='raw_2d_pixels'
    row['annotator']='reviewer-a'
    for invalid in (True,float('nan'),181,-1):
        row['manual_angle_deg']=invalid
        with pytest.raises(ValueError,match='finite'):
            ev.score(sheet)


def test_duplicate_and_changed_source_rejected(sheet):
    duplicate=deepcopy(sheet)
    duplicate['rows'].append(duplicate['rows'][0])
    with pytest.raises(ValueError,match='duplicate'):
        ev.score(duplicate)
    row=sheet['rows'][0]
    row.update(manual_angle_deg=90,annotator='reviewer-a')
    Path(row['analysis']).write_text('{}',encoding='utf-8')
    with pytest.raises(ValueError,match='analysis changed'):
        ev.score(sheet)
