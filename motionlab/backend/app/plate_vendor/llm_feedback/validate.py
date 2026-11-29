"""Deterministic bounds and evidence checks, not a guarantee of semantic correctness."""
import re
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .directions import directions


class Explanation(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    fact_id: str
    evidence_ids: list[str] = Field(min_length=2, max_length=4)
    text: str = Field(min_length=5, max_length=500)


class Summary(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    fact_ids: list[str] = Field(min_length=1, max_length=4)
    text: str = Field(min_length=5, max_length=500)


class Check(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    action_id: str
    evidence_ids: list[str] = Field(min_length=1, max_length=4)
    reason: str = Field(min_length=5, max_length=500)


class Reply(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    summary: Summary
    finding_explanations: list[Explanation] = Field(max_length=3)
    next_checks: list[Check] = Field(min_length=1, max_length=2)


FORBIDDEN = re.compile(r'\d|[<>%°]|https?://|(?:cm|mm|kg|rep|m/s)|'
    r'부상|질병|진단|디스크|관절염|근육\s*활성|통증|회내|회외|척추|'
    r'반드시|해야\s*합|해야\s*됩|권장\s*중량|최적|교정|안전한|위험|'
    r'좋은\s*자세|나쁜\s*자세|잘못된\s*자세|평균보다|체형이|'
    # causes the data cannot show (2026-11-08: "근력이 약해" and "무리가 갈 수" used to pass)
    r'근력|근육|유연성|피로|지쳐|지친|체력|힘이\s*(?:부족|약|빠)|약해서|약한|무리|주의하|조심|습관|보상\s*작용|'
    # numbers written as words ("네 번째")
    r'(?:둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열)째|(?:두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)\s*(?:번째|번|회차|회|개|도|초|배)(?![가-힣])|'
    r'(?:한|하나)\s*(?:번째|회차)|절반|퍼센트|'
    r'(?:sk-)[A-Za-z0-9_-]+', re.I)
# Observations the server never makes (knee travel, left/right) and body parts no fact mentions.
NEW_OBSERVATION = re.compile(r'안쪽|바깥쪽|안으로|밖으로|좌우|비대칭|한쪽으로|흔들')
BODY_PARTS = ('발목', '뒤꿈치', '발끝', '발가락', '발바닥', '어깨', '팔꿈치', '손목', '허리', '골반', '정강이', '견갑',
              '날개뼈', '머리', '시선', '가슴', '복부', '코어', '둔근', '햄스트링', '대퇴')
# Imperatives may only ask to look: watch, replay, compare, check (plus prohibitions "~지 마세요").
LOOK = ('확인', '재생', '비교', '살펴', '살피', '참고', '이동', '눌러', '누르', '번갈아', '함께', '먼저', '다시', '나란히',
        '차례로', '이어', '이어서', '돌려', '찾아', '보세요', '봐', '구분해', '구분하', '대조', '보면서', '지켜',
        '시작', '염두')  # "~부터 시작하세요" orders the viewing, it does not change the movement
ADVICE = re.compile(r'([가-힣]+)\s*(?:것이|게)\s*좋(?:습니다|겠습니다)')


def _verb_ok(verb):
    return verb.endswith('마세요') or any(verb.startswith(stem) for stem in LOOK)


def prescribes(text):
    """True when a sentence tells the user to change the movement instead of looking at it."""
    words = re.findall(r'[가-힣]+', text)
    for i, w in enumerate(words):
        if w.endswith('세요'):
            verb = words[i-1] + w if w in ('보세요', '주세요', '하세요', '마세요') and i else w
            if not _verb_ok(verb):
                return True
    return any(not _verb_ok(m.group(1)) for m in ADVICE.finditer(text))


def validate_reply(reply, payload):
    try:
        parsed = Reply.model_validate(reply)
    except ValidationError:
        return None, 'schema'
    from .report import compose
    facts = {f['id']: f for f in payload['facts']}
    allowed = set(facts)  # the 'body' fact exists only when the height-scaled lengths are usable
    ids = parsed.summary.fact_ids
    if not {'count', payload['focus_id']} <= set(ids) or len(set(ids)) != len(ids) or not set(ids) <= allowed:
        return None, 'summary_evidence'
    explanations = {e.fact_id: e.text for e in parsed.finding_explanations}
    if len(explanations) != len(parsed.finding_explanations) or set(explanations) != set(payload['finding_ids']):
        return None, 'finding_evidence'
    evidence = {}
    for e in parsed.finding_explanations:
        allowed_here = {e.fact_id, *facts[e.fact_id]['related_ids']}
        if not {e.fact_id, 'coverage_'+e.fact_id} <= set(e.evidence_ids) or not set(e.evidence_ids) <= allowed_here or len(set(e.evidence_ids)) != len(e.evidence_ids):
            return None, 'finding_context'
        evidence[e.fact_id] = e.evidence_ids
    actions = [a.action_id for a in parsed.next_checks]
    if len(set(actions)) != len(actions) or not set(actions) <= {a['id'] for a in payload['actions']}:
        return None, 'action_evidence'
    if actions[0] != payload['priority_action_ids'][0]:
        return None, 'priority'
    action_map = {a['id']: a for a in payload['actions']}
    for a in parsed.next_checks:
        if action_map[a.action_id]['fact_id'] not in a.evidence_ids or not set(a.evidence_ids) <= allowed or len(set(a.evidence_ids)) != len(a.evidence_ids):
            return None, 'action_context'
    texts = [(parsed.summary.text, ids)] + [(e.text, e.evidence_ids) for e in parsed.finding_explanations] + [(a.reason, a.evidence_ids) for a in parsed.next_checks]
    seen = ' '.join(f.get('display_sentence', '') + ' ' + f.get('title', '') for f in payload['facts'])
    for text, refs in texts:
        if FORBIDDEN.search(text) or not re.search(r'[가-힣]', text) or not text.rstrip().endswith(('니다.', '세요.')):
            return None, 'text'
        # A direction word must be carried by one of this sentence's own evidence facts (never inverted or invented).
        if directions(text) - set().union(*(set(facts[i].get('directions', ())) for i in refs)):
            return None, 'direction'
        if NEW_OBSERVATION.search(text) or any(part in text and part not in seen for part in BODY_PARTS):
            return None, 'new_observation'
        if prescribes(text):
            return None, 'prescription'
        if re.search(r'체형|때문|부족해서', text) or (
                re.search(r'종아리|상완|전완|신체\s*(?:길이|비율)', text) and 'body' not in refs):
            return None, 'body_context'
        kinds = {facts[i].get('kind') for i in refs}
        if re.search(r'함께 (?:나타|표시)|동시에 (?:나타|표시)|차이가 겹', text) and 'joint' not in kinds:
            return None, 'joint_evidence'
        if re.search(r'후반에만|후반에 집중', text) and not any(facts[i].get('values', {}).get('scope') == 'late_only' for i in refs):
            return None, 'late_evidence'
        if re.search(r'모든 반복에서|매 반복에서', text) and not any(facts[i].get('values', {}).get('scope') == 'all' for i in refs):
            return None, 'all_evidence'
    return compose(payload, ids, parsed.summary.text, explanations, actions, evidence,
                   {a.action_id: a.reason for a in parsed.next_checks}), None


def template_cards(payload):
    facts = payload['facts']
    chosen = [f for f in facts if f['id'] in ('rom_cm', 'v', 'body')]
    if not chosen:
        chosen = facts[:3]
    return [{'fact_id': f['id'], 'title': f['title'], 'observation': f['display_sentence'],
             'text': f['allowed_explanation'], 'seek_s': f['seek_s']} for f in chosen]
