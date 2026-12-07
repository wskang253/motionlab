"""종목 자동 인식: an upload with exercise 'auto' is recognised before the analysis, a compared record follows the decided one,
and the owner can change the exercise of a finished record. Fakes stand in for the pose models."""
from __future__ import annotations
import asyncio

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import stgcn
from app.analysis import DETECT_SECONDS, detect_exercise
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


def test_compared_auto_record_follows_the_decided_one(app, video):
    with TestClient(app) as client:
        sid = upload(client, video).json()["session"]["id"]
        rid = client.post("/api/references", files={"file": ("ref.mp4", video, "video/mp4")},
                          data={"exercise": "auto"}).json()["reference"]["id"]
        assert client.post(f"/api/sessions/{sid}/reference", json={"reference_id": rid}).status_code == 200  # both 'auto'
        run_next(app)  # my video: recognised by the model
        run_next(app)  # the reference: follows it, no second recognition
        reference = client.get(f"/api/sessions/{sid}/reference-detail").json()["record"]
        assert reference["exercise"] == "deadlift" and reference["exercise_detection"] == {"exercise": "deadlift", "source": "linked"}
        assert app.state.calls == {"detect": 1, "analysed": ["deadlift", "deadlift"]}
        other = upload(client, video, "squat", "two").json()["session"]["id"]
        assert client.post(f"/api/sessions/{other}/reference", json={"reference_id": rid}).status_code == 400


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
    with pytest.raises(ValueError, match="종목을 자동으로 알아내지 못했습니다"):
        detect_exercise(path, engine=StandingEngine(visible=False))
