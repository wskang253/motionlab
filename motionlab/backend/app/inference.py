"""Real local ONNX inference. No network calls and no synthetic fallback at runtime."""
from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import json
import logging
import os
from pathlib import Path
import threading
import time
import numpy as np

MODEL_DIR = Path(os.environ.get("MOTIONLAB_MODEL_DIR", Path(__file__).resolve().parents[1] / "models"))
# Halpe26 = COCO17 order for 0..16, then head, neck, hip (17..19) and the feet (20..25).
SKELETONS = {"COCO17": 17, "Halpe26": 26}
HALPE26_FEET = [20, 21, 22, 23, 24, 25]  # left/right big toe, left/right small toe, left/right heel
FOOT_SKELETON = "Halpe26-feet"
AMBIGUITY = 0.55  # a second person this large relative to the largest makes acquisition ambiguous


def env_int(name: str, default: int, low: int, high: int) -> int:
    """Integer setting from the environment, clamped; a malformed value falls back to the default instead of stopping the server."""
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return min(high, max(low, int(float(raw))))
    except (ValueError, OverflowError):
        logging.getLogger("motionlab").warning("%s=%r is not a number; using %d", name, raw, default)
        return default


class ModelUnavailable(RuntimeError):
    pass


@dataclass
class PoseResult:
    """One frame: COCO17 [x, y, conf] normalised to the image (None when no pose) and the six Halpe26 foot points
    (None when the model has no feet or no pose). `reason` says why there is no pose."""
    keypoints: np.ndarray | None
    feet: np.ndarray | None = None
    reason: str = "tracked"  # tracked | no_person | multiple_people | invalid_pose
    detected: bool = True  # the person detector ran on this frame
    timings: dict = field(default_factory=dict)  # milliseconds: detector, pose


def box_iou(boxes: np.ndarray, box: np.ndarray) -> np.ndarray:
    """IoU of each xyxy box in `boxes` with one xyxy `box`."""
    x1 = np.maximum(boxes[:, 0], box[0]); y1 = np.maximum(boxes[:, 1], box[1])
    x2 = np.minimum(boxes[:, 2], box[2]); y2 = np.minimum(boxes[:, 3], box[3])
    inter = np.maximum(x2 - x1, 0) * np.maximum(y2 - y1, 0)
    area = lambda b: np.maximum(b[..., 2] - b[..., 0], 0) * np.maximum(b[..., 3] - b[..., 1], 0)
    union = area(boxes) + area(box) - inter
    return np.where(union > 0, inter / np.maximum(union, 1e-9), 0.)


# 흔들림 보정 ③: steady the person box between detections of the same person (PersonTracker._steady). Off: MOTIONLAB_BOX_SMOOTHING=0.
BOX_SMOOTHING = os.getenv("MOTIONLAB_BOX_SMOOTHING", "1").strip() not in ("0", "false", "off")
BOX_FOLLOW = .5


class PersonTracker:
    """Keeps one target person across the frames of one video or one live connection (never shared between sessions).

    Acquisition still refuses ambiguity (two people of similar size). Once a person is tracked, the detection overlapping the
    previous box most (IoU) keeps the identity even with someone else in view, instead of the frame being dropped. With
    `detect_every` > 1 the detector runs on every n-th frame; in between the last detection box keeps its size and follows the
    centre of the previous frame's confident joints (a joint-extent box changes scale every frame and made the angles jittery).
    Any miss or weak pose forces the detector on the next frame.

    `seed()` starts from a person chosen by the user (upload) or by the live start-pose check; such a track is locked: it is
    never dropped and never handed to the largest person, only detections overlapping or centred in its last box are taken."""

    def __init__(self, detect_every: int = 1, iou_threshold: float = .3, max_missed: int = 5, box_smoothing: bool | None = None):
        if detect_every < 1 or not 0 < iou_threshold < 1 or max_missed < 0:
            raise ValueError("추적 설정이 올바르지 않습니다.")
        self.detect_every, self.iou_threshold, self.max_missed = int(detect_every), float(iou_threshold), int(max_missed)
        self.box_smoothing = BOX_SMOOTHING if box_smoothing is None else bool(box_smoothing)
        self.stats = {"detector_frames": 0, "predicted_frames": 0, "acquired": 0, "reacquired": 0, "lost": 0,
                      "ambiguous_frames": 0, "kept_with_others": 0, "seeded": 0}
        self.reset()

    def reset(self) -> None:
        self.box: np.ndarray | None = None  # last known target box (pixel xyxy)
        self.missed = 0
        self._since_detection = 0
        self._force = True
        self._size: np.ndarray | None = None  # width, height of the last detection box
        self._offset = np.zeros(2)  # detection box centre minus joint centre on that frame
        self._fresh = False  # the box came from the detector on this frame
        self.locked = False  # seeded with a chosen person

    def seed(self, box) -> None:
        """Lock onto a chosen person (pixel xyxy); the detector runs on the next frame."""
        self.reset()
        self._take(np.asarray(box, dtype=np.float64))
        self._force, self.locked = True, True
        self.stats["seeded"] += 1

    def needs_detection(self) -> bool:
        return self.box is None or self._force or self._since_detection >= self.detect_every - 1

    def predicted_box(self) -> np.ndarray:
        self.stats["predicted_frames"] += 1
        self._since_detection += 1
        return self.box

    def choose(self, boxes: np.ndarray) -> tuple[np.ndarray | None, str]:
        """Pick the target among this frame's detections (pixel xyxy)."""
        self.stats["detector_frames"] += 1
        self._since_detection = 0
        if not len(boxes):
            return self._miss("no_person")
        areas = np.maximum(boxes[:, 2] - boxes[:, 0], 0) * np.maximum(boxes[:, 3] - boxes[:, 1], 0)
        order = np.argsort(areas)[::-1]
        ambiguous = len(order) > 1 and areas[order[1]] > areas[order[0]] * AMBIGUITY
        if self.box is not None:
            overlap = box_iou(boxes, self.box)
            best = int(np.argmax(overlap))
            if overlap[best] >= self.iou_threshold:
                if len(boxes) > 1 and (ambiguous or int(order[0]) != best):  # the per-frame rule would have dropped or swapped it
                    self.stats["kept_with_others"] += 1
                return self._take(self._steady(boxes[best]) if self.box_smoothing else boxes[best])
            # A lone person is taken back only near the last box: after one missed detection a bystander elsewhere
            # must not become the target (the track is dropped after max_missed misses and acquired again).
            previous = max(float((self.box[2] - self.box[0]) * (self.box[3] - self.box[1])), 1.)
            centres = (boxes[:, :2] + boxes[:, 2:]) / 2
            near = np.all(centres >= self.box[:2], axis=1) & np.all(centres <= self.box[2:], axis=1)
            near &= (areas / previous >= 1 / 3) & (areas / previous <= 3)
            # unlocked: only a lone person; locked (a chosen person): also the one candidate near the box among others
            if near.sum() == 1 and (len(boxes) == 1 or self.locked):
                self.stats["reacquired"] += 1
                return self._take(boxes[int(np.argmax(near))])
            # a locked person who left and came back elsewhere: after max_missed misses a lone person of similar size
            if self.locked and self.missed >= self.max_missed and len(boxes) == 1 and 1 / 3 <= areas[0] / previous <= 3:
                self.stats["reacquired"] += 1
                return self._take(boxes[0])
            return self._miss("multiple_people" if len(boxes) > 1 else "no_person")
        if ambiguous:
            self.stats["ambiguous_frames"] += 1
            return None, "multiple_people"
        self.stats["acquired"] += 1
        return self._take(boxes[order[0]])

    def _steady(self, box: np.ndarray) -> np.ndarray:
        """Same person as the last frame: damp the detector's frame-to-frame box wobble, which moves RTMPose's crop and makes the
        joints shake. The centre follows with weight BOX_FOLLOW; the size grows at once (never crop a rising lifter) and
        shrinks with the same weight. A real jump (IoU below .5) is taken as detected."""
        previous = self.box
        if previous is None or self._size is None or box_iou(box[None], previous)[0] < .5:
            return box
        centre = (previous[:2] + previous[2:]) / 2 + BOX_FOLLOW * ((box[:2] + box[2:]) / 2 - (previous[:2] + previous[2:]) / 2)
        detected = box[2:] - box[:2]
        size = np.maximum(detected, self._size + BOX_FOLLOW * (detected - self._size))
        self.stats["steadied"] = self.stats.get("steadied", 0) + 1
        return np.r_[centre - size / 2, centre + size / 2]

    def _take(self, box: np.ndarray) -> tuple[np.ndarray, str]:
        self.box, self.missed = np.array(box, dtype=np.float64), 0
        self._size, self._fresh = self.box[2:] - self.box[:2], True
        return self.box, "tracked"

    def _miss(self, reason: str) -> tuple[None, str]:
        self._force = True
        if self.box is not None:
            self.missed += 1
            if self.missed > self.max_missed and not self.locked:
                self.stats["lost"] += 1
                self.box, self.missed = None, 0
        return None, reason

    def update(self, points: np.ndarray, scores: np.ndarray, size: tuple[int, int]) -> None:
        """Move the reference box with this frame's confident joints (pixels), keeping the detection box size."""
        good = scores >= .3
        if good.sum() < 5 or self._size is None:
            self._force, self._fresh = True, False
            return
        xy = points[good]
        centre = (xy.min(axis=0) + xy.max(axis=0)) / 2
        if self._fresh:
            self._offset, self._fresh = (self.box[:2] + self.box[2:]) / 2 - centre, False
        middle, width, height = centre + self._offset, *size
        box = np.clip(np.r_[middle - self._size / 2, middle + self._size / 2], 0, [width, height, width, height])
        if box[2] - box[0] < 8 or box[3] - box[1] < 8:
            self._force = True
            return
        self.box, self._force = box, False

    def summary(self) -> dict:
        return {"mode": "iou-single", "detect_every": self.detect_every, "box_smoothing": self.box_smoothing, **self.stats}


def model_version_of(manifest: dict, detector: dict, pose: dict) -> str:
    """Version string stored in every analysis: detector + pose labels; a non-active candidate without a label never borrows
    the active model's manifest version."""
    if detector.get("label") and pose.get("label"):
        return f"{detector['label']}+{pose['label']}"
    if pose is manifest.get("pose"):
        return manifest.get("version", f"{detector['kind']}+RTMPose")
    return f"{detector['kind']}+{pose.get('name') or pose['file']}"


def _verify(path: Path, expected: str | None) -> None:
    if expected and hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f"모델 파일 해시가 manifest와 다릅니다: {path.name}")


class PoseEngine:
    def __init__(self, model_dir: Path | None = None, pose_name: str | None = None):
        self.model_dir = Path(model_dir or MODEL_DIR)
        # A named candidate from manifest["pose_models"] (e.g. for comparisons); default is manifest["pose"].
        self.pose_name = pose_name or os.environ.get("MOTIONLAB_POSE_MODEL") or None
        self._lock = threading.RLock()
        self._ready = False
        self._status = "모델 파일을 확인하고 있습니다."
        self._detector = None
        self._pose = None
        self.skeleton = "COCO17"
        self.model_version = "not-loaded"
        self.last_error: str | None = None

    @property
    def ready(self) -> bool:
        return self._ready

    @property
    def has_feet(self) -> bool:
        return self.skeleton == "Halpe26"

    def status(self) -> str:
        if not self._ready and not (self.model_dir / "manifest.json").is_file():
            return "포즈 모델 미설치: backend/scripts/download_models.py를 실행해 주세요."
        return self._status

    def ensure_loaded(self) -> bool:
        if self._ready:
            return True
        with self._lock:
            if self._ready:
                return True
            manifest_path = self.model_dir / "manifest.json"
            if not manifest_path.is_file():
                self._status = "포즈 모델 미설치: backend/scripts/download_models.py를 실행해 주세요."
                return False
            self._status = "공개 ONNX 모델을 불러오는 중입니다."
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                detector, pose = manifest["detector"], manifest["pose"]
                if self.pose_name and self.pose_name != pose.get("name"):
                    pose = manifest.get("pose_models", {}).get(self.pose_name)
                    if pose is None:
                        raise ValueError(f"manifest에 '{self.pose_name}' 포즈 모델이 없습니다. download_models.py --pose {self.pose_name}")
                skeleton = pose.get("skeleton", "COCO17")
                if skeleton not in SKELETONS:
                    raise ValueError(f"지원하지 않는 관절 구성입니다: {skeleton}")
                det_path = (self.model_dir / detector["file"]).resolve()
                pose_path = (self.model_dir / pose["file"]).resolve()
                root = self.model_dir.resolve()
                if not det_path.is_relative_to(root) or not pose_path.is_relative_to(root):
                    raise ValueError("모델 경로가 모델 디렉터리를 벗어났습니다.")
                if not det_path.is_file() or not pose_path.is_file():
                    raise FileNotFoundError("manifest에 지정한 ONNX 파일이 없습니다.")
                _verify(det_path, detector.get("sha256"))
                _verify(pose_path, pose.get("sha256"))
                from rtmlib import RTMDet, RTMPose, YOLOX
                detector_name = detector["kind"]
                if detector_name not in {"RTMDet", "YOLOX"}:
                    raise ValueError("지원하지 않는 detector입니다.")
                detector_class = RTMDet if detector_name == "RTMDet" else YOLOX
                self._detector = detector_class(str(det_path), model_input_size=tuple(detector["input_size"]), backend="onnxruntime", device="cpu")
                self._pose = RTMPose(str(pose_path), model_input_size=tuple(pose["input_size"]), to_openpose=False, backend="onnxruntime", device="cpu")
                from . import onnx_device
                if onnx_device.auto_enabled():
                    # rtmlib only knows cpu/cuda; the local helper swaps in sessions on the best provider (DirectML too).
                    self._detector.session = onnx_device.session(det_path)
                    self._pose.session = onnx_device.session(pose_path)
                self.device = onnx_device.label(self._pose.session.get_providers())
                self.skeleton = skeleton
                self.model_version = model_version_of(manifest, detector, pose)
                self._ready = True
                self.last_error = None
                self._status = f"준비 완료 · {self.model_version} · {self.device}"
            except Exception as exc:
                self.last_error = f"{type(exc).__name__}: {exc}"
                from .errors import public_message  # raw text stays in last_error / the log
                self._status = "모델 로드 실패: " + public_message(exc, "모델 파일과 설치 상태를 확인해 주세요.")
                self._ready = False
            return self._ready

    def _check(self, image: np.ndarray) -> None:
        if image is None or image.ndim != 3 or image.shape[2] != 3:
            raise ValueError("BGR 3채널 영상이 필요합니다.")
        if not self.ensure_loaded():
            raise ModelUnavailable(self.status())

    def _detect(self, image: np.ndarray) -> np.ndarray:
        boxes = np.asarray(self._detector(image), dtype=np.float64)
        boxes = boxes.reshape(-1, boxes.shape[-1])[:, :4] if boxes.size else np.empty((0, 4))
        return boxes[np.isfinite(boxes).all(axis=1)]

    def detect(self, image: np.ndarray) -> np.ndarray:
        """Every person box in one image (pixel xyxy), no selection."""
        self._check(image)
        with self._lock:
            return self._detect(image)

    def pose_box(self, image: np.ndarray, box) -> PoseResult:
        """Pose of the person in one given box (pixel xyxy), no tracking."""
        self._check(image)
        with self._lock:
            started = time.perf_counter()
            points, scores = self._pose(image, bboxes=[np.asarray(box, dtype=np.float64).tolist()])
            elapsed = (time.perf_counter() - started) * 1000
        return self._result(image, points, scores, None, True, {"pose": elapsed})

    def estimate(self, image: np.ndarray, tracker: PersonTracker | None = None) -> PoseResult:
        """Pose of the one target person. Without a tracker every frame is judged alone (largest person, ambiguity rejected)."""
        self._check(image)
        timings: dict = {}
        with self._lock:
            detected = tracker is None or tracker.needs_detection()
            if detected:
                started = time.perf_counter()
                boxes = self._detect(image)
                timings["detector"] = (time.perf_counter() - started) * 1000
                if tracker is not None:
                    box, reason = tracker.choose(boxes)
                elif not len(boxes):
                    box, reason = None, "no_person"
                else:
                    # The demo analyzes one person. Reject ambiguity rather than switch people.
                    areas = np.maximum(boxes[:, 2] - boxes[:, 0], 0) * np.maximum(boxes[:, 3] - boxes[:, 1], 0)
                    order = np.argsort(areas)[::-1]
                    ambiguous = len(order) > 1 and areas[order[1]] > areas[order[0]] * AMBIGUITY
                    box, reason = (None, "multiple_people") if ambiguous else (boxes[order[0]], "tracked")
            else:
                box, reason = tracker.predicted_box(), "tracked"
            if box is None:
                return PoseResult(None, None, reason, detected, timings)
            started = time.perf_counter()
            points, scores = self._pose(image, bboxes=[np.asarray(box, dtype=np.float64).tolist()])
            timings["pose"] = (time.perf_counter() - started) * 1000
        return self._result(image, points, scores, tracker, detected, timings)

    def _result(self, image, points, scores, tracker: PersonTracker | None, detected: bool, timings: dict) -> PoseResult:
        height, width = image.shape[:2]
        points, scores = np.asarray(points, dtype=np.float64)[0], np.asarray(scores, dtype=np.float64)[0]
        count = SKELETONS[self.skeleton]
        if points.shape != (count, 2) or scores.shape != (count,):
            raise RuntimeError(f"{self.skeleton} {count}관절 모델 출력이 필요합니다.")
        if not np.isfinite(points).all() or not np.isfinite(scores).all():
            if tracker is not None:
                tracker._force = True
            return PoseResult(None, None, "invalid_pose", detected, timings)
        if tracker is not None:
            tracker.update(points, scores, (width, height))
        normalized = points / np.array([width, height])
        confidence = np.clip(scores, 0.0, 1.0)
        outside = (normalized < 0).any(axis=1) | (normalized > 1).any(axis=1)
        confidence[outside] = 0.0
        result = np.column_stack((np.clip(normalized, 0.0, 1.0), confidence))
        feet = result[HALPE26_FEET] if self.has_feet else None
        return PoseResult(result[:17], feet, "tracked", detected, timings)

    def infer_frame(self, image: np.ndarray) -> np.ndarray | None:
        """COCO17 keypoints of the largest unambiguous person in a single image (no tracking)."""
        return self.estimate(image).keypoints


_engine: PoseEngine | None = None
_singleton_lock = threading.Lock()


def get_engine() -> PoseEngine:
    global _engine
    with _singleton_lock:
        if _engine is None:
            _engine = PoseEngine()
    return _engine
