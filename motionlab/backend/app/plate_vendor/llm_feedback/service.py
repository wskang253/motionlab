"""Persistent generation (small worker pool) with bounded attempts and a cost reservation ledger."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import sqlite3
import threading
import time

from .payload import build_payload, provider_payload
from .provider import MODEL, PROMPT_VERSION, SAVED_KEY, OpenAIProvider, ProviderError, make_request
from .validate import template_cards, validate_reply
from .report import template_report

# cache key. motionlab-2 (2026-11-08): direction words, goal-specific findings, stricter checks — the payload changed,
# so explanations saved before this version show the basic explanation again and can be regenerated.
VERSION = 'feedback-service-3+motionlab-3'
OWNER_DAILY_LIMIT = 5  # MotionLab is public: one owner cannot spend the shared monthly budget.
CONCURRENCY = 4  # simultaneous generations across all owners (each holds its own budget reservation)
OWNER_CONCURRENCY = 1  # one owner cannot occupy the whole pool
RESERVATION_USD = 0.01  # 48KB input + 2200 output: <= $0.0071 at conservative rates.
MESSAGES = {
    # Shown to every user (offline edition too), so no server/file wording; operators find the key setup in SYS-08.
    'key_missing': 'OpenAI API 키가 없어 AI 설명을 만들 수 없어요. "API 키" 버튼에서 키를 넣으면 만들 수 있고, 아래 기본 설명은 그대로 볼 수 있어요.',
    'authentication': 'API 키 인증에 실패했습니다. "API 키" 버튼에서 키를 확인해 주세요.',
    'access_denied': '현재 API 계정에서 모델 사용이 허용되지 않았습니다.',
    'model_unavailable': '현재 API 계정에서 GPT-6 Luna를 사용할 수 없습니다.',
    'quota': 'API 사용 한도 또는 결제 상태로 요청을 완료하지 못했습니다.',
    'network': 'API 연결이 지연되거나 끊겼습니다. 기본 설명을 제공합니다.',
    'request_rejected': 'API가 요청 형식을 받아들이지 않았습니다. 기본 설명을 제공합니다.',
    'provider_error': 'API 응답 오류로 기본 설명을 제공합니다.',
    'input_too_large': '설명 입력 크기 제한을 넘어 기본 설명을 제공합니다.',
    'incomplete': 'AI 응답이 끝까지 생성되지 않아 기본 설명을 제공합니다.',
    'refused': 'AI 설명을 생성하지 못해 기본 설명을 제공합니다.',
    'invalid_response': 'AI 응답을 확인할 수 없어 기본 설명을 제공합니다.',
    'validation': 'AI 문장이 근거 검사를 통과하지 못해 기본 설명을 제공합니다.',
    'interrupted': '서버가 종료되어 AI 설명이 중단됐습니다. 기본 설명을 제공합니다.',
    'budget': '이번 달 AI 설명 예산 한도에 도달했습니다. 기본 설명은 계속 사용할 수 있습니다.',
    'attempts': '이 결과의 생성 시도 한도에 도달했습니다. 기본 설명을 제공합니다.',
    'busy': '지금 AI 설명 요청이 몰려 있습니다. 잠시 뒤 다시 눌러 주세요.',
    'owner_busy': '이 브라우저에서 만드는 AI 설명이 끝난 뒤 다시 눌러 주세요.',
    'cooldown': '잠시 뒤 다시 시도할 수 있습니다.',
    'no_reps': '완료 반복이 없어 AI 설명을 생성하지 않습니다.',
    'too_little': '반복이 하나뿐이고 기준과 다른 점도 없어 AI가 더할 설명이 없습니다. 위 기본 설명을 참고해 주세요.',
    'owner_limit': '오늘 사용할 수 있는 AI 설명 생성 횟수를 모두 사용했습니다. 내일 다시 이용해 주세요. 기본 설명은 계속 볼 수 있습니다.',
}


def month_key():
    return datetime.now(timezone(timedelta(hours=9))).strftime('%Y-%m')


def usage_cost(usage):
    """Conservative estimate, not an invoice; include all output/reasoning tokens."""
    incoming, outgoing = usage.get('input_tokens'), usage.get('output_tokens')
    if any(isinstance(v, bool) or not isinstance(v, int) or v < 0 for v in (incoming, outgoing)):
        return None
    # Treat all input as cache writes (the highest standard input price).
    return round((incoming * .125 + outgoing * .50) / 1_000_000, 8)


def default_provider(data_dir):
    """OpenAI directly with the key typed into the app (data_dir/.openai-key) or the one set before start."""
    return OpenAIProvider(saved_key=Path(data_dir) / SAVED_KEY)


class FeedbackService:
    @property
    def provider(self):
        return self._provider or default_provider(self.root.parent)

    @provider.setter
    def provider(self, value):
        self._provider = value

    def __init__(self, root, provider=None, monthly_budget=1.0):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.db = self.root / 'feedback.sqlite3'
        self._provider = provider  # None: choose per request, so a key saved in the app works without a restart
        self.budget = float(monthly_budget)
        if not math.isfinite(self.budget) or self.budget < 0:
            raise ValueError('invalid feedback budget')
        self.lock = threading.RLock()
        self.pool = ThreadPoolExecutor(max_workers=CONCURRENCY, thread_name_prefix='plate-feedback')
        with self.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS feedback (key TEXT PRIMARY KEY, session TEXT NOT NULL, state TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS feedback_spend (id INTEGER PRIMARY KEY, month TEXT NOT NULL, charge REAL NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS feedback_owner (owner TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(owner, day))')
            # No automatic paid retries after a restart. Uncertain charges remain reserved.
            for key, text in db.execute('SELECT key,state FROM feedback').fetchall():
                state = json.loads(text)
                if state['status'] == 'running':
                    state.update(status='fallback', code='interrupted', updated=time.time())
                    db.execute('UPDATE feedback SET state=? WHERE key=?', (json.dumps(state), key))

    def connect(self):
        return sqlite3.connect(self.db, timeout=10)

    def close(self):
        self.pool.shutdown(wait=True)

    @staticmethod
    def prepare(session, bundle, revision, goal='comparison'):
        payload = build_payload(bundle, goal)
        text = json.dumps([VERSION, PROMPT_VERSION, MODEL, session, revision, payload],
                          sort_keys=True, ensure_ascii=False, allow_nan=False)
        return payload, hashlib.sha256(text.encode('utf-8')).hexdigest()

    def spent(self, db):
        return db.execute('SELECT COALESCE(SUM(charge),0) FROM feedback_spend WHERE month=?', (month_key(),)).fetchone()[0]

    def view(self, session, bundle, revision, goal='comparison'):
        payload, key = self.prepare(session, bundle, revision, goal)
        with self.lock, self.connect() as db:
            row = db.execute('SELECT state FROM feedback WHERE key=?', (key,)).fetchone()
            state = json.loads(row[0]) if row else {}
            remaining = max(0., self.budget - self.spent(db))
        configured = self.provider.configured()
        status = state.get('status', 'ready')
        code = state.get('code')
        attempts = state.get('attempts', 0)
        cooldown = max(0, math.ceil(30 - (time.time() - state.get('updated', 0)))) if status == 'fallback' else 0
        can = configured and payload['eligible'] and status not in ('running', 'completed') and attempts < 3 and not cooldown and remaining >= RESERVATION_USD
        if status == 'ready':
            code = 'key_missing' if not configured else payload['ineligible_code'] if not payload['eligible'] else 'budget' if remaining < RESERVATION_USD else None
        return {'status': status, 'model': MODEL, 'revision': revision,
                'message': MESSAGES.get(code, 'AI 설명이 저장되었습니다.' if status == 'completed' else '계산한 지표를 바탕으로 기본 설명을 제공합니다.'),
                'code': code, 'configured': configured, 'can_generate': bool(can), 'retry_after_s': cooldown,
                'attempts': attempts, 'cached': status == 'completed',
                'format_version': 'report-3', 'goal': goal, 'report': state.get('report') if status == 'completed' else template_report(payload),
                'cards': template_cards(payload),
                'body': payload['body'], 'limitations': payload['limitations'],
                'budget': {'monthly_usd': self.budget, 'remaining_usd': round(remaining, 6)},
                'usage': state.get('usage'), 'estimated_cost_usd': state.get('cost'),
                'created_at': state.get('created_at'), 'elapsed_s': state.get('elapsed_s')}

    def forget(self, session):
        """Drop saved explanations of a deleted record. Spend rows stay for the monthly budget."""
        with self.lock, self.connect() as db:
            db.execute('DELETE FROM feedback WHERE session=?', (session,))

    def submit(self, session, bundle, revision, goal='comparison', owner=None):
        payload, key = self.prepare(session, bundle, revision, goal)
        with self.lock:
            current = self.view(session, bundle, revision, goal)
            if current['status'] in ('running', 'completed'):
                return current
            if not current['can_generate']:
                if not current['configured']:
                    code = 'key_missing'
                elif not payload['eligible']:
                    code = payload['ineligible_code']
                elif current['attempts'] >= 3:
                    code = 'attempts'
                elif current['retry_after_s']:
                    code = 'cooldown'
                else:
                    code = 'budget'
                return {**current, 'code': code, 'message': MESSAGES[code]}
            # Validate size before reserving any money.
            public = provider_payload(payload)
            try:
                make_request(public)
            except ProviderError as exc:
                return {**current, 'code': exc.code, 'message': MESSAGES[exc.code], 'can_generate': False}
            with self.connect() as db:
                db.execute('BEGIN IMMEDIATE')
                running = [s for s in (json.loads(r[0]) for r in db.execute('SELECT state FROM feedback').fetchall())
                           if s['status'] == 'running']
                if len(running) >= CONCURRENCY:
                    return {**current, 'code': 'busy', 'message': MESSAGES['busy']}
                if owner is not None and sum(s.get('owner') == owner for s in running) >= OWNER_CONCURRENCY:
                    return {**current, 'code': 'owner_busy', 'message': MESSAGES['owner_busy']}
                if self.spent(db) + RESERVATION_USD > self.budget:
                    return {**current, 'code': 'budget', 'message': MESSAGES['budget'], 'can_generate': False}
                if owner is not None:
                    day = datetime.now(timezone(timedelta(hours=9))).strftime('%Y-%m-%d')
                    used = db.execute('SELECT count FROM feedback_owner WHERE owner=? AND day=?', (owner, day)).fetchone()
                    if used and used[0] >= OWNER_DAILY_LIMIT:
                        return {**current, 'code': 'owner_limit', 'message': MESSAGES['owner_limit'], 'can_generate': False}
                    db.execute('INSERT INTO feedback_owner VALUES (?,?,1) ON CONFLICT(owner,day) DO UPDATE SET count=count+1', (owner, day))
                spend_id = db.execute('INSERT INTO feedback_spend(month,charge) VALUES (?,?)', (month_key(), RESERVATION_USD)).lastrowid
                state = {'status': 'running', 'attempts': current['attempts'] + 1, 'updated': time.time(), 'code': None,
                         'owner': owner}
                db.execute('INSERT OR REPLACE INTO feedback VALUES (?,?,?)', (key, session, json.dumps(state)))
            self.pool.submit(self.generate, key, payload, state, spend_id)
            return self.view(session, bundle, revision, goal)

    def generate(self, key, payload, state, spend_id):
        start = time.monotonic()
        usage, code, report, reason, billed = {}, None, None, None, True
        try:
            reply, usage, code = self.provider.generate(provider_payload(payload))
            if code is None:
                report, reason = validate_reply(reply, payload)
                if reason:
                    code = 'validation'
        except ProviderError as exc:
            code = exc.code if exc.code in MESSAGES else 'provider_error'
            billed = exc.billed
        except Exception:
            code = 'provider_error'
        cost = usage_cost(usage) if isinstance(usage, dict) else None
        if cost is None and not billed:
            cost = 0.  # the request never reached the model (refused or not connected): release the reservation
        safe_usage = {k: v for k in ('input_tokens', 'output_tokens')
                      if isinstance((v := usage.get(k) if isinstance(usage, dict) else None), int) and not isinstance(v, bool) and v >= 0}
        state = {**state, 'status': 'completed' if report else 'fallback', 'code': code,
                 'report': report, 'usage': safe_usage, 'cost': cost, 'validation_reason': reason,
                 'updated': time.time(), 'created_at': datetime.now(timezone.utc).isoformat(),
                 'elapsed_s': round(time.monotonic() - start, 2)}
        with self.lock, self.connect() as db:
            db.execute('UPDATE feedback SET state=? WHERE key=?', (json.dumps(state, ensure_ascii=False, allow_nan=False), key))
            if cost is not None:
                db.execute('UPDATE feedback_spend SET charge=? WHERE id=?', (cost, spend_id))
