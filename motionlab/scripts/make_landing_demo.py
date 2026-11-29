"""Landing feature tour: turn an offline-app result export into the small overlay the tour reads.

Usage (from motionlab):
    backend\\.venv\\Scripts\\python.exe -X utf8 scripts/make_landing_demo.py EXPORT.json VIDEO.mp4 [--kind main|reference]

EXPORT.json is the file from the result screen's "결과 내보내기" (GET /api/export/{id}: {session, analysis}) for the
same VIDEO.mp4. The script copies the video to public/demo/<exercise>[-reference].mp4 and writes the matching .json:
  {source, exercise, width, height, duration, plate_mm, load_kg,
   frames:[[t, 17×[x,y,score]]], plate:[[t,x,y]], reps:[{n,start,bottom,turn,end,rom,down,pause,up,speed,knots?}],
   frames3d?:[[t,17×[x,y,z]]], angles?:[[t,{angle_name:degrees}]]}
2D coordinates are normalized to 0..1. Without this file the tour shows its example numbers, so only publish a
video you are allowed to show and whose result you checked in the app.
3D coordinates retain the VideoPose3D output coordinate system.
knots preserves [timestamps, monotonic height progress 0..1]. Existing assets require --overwrite.
The CLI checks video duration and dimensions against the result before writing either file.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "demo"
EXERCISES = {"squat", "bench_press", "deadlift"}


def r(value: float, digits: int = 3) -> float:
    return round(float(value), digits)


def finite(*values) -> bool:
    return all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in values)


def number(value, name: str, *, positive=False, minimum=None) -> float:
    if not finite(value) or (positive and value <= 0) or (minimum is not None and value < minimum):
        raise ValueError(f"{name}: 유효한 수치가 필요합니다.")
    return float(value)


def points(value, name: str, *, normalized: bool) -> list:
    if value is None or value == []:
        return []
    if not isinstance(value, list) or len(value) != 17:
        raise ValueError(f"{name}: 17개 관절 또는 빈 배열이 필요합니다.")
    result = []
    for p in value:
        if not isinstance(p, (list, tuple)) or len(p) != 3 or not finite(*p):
            raise ValueError(f"{name}: 유한한 관절 좌표 세 개가 필요합니다.")
        if normalized and any(v < 0 or v > 1 for v in p):
            raise ValueError(f"{name}: 2D 좌표와 신뢰도는 0~1이어야 합니다.")
        result.append([r(v, 5) for v in p])
    return result


def progress_knots(value, start: float, end: float, name: str) -> list | None:
    if value is None:
        return None
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        raise ValueError(f"{name}: 시각과 진행률 배열이 필요합니다.")
    ts, ps = value
    if not isinstance(ts, list) or not isinstance(ps, list) or len(ts) != len(ps) or len(ts) < 2:
        raise ValueError(f"{name}: 같은 길이의 시각과 진행률 배열이 필요합니다.")
    previous_t, previous_p = -1.0, 0.0
    for t, p in zip(ts, ps):
        # Backend knots include the nearest decoded frame around fitted start/end, so a
        # sample can sit just outside the fit. Preserve those measured sample times.
        if not finite(t, p) or not start - .15 <= t <= end + .15 or t < previous_t or not previous_p <= p <= 1:
            raise ValueError(f"{name}: 반복 안의 시간순 시각과 0~1 단조 진행률이 필요합니다.")
        previous_t, previous_p = t, p
    if ps[0] > .01 or ps[-1] < .99:
        raise ValueError(f"{name}: 시작 0과 종료 1 진행률이 필요합니다.")
    return [[r(t, 4) for t in ts], [r(p, 6) for p in ps]]


def convert(export: dict, max_fps: float = 15.0) -> dict:
    number(max_fps, "관절 프레임 제한", positive=True)
    if not isinstance(export, dict) or not isinstance(export.get("analysis"), dict):
        raise ValueError("오프라인판의 {session, analysis} 결과 내보내기 파일이 필요합니다.")
    analysis = export["analysis"]
    exercise = analysis.get("exercise")
    if exercise not in EXERCISES:
        raise ValueError(f"지원하지 않는 종목입니다: {exercise!r}")
    plate = analysis.get("plate")
    if not isinstance(plate, dict) or not isinstance(plate.get("repetitions"), list) or not plate["repetitions"]:
        raise ValueError("원판 반복이 없는 결과입니다. 원판으로 횟수를 센 결과를 내보내 주세요.")
    width = number(plate.get("width"), "영상 너비", positive=True)
    height = number(plate.get("height"), "영상 높이", positive=True)
    if width != int(width) or height != int(height):
        raise ValueError("영상 너비와 높이는 양의 정수여야 합니다.")
    duration = number(analysis.get("duration_seconds"), "영상 길이", positive=True)
    options = plate.get("options") or {}
    if not isinstance(options, dict):
        raise ValueError("원판 입력값 정보가 올바르지 않습니다.")
    plate_mm = number(options.get("plate_mm"), "원판 지름", positive=True)
    load_kg = options.get("load_kg")
    if load_kg is not None:
        load_kg = number(load_kg, "바 전체 무게", positive=True)
    # Keypoints: COCO17 normalized already (CONTRACT Frame). Thin to max_fps to keep the file small.
    frames, angles, frames3d, last, previous = [], [], [], -math.inf, -1.0
    for f in analysis.get("frames") or []:
        if not isinstance(f, dict):
            raise ValueError("관절 프레임 정보가 올바르지 않습니다.")
        t = number(f.get("time"), "관절 프레임 시각", minimum=0)
        if t < previous or t > duration + .01:
            raise ValueError("관절 프레임 시각은 영상 안에서 시간순이어야 합니다.")
        previous = t
        kp = points(f.get("keypoints"), "2D 관절", normalized=True)
        kp3d = points(f.get("keypoints3d"), "3D 관절", normalized=False)
        raw_angles = f.get("angles") or {}
        if not isinstance(raw_angles, dict):
            raise ValueError("관절 각도는 이름과 수치로 된 객체여야 합니다.")
        measured_angles = {k: r(v, 3) for k, v in raw_angles.items() if isinstance(k, str) and finite(v)}
        if t - last < 1 / max_fps - 1e-6:
            continue
        timestamp = r(t, 4)
        frames.append([timestamp, kp])
        if kp3d:
            frames3d.append([timestamp, kp3d])
        if measured_angles:
            angles.append([timestamp, measured_angles])
        last = t
    # Plate centres: pixels in the plate report; normalize.
    track, previous = [], -1.0
    for p in plate.get("frames") or []:
        if not isinstance(p, dict):
            raise ValueError("원판 프레임 정보가 올바르지 않습니다.")
        t = number(p.get("time"), "원판 프레임 시각", minimum=0)
        if t < previous or t > duration + .01:
            raise ValueError("원판 프레임 시각은 영상 안에서 시간순이어야 합니다.")
        previous = t
        c = p.get("center")
        if c is None:
            continue
        if not isinstance(c, (list, tuple)) or len(c) != 2 or not finite(*c):
            raise ValueError("원판 중심은 유한한 픽셀 좌표 두 개여야 합니다.")
        # app/plate.py always stores pixel centres, even near the top-left corner.
        track.append([r(t, 4), r(c[0] / width, 6), r(c[1] / height, 6)])
    reps, previous_end = [], 0.0
    for i, rep in enumerate(plate["repetitions"]):
        if not isinstance(rep, dict):
            raise ValueError(f"{i + 1}회 반복 정보가 올바르지 않습니다.")
        name = f"{i + 1}회"
        start, bottom, turn, end = [number(rep.get(k), f"{name} {k}", minimum=0) for k in ("start", "far_in", "far_out", "back")]
        # The plate FSM fits neighbouring boundaries independently. Small fitted reversals/overlaps
        # occur in real exports; preserve start/end and measured metrics, canonicalize only the
        # display turn so the pause segment cannot have negative width.
        if turn < bottom - .15 or start < previous_end - .15:
            raise ValueError(f"{name}: 반복 경계의 역전·겹침이 허용 범위(0.15초)를 넘었습니다.")
        turn = max(turn, bottom)
        if not start < bottom <= turn < end <= duration + .01:
            raise ValueError(f"{name}: 시작·전환·종료 시각이 영상 길이 안에 있어야 합니다.")
        rom = number(rep.get("rom_cm"), f"{name} 이동 거리", positive=True)
        down = number(rep.get("down"), f"{name} 내림 시간", positive=True)
        up = number(rep.get("up"), f"{name} 올림 시간", positive=True)
        pause = number(rep.get("pause", 0), f"{name} 멈춤 시간", minimum=0)
        speed = number(rep.get("velocity_m_s"), f"{name} 실제 평균 올림 속도", positive=True)
        item = dict(n=i + 1, start=r(start, 4), bottom=r(bottom, 4), turn=r(turn, 4), end=r(end, 4),
                    rom=r(rom, 2), down=r(down, 3), pause=r(pause, 3), up=r(up, 3), speed=r(speed, 4))
        if item['speed'] <= 0:
            raise ValueError(f"{name}: 실제 평균 올림 속도를 표현할 정밀도가 부족합니다.")
        progress = progress_knots(rep.get("knots"), start, end, f"{name} 원판 높이 진행률")
        if progress is not None:
            item["knots"] = progress
        reps.append(item)
        previous_end = end
    data = dict(source="motionlab-offline-export", exercise=exercise, width=int(width), height=int(height),
                duration=r(duration, 4), plate_mm=plate_mm, load_kg=load_kg, frames=frames, plate=track, reps=reps)
    if frames3d:
        data["frames3d"] = frames3d
    if angles:
        data["angles"] = angles
    return data


def check_video(video: Path, data: dict) -> None:
    import cv2
    capture = cv2.VideoCapture(str(video))
    try:
        if not capture.isOpened():
            raise ValueError("예시 영상을 열 수 없습니다.")
        fps, count = capture.get(cv2.CAP_PROP_FPS), capture.get(cv2.CAP_PROP_FRAME_COUNT)
        if not finite(fps, count) or fps <= 0 or count <= 0:
            raise ValueError("예시 영상의 길이를 확인할 수 없습니다.")
        # Match app/media.validate_video: decoded display dimensions include phone rotation metadata.
        ok, image = capture.read()
        if not ok or image is None:
            raise ValueError("예시 영상 프레임을 해독할 수 없습니다.")
        height, width = image.shape[:2]
        if (width, height) != (data["width"], data["height"]):
            raise ValueError("영상 해상도가 분석 결과와 다릅니다. 실제 분석에 사용한 MP4를 선택해 주세요.")
        if abs(count / fps - data["duration"]) > max(.15, 2 / fps):
            raise ValueError("영상 길이가 분석 결과와 다릅니다. 자르거나 속도를 바꾸지 않은 분석 원본이 필요합니다.")
    finally:
        capture.release()


def write_pair(data: dict, video: Path, out: Path, kind: str, *, overwrite: bool = False) -> str:
    name = data["exercise"] + ("-reference" if kind == "reference" else "")
    video_out, json_out = out / f"{name}.mp4", out / f"{name}.json"
    if not overwrite and (video_out.exists() or json_out.exists()):
        raise ValueError(f"기존 예시 {name}을 보존했습니다. 교체하려면 --overwrite를 지정해 주세요.")
    out.mkdir(parents=True, exist_ok=True)
    staged = []
    try:
        for suffix in (".mp4", ".json"):
            fd, path = tempfile.mkstemp(prefix=f".{name}-", suffix=suffix, dir=out)
            os.close(fd)
            staged.append(Path(path))
        shutil.copyfile(video, staged[0])
        staged[1].write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
        os.replace(staged[0], video_out)
        os.replace(staged[1], json_out)
    finally:
        for path in staged:
            path.unlink(missing_ok=True)
    return name


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("export", type=Path)
    parser.add_argument("video", type=Path)
    parser.add_argument("--kind", choices=["main", "reference"], default="main")
    parser.add_argument("--fps", type=float, default=15.0, help="keypoint frames per second kept (default 15)")
    parser.add_argument("--overwrite", action="store_true", help="explicitly replace an existing public video/result pair")
    args = parser.parse_args()
    try:
        if args.video.suffix.lower() != ".mp4":
            raise ValueError("MP4 영상만 사용할 수 있습니다.")
        data = convert(json.loads(args.export.read_text(encoding="utf-8-sig")), args.fps)
        check_video(args.video, data)
        name = write_pair(data, args.video, OUT, args.kind, overwrite=args.overwrite)
    except (ValueError, OSError) as error:
        sys.exit(str(error))
    size = (OUT / f"{name}.json").stat().st_size
    print(f"{name}: 반복 {len(data['reps'])}회 · 관절 프레임 {len(data['frames'])} · 원판 {len(data['plate'])} · JSON {size/1024:.0f}KB")
    print(f"→ public/demo/{name}.mp4, public/demo/{name}.json")


if __name__ == "__main__":
    main()
