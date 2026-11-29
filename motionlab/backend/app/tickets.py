"""Short-lived single-use connection tickets and scoped video links."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
from pathlib import Path
from typing import Any


class Tickets:
    def __init__(self, key_path: Path):
        if not key_path.exists():
            key_path.write_bytes(secrets.token_bytes(32))
        self.key = key_path.read_bytes()
        self.items: dict[str, tuple[float, str, dict[str, Any]]] = {}
        self.lock = threading.Lock()

    def issue(self, purpose: str, payload: dict[str, Any], ttl: int) -> str:
        with self.lock:
            now = time.time()
            self.items = {k: v for k, v in self.items.items() if v[0] > now}
            if len(self.items) >= 2000:
                raise ValueError("연결 요청이 많습니다. 잠시 후 다시 시도해 주세요.")
            token = secrets.token_urlsafe(32)
            self.items[token] = (now + ttl, purpose, payload)
            return token

    def consume(self, token: str, purpose: str) -> dict[str, Any] | None:
        with self.lock:
            value = self.items.pop(token, None)
        if not value or value[0] < time.time() or value[1] != purpose:
            return None
        return value[2]

    def media_token(self, owner: str, session_id: str, kind: str, ttl: int = 900) -> str:
        content = json.dumps({"owner": owner, "id": session_id, "kind": kind,
                              "exp": int(time.time()) + ttl}, separators=(",", ":")).encode()
        encoded = base64.urlsafe_b64encode(content).decode().rstrip("=")
        signature = hmac.new(self.key, encoded.encode(), hashlib.sha256).hexdigest()
        return f"{encoded}.{signature}"

    def read_media(self, token: str) -> dict[str, Any] | None:
        try:
            encoded, signature = token.split(".", 1)
            expected = hmac.new(self.key, encoded.encode(), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(expected, signature):
                return None
            content = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
            if content["exp"] < time.time() or content["kind"] not in ("session", "reference"):
                return None
            return content
        except (ValueError, KeyError, TypeError):
            return None
