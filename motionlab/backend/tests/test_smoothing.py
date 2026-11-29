"""흔들림 보정 on the server: One Euro joints (app/smoothing.py) and the steadied person box (PersonTracker._steady)."""
import numpy as np

from app.inference import PersonTracker
from app.smoothing import OneEuroPoints


def wobble(i, j=0):
    return ((i * 7919 + j * 104729) % 13 - 6) / 600


def test_one_euro_calms_a_still_joint_and_follows_a_moving_one():
    f = OneEuroPoints()
    out = [f.update([[.5 + wobble(i), .5, .9]], i / 15)[0][0] for i in range(40)]
    raw = [.5 + wobble(i) for i in range(40)]
    assert np.abs(np.diff(out[5:])).sum() < .5 * np.abs(np.diff(raw[5:])).sum()
    g = OneEuroPoints()
    for i in range(30):
        last = g.update([[i * .02, 0, .9]], i / 15)
    assert abs(last[0][0] - 29 * .02) < .03


def test_one_euro_passes_hidden_joints_and_resets_after_a_gap():
    f = OneEuroPoints()
    f.update([[.1, .1, .9]], 0.)
    assert f.update([[.9, .9, .1]], .1)[0].tolist() == [.9, .9, .1]       # low score: raw point, state dropped
    assert f.update([[.5, .5, .9]], .2)[0].tolist() == [.5, .5, .9]       # comes back fresh, no drag from .1
    assert f.update([[.6, .6, .9]], 5.)[0].tolist() == [.6, .6, .9]       # long gap: start over
    assert f.update(None, 5.1) is None


def test_steadied_box_damps_wobble_grows_at_once_and_takes_real_jumps():
    t = PersonTracker(box_smoothing=True)
    t.choose(np.array([[100., 100., 200., 400.]]))
    box, _ = t.choose(np.array([[110., 100., 210., 400.]]))          # 10 px wobble -> 5 px
    assert np.allclose(box[[0, 2]], [105, 205])
    box, _ = t.choose(np.array([[105., 60., 205., 400.]]))           # lifter stands up: taller at once
    assert box[3] - box[1] >= 340 - 1e-9
    box, _ = t.choose(np.array([[105., 200., 205., 400.]]))          # crouch: shrinks halfway, never below the detection
    assert 200 <= box[3] - box[1] < 340
    far, _ = t.choose(np.array([[400., 100., 500., 400.]]))          # no overlap: not the same box, nothing blended
    assert far is None or np.allclose(far, [400, 100, 500, 400])
    raw = PersonTracker(box_smoothing=False)
    raw.choose(np.array([[100., 100., 200., 400.]]))
    assert np.allclose(raw.choose(np.array([[110., 100., 210., 400.]]))[0], [110, 100, 210, 400])
