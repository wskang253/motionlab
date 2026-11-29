"""Supabase PostgreSQL implementation of the local Storage contract.

Only the Python service connects to this private schema. No database credentials
or unrestricted table API are exposed to the browser. One inference worker per
deployment is supported by the demo; queue claims also use row locks.
"""
from __future__ import annotations

import os
import re
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from .storage import Storage, utc_now


class Record(dict):
    def __getitem__(self, key):
        if isinstance(key, int):
            return tuple(self.values())[key]
        return super().__getitem__(key)


class Cursor:
    def __init__(self, cursor):
        self.cursor = cursor

    @property
    def rowcount(self):
        return self.cursor.rowcount

    def fetchone(self):
        row = self.cursor.fetchone()
        return Record(row) if row is not None else None

    def fetchall(self):
        return [Record(row) for row in self.cursor.fetchall()]

    def __iter__(self):
        return iter(self.fetchall())


class Connection:
    def __init__(self, connection):
        self.db = connection

    def execute(self, sql, params=()):
        statement = sql.strip()
        if statement.upper().startswith("PRAGMA") or statement.upper() == "BEGIN IMMEDIATE":
            return Cursor(self.db.execute("SELECT 1"))
        ignore = bool(re.search(r"INSERT\s+OR\s+IGNORE", statement, re.I))
        if ignore:
            statement = re.sub(r"INSERT\s+OR\s+IGNORE", "INSERT", statement, flags=re.I)
            statement = statement.rstrip(";") + " ON CONFLICT DO NOTHING"
        # The SQL is static application code; values always remain parameters.
        statement = statement.replace("?", "%s")
        return Cursor(self.db.execute(statement, params))

    def executescript(self, script):
        for statement in script.split(";"):
            if statement.strip():
                self.execute(statement)


class PostgresStorage(Storage):
    def __init__(self, root: Path | str, database_url: str | None = None):
        self.database_url = database_url or os.getenv("DATABASE_URL", "")
        if not self.database_url:
            raise RuntimeError("STORAGE_MODE=supabase에는 DATABASE_URL이 필요합니다.")
        import psycopg
        with psycopg.connect(self.database_url, connect_timeout=10) as db:
            db.execute("CREATE SCHEMA IF NOT EXISTS motionlab")
            db.execute("REVOKE ALL ON SCHEMA motionlab FROM PUBLIC")
        super().__init__(root)
        with self.connection() as db:
            db.execute("REVOKE ALL ON ALL TABLES IN SCHEMA motionlab FROM PUBLIC")

    def _add_columns(self, db, table: str, columns: dict[str, str]) -> None:
        for name, kind in columns.items():
            db.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {name} {kind}")

    @contextmanager
    def connection(self) -> Iterator[Connection]:
        import psycopg
        from psycopg.rows import dict_row
        with psycopg.connect(self.database_url, row_factory=dict_row, connect_timeout=10) as db:
            db.execute("SET search_path TO motionlab, pg_catalog")
            yield Connection(db)

    def claim_next(self):
        with self.connection() as db:
            row = db.execute("""SELECT * FROM sessions WHERE status='queued'
                ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED""").fetchone()
            if row is None:
                return None
            db.execute("""UPDATE sessions SET status='processing', stage='분석 시작',
                attempt_count=attempt_count+1,updated_at=? WHERE id=?""", (utc_now(),row["id"]))
            result=dict(row)
            result["status"]="processing"
            return result

    def lock_upload(self, db, owner: str) -> None:
        # Transaction-scoped global lock covers both per-owner and demo-wide quota.
        db.execute("SELECT pg_advisory_xact_lock(718213940)")
