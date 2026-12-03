"""Plate + pose count paths (team presentation 2026-11-19, "원판 + 포즈 모델").

Both paths run over the whole video. The plate path is active while the plate detector sees the plate and for HOLD_S
seconds after its last detection; otherwise the pose (joint) path is active. A repetition is counted only when its own
path is active at its completion time: plate repetitions at `back`, joint repetitions at `end`.

1.1.0 (2026-11-29, user decision): after the set. A joint repetition that ends more than
max(TAIL_MIN_S, TAIL_FACTOR × median counted plate repetition length) after the last counted plate repetition is not
counted: once the bar is racked the plate often leaves the picture and the joint counter read the lifter's movement
afterwards as repetitions (fixed test list: bench stu10_9, 2 extra). A real last repetition the plate missed ends within
about one repetition (plus a short pause) after the previous one, so it stays.

The pose (joint) path is the team's: RTMPose joints, Kalman-filtered (app.kalman), counted by the team ST-GCN/TCN phase
model (app.stgcn, stgcn-tcn-kalman-fold0-1.0.0, since 2026-11-30). The RTMPose joint rule counter (cycle-1.3.0) is used
only when the model file is missing.
"""
from __future__ import annotations

from bisect import bisect_right
from statistics import median

VERSION = "plate-pose-switch-1.1.0"
HOLD_S = .5
TAIL_MIN_S = 2.
TAIL_FACTOR = 1.5
DETECTED = ("det", "det_low")  # plate detector boxes; KLT-only, rim and lost frames are not detections


def seen_intervals(times, sources, hold: float = HOLD_S) -> list[list[float]]:
    """Merge detection times into [first, last] runs whose gaps are ≤ hold (then 'active' is t ∈ [first, last + hold])."""
    out: list[list[float]] = []
    for t, src in zip(times, sources):
        if src not in DETECTED:
            continue
        t = float(t)
        if out and t - out[-1][1] <= hold:
            out[-1][1] = t
        else:
            out.append([t, t])
    return [[round(a, 3), round(b, 3)] for a, b in out]


def plate_active(intervals, t: float, hold: float = HOLD_S) -> bool:
    i = bisect_right([a for a, _ in intervals], t) - 1
    return i >= 0 and t <= intervals[i][1] + hold + 1e-9


def tail_limit(plate_counted) -> float | None:
    """Latest joint completion time still counted after the set; None without a counted plate repetition."""
    if not plate_counted:
        return None
    length = median(float(r["back"]) - float(r["start"]) for r in plate_counted)
    return max(float(r["back"]) for r in plate_counted) + max(TAIL_MIN_S, TAIL_FACTOR * length)


def combine(plate_reps, joint_reps, intervals, hold: float = HOLD_S, tail: bool = True):
    """(plate reps counted, joint reps counted, joint reps left out after the set) under the path switch."""
    plate = [r for r in plate_reps if plate_active(intervals, float(r["back"]), hold)]
    joint = [r for r in joint_reps if not plate_active(intervals, float(r["end"]), hold)]
    limit = tail_limit(plate) if tail else None
    after = [r for r in joint if limit is not None and float(r["end"]) > limit + 1e-9]
    return plate, [r for r in joint if r not in after], after
