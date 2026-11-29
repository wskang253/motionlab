"""Account credentials: scrypt password hashes, input rules and login throttling.

Accounts are optional. A browser starts as an anonymous owner (opaque cookie);
signing up turns that owner into an account so earlier analyses stay attached.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import threading
import time
from collections import deque

# OWASP scrypt minimum, low-memory variant (N=2^14, r=8, p=5 ~ N=2^17, p=1): 16 MiB per hash,
# about 0.9 s on the demo PC. Stored hashes carry their own settings, so older ones still verify.
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2 ** 14, 8, 5
SCRYPT_MAXMEM = 64 * 1024 * 1024
# At most two hashes at once so a burst of signups/logins cannot starve the analysis worker.
HASH_SLOTS = threading.BoundedSemaphore(2)
USERNAME = re.compile(r"^[a-z0-9_.-]{3,32}$")
CONTROL = re.compile(r"[\x00-\x1f\x7f]")
LOGIN_FAILED = "아이디 또는 비밀번호가 올바르지 않습니다."


def _b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


def hash_password(password: str, *, n: int = SCRYPT_N, r: int = SCRYPT_R, p: int = SCRYPT_P) -> str:
    salt = secrets.token_bytes(16)
    with HASH_SLOTS:
        digest = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=32, maxmem=SCRYPT_MAXMEM)
    return f"scrypt${n}${r}${p}${_b64(salt)}${_b64(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt, expected = stored.split("$")
        if scheme != "scrypt":
            return False
        expected_raw = base64.b64decode(expected)
        with HASH_SLOTS:
            digest = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r), p=int(p),
                                    dklen=len(expected_raw), maxmem=SCRYPT_MAXMEM)
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest, expected_raw)


def needs_rehash(stored: str) -> bool:
    """True for hashes made with weaker settings than the current ones (re-hash after a good login)."""
    try:
        scheme, n, r, p, *_ = stored.split("$")
        return scheme != "scrypt" or int(n) * int(r) * int(p) < SCRYPT_N * SCRYPT_R * SCRYPT_P
    except ValueError:
        return True


# Verified for unknown usernames so both paths cost one scrypt evaluation.
DUMMY_HASH = hash_password(secrets.token_urlsafe(16))


def clean_username(value) -> str:
    if not isinstance(value, str):
        raise ValueError("아이디를 입력해 주세요.")
    username = value.strip().lower()
    if not USERNAME.match(username):
        raise ValueError("아이디는 3~32자의 영문 소문자, 숫자, _ . - 만 사용할 수 있습니다.")
    return username


def clean_password(value) -> str:
    if not isinstance(value, str) or not 8 <= len(value) <= 128:
        raise ValueError("비밀번호는 8~128자로 입력해 주세요.")
    return value


def clean_display_name(value, username: str) -> str:
    if value is None:
        return username
    if not isinstance(value, str):
        raise ValueError("이름 형식이 올바르지 않습니다.")
    name = value.strip()
    if len(name) > 40 or CONTROL.search(name):
        raise ValueError("이름은 40자 이하로 입력해 주세요.")
    return name or username


class LoginThrottle:
    """In-memory failure windows (single API process; resets on restart).

    Each attempt is counted *before* the password check (reserve under the lock), so parallel
    guesses cannot all slip past the limit; a correct password removes its own reservation.
    - per username+client: `limit` attempts per window;
    - per username (any client): once `username_limit` is reached, only clients that have not
      failed for that username may still try, so an attacker cannot lock the owner out;
    - per client (any username): `client_limit`, slowing password spraying from one address.
    """

    def __init__(self, limit: int = 5, window: float = 600, username_limit: int = 20, client_limit: int = 30):
        self.limit, self.window, self.username_limit, self.client_limit = limit, window, username_limit, client_limit
        self.failures: dict[tuple[str, ...], deque[float]] = {}
        self.lock = threading.Lock()

    def _recent(self, key, now):
        queue = self.failures.get(key)
        if queue is None:
            return 0
        while queue and queue[0] <= now - self.window:
            queue.popleft()
        if not queue:
            self.failures.pop(key, None)
            return 0
        return len(queue)

    def _keys(self, username: str, client: str):
        # Tagged keys: a raw login name can never collide with a client key.
        return ("user+client", username, client), ("user", username), ("client", client)

    def attempt(self, username: str, client: str) -> float | None:
        """Reserve one attempt; None means blocked. Pass the result to succeeded() on a good login."""
        now = time.monotonic()
        with self.lock:
            if len(self.failures) > 10000:
                for key in list(self.failures):
                    self._recent(key, now)
            own, shared, spray = (self._recent(key, now) for key in self._keys(username, client))
            if own >= self.limit or spray >= self.client_limit or (shared >= self.username_limit and own > 0):
                return None
            for key in self._keys(username, client):
                self.failures.setdefault(key, deque()).append(now)
            return now

    def succeeded(self, username: str, client: str, stamp: float) -> None:
        with self.lock:
            self.failures.pop(self._keys(username, client)[0], None)
            for key in self._keys(username, client)[1:]:
                queue = self.failures.get(key)
                if queue is not None:
                    try:
                        queue.remove(stamp)
                    except ValueError:
                        pass
                    if not queue:
                        self.failures.pop(key, None)
