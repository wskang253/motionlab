"""Team GPT feedback (llm_feedback, Codex report-3) inside MotionLab, with a fake provider (no network)."""
import json
import time

import pytest
from fastapi.testclient import TestClient

from app.plate_report import feedback_bundle
from app.plate_vendor.llm_feedback import service as service_module
from app.plate_vendor.llm_feedback.payload import build_payload, provider_payload
from app.plate_vendor.llm_feedback.validate import validate_reply
from test_plate_report import synthetic, api, _complete  # noqa: F401  (fixture reuse)


def valid_reply(payload):
    facts = {f['id']: f for f in payload['facts']}
    return {'summary': {'fact_ids': list(dict.fromkeys(['count', payload['focus_id']])), 'text': '완료 반복의 원판 이동과 템포를 함께 확인할 수 있습니다.'},
            'finding_explanations': [{'fact_id': i, 'evidence_ids': [i, 'coverage_' + i], 'text': facts[i]['allowed_explanation']} for i in payload['finding_ids']],
            'next_checks': [{'action_id': a['id'], 'evidence_ids': [a['fact_id']], 'reason': '선택한 목적에 맞는 관찰 구간부터 비교해 보세요.'} for a in payload['actions'][:2]]}


class FakeProvider:
    def __init__(self):
        self.calls, self.inputs = 0, []

    def configured(self):
        return True

    def generate(self, payload):
        self.calls += 1
        self.inputs.append(payload)
        return valid_reply(payload), {'input_tokens': 1500, 'output_tokens': 300}, None


@pytest.fixture(autouse=True)
def no_key(monkeypatch):
    for name in ('OPENAI_API_KEY', 'PLATE_OPENAI_KEY_FILE'):
        monkeypatch.delenv(name, raising=False)


def finished(client, sid, goal='comparison'):
    for _ in range(300):
        r = client.get(f'/api/sessions/{sid}/plate-feedback?goal={goal}').json()
        if r['status'] != 'running':
            return r
        time.sleep(.01)
    raise AssertionError('feedback worker did not finish')


def test_reference_cards_become_findings_and_a_valid_reply_passes_team_checks():
    bundle = feedback_bundle('squat', synthetic(down=1.6, knee_bottom=70.), synthetic(down=1.0, knee_bottom=95.))
    payload = build_payload(bundle, 'comparison')
    assert payload['finding_ids'] and payload['has_reference']
    assert all(f['target'] for f in payload['facts'] if f['id'] in payload['finding_ids'])
    report, reason = validate_reply(valid_reply(payload), payload)
    assert reason is None and len(report['findings']) == len(payload['finding_ids'])


def test_height_and_body_never_reach_the_provider_for_results_saved_before_1_5_0():
    payload = build_payload(feedback_bundle('squat', synthetic(height_cm=181.), None))
    sent = json.dumps(provider_payload(payload), ensure_ascii=False)
    assert 'body' not in provider_payload(payload) and '181' not in sent
    assert payload['body']['usable'] is False  # MotionLab 3D is not stature-calibrated


def test_without_key_shows_template_and_does_not_call(api):
    app, client, video = api
    sid = _complete(app, client, video, synthetic())
    view = client.get(f'/api/sessions/{sid}/plate-feedback').json()
    assert view['status'] == 'ready' and view['code'] == 'key_missing' and not view['can_generate']
    assert view['report']['summary']['text'] and view['report']['next_checks']
    assert client.post(f'/api/sessions/{sid}/plate-feedback', json={'goal': 'comparison'}).json()['code'] == 'key_missing'
    assert client.get(f'/api/sessions/{sid}/plate-feedback?goal=bad').status_code == 422
    assert client.post(f'/api/sessions/{sid}/plate-feedback', json={'goal': 'x'}).status_code == 422


def test_generate_once_cache_per_goal_owner_scope_and_forget(api):
    app, client, video = api
    fake = FakeProvider()
    app.state.feedback.provider = fake
    mine = _complete(app, client, video, synthetic(down=1.6, knee_bottom=70.))
    ref = _complete(app, client, video, synthetic(down=1.0, knee_bottom=95.), kind='reference')
    client.post(f'/api/sessions/{mine}/reference', json={'reference_id': ref})
    first = client.post(f'/api/sessions/{mine}/plate-feedback', json={'goal': 'comparison'}).json()
    assert first['status'] in ('running', 'completed')
    done = finished(client, mine)
    assert done['status'] == 'completed' and done['cached'] and done['report']['findings']
    again = client.post(f'/api/sessions/{mine}/plate-feedback', json={'goal': 'comparison'}).json()
    assert again['status'] == 'completed' and fake.calls == 1
    assert 'body' not in fake.inputs[0]
    with TestClient(app) as other:
        assert other.get(f'/api/sessions/{mine}/plate-feedback').status_code == 404
        assert other.post(f'/api/sessions/{mine}/plate-feedback', json={}).status_code == 404
    assert client.delete(f'/api/sessions/{mine}').status_code == 200
    with app.state.feedback.connect() as db:
        assert db.execute('SELECT COUNT(*) FROM feedback WHERE session=?', (mine,)).fetchone()[0] == 0
        assert db.execute('SELECT COUNT(*) FROM feedback_spend').fetchone()[0] == 1  # spend kept for the budget


def test_owner_daily_cap_protects_the_shared_budget(api, monkeypatch):
    app, client, video = api
    monkeypatch.setattr(service_module, 'OWNER_DAILY_LIMIT', 1)
    fake = FakeProvider()
    app.state.feedback.provider = fake
    sid = _complete(app, client, video, synthetic())
    client.post(f'/api/sessions/{sid}/plate-feedback', json={'goal': 'comparison'})
    finished(client, sid)
    blocked = client.post(f'/api/sessions/{sid}/plate-feedback', json={'goal': 'tempo'}).json()
    assert blocked['code'] == 'owner_limit' and fake.calls == 1


class BlockingProvider(FakeProvider):
    """Holds every generation until released, to observe the worker pool."""
    def __init__(self):
        super().__init__()
        import threading
        self.release = threading.Event()

    def generate(self, payload):
        self.release.wait(5)
        return super().generate(payload)


def test_several_owners_generate_at_once_but_one_owner_holds_one_slot(tmp_path):
    fake = BlockingProvider()
    svc = service_module.FeedbackService(tmp_path, fake, monthly_budget=1.0)
    bundle = feedback_bundle('squat', synthetic(), None)
    try:
        a = svc.submit('s1', bundle, 'r', 'consistency', owner='owner-a')
        b = svc.submit('s2', bundle, 'r', 'consistency', owner='owner-b')
        assert a['status'] == 'running' and b['status'] == 'running'  # previously: b was 'busy'
        same = svc.submit('s3', bundle, 'r', 'consistency', owner='owner-a')
        assert same['code'] == 'owner_busy' and same['status'] == 'ready'
        others = [svc.submit(f'x{i}', bundle, 'r', 'consistency', owner=f'o{i}') for i in range(3)]
        assert [o['status'] for o in others[:2]] == ['running', 'running']
        assert others[2]['code'] == 'busy'  # pool full (CONCURRENCY=4)
        with svc.connect() as db:  # every running generation holds its own reservation
            assert db.execute('SELECT COUNT(*) FROM feedback_spend').fetchone()[0] == 4
    finally:
        fake.release.set()
        svc.close()
    assert fake.calls == 4
    assert svc.view('s1', bundle, 'r', 'consistency')['status'] == 'completed'
    assert 'owner' not in svc.view('s1', bundle, 'r', 'consistency')


# --- 2026-11-08 verification fixes: direction words, stricter checks, goal-specific findings, refunds ---

def _ref_payload(goal='comparison'):
    return build_payload(feedback_bundle('squat', synthetic(down=1.6, knee_bottom=70.), synthetic(down=1.0, knee_bottom=95.)), goal)


def _with_text(payload, text, fid=None):
    reply = valid_reply(payload)
    item = next(e for e in reply['finding_explanations'] if fid is None or e['fact_id'] == fid)
    item['text'] = text
    return reply, item['fact_id']


def _knee_card(payload):
    return next(f['id'] for f in payload['facts'] if f['id'] in payload['finding_ids'] and 'more_bend' in f['directions'])


def test_direction_words_pass_only_with_matching_evidence():
    payload = _ref_payload()
    knee = _knee_card(payload)
    reply, _ = _with_text(payload, '바닥에서 기준보다 무릎을 더 굽혔고, 모든 반복에서 같은 차이가 표시됐습니다.', knee)
    assert validate_reply(reply, payload)[1] is None  # restates the server's own direction
    reply, _ = _with_text(payload, '바닥에서 기준보다 무릎을 덜 굽혔습니다.', knee)
    assert validate_reply(reply, payload)[1] == 'direction'  # inverted
    reply, _ = _with_text(payload, '이 구간에서 상승 속도가 더 느렸습니다.', knee)
    assert validate_reply(reply, payload)[1] == 'direction'  # not carried by this card's evidence


@pytest.mark.parametrize('text,reason', [
    ('하체 근력이 약해 바닥까지 내려가지 못한 것으로 보입니다.', 'text'),
    ('무릎에 무리가 갈 수 있으니 살펴보세요.', 'text'),
    ('네 번째 반복에서 차이가 가장 크게 보입니다.', 'text'),
    ('바닥에서 무릎이 안쪽으로 모이는 모습이 보입니다.', 'new_observation'),
    ('바닥에서 발목 각도도 함께 살펴보세요.', 'new_observation'),
    ('다음 세트에서는 엉덩이를 뒤로 빼 보세요.', 'prescription'),
    ('엉덩이를 뒤로 빼는 것이 좋습니다.', 'prescription'),
])
def test_causes_new_observations_and_prescriptions_are_rejected(text, reason):
    payload = _ref_payload()
    reply, _ = _with_text(payload, text)
    assert validate_reply(reply, payload)[1] == reason


def test_viewing_instructions_still_pass():
    payload = _ref_payload()
    for text in ('표시된 두 장면을 함께 재생하며 확인해 보세요.', '첫 장면과 마지막 장면을 번갈아 재생하는 것부터 시작하세요.',
                 '한 번에 두 관찰을 나란히 보세요.', '두 관찰을 원인으로 판단하지 마세요.'):
        reply, _ = _with_text(payload, text)
        assert validate_reply(reply, payload)[1] is None, text


def test_tempo_goal_explains_tempo_cards_only():
    comparison, tempo = _ref_payload('comparison'), _ref_payload('tempo')
    assert len(tempo['finding_ids']) < len(comparison['finding_ids']) and tempo['omitted_findings'] >= 1
    assert all(f['values']['metric'] == 'tempo' for f in tempo['facts'] if f['id'] in tempo['finding_ids'])
    report, reason = validate_reply(valid_reply(tempo), tempo)
    assert reason is None and report['omitted_findings'] == tempo['omitted_findings']


def test_one_marked_repeat_is_not_called_late_only():
    from app.plate_vendor.llm_feedback.patterns import add_patterns
    def run(reps_marked):
        payload = {'facts': [{'id': 'f1', 'title': '바닥 · 무릎', 'display_sentence': 'x', 'values': {'reps': reps_marked, 'position': 'FAR'}}],
                   'finding_ids': ['f1'], 'actions': [], 'goal': 'comparison', 'has_reference': True}
        bundle = {'user': {'reps': [{'n': i} for i in range(1, 5)]}}
        out = add_patterns(payload, bundle, lambda n, pos=None: None)
        return next(f for f in out['facts'] if f['id'] == 'coverage_f1')
    assert run([4])['values']['scope'] == 'selected' and '후반에만' not in run([4])['display_sentence']
    assert run([3, 4])['values']['scope'] == 'late_only'


def test_height_entered_is_not_reported_as_missing_and_single_rep_is_not_sent():
    payload = build_payload(feedback_bundle('squat', synthetic(n=1, height_cm=180.), None), 'consistency')
    assert any('AI 설명에는 사용하지 않습니다' in l for l in payload['limitations'])
    assert not any('키 또는' in l for l in payload['limitations'])
    assert not payload['eligible'] and payload['ineligible_code'] == 'too_little'


class FailingProvider(FakeProvider):
    def __init__(self, billed):
        super().__init__()
        self.billed = billed

    def generate(self, payload):
        self.calls += 1
        raise service_module.ProviderError('network', billed=self.billed)


@pytest.mark.parametrize('billed,charge', [(False, 0.), (True, service_module.RESERVATION_USD)])
def test_unsent_failure_releases_the_reservation_but_a_timeout_keeps_it(tmp_path, billed, charge):
    svc = service_module.FeedbackService(tmp_path, FailingProvider(billed), monthly_budget=1.0)
    bundle = feedback_bundle('squat', synthetic(), None)
    try:
        svc.submit('s1', bundle, 'r', 'consistency', owner='o')
    finally:
        svc.close()
    assert svc.view('s1', bundle, 'r', 'consistency')['status'] == 'fallback'
    with svc.connect() as db:
        assert db.execute('SELECT charge FROM feedback_spend').fetchone()[0] == charge


# --- 신체 길이 (team presentation 2026-11-19: 사전 계산 지표와 신체 길이를 넣어 LLM이 문장 생성) -------------------------

def _new_result(**kw):
    analysis = synthetic(**kw)
    analysis['rules_version'] = 'team-plate-motionlab-1.5.0'
    return analysis


@pytest.fixture
def plate_height_agrees(monkeypatch):
    """The synthetic set's plate-implied stature disagrees with any real height; pretend the check passed."""
    import app.plate_report as plate_report
    real = plate_report.safe_geometry

    def agreeing(analysis):
        geo = real(analysis)
        return geo and {**geo, 'check': {**geo['check'], 'warn': False}}
    monkeypatch.setattr(plate_report, 'safe_geometry', agreeing)


def test_height_check_warning_keeps_body_lengths_out():
    payload = build_payload(feedback_bundle('squat', _new_result(height_cm=181.), None))
    assert payload['body']['usable'] is False and 'body' not in provider_payload(payload)


def test_new_results_with_height_send_height_scaled_body_lengths(plate_height_agrees):
    from app.plate_vendor.llm_feedback.provider import PROMPT, instructions, response_schema
    payload = build_payload(feedback_bundle('squat', _new_result(height_cm=181.), None))
    body = payload['body']
    assert body['usable'] and body['height_cm'] == 181. and body['source'] == 'height_scaled_pose_estimate'
    assert set(body['segments_cm']) == {'thigh_cm', 'shin_cm', 'torso_cm'} and all(v > 0 for v in body['segments_cm'].values())
    assert any(f['id'] == 'body' for f in payload['facts'])
    assert any('입력 키로 보정한' in l for l in payload['limitations'])
    sent = provider_payload(payload)
    assert sent['body']['segments_cm'] == body['segments_cm']
    assert instructions(sent) != PROMPT and 'body.usable이 true' in instructions(sent)
    assert 'body' in response_schema(sent)['properties']['summary']['properties']['fact_ids']['items']['enum']
    reply = valid_reply(payload)
    reply['summary']['fact_ids'].append('body')
    reply['summary']['text'] = '입력한 키로 보정한 신체 길이 추정을 참고로 원판 이동과 템포를 함께 확인할 수 있습니다.'
    assert validate_reply(reply, payload)[1] is None
    reply['summary']['text'] = '체형을 참고해 원판 이동과 템포를 함께 확인할 수 있습니다.'
    assert validate_reply(reply, payload)[1] == 'body_context'  # body types stay forbidden even with the body fact


def test_body_lengths_without_the_body_fact_are_rejected(plate_height_agrees):
    payload = build_payload(feedback_bundle('squat', _new_result(height_cm=181.), None))
    reply = valid_reply(payload)
    reply['summary']['text'] = '신체 길이를 참고해 원판 이동과 템포를 함께 확인할 수 있습니다.'
    assert validate_reply(reply, payload)[1] == 'body_context'


@pytest.mark.parametrize('analysis', [synthetic(height_cm=181.), _new_result()], ids=['saved-before-1.5.0', 'no-height'])
def test_old_results_and_missing_height_keep_the_previous_payload_and_prompt(analysis, plate_height_agrees):
    from app.plate_vendor.llm_feedback.provider import PROMPT, instructions
    payload = build_payload(feedback_bundle('squat', analysis, None))
    sent = provider_payload(payload)
    assert 'body' not in sent and not any(f['id'] == 'body' for f in payload['facts'])
    assert instructions(sent) == PROMPT
