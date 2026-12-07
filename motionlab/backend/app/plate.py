"""Team plate measurements joined to MotionLab's owner-scoped RTMPose analysis.

No synthetic detector. When the plate is not tracked or no complete repetition is found, the upload is not reported
as "0 reps": the RTMPose analysis that runs anyway becomes the result (count_source "joint", plate_fallback with the
reason), shown on the joint result screen with a warning. Old results and live pose counting remain readable.
"""
from __future__ import annotations
import functools
import hashlib
import math
import os
from pathlib import Path
import numpy as np
from .analysis import AnalysisCancelled, analyze_video
from .count_paths import HOLD_S, VERSION as PATHS_VERSION, combine, seen_intervals, tail_limit
from .media import validate_video
from .schemas import PlateOptions

MODEL_SHA256 = "8f5077aa9ccf2a355fca48b21d7294419aaa20391564a306782665cf3842b838"
# 1.4.0 (2026-11-13): squat low-tracking count rule below; person-plate association wrist-plate-1.1.0.
# 1.5.0 (2026-11-29): plate + pose path switch (count_paths, team presentation 2026-11-19).
RULES_VERSION = "team-plate-motionlab-1.5.0"
# Squat only (user decision 2026-11-13): when the plate was tracked in less than this share of frames and the joint
# counter found more repetitions, the joint count is recorded instead of the plate count. Development data (397 labelled
# videos): all 10 squats on the plate path below 0.8 had the joint count above the plate count; plate count right 0,
# joint count right 7. Bench press is excluded (joint right 0 of 8 there), deadlift had a single case. SYS-11.
LOW_PLATE_TRACKING = .8


def prefers_joint_count(exercise: str, tracking: float, plate_count: int, joint_count: int) -> bool:
    return exercise == "squat" and tracking < LOW_PLATE_TRACKING and joint_count > plate_count


def model_path():
    directory = Path(os.environ.get("MOTIONLAB_MODEL_DIR", Path(__file__).resolve().parents[1] / "models"))
    return Path(os.environ.get("MOTIONLAB_PLATE_MODEL", directory / "plate/plate_tiny.onnx"))


@functools.lru_cache(maxsize=4)
def _digest(path: str, size: int, mtime: float) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def model_digest(path: Path) -> str:
    stat = path.stat()
    return _digest(str(path), stat.st_size, stat.st_mtime)


def finite(value):
    if isinstance(value, dict):
        return {k: finite(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [finite(v) for v in value]
    if isinstance(value, (float, np.floating)):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, np.integer):
        return int(value)
    return value


def progress_knots(rep, times, depth):
    """Team web prep_reps semantics: monotonic height fractions by direction."""
    near = lambda t: int(np.argmin(abs(times-t)))
    i0, i1, fi, fo = [near(rep[k]) for k in ('start', 'back', 'far_in', 'far_out')]
    maximum = max(depth[i0:i1+1], default=0)
    pairs, run = [], 0
    for i in range(i0, min(fi, fo)+1):
        run = max(run, depth[i]/maximum if maximum else 0)
        pairs.append((times[i], .49*min(1, max(0, run))))
    pairs.extend([(rep['far_in'], .49), (max(rep['far_out'], rep['far_in']+.001), .51)])
    run = 0
    for i in range(max(fi, fo)+1, i1+1):
        run = max(run, 1-depth[i]/maximum if maximum else 0)
        pairs.append((times[i], .51+.49*min(1, max(0, run))))
    pairs.append((rep['back'], 1))
    pairs.sort()
    return [[float(t) for t, _ in pairs], np.maximum.accumulate([p for _, p in pairs]).tolist()]


def analyze_plate_video(path, exercise, options, progress=lambda *_: None, cancelled=lambda: False, *, target=None, prefix=None):
    """`prefix`: poses the exercise recognition already computed (analysis.PosePrefix), handed to the one analyze_video call."""
    reuse = {'prefix': prefix} if prefix is not None else {}
    from .plate_vendor.jobs import process_video
    from .plate_device import configured_device
    from .plate_vendor.core.geometry import plate_geometry, box_angle_reliable
    opts = PlateOptions.model_validate(options).model_dump()
    model = model_path()
    if not model.is_file():
        raise ValueError("원판 모델이 준비되지 않았습니다. 분석 서버의 plate_tiny.onnx 설치를 확인해 주세요.")
    digest = model_digest(model)
    metadata = validate_video(path)
    duration = metadata['duration']
    pose=None
    selected_filter=None
    if target is not None:
        from .plate_association import detection_filter
        pose=analyze_video(path,exercise,lambda p,s:progress(min(46,.46*p),s),cancelled,target=target,**reuse)
        selected_filter=detection_filter(pose)
        if cancelled():raise AnalysisCancelled('사용자가 분석을 취소했습니다.')
    def on_frame(seq, timestamp, image, state):
        if cancelled():
            raise AnalysisCancelled("사용자가 분석을 취소했습니다.")
        if seq % 12 == 0:
            progress(min(96 if pose else 46, (48 if pose else 3)+(48 if pose else 43)*timestamp/max(duration, .01)), "원판을 검출하고 운동자와의 연결을 확인하고 있습니다." if pose else "원판을 검출하고 이동 경로를 추적하고 있습니다.")
    progress(48 if pose else 2, "원판 검출 모델을 준비하고 있습니다.")
    result, rows, signal = process_video(path, 'bench' if exercise=='bench_press' else exercise,
        plate_mm=opts['plate_mm'], model=str(model), device=configured_device(), pose=False, on_frame=on_frame,
        **({'detection_filter':selected_filter} if selected_filter else {}))
    execution = result.get('detector_execution')
    if cancelled():
        raise AnalysisCancelled("사용자가 분석을 취소했습니다.")
    reps = []
    for group in result['sets']:
        for v in group['rep_values']:
            if any(v.get(k) is None for k in ('start','far_in','far_out','back','down','up')):
                continue
            reps.append(dict(n=len(reps)+1, set=group['set'], start=v['start'], far_in=v['far_in'], far_out=v['far_out'],
                back=v['back'], rom_cm=v['rom_m']*100, down=v['down'], pause=v.get('far_pause') or 0,
                up=v['up'], velocity_m_s=v['v_mean'], blank=v['blank'], far_pause=v.get('far_pause'), far_dist_m=v.get('far_dist_m')))
    if not reps:
        # 2026-11-08 audit: 15 of 36 labelled videos ended at 0 reps (plate not visible from the side) while the joint
        # counter found them. Keep the joint result instead of a silent 0 (or a failed analysis).
        tracking = result['plate_frames']/max(1, result['frames'])
        return joint_fallback(path, exercise, opts, digest, tracking, progress, cancelled, target,
            reason='person_selection' if target is not None else None,pose=pose,execution=execution,reuse=reuse)
    association=None
    if target is not None:
        from .plate_association import check_association
        association=check_association(pose,rows,reps,result['width'],result['height'])
        if association['status']!='supported':
            return joint_fallback(path,exercise,opts,digest,result['plate_frames']/max(1,result['frames']),
                progress,cancelled,target,reason='person_selection',pose=pose,association=association,execution=execution)
        pose['plate_association']=association
    if pose is None:
        pose = analyze_video(path, exercise, lambda p,s: progress(min(96,50+.46*p), s), cancelled, target=target, **reuse)
    tracking = result['plate_frames']/max(1, result['frames'])
    # Plate + pose path switch (count_paths): plate repetitions while the plate is detected (+0.5 s), joint ones elsewhere.
    seen = seen_intervals([r['t'] for r in rows], [r.get('plate', {}).get('src') for r in rows])
    plate_counted, joint_added, after_set = combine(reps, pose['repetitions'], seen)
    limit = tail_limit(plate_counted)
    paths = dict(version=PATHS_VERSION, hold_s=HOLD_S, plate_seen=seen, plate_reps=len(reps),
                 plate_counted=len(plate_counted), joint_added=len(joint_added),
                 plate_dropped=[[r['start'], r['back']] for r in reps if r not in plate_counted],
                 tail_until=None if limit is None else round(limit, 3), joint_after_set=[[r['start'], r['end']] for r in after_set])
    total = len(plate_counted) + len(joint_added)
    if total == 0:
        return joint_fallback(path, exercise, opts, digest, tracking, progress, cancelled, target, reason='no_reps',
                              pose=pose, plate_count=0, execution=execution, paths=paths)
    if prefers_joint_count(exercise, tracking, total, pose['rep_count']):
        return joint_fallback(path, exercise, opts, digest, tracking, progress, cancelled, target,
                              reason='low_plate_tracking', pose=pose, plate_count=total, execution=execution, paths=paths)
    reps = [dict(r, n=i + 1) for i, r in enumerate(plate_counted)]
    progress(97, "원판 이동폭·템포·속도와 반복 구간을 계산하고 있습니다.")
    times = np.asarray([r['t'] for r in rows])
    heights = np.interp(times, signal['t'], signal['y'])*100 if len(signal['t']) else np.zeros(len(times))
    knots = sorted((r[k], float(np.interp(r[k], times, heights))) for r in reps for k in ('start','back'))
    baseline = np.interp(times, [x[0] for x in knots], [x[1] for x in knots]) if knots else np.full_like(heights, heights[0])
    depth = np.maximum(0, heights-baseline if exercise=='deadlift' else baseline-heights)
    vmax = max((r['velocity_m_s'] for r in reps if r['velocity_m_s'] is not None), default=0)
    for rep in reps:
        rep['knots'] = progress_knots(rep, times, depth)
        v = rep['velocity_m_s']
        rep['loss_pct'] = 100*(vmax-v)/vmax if v is not None and vmax>0 else None
        rep['power_w'] = opts['load_kg']*9.81*v if opts['load_kg'] and v is not None else None
    boxes = np.asarray([r['plate']['box'] if r.get('plate',{}).get('used') else [np.nan]*4 for r in rows])
    geo = plate_geometry(boxes, (result['width'],result['height']), opts['plate_mm'])
    observations = []
    for i, row in enumerate(rows):
        p = row.get('plate', {})
        used = p.get('used', False)
        observations.append(dict(time=float(times[i]), center=p.get('center') if used else None,
            box=p.get('box') if used else None, depth_cm=float(depth[i]) if used else None, source=p.get('src')))
    if execution:
        pose['plate_execution'] = execution
    pose['pose_repetitions'] = pose['repetitions']
    pose['pose_rep_count'] = pose['rep_count']
    pose['count_source'] = 'plate'
    pose['count_paths'] = paths
    joint_count = pose['rep_count']
    if joint_added:
        message = (f"원판이 보이지 않은 구간의 {len(joint_added)}회는 관절 움직임으로 셌어요. 기록에는 원판 {len(reps)}회와 "
                   f"관절 {len(joint_added)}회를 합친 {total}회를 사용했어요. 반복 구간을 재생해 확인해 주세요.")
    elif total != joint_count:
        message = (f"원판 기준 {total}회와 관절 기준 {joint_count}회가 달라요. 반복 구간을 재생해 확인해 주세요. "
                   "기록에는 원판 기준 횟수를 사용했어요.")
    else:
        message = None
    pose['count_review'] = dict(status='consistent' if total == joint_count else 'mismatch', plate_count=len(reps),
        joint_count=joint_count, joint_added=len(joint_added), difference=total-joint_count, message=message)
    normalized = []
    for r in reps:
        first, last = ('up','down') if exercise=='deadlift' else ('down','up')
        valid = [f['quality'] for f in pose['frames'] if r['start']<=f['time']<=r['back']]
        normalized.append(dict(index=r['n']-1,start=r['start'],end=r['back'],duration=r['back']-r['start'],source='plate',
            quality=sum(valid)/len(valid) if valid else 0, phases=[dict(name=first,start=r['start'],end=r['far_in']),
            dict(name='lockout' if exercise=='deadlift' else 'bottom',start=r['far_in'],end=r['far_out']),
            dict(name=last,start=r['far_out'],end=r['back'])],metrics=dict(plate_rom_cm=r['rom_cm'],down_seconds=r['down'],up_seconds=r['up'],pause_seconds=r['pause'])))
    normalized.extend(dict(r, source='joint') for r in joint_added)
    normalized.sort(key=lambda r: r['start'])
    for i, r in enumerate(normalized):
        r['index'] = i
    for frame in pose['frames']:
        frame['rep_count'] = sum(r['end']<=frame['time'] for r in normalized)
        frame['phase'] = 'ready'
        for rep in normalized:
            for phase in rep['phases']:
                if phase['start']<=frame['time']<=phase['end']:
                    frame['phase']=phase['name']
    notes = [s['text'] for group in result['sets'] for s in group['sentences'] if s['shown']]
    pose.update(schema_version=2, engine='plate+rtmpose', rules_version=RULES_VERSION,
        repetitions=normalized, rep_count=total, feedback=notes,
        plate=dict(version=1,model_sha256=digest,options=opts,width=result['width'],height=result['height'],
            tracking_ratio=result['plate_frames']/max(1,result['frames']),frames=observations,repetitions=reps,
            geometry=dict(angle_deg=geo['angle_deg'],angle_reliable=box_angle_reliable(boxes,(result['width'],result['height'])),distance_m=float(np.median(geo['distance_m']))),
            work_kj=opts['load_kg']*9.81*sum(r['rom_cm']/100 for r in reps)/1000 if opts['load_kg'] else None))
    progress(100, "원판·골격 분석 결과를 저장하고 있습니다.")
    return finite(pose)


FALLBACK_NOTES = {
    'no_plate': "원판을 찾지 못해 관절 움직임으로 횟수를 셌어요. 반복 구간을 재생해 확인해 주세요.",
    'no_reps': "원판은 보였지만 완료 반복을 찾지 못해 관절 움직임으로 횟수를 셌어요. 반복 구간을 재생해 확인해 주세요.",
    'person_selection': "선택한 운동자와 원판이 같은 대상인지 확인할 수 없어 선택한 사람의 관절로 횟수를 셌어요. 원판 비교는 한 사람과 한 바벨만 보이는 영상으로 이용해 주세요.",
    'low_plate_tracking': "원판을 놓친 구간이 많아 원판 횟수가 실제보다 적을 수 있어 관절 움직임으로 센 횟수를 기록했어요. 반복 구간을 재생해 확인해 주세요.",
}


def joint_fallback(path, exercise, opts, digest, tracking, progress, cancelled, target, reason=None,pose=None,association=None,
                   plate_count=None,execution=None,paths=None,reuse=None):
    """The joint (RTMPose) analysis as the result of a plate upload whose plate counting found nothing."""
    reason = reason or ('no_plate' if tracking < .05 else 'no_reps')
    if pose is None:
        progress(48, "원판 반복을 찾지 못해 관절 움직임으로 분석하고 있습니다.")
        pose = analyze_video(path, exercise, lambda p, s: progress(min(98, 50+.48*p), s), cancelled, target=target, **(reuse or {}))
    if execution:
        pose['plate_execution'] = execution
    if paths:
        pose['count_paths'] = paths
    if reason=='person_selection':
        from .plate_association import VERSION as association_version
        pose['plate_association']=association or dict(version=association_version,status='unverified',reason='no_linked_repetitions',repetitions=[],message=FALLBACK_NOTES[reason])
    pose.update(count_source='joint', feedback=[FALLBACK_NOTES[reason], *pose.get('feedback', [])],
                plate_fallback=dict(reason=reason, tracking_ratio=round(float(tracking), 4) if tracking is not None else None, options=opts, model_sha256=digest,
                                    **({'plate_count': int(plate_count)} if plate_count is not None else {})))
    progress(100, "관절 분석 결과를 저장하고 있습니다.")
    return finite(pose)
