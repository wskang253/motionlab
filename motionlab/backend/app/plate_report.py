"""Team plate report (template3) data derived from saved MotionLab analyses.

The teammate's web computes user+reference in one job. MotionLab analyses each
video separately, so this module rebuilds the team's report inputs from the
saved per-video results (plate observations + RTMPose/VideoPose3D frames) and
then calls the team's rules verbatim:

* ``plate_vendor.findings.calculate``   numbered difference cards, outliers,
  position-by-position knee/hip/trunk judgments
* ``core.compare.judge.run_compare`` + ``core.text.templates.render``
  set-level sentences (vs reference: lowering time, bottom pause)
* ``core.geometry`` plate-implied diameter / stature checks

No inference runs here; old plate results work without re-analysis. Angles are
display comparisons from model estimates, not validated coaching measurements.
"""
from __future__ import annotations

import math
import re
from typing import Any

import numpy as np

from .plate import finite

TEAM_EXERCISE = {"squat": "squat", "bench_press": "benchpress", "deadlift": "deadlift"}
CORE_EXERCISE = {"squat": "squat", "bench_press": "bench", "deadlift": "deadlift"}
# MediaPipe-33 ids the team rules index, from H36M (VideoPose3D) and COCO-17 (RTMPose body).
J3_NAMES = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
MP_FROM_H36M = {0: 9, 11: 11, 12: 14, 13: 12, 14: 15, 15: 13, 16: 16, 23: 4, 24: 1, 25: 5, 26: 2, 27: 6, 28: 3}
MP_FROM_COCO = {0: 0, 11: 5, 12: 6, 13: 7, 14: 8, 15: 9, 16: 10, 23: 11, 24: 12, 25: 13, 26: 14, 27: 15, 28: 16}
# Halpe26 feet in MotionLab order: L big toe, R big toe, L small toe, R small toe, L heel, R heel.
MP_FROM_FEET = {29: 4, 30: 5, 31: 0, 32: 1}
POSE_MATCH_S = 0.1


def _pose_index(analysis):
    frames = analysis.get("frames") or []
    times = np.asarray([f["time"] for f in frames], float)
    return frames, times


def _nearest(times, t):
    if not len(times):
        return None
    i = int(np.searchsorted(times, t))
    best = min((j for j in (i - 1, i) if 0 <= j < len(times)), key=lambda j: abs(times[j] - t))
    return best if abs(times[best] - t) <= POSE_MATCH_S else None


def _depth_filled(plate):
    t = np.asarray([f["time"] for f in plate["frames"]], float)
    d = np.asarray([np.nan if f.get("depth_cm") is None else f["depth_cm"] for f in plate["frames"]], float)
    ok = np.isfinite(d)
    if ok.any():
        d = np.interp(t, t[ok], d[ok])
    else:
        d = np.zeros_like(t)
    return t, d


def _skeleton_source(frames):
    with3d = sum(1 for f in frames if f.get("keypoints3d") and len(f["keypoints3d"]) == 17)
    return "3d" if frames and with3d >= .5 * len(frames) else "2d"


def _joints(frame, source, width, height, oriented=None):
    """One frame in the team's j3 layout (y up). Missing joints make the frame unusable.

    3D frames use ``oriented`` (team body_basis applied, so +y is the standing body's up axis)."""
    if frame is None:
        return None
    if source == "3d":
        if oriented is None or not np.isfinite(oriented).all():
            return None
        return [oriented[MP_FROM_H36M[j]].tolist() for j in J3_NAMES]
    k = frame.get("keypoints")
    if not k or len(k) != 17:
        return None
    out = []
    for j in J3_NAMES:
        x, y, c = k[MP_FROM_COCO[j]]
        if c < .3:
            return None
        out.append([x * width, -y * height, 0.0])
    return out


def video_view(analysis: dict[str, Any]) -> dict[str, Any]:
    """Team ``build_video`` subset needed by findings.calculate and the report."""
    plate = analysis["plate"]
    t, depth = _depth_filled(plate)
    frames, ptimes = _pose_index(analysis)
    source = _skeleton_source(frames)
    w, h = plate["width"], plate["height"]
    oriented = pose_frame(analysis)["oriented"] if source == "3d" else None
    j3 = [_joints(frames[i], source, w, h, None if oriented is None else oriented[i])
          if (i := _nearest(ptimes, x)) is not None else None for x in t]
    reps = []
    for r in plate["repetitions"]:
        lo, hi = sorted((r["far_in"], r["far_out"]))
        reps.append(dict(n=r["n"], start=r["start"], far_in=lo, far_out=hi, far=(lo + hi) / 2, back=r["back"],
                         rom_cm=r["rom_cm"], v=r.get("velocity_m_s"), down=r["down"], pause=r["pause"], up=r["up"],
                         far_pause=r.get("far_pause", r["pause"]), far_dist_m=r.get("far_dist_m")))
    return dict(t=t.tolist(), depth=depth.tolist(), reps=reps, j3names=J3_NAMES, j3=j3, skeleton_source=source,
                fps=analysis.get("source_fps") or analysis.get("fps"), duration=analysis.get("duration_seconds"))


def set_summary(exercise, fps, reps):
    from .plate_vendor.core.compare.summary import from_values
    rest = [max(0.0, reps[i + 1]["start"] - r["back"]) if i + 1 < len(reps) else None for i, r in enumerate(reps)]
    return from_values(CORE_EXERCISE[exercise], fps or 30.0,
                       far_dist=[r.get("far_dist_m") for r in reps], down=[r["down"] for r in reps],
                       far_pause=[r.get("far_pause") for r in reps], up=[r["up"] for r in reps],
                       rom=[r["rom_cm"] / 100 for r in reps], v_mean=[r.get("v") for r in reps], rest_pause=rest)


def _raw_rows(frames, w, h):
    """Pixel MediaPipe-33 landmarks (x, y, z, visibility) for a list of MotionLab frames (None = missing)."""
    raw = np.full((len(frames), 33, 4), np.nan)
    for row, frame in enumerate(frames):
        if frame is None:
            continue
        k, feet = frame.get("keypoints") or [], frame.get("foot_keypoints") or []
        if len(k) == 17:
            for mp, c in MP_FROM_COCO.items():
                raw[row, mp] = [k[c][0] * w, k[c][1] * h, 0, k[c][2]]
        if len(feet) == 6:
            for mp, c in MP_FROM_FEET.items():
                raw[row, mp] = [feet[c][0] * w, feet[c][1] * h, 0, feet[c][2]]
    return raw


def _raw_mp33(analysis, t):
    """Raw MP33 rows at plate times for the team geometry checks."""
    frames, ptimes = _pose_index(analysis)
    picked = [frames[i] if (i := _nearest(ptimes, x)) is not None else None for x in t]
    return _raw_rows(picked, analysis["plate"]["width"], analysis["plate"]["height"])


_POSE_CACHE: dict[int, tuple[Any, dict[str, Any]]] = {}


def pose_frame(analysis: dict[str, Any]) -> dict[str, Any]:
    """Team server.compare.aligned_3d orientation on MotionLab's VideoPose3D frames.

    ``body_basis`` takes the standing frames (2D evidence: upright trunk, straight knees) and builds
    [lateral, up, forward] axes: up = median feet->nose direction, forward signed by heel->toe.
    Without a standing frame it falls back to the camera up axis (the previous behaviour).
    Returns the oriented stream (pose frame order) plus the 3x3 basis and the standing foot anchor
    (x, z) the report's 3D mannequin uses to place both people on one floor."""
    hit = _POSE_CACHE.get(id(analysis))
    if hit is not None and hit[0] is analysis:
        return hit[1]
    from .plate_vendor.core.geometry import standing_frames
    from .plate_vendor.core.geometry.pose3d import body_basis
    frames, _ = _pose_index(analysis)
    q = np.asarray([f["keypoints3d"] if f.get("keypoints3d") and len(f["keypoints3d"]) == 17 else [[np.nan] * 3] * 17
                    for f in frames], float).reshape(len(frames), 17, 3)
    raw = _raw_rows(frames, analysis["plate"]["width"], analysis["plate"]["height"])
    stand = standing_frames(raw) if len(frames) else np.zeros(0, bool)
    valid = np.isfinite(q).all(axis=(1, 2)) if len(q) else np.zeros(0, bool)
    if valid.any():
        basis, notes = body_basis(q, stand, raw)
    else:
        basis, notes = np.diag([1.0, -1.0, -1.0]), ["No finite 3D frames"]
    oriented = np.einsum("ij,tkj->tki", basis, q) if len(q) else q
    anchor = [0.0, 0.0]
    use = valid & stand if (valid & stand).any() else valid
    if use.any():
        feet = oriented[use][:, [3, 6]].mean(axis=1)
        anchor = [float(np.median(feet[:, 0])), float(np.median(feet[:, 2]))]
    out = dict(oriented=oriented, stand=stand, basis=basis.tolist(), anchor=anchor,
               upright=bool((valid & stand).any()), notes=notes)
    if len(_POSE_CACHE) > 8:
        _POSE_CACHE.clear()
    _POSE_CACHE[id(analysis)] = (analysis, out)
    return out


def _segments(analysis, height_cm):
    """Team segments_cm after scale_floor: 3D bone lengths scaled so the standing nose is 92% of the input height."""
    if height_cm is None:
        return {}
    pose = pose_frame(analysis)
    q, stand = pose["oriented"], pose["stand"]
    if not len(q):
        return {}
    nose = q[:, 9, 1] - q[:, [3, 6], 1].min(axis=1)
    use = stand & np.isfinite(nose) & (nose > 1e-6)
    if not use.any():
        return {}
    scale = height_cm / 100 * .92 / float(np.median(nose[use]))
    out = {}
    for name, edges in (("thigh_cm", ((1, 2), (4, 5))), ("shin_cm", ((2, 3), (5, 6))), ("torso_cm", ((1, 14), (4, 11)))):
        values = np.stack([np.linalg.norm(q[:, a] - q[:, b], axis=1) for a, b in edges], axis=1)
        good = values[np.isfinite(values)]
        out[name] = float(np.median(good) * scale * 100) if good.size else None
    return out


def geometry(analysis: dict[str, Any]) -> dict[str, Any]:
    from .plate_vendor.core.geometry import (plate_geometry, standing_frames, stature, implied_plate_diameter,
                                              plate_suggestion, box_angle_reliable, retake_warning)
    plate = analysis["plate"]
    opts = plate["options"]
    size = (plate["width"], plate["height"])
    t = np.asarray([f["time"] for f in plate["frames"]], float)
    boxes = np.asarray([f["box"] if f.get("box") else [np.nan] * 4 for f in plate["frames"]], float)
    raw = _raw_mp33(analysis, t)
    stand = standing_frames(raw)
    g = plate_geometry(boxes, size, opts["plate_mm"])
    reliable = box_angle_reliable(boxes, size)
    measured, _ = stature(raw, g, stand)
    height = opts.get("height_cm")
    basis = "input_height" if height is not None else "prior_170"
    implied = implied_plate_diameter(raw, boxes, size, stand, height if height is not None else 170., reliable)
    return dict(cam_angle=g["angle_deg"], angle_reliable=reliable, dist_m=float(np.median(g["distance_m"])),
                retake_warn=bool(reliable and retake_warning(g["angle_deg"])), stature_cm=height,
                **_segments(analysis, height),
                check=dict(stature_plate_cm=None if measured is None else measured * 100,
                           warn=bool(height is not None and measured is not None and abs(measured * 100 - height) / height > .15),
                           plate_mm_implied=implied, plate_mm_basis=basis, plate_suggest=plate_suggestion(implied, opts["plate_mm"])))


def safe_geometry(analysis):
    """Geometry is supplementary: a degenerate track (no positive box) hides the card instead of failing the report."""
    try:
        return geometry(analysis)
    except (ValueError, IndexError, KeyError):
        return None


def _compute(exercise, user, ref):
    """Shared team computation: views, set sentences, findings and judgments."""
    from .plate_vendor.findings import calculate, POS
    from .plate_vendor.core.compare.judge import run_compare
    from .plate_vendor.core.text.templates import render
    if ref is not None and not ref.get("plate"):
        ref = None
    core_ex = CORE_EXERCISE[exercise]
    vu = video_view(user)
    vr = video_view(ref) if ref is not None else None
    ref_issue = None
    if vr is not None and not vr["reps"]:
        # A reference without one complete repetition: report the user's set alone (the comparison used to be skipped
        # entirely, which also blanked the user's own posture table) and say why.
        vr, ref, ref_issue = None, None, "no_reps"
    sentences = []
    if vu["reps"]:
        su = set_summary(exercise, vu["fps"], vu["reps"])
        sr = set_summary(exercise, vr["fps"], vr["reps"]) if vr is not None and vr["reps"] else None
        compares = run_compare(su, sr)
        if not any(r.get("far_dist_m") is not None for r in vu["reps"]):
            # Results saved before far_dist was kept: leave the value out instead of reporting "0 reps".
            compares = [c for c in compares if c.value != "far_dist"]
        sentences = [dict(kind=s.kind, text=s.text, key=s.key, shown=s.shown) for s in render(compares, core_ex)]
    bundle = dict(exercise=TEAM_EXERCISE[exercise], inputs=dict(plate_mm=user["plate"]["options"]["plate_mm"]),
                  user=vu, ref=vr, sentences=sentences)
    findings, judgments = ({"cards": [], "extra": [], "outliers": [], "per_rep_angles": {}, "pos_times": {}},
                           {p: {} for p in POS})
    if vu["reps"]:
        same_source = vr is None or vu['skeleton_source'] == vr['skeleton_source']
        findings, judgments = calculate(bundle, posture_cards=same_source)
        if not same_source:
            for position in judgments.values():
                for judgment in position.values():
                    judgment.update(d=None, se=None, lim=None, k=None, hit=False)
    return core_ex, vu, vr, ref, sentences, findings, judgments, ref_issue


LLM_BODY_FROM = (1, 5, 0)  # team-plate-motionlab-1.5.0 (2026-11-29)


def llm_body(analysis: dict[str, Any]) -> dict[str, Any] | None:
    """Height-scaled segment lengths for the AI explanation (team presentation 2026-11-19: 사전 계산 지표와 신체 길이).

    Only results analysed with rules >= 1.5.0, with an entered height and a 3D skeleton: the lengths are the same
    _segments estimate shown under "원판으로 알아낸 값". Older saved results keep the payload (and the saved AI explanation)
    they had, so nothing already generated disappears."""
    match = re.fullmatch(r"team-plate-motionlab-(\d+)\.(\d+)\.(\d+)", str(analysis.get("rules_version") or ""))
    if not match or tuple(map(int, match.groups())) < LLM_BODY_FROM:
        return None
    height = (analysis.get("plate") or {}).get("options", {}).get("height_cm")
    geo = safe_geometry(analysis) if height is not None else None
    segments = {k: geo[k] for k in ("thigh_cm", "shin_cm", "torso_cm") if geo and geo.get(k)}
    if not segments:
        return None
    return dict(geo=segments, geo_check=dict(warn=bool(geo["check"]["warn"])), pose3d_height_cm=height)


def feedback_bundle(exercise: str, user: dict[str, Any], ref: dict[str, Any] | None) -> dict[str, Any]:
    """Team result_v3 subset consumed by llm_feedback.build_payload.

    pose3d_scale is 'input_height' only when llm_body() gives height-scaled segment lengths; otherwise body/segment
    explanations stay disabled as before."""
    _, vu, vr, ref, sentences, findings, _, _ = _compute(exercise, user, ref)
    body = llm_body(user)
    if vr is not None and vu['skeleton_source'] != vr['skeleton_source']:
        findings['per_rep_angles'] = {}
    opts = user["plate"]["options"]
    return finite(dict(exercise=TEAM_EXERCISE[exercise], sentences=sentences, findings=findings,
                       pose3d_scale="input_height" if body else "model_native",
                       inputs=dict(plate_mm=opts["plate_mm"], load_kg=opts.get("load_kg"), height_cm=opts.get("height_cm"),
                                   **({"plate_mm_ref": ref["plate"]["options"]["plate_mm"]} if vr is not None else {})),
                       user=dict(reps=vu["reps"], duration=vu["duration"], plate_used=100 * user["plate"]["tracking_ratio"],
                                 **(body or dict(geo={}))),
                       ref=dict(reps=vr["reps"]) if vr is not None else None))


def build_report(exercise: str, user: dict[str, Any], ref: dict[str, Any] | None) -> dict[str, Any]:
    """Team finalize_bundle on two saved analyses. ``ref`` may be None (record-only report)."""
    from .plate_vendor.core.text.templates import summary_sentence
    core_ex, vu, vr, ref, sentences, findings, judgments, ref_issue = _compute(exercise, user, ref)
    speeds = [r["v"] for r in vu["reps"]]
    valid = [v for v in speeds if v is not None]
    v_loss = round(100 * (max(valid) - speeds[-1]) / max(valid), 1) if valid and max(valid) > 0 and speeds[-1] is not None else None

    def medians(v):
        return {k: float(np.median([r[k] or 0 for r in v["reps"]])) for k in ("down", "pause", "up")} if v["reps"] else None

    def public(v, analysis):
        times = {x["n"]: x for x in findings["pos_times"].get("user" if v is vu else "ref", [])}
        pose = pose_frame(analysis)
        return dict(skeleton_source=v["skeleton_source"], geo=safe_geometry(analysis), set_median=medians(v),
                    pose3d=dict(basis=pose["basis"], anchor=pose["anchor"], upright=pose["upright"]),
                    reps=[dict(n=r["n"], dmax=r.get("dmax"), mid_down=times.get(r["n"], {}).get("MID_DOWN"),
                               far=r["far"], mid_up=times.get(r["n"], {}).get("MID_UP")) for r in v["reps"]])

    same_source = vr is None or vu['skeleton_source'] == vr['skeleton_source']
    return finite(dict(version=2, exercise=exercise, has_ref=vr is not None, posture_cards=same_source, ref_issue=ref_issue,
                       posture_comparison=dict(status='no_reference' if vr is None else 'available' if same_source else 'source_mismatch',
                           message=None if same_source else '두 영상의 관절값이 2D와 3D로 달라 각도 차이는 비교하지 않았어요. 원판 이동과 템포는 비교할 수 있어요.'),
                       sentences=sentences, findings={k: findings[k] for k in ("cards", "extra", "outliers", "per_rep_angles")},
                       angle_judgments=judgments, kpi=judgments.get("FAR", {}).get("knee"), v_loss=v_loss,
                       summary=summary_sentence(core_ex, len(speeds), speeds, v_loss).text if speeds else None,
                       user=public(vu, user), ref=public(vr, ref) if vr is not None else None))
