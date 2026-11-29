"""EV-7 evaluator: no real provider/network, durable once-only attempts and truthful denominators."""
from copy import deepcopy
import json
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import evaluate_feedback as ev
from test_plate_feedback import valid_reply
from test_plate_report import synthetic


@pytest.fixture
def corpus(tmp_path):
    analysis = dict(synthetic(n=2), exercise='squat')
    (tmp_path / 'analysis.json').write_text(json.dumps(analysis), encoding='utf-8')
    sources = tmp_path / 'sources.json'
    sources.write_text(json.dumps([dict(id='a', analysis='analysis.json')]), encoding='utf-8')
    out = tmp_path / 'out'
    ev.prepare(sources, out)
    return out


class Provider:
    def __init__(self, mode='valid'):
        self.calls = 0
        self.mode = mode

    def configured(self):
        return True

    def generate(self, payload):
        self.calls += 1
        assert 'body' not in payload
        assert not any(k in f for f in payload['facts'] for k in ('seek_s', 'target', 'targets'))
        if self.mode == 'crash':
            raise RuntimeError('simulated interruption')
        if self.mode == 'network':
            raise ev.ProviderError('network', billed=True)
        if self.mode == 'quota':
            raise ev.ProviderError('quota', billed=False)
        reply = valid_reply(payload)
        if self.mode == 'reject':
            reply['summary']['text'] = '무릎이 90도이며 통증 위험이 있습니다.'
        return reply, {'input_tokens': 1000, 'output_tokens': 100}, None


def test_prepare_is_offline_no_measurement_and_immutable(corpus):
    summary = ev.score(corpus)
    assert summary['unique_analyses'] == 1
    assert summary['groups']['all']['attempted'] == 0
    assert summary['groups']['all']['rejection_rate'] is None
    assert not (corpus / 'attempts.jsonl').exists()
    with pytest.raises(FileExistsError):
        ev.prepare(corpus.parent / 'sources.json', corpus)


def test_explicit_opt_in_budget_and_success_resume(corpus):
    provider = Provider()
    with pytest.raises(ValueError):
        ev.run(corpus, provider=provider)
    for invalid in (float('nan'), float('inf'), -1, 2):
        with pytest.raises(ValueError):
            ev.run(corpus, allow_paid=True, budget_usd=invalid, provider=provider)
    result = ev.run(corpus, allow_paid=True, budget_usd=.01, provider=provider)
    assert provider.calls == 1 and result['stop'] == 'budget'
    result = ev.run(corpus, allow_paid=True, budget_usd=.1, provider=provider)
    assert provider.calls == 3
    assert result['groups']['all']['states'] == {'accepted': 3}
    assert result['groups']['all']['input_tokens'] == 3000
    ev.run(corpus, allow_paid=True, provider=provider)
    assert provider.calls == 3


def test_crash_keeps_reservation_and_never_repeats(corpus):
    provider = Provider('crash')
    with pytest.raises(RuntimeError):
        ev.run(corpus, allow_paid=True, provider=provider)
    rows = ev.events(corpus)
    assert len(rows) == 1 and rows[0]['status'] == 'started'
    summary = ev.score(corpus)['groups']['all']
    assert summary['rejection_rate'] is None and summary['reserved_or_estimated_usd'] == .01
    provider.mode = 'valid'
    ev.run(corpus, allow_paid=True, provider=provider)
    assert provider.calls == 3  # one interrupted + two different cases
    assert ev.score(corpus)['groups']['all']['states'] == {'started': 1, 'accepted': 2}


@pytest.mark.parametrize('mode,expected,judged', [('reject', 'rejected', 3), ('network', 'provider_error', 0), ('quota', 'provider_error', 0)])
def test_errors_are_not_false_passes_or_validation_rejections(corpus, mode, expected, judged):
    result = ev.run(corpus, allow_paid=True, provider=Provider(mode))['groups']['all']
    assert result['states'] == {expected: 1 if mode == 'quota' else 3}
    assert result['judged'] == judged
    assert result['rejection_rate'] == (1 if mode == 'reject' else None)
    if mode == 'quota':
        assert result['reserved_or_estimated_usd'] == 0


def test_frozen_corpus_tamper_and_code_drift_rejected(corpus, monkeypatch):
    original = ev.versions()
    monkeypatch.setattr(ev, 'versions', lambda: {**original, 'prompt': 'new'})
    with pytest.raises(ValueError, match='code changed'):
        ev.score(corpus)
    monkeypatch.setattr(ev, 'versions', lambda: original)
    data = ev.load(corpus / 'corpus.json')
    data['cases'][0]['eligible'] = False
    (corpus / 'corpus.json').write_bytes(ev.encoded(data))
    with pytest.raises(ValueError, match='hash mismatch'):
        ev.score(corpus)


def test_repeated_analysis_and_cross_exercise_reference_rejected(corpus):
    source = corpus.parent / 'sources.json'
    entries = ev.load(source)
    source.write_bytes(ev.encoded(entries + [dict(entries[0], id='b')]))
    with pytest.raises(ValueError, match='duplicate user'):
        ev.prepare(source, corpus.parent / 'duplicates')
    other = ev.load(corpus.parent / 'analysis.json')
    other['exercise'] = 'deadlift'
    (corpus.parent / 'ref.json').write_bytes(ev.encoded(other))
    source.write_bytes(ev.encoded([dict(entries[0], reference='ref.json')]))
    with pytest.raises(ValueError, match='same exercise'):
        ev.prepare(source, corpus.parent / 'wrong-ref')


def test_no_reps_or_joint_fallback_skipped_without_network(corpus):
    frozen = ev.read_corpus(corpus)
    for c in frozen['cases']:
        c.update(eligible=False, skip='too_little')
    frozen['sha256'] = ev.digest({k: v for k, v in frozen.items() if k != 'sha256'})
    (corpus / 'corpus.json').write_bytes(ev.encoded(frozen))
    provider = Provider()
    result = ev.run(corpus, allow_paid=True, provider=provider)
    assert provider.calls == 0 and result['groups']['all']['skipped'] == {'too_little': 3}


def test_concurrent_run_blocked(corpus):
    provider = Provider()
    with ev.run_lock(corpus):
        with pytest.raises(FileExistsError):
            ev.run(corpus, allow_paid=True, provider=provider)
    assert provider.calls == 0
