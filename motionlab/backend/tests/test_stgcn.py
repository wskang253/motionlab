"""Team ST-GCN/TCN joint count path (app.stgcn, 2026-11-30)."""
import numpy as np
import pytest

from app import stgcn
from app.stgcn import DOWN, READY, UP, PhaseCounter, StgcnCounter, frame_features, torso_length


def feed(counter, phases, fps=15.0):
    for i, p in enumerate(phases):
        counter.update(p, i / fps)
    counter.finish()
    return counter.events


def test_phase_counter_counts_when_an_up_segment_ends():
    # settings at 15 fps: smooth 5 frames, min UP 4 frames (0.3 s rounds to 4), READY bridge 15 frames
    seq = [READY] * 10 + ([DOWN] * 10 + [UP] * 10 + [READY] * 20) * 3
    events = feed(PhaseCounter(15), seq)
    assert len(events) == 3
    first = events[0]
    assert first["down"] < first["up"] <= first["end"]


def test_short_ready_gap_inside_up_is_one_rep_and_up_blips_are_smoothed_away():
    bridged = [READY] * 10 + [DOWN] * 10 + [UP] * 8 + [READY] * 6 + [UP] * 8 + [READY] * 30
    assert len(feed(PhaseCounter(15), bridged)) == 1
    blip = [READY] * 10 + [DOWN] * 10 + [UP] * 2 + [DOWN] * 20 + [READY] * 30
    assert len(feed(PhaseCounter(15), blip)) == 0
    # Team rule kept for parity: READY frames waiting in the bridge count toward the UP length, so a short UP that is
    # followed by READY counts once the bridge closes (min UP only rejects an UP that is cut by DOWN).
    cut = [READY] * 10 + [DOWN] * 10 + [UP] * 3 + [DOWN] * 3 + [READY] * 30
    assert len(feed(PhaseCounter(15), cut)) == 0


def test_open_up_at_the_end_counts_unless_nothing_else_was_seen():
    assert len(feed(PhaseCounter(15), [READY] * 10 + [DOWN] * 10 + [UP] * 10)) == 1
    assert len(feed(PhaseCounter(15), [UP] * 30)) == 0  # standing still from the start is not a rep


def test_features_are_mid_hip_centred_and_torso_scaled():
    p = np.zeros((17, 3))
    p[:, 2] = .9
    p[5], p[6], p[11], p[12] = [.45, .3, .9], [.55, .3, .9], [.45, .5, .2], [.55, .5, .9]
    torso = torso_length(p, 1.0)
    assert torso == pytest.approx(.2)
    f = frame_features(p, 1.0, torso)
    assert f.shape == (17, 4)
    assert f[11, 0] == pytest.approx(-.25) and f[12, 1] == pytest.approx(0)
    assert f[5, 1] == pytest.approx(-1.0)                    # shoulders one torso above the hips, y down
    assert f[11, 3] == 0 and f[12, 3] == 1                   # mask = score >= 0.3


@pytest.mark.skipif(not stgcn.model_path().is_file(), reason="team ST-GCN/TCN model file not installed")
def test_model_runs_on_a_15_fps_grid_and_still_pose_is_not_counted():
    standing = np.zeros((17, 3))
    standing[:, 2] = .95
    ys = [.12, .1, .1, .11, .11, .25, .25, .38, .38, .5, .5, .52, .52, .72, .72, .92, .92]
    standing[:, 0], standing[:, 1] = .5 + np.linspace(-.03, .03, 17), ys
    counter = StgcnCounter("squat", 16 / 9)
    for i in range(16):  # 7.5 fps input → 15 fps grid: about twice as many model windows
        counter.update(standing, i / 7.5)
    assert counter._windows == 31
    assert counter.repetitions([]) == []
    assert set(counter.action()) == {"squat", "bench_press", "deadlift"}


def test_unknown_exercise_is_refused():
    with pytest.raises(ValueError):
        StgcnCounter("lunge", 1.0)
