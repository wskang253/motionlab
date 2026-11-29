"""Replay saved keypoints without changing the user's stored analysis or thresholds."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sys
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from app.counter import ExerciseCounter, SIDES, RULES_VERSION

parser=argparse.ArgumentParser()
parser.add_argument('analysis',type=Path)
parser.add_argument('--output',type=Path)
args=parser.parse_args()
data=json.loads(args.analysis.read_text(encoding='utf-8'))
counter=ExerciseCounter(data['exercise'],data['width']/data['height'])
reasons=Counter();scores=[]
for frame in data['frames']:
    output=counter.update(frame['keypoints'],frame['time'])
    reasons[output['tracking_reason']]+=1
    points=np.asarray(frame['keypoints'])
    if points.shape==(17,3):
        scores.append(max(float(np.min(points[list(side[counter.rule['metric']]),2])) for side in SIDES.values()))
report={'exercise':data['exercise'],'rules_version':RULES_VERSION,'frames':len(data['frames']),
        'pose_frames':len(scores),'reason_counts':dict(reasons),'replayed_repetitions':counter.rep_count,
        'primary_joint_confidence_percentiles':np.round(np.percentile(scores,[5,50,95]),4).tolist() if scores else [],
        'note':'Tracking diagnostics only. Not a labelled accuracy evaluation; source analysis unchanged.'}
encoded=json.dumps(report,ensure_ascii=False,indent=2)
if args.output:args.output.write_text(encoded,encoding='utf-8')
print(encoded)
