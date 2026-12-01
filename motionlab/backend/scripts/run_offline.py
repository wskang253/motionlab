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
import sys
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
    parser.add_argument("--diagnose-gpu", action="store_true", help="check CUDA hardware/models without starting the app")
    parser.add_argument("--diagnostics-report", type=Path)
    args = parser.parse_args()
    if not FROZEN:
        sys.path.insert(0, str(ROOT))
        sys.path.insert(0, str(ROOT / "scripts"))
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

    def announce():
        for _ in range(240):  # the worker loads the models before the first request is answered
            if running(args.port):
                from app.inference import get_engine
                print(f"[오프라인판] 준비 완료 · {url} · 장치 {getattr(get_engine(), 'device', 'CPU')}", flush=True)
                if not args.no_browser:
                    webbrowser.open(url)
                return
            time.sleep(0.5)
        print("[오프라인판] 시작이 늦어지고 있습니다. 창의 오류 메시지를 확인하세요.", flush=True)
    threading.Thread(target=announce, daemon=True).start()

    print("=" * 64)
    print(" MotionLab 완전 오프라인판 (인터넷·서버 없이 이 PC에서 실행)")
    print(f" 주소   {url}  (이 PC 안에서만 접속, 준비되면 브라우저가 열립니다)")
    print(f" 기록   {args.data}")
    print(" 끝내려면 이 창을 닫거나 Ctrl+C")
    print("=" * 64, flush=True)
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning", access_log=False)


if __name__ == "__main__":
    main()
