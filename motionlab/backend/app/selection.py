"""Choosing the exerciser when several people are visible.

Uploads: `scan_people` looks at the first seconds with the person detector only. When two or more people of comparable size
are visible, the analysis waits for the user to pick one (session status 'needs_selection') and then follows that person with
a locked `PersonTracker`. The person at a detected plate is offered first (preselected), the others by size. Live: `StartPoseSelector` picks the person who holds the exercise's start pose still for two seconds,
then `CameraCheck` holds counting back until the camera angle lets the counted joint angle be read (start pose seen for one
second; bench press and deadlift only from the side).
Selection only decides which detected person to follow; it never invents a pose or a count.
"""
from __future__ import annotations
import logging
from pathlib import Path
from typing import Callable
import cv2
import numpy as np
from .counter import RULES, joint_angle
from .inference import box_iou

log = logging.getLogger("motionlab")

SCAN_SECONDS = 3.0  # people present at the start are the ones the tracker could confuse
SCAN_STEP = .5
CANDIDATE_SHARE = .25  # smaller people (far background, posters) are not offered as the exerciser
MAX_CANDIDATES = 4
HOLD_SECONDS = 2.0
GRACE_SECONDS = .35  # one dropped frame inside a hold does not restart it
STILL_SHIFT = .06  # hip centre movement allowed during the hold, as a share of the image height
STILL_ANGLE = 15.  # drift of the primary angle allowed during the hold (degrees)
MIN_CONF = .35
# COCO17 joint indices per side
JOINTS = {"left": {"shoulder": 5, "elbow": 7, "wrist": 9, "hip": 11, "knee": 13, "ankle": 15},
          "right": {"shoulder": 6, "elbow": 8, "wrist": 10, "hip": 12, "knee": 14, "ankle": 16}}
NEEDED = {"squat": ("shoulder", "hip", "knee", "ankle"), "bench_press": ("shoulder", "elbow", "wrist", "hip"),
          "deadlift": ("shoulder", "hip", "knee", "wrist")}


def areas_of(boxes: np.ndarray) -> np.ndarray:
    return np.maximum(boxes[:, 2] - boxes[:, 0], 0) * np.maximum(boxes[:, 3] - boxes[:, 1], 0)


def candidates_of(boxes: np.ndarray, share: float = CANDIDATE_SHARE, limit: int = MAX_CANDIDATES) -> np.ndarray:
    """Plausible exercisers in one frame (pixel xyxy), largest first."""
    if not len(boxes):
        return np.empty((0, 4))
    areas = areas_of(boxes)
    order = [int(i) for i in np.argsort(areas)[::-1] if areas[i] >= areas.max() * share][:limit]
    return boxes[order]


PLATE_SCORE = .3  # a confident plate detection (the plate tracker's score_high)
PLATE_NEAR = .5  # a plate centre within half a body height of the person's box counts as "at the bar"
PLATE_TIE = .05  # gaps this close are a tie: the larger person stays first, as before
PLATE_COVER = .5  # a "person" box that is mostly a plate box (the plate itself seen as a person) is not the lifter


def plate_boxes(image: np.ndarray) -> list[tuple[float, float, float, float, float]]:
    """Confident plates in one frame (pixel xyxy + score) from the team plate detector; [] without the model or on any
    detector failure (the selection then keeps the size order)."""
    from .plate import model_path
    path = model_path()
    if not path.is_file():
        return []
    try:
        from .plate_device import configured_device
        from .plate_vendor.core.recog.plate import OnnxPlateDetector
        found = OnnxPlateDetector(str(path), device=configured_device())(image)
    except Exception as error:  # noqa: BLE001  the ranking is a convenience, never a reason to fail the upload
        log.warning("Plate detection for the person selection failed: %s", error)
        return []
    return [(*map(float, d.box), float(d.score)) for d in found if d.score >= PLATE_SCORE]


def plate_gap(box, plates) -> float:
    """Distance from the nearest plate centre to the person's box, in box heights (0 when the centre is inside)."""
    x0, y0, x1, y1 = (float(v) for v in box[:4])
    gaps = [float(np.hypot(max(x0 - cx, 0., cx - x1), max(y0 - cy, 0., cy - y1))) / max(y1 - y0, 1.)
            for cx, cy in (((p[0] + p[2]) / 2, (p[1] + p[3]) / 2) for p in plates)]
    return min(gaps, default=float("inf"))


def plate_cover(box, plates) -> float:
    """Largest share of the person's box covered by one plate box."""
    x0, y0, x1, y1 = (float(v) for v in box[:4])
    area = max((x1 - x0) * (y1 - y0), 1e-9)
    return max((max(min(x1, p[2]) - max(x0, p[0]), 0.) * max(min(y1, p[3]) - max(y0, p[1]), 0.) / area for p in plates),
               default=0.)


def nearest_to_plate(boxes: np.ndarray, plates) -> int | None:
    """Index of the candidate at the plate (boxes largest first), or None when no candidate is near a plate.

    A near tie keeps the larger person; a box that is mostly a plate is skipped."""
    gaps = [plate_gap(box, plates) if plate_cover(box, plates) < PLATE_COVER else float("inf") for box in boxes]
    best = min(gaps, default=float("inf"))
    if best > PLATE_NEAR:
        return None
    return next(i for i, gap in enumerate(gaps) if gap <= best + PLATE_TIE)


def scan_people(path: Path, engine, is_cancelled: Callable[[], bool] = lambda: False, plates: Callable | None = None) -> dict | None:
    """Selection request when the first seconds show two or more comparable people, else None.

    Returns {time, width, height, scanned_frames, candidates: [{box: normalised xyxy, area: share of the largest,
    largest: bool (exactly one), plate_near?: true}], plate?: {box, score}} for the earliest such frame: the chosen box seeds the tracker from the first
    analysed frame, so it must come from as early as possible. Candidates are ordered largest first, except that the person
    at a confidently detected plate in that frame comes first (2026-12-07, user decision): the picker preselects the first
    candidate, the user still confirms. `plates` (image -> plate_boxes rows) exists for tests."""
    capture = cv2.VideoCapture(str(path))
    try:
        fps = float(capture.get(cv2.CAP_PROP_FPS)) or 30.
        width, height = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)), int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
        best, next_time, index, scanned, previous = None, 0., 0, 0, -1.
        while capture.grab():
            if is_cancelled():
                return None
            stamp = capture.get(cv2.CAP_PROP_POS_MSEC) / 1000
            time = stamp if np.isfinite(stamp) and stamp > previous else index / fps
            previous, index = time, index + 1
            if time > SCAN_SECONDS + 1e-6:
                break
            if time + 1e-6 < next_time:
                continue
            ok, image = capture.retrieve()
            if not ok:
                break
            next_time, scanned = next_time + SCAN_STEP, scanned + 1
            boxes = candidates_of(engine.detect(image))
            if len(boxes) >= 2:
                best = (time, boxes, image)
                break
        if best is None:
            return None
        time, boxes, image = best
        found = (plates or plate_boxes)(image)
        near = nearest_to_plate(boxes, found) if found else None
        order = list(range(len(boxes))) if near is None else [near] + [i for i in range(len(boxes)) if i != near]
        areas, scale = areas_of(boxes), np.array([width, height, width, height], dtype=np.float64)
        normal = lambda box: [round(float(v), 5) for v in np.clip(np.asarray(box[:4], dtype=np.float64) / scale, 0, 1)]
        selection = {"time": round(float(time), 3), "width": width, "height": height, "scanned_frames": scanned,
                     # `largest` marks exactly one person (boxes come largest first): the rounded area can reach 1 twice
                     "candidates": [{"box": normal(boxes[i]), "area": round(float(areas[i] / areas.max()), 3),
                                     "largest": i == 0, **({"plate_near": True} if i == near else {})} for i in order]}
        if near is not None:
            plate = min(found, key=lambda p: plate_gap(boxes[near], [p]))
            selection["plate"] = {"box": normal(plate), "score": round(plate[4], 3)}
        return selection
    finally:
        capture.release()


def start_pose(exercise: str, points: np.ndarray | None, aspect: float) -> float | None:
    """Primary angle when COCO17 `points` ([x, y, conf], normalised) show the exercise's start pose, else None.

    squat: standing tall (knee >= 155°, hip >= 150°); bench press: lying with the arms locked out above the shoulder
    (elbow >= 150°, wrist above the shoulder, torso within 35° of horizontal); deadlift: hinged at the bar (hip <= 120°,
    hands at or below knee height). The side with the more confident joints is used."""
    if points is None or len(points) < 17:
        return None
    pts, conf = np.asarray(points, dtype=np.float64)[:, :2] * np.array([aspect, 1.]), np.asarray(points)[:, 2]
    side = max(JOINTS.values(), key=lambda j: min(conf[j[name]] for name in NEEDED[exercise]))
    if min(conf[side[name]] for name in NEEDED[exercise]) < MIN_CONF:
        return None
    at = {name: pts[index] for name, index in side.items()}
    angle = lambda a, b, c: joint_angle(at[a], at[b], at[c])
    if exercise == "squat":
        knee, hip = angle("hip", "knee", "ankle"), angle("shoulder", "hip", "knee")
        return knee if knee is not None and hip is not None and knee >= RULES["squat"]["extended"] and hip >= 150 else None
    if exercise == "bench_press":
        elbow = angle("shoulder", "elbow", "wrist")
        upper = float(np.linalg.norm(at["shoulder"] - at["elbow"]))
        torso = at["hip"] - at["shoulder"]
        lying = np.degrees(np.arctan2(abs(torso[1]), abs(torso[0]) + 1e-9)) <= 35
        raised = at["wrist"][1] < at["shoulder"][1] - .3 * upper  # image y grows downward
        return elbow if elbow is not None and elbow >= RULES["bench_press"]["extended"] and lying and raised else None
    hip = angle("shoulder", "hip", "knee")
    thigh = float(np.linalg.norm(at["hip"] - at["knee"]))
    low_hands = at["wrist"][1] >= at["knee"][1] - .15 * thigh
    return hip if hip is not None and hip <= RULES["deadlift"]["bottom"] + 5 and low_hands else None


def _hip_centre(points: np.ndarray, aspect: float) -> np.ndarray | None:
    hips = [np.array([points[i][0] * aspect, points[i][1]]) for i in (11, 12) if points[i][2] >= MIN_CONF]
    return np.mean(hips, axis=0) if hips else None


class StartPoseSelector:
    """Live: the exerciser is the person who keeps the exercise's start pose, without moving, for `hold` seconds.

    Feed every frame's candidates (pixel boxes with their COCO17 pose). People are matched across frames by box IoU; a hold
    restarts when the pose is lost for more than GRACE_SECONDS or the person moves. When several people finish a hold on the
    same frame the larger one is chosen."""

    def __init__(self, exercise: str, hold: float = HOLD_SECONDS):
        if exercise not in RULES:
            raise ValueError("지원하지 않는 운동입니다.")
        self.exercise, self.hold = exercise, float(hold)
        self.reset()

    def reset(self, lost: bool = False) -> None:
        self.tracks: list[dict] = []
        self.lost = lost  # searching again after the chosen person disappeared
        self.crowded_at: float | None = None  # last time two or more comparable people were in view (select_live)

    def update(self, timestamp: float, people: list[tuple[np.ndarray, np.ndarray | None]], size: tuple[int, int]) -> dict:
        width, height = size
        aspect, scale = width / height, np.array([width, height, width, height], dtype=np.float64)
        current: list[tuple[dict, np.ndarray]] = []
        for box, points in people:
            box = np.asarray(box, dtype=np.float64)
            free = [t for t in self.tracks if all(t is not c for c, _ in current)]
            overlap = box_iou(np.array([t["box"] for t in free]), box) if free else np.array([])
            if len(overlap) and overlap.max() >= .3:
                track = free[int(np.argmax(overlap))]
            else:
                track = {"start": None, "last_ok": None, "anchor": None, "value": None}
                self.tracks.append(track)
            track["box"], track["seen"] = box, timestamp
            value = start_pose(self.exercise, points, aspect)
            centre = _hip_centre(points, aspect) if value is not None else None
            if value is not None and centre is not None:
                moved = track["start"] is not None and (np.linalg.norm(centre - track["anchor"]) > STILL_SHIFT
                                                        or abs(value - track["value"]) > STILL_ANGLE)
                if track["start"] is None or moved:
                    track.update(start=timestamp, anchor=centre, value=value)
                track["last_ok"] = timestamp
            elif track["last_ok"] is None or timestamp - track["last_ok"] > GRACE_SECONDS:
                track.update(start=None, last_ok=None)
            current.append((track, box))
        for track in self.tracks:  # not detected this frame: the same grace as a missing pose
            if all(track is not c for c, _ in current) and track["last_ok"] is not None and timestamp - track["last_ok"] > GRACE_SECONDS:
                track.update(start=None, last_ok=None)
        self.tracks = [t for t in self.tracks if timestamp - t["seen"] <= .6]
        holds = [(self._held(track), float(areas_of(box[None])[0]), n) for n, (track, box) in enumerate(current)]
        leader = max(holds, default=None, key=lambda h: (h[0], h[1]))
        chosen = leader[2] if leader is not None and leader[0] >= self.hold else None
        return {"state": "locked" if chosen is not None else "searching", "hold": round(leader[0], 2) if leader else 0.,
                "required": self.hold, "leader": leader[2] if leader is not None and leader[0] > 0 else None,
                "candidates": [[round(float(v), 4) for v in np.clip(box / scale, 0, 1)] for _, box in current],
                "lost": self.lost, "chosen": chosen}

    @staticmethod
    def _held(track: dict) -> float:
        return 0. if track["start"] is None else max(0., track["last_ok"] - track["start"])


LIVE_CANDIDATES = 3  # pose runs once per candidate while choosing, so the live search looks at the three largest people
CROWD_SECONDS = 1.0  # a second person seen this recently still counts as "in view" (select_live)


def select_live(engine, selector: StartPoseSelector, tracker, image: np.ndarray, timestamp: float):
    """One live frame while no exerciser is chosen. One person in view (no comparable second person for CROWD_SECONDS) is chosen at once, as
    before; with two or more, every candidate's pose advances the start-pose holds and the tracker locks onto whoever completes
    one. Returns (PoseResult of the chosen person or an empty one, target status)."""
    from .inference import PoseResult
    height, width = image.shape[:2]
    boxes = candidates_of(engine.detect(image), limit=LIVE_CANDIDATES)
    if len(boxes) >= 2:
        selector.crowded_at = timestamp
    # One person is chosen at once only when nobody else was in view for CROWD_SECONDS: the detector misses the second person
    # of a pair for a frame or two (12-06, squat_2: 14 of 86 frames, up to 0.5 s), which must not skip the start-pose hold.
    alone = selector.crowded_at is None or timestamp - selector.crowded_at > CROWD_SECONDS
    if len(boxes) == 1 and alone:
        pose = engine.pose_box(image, boxes[0])
        if pose.keypoints is not None:
            tracker.seed(boxes[0])
            tracker.update(pose.keypoints[:, :2] * np.array([width, height]), pose.keypoints[:, 2], (width, height))
            return pose, {"state": "locked", "hold": 0., "required": selector.hold, "lost": False, "alone": True}
        boxes = boxes[:0]
    poses = [engine.pose_box(image, box) for box in boxes]
    state = selector.update(timestamp, [(box, pose.keypoints) for box, pose in zip(boxes, poses)], (width, height))
    chosen = state.pop("chosen")
    if chosen is None:
        leader = state["leader"]
        if leader is not None and poses[leader].keypoints is not None:
            state["leader_keypoints"] = poses[leader].keypoints.round(4).tolist()
        return PoseResult(None, None, "awaiting_target"), state
    pose = poses[chosen]
    tracker.seed(boxes[chosen])
    if pose.keypoints is not None:  # the next frames follow this person from the box their joints define now
        tracker.update(pose.keypoints[:, :2] * np.array([width, height]), pose.keypoints[:, 2], (width, height))
    return pose, {"state": "locked", "hold": state["hold"], "required": state["required"], "lost": False}


CHECK_SECONDS = 1.0
# Shoulder width / torso length below this counts as a side view. With shoulders about 0.75 torso lengths wide (real squat
# samples, front: p50 0.75), a camera turned θ from the side gives about 0.75·tan θ for a lying (bench) or hinged (deadlift) torso,
# which shortens as the camera turns, so 0.6 allows about 38°; the guide says "about 35°". (An upright torso gives 0.75·sin θ.)
# The capstone guide asked for "측면 45도", but real bench videos decide the cut: bench_01 (side) p50 0.29, p90 0.40 passes;
# bench_02 (slanted from the foot end, about 45°) p50 0.74 must fail, its locked-out arms read 90-135°.
SIDE_RATIO = .6
FAR_SHOULDER = .15  # one shoulder alone means "seen from the side" only when the other is clearly hidden, not just unsure
# Bench elbow and deadlift hip bend in the body's side plane, so from the front or at a slant the 2D angle is not the real one
# (bench_02: locked-out arms read 90-135°). Squats count from the front as well: the knees travel outward, and both real squat
# samples are front views that count correctly.
SIDE_ONLY = {"bench_press", "deadlift"}


def view_ratio(points: np.ndarray, aspect: float) -> float | None:
    """Shoulder width over torso length (the frontend's viewOf rule): about 0 from the side, 0.7 or more from the front.
    0 when one shoulder is visible and the other clearly hidden (below FAR_SHOULDER: behind the body); a far shoulder that is
    merely unsure (FAR_SHOULDER..0.35) still gives the width. None without a confident shoulder or a hip."""
    pts, conf = np.asarray(points, dtype=np.float64)[:, :2] * np.array([aspect, 1.]), np.asarray(points)[:, 2]
    hips = [pts[i] for i in (11, 12) if conf[i] >= MIN_CONF]
    if not hips or max(conf[5], conf[6]) < MIN_CONF:
        return None
    if min(conf[5], conf[6]) < FAR_SHOULDER:
        return 0.
    shoulders = [pts[5], pts[6]]
    torso = float(np.linalg.norm(np.mean(shoulders, axis=0) - np.mean(hips, axis=0)))
    return float(np.linalg.norm(shoulders[0] - shoulders[1]) / torso) if torso > 1e-6 else None


def camera_issue(exercise: str, points: np.ndarray | None, aspect: float) -> str | None:
    """Why this frame cannot confirm the camera angle, or None when the exercise's start pose is read correctly.

    no_person · joints_hidden (a needed joint below 0.35 on both sides, including joints outside the image) · front_view
    (bench/deadlift seen from the front or at a slant) · bent_arms (bench: lying with the bar up but the elbow reads under
    the lock-out angle: either not locked out yet or a camera angle that bends a straight arm) · not_start_pose."""
    if points is None or len(points) < 17:
        return "no_person"
    conf = np.asarray(points)[:, 2]
    if max(min(conf[side[name]] for name in NEEDED[exercise]) for side in JOINTS.values()) < MIN_CONF:
        return "joints_hidden"
    if exercise in SIDE_ONLY:
        ratio = view_ratio(points, aspect)
        if ratio is not None and ratio >= SIDE_RATIO:
            return "front_view"
    if start_pose(exercise, points, aspect) is not None:
        return None
    if exercise == "bench_press":
        pts = np.asarray(points, dtype=np.float64)[:, :2] * np.array([aspect, 1.])
        side = max(JOINTS.values(), key=lambda j: min(conf[j[name]] for name in NEEDED[exercise]))
        shoulder, elbow, wrist, hip = (pts[side[name]] for name in ("shoulder", "elbow", "wrist", "hip"))
        torso = hip - shoulder
        lying = np.degrees(np.arctan2(abs(torso[1]), abs(torso[0]) + 1e-9)) <= 35
        if lying and wrist[1] < shoulder[1]:
            return "bent_arms"
    return "not_start_pose"


class CameraCheck:
    """Live: after the exerciser is chosen, nothing is counted until their start pose has been read correctly (camera_issue is
    None) for `hold` seconds, with the same short grace as the start-pose hold. Passing once is enough until reset (the
    exerciser lost and chosen again, or a long pause). It judges only whether the camera can see the counted angle; it never
    changes a pose or a count."""

    def __init__(self, exercise: str, hold: float = CHECK_SECONDS):
        if exercise not in RULES:
            raise ValueError("지원하지 않는 운동입니다.")
        self.exercise, self.hold = exercise, float(hold)
        self.reset()

    def reset(self) -> None:
        self.passed = False
        self.start: float | None = None
        self.last_ok: float | None = None

    def update(self, timestamp: float, points: np.ndarray | None, size: tuple[int, int]) -> dict:
        if self.passed:
            return {"state": "ok"}
        width, height = size
        issue = camera_issue(self.exercise, points, width / height)
        if issue is None:
            if self.start is None:
                self.start = timestamp
            self.last_ok = timestamp
        elif self.last_ok is None or timestamp - self.last_ok > GRACE_SECONDS:
            self.start = self.last_ok = None
        held = 0. if self.start is None else self.last_ok - self.start
        if held >= self.hold:
            self.passed = True
            return {"state": "ok", "hold": round(held, 2), "required": self.hold, "issue": None}
        return {"state": "checking", "hold": round(held, 2), "required": self.hold, "issue": issue}
