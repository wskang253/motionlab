"""Kalman joint filter (관절 안정화, team presentation 2026-11-19).

Each joint coordinate (x and y separately) is a constant-velocity Kalman filter: the previous position and speed predict the
current position, and the RTMPose point corrects it. Causal (past frames only), so the webcam can use it as well.

* State [position, speed]; process noise = white acceleration with spectral density Q_ACCEL (normalised units/s²)².
* Measurement noise std = R_STD / confidence: a confident joint is followed closely, a doubtful one moves less.
* A joint below MIN_CONFIDENCE passes through unchanged and drops its state; a gap > max_gap_s restarts every joint.

Coordinates are the stored normalised [x, y] (x/W, y/H). Twin of src/lib/smoothing.ts KalmanPoints — keep the constants equal.
"""
from __future__ import annotations

import numpy as np

MIN_CONFIDENCE = .3
# Chosen on the 466 labelled videos (work/smoothing_eval/kalman_grid_round*.log): 2nd-difference RMS -44%, bone length change
# -25%, count MAE 1.167 -> 1.165 (exact 66.7% -> 67.6%), deepest primary angle moved -0.48 deg (median); see SYS-11 §17.
Q_ACCEL = .05
R_STD = .008


class KalmanPoints:
    """Filters one person's joints frame by frame. `update(points, t)` takes (n, ≥3) [x, y, confidence] and returns a copy."""

    def __init__(self, q_accel: float = Q_ACCEL, r_std: float = R_STD, min_confidence: float = MIN_CONFIDENCE,
                 max_gap_s: float = .5):
        if q_accel <= 0 or r_std <= 0:
            raise ValueError("필터 설정이 올바르지 않습니다.")
        self.q, self.r = float(q_accel), float(r_std)
        self.min_confidence, self.max_gap_s = float(min_confidence), float(max_gap_s)
        self.reset()

    def reset(self) -> None:
        self._x: np.ndarray | None = None  # (n, 2) position, nan = no state
        self._v: np.ndarray | None = None  # (n, 2) speed
        self._p: np.ndarray | None = None  # (n, 2, 3) covariance [pp, pv, vv] per axis
        self._t: float | None = None

    def _start(self, xy, good):
        self._x = np.where(good[:, None], xy, np.nan)
        self._v = np.zeros_like(xy)
        self._p = np.zeros(xy.shape + (3,))
        self._p[..., 0], self._p[..., 2] = self.r ** 2, 1.0  # speed unknown at first

    def update(self, points, timestamp: float):
        if points is None:
            return None
        array = np.asarray(points, dtype=np.float64)
        if array.ndim != 2 or array.shape[1] < 3 or not len(array):
            return points
        xy, conf = array[:, :2], array[:, 2]
        good = conf >= self.min_confidence
        dt = None if self._t is None else timestamp - self._t
        if dt is None or dt <= 0 or dt > self.max_gap_s or self._x is None or self._x.shape != xy.shape:
            self._start(xy, good)
            self._t = timestamp
            return array.copy()
        self._t = timestamp
        out = array.copy()
        fresh = good & np.isnan(self._x[:, 0])
        if fresh.any():
            self._x[fresh], self._v[fresh] = xy[fresh], 0.
            self._p[fresh, :, 0], self._p[fresh, :, 1], self._p[fresh, :, 2] = self.r ** 2, 0., 1.0
        live = good & ~fresh
        if live.any():
            x, v, p = self._x[live], self._v[live], self._p[live]
            # predict: x += v·dt; P = F P Fᵀ + Q
            x = x + v * dt
            pp, pv, vv = p[..., 0], p[..., 1], p[..., 2]
            pp = pp + 2 * dt * pv + dt * dt * vv + self.q * dt ** 3 / 3
            pv = pv + dt * vv + self.q * dt ** 2 / 2
            vv = vv + self.q * dt
            # correct with the measured point
            r2 = (self.r / np.maximum(conf[live], self.min_confidence)) ** 2
            s = pp + r2[:, None]
            k0, k1 = pp / s, pv / s
            innovation = xy[live] - x
            x = x + k0 * innovation
            v = v + k1 * innovation
            pp, pv, vv = (1 - k0) * pp, (1 - k0) * pv, vv - k1 * pv
            self._x[live], self._v[live] = x, v
            self._p[live] = np.stack([pp, pv, vv], axis=-1)
            out[live, :2] = x
        self._x[~good] = np.nan  # occluded: drop the state, show the raw point (the screen fades it)
        return out


def counter_update(counter, kalman: KalmanPoints, keypoints, timestamp: float, model=None) -> dict:
    """Count on Kalman-filtered joints, but save the analysed RTMPose points in the frame.

    The screens apply the same filter (흔들림 보정, on by default), so the angles they show match the counted ones, and
    switching 흔들림 보정 off still shows the points exactly as RTMPose gave them.
    model: an app.stgcn.StgcnCounter fed the same filtered joints. When given, it decides the shown phase and the count
    (the rule counter still supplies the joint angles)."""
    smooth = kalman.update(keypoints, timestamp) if keypoints is not None else kalman.reset()
    frame = counter.update(smooth, timestamp)
    if model is not None:
        phase = model.update(smooth if frame.get("keypoints") else None, timestamp)
        if phase is not None and frame.get("keypoints"):
            frame["phase"] = phase
        frame["rep_count"] = model.count
    if keypoints is not None and frame.get("keypoints"):
        frame["keypoints"] = np.asarray(keypoints, dtype=np.float64).round(6).tolist()
    return frame
