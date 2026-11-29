"""One Euro joint filter — reference twin of the live webcam display filter (src/lib/smoothing.ts OneEuroPoints), used by the
dataset experiments (work/smoothing_eval). The rep counter does NOT use it: on the 466 labelled videos no setting improved the
count (MAE 1.167 raw, 1.157–1.657 filtered) while every setting raised the deepest angle, so counting stays on raw points.

One Euro filter (Casiez et al., CHI 2012): a low-pass filter whose cutoff rises with speed, so a still joint stops shaking
while a fast joint (the bottom of a squat) is followed with little lag. Causal (uses only past frames), so it suits the
webcam. Coordinates are the normalised [x, y] of the pose frames; a joint below MIN_CONFIDENCE is passed through unchanged
and resets its filter, so an occluded joint never drags a stale position along.
"""
from __future__ import annotations

import math

import numpy as np

MIN_CONFIDENCE = .3
# Chosen on the 466 labelled videos (work/smoothing_eval/one_euro_grid.log): jitter 3.78 -> 2.38 (% torso, median 2nd
# difference) with the deepest angle moved 0.84 deg (median); slower settings shook less but moved the bottom 2-4 deg.
MIN_CUTOFF_HZ = 1.0
BETA = 15.0
D_CUTOFF_HZ = 1.0


def _alpha(cutoff: float, dt: float) -> float:
    tau = 1. / (2 * math.pi * cutoff)
    return 1. / (1. + tau / dt)


class OneEuroPoints:
    """Filters one person's joints frame by frame. `update(points, t)` takes (n, 3) [x, y, confidence] and returns a copy."""

    def __init__(self, min_cutoff: float = MIN_CUTOFF_HZ, beta: float = BETA, d_cutoff: float = D_CUTOFF_HZ,
                 min_confidence: float = MIN_CONFIDENCE, max_gap_s: float = .5):
        if min_cutoff <= 0 or beta < 0 or d_cutoff <= 0:
            raise ValueError("필터 설정이 올바르지 않습니다.")
        self.min_cutoff, self.beta, self.d_cutoff = float(min_cutoff), float(beta), float(d_cutoff)
        self.min_confidence, self.max_gap_s = float(min_confidence), float(max_gap_s)
        self.reset()

    def reset(self) -> None:
        self._x: np.ndarray | None = None   # filtered xy per joint (nan = no state)
        self._dx: np.ndarray | None = None  # filtered speed per joint
        self._t: float | None = None

    def update(self, points, timestamp: float):
        if points is None:
            return None
        array = np.asarray(points, dtype=np.float64)
        if array.ndim != 2 or array.shape[1] < 3 or not len(array):
            return points
        xy, conf = array[:, :2], array[:, 2]
        dt = None if self._t is None else timestamp - self._t
        if dt is None or dt <= 0 or dt > self.max_gap_s or self._x is None or self._x.shape != xy.shape:
            self._x = np.where((conf >= self.min_confidence)[:, None], xy, np.nan)
            self._dx = np.zeros_like(xy)
            self._t = timestamp
            return array.copy()
        self._t = timestamp
        out = array.copy()
        good = conf >= self.min_confidence
        fresh = good & np.isnan(self._x[:, 0])
        self._x[fresh], self._dx[fresh] = xy[fresh], 0.
        live = good & ~fresh
        if live.any():
            speed = (xy[live] - self._x[live]) / dt
            a_d = _alpha(self.d_cutoff, dt)
            self._dx[live] = a_d * speed + (1 - a_d) * self._dx[live]
            cutoff = self.min_cutoff + self.beta * np.linalg.norm(self._dx[live], axis=1)
            a = np.array([_alpha(c, dt) for c in cutoff])[:, None]
            self._x[live] = a * xy[live] + (1 - a) * self._x[live]
            out[live, :2] = self._x[live]
        self._x[~good] = np.nan  # occluded: drop the state, show the raw point (the screen fades it)
        return out
