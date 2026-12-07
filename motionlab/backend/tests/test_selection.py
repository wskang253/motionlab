"""Choosing the exerciser: upload scan + choice, locked tracking of the chosen person, live start-pose selection.
Fakes stand in for the ONNX models; their outputs are never presented as real analysis results."""
from __future__ import annotations
import asyncio
import base64

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.inference import PersonTracker, PoseResult
from app.selection import (HOLD_SECONDS, CameraCheck, StartPoseSelector, camera_issue, candidates_of, scan_people,

                           start_pose, view_ratio)


def pose(points: dict[int, tuple[float, float]], conf: float = .9) -> np.ndarray:
    """COCO17 [x, y, conf] with the given joints (both sides when only the left one is given), others invisible."""
    out = np.zeros((17, 3))
    for index, (x, y) in points.items():
        out[index] = (x, y, conf)
        if index in (5, 7, 9, 11, 13, 15) and index + 1 not in points:
            out[index + 1] = (x, y, conf)
    return out


def upright(x=.5):  # standing tall, side view
    return pose({5: (x, .30), 7: (x, .42), 9: (x, .52), 11: (x, .55), 13: (x, .75), 15: (x, .95)})


def squat_bottom(x=.5):
    return pose({5: (x + .05, .45), 7: (x, .55), 9: (x, .62), 11: (x + .12, .70), 13: (x, .72), 15: (x, .95)})


def bench_lockout():  # lying, arms locked out above the shoulder
    return pose({5: (.40, .60), 7: (.40, .45), 9: (.40, .30), 11: (.65, .62), 13: (.85, .60), 15: (.95, .75)})


def deadlift_setup():  # hinged at the bar, hands below the knees
    return pose({5: (.40, .45), 7: (.41, .58), 9: (.42, .72), 11: (.60, .50), 13: (.58, .70), 15: (.58, .90)})


def test_start_pose_per_exercise():
    assert start_pose("squat", upright(), 1.) == pytest.approx(180)
    assert start_pose("squat", squat_bottom(), 1.) is None
    assert start_pose("bench_press", bench_lockout(), 1.) == pytest.approx(180)
    assert start_pose("bench_press", upright(), 1.) is None  # straight arms but standing: not lying under the bar
    assert start_pose("deadlift", deadlift_setup(), 1.) is not None
    assert start_pose("deadlift", upright(), 1.) is None
    hidden = upright()
    hidden[[5, 6], 2] = .1  # shoulders not tracked: no decision
    assert start_pose("squat", hidden, 1.) is None


def feed(selector, frames, size=(500, 500)):
    """frames: [(time, [(box, points), ...]), ...] → states"""
    return [selector.update(t, people, size) for t, people in frames]


def test_still_start_pose_for_two_seconds_locks():
    box = np.array([200., 50., 300., 480.])
    states = feed(StartPoseSelector("squat"), [(t / 5, [(box, upright())]) for t in range(11)])  # 0.0 .. 2.0 s
    assert [s["state"] for s in states[:-1]] == ["searching"] * 10 and states[-1]["state"] == "locked"
    assert states[-1]["chosen"] == 0 and states[-1]["hold"] == pytest.approx(HOLD_SECONDS)
    assert states[5]["hold"] == pytest.approx(1.) and states[5]["leader"] == 0
    assert states[0]["candidates"] == [[.4, .1, .6, .96]]


def test_moving_restarts_and_one_dropped_frame_does_not():
    box = np.array([200., 50., 300., 480.])
    frames = [(t / 5, [(box, upright(.5 if t < 5 else .6))]) for t in range(15)]  # steps .1 sideways at 1.0 s
    states = feed(StartPoseSelector("squat"), frames)
    assert all(s["state"] == "searching" for s in states[:14]) and states[5]["hold"] == 0
    frames = [(t / 5, [(box, None if t == 4 else upright())]) for t in range(11)]  # pose lost for one 0.2 s frame
    assert feed(StartPoseSelector("squat"), frames)[-1]["state"] == "locked"
    frames = [(t / 5, [(box, squat_bottom())]) for t in range(20)]  # never the start pose
    assert all(s["state"] == "searching" and s["leader"] is None for s in feed(StartPoseSelector("squat"), frames))


def test_two_people_holding_the_start_pose_the_larger_one_wins():
    small, large = np.array([50., 100., 130., 400.]), np.array([250., 40., 380., 490.])
    states = feed(StartPoseSelector("squat"), [(t / 5, [(small, upright(.18)), (large, upright(.63))]) for t in range(11)])
    assert states[-1]["state"] == "locked" and states[-1]["chosen"] == 1
    other = feed(StartPoseSelector("squat"), [(t / 5, [(small, upright(.18)), (large, squat_bottom(.63))]) for t in range(11)])
    assert other[-1]["chosen"] == 0  # only the small person holds the start pose


def test_candidates_ignore_small_background_people():
    boxes = np.array([[0, 0, 100, 200], [300, 0, 340, 60], [500, 0, 590, 190]], float)
    assert candidates_of(boxes).tolist() == [[0, 0, 100, 200], [500, 0, 590, 190]]
    assert candidates_of(np.empty((0, 4))).shape == (0, 4)


def clip(path, frames=40, size=(64, 64)):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*("mp4v" if path.suffix == ".mp4" else "MJPG")), 10., size)
    for _ in range(frames):
        writer.write(np.zeros((size[1], size[0], 3), dtype=np.uint8))
    writer.release()
    return path


class Detector:
    def __init__(self, boxes):
        self.boxes, self.calls = np.asarray(boxes, float), 0

    def detect(self, image):
        self.calls += 1
        return self.boxes


def test_scan_asks_only_for_comparable_people(tmp_path):
    path = clip(tmp_path / "two.avi")
    two = Detector([[30, 8, 60, 62], [4, 10, 28, 60]])
    selection = scan_people(path, two)
    assert two.calls == 1  # stops at the earliest frame with several people
    assert selection["time"] == 0 and selection["width"] == 64 and len(selection["candidates"]) == 2
    first, second = selection["candidates"]
    assert first["area"] == 1 and first["box"] == pytest.approx([30 / 64, 8 / 64, 60 / 64, 62 / 64], abs=1e-4)
    assert second["area"] == pytest.approx(24 * 50 / (30 * 54), abs=1e-3)
    assert (first["largest"], second["largest"]) == (True, False)
    # review 12-07: two nearly equal people both round to area 1, but only one is marked largest
    twins = scan_people(path, Detector([[30, 8, 60, 62], [0, 8, 30, 62]]))["candidates"]
    assert [c["area"] for c in twins] == [1, 1] and [c["largest"] for c in twins] == [True, False]
    assert scan_people(path, Detector([[30, 8, 60, 62], [0, 0, 8, 10]])) is None  # a tiny figure is not offered
    single = Detector([[30, 8, 60, 62]])
    assert scan_people(path, single) is None and single.calls == 7  # 0.0, 0.5, ... 3.0 s


def test_scan_offers_the_person_at_the_plate_first(tmp_path):
    """2026-12-07 user decision: when a plate is detected, the person nearest to it is the first (preselected) candidate."""
    path = clip(tmp_path / "two.avi")
    people = [[30, 8, 60, 62], [4, 10, 28, 60]]  # the larger one first by size
    selection = scan_people(path, Detector(people), plates=lambda image: [(2., 30., 10., 38., .9)])  # plate centre inside the smaller box
    first, second = selection["candidates"]
    assert first["plate_near"] is True and "plate_near" not in second
    assert first["box"] == pytest.approx([4 / 64, 10 / 64, 28 / 64, 60 / 64], abs=1e-4) and second["area"] == 1
    assert first["area"] == pytest.approx(24 * 50 / (30 * 54), abs=1e-3)
    assert (first["largest"], second["largest"]) == (False, True)  # review 12-07: exactly one, not read from the rounded area
    assert selection["plate"] == {"box": pytest.approx([2 / 64, 30 / 64, 10 / 64, 38 / 64], abs=1e-4), "score": .9}
    # no plate (or no plate model): size order, no plate fields
    plain = scan_people(path, Detector(people), plates=lambda image: [])
    assert plain["candidates"][0]["area"] == 1 and "plate" not in plain and not any("plate_near" in c for c in plain["candidates"])


def test_plate_ranking_rules():
    from app.selection import PLATE_NEAR, nearest_to_plate, plate_gap
    boxes = np.array([[30, 8, 60, 62], [4, 10, 28, 60]], float)
    assert plate_gap(boxes[1], [(2, 30, 10, 38, .9)]) == 0  # centre inside the box
    assert nearest_to_plate(boxes, [(28, 30, 30, 38, .9)]) == 0  # centre between the two (near tie): the larger stays first
    assert nearest_to_plate(boxes, [(4, 10, 28, 58, .9)]) == 0  # the smaller "person" is the plate itself: skipped
    far = 60 + PLATE_NEAR * 54 + 10
    assert nearest_to_plate(boxes, [(far, 30, far + 4, 34, .9)]) is None  # nobody at the plate: size order
    assert nearest_to_plate(boxes, []) is None


def test_locked_tracker_never_hands_the_track_to_someone_else():
    tracker = PersonTracker(max_missed=5)
    tracker.seed([100, 100, 200, 300])
    assert tracker.locked and tracker.needs_detection()
    other = [600, 100, 700, 300]
    for _ in range(5):  # briefly gone: a similar person elsewhere is ignored (taken only after max_missed misses)
        assert tracker.choose(np.array([other], float)) == (None, "no_person")
    assert tracker.box is not None and tracker.stats["lost"] == 0
    box, reason = tracker.choose(np.array([other, [110, 100, 210, 300]], float))
    assert reason == "tracked" and list(box) == [110, 100, 210, 300]
    near = [150, 160, 250, 360]  # IoU < .3 but centred in the last box, while someone else is in view
    box, reason = tracker.choose(np.array([other, near], float))
    assert reason == "tracked" and list(box) == near


# ---------------------------------------------------------------- API flow with a fake engine

class Engine:
    """Two comparable people in every frame; the pose is a standing person."""
    ready, model_version, skeleton, has_feet = True, "unit-test-only", "COCO17", False

    def __init__(self):
        self.trackers = []

    def ensure_loaded(self):
        return True

    def status(self):
        return "test only"

    def detect(self, image):
        return np.array([[4., 10., 28., 60.], [34., 8., 60., 62.]])

    def estimate(self, image, tracker=None):
        self.trackers.append(tracker)
        return PoseResult(upright())


@pytest.fixture
def app(tmp_path, monkeypatch):
    from app.main import create_app
    monkeypatch.delenv("INFERENCE_PROXY_TOKEN", raising=False)
    monkeypatch.delenv("BACKEND_PUBLIC_URL", raising=False)
    monkeypatch.setenv("STORAGE_MODE", "local")
    engine = Engine()
    monkeypatch.setattr("app.main._engine", lambda: engine)
    monkeypatch.setattr("app.analysis.get_engine", lambda: engine)
    monkeypatch.setattr("app.analysis.lift_frames", lambda *a, **k: ("unavailable", "unit test"))
    application = create_app(tmp_path / "data", start_worker=False)
    application.state.fake_engine = engine
    return application


def run_next(app):
    store = app.state.storage
    job = store.claim_next()
    assert job is not None
    asyncio.run(app.state.process_job(job, lambda *_: None, lambda: not store.is_current(job["id"], job["generation"])))
    return job


def test_upload_with_two_people_waits_for_the_choice_then_follows_that_person(app, tmp_path):
    video = clip(tmp_path / "clip.mp4", frames=30).read_bytes()
    with TestClient(app) as client:
        sid = client.post("/api/sessions/upload", files={"file": ("clip.mp4", video, "video/mp4")},
                          data={"exercise": "squat"}, headers={"Idempotency-Key": "k"}).json()["session"]["id"]
        assert client.post(f"/api/sessions/{sid}/target", json={"candidate": 0}).status_code == 409  # not scanned yet
        run_next(app)
        detail = client.get(f"/api/sessions/{sid}").json()
        assert detail["session"]["status"] == "needs_selection" and detail["session"]["stage"] == "운동자 선택 필요"
        assert detail["analysis"] is None and detail["target"] is None
        selection = detail["selection"]
        assert len(selection["candidates"]) == 2 and selection["candidates"][0]["area"] == 1
        assert client.get("/api/sessions").json()["sessions"][0]["status"] == "needs_selection"
        assert client.post(f"/api/sessions/{sid}/target", json={"candidate": 2}).status_code == 400
        assert client.post(f"/api/sessions/{sid}/target", json={"candidate": -1}).status_code == 422
        chosen = client.post(f"/api/sessions/{sid}/target", json={"candidate": 1})
        assert chosen.status_code == 200 and chosen.json()["session"]["status"] == "queued"
        assert client.post(f"/api/sessions/{sid}/target", json={"candidate": 0}).status_code == 409
        run_next(app)
        detail = client.get(f"/api/sessions/{sid}").json()
        assert detail["session"]["status"] == "completed" and detail["selection"] is None
        expected = selection["candidates"][1]["box"]
        assert detail["target"]["candidate"] == 1 and detail["analysis"]["target"]["box"] == expected
        tracker = app.state.fake_engine.trackers[0]
        assert tracker.locked and tracker.stats["seeded"] == 1
        assert detail["analysis"]["tracking_diagnostics"]["person"]["seeded"] == 1


def test_waiting_record_can_be_cancelled_and_references_choose_too(app, tmp_path):
    video = clip(tmp_path / "clip.mp4", frames=30).read_bytes()
    with TestClient(app) as client:
        sid = client.post("/api/sessions/upload", files={"file": ("clip.mp4", video, "video/mp4")},
                          data={"exercise": "squat"}, headers={"Idempotency-Key": "a"}).json()["session"]["id"]
        run_next(app)
        assert client.post(f"/api/sessions/{sid}/cancel").json()["session"]["status"] == "cancelled"
        rid = client.post("/api/references", files={"file": ("ref.mp4", video, "video/mp4")},
                          data={"exercise": "squat"}, headers={"Idempotency-Key": "r"}).json()["reference"]["id"]
        run_next(app)
        assert client.get(f"/api/references/{rid}").json()["selection"]["candidates"]
        assert client.post(f"/api/references/{rid}/target", json={"candidate": 0}).json()["reference"]["status"] == "queued"
        assert client.post("/api/references/unknown/target", json={"candidate": 0}).status_code == 404


def test_single_person_upload_is_analysed_without_asking(app, tmp_path, monkeypatch):
    monkeypatch.setattr(Engine, "detect", lambda self, image: np.array([[4., 10., 28., 60.]]))
    video = clip(tmp_path / "clip.mp4", frames=30).read_bytes()
    with TestClient(app) as client:
        sid = client.post("/api/sessions/upload", files={"file": ("clip.mp4", video, "video/mp4")},
                          data={"exercise": "squat"}, headers={"Idempotency-Key": "s"}).json()["session"]["id"]
        run_next(app)
        detail = client.get(f"/api/sessions/{sid}").json()
        assert detail["session"]["status"] == "completed" and detail["analysis"]["target"] is None
        assert not app.state.fake_engine.trackers[0].locked


# ---------------------------------------------------------------- live selection

class LiveEngine(Engine):
    """Person A (large box) stands still in the start pose; person B squats. After locking, estimate follows A."""
    has_feet = True

    def __init__(self):
        super().__init__()
        self.lost = False
        self.only_a = False

    def detect(self, image):
        return np.array([[30., 2., 62., 63.], [2., 10., 26., 60.]])

    def pose_box(self, image, box):
        return PoseResult(upright(.7) if box[0] == 30 else squat_bottom(.2), np.full((6, 3), .5))

    def estimate(self, image, tracker=None):
        self.trackers.append(tracker)
        return PoseResult(None, None, "no_person") if self.lost else PoseResult(upright(.7), np.full((6, 3), .5))


def live_frames(app, engine, timestamps, before=None):
    ok, jpeg = cv2.imencode(".jpg", np.zeros((64, 64, 3), dtype=np.uint8))
    assert ok
    image = base64.b64encode(jpeg).decode()
    frames = []
    with TestClient(app) as client:
        ticket = client.post("/api/live/ticket", json={"exercise": "squat"}).json()["ticket"]
        with client.websocket_connect("/ws/live?ticket=" + ticket) as socket:
            assert socket.receive_json()["type"] == "ready"
            for timestamp in timestamps:
                if before:
                    before(timestamp)
                socket.send_json({"type": "frame", "timestamp": timestamp, "image": image})
                message = socket.receive_json()
                assert message["type"] == "result", message
                frames.append(message["frame"])
            socket.send_json({"type": "stop"})
            assert socket.receive_json()["type"] == "stopped"
    return frames


def test_live_chooses_the_person_holding_the_start_pose(app, monkeypatch):
    engine = LiveEngine()
    monkeypatch.setattr("app.main._engine", lambda: engine)
    frames = live_frames(app, engine, [t / 5 for t in range(13)])
    searching = frames[:10]
    assert all(f["target"]["state"] == "searching" and f["keypoints"] == [] for f in searching)
    assert all(f["tracking_reason"] == "awaiting_target" and f["foot_keypoints"] == [] for f in searching)
    assert searching[5]["target"]["leader"] == 0 and searching[5]["target"]["hold"] == pytest.approx(1.)
    assert len(searching[0]["target"]["candidates"]) == 2 and searching[3]["target"]["leader_keypoints"]
    assert frames[10]["target"]["state"] == "locked" and len(frames[10]["keypoints"]) == 17
    assert all(f["target"]["state"] == "locked" and len(f["foot_keypoints"]) == 6 for f in frames[10:])
    tracker = engine.trackers[0]
    assert tracker.locked and tracker.box[0] < 40  # following A, whose box starts at x = 30


def test_live_searches_again_after_losing_the_exerciser_or_a_long_pause(app, monkeypatch):
    engine = LiveEngine()
    monkeypatch.setattr("app.main._engine", lambda: engine)

    def lose_after_lock(timestamp):
        engine.lost = timestamp >= 2.4

    stamps = [t / 5 for t in range(11)] + [2.2, 2.4, 3.0, 4.0, 5.0, 5.6]
    frames = live_frames(app, engine, stamps, lose_after_lock)
    assert frames[10]["target"]["state"] == "locked"
    assert [f["target"]["state"] for f in frames[11:16]] == ["locked"] * 5  # last seen at 2.2; up to 3 s unseen is tolerated
    assert frames[16]["target"]["state"] == "searching" and frames[16]["target"]["lost"] is True  # 5.6 - 2.2 > 3 s
    engine2 = LiveEngine()
    monkeypatch.setattr("app.main._engine", lambda: engine2)
    frames = live_frames(app, engine2, [t / 5 for t in range(11)] + [2.2, 3.5])  # a 1.3 s pause between frames
    assert frames[11]["target"]["state"] == "locked" and frames[12]["target"]["state"] == "searching"
    assert frames[12]["target"]["lost"] is False


def test_locked_person_who_left_is_taken_back_when_alone_again():
    tracker = PersonTracker(max_missed=3)
    tracker.seed([100, 100, 200, 300])
    for _ in range(3):
        assert tracker.choose(np.empty((0, 4))) == (None, "no_person")
    back = [600, 120, 690, 300]  # alone again, elsewhere, similar size
    box, reason = tracker.choose(np.array([back], float))
    assert reason == "tracked" and list(box) == back and tracker.locked
    tracker.seed([100, 100, 200, 300])
    for _ in range(5):  # never handed to someone while several people are in view
        assert tracker.choose(np.array([back, [300, 100, 400, 300]], float))[0] is None


def test_detector_gap_counts_against_the_hold():
    box = np.array([200., 50., 300., 480.])
    frames = [(t / 5, [] if t in (4, 5, 6) else [(box, upright())]) for t in range(14)]  # not detected 0.8..1.2 s
    states = feed(StartPoseSelector("squat"), frames)
    assert states[10]["state"] == "searching" and states[13]["hold"] == pytest.approx(1.2)  # restarted at 1.4 s


def test_retry_forgets_the_choice_so_the_owner_is_asked_again(app, tmp_path):
    video = clip(tmp_path / "clip.mp4", frames=30).read_bytes()
    with TestClient(app) as client:
        sid = client.post("/api/sessions/upload", files={"file": ("clip.mp4", video, "video/mp4")},
                          data={"exercise": "squat"}, headers={"Idempotency-Key": "q"}).json()["session"]["id"]
        run_next(app)
        client.post(f"/api/sessions/{sid}/target", json={"candidate": 1})
        client.post(f"/api/sessions/{sid}/cancel")
        assert client.post(f"/api/sessions/{sid}/retry").json()["session"]["status"] == "queued"
        assert client.get(f"/api/sessions/{sid}").json()["target"] is None
        run_next(app)
        assert client.get(f"/api/sessions/{sid}").json()["session"]["status"] == "needs_selection"


def test_live_one_person_is_chosen_at_once(app, monkeypatch):
    engine = LiveEngine()
    monkeypatch.setattr(LiveEngine, "detect", lambda self, image: np.array([[2., 10., 26., 60.]]))  # only B, squatting
    monkeypatch.setattr("app.main._engine", lambda: engine)
    frames = live_frames(app, engine, [0, .2])
    assert frames[0]["target"]["state"] == "locked" and frames[0]["target"]["alone"] and len(frames[0]["keypoints"]) == 17
    assert frames[0]["camera"] == {"state": "checking", "hold": 0., "required": 1., "issue": "not_start_pose"}  # squatting


def test_live_detector_missing_the_second_person_does_not_skip_the_hold(app, monkeypatch):
    """12-06 integration test (squat_2): the second person of a pair drops out of detection for a frame or two. That frame
    must not count as "one person in view" (chosen at once); the start-pose hold still decides, and only a person who has
    really been alone for over CROWD_SECONDS is chosen at once."""
    engine = LiveEngine()
    both = LiveEngine.detect

    def detect(self, image):
        boxes = both(self, image)
        return boxes[:1] if self.only_a else boxes  # A only (the larger, holding the start pose)
    monkeypatch.setattr(LiveEngine, "detect", detect)
    monkeypatch.setattr("app.main._engine", lambda: engine)

    def gap(timestamp):
        engine.only_a = round(timestamp, 2) in (.6, .8)  # B missed for two frames
    frames = live_frames(app, engine, [t / 5 for t in range(13)], gap)
    assert [f["target"]["state"] for f in frames[:10]] == ["searching"] * 10  # the old code locked at 0.6 s
    assert frames[4]["target"]["hold"] == pytest.approx(.8) and not frames[4]["target"].get("alone")
    assert frames[10]["target"]["state"] == "locked"  # A after the full 2 s hold

    engine2 = LiveEngine()
    monkeypatch.setattr("app.main._engine", lambda: engine2)

    def left(timestamp):
        engine2.only_a = timestamp >= .4  # B really leaves at 0.4 s
    frames = live_frames(app, engine2, [0, .2, .4, .6, 1.3, 1.5], left)
    assert [f["target"]["state"] for f in frames] == ["searching"] * 4 + ["locked"] * 2
    assert frames[4]["target"]["alone"]  # 1.3 - 0.2 > 1 s alone: chosen at once, as before


# ---------------------------------------------------------------- live camera-angle check

def front(points, dx=.15):
    """The same pose seen more from the front: the right shoulder apart from the left one."""
    out = points.copy()
    out[6, 0] += dx if abs(out[11, 1] - out[5, 1]) > abs(out[11, 0] - out[5, 0]) else 0
    out[6, 1] += 0 if abs(out[11, 1] - out[5, 1]) > abs(out[11, 0] - out[5, 0]) else dx
    return out


def test_camera_issue_per_exercise():
    assert camera_issue("squat", upright(), 1.) is None
    assert view_ratio(front(upright()), 1.) == pytest.approx(.574, abs=.01) and view_ratio(upright(), 1.) == 0
    assert camera_issue("squat", front(upright()), 1.) is None  # squats count from the front too
    assert camera_issue("squat", squat_bottom(), 1.) == "not_start_pose"
    assert camera_issue("squat", None, 1.) == "no_person"
    ankles_out = upright()
    ankles_out[[15, 16], 2] = 0  # outside the image: the pose engine zeroes their confidence
    assert camera_issue("squat", ankles_out, 1.) == "joints_hidden"
    assert camera_issue("bench_press", bench_lockout(), 1.) is None
    assert camera_issue("bench_press", front(bench_lockout(), .2), 1.) == "front_view"
    assert camera_issue("bench_press", front(bench_lockout(), .12), 1.) is None  # ratio about 0.47: still a side view
    bent = pose({5: (.40, .60), 7: (.30, .50), 9: (.40, .40), 11: (.65, .62), 13: (.85, .60), 15: (.95, .75)})
    assert camera_issue("bench_press", bent, 1.) == "bent_arms"  # 90° elbow with the bar up: not locked out, or a slanted camera
    assert camera_issue("bench_press", upright(), 1.) == "not_start_pose"
    assert camera_issue("deadlift", deadlift_setup(), 1.) is None
    assert camera_issue("deadlift", front(deadlift_setup(), .2), 1.) == "front_view"
    unsure = front(deadlift_setup(), .2)
    unsure[6, 2] = .3  # the far shoulder is unsure, not hidden: its place still shows a front-like view
    assert camera_issue("deadlift", unsure, 1.) == "front_view"
    unsure[6, 2] = .05  # clearly hidden behind the body: a side view
    assert view_ratio(unsure, 1.) == 0 and camera_issue("deadlift", unsure, 1.) is None


def test_camera_check_needs_one_second_passes_once_and_resets():
    check, size = CameraCheck("squat"), (500, 500)
    states = [check.update(t / 5, upright() if t != 2 else squat_bottom(), size) for t in range(6)]
    assert [s["state"] for s in states] == ["checking"] * 5 + ["ok"]  # one bad frame at 0.4 s is inside the grace
    assert states[2]["issue"] == "not_start_pose" and states[4]["hold"] == pytest.approx(.8)
    assert check.update(1.2, squat_bottom(), size) == {"state": "ok"}  # once passed, squatting is counted
    check.reset()
    states = [check.update(2 + t / 5, upright() if t not in (2, 3) else None, size) for t in range(6)]
    assert states[3]["issue"] == "no_person" and states[3]["hold"] == 0  # 0.4 s without a good frame restarts it
    assert states[5]["state"] == "checking" and states[5]["hold"] == pytest.approx(.2)  # started again at 2.8 s


def test_live_counts_only_after_the_camera_check(app, monkeypatch):
    engine = LiveEngine()
    monkeypatch.setattr("app.main._engine", lambda: engine)
    frames = live_frames(app, engine, [t / 5 for t in range(17)])
    assert "camera" not in frames[9]  # still choosing the exerciser
    checking = frames[10:15]  # locked at 2.0 s, start pose seen for 1 s by 3.0 s
    assert all(f["camera"]["state"] == "checking" and f["tracking_reason"] == "camera_check" for f in checking)
    assert all(len(f["keypoints"]) == 17 and f["angles"] == {} and f["rep_count"] == 0 for f in checking)
    assert checking[-1]["camera"]["hold"] == pytest.approx(.8)
    assert frames[15]["camera"]["state"] == "ok" and frames[15]["tracking_reason"] == "tracked" and frames[15]["angles"]
    assert frames[16]["camera"] == {"state": "ok"}


def test_live_check_ignores_a_squat_before_it_passes_and_runs_again_after_a_pause(app, monkeypatch):
    engine = LiveEngine()
    engine.squatting = False
    monkeypatch.setattr(LiveEngine, "estimate", lambda self, image, tracker=None: PoseResult(
        squat_bottom(.7) if self.squatting else upright(.7), np.full((6, 3), .5)))
    monkeypatch.setattr("app.main._engine", lambda: engine)

    def schedule(timestamp):
        engine.squatting = 2.6 <= timestamp <= 3.0  # a full squat while the camera is still being checked

    stamps = [t / 5 for t in range(24)] + [5.8 + t / 5 for t in range(12)]  # then a 1.2 s pause
    frames = live_frames(app, engine, stamps, schedule)
    assert [f["camera"]["state"] for f in frames[10:16]] == ["checking"] * 6  # locked at 2.0 s; the squat restarts the hold
    assert frames[21]["camera"]["state"] == "ok" and frames[20]["camera"]["state"] == "checking"  # standing again from 3.2 s
    assert all(f["rep_count"] == 0 for f in frames)  # a counter fed during the check would have counted that squat
    relocked = [f for f in frames[24:] if f["target"]["state"] == "locked"]
    assert relocked and relocked[0]["camera"]["state"] == "checking"  # chosen again after the pause, checked again


@pytest.fixture(autouse=True)
def raw_person_box(monkeypatch):
    """These tests pin identity rules with exact detection boxes; box steadying (흔들림 보정) is tested in test_smoothing."""
    import app.inference
    monkeypatch.setattr(app.inference, "BOX_SMOOTHING", False)
