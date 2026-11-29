"""Conservative 2D wrist-to-plate association for an explicitly selected person.

This is an observable track-consistency gate, not a probability or identity ground truth.
Only real high-confidence RTMPose wrists at nearby timestamps are used. Every reported
plate repetition must pass; missing/ambiguous evidence keeps the original joint result.
"""
from bisect import bisect_left
import math
import numpy as np

VERSION='wrist-plate-1.1.0'
MAX_TIME_GAP=.12
MIN_CONFIDENCE=.5
MIN_COVERAGE=.6
MIN_CORRELATION=.85
# Plate centre to wrist, in observed plate diameters. This nearness only decides which wrist/plate samples are paired;
# whether the plate follows the wrist is decided by the motion checks below (coverage, correlation, offset residual).
MAX_HORIZONTAL_OFFSET=2.
# 1.2 since 1.1.0 (was 0.6). Seen from the side the near plate is closer to the camera than the hands, so it appears
# lower: development deadlifts whose plate count and selected person were both right had per-video median offsets of
# 0.54-0.79 diameters (p90 up to 1.0), and 0.6 cut half of those samples away (2026-11-13, work/pipeline_eval_20261113).
MAX_VERTICAL_OFFSET=1.2
# Since 1.1.0 the residual is measured around the fitted line wrist_y = slope * plate_y + offset, not around a constant
# offset. Perspective scales the two paths differently (the near plate travels more pixels than the hands behind it), so
# the plain offset drifts with the bar height: development deadlifts and squats with correlation >= .99 had constant-offset
# residuals of 0.23-0.34 and were rejected. The slope must stay within what a plate in front of or behind the hands gives.
MAX_OFFSET_RESIDUAL=.22  # relative to the observed plate diameter
MIN_SLOPE=.5
MAX_SLOPE=1.6


def nearest(items,times,time):
    if not times:return None
    at=bisect_left(times,time)
    index=min((i for i in (at-1,at) if 0<=i<len(times)),key=lambda i:abs(times[i]-time))
    return items[index] if abs(times[index]-time)<=MAX_TIME_GAP else None


def wrists(frame,width,height):
    points=frame.get('keypoints',[]) if frame else []
    if len(points)!=17:return []
    return [(side,np.array([points[i][0]*width,points[i][1]*height])) for side,i in [('left',9),('right',10)]
        if len(points[i])>=3 and all(math.isfinite(float(v)) for v in points[i][:3]) and points[i][2]>=MIN_CONFIDENCE]


def near_wrist(center,diameter,point):
    delta=np.abs(np.asarray(center)-point)
    return bool(diameter>0 and delta[0]<=MAX_HORIZONTAL_OFFSET*diameter and delta[1]<=MAX_VERTICAL_OFFSET*diameter)


def detection_filter(pose):
    frames=pose['frames'];times=[f['time'] for f in frames]
    width,height=pose['width'],pose['height']
    def filter_detections(detections,time):
        candidates=wrists(nearest(frames,times,time),width,height)
        return [d for d in detections if any(near_wrist(d.center,max(d.size),p) for _,p in candidates)]
    return filter_detections


def check_association(pose,rows,repetitions,width,height):
    result={'version':VERSION,'status':'unverified','reason':'insufficient_evidence','repetitions':[],
            'message':'선택한 사람의 손목과 원판 경로가 연결되는지 확인하지 못해 관절 결과를 사용했어요.'}
    if not repetitions or (pose.get('width'),pose.get('height'))!=(width,height):return result
    times=[r['t'] for r in rows]
    for rep in repetitions:
        # Validate the entire reported repetition, not just a convenient moving subsection.
        frames=[f for f in pose['frames'] if rep['start']<=f['time']<=rep['back']]
        paired={'left':[],'right':[]};ambiguous=0
        for frame in frames:
            row=nearest(rows,times,frame['time']);plate=row.get('plate',{}) if row else {}
            if not plate.get('used') or not plate.get('center') or not plate.get('box'):continue
            box=plate['box'];diameter=max(box[2]-box[0],box[3]-box[1])
            if not math.isfinite(diameter) or diameter<=0:continue
            valid=wrists(frame,width,height)
            # Distinct plates at different heights near these wrists leave an ambiguous association.
            alternatives=[d for d in row.get('dets',[]) if len(d)>=5 and d[4]>=.5 and
                any(near_wrist(((d[0]+d[2])/2,(d[1]+d[3])/2),max(d[2]-d[0],d[3]-d[1]),p) for _,p in valid)]
            if any(abs((d[1]+d[3])/2-plate['center'][1])>.5*diameter for d in alternatives):ambiguous+=1
            for side,point in valid:
                if near_wrist(plate['center'],diameter,point):
                    paired[side].append([frame['time'],*point,*plate['center'],diameter])
        checks=[]
        for side,pairs in paired.items():
            if len(pairs)<8:continue
            a=np.asarray(pairs);d=float(np.median(a[:,5]));coverage=len(a)/max(1,len(frames))
            duration=rep['back']-rep['start']
            gap=max(np.diff(a[:,0]),default=float('inf'))
            span=a[-1,0]-a[0,0]
            plate_motion=float(np.percentile(a[:,4],90)-np.percentile(a[:,4],10))/d
            wrist_motion=float(np.percentile(a[:,2],90)-np.percentile(a[:,2],10))/d
            moving=min(np.std(a[:,2]),np.std(a[:,4]))>1e-6
            corr=float(np.corrcoef(a[:,2],a[:,4])[0,1]) if moving else 0.
            # wrist_y against plate_y: the slope absorbs the perspective scale, the residual is what the line leaves.
            slope,intercept=(float(v) for v in np.polyfit(a[:,4],a[:,2],1)) if moving else (0.,float(np.median(a[:,2])))
            residual=float(np.percentile(np.abs(a[:,2]-(slope*a[:,4]+intercept)),90))/d
            horizontal=a[:,1]-a[:,3]
            hres=float(np.percentile(np.abs(horizontal-np.median(horizontal)),90))/d
            tests={'coverage':coverage>=MIN_COVERAGE,'span':span>=max(.6,.75*duration),'gap':gap<=.35,
                   'plate_motion':plate_motion>=.35,'wrist_motion':wrist_motion>=.2,'correlation':corr>=MIN_CORRELATION,
                   'slope':MIN_SLOPE<=slope<=MAX_SLOPE,'offset_residual':residual<=MAX_OFFSET_RESIDUAL,
                   'horizontal':hres<=.5,'ambiguity':ambiguous/max(1,len(frames))<.2}
            passed=all(tests.values())
            checks.append({'wrist':side,'samples':len(a),'coverage':round(coverage,4),'correlation':round(corr,4),
                'slope':round(slope,4),'offset_residual':round(residual,4),
                'failed':[name for name,ok in tests.items() if not ok],'passed':bool(passed)})
        chosen=max(checks,key=lambda c:(c['passed'],c['coverage'],c['correlation']),default=None)
        result['repetitions'].append({'rep':rep['n'],'passed':bool(chosen and chosen['passed']),'evidence':chosen})
    if all(r['passed'] for r in result['repetitions']):
        result.update(status='supported',reason='wrist_path_consistent',
            message='선택한 사람의 손목과 원판 경로가 연결 조건을 충족했어요. 겹침·거울이 있다면 영상에서도 같은 바벨인지 확인해 주세요.')
    return result
