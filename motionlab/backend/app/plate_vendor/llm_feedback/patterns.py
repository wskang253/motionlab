"""Descriptive patterns and review priorities, never clinical or causal judgments."""
from itertools import combinations
from .report import finite

GOALS = {'comparison': '기준 동작과 비교', 'consistency': '반복 일관성 확인', 'tempo': '템포 확인'}


def add_patterns(payload, bundle, target):
    reps = (bundle.get('user') or {}).get('reps') or []
    total = len(reps)
    findings = [f for f in payload['facts'] if f['id'] in payload['finding_ids']]
    patterns = []

    def add(fid, title, sentence, values, members, kind):
        f = {'id': fid, 'title': title, 'display_sentence': sentence, 'values': values,
             'members': members, 'kind': kind, 'allowed_explanation': sentence,
             'explanation_id': fid+'_observe', 'seek_s': None}
        patterns.append(f)
        return f

    for f in findings:
        ns = sorted(set(f['values']['reps']))
        # "후반에만" needs at least two marked repeats: one repeat is a single event, not a pattern in the set.
        late = total >= 4 and len(ns) >= 2 and all(n > total//2 for n in ns)
        scope = 'all' if len(ns) == total else 'late_only' if late else 'selected'
        sentence = f"{f['title']} 차이 카드는 완료 {total}회 중 {len(ns)}회({', '.join(map(str, ns))}회차)에 표시됐습니다."
        if late:
            sentence += ' 표시된 반복은 세트 후반에만 해당합니다.'
        add('coverage_'+f['id'], '차이가 표시된 반복', sentence,
            {'reps': ns, 'total_reps': total, 'scope': scope}, [f['id']], 'coverage')
    # Joint occurrence means shared repeat AND phase, not a cause-and-effect relation.
    for a, b in combinations(findings, 2):
        if a['values']['position'] != b['values']['position']:
            continue
        ns = sorted(set(a['values']['reps']) & set(b['values']['reps']))
        if not ns:
            continue
        members = [a['id'], b['id']]
        p = add('joint_'+a['id']+'_'+b['id'], '같은 구간의 복합 관찰',
            f"{', '.join(map(str, ns))}회차의 같은 구간에서 ‘{a['title']}’와 ‘{b['title']}’ 차이가 함께 표시됐습니다.",
            {'reps': ns, 'position': a['values']['position']}, members, 'joint')
        aim = target(ns[-1], a['values']['position'])
        payload['actions'].append({'id': 'review_'+p['id'], 'fact_id': p['id'],
            'text': f"{ns[-1]}회차의 같은 구간에서 두 차이를 함께 확인해 보세요.",
            'finding_no': a['finding_no'], 'target': aim,
            'targets': [dict(aim, label=f'{ns[-1]}회차 · 겹치는 구간')] if aim else []})
        if total >= 2:
            other_n = reps[0]['n'] if ns[-1] != reps[0]['n'] else reps[-1]['n']
            other = target(other_n, a['values']['position'])
            if other and other != aim:
                payload['actions'][-1]['text'] += f' 이어서 자신의 {other_n}회차 같은 구간과 비교해 보세요.'
                payload['actions'][-1]['targets'].append(dict(other, label=f'{other_n}회차 · 같은 구간'))
    # Endpoint comparison is not a monotonic trend or proof of fatigue.
    if total >= 2:
        first, last = reps[0], reps[-1]
        endpoint_ids = []
        for key, name, unit, digits in [('rom_cm', '원판 이동 범위', 'cm', 1), ('v', '상승 평균 속도', 'm/s', 2),
                                       ('down', '하강 시간', '초', 2), ('up', '상승 시간', '초', 2)]:
            a, b = first.get(key), last.get(key)
            if not finite(a) or not finite(b) or min(a, b) < 0:
                continue
            a, b = round(a, digits), round(b, digits)
            delta = round(b-a, digits)
            p = add('endpoints_'+key, '첫 반복과 마지막 반복',
                f"{name}: 첫 {first['n']}회차 {a:.{digits}f}{unit}, 마지막 {last['n']}회차 {b:.{digits}f}{unit}; 표시값 차이 {delta:+.{digits}f}{unit}입니다. 두 끝점의 비교이며 전체 세트의 추세 판정은 아닙니다.",
                {'first_rep': first['n'], 'last_rep': last['n'], 'first': a, 'last': b, 'delta': delta, 'metric': key}, [], 'endpoints')
            endpoint_ids.append(p['id'])
        if endpoint_ids:
            fid = next((i for i in endpoint_ids if i == ('endpoints_down' if payload['goal'] == 'tempo' else 'endpoints_rom_cm')), endpoint_ids[0])
            targets = [dict(t, label=label) for n, label in [(first['n'], '첫 반복'), (last['n'], '마지막 반복')]
                       if (t := target(n)) is not None]
            payload['actions'].append({'id': 'compare_endpoints', 'fact_id': fid,
                'text': '자신의 첫 반복과 마지막 반복을 번갈아 재생하며 이동 범위와 움직임의 템포를 비교해 보세요.',
                'finding_no': None, 'target': target(last['n']), 'targets': targets})
    payload['facts'].extend(patterns)
    facts = {f['id']: f for f in payload['facts']}
    for f in findings:
        f['related_ids'] = [p['id'] for p in patterns if f['id'] in p['members']]
    # Which comparison words each fact allows the model to restate (direction only, never numbers). The validator
    # rejects any direction word whose evidence does not carry it, so the model cannot invert or invent a direction.
    from .directions import fact_directions, PHRASES
    for f in payload['facts']:
        f['directions'] = sorted(fact_directions(f, facts))
        f['direction_words'] = [PHRASES[d] for d in f['directions']]
    # Explicit deterministic review order, not an exercise-quality/severity score.
    def priority(action):
        kind = facts[action['fact_id']].get('kind')
        goal = payload['goal']
        if goal in ('consistency', 'tempo') and kind == 'endpoints': return 0
        if kind == 'joint': return 1
        if action['fact_id'] in payload['finding_ids']:
            f = facts[action['fact_id']]
            if goal == 'tempo' and f['values'].get('metric') == 'tempo': return 0
            return 2
        if kind == 'endpoints': return 3
        return 4
    payload['actions'].sort(key=priority)
    payload['pattern_ids'] = [p['id'] for p in patterns]
    payload['priority_action_ids'] = [a['id'] for a in payload['actions'][:2]]
    payload['focus_id'] = payload['actions'][0]['fact_id'] if payload['actions'] else 'count'
    payload['comparison_context'] = '기준과의 차이는 표시된 관찰값입니다. 동일한 중량·촬영 조건·신체 조건에서 촬영했는지는 확인되지 않았습니다.' if payload['has_reference'] else '기준 영상 없이 자신의 반복을 비교합니다.'
    return payload
