"""Timestamp-based, exercise-selected repetition counting from COCO17 poses.

Angles and thresholds are transparent demo rules, not trained action recognition
or a clinical assessment. Quality is tracking confidence, never a form score.

The squat cycle runs on hip height above the ankles relative to the person's own recent standing height
(HEIGHT), not on the knee angle: a vertical distance looks the same from the side and from the front, while a
front-view knee angle barely changes. On the team dataset (scripts/evaluate_dataset.py) this cut the squat
count error from 2.41 to about 0.3 repetitions per video. The knee angle is still reported.
"""
from __future__ import annotations

from collections import deque
import math
import numpy as np

# 1.3.0 (2026-11-29): the upload and live counters read Kalman-filtered joints (app.kalman.counter_update, 관절 안정화);
# thresholds unchanged. Saved frames keep the RTMPose points.
RULES_VERSION = "cycle-1.3.0"
RULES = {
    "squat": {"metric": "knee", "extended": 155., "start": 145., "bottom": 110., "rise": 125.},
    "bench_press": {"metric": "elbow", "extended": 150., "start": 140., "bottom": 100., "rise": 115.},
    "deadlift": {"metric": "hip", "extended": 155., "start": 145., "bottom": 115., "rise": 130.},
}
# Squat: ratio = hip-above-ankle height / 90th percentile of the last `window` seconds (1.0 standing, ~0.5 parallel).
HEIGHT = {"squat": {"window": 6., "start": .9, "bottom": .75, "rise": .8, "top": .85, "min_seconds": .5}}
HEIGHT_PAIRS = ((11, 15), (12, 16))
SIDES = {"left": {"elbow": (5, 7, 9), "hip": (5, 11, 13), "knee": (11, 13, 15)},
         "right": {"elbow": (6, 8, 10), "hip": (6, 12, 14), "knee": (12, 14, 16)}}


def joint_angle(a, b, c) -> float | None:
    u, v = np.asarray(a) - np.asarray(b), np.asarray(c) - np.asarray(b)
    denominator = float(np.linalg.norm(u) * np.linalg.norm(v))
    if denominator < 1e-8:
        return None
    return math.degrees(math.acos(float(np.clip(np.dot(u, v) / denominator, -1., 1.))))


class ExerciseCounter:
    def __init__(self, exercise: str, aspect_ratio: float = 1.0):
        if exercise not in RULES:
            raise ValueError("지원하지 않는 운동입니다.")
        if not math.isfinite(aspect_ratio) or aspect_ratio <= 0:
            raise ValueError("영상 종횡비가 올바르지 않습니다.")
        self.exercise, self.aspect_ratio = exercise, aspect_ratio
        self.rule = RULES[exercise]
        self.repetitions: list[dict] = []
        self.phase = "ready"
        self._last_time: float | None = None
        self._last_valid: float | None = None
        self._armed = False
        self._active: dict | None = None
        self._angles = deque(maxlen=3)
        self._held_since: float | None = None
        self.valid_frames = 0
        self.total_frames = 0
        self.partial_reps = 0
        self._side: str | None = None
        self._heights: deque = deque()          # (timestamp, hip height) inside HEIGHT window
        self._ratios = deque(maxlen=3)

    @property
    def rep_count(self) -> int:
        return len(self.repetitions)

    def _abort(self):
        if self._active:
            self.partial_reps += 1
        self._active = None
        # A squat stays armed once the person was seen standing: the bottom and the rise must still be observed, and the
        # height reference is the person's own, so a tracking gap mid-descent no longer loses the next repetitions.
        self._armed = self._armed and self.exercise in HEIGHT
        self._held_since = None
        self._angles.clear()
        self._ratios.clear()
        self._side = None
        self.phase = "ready"

    def _phase(self, phase: str, timestamp: float):
        if self._active and self.phase != phase:
            self._active["phases"][-1]["end"] = timestamp
            self._active["phases"].append({"name": phase, "start": timestamp, "end": timestamp})
        self.phase = phase

    def _pose_metrics(self, points: np.ndarray) -> tuple[dict, float, str] | None:
        pixel = points[:, :2] * np.array([self.aspect_ratio, 1.0])
        metric = self.rule["metric"]
        candidates = []
        for side, joints in SIDES.items():
            relevant = joints[metric]
            confidence = float(np.min(points[list(relevant), 2]))
            if confidence < 0.35:
                continue
            angles = {}
            for name, triple in joints.items():
                if np.min(points[list(triple), 2]) >= 0.35:
                    angle = joint_angle(*(pixel[i] for i in triple))
                    if angle is not None:
                        angles[name] = angle
            if metric in angles:
                candidates.append((angles, confidence, side))
        if not candidates:
            return None
        # Preserve a side throughout a repetition: switching creates angle jumps.
        if self._side and self._active:
            return next((x for x in candidates if x[2] == self._side), None)
        return max(candidates, key=lambda x: x[1])

    @staticmethod
    def _hip_height(points: np.ndarray) -> tuple[float, float] | None:
        """Mean hip-above-ankle height (normalised image units) over the sides whose hip and ankle are confident."""
        sides = [(points[ankle, 1] - points[hip, 1], min(points[hip, 2], points[ankle, 2]))
                 for hip, ankle in HEIGHT_PAIRS if min(points[hip, 2], points[ankle, 2]) >= .35]
        if not sides:
            return None
        height = float(np.mean([h for h, _ in sides]))
        return (height, float(max(c for _, c in sides))) if height > 0 else None

    def _height_ratio(self, height: float, timestamp: float) -> float:
        window = HEIGHT[self.exercise]["window"]
        self._heights.append((timestamp, height))
        while self._heights[0][0] < timestamp - window:
            self._heights.popleft()
        self._ratios.append(height / float(np.percentile([h for _, h in self._heights], 90)))
        return float(np.median(self._ratios))

    def _squat_cycle(self, ratio: float, knee: float | None, quality: float, timestamp: float) -> None:
        """Standing -> hip down to `bottom` -> back up to `top`; turning back above `start` before the bottom is a partial."""
        rule = HEIGHT["squat"]
        if self._active is None:
            self.phase = "ready"
            if ratio >= rule["start"]:
                self._armed = True
                return
            if not self._armed:
                return
            self._active = {"start": timestamp, "phases": [{"name": "lowering", "start": timestamp, "end": timestamp}],
                            "qualities": [], "angles": [], "heights": []}
            self.phase = "lowering"
        active = self._active
        active["qualities"].append(quality)
        active["heights"].append(ratio)
        if knee is not None:
            active["angles"].append(knee)
        active["phases"][-1]["end"] = timestamp
        if timestamp - active["start"] > 20:
            self._abort()
        elif self.phase == "lowering":
            if ratio <= rule["bottom"]:
                self._phase("bottom", timestamp)
            elif ratio >= rule["start"]:
                self._abort()  # partial movement never becomes a full repetition
        elif self.phase in ("bottom", "rising"):
            if ratio <= rule["bottom"]:
                self._phase("bottom", timestamp)
                return
            if ratio >= rule["rise"]:
                self._phase("rising", timestamp)
            if ratio >= rule["top"]:
                duration = timestamp - active["start"]
                if duration < rule["min_seconds"]:
                    self._abort()
                    return
                metrics = {"min_hip_height": round(min(active["heights"]), 3)}
                if active["angles"]:
                    metrics.update(min_knee_angle=round(min(active["angles"]), 2), max_knee_angle=round(max(active["angles"]), 2))
                self.repetitions.append({"index": self.rep_count + 1, "start": round(active["start"], 4),
                    "end": round(timestamp, 4), "duration": round(duration, 4),
                    "phases": [{**p, "start": round(p["start"], 4), "end": round(p["end"], 4)} for p in active["phases"]],
                    "quality": round(float(np.mean(active["qualities"])), 4), "metrics": metrics})
                self._active = None
                self.phase = "complete"

    def _deadlift_cycle(self, value: float, quality: float, timestamp: float) -> None:
        """A conventional rep is floor -> lockout -> floor, including the first lift."""
        if not self._armed:
            self.phase = "ready"
            if value <= self.rule["bottom"]:
                if self._held_since is None:
                    self._held_since = timestamp
                if timestamp - self._held_since >= .12:
                    self._armed = True
                    self._held_since = None
            else:
                self._held_since = None
            return
        if self._active is None:
            self.phase = "ready"
            if value < self.rule["bottom"] + 8:
                return
            self._active = {"start": timestamp, "phases": [{"name": "rising", "start": timestamp, "end": timestamp}],
                            "qualities": [], "angles": []}
            self.phase = "rising"
        active = self._active
        active["qualities"].append(quality)
        active["angles"].append(value)
        active["phases"][-1]["end"] = timestamp
        if timestamp - active["start"] > 20:
            self._abort()
        elif self.phase == "rising":
            if value >= self.rule["extended"]:
                if self._held_since is None:
                    self._held_since = timestamp
                if timestamp - self._held_since >= .12:
                    self._phase("lockout", timestamp)
                    self._held_since = None
            elif value <= self.rule["bottom"]:
                self._abort()
            else:
                self._held_since = None
        elif self.phase == "lockout":
            if value < self.rule["start"]:
                self._phase("lowering", timestamp)
                self._held_since = None
        elif self.phase == "lowering":
            if value <= self.rule["bottom"]:
                if self._held_since is None:
                    self._held_since = timestamp
                if timestamp - self._held_since >= .12:
                    duration = timestamp - active["start"]
                    if duration >= .6:
                        self.repetitions.append({"index": self.rep_count + 1, "start": round(active["start"],4),
                            "end": round(timestamp,4), "duration": round(duration,4),
                            "phases": [{**p,"start":round(p["start"],4),"end":round(p["end"],4)} for p in active["phases"]],
                            "quality": round(float(np.mean(active["qualities"])),4),
                            "metrics": {"min_hip_angle":round(min(active["angles"]),2),"max_hip_angle":round(max(active["angles"]),2)}})
                        self._active = None
                        self.phase = "complete"
                        self._held_since = None
                    else:
                        self._abort()
            elif value >= self.rule["extended"]:
                self._phase("lockout", timestamp)
                self._held_since = None
            else:
                self._held_since = None

    def preview(self, points, timestamp: float, reason: str) -> dict:
        """A frame shown but not counted (live camera-angle check): keypoints only; the counter's state is untouched."""
        array = np.asarray(points, dtype=float) if points is not None else np.empty((0, 3))
        good = array.shape == (17, 3) and np.isfinite(array).all()
        return {"time": round(float(timestamp), 4), "keypoints": array.round(6).tolist() if good else [], "phase": "ready",
                "rep_count": self.rep_count, "angles": {}, "quality": 0.0, "tracking_reason": reason}

    def update(self, points, timestamp: float) -> dict:
        timestamp = float(timestamp)
        if not math.isfinite(timestamp) or timestamp < 0:
            raise ValueError("타임스탬프는 0 이상의 초여야 합니다.")
        if self._last_time is not None and timestamp <= self._last_time:
            raise ValueError("프레임 타임스탬프는 단조 증가해야 합니다.")
        if self._last_time is not None and timestamp - self._last_time > 1.0:
            self._abort()
        self._last_time = timestamp
        self.total_frames += 1
        array = np.asarray(points, dtype=float) if points is not None else np.empty((0, 3))
        good_shape = array.shape == (17, 3) and np.isfinite(array).all()
        result = self._pose_metrics(array) if good_shape else None
        height = self._hip_height(array) if good_shape and self.exercise in HEIGHT else None
        output = {"time": round(timestamp, 4), "keypoints": array.round(6).tolist() if good_shape else [],
                  "phase": "untracked", "rep_count": self.rep_count, "angles": {}, "quality": 0.0,
                  "tracking_reason": "tracked"}
        if (height is None) if self.exercise in HEIGHT else (result is None):
            if not good_shape:
                output["tracking_reason"] = "no_pose"
            elif self.exercise in HEIGHT:
                confidence = max(float(min(array[hip, 2], array[ankle, 2])) for hip, ankle in HEIGHT_PAIRS)
                output["tracking_reason"] = "low_joint_confidence" if confidence < .35 else "invalid_geometry"
            else:
                confidence = max(float(np.min(array[list(side[self.rule['metric']]),2])) for side in SIDES.values())
                output["tracking_reason"] = ("low_joint_confidence" if confidence < .35 else
                                              "side_occluded" if self._side and self._active else "invalid_geometry")
            if self._last_valid is not None and timestamp - self._last_valid > 0.5:
                self._abort()
            self._held_since = None
            return output
        self.valid_frames += 1
        self._last_valid = timestamp
        if self.exercise in HEIGHT:
            angles = {k: round(v, 2) for k, v in result[0].items()} if result else {}
            self._side = result[2] if result else None
            self._squat_cycle(self._height_ratio(height[0], timestamp), angles.get("knee"), height[1], timestamp)
            output.update(angles=angles, quality=round(height[1], 4), phase=self.phase, rep_count=self.rep_count)
            return output
        angles, quality, side = result
        self._side = side
        metric = self.rule["metric"]
        self._angles.append(angles[metric])
        value = float(np.median(self._angles))
        angles[metric] = value
        output.update(angles={k: round(v, 2) for k, v in angles.items()}, quality=round(quality, 4))
        if self.exercise == "deadlift":
            self._deadlift_cycle(value, quality, timestamp)
            output.update(phase=self.phase, rep_count=self.rep_count)
            return output
        if not self._armed:
            if value >= self.rule["extended"]:
                if self._held_since is None:
                    self._held_since = timestamp
                if timestamp - self._held_since >= 0.12:
                    self._armed = True
                    self._held_since = None
            else:
                self._held_since = None
            self.phase = "ready"
        elif self._active is None:
            self.phase = "ready"
            if value < self.rule["start"]:
                self._active = {"start": timestamp, "phases": [{"name": "lowering", "start": timestamp, "end": timestamp}],
                                "qualities": [], "angles": [], "bottom_seen": False}
                self.phase = "lowering"
        if self._active:
            active = self._active
            active["qualities"].append(quality)
            active["angles"].append(value)
            active["phases"][-1]["end"] = timestamp
            if timestamp - active["start"] > 20:
                self._abort()
            elif self.phase == "lowering":
                if value <= self.rule["bottom"]:
                    if self._held_since is None:
                        self._held_since = timestamp
                    if timestamp - self._held_since >= 0.10:
                        active["bottom_seen"] = True
                        self._phase("bottom", timestamp)
                        self._held_since = None
                elif value >= self.rule["extended"]:
                    self._abort()  # partial movement never becomes a full repetition
                else:
                    self._held_since = None
            elif self.phase == "bottom" and value >= self.rule["rise"]:
                self._phase("rising", timestamp)
            elif self.phase == "rising":
                if value <= self.rule["bottom"]:
                    self._phase("bottom", timestamp)
                    self._held_since = None
                elif value >= self.rule["extended"]:
                    if self._held_since is None:
                        self._held_since = timestamp
                    if timestamp - self._held_since >= 0.12:
                        duration = timestamp - active["start"]
                        if duration >= 0.6:
                            self.repetitions.append({"index": self.rep_count + 1, "start": round(active["start"], 4),
                                "end": round(timestamp, 4), "duration": round(duration, 4),
                                "phases": [{**p, "start": round(p["start"], 4), "end": round(p["end"], 4)} for p in active["phases"]],
                                "quality": round(float(np.mean(active["qualities"])), 4),
                                "metrics": {f"min_{metric}_angle": round(min(active["angles"]), 2),
                                            f"max_{metric}_angle": round(max(active["angles"]), 2)}})
                            self._active = None
                            self.phase = "complete"
                            self._held_since = None
                        else:
                            self._abort()
                else:
                    self._held_since = None
        output.update(phase=self.phase, rep_count=self.rep_count)
        return output

    def feedback(self) -> list[str]:
        messages = ["선택한 종목의 관절 각도와 단계 전환으로 반복을 계산합니다. 종목 자동 분류나 자세 진단 결과가 아닙니다."]
        ratio = self.valid_frames / max(self.total_frames, 1)
        if ratio < .7:
            messages.append("관절 추적이 불안정한 구간이 있습니다. 한 사람의 전신이 보이는 측면 영상으로 다시 분석해 주세요.")
            if self.exercise == "bench_press":
                messages.append("벤치프레스는 중량판·벤치에 어깨, 팔꿈치, 손목이 가려지지 않도록 촬영해 주세요. 관절 신뢰도가 낮은 구간은 횟수 판정을 보류합니다.")
        if not self.repetitions:
            messages.append("완전한 반복을 확인하지 못했습니다. 바닥의 준비 자세부터 들어 올린 뒤 다시 내려놓는 동작 전체를 촬영해 주세요." if self.exercise == "deadlift"
                            else "완전한 반복을 확인하지 못했습니다. 팔다리를 편 준비 자세에서 시작하고 동작의 처음과 끝을 촬영해 주세요.")
        if self.partial_reps or self._active:
            messages.append("끝나지 않은 동작이나 추적이 끊긴 동작은 반복 횟수에 포함하지 않았습니다.")
        messages.append("품질 수치는 관절 추적 신뢰도이며 올바른 자세의 점수가 아닙니다.")
        return messages
