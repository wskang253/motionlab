"""EV-6: 3D bone stability (not accuracy) and a blind 30-frame 2D annotation worksheet.

worksheet --sources sources.json --out worksheet.json: no predicted angles in worksheet.
score --worksheet worksheet.json --out score.json: compares manual inner angles only
against the specified raw 2D observation, with pixel aspect correction. Never scores 3D
against a 2D manual label. Human labels start null; missing/low-confidence observations
are reported, not replaced by 0. summarize reads only saved results, no inference.
"""
from __future__ import annotations
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.counter import SIDES, joint_angle  # noqa: E402
from app.pose3d import H36M_CONNECTIONS  # noqa: E402


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def observation(analysis, index, side, metric):
    """Raw COCO17 inner angle; separate from temporally smoothed display/report means."""
    plate = analysis.get('plate') or {}
    width, height = plate.get('width'), plate.get('height')
    if not width or not height or not all(math.isfinite(x) and x > 0 for x in (width, height)):
        return None, 'missing_dimensions'
    kp = np.asarray(analysis['frames'][index].get('keypoints') or [], dtype=float)
    if kp.shape != (17, 3):
        return None, 'missing_pose'
    points = kp[list(SIDES[side][metric])]
    if not np.isfinite(points).all() or np.min(points[:, 2]) < .35:
        return None, 'low_confidence'
    angle = joint_angle(*(points[:, :2] * [width, height]))
    return (angle, None) if angle is not None else (None, 'degenerate')


def bone_stability(analysis):
    points = []
    for frame in analysis.get('frames', []):
        q = np.asarray(frame.get('keypoints3d') or [], dtype=float)
        if q.shape == (17, 3) and np.isfinite(q).all():
            points.append(q)
    bones = []
    if points:
        q = np.asarray(points)
        for a, b in H36M_CONNECTIONS:
            lengths = np.linalg.norm(q[:, a] - q[:, b], axis=1)
            valid = lengths[lengths > 1e-8]
            med = float(np.median(valid)) if len(valid) else 0
            bones.append(dict(joints=[a, b], frames=len(valid),
                              p90_relative_deviation=float(np.percentile(abs(valid - med) / med, 90)) if len(valid) >= 5 else None))
    return dict(total_frames=len(analysis.get('frames', [])), valid_3d_frames=len(points), bones=bones)


def summarize(sources):
    rows = []
    for case in read(sources):
        path = sources.parent / case['analysis']
        analysis = read(path)
        rows.append(dict(id=case['id'], exercise=analysis['exercise'], analysis_sha256=sha(path), **bone_stability(analysis)))
    groups = {}
    for ex in ('all', 'squat', 'bench_press', 'deadlift'):
        chosen = [r for r in rows if ex == 'all' or r['exercise'] == ex]
        per_video = [float(np.median(v)) for r in chosen if (v := [b['p90_relative_deviation'] for b in r['bones'] if b['p90_relative_deviation'] is not None])]
        groups[ex] = dict(videos=len(chosen), videos_with_metric=len(per_video),
                          valid_3d_frames=sum(r['valid_3d_frames'] for r in chosen),
                          total_frames=sum(r['total_frames'] for r in chosen),
                          median_video_bone_p90_relative_deviation=float(np.median(per_video)) if per_video else None)
    return dict(kind='indirect_stability_not_accuracy', groups=groups, videos=rows)


def worksheet(sources):
    groups = {ex: [] for ex in ('squat', 'bench_press', 'deadlift')}
    for case in read(sources):
        path = (sources.parent / case['analysis']).resolve()
        a = read(path)
        analysis_hash = sha(path)
        candidates = []
        for i, f in enumerate(a['frames']):
            metrics = ('knee', 'hip', 'elbow')
            for metric in metrics[i % 3:] + metrics[:i % 3]:
                # Side must be fixed in the label, not selected after seeing manual truth.
                sides = [(side, observation(a, i, side, metric)[0]) for side in SIDES]
                valid = [(side, angle) for side, angle in sides if angle is not None]
                if valid:
                    kp = np.asarray(f['keypoints'])
                    side, _ = max(valid, key=lambda pair: np.min(kp[list(SIDES[pair[0]][metric]), 2]))
                    candidates.append(dict(case=case['id'], analysis=str(path), analysis_sha256=analysis_hash,
                                           video_key=case.get('video_key'), frame_index=i, time=f['time'],
                                           side=side, metric=metric, coordinate_space='raw_2d_pixels',
                                           width=a['plate']['width'], height=a['plate']['height'],
                                           manual_angle_deg=None, annotator=None, note=None))
                    break  # one annotation per frame; avoid multiple joints inflating frame count
        # At most 3 spaced frames per video; no use of angle predictions to choose easy agreement.
        if candidates:
            groups[a['exercise']].extend(candidates[j] for j in sorted(set(np.linspace(0, len(candidates)-1, min(3, len(candidates)), dtype=int))))
    rows = []
    for ex, candidates in groups.items():
        indices = sorted(set(np.linspace(0, len(candidates)-1, min(10, len(candidates)), dtype=int))) if candidates else []
        rows.extend(dict(exercise=ex, **candidates[i]) for i in indices)
    return dict(version=1, kind='manual_2d_inner_angle_only', planned_frames=30, rows=rows)


def score(sheet):
    if sheet.get('kind') != 'manual_2d_inner_angle_only':
        raise ValueError('worksheet must contain 2D inner-angle labels')
    cache, results, seen = {}, [], set()
    for row in sheet['rows']:
        identity = (row['analysis_sha256'], row['frame_index'], row['side'], row['metric'])
        if identity in seen:
            raise ValueError('duplicate annotated observation')
        seen.add(identity)
        if row.get('coordinate_space') != 'raw_2d_pixels':
            raise ValueError('2D labels cannot score 3D or display-smoothed observations')
        label = row.get('manual_angle_deg')
        result = dict(case=row['case'], exercise=row['exercise'], metric=row['metric'], side=row['side'], frame_index=row['frame_index'])
        if label is None:
            result['skip'] = 'unlabelled'
        else:
            if isinstance(label, bool) or not isinstance(label, (int, float)) or not math.isfinite(label) or not 0 <= label <= 180:
                raise ValueError('manual angle must be finite within 0..180 degrees')
            if not str(row.get('annotator') or '').strip():
                raise ValueError('manual label needs an annotator identifier')
            path = Path(row['analysis'])
            if path not in cache:
                if sha(path) != row['analysis_sha256']:
                    raise ValueError('analysis changed after frame selection')
                cache[path] = read(path)
            analysis = cache[path]
            f = analysis['frames'][row['frame_index']]
            if abs(f['time'] - row['time']) > 1e-6 or any(analysis['plate'][k] != row[k] for k in ('width','height')):
                raise ValueError('annotation frame/time/dimensions mismatch')
            predicted, reason = observation(analysis, row['frame_index'], row['side'], row['metric'])
            if reason:
                result['skip'] = reason
            else:
                result.update(manual_deg=label, predicted_deg=predicted, error_deg=predicted-label)
        results.append(result)
    groups = {}
    for ex in ('all', 'squat', 'bench_press', 'deadlift'):
        subset = [r for r in results if ex == 'all' or r['exercise'] == ex]
        errors = np.asarray([r['error_deg'] for r in subset if 'error_deg' in r])
        groups[ex] = dict(planned=len(subset), scored=len(errors), skipped=dict(Counter(r['skip'] for r in subset if r.get('skip'))),
                          mae_deg=float(np.mean(abs(errors))) if len(errors) else None,
                          bias_deg=float(np.mean(errors)) if len(errors) else None,
                          p90_abs_error_deg=float(np.percentile(abs(errors),90)) if len(errors) else None)
    return dict(kind='manual_2d_inner_angle_only', groups=groups, rows=results)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('command', choices=('summarize','worksheet','score'))
    p.add_argument('--sources', type=Path)
    p.add_argument('--worksheet', type=Path)
    p.add_argument('--out', type=Path, required=True)
    args = p.parse_args()
    if args.command == 'score':
        if not args.worksheet: p.error('score needs --worksheet')
        result = score(read(args.worksheet))
    else:
        if not args.sources: p.error('command needs --sources')
        result = worksheet(args.sources) if args.command == 'worksheet' else summarize(args.sources)
    with args.out.open('x',encoding='utf-8') as handle:
        json.dump(result,handle,ensure_ascii=False,allow_nan=False,indent=2)
    print(json.dumps(result.get('groups',dict(frames=len(result.get('rows',[])))),ensure_ascii=False))


if __name__ == '__main__':
    main()
