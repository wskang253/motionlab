"""MotionLab 완전 오프라인판 launcher (also the entry point of MotionLabOffline.exe).

    backend\\.venv-helper\\Scripts\\python.exe -X utf8 scripts/run_offline.py [--port 47300] [--data DIR] [--no-browser]

* One process on 127.0.0.1 serves the screens (static export in work/offline-web, or web/ next to the EXE),
  the API, the webcam WebSocket and the videos. No internet, Vercel or Azure needed.
* Data (accounts, videos, results, records): %LOCALAPPDATA%\\MotionLabOffline\\data unless --data is given.
  Nothing is shared with the online site; back up that folder to keep the records.
* AI 설명 (GPT) needs internet and an OpenAI key: typed into the app ("API 키" next to the AI button, saved in the data
  folder) or OPENAI_API_KEY / PLATE_OPENAI_KEY_FILE set before starting.
* Starting it again while it runs only opens the browser.
"""
import argparse
import json
import os
import shutil
import sqlite3
import sys
import tarfile
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

FROZEN = getattr(sys, "frozen", False)  # PyInstaller EXE: web/ and models/ sit next to MotionLabOffline.exe
ROOT = Path(sys.executable).parent if FROZEN else Path(__file__).resolve().parents[1]
DEFAULT_WEB = ROOT / "web" if FROZEN else ROOT.parent / "work" / "offline-web"
DEFAULT_DATA = Path(os.getenv("LOCALAPPDATA", Path.home())) / "MotionLabOffline" / "data"
DEFAULT_PORT = 47300
# Hosted-site settings that must not leak into the offline process (they switch on tunnels, proxy tokens, Postgres).
HOSTED_ONLY = ("INFERENCE_PROXY_TOKEN", "BACKEND_PUBLIC_URL", "STORAGE_MODE", "DATABASE_URL", "COOKIE_SECURE")


def disable_quick_edit() -> bool:
    """Windows console QuickEdit: a click inside the black window starts a text selection ("선택" in its title) and
    freezes the whole app the next time it prints, so analysis sat at 0% (2026-11-30). Turn it off for this console
    only (right-click paste etc. are unaffected; the setting ends with the window). False when there is no console."""
    if os.name != "nt":
        return False
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetStdHandle.restype = wintypes.HANDLE
    handle, mode = kernel.GetStdHandle(-10), wintypes.DWORD()  # STD_INPUT_HANDLE
    if not handle or handle == wintypes.HANDLE(-1).value or not kernel.GetConsoleMode(handle, ctypes.byref(mode)):
        return False
    ENABLE_QUICK_EDIT_MODE, ENABLE_EXTENDED_FLAGS = 0x0040, 0x0080
    return bool(kernel.SetConsoleMode(handle, (mode.value | ENABLE_EXTENDED_FLAGS) & ~ENABLE_QUICK_EDIT_MODE))


def running(port: int) -> bool:
    """Is MotionLab offline already answering on this port?"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/version", timeout=1.5) as response:
            return "build" in json.loads(response.read())
    except Exception:
        return False


def transfer_records(data: Path, archive: Path, *, restore: bool, port: int) -> dict:
    """Use the verified backup format without loading the web app or inference models."""
    if running(port):
        raise ValueError("MotionLab 실행 창을 닫은 뒤 기록을 백업·복원해 주세요.")
    if not FROZEN and str(ROOT.parent / "scripts") not in sys.path:
        sys.path.insert(0, str(ROOT.parent / "scripts"))
    if restore:
        if data.exists():
            raise ValueError("복원할 폴더가 이미 있습니다. 기존 기록은 보존하고 새 폴더를 지정해 주세요.")
        if not archive.is_file():
            raise ValueError("복원할 백업 파일을 찾을 수 없습니다.")
        from record_backup import restore as restore_backup
        return restore_backup(archive, data)
    if not (data / "motionlab.sqlite3").is_file():
        raise ValueError("백업할 기록 폴더에서 MotionLab 데이터베이스를 찾을 수 없습니다.")
    if archive.exists():
        raise ValueError("백업 파일이 이미 있습니다. 새 파일 이름을 지정해 주세요.")
    from record_backup import snapshot
    # The working copy (hard links of every video) is made next to the data folder, not in the destination
    # (review 2026-12-07): it never appears in a synced or removable folder, and hard links work on the same drive.
    return snapshot(data, archive, staging=data.parent)


BACKUP_FOLDER = "MotionLab 기록 백업"
ARCHIVE_SUFFIXES = (".tar.gz", ".tgz")


def backup_home() -> Path:
    """Parent of 기록_백업.cmd's folder (review 2026-12-07): the Windows user folder itself (C:\\Users\\<name>). OneDrive's
    PC folder backup syncs known folders such as Desktop, Documents and Pictures, not the user folder itself. Documents,
    the default before, is often moved into OneDrive, so a backup holding every exercise video would have left the PC."""
    return Path.home()


def synced_folders() -> list[Path]:
    """Cloud-synced roots OneDrive announces in the environment (personal and work accounts)."""
    roots: list[Path] = []
    for name in ("OneDrive", "OneDriveConsumer", "OneDriveCommercial"):
        value = os.environ.get(name, "").strip()
        if value and Path(value).is_absolute() and Path(os.path.abspath(value)) not in roots:
            roots.append(Path(os.path.abspath(value)))
    return roots


def synced(path: Path) -> bool:
    """True when `path` lies in a OneDrive folder (Windows paths compare without case)."""
    target = Path(os.path.abspath(path))
    return any(target == root or target.is_relative_to(root) for root in synced_folders())


def backup_file(choice: str | None) -> Path:
    """--backup-records: without a value (기록_백업.cmd) a new dated file in <user folder>\\MotionLab 기록 백업. A value
    ending in .tar.gz/.tgz is the backup file itself; any other value is a folder that gets a new dated file and is made
    when missing (review 2026-12-07: a folder that did not exist yet used to become a backup file without extension)."""
    value = (choice or "").strip()
    if value and Path(value).name.lower().endswith(ARCHIVE_SUFFIXES) and not Path(value).is_dir():
        return Path(value)
    folder = Path(value) if value else backup_home() / BACKUP_FOLDER
    return folder / f"MotionLab-기록-{time.strftime('%Y%m%d-%H%M%S')}.tar.gz"


def restore_in_place(data: Path, archive: Path, *, port: int) -> dict:
    """기록_복원.cmd (2026-12-07): restore into the folder the app uses. The records there are never deleted: the folder
    is renamed <name>-before-restore-<time> next to it first and moved back if the backup turns out to be damaged.
    The saved API key of that folder is carried over (same PC and Windows user); backups never contain it."""
    if running(port):
        raise ValueError("MotionLab 실행 창을 닫은 뒤 기록을 백업·복원해 주세요.")
    if not archive.is_file():
        raise ValueError("복원할 백업 파일을 찾을 수 없습니다.")
    kept = None
    if data.exists():
        kept = data.with_name(f"{data.name}-before-restore-{time.strftime('%Y%m%d-%H%M%S')}")
        try:
            os.replace(data, kept)
        except OSError:
            raise ValueError("MotionLab 실행 창을 닫은 뒤 기록을 백업·복원해 주세요. 기록 폴더를 다른 프로그램이 쓰고 있습니다.")
    try:
        result = transfer_records(data, archive, restore=True, port=port)
    except BaseException:
        if kept is not None and not data.exists():
            os.replace(kept, data)
        raise
    if kept is not None and (kept / ".openai-key").is_file():
        shutil.copy2(kept / ".openai-key", data / ".openai-key")
    return {**result, "previous_records": str(kept) if kept else None}



LOG_NAME = "motionlab.log"
LOG_BYTES, LOG_KEEP = 2 * 1024 * 1024, 3  # at most about 8 MB of log in the data folder
READY_NOTE_SECONDS, SLOW_SECONDS, GIVE_UP_SECONDS = 30, 120, 600


def setup_log(data: Path) -> Path:
    """Errors used to show only in the black window and were gone once it closed (2026-12-07 review). Keep them in
    <data>/logs/motionlab.log (rotated, UTF-8) as well as on the console. Only this PC writes or reads the file."""
    import logging
    from logging.handlers import RotatingFileHandler
    folder = data / "logs"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / LOG_NAME
    handler = RotatingFileHandler(path, maxBytes=LOG_BYTES, backupCount=LOG_KEEP, encoding="utf-8", delay=True)
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    console = logging.StreamHandler()
    console.setLevel(logging.WARNING)  # as before: warnings and errors in the window
    console.setFormatter(logging.Formatter("%(levelname)s: %(message)s"))
    root = logging.getLogger()
    root.setLevel(logging.WARNING)
    root.addHandler(handler)
    root.addHandler(console)
    logging.getLogger("motionlab").setLevel(logging.INFO)  # analysis start/failure lines in the file
    previous = sys.excepthook

    def unhandled(kind, value, trace):
        logging.getLogger("motionlab").critical("Unhandled error", exc_info=(kind, value, trace))
        previous(kind, value, trace)
    sys.excepthook = unhandled
    return path


def wait_message(elapsed: float) -> str | None:
    """What the console says while the first request is not answered yet (models loading, GPU/CPU comparison).
    The first start after unpacking the ZIP took 68 s on the development PC (2026-12-07); a slower PC may need minutes,
    so 120 s is no longer reported as a failure."""
    if elapsed >= GIVE_UP_SECONDS:
        return (f"[오프라인판] {GIVE_UP_SECONDS // 60}분이 지나도 준비되지 않았습니다. 창의 오류 메시지와 "
                f"기록 폴더의 logs\\{LOG_NAME} 파일을 확인해 주세요.")
    if elapsed >= SLOW_SECONDS:
        return ("[오프라인판] 준비가 늦어지고 있습니다. 처음 실행이거나 느린 PC에서는 몇 분 걸릴 수 있습니다. "
                "창에 오류가 보이지 않으면 그대로 기다려 주세요.")
    return f"[오프라인판] 분석 모델을 준비하고 있습니다… ({int(elapsed)}초)"


def check_models(models: Path) -> list[str]:
    """Model files the offline edition needs (moved here from the removed run_helper.py, 2026-11-08)."""
    missing = []
    if not (models / "manifest.json").is_file():
        missing.append("manifest.json (backend/scripts/download_models.py --model-dir <폴더> --with-3d)")
    if not (models / "plate" / "plate_tiny.onnx").is_file():
        missing.append("plate/plate_tiny.onnx (팀원 원판 모델)")
    if not (models / "videopose3d" / "videopose3d_h36m_243.onnx").is_file():
        missing.append("videopose3d/videopose3d_h36m_243.onnx (scripts/export_videopose3d_onnx.py; 없으면 3D는 PyTorch 필요)")
    if not (models / "stgcn" / "stgcn_tcn_kalman_fold_0.onnx").is_file():
        missing.append("stgcn/stgcn_tcn_kalman_fold_0.onnx (팀 ST-GCN/TCN 동작 단계 모델)")
    return missing

def main():
    if not sys.stdout.isatty():  # log files/pipes: UTF-8 instead of the Windows code page
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="MotionLab 완전 오프라인판")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--data", type=Path, default=Path(os.getenv("MOTIONLAB_OFFLINE_DATA", DEFAULT_DATA)))
    parser.add_argument("--web", type=Path, default=DEFAULT_WEB)
    parser.add_argument("--models", type=Path, default=ROOT / "models")
    parser.add_argument("--no-browser", action="store_true")
    operations = parser.add_mutually_exclusive_group()
    operations.add_argument("--backup-records", nargs="?", const="", metavar="FILE_OR_FOLDER",
                            help="기록을 새 백업 파일로 저장하고 종료(앱 종료 후). 이름이 없거나 폴더면 날짜가 붙은 새 파일")
    operations.add_argument("--restore-records", metavar="FILE", help="백업을 --data의 새 폴더에 검증 복원하고 종료")
    operations.add_argument("--diagnose-gpu", action="store_true", help="check CUDA hardware/models without starting the app")
    parser.add_argument("--replace-current", action="store_true",
                        help="--restore-records: 지금 기록 폴더를 <이름>-before-restore-<시각>으로 남기고 그 자리에 복원")
    parser.add_argument("--diagnostics-report", type=Path)
    args = parser.parse_args()
    if not FROZEN:
        sys.path.insert(0, str(ROOT))
        sys.path.insert(0, str(ROOT / "scripts"))
    if args.replace_current and args.restore_records is None:
        parser.error("--replace-current is only used with --restore-records")
    if args.backup_records is not None or args.restore_records is not None:
        data = args.data.resolve()
        if args.restore_records is not None and not args.restore_records.strip():
            print("복원할 백업 파일을 기록_복원.cmd 위로 끌어다 놓아 주세요.")
            sys.exit(2)
        try:
            if args.restore_records is None:
                archive = backup_file(args.backup_records).resolve()
                if synced(archive):  # a folder the user chose; the default is outside OneDrive
                    print("주의: 이 위치는 OneDrive와 동기화되는 폴더입니다. 운동 영상이 든 백업 파일이 인터넷에 올라갈 수 있습니다.")
                    print("      PC 밖으로 보내지 않으려면 다른 폴더나 USB 같은 저장 장치를 지정해 주세요.")
                result = transfer_records(data, archive, restore=False, port=args.port)
            else:
                archive = Path(args.restore_records).resolve()
                if args.replace_current and data.exists() and sys.stdin.isatty():
                    print(f"지금 기록을 이 백업으로 바꿉니다: {archive.name}")
                    print(f"지금 기록은 지우지 않고 {data.name}-before-restore-<날짜> 폴더로 남겨 둡니다.")
                    try:
                        answer = input("계속하려면 Y를 누르고 Enter: ")
                    except EOFError:  # NUL counts as a console on Windows: no answer, no restore
                        answer = ""
                    if answer.strip().lower() != "y":
                        print("복원하지 않았습니다.")
                        sys.exit(1)
                result = (restore_in_place(data, archive, port=args.port) if args.replace_current
                          else transfer_records(data, archive, restore=True, port=args.port))
        except (OSError, ValueError, RuntimeError, sqlite3.Error, tarfile.TarError) as error:
            # Backup errors may contain paths or archive content; only our own messages reach the console.
            messages = ("MotionLab 실행 창", "복원할 폴더가 이미", "복원할 백업 파일", "백업할 기록 폴더", "백업 파일이 이미")
            print(str(error) if isinstance(error, ValueError) and str(error).startswith(messages)
                  else "기록 백업·복원을 완료하지 못했습니다. 파일·저장 공간·백업 손상 여부를 확인해 주세요.")
            sys.exit(2)
        if args.restore_records is None:
            print(f"기록 백업을 완료했습니다: {archive}")
            print("PC 고장에 대비하려면 이 파일을 USB 같은 다른 저장 장치에 복사해 두세요.")
        else:
            print(f"기록 복원을 완료했습니다: {data}")
            if result.get("previous_records"):
                print(f"복원 전 기록은 {result['previous_records']} 에 남겨 두었습니다. 필요 없으면 직접 지워도 됩니다.")
        print(json.dumps(result, ensure_ascii=False))
        print("API 키는 백업에 포함하지 않습니다. 다른 PC에서는 다시 입력해 주세요.")
        return
    if args.diagnose_gpu:
        from app.gpu_runtime import diagnose_cuda
        report = diagnose_cuda(args.models.resolve())
        content = json.dumps(report, ensure_ascii=False, indent=2)
        print(content, flush=True)
        if args.diagnostics_report:
            args.diagnostics_report.parent.mkdir(parents=True, exist_ok=True)
            args.diagnostics_report.write_text(content, encoding='utf-8')
        sys.exit(0 if report['gpu_ready'] else 2)
    url = f"http://127.0.0.1:{args.port}/"
    if running(args.port):
        print(f"MotionLab 오프라인판이 이미 실행 중입니다: {url}")
        if not args.no_browser:
            webbrowser.open(url)
        return
    disable_quick_edit()
    for name in HOSTED_ONLY:
        os.environ.pop(name, None)
    models = args.models.resolve()
    os.environ.update({
        "MOTIONLAB_MODEL_DIR": str(models),
        "MOTIONLAB_PLATE_MODEL": str(models / "plate" / "plate_tiny.onnx"),
        "FRONTEND_ORIGINS": f"http://127.0.0.1:{args.port},http://localhost:{args.port}",
        # app.main builds a module-level app on import; point it at the user's data folder too, never at the program
        # folder (_internal/data: unwritable under Program Files, and it must not ship inside the download zip).
        "MOTIONLAB_DATA_DIR": str(args.data.resolve()),
    })
    os.environ.setdefault("MOTIONLAB_ONNX_DEVICE", "auto")  # GPU only where measured faster, including the plate detector
    os.environ.setdefault("MOTIONLAB_POSE_MODEL", "rtmpose-m-halpe26")  # same pose model as the hosted server
    # One local user holds every record (no sign-up offline): the hosted per-account caps (20 videos) are too small.
    os.environ.setdefault("MAX_SESSIONS_PER_OWNER", "500")
    os.environ.setdefault("MAX_TOTAL_SESSIONS", "500")
    missing = check_models(models)
    if missing:
        print("모델 파일이 없습니다:\n  - " + "\n  - ".join(missing))
        sys.exit(2)
    try:
        import websockets  # noqa: F401  uvicorn needs it for the webcam WebSocket (/ws/live)
    except ImportError:
        print("[경고] websockets 패키지가 없어 웹캠 실시간 분석이 동작하지 않습니다 (pip install websockets).")
    import uvicorn
    from app.offline import create_offline_app
    args.data.mkdir(parents=True, exist_ok=True)
    try:
        app = create_offline_app(args.web, args.port, args.data)
    except FileNotFoundError as error:
        print(error)
        sys.exit(2)

    log_path = setup_log(args.data)

    def announce():
        started, next_note, slow_told = time.monotonic(), READY_NOTE_SECONDS, False
        while True:  # the worker loads the models before the first request is answered
            if running(args.port):
                from app.inference import get_engine
                device = getattr(get_engine(), 'device', 'CPU')
                print(f"[오프라인판] 준비 완료 · {url} · 장치 {device}", flush=True)
                import logging
                logging.getLogger("motionlab").info("Ready after %.1f s on %s (device %s)", time.monotonic() - started, url, device)
                if not args.no_browser:
                    webbrowser.open(url)
                return
            elapsed = time.monotonic() - started
            if elapsed >= GIVE_UP_SECONDS:
                print(wait_message(elapsed), flush=True)
                return
            if elapsed >= next_note:
                if elapsed < SLOW_SECONDS or not slow_told:
                    print(wait_message(elapsed), flush=True)
                slow_told = slow_told or elapsed >= SLOW_SECONDS
                next_note += READY_NOTE_SECONDS
            time.sleep(0.5)
    threading.Thread(target=announce, daemon=True).start()

    print("=" * 64)
    print(" MotionLab 완전 오프라인판 (인터넷·서버 없이 이 PC에서 실행)")
    print(f" 주소   {url}  (이 PC 안에서만 접속, 준비되면 브라우저가 열립니다)")
    print(" 처음 실행할 때는 준비에 1~2분 걸릴 수 있습니다. 이 창을 닫지 말고 기다려 주세요.")
    print(f" 기록   {args.data}")
    print(f" 오류 기록 {log_path}")
    print(" 끝내려면 이 창을 닫거나 Ctrl+C")
    print("=" * 64, flush=True)
    # log_config=None: uvicorn's own errors (a failed request) reach the log file through the root logger instead of
    # uvicorn's console-only handler; the window still shows warnings and errors only.
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning", access_log=False, log_config=None)


if __name__ == "__main__":
    main()
