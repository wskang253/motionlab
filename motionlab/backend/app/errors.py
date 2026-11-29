"""Which exception messages may reach users (VCK §6-3: no internal details in responses).

MotionLab code raises ValueError/LookupError/Conflict with Korean messages written for users. A library failure
(OpenCV, NumPy, SQLite, ONNX ...) can carry file paths or internals, so its message is logged and replaced.
The origin is the innermost Python frame of the traceback: inside this package = our message."""
from __future__ import annotations

import logging
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
log = logging.getLogger("motionlab.errors")
GENERIC = "요청을 처리하지 못했습니다. 입력을 확인해 주세요."


def raised_by_app(error: BaseException) -> bool:
    tb, last = error.__traceback__, None
    while tb is not None:
        last, tb = tb, tb.tb_next
    if last is None:  # constructed but never raised: our own code made it
        return True
    # The module name works in the PyInstaller EXE too, where co_filename is a relative "app\media.py" and the path
    # check below failed, so every user message (e.g. "영상은 180초 이하…") became the generic one (2026-11-08).
    module = last.tb_frame.f_globals.get("__name__", "")
    if module == "app" or module.startswith("app."):
        return True
    try:
        origin = Path(last.tb_frame.f_code.co_filename).resolve()
    except (OSError, ValueError):
        return False
    return APP_DIR == origin.parent or APP_DIR in origin.parents


def public_message(error: BaseException, fallback: str = GENERIC) -> str:
    text = str(error).strip()
    if text and raised_by_app(error):
        return text
    log.warning("Hidden %s from response: %s", type(error).__name__, error)
    return fallback
