"""SQLite-backed owner-isolated sessions and durable local analysis queue."""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from .workouts import metrics_from_analysis, public_entry, seoul_date

TOKEN_IDLE_DAYS = 30
ENTRY_SELECT = """SELECT w.*, s.id AS s_id, s.title AS s_title, s.status AS s_status, s.rep_count AS s_rep_count,
    s.duration_seconds AS s_duration_seconds, s.input_type AS s_input_type
    FROM workout_entries w LEFT JOIN sessions s ON s.id=w.session_id AND s.owner_id=w.owner_id"""


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Conflict(Exception):
    """Request conflicts with stored state (HTTP 409)."""


def _is_unique_violation(error: BaseException) -> bool:
    return isinstance(error, sqlite3.IntegrityError) or type(error).__name__ in ("UniqueViolation", "IntegrityError")


def public_user(row) -> dict[str, Any]:
    return {"id": row["id"], "username": row["username"], "display_name": row["display_name"],
            "created_at": row["created_at"]}


class Storage:
    def __init__(self, root: Path | str):
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.videos = self.root / "videos"
        self.results = self.root / "results"
        self.temporary = self.root / "temporary"
        for directory in (self.videos, self.results, self.temporary):
            directory.mkdir(exist_ok=True)
        self.database = self.root / "motionlab.sqlite3"
        with self.connection() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS owners (
                    id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    owner_id TEXT NOT NULL REFERENCES owners(id),
                    kind TEXT NOT NULL CHECK(kind IN ('session', 'reference')),
                    title TEXT NOT NULL, exercise TEXT NOT NULL,
                    input_type TEXT NOT NULL, filename TEXT NOT NULL,
                    video_path TEXT NOT NULL, mime TEXT NOT NULL,
                    bytes INTEGER NOT NULL, duration_seconds REAL NOT NULL,
                    status TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0,
                    stage TEXT NOT NULL, created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL, rep_count INTEGER,
                    quality REAL, error TEXT, analysis_path TEXT,
                    generation INTEGER NOT NULL DEFAULT 0,
                    attempt_count INTEGER NOT NULL DEFAULT 0,
                    request_key TEXT,
                    UNIQUE(owner_id, kind, request_key)
                );
                CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner_id, kind, created_at);
                CREATE INDEX IF NOT EXISTS sessions_queue ON sessions(status, created_at);
                CREATE TABLE IF NOT EXISTS garbage (path TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS session_references (
                    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
                    reference_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS accounts (
                    id TEXT PRIMARY KEY,
                    owner_id TEXT UNIQUE NOT NULL REFERENCES owners(id),
                    username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL,
                    password_hash TEXT NOT NULL, created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS owner_tokens (
                    token_hash TEXT PRIMARY KEY,
                    owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL, last_used_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS owner_tokens_owner ON owner_tokens(owner_id);
                CREATE TABLE IF NOT EXISTS workout_entries (
                    id TEXT PRIMARY KEY,
                    owner_id TEXT NOT NULL REFERENCES owners(id),
                    date TEXT NOT NULL, exercise TEXT NOT NULL,
                    sets INTEGER NOT NULL, reps INTEGER NOT NULL,
                    weight_kg REAL, duration_minutes REAL, rpe REAL,
                    memo TEXT NOT NULL DEFAULT '',
                    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
                    source TEXT NOT NULL CHECK(source IN ('auto', 'manual', 'demo')),
                    metrics TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS workout_entries_owner_date ON workout_entries(owner_id, date);
                CREATE INDEX IF NOT EXISTS workout_entries_session ON workout_entries(session_id);
                CREATE TABLE IF NOT EXISTS training_video_links (
                    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
                    entry_id TEXT UNIQUE NOT NULL REFERENCES workout_entries(id) ON DELETE CASCADE);
                CREATE TABLE IF NOT EXISTS owner_aliases (
                    old_owner_id TEXT PRIMARY KEY,
                    owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            """)
            self._add_columns(db, "sessions", {"selection": "TEXT", "target": "TEXT", "plate_options": "TEXT", "analyzer": "TEXT", "pending_conversion": "INTEGER NOT NULL DEFAULT 0",
                                            "exercise_detection": "TEXT"})

    def _add_columns(self, db, table: str, columns: dict[str, str]) -> None:
        """Columns added after the first release (CREATE TABLE IF NOT EXISTS does not alter an existing table)."""
        existing = {row[1] for row in db.execute(f"PRAGMA table_info({table})").fetchall()}
        for name, kind in columns.items():
            if name not in existing:
                db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {kind}")

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        db = sqlite3.connect(self.database, timeout=15)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA busy_timeout=15000")
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def owner_for_token(self, token: str | None) -> str | None:
        if not token or len(token) > 128:
            return None
        digest = token_digest(token)
        with self.connection() as db:
            row = db.execute("SELECT id FROM owners WHERE token_hash=?", (digest,)).fetchone()
            if row:
                return row["id"]
            # Account logins: one row per signed-in browser, revocable on logout.
            row = db.execute("SELECT owner_id,last_used_at FROM owner_tokens WHERE token_hash=?", (digest,)).fetchone()
            if not row:
                return None
            now = datetime.now(timezone.utc)
            last = datetime.fromisoformat(row["last_used_at"])
            if now - last > timedelta(days=TOKEN_IDLE_DAYS):
                db.execute("DELETE FROM owner_tokens WHERE token_hash=?", (digest,))
                return None
            if now - last > timedelta(hours=1):
                db.execute("UPDATE owner_tokens SET last_used_at=? WHERE token_hash=?", (now.isoformat(), digest))
            return row["owner_id"]

    def resolve_owner(self, owner: str) -> str | None:
        """Owner id carried by an upload ticket or media link; follows a login merge (anonymous -> account)."""
        with self.connection() as db:
            if db.execute("SELECT 1 FROM owners WHERE id=?", (owner,)).fetchone():
                return owner
            row = db.execute("SELECT owner_id FROM owner_aliases WHERE old_owner_id=?", (owner,)).fetchone()
        return row["owner_id"] if row else None

    def create_owner(self) -> tuple[str, str]:
        owner_id, token = str(uuid.uuid4()), secrets.token_urlsafe(32)
        with self.connection() as db:
            db.execute("INSERT INTO owners VALUES (?, ?, ?)", (owner_id, token_digest(token), utc_now()))
        return owner_id, token

    # Accounts -----------------------------------------------------------------
    def _issue_token(self, db, owner: str) -> str:
        token, now = secrets.token_urlsafe(32), utc_now()
        db.execute("INSERT INTO owner_tokens(token_hash,owner_id,created_at,last_used_at) VALUES (?,?,?,?)",
                   (token_digest(token), owner, now, now))
        return token

    def account_for_owner(self, owner: str) -> dict[str, Any] | None:
        with self.connection() as db:
            row = db.execute("SELECT * FROM accounts WHERE owner_id=?", (owner,)).fetchone()
        return public_user(row) if row else None

    def account_by_username(self, username: str) -> dict[str, Any] | None:
        with self.connection() as db:
            row = db.execute("SELECT * FROM accounts WHERE username=?", (username,)).fetchone()
        return dict(row) if row else None

    def signup(self, owner: str, username: str, display_name: str, password_hash: str) -> tuple[dict[str, Any], str]:
        """Turn the current (anonymous) owner into an account; its records stay. Rotates the cookie token."""
        try:
            with self.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT 1 FROM accounts WHERE owner_id=?", (owner,)).fetchone():
                    raise Conflict("이미 로그인되어 있습니다.")
                if db.execute("SELECT 1 FROM accounts WHERE username=?", (username,)).fetchone():
                    raise Conflict("이미 사용 중인 아이디입니다.")
                account_id = str(uuid.uuid4())
                db.execute("""INSERT INTO accounts(id,owner_id,username,display_name,password_hash,created_at)
                    VALUES (?,?,?,?,?,?)""", (account_id, owner, username, display_name, password_hash, utc_now()))
                # The anonymous cookie stops working; account browsers use owner_tokens only.
                db.execute("UPDATE owners SET token_hash=? WHERE id=?", (token_digest(secrets.token_urlsafe(32)), owner))
                token = self._issue_token(db, owner)
                row = db.execute("SELECT * FROM accounts WHERE id=?", (account_id,)).fetchone()
        except Conflict:
            raise
        except Exception as error:
            if _is_unique_violation(error):
                raise Conflict("이미 사용 중인 아이디입니다.") from error
            raise
        return public_user(row), token

    def set_password(self, username: str, password_hash: str) -> None:
        """Password reset: every browser signed in with the old password is signed out."""
        with self.connection() as db:
            db.execute("UPDATE accounts SET password_hash=? WHERE username=?", (password_hash, username))
            db.execute("DELETE FROM owner_tokens WHERE owner_id=(SELECT owner_id FROM accounts WHERE username=?)",
                       (username,))

    def upgrade_password_hash(self, account_id: str, password_hash: str) -> None:
        """Same password, stronger hash settings (after a good login); browsers stay signed in."""
        with self.connection() as db:
            db.execute("UPDATE accounts SET password_hash=? WHERE id=?", (password_hash, account_id))

    def login(self, account_owner: str, previous_owner: str | None, previous_token: str | None,
              max_sessions: int = 20, max_workouts: int = 3000) -> tuple[str, int]:
        """Issue a token for the account; adopt records of a previous anonymous owner.

        The merge is all-or-nothing: if the account would go over its own storage limits, the login
        is refused (Conflict) and the browser stays anonymous with its records untouched."""
        merged = 0
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            adopt = bool(previous_owner and previous_owner != account_owner and not db.execute(
                "SELECT 1 FROM accounts WHERE owner_id=?", (previous_owner,)).fetchone())
            if adopt:
                for table, limit, label in (("sessions", max_sessions, "분석 영상"),
                                            ("workout_entries", max_workouts, "운동 기록")):
                    moving = db.execute(f"SELECT COUNT(*) FROM {table} WHERE owner_id=?", (previous_owner,)).fetchone()[0]
                    have = db.execute(f"SELECT COUNT(*) FROM {table} WHERE owner_id=?", (account_owner,)).fetchone()[0]
                    if moving and have + moving > limit:
                        raise Conflict(f"이 브라우저의 {label} {moving}개를 계정(현재 {have}개)으로 옮기면 보관 한도 "
                                       f"{limit}개를 넘습니다. 이 브라우저나 계정의 기록을 정리한 뒤 다시 로그인해 주세요.")
            if previous_token:
                db.execute("DELETE FROM owner_tokens WHERE token_hash=?", (token_digest(previous_token),))
            if adopt:
                db.execute("""UPDATE sessions SET request_key=NULL WHERE owner_id=? AND request_key IS NOT NULL
                    AND EXISTS (SELECT 1 FROM sessions other WHERE other.owner_id=? AND other.kind=sessions.kind
                    AND other.request_key=sessions.request_key)""", (previous_owner, account_owner))
                merged += db.execute("UPDATE sessions SET owner_id=? WHERE owner_id=?",
                                     (account_owner, previous_owner)).rowcount
                merged += db.execute("UPDATE workout_entries SET owner_id=? WHERE owner_id=?",
                                     (account_owner, previous_owner)).rowcount
                # Upload tickets / media links issued to the anonymous owner (<=15 min) keep working.
                db.execute("DELETE FROM owner_aliases WHERE created_at<?",
                           ((datetime.now(timezone.utc) - timedelta(days=1)).isoformat(),))
                db.execute("UPDATE owner_aliases SET owner_id=? WHERE owner_id=?", (account_owner, previous_owner))
                db.execute("""INSERT INTO owner_aliases(old_owner_id,owner_id,created_at) VALUES (?,?,?)
                    ON CONFLICT(old_owner_id) DO UPDATE SET owner_id=excluded.owner_id""",
                    (previous_owner, account_owner, utc_now()))
                db.execute("DELETE FROM owner_tokens WHERE owner_id=?", (previous_owner,))
                db.execute("DELETE FROM owners WHERE id=?", (previous_owner,))
            token = self._issue_token(db, account_owner)
        return token, merged

    def revoke_token(self, token: str | None) -> None:
        if token and len(token) <= 128:
            with self.connection() as db:
                db.execute("DELETE FROM owner_tokens WHERE token_hash=?", (token_digest(token),))

    # Workout log --------------------------------------------------------------
    def _entry(self, db, owner: str, entry_id: str) -> dict[str, Any] | None:
        row = db.execute(ENTRY_SELECT + " WHERE w.id=? AND w.owner_id=?", (entry_id, owner)).fetchone()
        return dict(row) if row else None

    def _check_session_link(self, db, owner: str, session_id: str, exercise: str) -> None:
        row = db.execute("SELECT exercise,status FROM sessions WHERE id=? AND owner_id=? AND kind='session'",
                         (session_id, owner)).fetchone()
        if row is None:
            raise LookupError("연결할 분석 기록을 찾을 수 없습니다.")
        if row["status"] != "completed":
            raise ValueError("분석이 완료된 기록만 연결할 수 있습니다.")
        if row["exercise"] != exercise:
            raise ValueError("같은 운동 종목의 분석 기록만 연결할 수 있습니다.")

    def list_workouts(self, owner: str, first: str, last: str) -> list[dict[str, Any]]:
        with self.connection() as db:
            rows = db.execute(ENTRY_SELECT + """ WHERE w.owner_id=? AND w.date>=? AND w.date<=?
                ORDER BY w.date DESC, w.created_at DESC""", (owner, first, last)).fetchall()
        return [public_entry(dict(row)) for row in rows]

    def workout_days(self, owner: str) -> list[date]:
        with self.connection() as db:
            rows = db.execute("SELECT DISTINCT date FROM workout_entries WHERE owner_id=?", (owner,)).fetchall()
        return [date.fromisoformat(row["date"]) for row in rows]

    def create_workout(self, owner: str, fields: dict[str, Any], source: str = "manual",
                       metrics: dict[str, Any] | None = None, max_entries: int = 3000) -> dict[str, Any]:
        entry_id, now = str(uuid.uuid4()), utc_now()
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT COUNT(*) FROM workout_entries WHERE owner_id=?", (owner,)).fetchone()[0] >= max_entries:
                raise Conflict(f"운동 기록은 최대 {max_entries}개까지 저장할 수 있습니다.")
            if fields.get("session_id"):
                self._check_session_link(db, owner, fields["session_id"], fields["exercise"])
            db.execute("""INSERT INTO workout_entries(id,owner_id,date,exercise,sets,reps,weight_kg,duration_minutes,
                rpe,memo,session_id,source,metrics,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (entry_id, owner, fields["date"], fields["exercise"], fields["sets"], fields["reps"],
                 fields.get("weight_kg"), fields.get("duration_minutes"), fields.get("rpe"), fields.get("memo", ""),
                 fields.get("session_id"), source, json.dumps(metrics) if metrics else None, now, now))
            row = self._entry(db, owner, entry_id)
        return public_entry(row)

    def update_workout(self, owner: str, entry_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._entry(db, owner, entry_id)
            if row is None:
                raise LookupError("운동 기록을 찾을 수 없습니다.")
            if row["source"] == "auto":
                for key in ("date", "exercise", "reps", "session_id"):
                    if key in fields and fields[key] != row[key]:
                        raise ValueError("자동 기록의 날짜·종목·반복 수·연결 영상은 분석 결과로 정해집니다.")
                    fields.pop(key, None)
            merged = {**row, **fields}
            if merged["session_id"] and ("session_id" in fields or "exercise" in fields):
                self._check_session_link(db, owner, merged["session_id"], merged["exercise"])
            if fields:
                columns = ", ".join(f"{key}=?" for key in fields)  # keys come from the validated whitelist
                db.execute(f"UPDATE workout_entries SET {columns}, updated_at=? WHERE id=? AND owner_id=?",
                           (*fields.values(), utc_now(), entry_id, owner))
            row = self._entry(db, owner, entry_id)
        return public_entry(row)

    def delete_workout(self, owner: str, entry_id: str) -> bool:
        with self.connection() as db:
            return db.execute("DELETE FROM workout_entries WHERE id=? AND owner_id=?",
                              (entry_id, owner)).rowcount == 1

    def replace_demo(self, owner: str, entries: list[dict[str, Any]]) -> int:
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM workout_entries WHERE owner_id=? AND source='demo'", (owner,))
            for entry in entries:
                now = utc_now()
                db.execute("""INSERT INTO workout_entries(id,owner_id,date,exercise,sets,reps,weight_kg,
                    duration_minutes,rpe,memo,session_id,source,metrics,created_at,updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,NULL,'demo',?,?,?)""",
                    (str(uuid.uuid4()), owner, entry["date"], entry["exercise"], entry["sets"], entry["reps"],
                     entry["weight_kg"], entry["duration_minutes"], entry["rpe"], entry["memo"],
                     json.dumps(entry["metrics"]), now, now))
        return len(entries)

    def clear_demo(self, owner: str) -> int:
        with self.connection() as db:
            return db.execute("DELETE FROM workout_entries WHERE owner_id=? AND source='demo'", (owner,)).rowcount

    def _upsert_auto_entry(self, db, session: dict[str, Any], analysis: dict[str, Any]) -> None:
        """One auto entry per analysed session; user edits (sets/weight/rpe/memo/time) survive re-analysis."""
        try:
            metrics = metrics_from_analysis(analysis, session["exercise"])
        except Exception:  # odd analysis payloads must not block completion
            metrics = {}
        if hasattr(self, "database"):
            linked = db.execute("SELECT entry_id FROM training_video_links WHERE session_id=?", (session["id"],)).fetchone()
            if linked:
                db.execute("UPDATE workout_entries SET metrics=?, updated_at=? WHERE id=? AND owner_id=?",
                           (json.dumps(metrics), utc_now(), linked["entry_id"], session["owner_id"]))
                return
        reps = max(0, min(500, int(analysis.get("rep_count") or 0)))
        day, now = seoul_date(session["created_at"]), utc_now()
        existing = db.execute("SELECT id FROM workout_entries WHERE session_id=? AND source='auto' AND owner_id=?",
                              (session["id"], session["owner_id"])).fetchone()
        if existing:
            db.execute("""UPDATE workout_entries SET date=?,exercise=?,reps=?,metrics=?,updated_at=? WHERE id=?""",
                       (day, session["exercise"], reps, json.dumps(metrics) if metrics else None, now, existing["id"]))
        else:
            load_kg = ((analysis.get("plate") or {}).get("options") or {}).get("load_kg")
            if not isinstance(load_kg, (int, float)) or not 0 < load_kg <= 1000:
                load_kg = None
            db.execute("""INSERT INTO workout_entries(id,owner_id,date,exercise,sets,reps,weight_kg,duration_minutes,
                rpe,memo,session_id,source,metrics,created_at,updated_at)
                VALUES (?,?,?,?,1,?,?,NULL,NULL,'',?,'auto',?,?,?)""",
                (str(uuid.uuid4()), session["owner_id"], day, session["exercise"], reps, load_kg, session["id"],
                 json.dumps(metrics) if metrics else None, now, now))

    def backfill_auto_entries(self) -> int:
        """One-time: auto workout entries for analyses completed before the workout log existed.

        Runs once per database (app_meta marker), so an auto entry the user deleted later is not
        recreated on the next restart. Missing analysis JSON falls back to rep_count/quality only."""
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT 1 FROM app_meta WHERE key='auto_entries_backfilled'").fetchone():
                return 0
            rows = [dict(row) for row in db.execute("""SELECT * FROM sessions s WHERE s.kind='session'
                AND s.status='completed' AND NOT EXISTS (SELECT 1 FROM workout_entries w
                WHERE w.session_id=s.id AND w.source='auto') ORDER BY s.created_at""").fetchall()]
            for row in rows:
                try:
                    analysis = self.analysis(row)
                except (OSError, ValueError):
                    analysis = None
                if not isinstance(analysis, dict):
                    analysis = {"rep_count": row["rep_count"], "valid_frame_ratio": row["quality"]}
                self._upsert_auto_entry(db, row, analysis)
            db.execute("INSERT OR IGNORE INTO app_meta(key,value) VALUES ('auto_entries_backfilled',?)", (utc_now(),))
        return len(rows)

    def list_sessions(self, owner: str, kind: str = "session") -> list[dict[str, Any]]:
        with self.connection() as db:
            return [dict(row) for row in db.execute(
                "SELECT * FROM sessions WHERE owner_id=? AND kind=? ORDER BY created_at DESC",
                (owner, kind))]

    def get(self, session_id: str, owner: str, kind: str = "session") -> dict[str, Any] | None:
        with self.connection() as db:
            row = db.execute("SELECT * FROM sessions WHERE id=? AND owner_id=? AND kind=?",
                             (session_id, owner, kind)).fetchone()
        return dict(row) if row else None

    def find_request(self, owner: str, kind: str, key: str | None) -> dict[str, Any] | None:
        if not key:
            return None
        with self.connection() as db:
            row = db.execute("SELECT * FROM sessions WHERE owner_id=? AND kind=? AND request_key=?",
                             (owner, kind, key)).fetchone()
        return dict(row) if row else None

    def reference_for_session(self, session_id: str, owner: str) -> str | None:
        link = self.reference_link(session_id, owner)
        return link["id"] if link else None

    def reference_link(self, session_id: str, owner: str) -> dict[str, Any] | None:
        """Linked comparison record: an uploaded reference or another own session."""
        with self.connection() as db:
            row = db.execute("""SELECT e.* FROM session_references r
                JOIN sessions s ON s.id=r.session_id JOIN sessions e ON e.id=r.reference_id
                WHERE s.id=? AND s.owner_id=? AND e.owner_id=?""", (session_id,owner,owner)).fetchone()
        return dict(row) if row else None

    def link_reference(self, session_id: str, reference_id: str | None, owner: str) -> None:
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            session = db.execute("SELECT * FROM sessions WHERE id=? AND owner_id=? AND kind='session'",
                                 (session_id,owner)).fetchone()
            if session is None:
                raise LookupError("운동 기록을 찾을 수 없습니다.")
            if reference_id is not None:
                if reference_id == session_id:
                    raise ValueError("같은 기록끼리는 비교할 수 없습니다. 다른 기록을 선택해 주세요.")
                # An uploaded reference, or another own session (compare my own records).
                reference = db.execute("SELECT * FROM sessions WHERE id=? AND owner_id=?",
                                       (reference_id,owner)).fetchone()
                if reference is None:
                    raise LookupError("비교할 영상을 찾을 수 없습니다.")
                # 'auto' (종목 자동 인식 waiting): the later one follows the other's exercise when it is analysed.
                if "auto" not in (reference["exercise"], session["exercise"]) and reference["exercise"] != session["exercise"]:
                    raise ValueError("같은 운동 종목의 영상만 비교할 수 있습니다.")
                # A finished reference without one complete repetition has nothing to compare against (and used to blank
                # the user's own posture table). Still-running references are allowed: the report explains it if they end at 0.
                if reference["status"] == "completed" and not reference["rep_count"]:
                    raise ValueError("이 영상에서는 완료 반복을 찾지 못해 비교 기준으로 쓸 수 없습니다. 다른 영상을 골라 주세요.")
                db.execute("""INSERT INTO session_references(session_id,reference_id) VALUES (?,?)
                    ON CONFLICT(session_id) DO UPDATE SET reference_id=excluded.reference_id""", (session_id,reference_id))
            else:
                db.execute("DELETE FROM session_references WHERE session_id=?", (session_id,))

    def owner_running(self, owner: str) -> bool:
        """True when one of the owner's records is being analysed on this server (not by their PC helper)."""
        with self.connection() as db:
            row = db.execute("""SELECT 1 FROM sessions WHERE owner_id=? AND status='processing'
                AND (analyzer IS NULL OR analyzer!='local') LIMIT 1""", (owner,)).fetchone()
        return row is not None

    def owner_usage(self, owner: str) -> tuple[int, int]:
        with self.connection() as db:
            row = db.execute("SELECT COUNT(*) AS count, COALESCE(SUM(bytes),0) AS bytes FROM sessions WHERE owner_id=?",
                             (owner,)).fetchone()
        return row["count"], row["bytes"]

    def create_session(self, *, owner: str, kind: str, title: str, exercise: str,
                       input_type: str, filename: str, temporary_path: Path, mime: str,
                       size: int, duration: float, request_key: str | None,
                       max_sessions: int = 20, plate_options: dict | None = None, pending_conversion: bool = False) -> dict[str, Any]:
        session_id = str(uuid.uuid4())
        target = self.videos / f"{session_id}{temporary_path.suffix}"
        now = utc_now()
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            self.lock_upload(db, owner)
            if request_key:
                old = db.execute("SELECT * FROM sessions WHERE owner_id=? AND kind=? AND request_key=?",
                                 (owner, kind, request_key)).fetchone()
                if old:
                    temporary_path.unlink(missing_ok=True)
                    return dict(old)
            count = db.execute("SELECT COUNT(*) FROM sessions WHERE owner_id=?", (owner,)).fetchone()[0]
            if count >= max_sessions:
                raise ValueError(f"보관 한도 {max_sessions}개에 도달했습니다. 기존 기록을 삭제해 주세요.")
            total = db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
            if total >= int(os.getenv("MAX_TOTAL_SESSIONS", "100")):
                raise ValueError("시연 서버의 전체 보관 한도에 도달했습니다. 운영자에게 문의해 주세요.")
            os.replace(temporary_path, target)
            try:
                db.execute("""INSERT INTO sessions
                    (id,owner_id,kind,title,exercise,input_type,filename,video_path,mime,bytes,
                     duration_seconds,status,progress,stage,created_at,updated_at,request_key,plate_options,analyzer)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (session_id,owner,kind,title,exercise,input_type,filename,str(target),mime,size,
                     duration,"queued",0,"분석 대기",now,now,request_key,
                     json.dumps(plate_options) if plate_options else None, None))
            except BaseException:
                target.unlink(missing_ok=True)
                raise
            if pending_conversion:
                db.execute("UPDATE sessions SET pending_conversion=1,stage='영상 변환 대기' WHERE id=?", (session_id,))
            row = db.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
        return dict(row)

    def finish_conversion(self, session_id, generation, converted: Path, metadata) -> dict | None:
        """Publish a converted file only for the current job; the original remains until commit."""
        converted = self.safe_path(converted)
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute("SELECT * FROM sessions WHERE id=? AND generation=? AND status='processing'",(session_id,generation)).fetchone()
            if row is None:
                converted.unlink(missing_ok=True)
                return None
            db.execute("UPDATE sessions SET video_path=?,mime='video/mp4',bytes=?,duration_seconds=?,pending_conversion=0,stage='영상 변환 완료',updated_at=? WHERE id=?",
                (str(converted),converted.stat().st_size,metadata['duration'],utc_now(),session_id))
            db.execute('INSERT OR IGNORE INTO garbage VALUES (?)',(row['video_path'],))
            return dict(db.execute('SELECT * FROM sessions WHERE id=?',(session_id,)).fetchone())

    def lock_upload(self, db, owner: str) -> None:
        # SQLite BEGIN IMMEDIATE already serializes quota/idempotency checks.
        pass

    def recover_interrupted(self) -> None:
        with self.connection() as db:
            db.execute("""UPDATE sessions SET status='queued', stage='서버 재시작 후 분석 대기', analyzer=NULL,
                progress=0, generation=generation+1, updated_at=? WHERE status='processing'""", (utc_now(),))

    def claim_next(self) -> dict[str, Any] | None:
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM sessions WHERE status='queued' ORDER BY created_at LIMIT 1").fetchone()
            if not row:
                return None
            db.execute("""UPDATE sessions SET status='processing', stage='분석 시작',
                attempt_count=attempt_count+1, updated_at=? WHERE id=? AND status='queued'""",
                (utc_now(), row["id"]))
            result = dict(row)
            result["status"] = "processing"
            return result

    def requeue_stale_local(self, max_age_s: float = 0) -> int:
        """Records left waiting for the removed 내 PC 분석 도우미 (analyzer='local') go to the server queue (run at startup).
        The analyzer column stays for old rows."""
        cutoff = (datetime.now(timezone.utc) - timedelta(seconds=max_age_s)).isoformat()  # same format as utc_now()
        with self.connection() as db:
            return db.execute("""UPDATE sessions SET status='queued',stage='내 PC 분석 응답 없음 · 서버 분석 대기',analyzer=NULL,
                generation=generation+1,progress=0,updated_at=? WHERE analyzer='local' AND status='processing' AND updated_at<?""",
                (utc_now(), cutoff)).rowcount

    def is_current(self, session_id: str, generation: int) -> bool:
        with self.connection() as db:
            return db.execute("SELECT 1 FROM sessions WHERE id=? AND generation=? AND status='processing'",
                              (session_id, generation)).fetchone() is not None

    def progress(self, session_id: str, generation: int, value: float, stage: str) -> None:
        with self.connection() as db:
            db.execute("""UPDATE sessions SET progress=?,stage=?,updated_at=?
                WHERE id=? AND generation=? AND status='processing'""",
                (max(0, min(99, value)), stage[:200], utc_now(), session_id, generation))

    def complete(self, session_id: str, generation: int, analysis: dict[str, Any]) -> bool:
        path = self.results / f"{session_id}.{generation}.json"
        path.write_text(json.dumps(analysis, ensure_ascii=False, allow_nan=False), encoding="utf-8")
        with self.connection() as db:
            previous = db.execute("SELECT analysis_path FROM sessions WHERE id=?", (session_id,)).fetchone()
            result = db.execute("""UPDATE sessions SET status='completed',progress=100,stage='분석 완료',
                error=NULL,rep_count=?,quality=?,duration_seconds=?,analysis_path=?,updated_at=?
                WHERE id=? AND generation=? AND status='processing'""",
                (analysis["rep_count"],analysis.get("valid_frame_ratio"),analysis["duration_seconds"],
                 str(path),utc_now(),session_id,generation))
            accepted = result.rowcount == 1
            if not accepted:
                db.execute("INSERT OR IGNORE INTO garbage VALUES (?)", (str(path),))
            else:
                # Retry / plate re-analysis: the replaced result file is no longer referenced.
                if previous and previous["analysis_path"] and previous["analysis_path"] != str(path):
                    db.execute("INSERT OR IGNORE INTO garbage VALUES (?)", (previous["analysis_path"],))
                session = db.execute("SELECT id,owner_id,kind,exercise,created_at FROM sessions WHERE id=?",
                                     (session_id,)).fetchone()
                if session and session["kind"] == "session":
                    self._upsert_auto_entry(db, dict(session), analysis)
        return accepted

    def await_selection(self, session_id: str, generation: int, selection: dict[str, Any]) -> bool:
        """Several people are visible: stop before the analysis and wait for the user to pick the exerciser."""
        with self.connection() as db:
            result = db.execute("""UPDATE sessions SET status='needs_selection',stage='운동자 선택 필요',progress=0,
                selection=?,updated_at=? WHERE id=? AND generation=? AND status='processing'""",
                (json.dumps(selection, ensure_ascii=False, allow_nan=False), utc_now(), session_id, generation))
        return result.rowcount == 1

    def choose_target(self, session_id: str, owner: str, candidate: int, kind: str = "session") -> dict[str, Any] | None:
        """Store the picked person and queue the analysis again. None when the record does not exist."""
        with self.connection() as db:
            row = db.execute("SELECT status,selection FROM sessions WHERE id=? AND owner_id=? AND kind=?",
                             (session_id, owner, kind)).fetchone()
            if row is None:
                return None
            if row["status"] != "needs_selection" or not row["selection"]:
                raise Conflict("운동자를 고를 단계가 아닙니다.")
            selection = json.loads(row["selection"])
            if not 0 <= candidate < len(selection["candidates"]):
                raise ValueError("선택한 사람이 후보에 없습니다.")
            target = {"candidate": candidate, "time": selection["time"], "box": selection["candidates"][candidate]["box"]}
            db.execute("""UPDATE sessions SET status='queued',stage='운동자 선택 완료 · 분석 대기',progress=0,error=NULL,analyzer=NULL,
                target=?,generation=generation+1,updated_at=? WHERE id=? AND status='needs_selection'""",
                (json.dumps(target), utc_now(), session_id))
        return self.get(session_id, owner, kind)

    def fail(self, session_id: str, generation: int, error: str) -> None:
        with self.connection() as db:
            db.execute("""UPDATE sessions SET status='failed',stage='분석 실패',error=?,updated_at=?
                WHERE id=? AND generation=? AND status='processing'""",
                (error[:1000],utc_now(),session_id,generation))

    def cancel(self, session_id: str, owner: str, kind: str = "session") -> dict[str, Any] | None:
        with self.connection() as db:
            db.execute("""UPDATE sessions SET status='cancelled',stage='분석 취소',generation=generation+1,
                updated_at=? WHERE id=? AND owner_id=? AND kind=? AND status IN ('queued','processing','needs_selection')""",
                (utc_now(),session_id,owner,kind))
        return self.get(session_id, owner, kind)

    def retry(self, session_id: str, owner: str, kind: str = "session") -> dict[str, Any] | None:
        with self.connection() as db:
            # a retry forgets the chosen person, so a wrong pick can be corrected (the scan asks again)
            db.execute("""UPDATE sessions SET status='queued',stage='재분석 대기',generation=generation+1,analyzer=NULL,
                progress=0,error=NULL,target=NULL,selection=NULL,updated_at=? WHERE id=? AND owner_id=? AND kind=?
                AND status IN ('failed','cancelled')""", (utc_now(),session_id,owner,kind))
        return self.get(session_id, owner, kind)

    def linked_exercise(self, record_id: str) -> str | None:
        """The decided exercise of the record compared with this one (either direction), or None."""
        with self.connection() as db:
            row = db.execute("""SELECT s.exercise FROM session_references l JOIN sessions s
                ON s.id = CASE WHEN l.session_id=? THEN l.reference_id ELSE l.session_id END
                WHERE (l.session_id=? OR l.reference_id=?) AND s.exercise!='auto' LIMIT 1""",
                (record_id, record_id, record_id)).fetchone()
        return row["exercise"] if row else None

    def set_exercise(self, session_id: str, generation: int, exercise: str, detection: dict[str, Any]) -> bool:
        """Store the automatically recognised exercise of the running job (종목 자동 인식)."""
        with self.connection() as db:
            return db.execute("""UPDATE sessions SET exercise=?,exercise_detection=?,updated_at=?
                WHERE id=? AND generation=? AND status='processing'""",
                (exercise, json.dumps(detection, ensure_ascii=False, allow_nan=False), utc_now(), session_id, generation)).rowcount == 1

    def change_exercise(self, session_id: str, owner: str, kind: str, exercise: str) -> dict[str, Any] | None:
        """Owner-chosen exercise for a finished record (e.g. a wrong automatic guess): analysed again with it. None while
        the record is still being analysed. Only this explicit request re-analyses (no automatic overwrite)."""
        with self.connection() as db:
            changed = db.execute("""UPDATE sessions SET exercise=?,exercise_detection=NULL,status='queued',
                stage='종목 변경 · 재분석 대기',generation=generation+1,analyzer=NULL,progress=0,error=NULL,updated_at=?
                WHERE id=? AND owner_id=? AND kind=? AND status IN ('completed','failed','cancelled')""",
                (exercise, utc_now(), session_id, owner, kind)).rowcount
        return self.get(session_id, owner, kind) if changed else None

    def reanalyze_plate(self, session_id: str, owner: str, kind: str, options: dict[str, Any]) -> dict[str, Any] | None:
        """Owner-requested re-analysis with corrected plate settings (team "다시 계산").

        Keeps the chosen exerciser. The previous result file stays on disk until the new
        generation completes; only an explicit request reaches here (no automatic overwrite)."""
        with self.connection() as db:
            changed = db.execute("""UPDATE sessions SET status='queued',stage='원판 설정 변경 · 재분석 대기',generation=generation+1,analyzer=NULL,
                progress=0,error=NULL,plate_options=?,updated_at=? WHERE id=? AND owner_id=? AND kind=?
                AND plate_options IS NOT NULL AND status IN ('completed','failed','cancelled')""",
                (json.dumps(options), utc_now(), session_id, owner, kind)).rowcount
        return self.get(session_id, owner, kind) if changed else None

    def analysis(self, row: dict[str, Any]) -> dict[str, Any] | None:
        if row["status"] != "completed" or not row.get("analysis_path"):
            return None
        path = self.safe_path(row["analysis_path"])
        if not path.is_file():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def safe_path(self, value: str | Path) -> Path:
        path = Path(value).resolve()
        if not path.is_relative_to(self.root):
            raise ValueError("저장 경로가 허용 범위를 벗어났습니다.")
        return path

    def delete(self, session_id: str, owner: str, kind: str = "session") -> bool:
        with self.connection() as db:
            row = db.execute("SELECT * FROM sessions WHERE id=? AND owner_id=? AND kind=?",
                             (session_id,owner,kind)).fetchone()
            if not row:
                return False
            for path in (row["video_path"],row["analysis_path"]):
                if path:
                    db.execute("INSERT OR IGNORE INTO garbage VALUES (?)", (path,))
            db.execute("DELETE FROM workout_entries WHERE session_id=? AND source='auto'", (session_id,))
            db.execute("UPDATE workout_entries SET session_id=NULL,updated_at=? WHERE session_id=?",
                       (utc_now(),session_id))
            db.execute("DELETE FROM sessions WHERE id=?", (session_id,))
        self.sweep_garbage()
        return True

    def sweep_garbage(self) -> None:
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            for row in db.execute("SELECT path FROM garbage").fetchall():
                try:
                    self.safe_path(row["path"]).unlink(missing_ok=True)
                    db.execute("DELETE FROM garbage WHERE path=?", (row["path"],))
                except (OSError, ValueError):
                    pass
