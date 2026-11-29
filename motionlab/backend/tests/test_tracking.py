"""Person tracking, Halpe26 foot points and pose-model selection. Fakes stand in for ONNX models; no inference is simulated
as a real result."""
from __future__ import annotations
import base64
import hashlib
import json
from pathlib import Path
import sys

import cv2
import numpy as np
import pytest

from app.inference import AMBIGUITY, HALPE26_FEET, PersonTracker, PoseEngine, PoseResult, box_iou, env_int, model_version_of


ROOT = Path(__file__).resolve().parents[1]


def standing():
    """COCO17 fixture with a straight (180°) left knee, everything else barely visible."""
    points = np.full((17, 3), .1)
    points[:, :2] = .4
    points[[11, 13, 15]] = [[.5, .3, .95], [.5, .5, .95], [.5, .7, .95]]
    return points


def boxes(*items):
    return np.asarray(items, dtype=float).reshape(-1, 4)


def person(x, y=100, w=100, h=200):
    return [x, y, x + w, y + h]


def joints(box, count=17, conf=.9):
    """Points spread inside a box (pixels) with one confidence."""
    x1, y1, x2, y2 = box
    grid = np.stack([np.linspace(x1 + 10, x2 - 10, count), np.linspace(y1 + 10, y2 - 10, count)], axis=1)
    return grid, np.full(count, conf)


def test_iou():
    assert box_iou(boxes(person(0)), np.array(person(0)))[0] == pytest.approx(1)
    assert box_iou(boxes(person(0)), np.array(person(500)))[0] == 0
    assert box_iou(boxes(person(0)), np.array(person(50)))[0] == pytest.approx(1 / 3)


def test_acquisition_refuses_ambiguity_then_tracking_keeps_identity():
    tracker = PersonTracker()
    big, similar = person(100, w=100, h=200), person(400, w=90, h=200)  # 90% of the area: ambiguous
    assert 90 * 200 > AMBIGUITY * 100 * 200
    assert tracker.choose(boxes(big, similar)) == (None, "multiple_people")
    assert tracker.stats["ambiguous_frames"] == 1 and tracker.box is None
    box, reason = tracker.choose(boxes(big))
    assert reason == "tracked" and list(box) == big and tracker.stats["acquired"] == 1
    tracker.update(*joints(big), (1000, 600))
    # the second person walks in; the target moved a little: still the target, frame kept
    box, reason = tracker.choose(boxes(similar, person(110)))
    assert reason == "tracked" and list(box) == person(110) and tracker.stats["kept_with_others"] == 1


def test_lost_target_is_not_swapped_for_another_person():
    tracker = PersonTracker(max_missed=2)
    tracker.choose(boxes(person(100)))
    other = person(600)
    for _ in range(3):  # target gone, someone else in view: no switch
        assert tracker.choose(boxes(other, person(800, w=60, h=120))) == (None, "multiple_people")
    assert tracker.stats["lost"] == 1 and tracker.box is None
    box, reason = tracker.choose(boxes(other))  # after losing the track, normal acquisition again
    assert reason == "tracked" and list(box) == other


def test_lone_person_is_reacquired_only_near_the_last_box():
    tracker = PersonTracker()
    tracker.choose(boxes(person(100)))  # target box [100, 100, 200, 300]
    assert tracker.choose(boxes(person(600, w=30, h=60))) == (None, "no_person")  # a far, small figure is not the target
    assert tracker.choose(boxes(person(600))) == (None, "no_person")  # same size but elsewhere: a bystander, not the target
    near = [145, 150, 245, 350]  # centre (195, 250) inside the last box, IoU only 0.26
    assert box_iou(boxes(near), np.array(person(100)))[0] < tracker.iou_threshold
    box, reason = tracker.choose(boxes(near))
    assert reason == "tracked" and list(box) == near and tracker.stats["reacquired"] == 1


def test_one_missed_detection_does_not_hand_the_track_to_a_bystander():
    tracker, a, b = PersonTracker(), person(100), person(600, w=95, h=190)
    picks = []
    for frame in ([a], [a, b], [b], [a, b], [a, b]):  # the target is missed once while the bystander is alone in view
        box, _ = tracker.choose(boxes(*frame))
        picks.append(None if box is None else list(box))
    assert picks == [a, a, None, a, a]


def test_kept_with_others_counts_frames_the_per_frame_rule_would_drop_or_swap():
    tracker = PersonTracker()
    tracker.choose(boxes(person(100)))
    tracker.choose(boxes(person(100), person(400, w=200, h=300)))  # a larger person: the old rule would have switched
    tracker.choose(boxes(person(100), person(700, w=30, h=60)))  # a small far figure: the old rule keeps the target too
    tracker.choose(boxes(person(100), person(400, w=95, h=190)))  # similar size: the old rule would have dropped the frame
    assert tracker.stats["kept_with_others"] == 2


def test_detect_every_moves_detection_box_with_joints_and_forces_detection_after_weak_pose():
    tracker = PersonTracker(detect_every=3)
    assert tracker.needs_detection()
    tracker.choose(boxes(person(100, y=90)))  # detection box centre sits 10 px above the joint centre
    tracker.update(*joints(person(100)), (1000, 600))
    assert not tracker.needs_detection()
    assert list(tracker.predicted_box()) == person(100, y=90)  # same frame: the detection box itself
    tracker.update(*joints(person(130)), (1000, 600))  # the person moved 30 px right
    assert list(tracker.box) == pytest.approx(person(130, y=90))  # size and offset kept, centre follows the joints
    assert not tracker.needs_detection()
    tracker.predicted_box()
    tracker.update(*joints(person(130)), (1000, 600))
    assert tracker.needs_detection()  # third frame since the detector ran
    tracker.choose(boxes(person(100)))
    tracker.update(*joints(person(100), conf=.1), (1000, 600))  # weak pose
    assert tracker.needs_detection()
    assert tracker.summary()["detect_every"] == 3 and tracker.stats["predicted_frames"] == 2
    with pytest.raises(ValueError):
        PersonTracker(detect_every=0)


class FakeModels:
    """Detector and pose callables with the rtmlib signatures."""

    def __init__(self, detections, count=26, conf=.8):
        self.detections, self.count, self.conf, self.crops = detections, count, conf, []

    def detector(self, image):
        return np.asarray(self.detections, dtype=float)

    def pose(self, image, bboxes):
        self.crops.append(bboxes[0])
        points, scores = joints(bboxes[0], self.count, self.conf)
        points[20:] += [5, 7]  # feet distinguishable from the body joints
        return points[None], scores[None]


def fake_engine(models, skeleton="Halpe26"):
    engine = PoseEngine(Path("unused"))
    engine._ready, engine._detector, engine._pose, engine.skeleton = True, models.detector, models.pose, skeleton
    return engine


def test_halpe26_output_splits_body_and_feet():
    image = np.zeros((600, 1000, 3), dtype=np.uint8)
    models = FakeModels([person(100)])
    result = fake_engine(models).estimate(image)
    assert result.reason == "tracked" and result.keypoints.shape == (17, 3) and result.feet.shape == (6, 3)
    points, scores = models.pose(image, [person(100)])
    expected = np.column_stack((points[0] / [1000, 600], scores[0]))
    assert HALPE26_FEET == [20, 21, 22, 23, 24, 25]  # L/R big toe, L/R small toe, L/R heel
    assert np.allclose(result.keypoints, expected[:17]) and np.allclose(result.feet, expected[20:26])
    assert set(result.timings) == {"detector", "pose"}


def test_coco17_has_no_feet_and_wrong_shapes_fail_loudly():
    image = np.zeros((600, 1000, 3), dtype=np.uint8)
    result = fake_engine(FakeModels([person(100)], count=17), "COCO17").estimate(image)
    assert result.keypoints.shape == (17, 3) and result.feet is None
    with pytest.raises(RuntimeError):
        fake_engine(FakeModels([person(100)], count=17), "Halpe26").estimate(image)


def test_points_outside_image_get_zero_confidence():
    image = np.zeros((600, 1000, 3), dtype=np.uint8)
    result = fake_engine(FakeModels([[900, 400, 1100, 700]])).estimate(image)  # feet below the frame
    assert (result.feet[:, 2] == 0).all() and (result.feet[:, :2] <= 1).all()


def test_engine_without_tracker_keeps_per_frame_rule_and_with_tracker_keeps_target():
    image = np.zeros((600, 1000, 3), dtype=np.uint8)
    models = FakeModels([person(100), person(400, w=90)])
    engine = fake_engine(models)
    assert engine.estimate(image).reason == "multiple_people"
    tracker = PersonTracker()
    models.detections = [person(100)]
    assert engine.estimate(image, tracker).reason == "tracked"
    models.detections = [person(104), person(400, w=90)]
    assert engine.estimate(image, tracker).reason == "tracked"
    assert models.crops[-1] == person(104)


def test_skipped_detection_crops_from_previous_joints():
    image = np.zeros((600, 1000, 3), dtype=np.uint8)
    models = FakeModels([person(100)])
    engine, tracker = fake_engine(models), PersonTracker(detect_every=2)
    assert engine.estimate(image, tracker).detected
    models.detections = []  # would be "no_person" if the detector ran
    second = engine.estimate(image, tracker)
    assert not second.detected and second.reason == "tracked" and "detector" not in second.timings
    assert engine.estimate(image, tracker).reason == "no_person"  # detector again on the next frame


def write_manifest(directory: Path, **pose_models):
    (directory / "det.onnx").write_bytes(b"detector")
    files = {}
    for name, payload in pose_models.items():
        (directory / f"{name}.onnx").write_bytes(payload)
        files[name] = {"file": f"{name}.onnx", "sha256": hashlib.sha256(payload).hexdigest(), "kind": "RTMPose",
                       "input_size": [192, 256], "skeleton": "Halpe26", "label": name, "name": name}
    first = next(iter(files.values()))
    manifest = {"detector": {"file": "det.onnx", "sha256": hashlib.sha256(b"detector").hexdigest(), "kind": "YOLOX",
                             "input_size": [416, 416], "label": "det"}, "pose": first, "pose_models": files, "version": "v"}
    (directory / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return manifest


def test_unknown_pose_model_and_tampered_file_are_explicit(tmp_path):
    write_manifest(tmp_path, a=b"model-a", b=b"model-b")
    engine = PoseEngine(tmp_path, pose_name="missing")
    assert not engine.ensure_loaded() and "missing" in engine.status()
    (tmp_path / "b.onnx").write_bytes(b"tampered")
    engine = PoseEngine(tmp_path, pose_name="b")
    assert not engine.ensure_loaded() and "해시" in engine.status() and "b.onnx" in engine.status()
    write_manifest(tmp_path, a=b"model-a", b=b"model-b")
    (tmp_path / "det.onnx").write_bytes(b"tampered detector")
    engine = PoseEngine(tmp_path, pose_name="a")
    assert not engine.ensure_loaded() and "det.onnx" in engine.status()


def test_model_version_never_borrows_the_active_models_string():
    detector = {"kind": "YOLOX", "label": "det"}
    active = {"file": "m.onnx", "name": "m", "label": "M"}
    manifest = {"version": "det+M", "pose": active}
    assert model_version_of(manifest, detector, active) == "det+M"
    old = {"file": "s.onnx", "name": "s"}  # a candidate migrated without a label
    assert model_version_of(manifest, detector, old) == "YOLOX+s"
    assert model_version_of({"version": "legacy", "pose": old}, {"kind": "YOLOX"}, old) == "legacy"


def test_env_int_falls_back_instead_of_stopping_the_server(monkeypatch):
    for raw, expected in [("2.0", 2), ("", 1), ("abc", 1), ("inf", 1), ("99", 10), ("0", 1), (" 3 ", 3)]:
        monkeypatch.setenv("MOTIONLAB_TEST_INT", raw)
        assert env_int("MOTIONLAB_TEST_INT", 1, 1, 10) == expected, raw


def test_download_script_reuses_matching_file_and_rejects_changed_one(tmp_path):
    sys.path.insert(0, str(ROOT / "scripts"))
    try:
        import download_models
    finally:
        sys.path.pop(0)
    (tmp_path / "m.onnx").write_bytes(b"weights")
    digest = hashlib.sha256(b"weights").hexdigest()
    record = download_models.ensure_model("x.zip", "m.onnx", tmp_path, {"file": "m.onnx", "sha256": digest, "source": "s"})
    assert record["sha256"] == digest and record["source"] == "s"
    with pytest.raises(ValueError):
        download_models.ensure_model("x.zip", "m.onnx", tmp_path, {"file": "m.onnx", "sha256": "0" * 64})
    (tmp_path / "rtmpose-m.onnx").write_bytes(b"not the published model")  # no manifest record: the pinned hash decides
    with pytest.raises(ValueError):
        download_models.ensure_model("x.zip", "rtmpose-m.onnx", tmp_path, None)


def test_download_script_migrates_an_old_manifest(tmp_path, monkeypatch):
    sys.path.insert(0, str(ROOT / "scripts"))
    try:
        import download_models
    finally:
        sys.path.pop(0)
    sha = lambda data: hashlib.sha256(data).hexdigest()
    (tmp_path / "yolox-tiny.onnx").write_bytes(b"det")
    (tmp_path / "rtmpose-s.onnx").write_bytes(b"pose-s")
    old = {"detector": {"file": "yolox-tiny.onnx", "sha256": sha(b"det"), "kind": "YOLOX", "input_size": [416, 416]},
           "pose": {"file": "rtmpose-s.onnx", "sha256": sha(b"pose-s"), "kind": "RTMPose", "input_size": [192, 256],
                    "skeleton": "COCO17"}, "version": "YOLOX-tiny-HumanArt+RTMPose-s-body7-20230504"}
    (tmp_path / "manifest.json").write_text(json.dumps(old), encoding="utf-8")
    (tmp_path / "licenses").mkdir()
    for name in download_models.SOURCES:
        (tmp_path / "licenses" / name).write_text("license", encoding="utf-8")

    def fake_extract(archive, filename, directory):  # stands in for the network download
        data = f"fake {filename}".encode()
        (directory / filename).write_bytes(data)
        return {"file": filename, "source": "test://" + archive, "archive_sha256": "0" * 64, "sha256": sha(data)}

    monkeypatch.setattr(download_models, "extract_model", fake_extract)
    monkeypatch.setattr(sys, "argv", ["download_models.py", "--model-dir", str(tmp_path), "--pose", "rtmpose-m-halpe26"])
    download_models.main()
    manifest = json.loads((tmp_path / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["pose"]["name"] == "rtmpose-m-halpe26" and manifest["pose"]["skeleton"] == "Halpe26"
    assert manifest["version"] == "YOLOX-tiny-HumanArt+RTMPose-m-body7-Halpe26-20230605"
    legacy = manifest["pose_models"]["rtmpose-s-coco17"]
    assert legacy["name"] == "rtmpose-s-coco17" and legacy["label"] == "RTMPose-s-body7-20230504"
    assert legacy["skeleton"] == "COCO17" and legacy["sha256"] == sha(b"pose-s")
    assert model_version_of(manifest, manifest["detector"], legacy) == "YOLOX-tiny-HumanArt+RTMPose-s-body7-20230504"


def test_analysis_frames_carry_feet_and_multiple_people_reason(tmp_path):
    from app.analysis import analyze_video

    class Engine:
        model_version, skeleton, has_feet = "unit-test-only", "Halpe26", True

        def __init__(self):
            self.calls = 0

        def ensure_loaded(self):
            return True

        def estimate(self, image, tracker=None):
            self.calls += 1
            assert isinstance(tracker, PersonTracker)
            if self.calls % 3 == 0:
                return PoseResult(None, None, "multiple_people")
            return PoseResult(standing(), np.full((6, 3), .5))

    path = tmp_path / "clip.avi"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10., (64, 64))
    for _ in range(9):
        writer.write(np.zeros((64, 64, 3), dtype=np.uint8))
    writer.release()
    result = analyze_video(path, "squat", engine=Engine(), with_3d=False)
    assert result["pose_skeleton"] == "Halpe26" and result["foot_skeleton"] == "Halpe26-feet"
    for frame in result["frames"]:
        if frame["keypoints"]:
            assert len(frame["foot_keypoints"]) == 6
        else:
            assert frame["foot_keypoints"] == [] and frame["tracking_reason"] == "multiple_people"
    assert result["tracking_diagnostics"]["reason_counts"]["multiple_people"] == 3
    assert result["tracking_diagnostics"]["person"]["mode"] == "iou-single"


def upright():
    """Standing tall in side view (the squat start pose), both sides visible."""
    points = np.zeros((17, 3))
    for index, (x, y) in {5: (.5, .3), 7: (.5, .42), 9: (.5, .52), 11: (.5, .55), 13: (.5, .75), 15: (.5, .95)}.items():
        points[index] = points[index + 1] = (x, y, .95)
    return points


class LiveEngine:
    """One person who stands still in the squat start pose; feet only when `has_feet`."""
    ready = True

    def __init__(self, has_feet):
        self.has_feet, self.locked_calls = has_feet, []  # tracker.locked at each estimate call

    def ensure_loaded(self):
        return True

    def status(self):
        return "test only"

    def detect(self, image):
        return np.array([[16., 2., 48., 63.]])

    def pose_box(self, image, box):
        return PoseResult(upright(), np.full((6, 3), .5) if self.has_feet else None)

    def estimate(self, image, tracker=None):
        self.locked_calls.append(tracker.locked)
        return PoseResult(upright(), np.full((6, 3), .5) if self.has_feet else None)


def live(tmp_path, monkeypatch, engine, timestamps):
    from fastapi.testclient import TestClient
    from app.main import create_app
    monkeypatch.delenv("INFERENCE_PROXY_TOKEN", raising=False)
    monkeypatch.delenv("BACKEND_PUBLIC_URL", raising=False)
    monkeypatch.setenv("STORAGE_MODE", "local")
    monkeypatch.setattr("app.main._engine", lambda: engine)
    ok, jpeg = cv2.imencode(".jpg", np.zeros((64, 64, 3), dtype=np.uint8))
    assert ok
    frames = []
    with TestClient(create_app(tmp_path / "data", start_worker=False)) as client:
        ticket = client.post("/api/live/ticket", json={"exercise": "squat"}).json()["ticket"]
        with client.websocket_connect("/ws/live?ticket=" + ticket) as socket:
            assert socket.receive_json()["type"] == "ready"
            for timestamp in timestamps:
                socket.send_json({"type": "frame", "timestamp": timestamp, "image": base64.b64encode(jpeg).decode()})
                frames.append(socket.receive_json()["frame"])
            socket.send_json({"type": "stop"})
            assert socket.receive_json()["type"] == "stopped"
    return frames


def test_live_result_includes_feet(tmp_path, monkeypatch):
    frames = live(tmp_path, monkeypatch, LiveEngine(True), [t / 5 for t in range(12)])  # start pose held 2 s, then one more
    assert frames[0]["target"] == {"state": "locked", "hold": 0., "required": 2., "lost": False, "alone": True}
    for frame in frames:  # one person in view is chosen at once: joints and feet from the first frame
        assert frame["target"]["state"] == "locked"
        assert len(frame["keypoints"]) == 17 and frame["foot_keypoints"] == [[.5, .5, .5]] * 6


def test_live_tracker_resets_after_a_long_gap(tmp_path, monkeypatch):
    engine = LiveEngine(False)
    frames = live(tmp_path, monkeypatch, engine, [t / 5 for t in range(11)] + [2.2, 3.5])  # 1.3 s pause before the last frame
    assert all("foot_keypoints" not in frame for frame in frames)  # a model without feet adds no foot field
    assert all(frame["target"]["state"] == "locked" for frame in frames)
    assert frames[0]["target"]["alone"] and frames[12]["target"].get("alone")  # after the pause the person is chosen again
    assert engine.locked_calls == [True] * 11  # frames 0.2..2.2 used the track; frame 0 and the frame after the pause chose


@pytest.fixture(autouse=True)
def raw_person_box(monkeypatch):
    """These tests pin identity rules with exact detection boxes; box steadying (흔들림 보정) is tested in test_smoothing."""
    import app.inference
    monkeypatch.setattr(app.inference, "BOX_SMOOTHING", False)
