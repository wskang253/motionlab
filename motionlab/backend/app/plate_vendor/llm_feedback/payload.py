"""Whitelist derived facts; never pass video, paths or raw keypoints to a provider."""
import math
from statistics import median

VERSION = 'plate-feedback-facts-3'
EXERCISES = {'squat': '스쿼트', 'benchpress': '벤치프레스', 'deadlift': '데드리프트'}
SEGMENTS = {'thigh_cm': '허벅지', 'shin_cm': '종아리', 'torso_cm': '몸통',
            'upper_cm': '상완', 'fore_cm': '전완'}


def number(value, positive=False):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value) or (positive and value <= 0):
        return None
    return round(float(value), 4)


def midpoint(reps, key):
    values = [v for r in reps if (v := number(r.get(key))) is not None and v >= 0]
    return (round(median(values), 4) if values else None), len(values)


def build_payload(bundle, goal='comparison'):
    from .patterns import GOALS
    if goal not in GOALS:
        raise ValueError('unsupported_feedback_goal')
    exercise = bundle.get('exercise')
    if exercise not in EXERCISES:
        raise ValueError('unsupported_exercise')
    user = bundle.get('user') or {}
    reps = user.get('reps') or []
    ref = bundle.get('ref')
    ref_reps = (ref or {}).get('reps') or []
    inputs = bundle.get('inputs') or {}
    height = number(inputs.get('height_cm'), True)
    geo = user.get('geo') or {}
    warnings = user.get('pose3d_warnings') or []
    # Unknown warnings also prevent anatomical interpretation. Do not send raw warning strings.
    body_ok = bool(height and bundle.get('pose3d_scale') == 'input_height' and not warnings
                   and number(user.get('pose3d_height_cm'), True)
                   and not (user.get('geo_check') or {}).get('warn'))
    segments = {k: number(geo.get(k), True) for k in SEGMENTS}
    if not body_ok:
        segments = {k: None for k in SEGMENTS}
    usable = {k: v for k, v in segments.items() if v is not None}
    ratios = {}
    for name, denominator in [('thigh_shin', 'shin_cm'), ('thigh_torso', 'torso_cm')]:
        if segments['thigh_cm'] and segments[denominator]:
            ratios[name] = round(segments['thigh_cm'] / segments[denominator], 3)
    body = {'height_cm': height, 'height_source': 'user_input' if height else 'missing',
            'usable': bool(usable), 'source': 'height_scaled_pose_estimate' if usable else 'unavailable',
            'segments_cm': usable, 'ratios': ratios}
    limits = ['원판·관절 추정값이며 자세 점수나 진단이 아닙니다.',
              '원판 지름 입력과 촬영 조건에 따라 거리·속도 추정이 달라질 수 있습니다.']
    if bundle.get('pose3d_scale') != 'input_height':
        # MotionLab: the 3D skeleton is not scaled by the entered height, so body lengths are never used — say so even
        # when a height was entered (previously this read as if the height were missing).
        limits.append('입력한 키로 추정한 다리·몸통 길이는 결과의 "원판으로 알아낸 값"에만 참고로 표시하며, AI 설명에는 사용하지 않습니다.')
    elif not body['usable']:
        limits.append('키 또는 유효한 신체 길이 추정이 없어 체형 설명을 생략했습니다.')
    else:
        limits.append('신체 길이는 입력 키로 보정한 관절 간 거리 추정이며 줄자로 잰 실측값이 아닙니다.')
    if ref:
        limits.append('기준 인물의 실제 신체 길이는 확인되지 않았습니다. 기준과의 차이가 잘못된 자세를 뜻하지는 않습니다.')
    tracked = number(user.get('plate_used'))
    if tracked is not None and tracked < 100:
        limits.append('일부 프레임에 원판 추적 결측이 있습니다. 추적 사용 비율은 정확도가 아닙니다.')
    if any(number(r.get('v')) is None for r in reps):
        limits.append('속도 결측 반복은 속도 집계에서 제외했습니다.')
    facts = []

    def add(id, title, text, values, explanation, seek=None):
        facts.append({'id': id, 'title': title, 'display_sentence': text, 'values': values,
                      'explanation_id': id + '_observe', 'allowed_explanation': explanation,
                      'seek_s': number(seek)})

    add('count', '완료 반복', f'{EXERCISES[exercise]}에서 완료 반복 {len(reps)}회를 찾았습니다.',
        {'count': len(reps)}, '완료 반복을 기준으로 세트의 이동과 템포를 살펴볼 수 있습니다.')
    for key, label, unit, digits, explain in [
        ('rom_cm', '원판 수직 이동 범위', 'cm', 1, '반복별 원판 이동 범위를 영상과 함께 확인할 수 있습니다. 원판 이동 범위는 관절 가동범위와 다릅니다.'),
        ('v', '상승 평균 속도', 'm/s', 2, '각 반복에서 측정한 상승 평균 속도를 비교할 수 있습니다. 속도 차이만으로 피로나 근력의 원인을 판단하지 않습니다.'),
        ('down', '하강 시간', '초', 2, '하강 구간을 함께 재생하면 템포를 비교할 수 있습니다.'),
        ('up', '상승 시간', '초', 2, '상승 구간을 함께 재생하면 템포를 비교할 수 있습니다.'),
    ]:
        value, count = midpoint(reps, key)
        if value is None:
            continue
        rv, rc = midpoint(ref_reps, key)
        text = f'{label} 중앙값은 {value:.{digits}f}{unit}입니다. (유효 {count}회)'
        values = {'user_median': value, 'unit': unit, 'valid_reps': count}
        if rv is not None:
            # Round operands before calculating the displayed delta, avoiding inconsistent arithmetic.
            a, b = round(value, digits), round(rv, digits)
            delta = round(a - b, digits)
            relation = '두 값이 같습니다' if delta == 0 else f'내 세트가 {abs(delta):.{digits}f}{unit} ' + ('큽니다' if delta > 0 else '작습니다')
            text = f'{label} 중앙값은 내 세트 {a:.{digits}f}{unit}, 기준 {b:.{digits}f}{unit}로, {relation}. (내 세트 {count}회·기준 {rc}회)'
            values.update(reference_median=rv, reference_valid_reps=rc, display_delta=delta)
        add(key, label, text, values, explain)
    speeds = [(i, number(r.get('v'))) for i, r in enumerate(reps)]
    valid = [(i, v) for i, v in speeds if v is not None and v > 0]
    if len(valid) >= 2 and speeds[-1][1] is not None and speeds[-1][1] >= 0:
        fastest, maximum = max(valid, key=lambda item: item[1])
        loss = round(100 * (maximum - speeds[-1][1]) / maximum, 1)
        if loss >= 10:
            add('speed_change', '세트 안의 속도 변화',
                # Same wording and rounding as the numbered card (findings.py) so the screen never shows 14% and 14.0%.
                f'마지막 {len(reps)}회차의 올리는 속도가 가장 빠른 {fastest + 1}회차보다 {math.floor(loss + .5)}% 느렸습니다 '
                f'({fastest + 1}회차 {maximum:.2f} → {len(reps)}회차 {speeds[-1][1]:.2f} m/s).',
                {'last_rep': len(reps), 'fastest_rep': fastest + 1, 'loss_percent': loss},
                '가장 빠른 반복과 마지막 반복을 함께 확인할 수 있습니다. 이 차이만으로 원인을 단정하지 않습니다.', reps[-1].get('start'))
    if usable:
        text = '영상 기반 신체 길이 추정: ' + ', '.join(f'{SEGMENTS[k]} {v:.1f}cm' for k, v in usable.items()) + '.'
        add('body', '신체 길이 추정', text, {'segments_cm': usable, 'ratios': ratios},
            '신체 길이는 입력 키와 관절 추정에 기반한 참고 정보입니다. 이 값만으로 적절한 자세나 각도를 정할 수 없습니다.')
    from .report import enrich
    payload = enrich({'schema_version': VERSION, 'goal': goal, 'goal_label': GOALS[goal], 'exercise': exercise, 'exercise_label': EXERCISES[exercise],
            'has_reference': bool(ref), 'inputs': {'plate_mm': number(inputs.get('plate_mm'), True),
            'reference_plate_mm': number(inputs.get('plate_mm_ref', inputs.get('plate_mm')), True) if ref else None,
            'load_kg': number(inputs.get('load_kg'), True)}, 'body': body,
            'facts': facts, 'limitations': limits, 'eligible': bool(reps)}, bundle)
    # A single repeat without reference findings leaves nothing to connect: the template already says everything.
    payload['eligible'] = bool(reps) and (bool(payload['finding_ids']) or len(reps) >= 2)
    payload['ineligible_code'] = None if payload['eligible'] else 'no_reps' if not reps else 'too_little'
    return payload


def provider_payload(payload):
    """Navigation times and local metadata are not required for language generation."""
    private = ('seek_s', 'target', 'targets', 'finding_no')
    # MotionLab: body (height + segment lengths) is sent only when usable (height-scaled 3D estimate); otherwise not at all.
    public = {k: v for k, v in payload.items() if k != 'body' or v.get('usable')}
    return {**public, 'facts': [{k: v for k, v in f.items() if k not in private} for f in payload['facts']],
            'actions': [{k: v for k, v in a.items() if k not in private} for a in payload['actions']]}
