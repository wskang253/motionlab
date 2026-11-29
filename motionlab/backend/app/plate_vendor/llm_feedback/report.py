"""Small reviewed observation library and navigation derived only from saved findings."""
import hashlib
import math
import re

LIBRARY_VERSION = 'observation-library-2'
EXPLANATIONS = {
    'knee': ('무릎 굽힘 비교', '무릎 각도는 해당 구간의 굽힘 정도를 나타내는 추정값입니다. 기준과의 차이만으로 동작의 적절성을 판단하지 않습니다.',
             '표시된 두 장면을 함께 재생하며 무릎 굽힘과 원판 위치를 확인해 보세요.'),
    'hip': ('고관절 굽힘 비교', '고관절 각도는 해당 구간에서 몸통과 허벅지가 이루는 관계를 나타내는 추정값입니다. 기준과의 차이는 관찰 정보입니다.',
            '표시된 두 장면에서 몸통과 허벅지가 이루는 모양을 함께 확인해 보세요.'),
    'trunk': ('몸통 기울기 비교', '몸통 기울기는 해당 구간에서 관찰한 상체 방향의 추정값입니다. 촬영 방향과 관절 추정 상태도 함께 살펴볼 필요가 있습니다.',
              '표시된 두 장면에서 몸통 방향과 촬영 방향을 함께 확인해 보세요.'),
    'tempo': ('구간 시간 비교', '구간 시간은 해당 움직임에 걸린 시간을 비교한 값입니다. 시간 차이만으로 동작의 적절성이나 원인을 판단하지 않습니다.',
              '해당 반복을 함께 재생하며 움직임과 멈춤 구간을 확인해 보세요.'),
}


def finite(v):
    return isinstance(v, (float, int)) and not isinstance(v, bool) and math.isfinite(v)


def enrich(payload, bundle):
    user = bundle.get('user') or {}
    reps = {r.get('n'): r for r in user.get('reps', [])}
    times = {r.get('n'): r for r in (bundle.get('findings') or {}).get('pos_times', {}).get('user', [])}
    duration = user.get('duration')

    def target(n, pos=None):
        r = reps.get(n)
        if r is None:
            return None
        t = times.get(n, {}).get(pos) if pos else r.get('start')
        if t is None:
            t = r.get({'FAR': 'far', 'MID_UP': 'mid_up', 'MID_DOWN': 'mid_down'}.get(pos, 'start'))
        if not finite(t) or t < 0 or (finite(duration) and t > duration):
            return None
        return {'rep': n, 'time_s': t}

    findings, actions = [], []
    omitted = 0
    if payload['has_reference']:
        for c in (bundle.get('findings') or {}).get('cards', []):
            if c.get('kind') != 'ref' or not isinstance(c.get('no'), int):
                continue
            # The tempo goal explains tempo cards only; posture cards stay on the progress bar and the card list.
            if payload['goal'] == 'tempo' and c.get('key') in ('knee', 'hip', 'trunk'):
                omitted += 1
                continue
            valid_reps = [n for n in c.get('reps', []) if n in reps]
            if not valid_reps:
                continue
            best = c.get('best') if c.get('best') in valid_reps else valid_reps[0]
            title, meaning, check = EXPLANATIONS.get(c.get('key'), EXPLANATIONS['tempo'])
            dead = payload['exercise'] == 'deadlift'
            phase = {'FAR': '정점' if dead else '바닥',
                     'MID_UP': '하강 중간' if dead else '상승 중간',
                     'MID_DOWN': '상승 중간' if dead else '하강 중간'}.get(c.get('pos'), '비교 구간')
            title = phase + ' · ' + title
            identity = f"{c.get('key')}:{c.get('pos')}:{c.get('text')}"
            fid = 'ref_' + hashlib.sha256(identity.encode()).hexdigest()[:12]
            observation = str(c.get('text', ''))[:500]
            shown = str(c.get('val') or '')[:200]
            # Use the same rounded operands for both the displayed values and difference.
            angular = re.fullmatch(r'내 세트 (-?\d+)°, 기준 (-?\d+)°', shown)
            numeric = {}
            if angular and c.get('key') in ('knee', 'hip', 'trunk'):
                a, b = map(int, angular.groups())
                observation = re.sub(r'\d+°', f'{abs(a-b)}°', observation, count=1)
                numeric = {'display_user': a, 'display_reference': b, 'display_delta': a-b}
            if shown:
                observation += ' (' + shown + ')'
            fact = {'id': fid, 'title': title, 'display_sentence': observation,
                    'values': {'reps': valid_reps, 'position': c.get('pos'), 'metric': c.get('key') or 'tempo', **numeric},
                    'allowed_explanation': meaning, 'explanation_id': fid+'_observe',
                    'seek_s': None, 'finding_no': c['no'], 'target': target(best, c.get('pos')),
                    'check': check}
            findings.append(fact)
            actions.append({'id': 'review_'+fid, 'fact_id': fid, 'text': phase + ' 장면: ' + check,
                            'finding_no': c['no'], 'target': fact['target']})
            if len(findings) == 3:
                break
    payload['facts'].extend(findings)
    if not actions and reps:
        facts = {f['id']: f for f in payload['facts']}
        if 'speed_change' in facts:
            n = facts['speed_change']['values']['last_rep']
            actions.append({'id': 'review_speed', 'fact_id': 'speed_change',
                'text': '가장 빠른 반복과 마지막 반복의 상승 구간을 번갈아 확인해 보세요.',
                'finding_no': None, 'target': target(n)})
        fid = 'down' if 'down' in facts else 'count'
        actions.append({'id': 'review_set', 'fact_id': fid,
            'text': '세트를 다시 재생하며 각 반복의 시작과 끝, 움직임의 템포를 확인해 보세요.',
            'finding_no': None, 'target': target(next(iter(reps)))})
    payload.update(library_version=LIBRARY_VERSION, finding_ids=[f['id'] for f in findings], actions=actions,
                   omitted_findings=omitted)
    from .patterns import add_patterns
    return add_patterns(payload, bundle, target)


def compose(payload, summary_ids, summary_text, explanations, action_ids, evidence=None, reasons=None):
    facts = {f['id']: f for f in payload['facts']}
    return {'goal': payload['goal'], 'goal_label': payload['goal_label'], 'comparison_context': payload['comparison_context'],
            'omitted_findings': payload.get('omitted_findings', 0),
            'summary': {'observations': [facts[i]['display_sentence'] for i in summary_ids],
                        'text': summary_text, 'evidence_ids': summary_ids},
            'findings': [{'fact_id': i, 'no': facts[i]['finding_no'], 'title': facts[i]['title'],
                          'observation': facts[i]['display_sentence'], 'text': explanations[i],
                          'check': facts[i]['check'], 'target': facts[i]['target'],
                          'evidence': [{'id': e, 'text': facts[e]['display_sentence']} for e in (evidence or {}).get(i, facts[i].get('related_ids', [])) if e != i],
                          'definition': facts[i]['allowed_explanation'],
                          'reps': facts[i]['values']['reps']} for i in payload['finding_ids']],
            'next_checks': [{**a, 'reason': (reasons or {}).get(aid, ''), 'evidence': facts[a['fact_id']]['display_sentence']} for aid in action_ids for a in payload['actions'] if a['id'] == aid]}


def template_report(payload):
    facts = {f['id']: f for f in payload['facts']}
    ids = ['count']
    for key in (payload['focus_id'], 'speed_change', 'rom_cm'):
        if key in facts and key != 'count':
            ids.append(key)
            break
    if payload['finding_ids']:
        text = '기준 영상과 차이가 표시된 장면을 아래 설명과 함께 살펴볼 수 있습니다.'
    elif payload.get('omitted_findings'):
        text = '템포 목적이라 자세 차이 카드는 이 설명에서 뺐습니다. 진행 바의 번호 카드에서 볼 수 있으며, 아래에서 반복의 템포를 살펴볼 수 있습니다.'
    elif payload['has_reference']:
        text = '표시할 기준 차이 카드가 없습니다. 세트의 이동과 템포를 살펴볼 수 있으며, 차이 카드가 없다는 사실은 자세 판정이 아닙니다.'
    else:
        text = '기준 영상 없이 세트의 이동과 템포를 살펴볼 수 있습니다.'
    return compose(payload, ids, text, {i: facts['coverage_'+i]['display_sentence'] for i in payload['finding_ids']},
                   [a['id'] for a in payload['actions'][:2]])
