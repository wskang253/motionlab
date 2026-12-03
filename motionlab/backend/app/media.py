"""Bounded video validation and standards-compliant single-range streaming."""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import subprocess
import time
import tempfile
from pathlib import Path
from typing import Iterator

from fastapi import HTTPException, Request
from fastapi.responses import StreamingResponse

MAX_UPLOAD_BYTES = 90 * 1024 * 1024  # stored file
MAX_DURATION_SECONDS = 180
MAX_FRAME_PIXELS = 1920 * 1080
MIME_TYPES = {".mp4": "video/mp4", ".webm": "video/webm"}
# 2026-11-08: phone videos (iPhone .MOV/HEVC, 4K, >90MB) are accepted up to this size and converted to H.264 MP4 with
# ffmpeg (in the server image). 2026-11-30: without ffmpeg (offline edition) the bundled PyAV (FFmpeg libraries with
# libx264) probes and converts instead; before that, MPEG-4 Part 2 (mp4v) uploads were stored as-is and showed a black
# player. Only when neither is available do such files get a clear message.
MAX_RAW_UPLOAD_BYTES = int(os.getenv("MAX_RAW_UPLOAD_MB", "300")) * 1024 * 1024
RAW_TYPES = {**MIME_TYPES, ".mov": "video/quicktime"}
BROWSER_CODECS = {"h264", "vp8", "vp9", "av1"}
NO_CONVERTER = "이 환경에서는 MOV·고해상도·90MB 초과 영상을 변환할 수 없어요. MP4(H.264, Full HD, 90MB 이하)로 저장해 올려 주세요."


def _tool(name: str) -> str | None:
    folder = os.getenv("FFMPEG_DIR")
    if folder and (candidate := Path(folder) / (name + (".exe" if os.name == "nt" else ""))).is_file():
        return str(candidate)
    return shutil.which(name)


# PyAV decoder names that are the same browser codec as ffprobe's codec_name.
_PYAV_CODECS = {"libdav1d": "av1", "libaom-av1": "av1", "libvpx-vp9": "vp9", "libvpx": "vp8"}


def _pyav():
    """PyAV with an H.264 encoder (bundled in the offline EXE), or None."""
    try:
        import av
    except ImportError:
        return None
    return av if "libx264" in av.codecs_available else None


def _probe_pyav(path: Path) -> dict | None:
    av = _pyav()
    if av is None:
        return None
    try:
        with av.open(str(path)) as container:
            context = container.streams.video[0].codec_context
            return {"codec": _PYAV_CODECS.get(context.name, context.name), "width": int(context.width or 0),
                    "height": int(context.height or 0)}
    except (av.FFmpegError, IndexError, OSError, ValueError):
        return None  # not a readable video: validate_video rejects it at upload (400) as before


def probe(path: Path) -> dict | None:
    """codec / width / height of the first video stream (after rotation is not applied); ffprobe, else PyAV, else None."""
    tool = _tool("ffprobe")
    if not tool:
        return _probe_pyav(path)
    try:
        out = subprocess.run([tool, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height",
                              "-of", "json", str(path)], capture_output=True, timeout=60, check=True).stdout
        stream = (json.loads(out).get("streams") or [{}])[0]
        return {"codec": str(stream.get("codec_name", "")), "width": int(stream.get("width") or 0), "height": int(stream.get("height") or 0)}
    except (OSError, subprocess.SubprocessError, ValueError):
        return {"codec": "", "width": 0, "height": 0}  # unreadable: let the conversion (or validation) say so


def unusable_rate(path: Path) -> bool:
    """True when OpenCV cannot give a usable frame rate. Chrome MediaRecorder WebM (the live recording) has no duration
    or frame count and OpenCV reports its 1/1000 time base as 1000 fps (2026-12-03): validation refused it ("재생 시간을
    확인할 수 없습니다") and the analysis would have sampled every 67th frame. Converted to MP4 it reads at its real rate."""
    import cv2
    video = cv2.VideoCapture(str(path))
    try:
        fps = float(video.get(cv2.CAP_PROP_FPS)) if video.isOpened() else 0.0
    finally:
        video.release()
    return not (math.isfinite(fps) and 0 < fps <= 240)


def needs_conversion(path: Path, suffix: str, size: int) -> bool:
    if suffix == ".mov" or size > MAX_UPLOAD_BYTES:
        return True
    if suffix == ".webm" and unusable_rate(path):
        return True
    info = probe(path)
    if info is None:
        return False  # no tools: validate_video decides as before
    return info["codec"] not in BROWSER_CODECS or info["width"] * info["height"] > MAX_FRAME_PIXELS


def require_converter():
    if not _tool('ffmpeg') and _pyav() is None:
        raise ValueError(NO_CONVERTER)


def _fit(width: int, height: int, long_side: int, short_side: int) -> tuple[int, int]:
    """Shrink (never enlarge) into long×short (landscape) or short×long (portrait), even sides, aspect kept."""
    box_w, box_h = (long_side, short_side) if width >= height else (short_side, long_side)
    scale = min(1.0, box_w / width, box_h / height)
    return max(2, int(width * scale) // 2 * 2), max(2, int(height * scale) // 2 * 2)


def _encode_pyav(av, source: Path, out: Path, long_side: int, short_side: int, crf: int, cancelled) -> None:
    """One PyAV pass: first video stream → H.264 yuv420p MP4 (faststart, no audio), display rotation applied to the
    pixels like ffmpeg's autorotate, original timestamps kept, at most MAX_DURATION_SECONDS + 1 s."""
    import numpy as np
    began = time.monotonic()
    with av.open(str(source)) as reader, av.open(str(out), "w", format="mp4", options={"movflags": "+faststart"}) as writer:
        video = reader.streams.video[0]
        video.thread_type = "AUTO"
        rate = video.average_rate or video.guessed_rate or 30
        encoder, first, size = None, None, (0, 0)
        for index, frame in enumerate(reader.decode(video)):
            if cancelled():
                raise ValueError('영상 변환을 취소했습니다.')
            if time.monotonic() - began > 900:
                raise ValueError("영상 변환이 너무 오래 걸려요. 더 짧거나 해상도가 낮은 영상으로 올려 주세요.")
            pts = frame.pts if frame.pts is not None else int(index / rate / video.time_base)
            first = pts if first is None else first
            if (pts - first) * video.time_base > MAX_DURATION_SECONDS + 1:
                break
            turns = round((frame.rotation or 0) / 90) % 4  # counter-clockwise quarter turns, as np.rot90
            image = av.VideoFrame.from_ndarray(np.ascontiguousarray(np.rot90(frame.to_ndarray(format="rgb24"), turns)),
                                               format="rgb24") if turns else frame
            if encoder is None:
                size = _fit(image.width, image.height, long_side, short_side)
                encoder = writer.add_stream("libx264", rate=rate)
                encoder.width, encoder.height, encoder.pix_fmt = size[0], size[1], "yuv420p"
                encoder.codec_context.time_base = video.time_base
                encoder.options = {"preset": "veryfast", "crf": str(crf), "threads": "2"}
            image = image.reformat(width=size[0], height=size[1], format="yuv420p")
            image.pts, image.time_base = pts - first, video.time_base
            writer.mux(encoder.encode(image))
        if encoder is None:
            raise ValueError("해독할 수 있는 영상 프레임이 없습니다.")
        writer.mux(encoder.encode(None))


def _convert_pyav(av, path: Path, cancelled) -> Path:
    out = path.with_name(path.stem + "-converted.mp4")
    for long_side, short_side, crf in ((1920, 1080, 23), (1280, 720, 28)):
        try:
            _encode_pyav(av, path, out, long_side, short_side, crf, cancelled)
        except ValueError:
            out.unlink(missing_ok=True)
            raise
        except (av.FFmpegError, OSError, IndexError) as error:
            out.unlink(missing_ok=True)
            raise ValueError("영상을 변환하지 못했어요. 손상되지 않은 영상인지 확인하거나 MP4로 저장해 올려 주세요.") from error
        if out.stat().st_size <= MAX_UPLOAD_BYTES:
            return out
    out.unlink(missing_ok=True)
    raise ValueError("변환해도 90MB를 넘는 영상이에요. 더 짧게 잘라 올려 주세요.")


def convert_video(path: Path, cancelled=lambda: False) -> Path:
    """H.264 MP4 within Full HD (portrait too), no audio, ≤ MAX_UPLOAD_BYTES; a second, smaller pass if needed.
    ffmpeg when installed (server image), otherwise PyAV (offline edition)."""
    tool = _tool("ffmpeg")
    if not tool:
        av = _pyav()
        if av is None:
            raise ValueError(NO_CONVERTER)
        return _convert_pyav(av, path, cancelled)
    out = path.with_name(path.stem + "-converted.mp4")
    for long_side, short_side, crf in ((1920, 1080, 23), (1280, 720, 28)):
        box = (f"scale=w='if(gte(iw,ih),min({long_side},iw),min({short_side},iw))':h='if(gte(iw,ih),min({short_side},ih),min({long_side},ih))'"
               ":force_original_aspect_ratio=decrease:force_divisible_by=2")
        try:
            command=[tool, "-nostdin", "-v", "error", "-y", "-i", str(path), "-t", str(MAX_DURATION_SECONDS + 1),
                            "-map", "0:v:0", "-an", "-vf", box, "-c:v", "libx264", "-preset", "veryfast", "-crf", str(crf),
                            "-threads", "2", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)]
            with tempfile.TemporaryFile() as errors:
                process=subprocess.Popen(command,stdout=subprocess.DEVNULL,stderr=errors)
                began=time.monotonic()
                try:
                    while process.poll() is None:
                        if cancelled():
                            raise ValueError('영상 변환을 취소했습니다.')
                        if time.monotonic()-began>900:
                            raise subprocess.TimeoutExpired(command,900)
                        time.sleep(.2)
                    if process.returncode:
                        raise subprocess.CalledProcessError(process.returncode,command)
                finally:
                    if process.poll() is None:
                        process.kill()
                    process.wait()
                    if cancelled():
                        out.unlink(missing_ok=True)
        except subprocess.TimeoutExpired as error:
            out.unlink(missing_ok=True)
            raise ValueError("영상 변환이 너무 오래 걸려요. 더 짧거나 해상도가 낮은 영상으로 올려 주세요.") from error
        except (OSError, subprocess.CalledProcessError) as error:
            out.unlink(missing_ok=True)
            raise ValueError("영상을 변환하지 못했어요. 손상되지 않은 영상인지 확인하거나 MP4로 저장해 올려 주세요.") from error
        if out.stat().st_size <= MAX_UPLOAD_BYTES:
            return out
    out.unlink(missing_ok=True)
    raise ValueError("변환해도 90MB를 넘는 영상이에요. 더 짧게 잘라 올려 주세요.")


def validate_video(path: Path) -> dict[str, float]:
    import cv2

    video = cv2.VideoCapture(str(path))
    try:
        if not video.isOpened():
            raise ValueError("영상을 열 수 없습니다. MP4 H.264 또는 WebM 파일을 선택해 주세요.")
        fps = float(video.get(cv2.CAP_PROP_FPS))
        frames = float(video.get(cv2.CAP_PROP_FRAME_COUNT))
        if not math.isfinite(fps) or fps <= 0 or fps > 240:
            raise ValueError("영상의 재생 시간을 확인할 수 없습니다. 정상적인 영상 파일로 다시 저장해 주세요.")
        # MediaRecorder WebM commonly omits the duration/frame-count header.
        # Count actual decoded frames with strict time and frame bounds.
        if not math.isfinite(frames) or frames <= 0:
            count, last_time = 0, 0.0
            while True:
                ok, frame = video.read()
                if not ok:
                    break
                if frame.shape[0] * frame.shape[1] > MAX_FRAME_PIXELS:
                    raise ValueError("영상 해상도는 Full HD 이하로 줄여 주세요.")
                count += 1
                stamp = video.get(cv2.CAP_PROP_POS_MSEC) / 1000
                if math.isfinite(stamp):
                    last_time = max(last_time, stamp)
                if count > fps * (MAX_DURATION_SECONDS + 1) or last_time > MAX_DURATION_SECONDS + .05:
                    raise ValueError("영상은 180초 이하여야 합니다.")
            if count == 0:
                raise ValueError("해독할 수 있는 영상 프레임이 없습니다.")
            frames = count
            duration = last_time + 1 / fps if last_time > 0 else count / fps
            video.release()
            video = cv2.VideoCapture(str(path))
        else:
            duration = frames / fps
        if duration > MAX_DURATION_SECONDS + 0.05:
            raise ValueError(f"영상은 {MAX_DURATION_SECONDS}초 이하여야 합니다.")
        ok, image = video.read()
        if not ok or image is None:
            raise ValueError("영상 프레임을 해독할 수 없습니다. 지원되는 코덱으로 변환해 주세요.")
        height, width = image.shape[:2]
        if width * height > MAX_FRAME_PIXELS:
            raise ValueError("영상 해상도는 Full HD(1920×1080) 이하로 줄여 주세요.")
        if width < 64 or height < 64:
            raise ValueError("영상 해상도가 너무 작습니다.")
        return {"duration": duration, "fps": fps, "width": width, "height": height, "frames": frames}
    finally:
        video.release()


def stream_video(path: Path, mime: str, request: Request) -> StreamingResponse:
    if not path.is_file():
        raise HTTPException(404, "영상 파일을 찾을 수 없습니다.")
    size = path.stat().st_size
    start, end, status = 0, size - 1, 200
    headers = {"Accept-Ranges": "bytes", "Cache-Control": "private, no-store",
               "X-Content-Type-Options": "nosniff"}
    requested_range = request.headers.get("range")
    if requested_range:
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", requested_range.strip())
        if not match or (not match[1] and not match[2]):
            raise HTTPException(416, "지원하지 않는 영상 구간입니다.", headers={"Content-Range": f"bytes */{size}"})
        if match[1]:
            start = int(match[1])
            end = min(int(match[2]), size - 1) if match[2] else size - 1
        else:
            suffix = int(match[2])
            start, end = max(0, size - suffix), size - 1
        if start >= size or start > end or end < 0:
            raise HTTPException(416, "영상 범위를 벗어난 요청입니다.", headers={"Content-Range": f"bytes */{size}"})
        status = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    length = max(0, end - start + 1)
    headers["Content-Length"] = str(length)

    def chunks() -> Iterator[bytes]:
        with path.open("rb") as file:
            file.seek(start)
            remaining = length
            while remaining > 0:
                chunk = file.read(min(65536, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(chunks(), status_code=status, media_type=mime, headers=headers)
