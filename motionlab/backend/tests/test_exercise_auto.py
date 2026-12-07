"""종목 자동 인식: an upload with exercise 'auto' is recognised before the analysis, a compared record follows the decided one,
and the owner can change the exercise of a finished record. Fakes stand in for the pose models."""
from __future__ import annotations
import asyncio

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import stgcn
from app.analysis import DETECT_SECONDS, RecognitionFailed, RecognitionUnavailable, detect_exercise
from app.inference import PoseResult


def clip(path, frames=10, fps=10.):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (64, 64))
    assert writer.isOpened()
    for _ in range(frames):
        writer.write(np.zeros((64, 64, 3), dtype=np.uint8))
    writer.release()
    return path


@pytest.fixture
def app(tmp_path, monkeypatch):
    from app.main import create_app
    monkeypatch.delenv("INFERENCE_PROXY_TOKEN", raising=False)
    monkeypatch.delenv("BACKEND_PUBLIC_URL", raising=False)
    monkeypatch.setenv("STORAGE_MODE", "local")
    monkeypatch.setattr("app.selection.scan_people", lambda *a, **k: None)  # one person: no choice step
    calls = {"detect": 0, "analysed": []}

    def detect(path, progress, cancelled, *, target=None, keep=None):
        calls["detect"] += 1
        return {"exercise": "deadlift", "probabilities": {"squat": .1, "bench_press": .05, "deadlift": .85},
                "confident": True, "seconds": 10.0, "frames": 150, "model": stgcn.VERSION}

    def analyse(path, exercise, progress, cancelled, *, target=None):
        calls["analysed"].append(exercise)
        return {"rep_count": 0, "duration_seconds": 1.0, "exercise": exercise}

    monkeypatch.setattr("app.analysis.detect_exercise", detect)
    monkeypatch.setattr("app.analysis.analyze_video", analyse)
    application = create_app(tmp_path / "data", start_worker=False)
    application.state.calls = calls
    return application


@pytest.fixture
def video(tmp_path):
    return clip(tmp_path / "clip.mp4").read_bytes()


def run_next(app):
    store = app.state.storage
    job = store.claim_next()
    assert job is not None
    asyncio.run(app.state.process_job(job, lambda *_: None, lambda: not store.is_current(job["id"], job["generation"])))
    return job


def upload(client, video, exercise="auto", key="one"):
    return client.post("/api/sessions/upload", files={"file": ("clip.mp4", video, "video/mp4")},
                       data={"exercise": exercise}, headers={"Idempotency-Key": key})


def test_auto_upload_is_recognised_then_analysed_with_that_exercise(app, video):
    with TestClient(app) as client:
        session = upload(client, video).json()["session"]
        assert session["exercise"] == "auto" and session["exercise_detection"] is None
        run_next(app)
        session = client.get(f"/api/sessions/{session['id']}").json()["session"]
        assert session["status"] == "completed" and session["exercise"] == "deadlift"
        assert session["exercise_detection"]["source"] == "model"
        assert session["exercise_detection"]["probabilities"]["deadlift"] == .85
        assert app.state.calls == {"detect": 1, "analysed": ["deadlift"]}
        assert client.post("/api/sessions/upload", files={"file": ("c.mp4", video, "video/mp4")},
                           data={"exercise": "lunge"}).status_code == 422


def test_compared_auto_record_is_recognised_and_checked_against_the_decided_one(app, video):
    """RV-10 (2026-12-07): the second video is recognised by itself too; the same answer is kept as the model's."""
    with TestClient(app) as client:
        sid = upload(client, video).json()["session"]["id"]
        rid = client.post("/api/references", files={"file": ("ref.mp4", video, "video/mp4")},
                          data={"exercise": "auto"}).json()["reference"]["id"]
        assert client.post(f"/api/sessions/{sid}/reference", json={"reference_id": rid}).status_code == 200  # both 'auto'
        run_next(app)  # my video: recognised by the model
        run_next(app)  # the reference: recognised as well, agrees with mine
        reference = client.get(f"/api/sessions/{sid}/reference-detail").json()["record"]
        detection = reference["exercise_detection"]
        assert reference["exercise"] == "deadlift" and detection["source"] == "model" and detection["linked"] == "deadlift"
        assert "linked_mismatch" not in detection
        assert app.state.calls == {"detect": 2, "analysed": ["deadlift", "deadlift"]}
        other = upload(client, video, "squat", "two").json()["session"]["id"]
        assert client.post(f"/api/sessions/{other}/reference", json={"reference_id": rid}).status_code == 400


@pytest.mark.parametrize("answer, confident, expected, source, mismatch", [
    ("squat", True, "squat", "model", True),          # a sure different answer: kept and marked, not compared
    ("squat", False, "deadlift", "linked", False),    # unsure: follows the compared record, the guess is kept
    (None, None, "deadlift", "linked", False),        # recognition failed: follows the compared record
])
def test_compared_auto_record_with_a_different_answer(app, video, monkeypatch, answer, confident, expected, source, mismatch):
    with TestClient(app) as client:
        sid = upload(client, video).json()["session"]["id"]
        rid = client.post("/api/references", files={"file": ("ref.mp4", video, "video/mp4")},
                          data={"exercise": "auto"}).json()["reference"]["id"]
        client.post(f"/api/sessions/{sid}/reference", json={"reference_id": rid}).raise_for_status()
        run_next(app)  # mine: deadlift

        def second(path, progress, cancelled, *, target=None, keep=None):
            if answer is None:
                raise RecognitionFailed("영상 앞부분에서 운동자를 충분히 찾지 못해 종목을 자동으로 알아내지 못했습니다.")
            return {"exercise": answer, "probabilities": {"squat": .7, "bench_press": .1, "deadlift": .2},
                    "confident": confident, "seconds": 10.0, "frames": 150, "model": stgcn.VERSION}
        monkeypatch.setattr("app.analysis.detect_exercise", second)
        run_next(app)
        reference = client.get(f"/api/sessions/{sid}/reference-detail").json()["record"]
        detection = reference["exercise_detection"]
        assert reference["status"] == "completed" and reference["exercise"] == expected
        assert detection["source"] == source and detection["linked"] == "deadlift"
        assert bool(detection.get("linked_mismatch")) is mismatch
        assert detection.get("model_exercise") == ("squat" if confident is False else None)
        assert detection.get("recognition") == ("failed" if answer is None else None)
        assert app.state.calls["analysed"] == ["deadlift", expected]


def linked_pair(client, video):
    sid = upload(client, video).json()["session"]["id"]
    rid = client.post("/api/references", files={"file": ("ref.mp4", video, "video/mp4")},
                      data={"exercise": "auto"}).json()["reference"]["id"]
    client.post(f"/api/sessions/{sid}/reference", json={"reference_id": rid}).raise_for_status()
    return sid, rid


def test_compared_auto_record_without_a_recognition_model_follows_and_says_so(app, video, monkeypatch):
    """Review 2026-12-07: no model (MOTIONLAB_STGCN=off or not installed) is not reported as "이 영상만으로는 알아보지 못함"."""
    with TestClient(app) as client:
        sid, _ = linked_pair(client, video)
        run_next(app)

        def unavailable(*a, **k):
            raise RecognitionUnavailable("종목 자동 인식 모델이 없어 종목을 알아낼 수 없습니다.")
        monkeypatch.setattr("app.analysis.detect_exercise", unavailable)
        run_next(app)
        reference = client.get(f"/api/sessions/{sid}/reference-detail").json()["record"]
        assert reference["status"] == "completed" and reference["exercise"] == "deadlift"
        assert reference["exercise_detection"] == {"exercise": "deadlift", "source": "linked", "linked": "deadlift",
                                                   "recognition": "unavailable"}


@pytest.mark.parametrize("message", ["관절 횟수 모델의 파일·규격이 manifest와 다릅니다. 원래 모델 파일과 manifest를 다시 확인해 주세요.",
                                     "영상을 열 수 없습니다. MP4(H.264) 또는 WebM으로 다시 시도해 주세요."])
def test_compared_auto_record_does_not_hide_a_damaged_model_or_video(app, video, monkeypatch, message):
    """Review 2026-12-07: only RecognitionFailed/Unavailable follow the compared record; other errors fail the analysis."""
    with TestClient(app) as client:
        linked_pair(client, video)
        run_next(app)

        def broken(*a, **k):
            raise ValueError(message)
        monkeypatch.setattr("app.analysis.detect_exercise", broken)
        store = app.state.storage
        job = store.claim_next()
        with pytest.raises(ValueError, match=message[:12]):
            asyncio.run(app.state.process_job(job, lambda *_: None, lambda: False))
        assert app.state.calls["analysed"] == ["deadlift"]  # the reference was not analysed under a borrowed exercise


def test_linked_rule_and_the_squat_threshold():
    from app.analysis import recognition_confident, with_linked
    own = {"exercise": "squat", "probabilities": {"squat": .7}, "confident": False, "source": "model"}
    assert with_linked(own, None) is own and with_linked(None, None) is None
    assert with_linked(own, "deadlift") == {"probabilities": {"squat": .7}, "exercise": "deadlift", "source": "linked",
                                            "linked": "deadlift", "model_exercise": "squat"}
    assert with_linked(None, "deadlift")["recognition"] == "failed"
    assert with_linked(None, "deadlift", unavailable=True)["recognition"] == "unavailable"
    # 12-07: a squat answer is sure from 0.75 (other exercises from 0.6): most misses were other lifts taken for squat
    assert not recognition_confident("squat", .749) and recognition_confident("squat", .75)
    assert recognition_confident("deadlift", .6) and not recognition_confident("bench_press", .599)


def test_owner_changes_the_exercise_of_a_finished_record(app, video):
    with TestClient(app) as client:
        sid = upload(client, video).json()["session"]["id"]
        endpoint = f"/api/sessions/{sid}/exercise"
        assert client.post(endpoint, json={"exercise": "squat"}).status_code == 409  # still waiting for the analysis
        run_next(app)
        assert client.post(endpoint, json={"exercise": "auto"}).status_code == 422
        session = client.post(endpoint, json={"exercise": "bench_press"}).json()["session"]
        assert session["status"] == "queued" and session["exercise"] == "bench_press" and session["exercise_detection"] is None
        run_next(app)
        assert app.state.calls == {"detect": 1, "analysed": ["deadlift", "bench_press"]}
        with TestClient(app) as stranger:
            assert stranger.post(endpoint, json={"exercise": "squat"}).status_code == 404


def test_failed_recognition_keeps_auto_and_the_owner_can_choose(app, video, monkeypatch):
    def fail(*a, **k):
        raise ValueError("영상 앞부분에서 운동자를 충분히 찾지 못해 종목을 자동으로 알아내지 못했습니다.")
    monkeypatch.setattr("app.analysis.detect_exercise", fail)
    with TestClient(app) as client:
        sid = upload(client, video).json()["session"]["id"]
        job = app.state.storage.claim_next()
        with pytest.raises(ValueError):
            asyncio.run(app.state.process_job(job, lambda *_: None, lambda: False))
        app.state.storage.fail(sid, job["generation"], "종목을 자동으로 알아내지 못했습니다.")
        assert client.get(f"/api/sessions/{sid}").json()["session"]["exercise"] == "auto"
        assert client.post(f"/api/sessions/{sid}/exercise", json={"exercise": "squat"}).json()["session"]["status"] == "queued"


class StandingEngine:
    def __init__(self, visible=True):
        self.visible = visible

    def ensure_loaded(self):
        return True

    def status(self):
        return "test only"

    def estimate(self, image, tracker=None):
        if not self.visible:
            return PoseResult(None, None, "no_person")
        points = np.zeros((17, 3))
        points[:, 2] = .95
        points[:, 0] = .5 + np.linspace(-.03, .03, 17)
        points[:, 1] = [.12, .1, .1, .11, .11, .25, .25, .38, .38, .5, .5, .52, .52, .72, .72, .92, .92]
        return PoseResult(points)


@pytest.mark.skipif(not stgcn.model_path().is_file(), reason="team ST-GCN/TCN model file not installed")
def test_detect_reads_the_first_seconds_with_the_team_model(tmp_path):
    path = clip(tmp_path / "long.mp4", frames=15 * 14, fps=15.)
    result = detect_exercise(path, engine=StandingEngine())
    assert result["exercise"] in stgcn.CLASSES and result["model"] == stgcn.VERSION
    assert sum(result["probabilities"].values()) == pytest.approx(1, abs=1e-3)
    assert DETECT_SECONDS <= result["seconds"] < DETECT_SECONDS + .2 and result["frames"] == 151  # stops after 10 s
    with pytest.raises(RecognitionFailed, match="종목을 자동으로 알아내지 못했습니다"):
        detect_exercise(path, engine=StandingEngine(visible=False))


def test_detect_without_the_model_raises_recognition_unavailable(tmp_path, monkeypatch):
    monkeypatch.setenv("MOTIONLAB_STGCN", "off")
    with pytest.raises(RecognitionUnavailable):
        detect_exercise(clip(tmp_path / "c.mp4"), engine=StandingEngine())
