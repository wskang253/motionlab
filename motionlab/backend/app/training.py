"""Account-owned routines and atomic, idempotent set logging. No inference values fabricated."""
import json
import math
import time
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException, Request
from .workouts import seoul_date

EXERCISES = {"squat", "bench_press", "deadlift"}


def number(value, low, high, integer=False):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError("숫자 범위를 확인해 주세요.")
    if integer and int(value) != value:
        raise ValueError("횟수와 세트는 정수로 입력해 주세요.")
    return int(value) if integer else value


def clean_plan(item):
    if not isinstance(item, dict) or item.get("exercise") not in EXERCISES:
        raise ValueError("지원하는 운동을 선택해 주세요.")
    return {"exercise": item["exercise"], "weight": number(item.get("weight", 0), 0, 1000),
            "reps": number(item.get("reps", 5), 0, 500, True), "sets": number(item.get("sets", 1), 1, 50, True)}


def clean_draft(body):
    if not isinstance(body, dict):
        raise ValueError("운동 기록 형식을 확인해 주세요.")
    started = number(body.get("started"), 0, time.time()*1000+60000)
    ended = body.get("ended")
    if ended is not None:
        ended = number(ended, started, min(started+24*3600000, time.time()*1000+60000))
    rows = body.get("sets", [])
    if not isinstance(rows, list) or len(rows) > 100:
        raise ValueError("한 운동에는 최대 100세트까지 기록할 수 있습니다.")
    cleaned, previous, ids = [], started, set()
    for row in rows:
        plan = clean_plan(row)
        a = number(row.get("started"), previous, started+24*3600000)
        b = number(row.get("ended"), a, min(ended or time.time()*1000+60000, started+24*3600000))
        key = str(uuid.UUID(row.get("id", "")))
        if key in ids:
            raise ValueError("중복된 세트입니다.")
        ids.add(key)
        video = row.get("video")
        if video is not None:
            video = str(uuid.UUID(video))
        cleaned.append({**plan, "id": key, "started": a, "ended": b, "rest": max(0, a-previous), "video": video})
        previous = b
    active = body.get("active")
    if active is not None:
        active = number(active, previous, min(started+24*3600000, time.time()*1000+60000))
    return {"started": started, "ended": ended, "sets": cleaned, "active": active,
            "plan": clean_plan(body.get("plan", {}))}


def records(entries):
    """Exclude demo/zero lifts; rep PB is compared only at the same load. First lift is a baseline."""
    best, reps, notices = {}, {}, []
    for row in sorted(entries, key=lambda e: (e["date"], e["created_at"], e["id"])):
        w, r, ex = row.get("weight_kg") or 0, row["reps"], row["exercise"]
        if row["source"] == "demo" or w <= 0 or r <= 0:
            continue
        kinds = []
        if ex in best and w > best[ex]:
            kinds.append("무게")
        if (ex, w) in reps and r > reps[ex, w]:
            kinds.append("동일 무게 횟수")
        if kinds:
            notices.append({"id": row["id"], "date": row["date"], "exercise": ex, "weight": w, "reps": r, "kinds": kinds})
        best[ex] = max(best.get(ex, 0), w)
        reps[ex, w] = max(reps.get((ex, w), 0), r)
    return notices[-20:][::-1]


def install_training(app, store, require_account, json_object):
    # This extension targets the deployed SQLite store. Optional Supabase remains unverified.
    if not hasattr(store, "database"):
        return
    with store.connection() as db:
        db.executescript("""CREATE TABLE IF NOT EXISTS training_documents (
            owner_id TEXT NOT NULL REFERENCES owners(id), kind TEXT NOT NULL, id TEXT NOT NULL,
            payload TEXT NOT NULL, updated_at TEXT NOT NULL,
            PRIMARY KEY(owner_id,kind,id));
            CREATE TABLE IF NOT EXISTS training_video_links (
            session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
            entry_id TEXT UNIQUE NOT NULL REFERENCES workout_entries(id) ON DELETE CASCADE);""")

    def put(db, owner, kind, key, payload):
        db.execute("""INSERT INTO training_documents VALUES(?,?,?,?,?)
            ON CONFLICT(owner_id,kind,id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at""",
                   (owner, kind, key, json.dumps(payload), datetime.now(timezone.utc).isoformat()))

    @app.get("/api/training")
    async def overview(request: Request):
        require_account(request)
        with store.connection() as db:
            docs = db.execute("SELECT * FROM training_documents WHERE owner_id=? ORDER BY updated_at DESC", (request.state.owner,)).fetchall()
            entries = [dict(r) for r in db.execute("SELECT * FROM workout_entries WHERE owner_id=?", (request.state.owner,)).fetchall()]
        result = {"routines": [], "drafts": [], "history": [], "notifications": records(entries)}
        for row in docs:
            payload = {**json.loads(row["payload"]), "id": row["id"]}
            result[{"routine": "routines", "draft": "drafts", "complete": "history"}[row["kind"]]].append(payload)
        result["history"] = result["history"][:30]
        return result

    @app.put("/api/training/routines/{key}")
    async def routine(key: str, request: Request):
        require_account(request)
        try:
            key = str(uuid.UUID(key)); body = await json_object(request)
            name = body.get("name", "").strip()
            rows = body.get("exercises")
            if not name or len(name) > 60 or not isinstance(rows, list) or not 1 <= len(rows) <= 12:
                raise ValueError("루틴 이름(60자 이하)과 운동 1~12개가 필요합니다.")
            payload = {"name": name, "exercises": [clean_plan(r) for r in rows]}
            if sum(r["sets"] for r in payload["exercises"]) > 100: raise ValueError("루틴은 총 100세트 이하로 구성해 주세요.")
            with store.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                count = db.execute("SELECT COUNT(*) FROM training_documents WHERE owner_id=? AND kind='routine' AND id<>?", (request.state.owner,key)).fetchone()[0]
                if count >= 50: raise ValueError("루틴은 최대 50개입니다.")
                put(db, request.state.owner, "routine", key, payload)
            return {"id": key, **payload}
        except (ValueError, TypeError, AttributeError) as error:
            raise HTTPException(400, str(error)) from error

    @app.delete("/api/training/{kind}/{key}")
    async def remove(kind: str, key: str, request: Request):
        require_account(request)
        if kind not in ("routine", "draft"):
            raise HTTPException(400, "루틴 또는 임시 운동만 삭제할 수 있습니다.")
        with store.connection() as db:
            db.execute("DELETE FROM training_documents WHERE owner_id=? AND kind=? AND id=?", (request.state.owner,kind,key))
        return {"ok": True}

    @app.put("/api/training/drafts/{key}")
    async def save(key: str, request: Request):
        require_account(request)
        try:
            key = str(uuid.UUID(key)); draft = clean_draft(await json_object(request))
            with store.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT 1 FROM training_documents WHERE owner_id=? AND kind='complete' AND id=?", (request.state.owner,key)).fetchone():
                    raise HTTPException(409, "이미 저장한 운동입니다.")
                if db.execute("SELECT COUNT(*) FROM training_documents WHERE owner_id=? AND kind='draft' AND id<>?", (request.state.owner,key)).fetchone()[0] >= 10:
                    raise ValueError("임시 운동은 최대 10개입니다.")
                put(db,request.state.owner,"draft",key,draft)
            return {"id": key, **draft}
        except (ValueError, TypeError, AttributeError) as error:
            raise HTTPException(400, str(error)) from error

    @app.post("/api/training/finish/{key}")
    async def finish(key: str, request: Request):
        require_account(request)
        try:
            key = str(uuid.UUID(key)); draft = clean_draft(await json_object(request))
            if not draft["sets"] or draft["ended"] is None or draft["active"] is not None:
                raise ValueError("세트를 종료한 뒤 운동을 저장해 주세요.")
            owner, now = request.state.owner, datetime.now(timezone.utc).isoformat()
            with store.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                old = db.execute("SELECT payload FROM training_documents WHERE owner_id=? AND kind='complete' AND id=?", (owner,key)).fetchone()
                if old: return {"id": key, **json.loads(old["payload"])}
                if db.execute("SELECT COUNT(*) FROM workout_entries WHERE owner_id=?", (owner,)).fetchone()[0]+len(draft["sets"]) > 3000:
                    raise ValueError("운동 기록 한도 3000개를 초과합니다.")
                videos = set()
                for row in draft["sets"]:
                    sid = row["video"]
                    analysis_metrics = None
                    if sid:
                        video = db.execute("SELECT * FROM sessions WHERE id=? AND owner_id=? AND kind='session'", (sid,owner)).fetchone()
                        if not video or video["exercise"] != row["exercise"]: raise ValueError("연결 영상의 소유자 또는 종목을 확인해 주세요.")
                        if sid in videos or db.execute("SELECT 1 FROM training_video_links WHERE session_id=?",(sid,)).fetchone(): raise ValueError("이미 다른 세트에 연결된 영상입니다.")
                        videos.add(sid)
                        auto = db.execute("SELECT metrics FROM workout_entries WHERE session_id=? AND owner_id=? AND source='auto'", (sid,owner)).fetchone()
                        if auto: analysis_metrics = auto["metrics"]
                        db.execute("DELETE FROM workout_entries WHERE session_id=? AND owner_id=? AND source='auto'", (sid,owner))
                    eid = str(uuid.uuid4())
                    day = seoul_date(datetime.fromtimestamp(row["started"]/1000,timezone.utc).isoformat())
                    db.execute("""INSERT INTO workout_entries(id,owner_id,date,exercise,sets,reps,weight_kg,duration_minutes,rpe,memo,session_id,source,metrics,created_at,updated_at)
                        VALUES(?,?,?,?,1,?,?,?,NULL,?,?,'manual',?,?,?)""",
                        (eid,owner,day,row["exercise"],row["reps"],row["weight"],round((row["ended"]-row["started"])/60000,3),
                         f"세트 타이머 기록 · 이전 휴식 {round(row['rest']/1000)}초",sid,analysis_metrics,datetime.fromtimestamp(row["started"]/1000,timezone.utc).isoformat(),now))
                    if sid: db.execute("INSERT INTO training_video_links VALUES(?,?)", (sid,eid))
                    row["entry_id"] = eid
                put(db,owner,"complete",key,draft)
                db.execute("DELETE FROM training_documents WHERE owner_id=? AND kind='draft' AND id=?",(owner,key))
            return {"id":key,**draft}
        except (ValueError, TypeError, AttributeError) as error:
            raise HTTPException(400, str(error)) from error
