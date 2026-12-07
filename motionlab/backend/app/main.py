"""MotionLab FastAPI service: durable uploads, private records, real RTMPose."""

from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import json
import logging
import os
import secrets
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError

from .accounts import (DUMMY_HASH, LOGIN_FAILED, USERNAME, LoginThrottle, clean_display_name, clean_password,
                       clean_username, hash_password, needs_rehash, verify_password)
from .errors import public_message
from .inference import env_int
from .version import APP_VERSION
from .media import (MAX_DURATION_SECONDS, MAX_FRAME_PIXELS, MAX_RAW_UPLOAD_BYTES, MAX_UPLOAD_BYTES, MIME_TYPES, RAW_TYPES,
                    convert_video, needs_conversion, require_converter, stream_video, validate_video)
from .schemas import ApiKeyBody, ExerciseChange, ExerciseChoice, FeedbackGoal, PlateOptions, Exercise, FrameRequest, InputType, Reference, ReferenceLink, Session, TargetChoice, TicketRequest, UploadTicketRequest
from .storage import Conflict, Storage, public_user
from .tickets import Tickets
from .workouts import clean_entry, compute_stats, date_range, demo_entries, seoul_today

log = logging.getLogger("motionlab")
COOKIE_NAME = "motionlab_owner"
DEFAULT_DATA = Path(__file__).resolve().parents[1] / "data"
MAX_BODY_BYTES = MAX_RAW_UPLOAD_BYTES + 1024 * 1024
# Live webcam: person detector on every n-th frame, the tracked joint box in between (see inference.PersonTracker).
LIVE_DETECT_EVERY = env_int("MOTIONLAB_LIVE_DETECT_EVERY", 2, 1, 10)
LIVE_LOST_SECONDS = 3.0  # the chosen exerciser unseen this long: choose again by the start pose
CANCEL_CHECK_SECONDS = .25  # a running analysis notices a cancel (or retry) within this time
PROGRESS_WRITE_SECONDS = .5  # progress is written at most this often within one stage


class BodyLimitExceeded(Exception):
    pass


class RequestSizeLimit:
    """Apply the bound while ASGI receives data, including chunked multipart."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in ("POST", "PUT", "PATCH"):
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        content_length = headers.get(b"content-length", b"")
        try:
            oversized = bool(content_length) and int(content_length) > MAX_BODY_BYTES
        except ValueError:
            oversized = True
        if oversized:
            return await JSONResponse({"detail": "요청 크기가 300MB 업로드 한도를 초과했습니다."}, 413)(scope, receive, send)
        received = 0
        response_started = False

        async def bounded_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > MAX_BODY_BYTES:
                raise BodyLimitExceeded()
            return message

        async def tracked_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, bounded_receive, tracked_send)
        except BodyLimitExceeded:
            if not response_started:
                await JSONResponse({"detail": "요청 크기가 300MB 업로드 한도를 초과했습니다."}, 413)(scope, receive, send)


def _engine():
    from .inference import get_engine
    return get_engine()




def _json_fields(row: dict[str, Any]) -> dict[str, Any]:
    return {**row, **{key: json.loads(row[key]) if row.get(key) else None for key in ("plate_options", "exercise_detection")}}


def _public_session(row: dict[str, Any]) -> dict[str, Any]:
    return Session.model_validate(_json_fields(row)).model_dump()


def _public_reference(row: dict[str, Any]) -> dict[str, Any]:
    return Reference.model_validate(_json_fields(row)).model_dump()


def create_app(data_dir: Path | str | None = None, *, start_worker: bool = True) -> FastAPI:
    storage_mode = os.getenv("STORAGE_MODE", "local")
    storage_type = Storage
    if storage_mode == "supabase":
        from .postgres_storage import PostgresStorage
        storage_type = PostgresStorage
    elif storage_mode != "local":
        raise RuntimeError("STORAGE_MODE must be local or supabase")
    store = storage_type(data_dir or os.getenv("MOTIONLAB_DATA_DIR", str(DEFAULT_DATA)))
    tickets = Tickets(store.root / ".signing-key")
    allowed_origins = [origin.strip().rstrip("/") for origin in os.getenv(
        "FRONTEND_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",") if origin.strip()]
    public_base = os.getenv("BACKEND_PUBLIC_URL", "").rstrip("/")

    async def process_job(job: dict[str, Any], progress, cancelled) -> None:
        """Analyse one claimed job. Without a chosen person the first seconds are scanned first: two or more comparable
        people stop the job in 'needs_selection' until the owner picks the exerciser (POST .../target)."""
        from .analysis import analyze_video
        from .selection import scan_people
        session_id, generation = job["id"], job["generation"]
        path = store.safe_path(job["video_path"])
        if job.get('pending_conversion'):
            progress(0, '영상을 재생 가능한 MP4로 변환하고 있습니다.')
            converted = None
            try:
                converted = await asyncio.to_thread(convert_video, path, cancelled)
                metadata = await asyncio.to_thread(validate_video, converted)
                prepared = await asyncio.to_thread(store.finish_conversion, session_id, generation, converted, metadata)
                if prepared is None:
                    return
                job, path = prepared, store.safe_path(prepared['video_path'])
            except BaseException:
                if converted is not None:
                    converted.unlink(missing_ok=True)
                raise
        target = json.loads(job["target"]) if job.get("target") else None
        if target is None:
            progress(1, "영상에 여러 사람이 있는지 확인하고 있습니다.")
            selection = await asyncio.to_thread(scan_people, path, _engine(), cancelled)
            if cancelled():
                return
            if selection is not None:
                if not cancelled():
                    await asyncio.to_thread(store.await_selection, session_id, generation, selection)
                return
        reuse: dict[str, Any] = {}  # the recognition's poses for the first seconds, taken over by the analysis (PosePrefix)
        if job["exercise"] == "auto":  # 종목 자동 인식, checked against the compared record's decided exercise (RV-10)
            from .analysis import RecognitionFailed, RecognitionUnavailable, detect_exercise, with_linked
            linked = await asyncio.to_thread(store.linked_exercise, session_id)
            kept: list = []
            missing = False
            try:
                own = {**await asyncio.to_thread(detect_exercise, path, progress, cancelled, target=target, keep=kept),
                       "source": "model"}
            except (RecognitionFailed, RecognitionUnavailable) as error:
                # Too few frames of the person, or no recognition model: the compared record's exercise is used, as before.
                # Any other error (unreadable video, a model file failing its check) fails the analysis with its own message.
                if not linked:
                    raise
                own, missing = None, isinstance(error, RecognitionUnavailable)
            detection = with_linked(own, linked, unavailable=missing)
            reuse = {"prefix": kept[0]} if kept else {}
            if cancelled() or not await asyncio.to_thread(store.set_exercise, session_id, generation, detection["exercise"], detection):
                return
            job = {**job, "exercise": detection["exercise"]}
        options = json.loads(job["plate_options"]) if job.get("plate_options") else None
        if options:
            from .plate import analyze_plate_video
            result = await asyncio.to_thread(analyze_plate_video, path, job["exercise"], options, progress, cancelled, target=target,
                                             **reuse)
        else:
            result = await asyncio.to_thread(analyze_video, path, job["exercise"], progress, cancelled, target=target, **reuse)
        if not cancelled():
            await asyncio.to_thread(store.complete, session_id, generation, result)

    async def queue_cycle(app: FastAPI):
        while not app.state.stopping:
            if app.state.execution_lock.locked():
                await asyncio.sleep(0.2)
                continue
            async with app.state.execution_lock:
                job = await asyncio.to_thread(store.claim_next)
                app.state.worker_healthy = True
                app.state.worker_last_tick = time.time()
                if job:
                    session_id, generation = job["id"], job["generation"]
                    # The analyses report every frame; the database is read and written at most every CANCEL_CHECK_SECONDS /
                    # PROGRESS_WRITE_SECONDS (a new stage is written at once). 2026-12-07: about 6.5 ms a frame before.
                    seen = {"checked": float("-inf"), "cancelled": False, "written": float("-inf"), "stage": None}

                    def cancelled():
                        if app.state.stopping:
                            return True
                        now = time.monotonic()
                        if not seen["cancelled"] and now - seen["checked"] >= CANCEL_CHECK_SECONDS:
                            seen["checked"], seen["cancelled"] = now, not store.is_current(session_id, generation)
                        return seen["cancelled"]

                    def progress(value: float, stage: str):
                        now = time.monotonic()
                        if stage == seen["stage"] and now - seen["written"] < PROGRESS_WRITE_SECONDS:
                            return
                        seen["written"], seen["stage"] = now, stage
                        store.progress(session_id, generation, float(value), stage)
                        app.state.worker_last_progress = time.time()

                    began = time.monotonic()
                    log.info("Analysis %s started (%s, %s)", session_id, job.get("exercise"), job.get("input_type") or "upload")
                    try:
                        await app.state.process_job(job, progress, cancelled)
                        log.info("Analysis %s step ended after %.1f s", session_id, time.monotonic() - began)  # done, waiting or cancelled
                    except asyncio.CancelledError:
                        raise
                    except Exception as error:
                        if not cancelled():
                            log.warning("Analysis failed for %s: %s", session_id, error)
                            await asyncio.to_thread(store.fail, session_id, generation,
                                                    public_message(error, "분석 처리 중 오류가 발생했습니다."))
            await asyncio.to_thread(store.sweep_garbage)
            await asyncio.sleep(0.15 if job else 0.5)

    async def queue_worker(app: FastAPI):
        failures = 0
        while not app.state.stopping:
            try:
                if failures:
                    await asyncio.to_thread(store.recover_interrupted)
                await queue_cycle(app)
            except asyncio.CancelledError:
                raise
            except Exception:
                app.state.worker_healthy = False
                failures += 1
                log.exception('Analysis queue interrupted; retrying safely')
                await asyncio.sleep(min(30, 2 ** min(failures - 1, 5)))

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.stopping = False
        app.state.execution_lock = asyncio.Lock()
        # 내 PC 분석 도우미 was removed (2026-11-08): records still waiting for a helper go to the server queue once.
        await asyncio.to_thread(store.requeue_stale_local, 0)
        app.state.worker_task = None
        if start_worker:
            await asyncio.to_thread(store.recover_interrupted)
            try:
                filled = await asyncio.to_thread(store.backfill_auto_entries)
                if filled:
                    log.info("Created %d workout log entries for earlier analyses", filled)
            except Exception as error:
                log.warning("Workout log backfill failed: %s", error)
            try:
                await asyncio.to_thread(_engine().ensure_loaded)
            except Exception as error:
                log.warning("Model warmup failed: %s", error)
            app.state.worker_task = asyncio.create_task(queue_worker(app))
        yield
        app.state.stopping = True
        await asyncio.to_thread(app.state.feedback.close)
        if app.state.worker_task:
            try:
                await asyncio.wait_for(app.state.worker_task, timeout=5)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                app.state.worker_task.cancel()

    app = FastAPI(title="MotionLab API", version=APP_VERSION, lifespan=lifespan)
    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        if request.url.path == '/api/ai-key':
            return JSONResponse({'detail': 'API 키 입력 형식을 확인해 주세요.'}, status_code=422)
        return await request_validation_exception_handler(request, error)
    app.state.storage = store
    from .plate_vendor.llm_feedback.service import FeedbackService
    # Team GPT feedback (Codex report-3). Key: OPENAI_API_KEY or PLATE_OPENAI_KEY_FILE; never sent to the browser.
    feedback = FeedbackService(store.root / "feedback", monthly_budget=float(os.getenv("PLATE_FEEDBACK_MONTHLY_USD", "1")))
    app.state.feedback = feedback
    app.state.worker_healthy = True
    app.state.worker_last_tick = None
    app.state.worker_last_progress = None
    app.state.worker_task = None
    app.state.queue_worker = queue_worker
    app.state.process_job = process_job  # tests drive one job without the background worker
    app.state.tickets = tickets
    app.state.today = seoul_today  # tests replace this to fix "today" (Asia/Seoul date)
    app.state.login_throttle = LoginThrottle()
    app.state.execution_lock = asyncio.Lock()
    app.state.stopping = False

    @app.middleware("http")
    async def local_owner(request: Request, call_next):
        path = request.url.path
        proxy_token = os.getenv("INFERENCE_PROXY_TOKEN", "")
        if proxy_token and path.startswith("/api/") and path not in ("/api/health", "/api/uploads/direct"):
            if not secrets.compare_digest(request.headers.get("x-proxy-token", ""), proxy_token):
                return JSONResponse({"detail": "허용되지 않은 API 연결입니다."}, 401)
        needs_owner = path.startswith("/api/") and path not in ("/api/health", "/api/uploads/direct")
        new_token = None
        if needs_owner:
            owner = await asyncio.to_thread(store.owner_for_token, request.cookies.get(COOKIE_NAME))
            if not owner:
                owner, new_token = await asyncio.to_thread(store.create_owner)
            request.state.owner = owner
        response = await call_next(request)
        # Auth routes rotate the cookie by setting request.state.set_token; it wins over a fresh owner.
        cookie_token = getattr(request.state, "set_token", None) or new_token
        if cookie_token:
            secure = (os.getenv("COOKIE_SECURE", "").lower() == "true" or request.url.scheme == "https"
                      or bool(proxy_token and request.headers.get("x-forwarded-proto") == "https"))
            response.set_cookie(COOKIE_NAME, cookie_token, max_age=60 * 60 * 24 * 30, httponly=True,
                                secure=secure, samesite="lax", path="/")
        if path.startswith("/api/"):
            response.headers["Cache-Control"] = "private, no-store"
        return response

    app.add_middleware(RequestSizeLimit)
    from .upload_guard import UploadGuard
    app.add_middleware(UploadGuard, store=store, tickets=tickets, max_bytes=MAX_RAW_UPLOAD_BYTES)
    app.add_middleware(CORSMiddleware, allow_origins=allowed_origins, allow_credentials=True,
                       allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                       allow_headers=["Content-Type", "Authorization", "Idempotency-Key", "Range"],
                       expose_headers=["Content-Range", "Accept-Ranges", "Content-Disposition"])

    def require_record(session_id: str, owner: str, kind: str = "session") -> dict[str, Any]:
        row = store.get(session_id, owner, kind)
        if row is None:
            raise HTTPException(404, "기록을 찾을 수 없습니다.")
        return row

    def selection_of(row: dict[str, Any]) -> dict[str, Any]:
        """Candidates to choose from (only while the record waits for a choice) and the person chosen earlier."""
        waiting = row["status"] == "needs_selection" and row.get("selection")
        return {"selection": json.loads(row["selection"]) if waiting else None,
                "target": json.loads(row["target"]) if row.get("target") else None}

    def choose_target(record_id: str, body: TargetChoice, request: Request, kind: str) -> dict[str, Any]:
        try:
            row = store.choose_target(record_id, request.state.owner, body.candidate, kind)
        except Conflict as error:
            raise HTTPException(409, public_message(error)) from error
        except ValueError as error:
            raise HTTPException(400, public_message(error)) from error
        if row is None:
            raise HTTPException(404, "기록을 찾을 수 없습니다." if kind == "session" else "기준 영상을 찾을 수 없습니다.")
        return row

    def video_url(row: dict[str, Any], owner: str, request: Request) -> str:
        if public_base:
            token = tickets.media_token(owner, row["id"], row["kind"])
            return f"{public_base}/media/{token}"
        prefix = "references" if row["kind"] == "reference" else "sessions"
        return f"/api/{prefix}/{row['id']}/video"

    async def accept_upload(file: UploadFile, *, owner: str, kind: str, exercise: str,
                            input_type: str, title: str, request_key: str | None,
                            expected_bytes: int | None = None, expected_name: str | None = None, plate_options: dict | None = None):
        if request_key and len(request_key) > 128:
            raise HTTPException(400, "중복 방지 키가 너무 깁니다.")
        existing = store.find_request(owner, kind, request_key)
        if existing:
            await file.close()
            return existing
        filename = Path((file.filename or "video.mp4").replace("\\", "/")).name[:255]
        suffix = Path(filename).suffix.lower()
        if suffix not in RAW_TYPES:
            await file.close()
            raise HTTPException(415, "MP4·WebM·MOV 영상만 업로드할 수 있습니다.")
        if expected_name and Path(expected_name.replace("\\", "/")).name != filename:
            await file.close()
            raise HTTPException(400, "발급받은 업로드 권한의 파일명과 일치하지 않습니다.")
        path = store.temporary / f"{uuid.uuid4()}{suffix}"
        size, converted = 0, None
        try:
            with path.open("wb") as output:
                while chunk := await file.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_RAW_UPLOAD_BYTES:
                        raise HTTPException(413, f"영상은 {MAX_RAW_UPLOAD_BYTES // 1024 // 1024}MB 이하여야 합니다.")
                    output.write(chunk)
            if size == 0:
                raise HTTPException(400, "빈 파일은 분석할 수 없습니다.")
            if expected_bytes is not None and size != expected_bytes:
                raise HTTPException(400, "업로드한 파일 크기가 발급 정보와 일치하지 않습니다.")
            try:
                stored, mime = path, MIME_TYPES.get(suffix)
                pending = await asyncio.to_thread(needs_conversion, path, suffix, size)
                if pending:
                    require_converter()
                    # The bounded worker converts this durable raw file after the upload response.
                    metadata, mime = {'duration': 0.0}, RAW_TYPES[suffix]
                else:
                    metadata = await asyncio.to_thread(validate_video, stored)
                row = await asyncio.to_thread(store.create_session, owner=owner, kind=kind,
                    title=title.strip()[:120] or Path(filename).stem, exercise=exercise, input_type=input_type,
                    filename=filename, temporary_path=stored, mime=mime, size=size,
                    duration=metadata["duration"], request_key=request_key,
                    max_sessions=int(os.getenv("MAX_SESSIONS_PER_OWNER", "20")), plate_options=plate_options, pending_conversion=pending)
            except ValueError as error:
                raise HTTPException(400, public_message(error)) from error
            return row
        finally:
            await file.close()
            path.unlink(missing_ok=True)
            if converted is not None:
                converted.unlink(missing_ok=True)

    @app.get("/api/health")
    async def health(request: Request):
        try:
            engine = _engine()
            ready, status = bool(engine.ready), engine.status()
        except Exception as error:
            ready, status = False, f"포즈 엔진을 준비하지 못했습니다: {error}"
        from .plate import model_path
        busy = app.state.execution_lock.locked()
        # busy_mine: the running analysis belongs to the caller ("내 영상 분석 중" instead of "다른 분석 처리 중").
        # Read-only cookie lookup (health never creates an owner); only ever about the caller's own records.
        busy_mine = False
        if busy and (token := request.cookies.get(COOKIE_NAME)):
            owner = await asyncio.to_thread(store.owner_for_token, token)
            busy_mine = bool(owner) and await asyncio.to_thread(store.owner_running, owner)
        task = app.state.worker_task
        worker_alive = not start_worker or (task is not None and not task.done())
        healthy = worker_alive and app.state.worker_healthy
        return {"status": "ok" if healthy else "degraded", "worker_alive": worker_alive,
                "worker_healthy": healthy, "worker_last_progress": app.state.worker_last_progress,
                "worker_last_tick": app.state.worker_last_tick, "model_ready": ready, "model_status": status, "plate_ready": model_path().is_file(),
                "storage_mode": storage_mode, "version": APP_VERSION, "busy": busy, "busy_mine": busy_mine}

    @app.get("/api/config")
    async def config(request: Request):
        base = public_base or str(request.base_url).rstrip("/")
        websocket_base = base.replace("https://", "wss://").replace("http://", "ws://")
        return {"websocket_url": f"{websocket_base}/ws/live", "max_upload_bytes": MAX_RAW_UPLOAD_BYTES, "max_stored_bytes": MAX_UPLOAD_BYTES,
                "max_duration_seconds": MAX_DURATION_SECONDS, "direct_upload": bool(public_base),
                "storage_mode": storage_mode, "supported_formats": ["video/mp4", "video/webm"]}

    @app.get("/api/sessions")
    async def sessions(request: Request):
        return {"sessions": [_public_session(row) for row in store.list_sessions(request.state.owner)]}

    def parse_plate_options(raw: str | None):
        if raw is None:
            return None
        try:
            return PlateOptions.model_validate_json(raw).model_dump()
        except (ValidationError, ValueError):
            raise HTTPException(422, "원판 지름은 50–1000 mm, 무게는 0 초과–1000 kg, 키는 50–250 cm 범위로 입력해 주세요.")

    @app.post("/api/sessions/upload", status_code=201)
    async def upload_session(request: Request, file: UploadFile = File(...), exercise: ExerciseChoice = Form(...),
                             title: str = Form(""), input_type: InputType = Form("upload"), plate_options: str | None = Form(None),
                             idempotency_key: str | None = Header(None)):
        row = await accept_upload(file, owner=request.state.owner, kind="session", exercise=exercise,
                                  input_type=input_type, title=title, request_key=idempotency_key, plate_options=parse_plate_options(plate_options))
        return {"session": _public_session(row)}

    @app.post("/api/uploads/ticket")
    async def upload_ticket(body: UploadTicketRequest, request: Request):
        if Path(body.filename).suffix.lower() not in RAW_TYPES:
            raise HTTPException(415, "MP4·WebM·MOV 파일을 선택해 주세요.")
        existing = store.find_request(request.state.owner, body.kind, body.request_key)
        if not existing and store.owner_usage(request.state.owner)[0] >= int(os.getenv("MAX_SESSIONS_PER_OWNER", "20")):
            raise HTTPException(409, "보관 한도에 도달했습니다. 기존 기록을 삭제해 주세요.")
        token = tickets.issue("upload", {**body.model_dump(), "owner": request.state.owner}, 300)
        base = public_base or str(request.base_url).rstrip("/")
        return {"ticket": token, "upload_url": f"{base}/api/uploads/direct?ticket={token}", "expires_in": 300}

    @app.post("/api/uploads/direct", status_code=201)
    async def direct_upload(request: Request, ticket: str, file: UploadFile = File(...)):
        payload = getattr(request.state, "upload_payload", None)
        if payload is None:
            await file.close()
            raise HTTPException(401, "업로드 권한이 만료되었거나 이미 사용되었습니다. 다시 시도해 주세요.")
        # A login during the upload merges the anonymous owner into the account; follow that.
        owner = await asyncio.to_thread(store.resolve_owner, payload["owner"])
        if owner is None:
            await file.close()
            raise HTTPException(409, "로그인 상태가 바뀌어 업로드 권한이 만료되었습니다. 영상을 다시 올려 주세요.")
        row = await accept_upload(file, owner=owner, kind=payload["kind"],
            exercise=payload["exercise"], input_type=payload["input_type"], title=payload["title"],
            request_key=payload.get("request_key"), expected_bytes=payload["bytes"], expected_name=payload["filename"], plate_options=payload.get("plate_options"))
        return {"reference": _public_reference(row)} if payload["kind"] == "reference" else {"session": _public_session(row)}

    @app.get("/api/sessions/{session_id}")
    async def session_detail(session_id: str, request: Request):
        row = require_record(session_id, request.state.owner)
        return {"session": _public_session(row), "analysis": store.analysis(row),
                "video_url": video_url(row, request.state.owner, request), **selection_of(row),
                "reference_id": link["id"] if (link := store.reference_link(session_id, request.state.owner)) else None,
                "reference_kind": link["kind"] if link else None}

    @app.get("/api/sessions/{session_id}/reference-detail")
    async def linked_reference_detail(session_id: str, request: Request):
        require_record(session_id, request.state.owner)
        link = store.reference_link(session_id, request.state.owner)
        if link is None:
            raise HTTPException(404, "연결된 비교 영상이 없습니다.")
        record = _public_reference(link) if link["kind"] == "reference" else _public_session(link)
        return {"kind": link["kind"], "record": record, "analysis": store.analysis(link),
                "video_url": video_url(link, request.state.owner, request), **selection_of(link)}

    plate_cache: dict[tuple, Any] = {}
    app.state.plate_cache = plate_cache
    plate_locks: dict[tuple, threading.Lock] = {}
    plate_guard = threading.Lock()

    def plate_pair(session_id: str, owner: str, kind: str):
        """Saved analyses of a session and its linked same-exercise plate reference, computed once per generation.

        Both plate endpoints (and the feedback poll every 1.5 s) reuse the result instead of recomputing."""
        row = require_record(session_id, owner)
        analysis = store.analysis(row)
        if not analysis or not analysis.get("plate"):
            raise HTTPException(404, "원판 분석 결과가 없습니다.")
        link = store.reference_link(session_id, owner)
        ref = store.analysis(link) if link else None
        usable = bool(ref and ref.get("plate") and link["exercise"] == row["exercise"])
        key = (kind, session_id, row["generation"], link["id"] if usable else None, link["generation"] if usable else None)
        result = plate_cache.get(key)
        if result is None:
            # Single flight (VCK §5-4): the report and the feedback poll often arrive together; one computes, the other waits.
            with plate_guard:
                lock = plate_locks.setdefault(key, threading.Lock())
            with lock:
                result = plate_cache.get(key)
                if result is None:
                    from .plate_report import build_report, feedback_bundle
                    maker = build_report if kind == "report" else feedback_bundle
                    result = maker(row["exercise"], analysis, ref if usable else None)
                    with plate_guard:
                        if len(plate_cache) >= 32:
                            plate_cache.pop(next(iter(plate_cache)))
                        plate_cache[key] = result
            with plate_guard:
                plate_locks.pop(key, None)
        revision = hashlib.sha256(json.dumps(key[2:]).encode()).hexdigest()
        if kind == "report" and link and not usable and link.get("status") == "completed":
            # Linked and finished but not compared: another exercise (RV-10; review 2026-12-07, it used to read no_plate),
            # or no plate result (a joint fallback or an old joint record).
            issue = "exercise_mismatch" if link["exercise"] != row["exercise"] else "no_plate"
            result = {**result, "ref_issue": issue}
        return result, revision, link
    app.state.plate_pair = plate_pair

    @app.get("/api/sessions/{session_id}/plate-report")
    async def plate_report(session_id: str, request: Request):
        """Team template3 report data (findings, posture table, geometry) from saved analyses."""
        report, _, link = await asyncio.to_thread(plate_pair, session_id, request.state.owner, "report")
        return {"report": report, "reference_id": link["id"] if link else None}

    @app.get("/api/sessions/{session_id}/plate-feedback")
    async def plate_feedback(session_id: str, request: Request, goal: Literal["comparison", "consistency", "tempo"] = "comparison"):
        bundle, revision, _ = await asyncio.to_thread(plate_pair, session_id, request.state.owner, "feedback")
        return JSONResponse(await asyncio.to_thread(app.state.feedback.view, session_id, bundle, revision, goal),
                            headers={"Cache-Control": "no-store"})

    @app.post("/api/sessions/{session_id}/plate-feedback")
    async def create_plate_feedback(session_id: str, body: FeedbackGoal, request: Request):
        bundle, revision, _ = await asyncio.to_thread(plate_pair, session_id, request.state.owner, "feedback")
        return JSONResponse(await asyncio.to_thread(app.state.feedback.submit, session_id, bundle, revision, body.goal,
                                                    request.state.owner), headers={"Cache-Control": "no-store"})

    # AI 설명 API key (2026-12-01): the offline app lets the user type an OpenAI key next to the AI button. It is stored in
    # the PC's data folder (<data>/.openai-key, not the program or source folder), used before OPENAI_API_KEY /
    # PLATE_OPENAI_KEY_FILE, and never returned: the screens only see where it comes from and its
    # last four characters. Saving/removing is offline-only (a shared server must not take a visitor's key).
    from .plate_vendor.llm_feedback.provider import SAVED_KEY, delete_key, key_hint, key_source, load_key, save_key, saved_key_unreadable
    from .key_store import KeyProtectionError, legacy as key_legacy
    saved_key_path = store.root / SAVED_KEY

    def key_status():
        source = key_source(saved_key_path)
        result = {"source": source, "saved": saved_key_path.is_file(), "hint": key_hint(load_key(saved_key_path)) if source else None,
                "editable": bool(getattr(app.state, "offline", False))}
        if saved_key_unreadable(saved_key_path):
            result['warning'] = '저장된 API 키를 이 Windows 사용자에서 읽을 수 없어요. 키를 다시 입력해 주세요.'
        elif source == 'app' and key_legacy(saved_key_path):
            # Review 2026-12-07: an old plaintext key whose protection failed is still used (key_store.read).
            result['warning'] = '이전 방식으로 저장된 키를 보호 형식으로 바꾸지 못했어요. 키는 그대로 쓰고 다음에 다시 바꿔요. 계속 보이면 저장한 키를 삭제하고 다시 입력해 주세요.'
        return result

    def require_offline_key_edit():
        if not getattr(app.state, "offline", False):
            raise HTTPException(404, "API 키 입력은 이 PC에서 실행하는 오프라인판에서만 쓸 수 있어요.")

    @app.get("/api/ai-key")
    async def ai_key_status():
        return JSONResponse(await asyncio.to_thread(key_status), headers={"Cache-Control": "no-store"})

    @app.put("/api/ai-key")
    async def ai_key_save(body: ApiKeyBody):
        require_offline_key_edit()
        try:
            await asyncio.to_thread(save_key, saved_key_path, body.key)
        except KeyProtectionError:
            raise HTTPException(503, "Windows 키 보호를 사용할 수 없어 저장하지 못했어요. 기존 키는 보존됩니다.") from None
        except ValueError:
            raise HTTPException(400, "API 키 형식이 아니에요. 공백 없이 20자 이상인 OpenAI API 키를 붙여 넣어 주세요.") from None
        return JSONResponse(await asyncio.to_thread(key_status), headers={"Cache-Control": "no-store"})

    @app.delete("/api/ai-key")
    async def ai_key_delete():
        require_offline_key_edit()
        await asyncio.to_thread(delete_key, saved_key_path)
        return JSONResponse(await asyncio.to_thread(key_status), headers={"Cache-Control": "no-store"})

    async def change_plate_options(record_id: str, body: PlateOptions, request: Request, kind: str):
        row = require_record(record_id, request.state.owner, kind)
        if not row.get("plate_options"):
            raise HTTPException(400, "원판 분석으로 올린 영상만 원판 설정을 바꿔 다시 분석할 수 있습니다.")
        updated = await asyncio.to_thread(store.reanalyze_plate, record_id, request.state.owner, kind, body.model_dump())
        if updated is None:
            raise HTTPException(409, "분석 중인 영상은 설정을 바꿀 수 없습니다. 분석이 끝난 뒤 다시 시도해 주세요.")
        return updated

    async def change_exercise(record_id: str, body: ExerciseChange, request: Request, kind: str):
        require_record(record_id, request.state.owner, kind)
        updated = await asyncio.to_thread(store.change_exercise, record_id, request.state.owner, kind, body.exercise)
        if updated is None:
            raise HTTPException(409, "분석 중인 영상은 종목을 바꿀 수 없습니다. 분석이 끝난 뒤 다시 시도해 주세요.")
        return updated

    @app.post("/api/sessions/{session_id}/exercise")
    async def session_exercise(session_id: str, body: ExerciseChange, request: Request):
        return {"session": _public_session(await change_exercise(session_id, body, request, "session"))}

    @app.post("/api/references/{reference_id}/exercise")
    async def reference_exercise(reference_id: str, body: ExerciseChange, request: Request):
        return {"reference": _public_reference(await change_exercise(reference_id, body, request, "reference"))}

    @app.post("/api/sessions/{session_id}/plate-options")
    async def session_plate_options(session_id: str, body: PlateOptions, request: Request):
        return {"session": _public_session(await change_plate_options(session_id, body, request, "session"))}

    @app.post("/api/references/{reference_id}/plate-options")
    async def reference_plate_options(reference_id: str, body: PlateOptions, request: Request):
        return {"reference": _public_reference(await change_plate_options(reference_id, body, request, "reference"))}

    @app.post("/api/sessions/{session_id}/reference")
    async def link_reference(session_id: str, body: ReferenceLink, request: Request):
        try:
            await asyncio.to_thread(store.link_reference, session_id, body.reference_id, request.state.owner)
        except LookupError as error:
            raise HTTPException(404, public_message(error)) from error
        except ValueError as error:
            raise HTTPException(400, public_message(error)) from error
        return {"reference_id": body.reference_id}

    @app.post("/api/sessions/{session_id}/target")
    async def choose_session_target(session_id: str, body: TargetChoice, request: Request):
        return {"session": _public_session(choose_target(session_id, body, request, "session"))}

    @app.post("/api/sessions/{session_id}/retry")
    async def retry_session(session_id: str, request: Request):
        require_record(session_id, request.state.owner)
        return {"session": _public_session(store.retry(session_id, request.state.owner))}

    @app.post("/api/sessions/{session_id}/cancel")
    async def cancel_session(session_id: str, request: Request):
        require_record(session_id, request.state.owner)
        return {"session": _public_session(store.cancel(session_id, request.state.owner))}

    @app.delete("/api/sessions/{session_id}")
    async def delete_session(session_id: str, request: Request):
        if not store.delete(session_id, request.state.owner):
            raise HTTPException(404, "기록을 찾을 수 없습니다.")
        await asyncio.to_thread(app.state.feedback.forget, session_id)
        return {"ok": True}

    @app.get("/api/sessions/{session_id}/video")
    async def session_video(session_id: str, request: Request):
        row = require_record(session_id, request.state.owner)
        return stream_video(store.safe_path(row["video_path"]), row["mime"], request)

    @app.get("/media/{token}")
    async def signed_video(token: str, request: Request):
        payload = tickets.read_media(token)
        if payload is None:
            raise HTTPException(401, "영상 링크가 만료되었습니다. 기록을 다시 열어 주세요.")
        owner = await asyncio.to_thread(store.resolve_owner, payload["owner"])
        row = require_record(payload["id"], owner or "", payload["kind"])
        return stream_video(store.safe_path(row["video_path"]), row["mime"], request)

    @app.get("/api/references")
    async def references(request: Request):
        return {"references": [_public_reference(row) for row in store.list_sessions(request.state.owner, "reference")]}

    @app.post("/api/references", status_code=201)
    async def create_reference(request: Request, file: UploadFile = File(...), exercise: ExerciseChoice = Form(...),
                               title: str = Form("기준 동작"), idempotency_key: str | None = Header(None), plate_options: str | None = Form(None)):
        row = await accept_upload(file, owner=request.state.owner, kind="reference", exercise=exercise,
                                  input_type="upload", title=title, request_key=idempotency_key, plate_options=parse_plate_options(plate_options))
        return {"reference": _public_reference(row)}

    @app.get("/api/references/{reference_id}")
    async def reference_detail(reference_id: str, request: Request):
        row = require_record(reference_id, request.state.owner, "reference")
        return {"reference": _public_reference(row), "analysis": store.analysis(row),
                "video_url": video_url(row, request.state.owner, request), **selection_of(row)}

    @app.post("/api/references/{reference_id}/target")
    async def choose_reference_target(reference_id: str, body: TargetChoice, request: Request):
        return {"reference": _public_reference(choose_target(reference_id, body, request, "reference"))}

    @app.get("/api/references/{reference_id}/video")
    async def reference_video(reference_id: str, request: Request):
        row = require_record(reference_id, request.state.owner, "reference")
        return stream_video(store.safe_path(row["video_path"]), row["mime"], request)

    @app.post("/api/references/{reference_id}/retry")
    async def retry_reference(reference_id: str, request: Request):
        require_record(reference_id, request.state.owner, "reference")
        return {"reference": _public_reference(store.retry(reference_id, request.state.owner, "reference"))}

    @app.post("/api/references/{reference_id}/cancel")
    async def cancel_reference(reference_id: str, request: Request):
        require_record(reference_id, request.state.owner, "reference")
        return {"reference": _public_reference(store.cancel(reference_id, request.state.owner, "reference"))}

    @app.delete("/api/references/{reference_id}")
    async def delete_reference(reference_id: str, request: Request):
        if not store.delete(reference_id, request.state.owner, "reference"):
            raise HTTPException(404, "기준 영상을 찾을 수 없습니다.")
        return {"ok": True}

    async def json_object(request: Request, *, optional: bool = False) -> dict[str, Any]:
        raw = await request.body()
        if optional and not raw.strip():
            return {}
        # JSON only: a cross-site HTML form cannot send it without a CORS preflight (login CSRF guard).
        if not request.headers.get("content-type", "").lower().startswith("application/json"):
            raise HTTPException(415, "JSON 형식으로 요청해 주세요.")
        try:
            body = json.loads(raw)
        except (ValueError, UnicodeDecodeError) as error:
            raise HTTPException(400, "요청 형식이 올바르지 않습니다.") from error
        if not isinstance(body, dict):
            raise HTTPException(400, "요청 형식이 올바르지 않습니다.")
        return body

    def client_address(request: Request) -> str:
        """Visitor address for login throttling. x-forwarded-for is trusted only from our own Next proxy
        (proxy token checked by the middleware) or a loopback peer (local dev proxy); otherwise anyone
        could rotate it to dodge the limits."""
        peer = request.client.host if request.client else "unknown"
        if os.getenv("INFERENCE_PROXY_TOKEN", "") or peer in ("127.0.0.1", "::1", "localhost"):
            forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            return forwarded[:64] or peer
        return peer

    def require_account(request: Request) -> dict[str, Any]:
        user = store.account_for_owner(request.state.owner)
        if user is None:
            raise HTTPException(401, "로그인이 필요합니다.")
        return user

    @app.get("/api/auth/me")
    async def auth_me(request: Request):
        return {"user": await asyncio.to_thread(store.account_for_owner, request.state.owner)}

    @app.post("/api/auth/signup", status_code=201)
    async def auth_signup(request: Request):
        body = await json_object(request)
        if await asyncio.to_thread(store.account_for_owner, request.state.owner):
            raise HTTPException(409, "이미 로그인되어 있습니다.")
        try:
            username = clean_username(body.get("username"))
            password = clean_password(body.get("password"))
            display_name = clean_display_name(body.get("display_name"), username)
        except ValueError as error:
            raise HTTPException(400, public_message(error)) from error
        password_hash = await asyncio.to_thread(hash_password, password)
        try:
            user, token = await asyncio.to_thread(store.signup, request.state.owner, username, display_name, password_hash)
        except Conflict as error:
            raise HTTPException(409, public_message(error)) from error
        request.state.set_token = token
        return {"user": user}

    @app.post("/api/auth/login")
    async def auth_login(request: Request):
        body = await json_object(request)
        raw_username, password = body.get("username"), body.get("password")
        username = raw_username.strip().lower()[:64] if isinstance(raw_username, str) else ""
        client = client_address(request)
        throttle = app.state.login_throttle
        # Reserve before checking: parallel guesses are counted while still in flight.
        stamp = throttle.attempt(username, client)
        if stamp is None:
            raise HTTPException(429, "로그인 시도가 너무 많습니다. 10분 후 다시 시도해 주세요.")
        account = await asyncio.to_thread(store.account_by_username, username) if USERNAME.match(username) else None
        candidate = password if isinstance(password, str) and len(password) <= 128 else ""
        valid = await asyncio.to_thread(verify_password, candidate, account["password_hash"] if account else DUMMY_HASH)
        if not (valid and account and candidate):
            raise HTTPException(401, LOGIN_FAILED)
        throttle.succeeded(username, client, stamp)
        if needs_rehash(account["password_hash"]):
            await asyncio.to_thread(store.upgrade_password_hash, account["id"],
                                    await asyncio.to_thread(hash_password, candidate))
        try:
            token, merged = await asyncio.to_thread(
                store.login, account["owner_id"], request.state.owner, request.cookies.get(COOKIE_NAME),
                int(os.getenv("MAX_SESSIONS_PER_OWNER", "20")), int(os.getenv("MAX_WORKOUTS_PER_OWNER", "3000")))
        except Conflict as error:
            raise HTTPException(409, public_message(error)) from error
        request.state.set_token = token
        return {"user": public_user(account), "merged": merged}

    @app.post("/api/auth/logout")
    async def auth_logout(request: Request):
        if await asyncio.to_thread(store.account_for_owner, request.state.owner):
            await asyncio.to_thread(store.revoke_token, request.cookies.get(COOKIE_NAME))
            owner, token = await asyncio.to_thread(store.create_owner)
            request.state.owner, request.state.set_token = owner, token
        return {"ok": True}

    from .account_security import register_account_security
    register_account_security(app, store, json_object, client_address, require_account)

    @app.get("/api/workouts")
    async def workouts(request: Request, start: str | None = Query(None, alias="from"),
                       end: str | None = Query(None, alias="to")):
        require_account(request)
        try:
            first, last = date_range(start, end, app.state.today())
        except ValueError as error:
            raise HTTPException(400, public_message(error)) from error
        return {"entries": store.list_workouts(request.state.owner, first.isoformat(), last.isoformat())}

    @app.get("/api/workouts/stats")
    async def workout_stats(request: Request, start: str | None = Query(None, alias="from"),
                            end: str | None = Query(None, alias="to")):
        require_account(request)
        today = app.state.today()
        try:
            first, last = date_range(start, end, today)
        except ValueError as error:
            raise HTTPException(400, public_message(error)) from error
        entries = store.list_workouts(request.state.owner, first.isoformat(), last.isoformat())
        return compute_stats(entries, first, last, today, store.workout_days(request.state.owner))

    @app.post("/api/workouts/demo", status_code=201)
    async def seed_workout_demo(request: Request):
        user = require_account(request)
        weeks = (await json_object(request, optional=True)).get("weeks", 8)
        if isinstance(weeks, bool) or not isinstance(weeks, int) or not 4 <= weeks <= 12:
            raise HTTPException(400, "더미 데이터 기간은 4~12주 사이여야 합니다.")
        entries = demo_entries(user["id"], weeks, app.state.today())
        return {"created": await asyncio.to_thread(store.replace_demo, request.state.owner, entries)}

    @app.delete("/api/workouts/demo")
    async def clear_workout_demo(request: Request):
        require_account(request)
        return {"deleted": await asyncio.to_thread(store.clear_demo, request.state.owner)}

    @app.post("/api/workouts", status_code=201)
    async def create_workout(request: Request):
        require_account(request)
        try:
            fields = clean_entry(await json_object(request), partial=False)
            entry = await asyncio.to_thread(store.create_workout, request.state.owner, fields, "manual",
                                            None, int(os.getenv("MAX_WORKOUTS_PER_OWNER", "3000")))
        except LookupError as error:
            raise HTTPException(404, public_message(error)) from error
        except ValueError as error:
            raise HTTPException(400, public_message(error)) from error
        except Conflict as error:
            raise HTTPException(409, public_message(error)) from error
        return {"entry": entry}

    @app.patch("/api/workouts/{entry_id}")
    async def update_workout(entry_id: str, request: Request):
        require_account(request)
        try:
            fields = clean_entry(await json_object(request), partial=True)
            entry = await asyncio.to_thread(store.update_workout, request.state.owner, entry_id, fields)
        except LookupError as error:
            raise HTTPException(404, public_message(error)) from error
        except ValueError as error:
            raise HTTPException(400, public_message(error)) from error
        return {"entry": entry}

    @app.delete("/api/workouts/{entry_id}")
    async def delete_workout(entry_id: str, request: Request):
        require_account(request)
        if not await asyncio.to_thread(store.delete_workout, request.state.owner, entry_id):
            raise HTTPException(404, "운동 기록을 찾을 수 없습니다.")
        return {"ok": True}

    @app.get("/api/export/{session_id}")
    async def export(session_id: str, request: Request):
        row = require_record(session_id, request.state.owner)
        analysis = store.analysis(row)
        if analysis is None:
            raise HTTPException(409, "분석이 완료된 기록만 내보낼 수 있습니다.")
        content = json.dumps({"session": _public_session(row), "analysis": analysis}, ensure_ascii=False, allow_nan=False)
        return Response(content, media_type="application/json", headers={
            "Content-Disposition": f'attachment; filename="motionlab-{session_id}.json"',
            "Cache-Control": "private, no-store"})

    @app.post("/api/live/ticket")
    async def live_ticket(body: TicketRequest, request: Request):
        if app.state.execution_lock.locked():
            raise HTTPException(409, "다른 분석을 처리 중입니다. 완료 후 실시간 분석을 시작해 주세요.")
        try:
            engine = _engine()
            loaded = await asyncio.to_thread(engine.ensure_loaded)
            if not loaded:
                raise HTTPException(503, engine.status())
        except HTTPException:
            raise
        except Exception as error:
            raise HTTPException(503, f"포즈 엔진을 준비하지 못했습니다: {error}") from error
        token = tickets.issue("live", {"owner": request.state.owner, "exercise": body.exercise}, 60)
        base = public_base or str(request.base_url).rstrip("/")
        wsbase = base.replace("https://", "wss://").replace("http://", "ws://")
        return {"ticket": token, "websocket_url": f"{wsbase}/ws/live?ticket={token}", "expires_in": 60}

    @app.websocket("/ws/live")
    async def live(websocket: WebSocket, ticket: str = ""):
        origin = websocket.headers.get("origin")
        if origin and origin.rstrip("/") not in allowed_origins:
            await websocket.close(code=4403, reason="허용되지 않은 출처입니다.")
            return
        payload = tickets.consume(ticket, "live")
        if payload is None:
            await websocket.close(code=4401, reason="연결 권한이 만료되었습니다.")
            return
        await websocket.accept()
        if app.state.execution_lock.locked():
            await websocket.send_json({"type": "error", "detail": "다른 분석을 처리 중입니다. 잠시 후 다시 시작해 주세요."})
            await websocket.close(code=1013)
            return
        async with app.state.execution_lock:
            try:
                import cv2
                import numpy as np
                from .counter import ExerciseCounter
                from .kalman import KalmanPoints, counter_update
                from . import stgcn
                from .inference import PersonTracker
                from .selection import CameraCheck, StartPoseSelector, select_live
                engine = _engine()
                if not await asyncio.to_thread(engine.ensure_loaded):
                    await websocket.send_json({"type": "error", "detail": engine.status()})
                    await websocket.close(code=1011)
                    return
                await websocket.send_json({"type": "ready", "exercise": payload["exercise"]})
                counter = model = None
                tracker = PersonTracker(LIVE_DETECT_EVERY)
                selector = StartPoseSelector(payload["exercise"])
                check = CameraCheck(payload["exercise"])  # counting waits until the camera angle shows the counted joint
                last_seen = None  # when the chosen exerciser was last found
                feet = bool(getattr(engine, "has_feet", False))
                last_timestamp = -1.0
                dimensions = None
                started = time.monotonic()
                while time.monotonic() - started < 90:
                    data = await asyncio.wait_for(websocket.receive_json(), timeout=20)
                    if data.get("type") == "stop":
                        count = model.count if model is not None else len(counter.repetitions) if counter else 0
                        await websocket.send_json({"type": "stopped", "rep_count": count})
                        break
                    try:
                        frame_request = FrameRequest.model_validate(data)
                    except ValidationError:
                        await websocket.send_json({"type": "error", "detail": "프레임 형식 또는 시간 정보가 올바르지 않습니다."})
                        continue
                    if frame_request.timestamp <= last_timestamp:
                        await websocket.send_json({"type": "error", "detail": "프레임은 시간 순서대로 전송해야 합니다."})
                        continue
                    encoded = frame_request.image.split(",", 1)[-1]
                    try:
                        raw = base64.b64decode(encoded, validate=True)
                    except (binascii.Error, ValueError):
                        await websocket.send_json({"type": "error", "detail": "이미지 데이터를 읽을 수 없습니다."})
                        continue
                    if len(raw) > 1024 * 1024:
                        await websocket.send_json({"type": "error", "detail": "실시간 프레임은 1MB 이하여야 합니다."})
                        continue
                    image = await asyncio.to_thread(cv2.imdecode, np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
                    if image is None:
                        await websocket.send_json({"type": "error", "detail": "이미지 프레임을 해독할 수 없습니다."})
                        continue
                    height, width = image.shape[:2]
                    if width * height > MAX_FRAME_PIXELS or min(width, height) < 64:
                        await websocket.send_json({"type": "error", "detail": "실시간 프레임 해상도는 64px 이상, Full HD 이하여야 합니다."})
                        continue
                    if dimensions and dimensions != (width, height):
                        await websocket.send_json({"type": "error", "detail": "촬영 해상도가 변경되었습니다. 분석을 다시 시작해 주세요."})
                        break
                    if counter is None:
                        counter = ExerciseCounter(payload["exercise"], aspect_ratio=width / height)
                        kalman = KalmanPoints()  # same 관절 안정화 as the upload counter
                        # Same ST-GCN/TCN phase model as uploads (frames interpolated onto its 15 fps grid).
                        if stgcn.available() and payload["exercise"] in stgcn.CLASSES:
                            model = stgcn.StgcnCounter(payload["exercise"], width / height)
                        dimensions = (width, height)
                    timestamp = frame_request.timestamp
                    if last_timestamp >= 0 and timestamp - last_timestamp > 1.0:
                        tracker.reset()  # a long pause: choose the exerciser again instead of trusting an old box
                        selector.reset()
                        check.reset()
                    if tracker.locked:
                        pose = await asyncio.to_thread(engine.estimate, image, tracker)
                        if pose.keypoints is not None:
                            last_seen = timestamp
                        elif last_seen is not None and timestamp - last_seen > LIVE_LOST_SECONDS:
                            tracker.reset()
                            selector.reset(lost=True)
                            check.reset()
                        target = {"state": "locked"} if tracker.locked else {"state": "searching", "hold": 0.,
                            "required": selector.hold, "leader": None, "candidates": [], "lost": True}
                    else:
                        pose, target = await asyncio.to_thread(select_live, engine, selector, tracker, image, timestamp)
                        if target["state"] == "locked":
                            last_seen = timestamp
                    camera = check.update(timestamp, pose.keypoints, (width, height)) if target["state"] == "locked" else None
                    if camera is not None and camera["state"] == "checking":
                        frame = counter.preview(pose.keypoints, timestamp, "camera_check")  # shown, not counted
                        kalman.reset()
                    else:
                        frame = counter_update(counter, kalman, pose.keypoints, timestamp, model)
                    if model is not None and camera is not None and camera["state"] == "checking":
                        frame["rep_count"] = model.count
                    if pose.keypoints is None and pose.reason in ("multiple_people", "awaiting_target"):
                        frame["tracking_reason"] = pose.reason
                    frame["target"] = target
                    if camera is not None:
                        frame["camera"] = camera
                    if feet:
                        frame["foot_keypoints"] = pose.feet.round(6).tolist() if pose.feet is not None and frame["keypoints"] else []
                    last_timestamp = frame_request.timestamp
                    await websocket.send_json({"type": "result", "frame": frame})
                await websocket.close(code=1000)
            except (WebSocketDisconnect, asyncio.TimeoutError):
                pass
            except Exception as error:
                log.warning("Live analysis failed: %s", error)
                try:
                    await websocket.send_json({"type": "error", "detail": "실시간 분석을 중단했습니다: " + public_message(error, "분석 서버에서 오류가 발생했습니다.")})
                    await websocket.close(code=1011)
                except RuntimeError:
                    pass

    from .training import install_training
    install_training(app, store, require_account, json_object)
    return app


app = create_app()
