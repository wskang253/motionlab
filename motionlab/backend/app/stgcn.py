"""Team ST-GCN/TCN phase model for the joint (pose) count path: stgcn_tcn_kalman_fold_0.onnx (team final model, 2026-11-30).

The model file carries no preprocessing spec; the one below was recovered from the file and checked on the team's data
(work/stgcn_eval, 2026-11-30):
* input pose_window (1, 4, 32, 17, 1): 32 frames of COCO-17 joints (RTMPose Halpe26 first 17), channels
  [x, y, score, mask]. x, y in pixels, each frame centred on its mid-hip and divided by the median shoulder–hip
  (torso) length of the 32 frames up to and including it; y points down; mask = score >= 0.3. Joint order / layout from the model's
  adjacency matrix, channel meaning from its input BatchNorm statistics (closest of the tried normalizations).
* joints are Kalman-filtered first (app.kalman, the team's 관절 안정화 settings: the "kalman" model).
* outputs: action_logits (squat, benchpress, deadlift) averaged over the window; phase_logits (exercise, phase) for the
  window's last frame, one head per exercise, phases ready / down / up.
* counting: the team's OnlinePhaseCounter (model/realtime_stgcn_infer.py): majority-smoothed phase; a rep counts when an
  UP segment of at least MIN_UP_S ends; READY gaps up to BRIDGE_S inside UP are bridged. Settings chosen on the
  development videos at 15 fps (smooth 0.33 s, min UP 0.3 s, bridge 1.0 s, no prior DOWN required).
On the team's fixed 72-video test list (cached keypoints) this counts with MAE 0.750 / exact 76.4 % versus the joint
rule counter's 1.056 / 66.7 % (cycle-1.3.0, same frames).

Rep records keep the rule counter's shape (index, start, end, duration, phases, quality, metrics) so the result screens,
DTW comparison and the plate + pose path switch work unchanged. Phase names use the screens' names: down → lowering,
up → rising (squat, bench press: lowering → rising, rep end = end of UP; deadlift: the lift (UP) is the rep, ending at
lockout, as the rule counter did).
"""
from __future__ import annotations

import os
import hashlib
import json
import threading
from collections import deque
from pathlib import Path

import numpy as np

VERSION = "stgcn-tcn-kalman-fold0-1.0.0"
MODEL_NAME = "stgcn_tcn_kalman_fold_0.onnx"
CLASSES = ("squat", "bench_press", "deadlift")
READY, DOWN, UP = 0, 1, 2
WINDOW, MASK_THR, GRID_FPS, MAX_GAP_S = 32, 0.3, 15.0, 1.0
SMOOTH_S, MIN_UP_S, BRIDGE_S = 0.33, 0.3, 1.0
FRAME_PHASE = {READY: "ready", DOWN: "lowering", UP: "rising"}
METRIC = {"squat": "knee", "bench_press": "elbow", "deadlift": "hip"}

FEEDBACK = ("관절 경로 횟수는 팀이 학습한 ST-GCN/TCN 동작 단계 모델(준비·내림·올림)로 셉니다. "
            "관절 각도는 반복별 참고값이며 자세 진단 결과가 아닙니다.")
NO_REPS = {"squat": "완전한 반복을 확인하지 못했습니다. 선 자세에서 시작해 앉았다 일어나는 동작 전체를 측면에서 촬영해 주세요.",
           "bench_press": "완전한 반복을 확인하지 못했습니다. 바를 내렸다 밀어 올리는 동작 전체와 팔이 보이도록 촬영해 주세요.",
           "deadlift": "완전한 반복을 확인하지 못했습니다. 바닥의 준비 자세부터 들어 올리는 동작 전체를 촬영해 주세요."}

_SESSION = None
_MODEL_SHA256 = None
_SESSION_LOCK = threading.Lock()


def model_path() -> Path:
    base = Path(os.getenv("MOTIONLAB_MODEL_DIR", Path(__file__).resolve().parents[1] / "models"))
    return base / "stgcn" / MODEL_NAME


def available() -> bool:
    return os.getenv("MOTIONLAB_STGCN", "on") != "off" and model_path().is_file()


def verified_model() -> tuple[bytes, str]:
    """Read and verify the exact bytes passed to ORT, never silently replace a corrupt model with rules."""
    path = model_path()
    try:
        action = json.loads((path.parent.parent / 'manifest.json').read_text(encoding='utf-8'))['action']
        expected = action['sha256']
        if (action['file'] != f'stgcn/{MODEL_NAME}' or tuple(action['classes']) != CLASSES
                or action['phases'] != ['ready', 'down', 'up']
                or not isinstance(expected, str) or len(expected) != 64):
            raise ValueError()
        data = path.read_bytes()
        actual = hashlib.sha256(data).hexdigest()
        if actual != expected:
            raise ValueError()
    except (OSError, ValueError, KeyError, TypeError):
        raise ValueError('관절 횟수 모델의 파일·규격이 manifest와 다릅니다. 원래 모델 파일과 manifest를 다시 확인해 주세요.') from None
    return data, actual


def session():
    """One verified CPU session; load bytes once so verification and inference cannot use different files."""
    global _SESSION, _MODEL_SHA256
    with _SESSION_LOCK:
        if _SESSION is not None:
            return _SESSION
        data, fingerprint = verified_model()
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        candidate = ort.InferenceSession(data, sess_options=options, providers=["CPUExecutionProvider"])
        expected = [('pose_window', [1, 4, 32, 17, 1]), ('action_logits', [1, 3]), ('phase_logits', [1, 3, 3])]
        nodes = candidate.get_inputs() + candidate.get_outputs()
        if len(nodes) != len(expected) or any(n.name != name or n.shape != shape or n.type != 'tensor(float)'
                                              for n, (name, shape) in zip(nodes, expected)):
            raise ValueError('관절 횟수 모델의 입력·출력 규격이 맞지 않습니다. 원래 모델 파일을 확인해 주세요.')
        _SESSION, _MODEL_SHA256 = candidate, fingerprint
    return _SESSION


def model_fingerprint() -> str:
    session()
    return _MODEL_SHA256


def torso_length(points: np.ndarray, aspect_ratio: float) -> float:
    xy = points[:, :2] * np.array([aspect_ratio, 1.0])  # pixel units up to a common factor (height)
    return float(np.linalg.norm((xy[5] + xy[6]) / 2 - (xy[11] + xy[12]) / 2))


def frame_features(points: np.ndarray, aspect_ratio: float, torso: float) -> np.ndarray:
    """One frame (17, 3) image-normalized [x, y, score] → (17, 4) [x, y, score, mask] model input."""
    xy = points[:, :2] * np.array([aspect_ratio, 1.0])
    xy = (xy - (xy[11] + xy[12]) / 2) / max(torso, 1e-6)
    score = points[:, 2]
    return np.concatenate([xy, score[:, None], (score >= MASK_THR)[:, None]], -1).astype(np.float32)


class PhaseCounter:
    """The team's OnlinePhaseCounter with rep boundaries (frame indices) and times."""

    def __init__(self, fps: float):
        self.smooth = max(1, round(SMOOTH_S * fps))
        self.min_up = max(1, round(MIN_UP_S * fps))
        self.bridge = round(BRIDGE_S * fps)
        self._window: deque[int] = deque(maxlen=self.smooth)
        self.current: int | None = None
        self.segment = 0
        self.pending = 0
        self.down_start: float | None = None   # start of the DOWN segment since the last rep
        self.up_start: float | None = None
        self.last_up_time: float | None = None
        self.other_phase = False                # a READY/DOWN model phase since the last counted rep (or the start)
        self.events: list[dict] = []

    def _smoothed(self, phase: int) -> int:
        self._window.append(phase)
        counts: dict[int, int] = {}
        for v in self._window:
            counts[v] = counts.get(v, 0) + 1
        last = {v: i for i, v in enumerate(self._window)}
        return max(counts, key=lambda v: (counts[v], last[v]))

    def _commit(self) -> None:
        if self.current == UP and self.segment >= self.min_up and self.up_start is not None:
            self.events.append(dict(down=self.down_start, up=self.up_start, end=self.last_up_time))
            self.down_start = None
            self.other_phase = False

    def _start(self, phase: int, t: float) -> None:
        self.current, self.segment, self.pending = phase, 1, 0
        if phase == DOWN:
            self.down_start = t
        elif phase == UP:
            self.up_start = t
            self.last_up_time = t
        elif phase == READY:
            self.down_start = None

    def update(self, phase: int, t: float) -> int:
        """Feed one frame's model phase; returns the smoothed phase shown for this frame."""
        if int(phase) != UP:
            self.other_phase = True
        p = self._smoothed(int(phase))
        if self.current is None:
            self._start(p, t)
            return p
        if self.pending:
            if p == READY:
                self.pending += 1
                self.segment += 1
                if self.pending > self.bridge:
                    ready = self.pending
                    self._commit()
                    self.current, self.segment, self.pending, self.down_start = READY, ready, 0, None
                return READY
            if p == UP:
                self.pending = 0
                self.segment += 1
                self.last_up_time = t
                return UP
            self._commit()
            self._start(p, t)
            return p
        if p == self.current:
            self.segment += 1
            if p == UP:
                self.last_up_time = t
            return p
        if self.bridge > 0 and self.current == UP and p == READY:
            self.pending, self.segment = 1, self.segment + 1
            return READY
        self._commit()
        self._start(p, t)
        return p

    def finish(self) -> None:
        """An UP still open when the video ends counts (the team's offline count_phases does too), unless nothing but UP
        was seen since the last rep: a person standing still from the start is not one rep (dev 0.780 → 0.785 MAE,
        test unchanged)."""
        if self.other_phase:
            self._commit()
        self.current = None


class StgcnCounter:
    """Per-frame ST-GCN phases and reps for one person. `update(points, t)` takes the Kalman-filtered (17, 3) joints
    (or None) the rule counter saw; `repetitions(frames)` closes the video and returns rep records in the rule shape.

    The model runs on a fixed GRID_FPS time grid: incoming frames (uploads at 12–15 fps, the webcam at roughly 5–9 fps)
    are linearly interpolated onto it, as in the evaluation (cached ~10 fps joints resampled to 15 fps). Missing joints
    hold the last ones."""

    def __init__(self, exercise: str, aspect_ratio: float, fps: float = GRID_FPS):
        if exercise not in CLASSES:
            raise ValueError("ST-GCN은 스쿼트·벤치프레스·데드리프트만 셉니다.")
        self.exercise, self.aspect_ratio, self.head = exercise, float(aspect_ratio), CLASSES.index(exercise)
        self.step = 1.0 / GRID_FPS
        self.counter = PhaseCounter(GRID_FPS)
        self._buffer: deque[np.ndarray] = deque(maxlen=WINDOW)    # model features of the last 32 grid frames
        self._torso: deque[float] = deque(maxlen=WINDOW)          # torso lengths of the real (unpadded) grid frames
        self._last: tuple[float, np.ndarray] | None = None        # last input frame (time, joints)
        self._next: float | None = None                           # next grid time to run
        self._shown: int | None = None
        self._action = np.zeros(len(CLASSES))
        self._windows = 0
        self.count = 0

    def update(self, points, t: float) -> str | None:
        t = float(t)
        array = np.asarray(points, dtype=np.float64)[:, :3] if points is not None else None
        if array is not None and (array.shape != (17, 3) or not np.isfinite(array).all()):
            array = None
        if array is None:
            if self._last is None:
                return None
            array = self._last[1]  # hold the last joints through short gaps
        if self._last is None or t - self._last[0] > MAX_GAP_S:
            self._next = t  # first frame, or a long pause: continue from here instead of inventing frames
            self._last = (t, array)
        t0, a0 = self._last
        while self._next is not None and self._next <= t + 1e-9:
            g = self._next
            w = 0.0 if t - t0 <= 1e-9 else min(1.0, max(0.0, (g - t0) / (t - t0)))
            self._run(a0 + (array - a0) * w, g)
            self._next = g + self.step
        self._last = (t, array)
        return None if self._shown is None else FRAME_PHASE[self._shown]

    def _run(self, array: np.ndarray, t: float) -> None:
        self._torso.append(torso_length(array, self.aspect_ratio))
        features = frame_features(array, self.aspect_ratio, float(np.median(self._torso)))
        if not self._buffer:
            self._buffer.extend([features] * (WINDOW - 1))  # the first window repeats the first frame, as in evaluation
        self._buffer.append(features)
        window = np.stack(self._buffer).transpose(2, 0, 1)[None, ..., None]  # (1, 4, 32, 17, 1)
        action, phase = session().run(None, {"pose_window": window})
        exp = np.exp(action[0] - action[0].max())
        self._action += exp / exp.sum()
        self._windows += 1
        self._shown = self.counter.update(int(np.argmax(phase[0][self.head])), t)
        self.count = len(self.counter.events)

    def action(self) -> dict[str, float]:
        """Mean exercise probabilities over the video (team action head), for reference only."""
        mean = self._action / max(self._windows, 1)
        return {name: round(float(p), 4) for name, p in zip(CLASSES, mean)}

    def repetitions(self, frames: list[dict]) -> list[dict]:
        """Rep records in the rule counter's shape from the counted events and the analysed frames."""
        self.counter.finish()
        self.count = len(self.counter.events)
        reps = []
        for n, e in enumerate(self.counter.events, 1):
            start = e["up"] if self.exercise == "deadlift" or e["down"] is None else e["down"]
            end = max(e["end"], e["up"])
            phases = ([] if self.exercise == "deadlift" or e["down"] is None else
                      [{"name": "lowering", "start": round(start, 4), "end": round(e["up"], 4)}])
            phases.append({"name": "rising", "start": round(e["up"], 4), "end": round(end, 4)})
            inside = [f for f in frames if start - 1e-6 <= f["time"] <= end + 1e-6]
            angles = [f["angles"][METRIC[self.exercise]] for f in inside if METRIC[self.exercise] in (f.get("angles") or {})]
            metric = METRIC[self.exercise]
            metrics = ({f"min_{metric}_angle": round(min(angles), 2), f"max_{metric}_angle": round(max(angles), 2)}
                       if angles else {})
            quality = [f.get("quality", 0.0) for f in inside]
            reps.append({"index": n, "start": round(start, 4), "end": round(end, 4), "duration": round(end - start, 4),
                         "phases": phases, "quality": round(float(np.mean(quality)) if quality else 0.0, 4),
                         "metrics": metrics, "source": "stgcn"})
        return reps
