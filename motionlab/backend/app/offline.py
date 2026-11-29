"""완전 오프라인판 (scripts/run_offline.py, MotionLabOffline.exe): one process on 127.0.0.1 serves the exported web
app (Next.js static export, NEXT_PUBLIC_OFFLINE=1) and the same API as the server, with data on this PC.

* Same origin for the page, /api, /ws/live and /media, so no Next proxy, tunnel, proxy token or direct upload.
* Guards that the Next proxy and Vercel gave the hosted site: Host must be this loopback address (DNS rebinding),
  state-changing /api requests must come from this origin (proxyGuard.crossSiteWrite), security headers on pages.
* GET /version returns the exported build id so UpdateNotice works after the EXE is replaced.
* No sign-up or login: every /api request runs as one fixed local user "이 PC" (local_owner_token), so records,
  stats and training — which need an account online — work without an account screen. /api/auth/{signup,login,
  logout} answer 404. The token lives in <data>/.offline-owner and never reaches the browser.
"""
from __future__ import annotations

import secrets
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

BUILD_FILE = "offline-build.txt"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
OWNER_FILE = ".offline-owner"
LOCAL_USERNAME, LOCAL_NAME = "local", "이 PC"
CLOSED_AUTH = {"/api/auth/signup", "/api/auth/login", "/api/auth/logout"}
SECURITY_HEADERS = {
    "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
}


def allowed_hosts(port: int) -> set[str]:
    return {f"127.0.0.1:{port}", f"localhost:{port}"}


def cross_site_write(method: str, headers, origins: set[str]) -> bool:
    """Same rule as src/lib/proxyGuard.ts: a state-changing request must be same-origin."""
    if method.upper() in SAFE_METHODS:
        return False
    site = headers.get("sec-fetch-site")
    if site and site not in ("same-origin", "none"):
        return True
    origin = headers.get("origin")
    return bool(origin) and origin.rstrip("/") not in origins


def local_owner_token(store) -> str:
    """The token of the single local user. First start: adopt the oldest existing account (data made by an earlier
    build that still had sign-up), otherwise create owner + account "이 PC" with an unusable password."""
    from .storage import token_digest, utc_now
    path = store.root / OWNER_FILE
    if path.is_file():
        token = path.read_text(encoding="utf-8").strip()
        if store.owner_for_token(token) and store.account_for_owner(store.owner_for_token(token)):
            return token
    token = secrets.token_urlsafe(32)
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT owner_id FROM accounts ORDER BY created_at LIMIT 1").fetchone()
        if row:
            owner = row["owner_id"]
            db.execute("UPDATE owners SET token_hash=? WHERE id=?", (token_digest(token), owner))
        else:
            import uuid
            owner = str(uuid.uuid4())
            db.execute("INSERT INTO owners VALUES (?, ?, ?)", (owner, token_digest(token), utc_now()))
            db.execute("""INSERT INTO accounts(id,owner_id,username,display_name,password_hash,created_at)
                VALUES (?,?,?,?,?,?)""", (str(uuid.uuid4()), owner, LOCAL_USERNAME, LOCAL_NAME, "!offline-no-login", utc_now()))
    path.write_text(token, encoding="utf-8")
    return token


def create_offline_app(web_dir: Path | str, port: int, data_dir: Path | str | None = None, *, start_worker: bool = True) -> FastAPI:
    from .main import create_app

    web = Path(web_dir)
    if not (web / "index.html").is_file():
        raise FileNotFoundError(f"오프라인 화면 파일이 없습니다: {web} (scripts/build_offline.py로 만듭니다)")
    build_file = web / BUILD_FILE
    build = build_file.read_text(encoding="utf-8").strip() if build_file.is_file() else "dev"
    hosts = allowed_hosts(port)
    origins = {f"http://{host}" for host in hosts}
    app = create_app(data_dir, start_worker=start_worker)
    app.state.offline = True
    from .main import COOKIE_NAME
    owner_cookie = f"{COOKIE_NAME}={local_owner_token(app.state.storage)}".encode()

    @app.middleware("http")
    async def offline_guard(request: Request, call_next):
        if request.headers.get("host", "").lower() not in hosts:
            return JSONResponse({"detail": "허용되지 않은 주소입니다."}, 403)
        if request.url.path.startswith(("/api/", "/ws/")) and cross_site_write(request.method, request.headers, origins):
            return JSONResponse({"detail": "다른 사이트에서 보낸 요청은 처리하지 않습니다."}, 403)
        if request.url.path.startswith('/api/auth/') and request.url.path != '/api/auth/me':
            return JSONResponse({"detail": "오프라인판에는 회원가입·로그인이 없습니다. 기록은 이 PC에 바로 저장됩니다."}, 404)
        if request.url.path.startswith("/api/"):  # always the local user, whatever cookie the browser has
            request.scope["headers"] = [(k, v) for k, v in request.scope["headers"] if k != b"cookie"] + [(b"cookie", owner_cookie)]
        response = await call_next(request)
        if not request.url.path.startswith(("/api/", "/media/")):
            for name, value in SECURITY_HEADERS.items():
                response.headers.setdefault(name, value)
            if request.url.path in ("/", "/index.html", "/version"):
                response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/version", include_in_schema=False)
    def version():
        return {"build": build}

    app.mount("/", StaticFiles(directory=web, html=True), name="web")  # last: API routes above win
    return app
