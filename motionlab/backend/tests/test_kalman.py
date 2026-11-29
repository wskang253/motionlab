"""Kalman joint filter (관절 안정화, team presentation 2026-11-19)."""
import json
from pathlib import Path

import numpy as np
import pytest

from app.kalman import KalmanPoints

GOLDEN = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "kalman_golden.json"


def noise(i, j=0):
    return ((i * 7919 + j * 104729) % 13 - 6) / 600  # fixed ±0.01 pattern, same as tests/smoothing.test.ts


def test_still_joint_stops_shaking_and_moving_joint_is_followed():
    f = KalmanPoints()
    shake = raw = 0.
    prev = None
    for i in range(40):
        out = f.update([[.5 + noise(i), .5, .9]], i / 15)
        if prev is not None and i > 5:
            shake += abs(out[0][0] - prev[0][0])
            raw += abs(noise(i) - noise(i - 1))
        prev = out
    assert shake < raw * .75, (shake, raw)  # light setting: -31% on this pattern
    g = KalmanPoints()
    for i in range(30):
        last = g.update([[i * .02, 0., .9]], i / 15)
    assert abs(last[0][0] - 29 * .02) < .01  # constant velocity: no steady lag


def test_hidden_joint_passes_through_and_restarts_and_a_long_gap_resets():
    f = KalmanPoints()
    for i in range(10):
        f.update([[.5, .5, .9], [.2, .2, .9]], i / 15)
    hidden = f.update([[.9, .9, .1], [.2, .2, .9]], 10 / 15)
    assert hidden[0].tolist() == [.9, .9, .1]
    back = f.update([[.7, .7, .9], [.2, .2, .9]], 11 / 15)
    assert back[0][:2].tolist() == [.7, .7]  # first frame after hiding starts from the measured point
    assert f.update([[.1, .1, .9], [.8, .8, .9]], 11 / 15 + .6)[1][:2].tolist() == [.8, .8]  # gap > 0.5 s


def test_low_confidence_points_are_followed_less():
    sure, doubt = KalmanPoints(), KalmanPoints()
    for i in range(10):
        sure.update([[.5, .5, .9]], i / 15)
        doubt.update([[.5, .5, .35]], i / 15)
    a = sure.update([[.6, .5, .9]], 10 / 15)[0][0]
    b = doubt.update([[.6, .5, .35]], 10 / 15)[0][0]
    assert .5 < b < a < .6


def test_matches_the_browser_twin_on_the_shared_golden_sequence():
    """tests/fixtures/kalman_golden.json is checked by tests/smoothing.test.ts too, so both filters give the same points."""
    golden = json.loads(GOLDEN.read_text(encoding="utf-8"))
    f = KalmanPoints()
    for frame, expected in zip(golden["input"], golden["output"]):
        out = f.update(frame["points"], frame["time"])
        assert np.allclose(np.asarray(out, float), np.asarray(expected, float), atol=1e-12)


def test_bad_settings_are_rejected():
    with pytest.raises(ValueError):
        KalmanPoints(q_accel=0)
