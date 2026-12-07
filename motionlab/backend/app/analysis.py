"""Bounded video analysis with real frame timestamps and real model outputs."""
from __future__ import annotations
import math
import os
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable
import cv2
import numpy as np
from .counter import ExerciseCounter, RULES_VERSION
from .kalman import KalmanPoints, counter_update
from . import stgcn
from .inference import FOOT_SKELETON, ModelUnavailable, PersonTracker, env_int, get_engine
from .pose3d import lift_frames, H36M_CONNECTIONS
from .media import validate_video

MAX_DURATION_SECONDS = 180.0
MAX_PIXELS = 1920 * 1080
# 15 (was 10) since 2026-11-08, 흔들림 보정 ⑤: on 87 labelled videos (with the steadied person box) rep MAE 0.724 -> 0.701, exact
# 50.6% -> 51.7%, pose time +38% (work/smoothing_eval/fps15_90_compare.txt). A 24/25 fps source still samples every 2nd frame.
ANALYSIS_FPS = min(15., max(3., float(os.environ.get("MOTIONLAB_ANALYSIS_FPS", "15"))))
# Person detector on every n-th analysed frame; in between the tracker reuses the previous frame's joint box.
DETECT_EVERY = env_int("MOTIONLAB_DETECT_EVERY", 1, 1, 10)


class AnalysisCancelled(RuntimeError):
    pass


class RecognitionFailed(ValueError):
    """detect_exercise saw too few frames of the person to tell the exercise. With a compared record, only this (and
    RecognitionUnavailable) falls back to that record's exercise; a damaged model file or an unreadable video still fails
    the analysis with its own message (review 2026-12-07: every ValueError used to read "이 영상만으로는 알아보지 못함")."""


class RecognitionUnavailable(ValueError):
    """No exercise recognition model (MOTIONLAB_STGCN=off or the file is not installed)."""


@dataclass
class PosePrefix:
    """The poses `detect_exercise` already computed for the first analysed frames of one video, and the tracker after the
    last of them (2026-12-07, speed: the analysis used to compute these ~10 s again). `analyze_video` takes them over only
    for the same video, engine, chosen person and sampling, so its frames are exactly the ones it would compute itself:
    the same frames go through the same tracker in the same order. Used once."""
    path: Path
    engine: object
    target: dict | None
    stride: int
    detect_every: int
    tracker: PersonTracker
    poses: list = field(default_factory=list)
    used: bool = False

    def fits(self, path: Path, engine, target: dict | None, stride: int, detect_every: int) -> bool:
        return (not self.used and Path(path) == self.path and engine is self.engine and target == self.target
                and stride == self.stride and detect_every == self.detect_every)


# 종목 자동 인식: the team ST-GCN/TCN action head over the first DETECT_SECONDS after the exerciser is first seen.
# On the team's cached keypoints (15 fps, the app's window normalization) the first 10 s pick the exercise in 69/72 test and
# 361/391 development videos; the misses are mostly deadlift or bench press taken for squat (work/stgcn_eval, 2026-12-03).
DETECT_SECONDS, DETECT_SCAN_LIMIT, DETECT_MIN_FRAMES, DETECT_UNSURE = 10.0, 40.0, 15, 0.6
# "확실하지 않음" for a squat answer below 0.75 (2026-12-07): the misses are almost all other exercises taken for squat.
# Chosen on the development videos only (cached keypoints, work/exercise_detect_eval/threshold.py): wrong answers flagged
# 11 -> 21 of 30, right answers flagged 6 -> 6 of 361. Test check afterwards: app run of 12-03 1 -> 4 of 4 wrong, 1 -> 1 right.
# Only the label changes; the recognised exercise and the analysis stay the same.
DETECT_UNSURE_BY_EXERCISE = {"squat": 0.75}


def recognition_confident(exercise: str, probability: float) -> bool:
    return probability >= DETECT_UNSURE_BY_EXERCISE.get(exercise, DETECT_UNSURE)


def with_linked(own: dict | None, linked: str | None, *, unavailable: bool = False) -> dict | None:
    """RV-10 (2026-12-07, user decision): an 'auto' upload compared with a record whose exercise is decided.

    Each video is recognised by itself first (its poses are taken over by the analysis, so little time is added):
    * same exercise: the model's own answer (source 'model', `linked` agrees);
    * unsure or failed recognition that differs: the compared record's exercise is used (source 'linked'; an unsure guess
      is kept as model_exercise), as before 12-07;
    * a sure answer that differs: this video keeps its own exercise and is marked linked_mismatch. The two videos are then
      not compared; the screen shows both exercises and offers 종목 바꾸기 (no wrong comparison is confirmed silently).
    `own` is detect_exercise()'s result with source 'model', or None when it failed (RecognitionFailed) or no model is
    installed (`unavailable`, recognition 'unavailable'); None is returned only without either."""
    if not linked:
        return own
    if own is None:
        return {"exercise": linked, "source": "linked", "linked": linked,
                "recognition": "unavailable" if unavailable else "failed"}
    if own["exercise"] == linked:
        return {**own, "linked": linked}
    if own.get("confident"):
        return {**own, "linked": linked, "linked_mismatch": True}
    unsure = {key: value for key, value in own.items() if key not in ("exercise", "confident", "source")}
    return {**unsure, "exercise": linked, "source": "linked", "linked": linked, "model_exercise": own["exercise"]}


def detect_exercise(path: Path, on_progress: Callable[[float, str], None] = lambda *_: None,
                    is_cancelled: Callable[[], bool] = lambda: False, *, engine=None, target: dict | None = None,
                    keep: list | None = None) -> dict:
    """Guess the exercise of an upload from its first seconds. Returns {exercise, probabilities, confident, seconds, frames,
    model}; raises RecognitionFailed when too few frames show the person (the user then picks the exercise),
    RecognitionUnavailable without the model, and ValueError for an unreadable video or a model file that fails its
    check. With `keep` (a list), a PosePrefix of the computed poses is appended for `analyze_video(prefix=...)`."""
    if not stgcn.available():
        raise RecognitionUnavailable("종목 자동 인식 모델이 없어 종목을 알아낼 수 없습니다. 종목을 직접 골라 다시 분석해 주세요.")
    engine = engine or get_engine()
    if not engine.ensure_loaded():
        raise ModelUnavailable(engine.status())
    capture = cv2.VideoCapture(str(path))
    try:
        if not capture.isOpened():
            raise ValueError("영상을 열 수 없습니다. MP4(H.264) 또는 WebM으로 다시 시도해 주세요.")
        fps = float(capture.get(cv2.CAP_PROP_FPS))
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
        if not math.isfinite(fps) or fps <= 0 or fps > 240 or width <= 0 or height <= 0:
            raise ValueError("영상 프레임레이트 또는 크기를 확인할 수 없습니다.")
        kalman, model = KalmanPoints(), stgcn.StgcnCounter(stgcn.CLASSES[0], width / height)  # the action head ignores the head
        tracker = PersonTracker(DETECT_EVERY)
        if target:
            tracker.seed(np.asarray(target["box"], dtype=np.float64) * np.array([width, height, width, height]))
        stride, frame_index, first, seen, timestamp = max(1, round(fps / ANALYSIS_FPS)), 0, None, 0, 0.
        poses = []  # every analysed frame's PoseResult, in order (PosePrefix)
        on_progress(1, "종목을 자동으로 확인하고 있습니다.")
        while capture.grab():
            if is_cancelled():
                raise AnalysisCancelled("사용자가 분석을 취소했습니다.")
            if frame_index % stride:
                frame_index += 1
                continue
            ok, image = capture.retrieve()
            if not ok or image.shape[0] * image.shape[1] > MAX_PIXELS:
                break
            timestamp = frame_index / fps
            frame_index += 1
            pose = engine.estimate(image, tracker)
            poses.append(pose)
            if pose.keypoints is not None:
                first = timestamp if first is None else first
                seen += 1
                model.update(kalman.update(pose.keypoints, timestamp), timestamp)
            else:
                kalman.reset()
                model.update(None, timestamp)
            if (first is not None and timestamp - first >= DETECT_SECONDS) or timestamp >= DETECT_SCAN_LIMIT:
                break
        if seen < DETECT_MIN_FRAMES or not model._windows:
            raise RecognitionFailed("영상 앞부분에서 운동자를 충분히 찾지 못해 종목을 자동으로 알아내지 못했습니다. 종목을 직접 골라 다시 분석해 주세요.")
        probabilities = model.action()
        exercise = max(probabilities, key=probabilities.get)
        if keep is not None:
            keep.append(PosePrefix(Path(path), engine, target, stride, DETECT_EVERY, tracker, poses))
        return {"exercise": exercise, "probabilities": probabilities, "confident": recognition_confident(exercise, probabilities[exercise]),
                "seconds": round(timestamp - (first or 0.), 2), "frames": seen, "model": stgcn.VERSION}
    finally:
        capture.release()


def analyze_video(path: Path, exercise: str, on_progress: Callable[[float, str], None] = lambda *_: None,
                  is_cancelled: Callable[[], bool] = lambda: False, *, engine=None, track: bool = True,
                  detect_every: int | None = None, with_3d: bool = True, target: dict | None = None,
                  prefix: PosePrefix | None = None) -> dict:
    """`target` is the person the user picked ({candidate, time, box: normalised xyxy}); the tracker is locked onto them.
    `engine`, `track`, `detect_every` and `with_3d` exist for model comparisons (scripts/compare_pose_models.py).
    `prefix`: poses detect_exercise already computed for this video (taken only when they fit, see PosePrefix)."""
    engine = engine or get_engine()
    if not engine.ensure_loaded():
        raise ModelUnavailable(engine.status())
    metadata = validate_video(path)
    capture = cv2.VideoCapture(str(path))
    try:
        if not capture.isOpened():
            raise ValueError("영상을 열 수 없습니다. MP4(H.264) 또는 WebM으로 다시 시도해 주세요.")
        fps = float(capture.get(cv2.CAP_PROP_FPS))
        length = int(metadata["frames"])
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
        if not math.isfinite(fps) or fps <= 0 or fps > 240 or length <= 0:
            raise ValueError("영상 프레임레이트 또는 길이를 확인할 수 없습니다.")
        if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
            raise ValueError("영상은 최대 1920×1080 픽셀까지 지원합니다.")
        duration = metadata["duration"]
        if duration > MAX_DURATION_SECONDS + .05:
            raise ValueError("최대 180초 길이의 영상을 업로드해 주세요.")
        counter = ExerciseCounter(exercise, aspect_ratio=width / height)
        kalman = KalmanPoints()  # 관절 안정화: the counter reads filtered joints, frames keep the RTMPose points
        # Team ST-GCN/TCN phase model counts the joint path; the rule counter stays for joint angles (and as fallback).
        model = stgcn.StgcnCounter(exercise, width / height) if stgcn.available() and exercise in stgcn.CLASSES else None
        stride = max(1, round(fps / ANALYSIS_FPS))
        reused: list = []
        if track and prefix is not None and prefix.fits(path, engine, target, stride, detect_every or DETECT_EVERY):
            prefix.used = True
            tracker, reused = prefix.tracker, prefix.poses  # the tracker as it was after the last reused frame
        else:
            tracker = PersonTracker(detect_every or DETECT_EVERY) if track else None
            if tracker is not None and target:
                tracker.seed(np.asarray(target["box"], dtype=np.float64) * np.array([width, height, width, height]))
        feet = bool(getattr(engine, "has_feet", False))
        timing: dict[str, list[float]] = {"detector": [], "pose": []}
        frames = []
        frame_index = 0
        previous_time = -1.
        on_progress(1, "영상을 읽고 실제 관절 좌표를 추출하고 있습니다.")
        while capture.grab():
            if is_cancelled():
                raise AnalysisCancelled("사용자가 분석을 취소했습니다.")
            if frame_index > fps * (MAX_DURATION_SECONDS + 1):
                raise ValueError("영상의 실제 길이가 180초 제한을 초과합니다.")
            if frame_index % stride:
                frame_index += 1
                continue
            ok, image = capture.retrieve()
            if not ok:
                raise ValueError("영상 프레임을 디코딩할 수 없습니다.")
            if image.shape[0] * image.shape[1] > MAX_PIXELS:
                raise ValueError("영상 해상도 제한을 초과했습니다.")
            timestamp = float(capture.get(cv2.CAP_PROP_POS_MSEC)) / 1000.
            expected = frame_index / fps
            if not math.isfinite(timestamp) or timestamp < 0 or timestamp <= previous_time:
                timestamp = expected
            if timestamp <= previous_time:
                timestamp = previous_time + stride / fps
            if timestamp > MAX_DURATION_SECONDS + .05:
                raise ValueError("영상의 실제 길이가 180초 제한을 초과합니다.")
            previous_time = timestamp
            pose = reused[len(frames)] if len(frames) < len(reused) else engine.estimate(image, tracker)
            frame = counter_update(counter, kalman, pose.keypoints, timestamp, model)
            if pose.keypoints is None and pose.reason == "multiple_people":
                frame["tracking_reason"] = "multiple_people"
            if feet:  # Halpe26 heel/toe points; [] on frames without a pose
                frame["foot_keypoints"] = pose.feet.round(6).tolist() if pose.feet is not None and frame["keypoints"] else []
            for key, value in pose.timings.items():
                timing.setdefault(key, []).append(value)
            frames.append(frame)
            on_progress(min(88, 2 + 86 * (frame_index + 1) / length), "RTMPose 관절 추적 및 반복 단계 분석 중")
            frame_index += 1
        if not frames:
            raise ValueError("분석 가능한 영상 프레임이 없습니다.")
        if is_cancelled():
            raise AnalysisCancelled("사용자가 분석을 취소했습니다.")
        if with_3d:
            on_progress(90, "VideoPose3D 모델과 연속된 관절 구간을 확인하고 있습니다.")
            pose3d_status, pose3d_message = lift_frames(frames, width / height, is_cancelled)
        else:
            pose3d_status, pose3d_message = "unavailable", "비교 실행이라 3D 추론을 건너뛰었습니다."
        if is_cancelled():
            raise AnalysisCancelled("사용자가 분석을 취소했습니다.")
        repetitions, rep_count, feedback, count_model = counter.repetitions, counter.rep_count, counter.feedback(), None
        if model is not None:
            repetitions = model.repetitions(frames)
            rep_count, count_model = len(repetitions), {"version": stgcn.VERSION, "sha256": stgcn.model_fingerprint(), "action": model.action(),
                "rule_rep_count": counter.rep_count, "rule_repetitions": counter.repetitions}
            for frame in frames:  # the screens' running count follows the final reps (UP end times)
                frame["rep_count"] = sum(r["end"] <= frame["time"] + 1e-9 for r in repetitions)
            feedback = [stgcn.FEEDBACK] + [m for m in feedback[1:] if "끝나지 않은 동작" not in m]
            if not repetitions:
                feedback.insert(1, stgcn.NO_REPS[exercise])
        result = {"schema_version": 1, "engine": "rtmpose", "model_version": engine.model_version,
            "rules_version": RULES_VERSION, "exercise": exercise, "rep_count": rep_count, "count_model": count_model,
            "duration_seconds": round(min(duration, MAX_DURATION_SECONDS), 4),
            "valid_frame_ratio": round(counter.valid_frames / max(counter.total_frames, 1), 4),
            "fps": round(fps / stride, 4), "source_fps": fps, "width": width, "height": height,
            "frames": frames, "repetitions": repetitions, "feedback": feedback,
            "pose_skeleton": getattr(engine, "skeleton", "COCO17"), "foot_skeleton": FOOT_SKELETON if feet else None,
            "target": target if tracker is not None and target else None,
            "tracking_diagnostics": {"frame_count": len(frames),
                "reason_counts": dict(Counter(frame["tracking_reason"] for frame in frames)),
                "person": tracker.summary() if tracker else {"mode": "per-frame"},
                "timing_ms": {key: {"mean": round(sum(v) / len(v), 2), "runs": len(v)} for key, v in timing.items() if v}},
            "pose3d_status": pose3d_status, "pose3d_message": pose3d_message,
            "pose3d_skeleton": "Human3.6M17", "pose3d_connections": H36M_CONNECTIONS}
        on_progress(100, "분석이 완료되었습니다.")
        return result
    finally:
        capture.release()
