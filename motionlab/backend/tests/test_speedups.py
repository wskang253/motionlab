"""Speed changes of 2026-12-07 that must not change any result: the plate corner search in a crop, the exercise
recognition's poses taken over by the analysis, saved GPU/CPU choices, and throttled progress/cancel database calls."""
from __future__ import annotations
import asyncio
import json
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from app import onnx_device, plate_device as pd, stgcn
from app.inference import PersonTracker, PoseResult
from app.plate_vendor.core.recog.track import PlateTracker


def full_frame_seed(tracker, gray, box):
    """PlateTracker._seed before 2026-12-07 (whole-frame corner search)."""
    x0, y0, x1, y1 = box
    cx, cy, r = (x0 + x1) / 2, (y0 + y1) / 2, min(x1 - x0, y1 - y0) / 2
    mask = np.zeros_like(gray)
    cv2.circle(mask, (int(cx), int(cy)), max(2, int(r * tracker.cfg.inner)), 255, -1)
    cv2.circle(mask, (int(cx), int(cy)), int(r * tracker.cfg.hub), 0, -1)
    p = cv2.goodFeaturesToTrack(gray, tracker.cfg.max_pts, 0.01, 5, mask=mask)
    return p if p is not None else np.empty((0, 1, 2), np.float32)


@pytest.mark.parametrize("box", [(300, 200, 420, 320), (0, 0, 90, 90), (560, 380, 660, 500), (-40, 100, 60, 200),
                                 (250.6, 101.3, 391.9, 240.2), (700, 500, 800, 600), (100, 100, 104, 104)])
def test_plate_corner_search_in_a_crop_finds_the_same_points(box):
    rng = np.random.default_rng(7)
    gray = cv2.GaussianBlur(rng.integers(0, 256, (480, 640), dtype=np.uint8), (5, 5), 0)
    cv2.circle(gray, (360, 260), 50, 30, 6)  # a rim with strong corners inside one of the boxes
    tracker = PlateTracker()
    tracker._seed(gray, box)
    expected = full_frame_seed(tracker, gray, box)
    assert tracker.pts.dtype == np.float32 and tracker.pts.shape == expected.shape
    assert np.array_equal(tracker.pts, expected)


def moving(n: int) -> np.ndarray:
    """A squat-like standing pose that depends on how many frames this tracker has seen."""
    points = np.zeros((17, 3))
    points[:, 2] = .95
    points[:, 0] = .5 + np.linspace(-.03, .03, 17)
    drop = .12 * (1 - np.cos(n / 15 * 2 * np.pi)) / 2
    points[:, 1] = np.array([.12, .1, .1, .11, .11, .25, .25, .38, .38, .5, .5, .52, .52, .72, .72, .92, .92]) + drop * (
        np.arange(17) < 13)
    return points


class TrackerEngine:
    """Poses that follow the tracker's own frame count: a fresh tracker would give a different sequence."""
    model_version, skeleton, has_feet = "unit-test-only", "COCO17", False

    def __init__(self):
        self.calls = 0

    def ensure_loaded(self):
        return True

    def status(self):
        return "test only"

    def estimate(self, image, tracker=None):
        self.calls += 1
        seen = tracker.stats.get("unit_frames", 0)
        tracker.stats["unit_frames"] = seen + 1
        return PoseResult(moving(seen))


def avi(path, seconds=12, fps=15.):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), fps, (64, 64))
    for _ in range(int(seconds * fps)):
        writer.write(np.zeros((64, 64, 3), dtype=np.uint8))
    writer.release()
    return path


@pytest.mark.skipif(not stgcn.model_path().is_file(), reason="team ST-GCN/TCN model file not installed")
def test_analysis_takes_over_the_recognition_poses_with_the_same_result(tmp_path):
    from app.analysis import analyze_video, detect_exercise
    path = avi(tmp_path / "clip.avi")
    plain_engine = TrackerEngine()
    plain = analyze_video(path, "squat", engine=plain_engine, with_3d=False)
    engine, kept = TrackerEngine(), []
    detect_exercise(path, engine=engine, keep=kept)
    prefix = kept[0]
    assert len(prefix.poses) == engine.calls > 100
    reused = analyze_video(path, "squat", engine=engine, with_3d=False, prefix=prefix)
    assert prefix.used and engine.calls == plain_engine.calls  # each frame computed once over both steps
    assert json.dumps(reused, sort_keys=True) == json.dumps(plain, sort_keys=True)
    assert plain["frames"][-1]["keypoints"] and len(plain["frames"]) == plain_engine.calls
    # used once, and never for another person, video or engine
    again = TrackerEngine()
    analyze_video(path, "squat", engine=again, with_3d=False, prefix=prefix)
    assert again.calls == plain_engine.calls
    other, kept = TrackerEngine(), []
    detect_exercise(path, engine=other, keep=kept)
    target = {"box": [.1, .1, .9, .9]}
    assert not kept[0].fits(path, other, target, kept[0].stride, kept[0].detect_every)
    assert not kept[0].fits(path, TrackerEngine(), None, kept[0].stride, kept[0].detect_every)
    assert not kept[0].fits(tmp_path / "other.avi", other, None, kept[0].stride, kept[0].detect_every)
    assert kept[0].fits(path, other, None, kept[0].stride, kept[0].detect_every)


class FakeSession:
    def __init__(self, provider):
        self.provider = provider

    def get_providers(self):
        return [self.provider] if self.provider == pd.CPU else [self.provider, pd.CPU]

    def disable_fallback(self):
        pass

    def get_inputs(self):
        return [SimpleNamespace(name="images", shape=[1, 3, 8, 8])]

    def run(self, outputs, feed):
        return [feed["images"]]


@pytest.fixture
def devices(tmp_path, monkeypatch):
    monkeypatch.setenv("MOTIONLAB_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("MOTIONLAB_ONNX_DEVICE", "auto")
    monkeypatch.delenv("MOTIONLAB_ONNX_PROVIDERS", raising=False)
    log = {"made": [], "timed": 0, "gpu_ms": 30, "gpu_fails": False}

    def make(path, providers, threads=None, **options):
        if providers[0] != pd.CPU and log["gpu_fails"]:
            raise RuntimeError("driver changed")
        log["made"].append(providers[0])
        return FakeSession(providers[0])

    def timed(session, feed, runs=3):
        log["timed"] += 1
        return 10 if session.provider == pd.CPU else log["gpu_ms"]

    monkeypatch.setattr(onnx_device, "_make", make)
    monkeypatch.setattr(onnx_device, "_time", timed)
    monkeypatch.setattr(onnx_device, "providers", lambda: [pd.GPU["dml"], pd.CPU])
    model = tmp_path / "pose.onnx"
    model.write_bytes(b"model")
    return log, model


def test_model_device_choice_is_measured_once_and_reused(devices, tmp_path):
    log, model = devices
    assert onnx_device.session(model).provider == pd.CPU  # slower GPU: CPU chosen after measuring
    assert log["timed"] == 2 and log["made"] == [pd.CPU, pd.GPU["dml"]]
    saved = json.loads((tmp_path / onnx_device.CHOICES_FILE).read_text(encoding="utf-8"))
    assert [v["provider"] for v in saved.values()] == ["CPU"]
    log["made"].clear()
    assert onnx_device.session(model).provider == pd.CPU  # next start: no GPU session, no measuring
    assert log["timed"] == 2 and log["made"] == [pd.CPU]
    assert onnx_device.DECISIONS["pose.onnx"]["saved"] is True
    model.write_bytes(b"new model")  # another model file: measured again
    log["gpu_ms"] = 2
    assert onnx_device.session(model).provider == pd.GPU["dml"] and log["timed"] == 4
    log["made"].clear()
    assert onnx_device.session(model).provider == pd.GPU["dml"] and log["made"] == [pd.GPU["dml"]] and log["timed"] == 4
    log["gpu_fails"] = True  # the saved GPU no longer starts: measured again, CPU kept, nothing saved for a failed GPU
    assert onnx_device.session(model).provider == pd.CPU and log["timed"] == 4


def test_no_saving_without_a_data_folder(devices, monkeypatch, tmp_path):
    log, model = devices
    monkeypatch.delenv("MOTIONLAB_DATA_DIR")
    onnx_device.session(model)
    onnx_device.session(model)
    assert log["timed"] == 4 and not (tmp_path / onnx_device.CHOICES_FILE).exists()


def test_plate_device_choice_is_reused_at_the_next_start(devices):
    log, model = devices
    feed = {"images": np.zeros((1, 3, 8, 8), np.float32)}
    first = pd.PlateRuntime(str(model), "auto", (pd.GPU["dml"], pd.CPU))
    first.run(None, feed)
    assert first.get_providers() == [pd.CPU] and first.reason == "gpu_not_faster" and log["timed"] == 2
    log["made"].clear()
    second = pd.PlateRuntime(str(model), "auto", (pd.GPU["dml"], pd.CPU))
    second.run(None, feed)
    assert log["made"] == [pd.CPU] and log["timed"] == 2  # no GPU session and no second measurement
    assert second.status()["fallback_reason"] == "gpu_not_faster" and second.status()["cpu_ms"] == 10
    log["gpu_ms"] = 2
    model.write_bytes(b"faster on GPU")
    third = pd.PlateRuntime(str(model), "auto", (pd.GPU["dml"], pd.CPU))
    third.run(None, feed)
    assert third.get_providers()[0] == pd.GPU["dml"] and log["timed"] == 4
    fourth = pd.PlateRuntime(str(model), "auto", (pd.GPU["dml"], pd.CPU))
    fourth.run(None, feed)
    assert fourth.get_providers()[0] == pd.GPU["dml"] and log["timed"] == 4 and fourth.status()["gpu_ms"] == 2


def test_progress_and_cancel_reach_the_database_at_most_every_interval(tmp_path, monkeypatch):
    """The queue's callbacks: one progress write per stage change or PROGRESS_WRITE_SECONDS, a cancel noticed within
    CANCEL_CHECK_SECONDS and remembered after that."""
    from app import main
    application = main.create_app(tmp_path / "data", start_worker=False)
    store = application.state.storage
    calls = {"progress": 0, "current": 0}
    current = {"value": True}
    monkeypatch.setattr(main, "PROGRESS_WRITE_SECONDS", 1000.)
    monkeypatch.setattr(main, "CANCEL_CHECK_SECONDS", 1000.)
    monkeypatch.setattr(store, "claim_next", lambda: {"id": "s", "generation": 1})
    monkeypatch.setattr(store, "progress", lambda *a: calls.__setitem__("progress", calls["progress"] + 1))
    monkeypatch.setattr(store, "is_current", lambda *a: (calls.__setitem__("current", calls["current"] + 1), current["value"])[1])
    monkeypatch.setattr(store, "sweep_garbage", lambda: None)
    seen = {}

    async def job(job, progress, cancelled):
        try:
            for _ in range(50):
                progress(10, "관절")
                seen.setdefault("cancelled", []).append(cancelled())
            seen["same_stage"], seen["checks"] = calls["progress"], calls["current"]
            progress(90, "3D")
            seen["new_stage"] = calls["progress"]
            monkeypatch.setattr(main, "PROGRESS_WRITE_SECONDS", 0.)
            progress(91, "3D")
            seen["after_interval"] = calls["progress"]
            current["value"] = False  # the owner cancelled
            seen["before_check"] = cancelled()
            monkeypatch.setattr(main, "CANCEL_CHECK_SECONDS", 0.)
            seen["after_check"] = cancelled()
            current["value"] = True
            monkeypatch.setattr(main, "CANCEL_CHECK_SECONDS", 1000.)
            seen["remembered"] = cancelled()
        finally:
            application.state.stopping = True

    application.state.process_job = job
    application.state.stopping = False
    application.state.execution_lock = asyncio.Lock()
    asyncio.run(application.state.queue_worker(application))
    assert seen["cancelled"] == [False] * 50
    assert seen["same_stage"] == 1 and seen["checks"] == 1  # 50 frames: one write, one read
    assert seen["new_stage"] == 2 and seen["after_interval"] == 3
    assert seen["before_check"] is False and seen["after_check"] is True and seen["remembered"] is True
