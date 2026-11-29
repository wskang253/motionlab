"""EV-7: freeze real saved analyses, evaluate once, summarize without another API call.

prepare --sources sources.json --out DIR: no network; each source has id, analysis,
optional reference (paths relative to sources.json). Does not modify input files.
run --out DIR --allow-paid --budget-usd 0.10: explicit paid opt-in, serial calls,
no retries. An interrupted attempt remains reserved and is never sent again.
score --out DIR: recheck saved replies using the frozen code version, no network.

The budget is the application's conservative estimate, not the provider invoice.
Use a private work directory. No video, filename, owner, height or raw joints are sent.
"""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import re
import statistics
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.plate_report import feedback_bundle  # noqa: E402
from app.plate_vendor.llm_feedback.payload import build_payload, provider_payload  # noqa: E402
from app.plate_vendor.llm_feedback.provider import (  # noqa: E402
    MODEL, PROMPT_VERSION, OpenAIProvider, ProviderError, make_request,
)
from app.plate_vendor.llm_feedback.report import template_report  # noqa: E402
from app.plate_vendor.llm_feedback.service import VERSION, RESERVATION_USD, usage_cost  # noqa: E402
from app.plate_vendor.llm_feedback.validate import validate_reply  # noqa: E402

GOALS = ('comparison', 'consistency', 'tempo')


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False).encode('utf-8')


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def load(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def save_new(path, value):
    with path.open('xb') as handle:
        handle.write(encoded(value) + b'\n')
        handle.flush()
        os.fsync(handle.fileno())


def versions():
    files = [ROOT / 'app/plate_report.py', *sorted((ROOT / 'app/plate_vendor/llm_feedback').glob('*.py'))]
    return dict(model=MODEL, prompt=PROMPT_VERSION, service=VERSION,
                code_sha256=digest({p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files}),
                estimate_rates_per_million=dict(input=0.125, output=0.50))


def prepare(sources: Path, out: Path):
    entries = load(sources)
    if not isinstance(entries, list) or not entries:
        raise ValueError('sources must be a nonempty list')
    cases, ids, analysis_hashes = [], set(), set()
    for entry in entries:
        name = entry['id']
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', name) or name in ids:
            raise ValueError('duplicate or invalid case id')
        ids.add(name)
        user = load(sources.parent / entry['analysis'])
        user_hash = digest(user)
        if user_hash in analysis_hashes:
            raise ValueError('duplicate user analysis; do not count copies as independent cases')
        analysis_hashes.add(user_hash)
        reference = load(sources.parent / entry['reference']) if entry.get('reference') else None
        if reference is not None and (reference['exercise'] != user['exercise'] or digest(reference) == user_hash):
            raise ValueError('reference must be a different analysis of the same exercise')
        for goal in GOALS:
            row = dict(id=f'{name}:{goal}', case=name, goal=goal, exercise=user['exercise'],
                       analysis_sha256=user_hash, reference_sha256=digest(reference) if reference else None,
                       analysis_rules=user.get('rules_version'), has_reference=reference is not None)
            if not user.get('plate'):
                row.update(eligible=False, skip='no_plate')
            else:
                payload = build_payload(feedback_bundle(user['exercise'], user, reference), goal)
                row.update(eligible=payload['eligible'], skip=payload.get('ineligible_code'), payload=payload,
                           template=template_report(payload))
                if row['eligible']:
                    row['request_bytes'] = len(make_request(provider_payload(payload)))
            cases.append(row)
    corpus = dict(version=1, versions=versions(), cases=cases)
    corpus['sha256'] = digest(corpus)
    out.mkdir(parents=True, exist_ok=True)
    save_new(out / 'corpus.json', corpus)
    return summarize(corpus, [])


def read_corpus(out):
    corpus = load(out / 'corpus.json')
    if corpus['sha256'] != digest({k: v for k, v in corpus.items() if k != 'sha256'}):
        raise ValueError('corpus hash mismatch')
    if corpus['versions'] != versions():
        raise ValueError('feedback code changed; prepare a new corpus/output directory')
    return corpus


@contextmanager
def run_lock(out):
    # A stale lock requires operator inspection; automatically stealing it could duplicate a paid call.
    path = out / 'run.lock'
    with path.open('x', encoding='ascii') as handle:
        handle.write(str(os.getpid()))
    try:
        yield
    finally:
        path.unlink()


def events(out):
    log = out / 'attempts.jsonl'
    return [json.loads(s) for s in log.read_text(encoding='utf-8').splitlines() if s.strip()] if log.exists() else []


def append(out, row):
    with (out / 'attempts.jsonl').open('ab') as handle:
        handle.write(encoded(row) + b'\n')
        handle.flush()
        os.fsync(handle.fileno())


def latest(log):
    rows = {}
    for event in log:
        rows[event['id']] = event
    return rows


def run(out: Path, *, allow_paid=False, budget_usd=0.10, provider=None):
    if not allow_paid:
        raise ValueError('paid evaluation requires --allow-paid after approval')
    if not math.isfinite(budget_usd) or not 0 < budget_usd <= 1:
        raise ValueError('budget must be finite and in (0, 1] USD')
    corpus = read_corpus(out)
    provider = provider or OpenAIProvider()
    with run_lock(out):
        log = events(out)
        if any(e.get('corpus_sha256') != corpus['sha256'] for e in log):
            raise ValueError('attempt log belongs to another corpus')
        previous = latest(log)
        spent = sum(e.get('charge_usd', RESERVATION_USD) for e in previous.values())
        stop = None
        for case in corpus['cases']:
            if not case['eligible'] or case['id'] in previous:
                continue
            if spent + RESERVATION_USD > budget_usd + 1e-10:
                stop = 'budget'
                break
            if not provider.configured():
                stop = 'key_missing'
                break
            # Durable intent precedes network. Crash/timeout never leads to an automatic duplicate.
            row = dict(id=case['id'], corpus_sha256=corpus['sha256'], status='started',
                       charge_usd=RESERVATION_USD)
            append(out, row)
            began = time.perf_counter()
            try:
                reply, usage, provider_error = provider.generate(provider_payload(case['payload']))
                _, reason = validate_reply(reply, case['payload']) if provider_error is None else (None, None)
                cost = usage_cost(usage)
                row.update(status='provider_error' if provider_error else 'rejected' if reason else 'accepted',
                           reply=reply, usage=usage, reason=provider_error or reason,
                           estimated_usd=cost, charge_usd=cost if cost is not None else RESERVATION_USD)
            except ProviderError as error:
                row.update(status='provider_error', reason=error.code,
                           charge_usd=RESERVATION_USD if error.billed else 0, estimated_usd=None)
                if error.code in ('authentication', 'access_denied', 'model_unavailable', 'quota', 'key_missing'):
                    stop = error.code
            row['seconds'] = round(time.perf_counter() - began, 4)
            append(out, row)
            spent += row['charge_usd']
            print(f"{row['id']} {row['status']} {row['seconds']}s", flush=True)
            if stop:
                break
    summary = score(out)
    summary['stop'] = stop
    return summary


def summarize(corpus, log):
    rows = latest(log)
    by_goal = {}
    for goal in ('all', *GOALS):
        cases = [c for c in corpus['cases'] if goal == 'all' or c['goal'] == goal]
        results = [rows[c['id']] for c in cases if c['id'] in rows]
        states = Counter(r['status'] for r in results)
        judged = states['accepted'] + states['rejected']
        times = [r['seconds'] for r in results if 'seconds' in r]
        usage = [r.get('usage', {}) for r in results]
        by_goal[goal] = dict(cases=len(cases), eligible=sum(c['eligible'] for c in cases),
                            skipped=dict(Counter(c['skip'] for c in cases if not c['eligible'])),
                            attempted=len(results), states=dict(states), judged=judged,
                            rejection_rate=states['rejected'] / judged if judged else None,
                            reasons=dict(Counter(r['reason'] for r in results if r.get('reason'))),
                            seconds_median=statistics.median(times) if times else None,
                            seconds_max=max(times) if times else None,
                            input_tokens=sum(u.get('input_tokens', 0) for u in usage),
                            output_tokens=sum(u.get('output_tokens', 0) for u in usage),
                            estimated_usd=round(sum(r.get('estimated_usd') or 0 for r in results), 8),
                            reserved_or_estimated_usd=round(sum(r.get('charge_usd', RESERVATION_USD) for r in results), 8))
    return dict(versions=corpus['versions'], corpus_sha256=corpus['sha256'],
                unique_analyses=len({c['analysis_sha256'] for c in corpus['cases']}), groups=by_goal)


def score(out: Path):
    corpus = read_corpus(out)
    log = events(out)
    if any(e.get('corpus_sha256') != corpus['sha256'] for e in log):
        raise ValueError('attempt log belongs to another corpus')
    cases = {c['id']: c for c in corpus['cases']}
    # Recompute checks from saved replies; never regenerate to turn a failed sample into a passing one.
    for row in log:
        if row['status'] in ('accepted', 'rejected'):
            _, reason = validate_reply(row['reply'], cases[row['id']]['payload'])
            row.update(status='rejected' if reason else 'accepted', reason=reason)
    result = summarize(corpus, log)
    (out / 'summary.json').write_bytes(encoded(result) + b'\n')
    lines = ['# AI 설명 자동 평가', '', '| 목적 | 대상/생성 가능 | 시도 | 통과 | 탈락 | 판정 응답 중 탈락률 | 제공자 오류/중단 |',
             '|---|---:|---:|---:|---:|---:|---:|']
    for goal, g in result['groups'].items():
        rate = '미측정' if g['rejection_rate'] is None else f"{100*g['rejection_rate']:.1f}%"
        s = g['states']
        lines.append(f"| {goal} | {g['cases']}/{g['eligible']} | {g['attempted']} | {s.get('accepted',0)} | {s.get('rejected',0)} | {rate} | {s.get('provider_error',0)}/{s.get('started',0)} |")
    lines += ['', '통과는 규칙 검사 통과이며 문장 의미의 정확성·유용성 보장이 아님. 미호출/생성 불가/제공자 오류는 탈락률 분모에서 제외.',
              '비용은 앱의 고정 단가 추정이며 청구서가 아님. 중단·사용량 없는 시도는 예약액 유지. 세부 사유·시간·토큰은 summary.json.', '']
    (out / 'summary.md').write_text('\n'.join(lines), encoding='utf-8')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('prepare', 'run', 'score'))
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--sources', type=Path)
    parser.add_argument('--allow-paid', action='store_true')
    parser.add_argument('--budget-usd', type=float, default=.10)
    args = parser.parse_args()
    if args.command == 'prepare':
        if not args.sources:
            parser.error('prepare needs --sources')
        result = prepare(args.sources, args.out)
    elif args.command == 'run':
        result = run(args.out, allow_paid=args.allow_paid, budget_usd=args.budget_usd)
    else:
        result = score(args.out)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
