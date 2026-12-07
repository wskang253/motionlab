"""Build the MotionLab 완전 오프라인판.

    backend\\.venv-helper\\Scripts\\python.exe -X utf8 scripts/build_offline.py            # screens only → work/offline-web
    backend\\.venv-helper\\Scripts\\python.exe -X utf8 scripts/build_offline.py --exe      # + MotionLabOffline.exe folder

* Screens: `next build` with MOTIONLAB_OFFLINE_BUILD=1 (static export, NEXT_PUBLIC_OFFLINE=1; see next.config.ts),
  written to .next-offline and copied to work/offline-web with offline-build.txt (the build id app/offline serves).
  tsconfig.json / next-env.d.ts are restored afterwards (Next adds its distDir types to them).
* EXE: PyInstaller from backend/.venv-helper (no PyTorch) → work/offline-dist/MotionLabOffline/
  {MotionLabOffline.exe, web/, models/}. Models: pose + plate + VideoPose3D ONNX (CC BY-NC 4.0: not for commercial
  distribution). Unsigned: SmartScreen/antivirus may warn on other PCs.
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent                                  # motionlab
WORK = ROOT / "work"
WEB_OUT = WORK / "offline-web"
DIST = WORK / "offline-dist"
CUDA = False
MODEL_FILES = ["manifest.json", "yolox-tiny.onnx", "rtmpose-m-halpe26.onnx", "plate/plate_tiny.onnx", "stgcn/stgcn_tcn_kalman_fold_0.onnx",
               "videopose3d/videopose3d_h36m_243.onnx", "videopose3d/LICENSE", "licenses"]
# Next to the EXE: double-click backup into <user folder>\MotionLab 기록 백업 (not Documents, which OneDrive often syncs;
# review 2026-12-07), drop a backup file on the restore one.
RECORD_TOOLS = {"기록_백업.cmd": "--backup-records", "기록_복원.cmd": '--restore-records "%~1" --replace-current'}


def node() -> str:
    found = shutil.which("node")
    if found:
        return found
    local = sorted((ROOT.parent / ".runtime").glob("node-*-win-x64/node.exe"), reverse=True)
    if not local:
        sys.exit("node is missing (.runtime/node-*-win-x64).")
    return str(local[0])


def remove_output(path):
    path = Path(path).resolve()
    if not (path.is_relative_to(WORK.resolve()) or path == (ROOT / '.next-offline').resolve()):
        raise RuntimeError(f'Refusing to remove a non-build directory: {path}')
    if path.exists():
        shutil.rmtree(path)


def page_build_ids(web: Path, stamp: str) -> set[str]:
    """Build ids of this build (by its stamp) inlined in the exported scripts; old ids in other strings are ignored."""
    pattern = re.compile(rb"\d+\.\d+\.\d+\+" + re.escape(stamp.encode()) + rb"-offline(?:-cuda)?")
    return {found.decode() for js in web.glob("_next/static/**/*.js") for found in pattern.findall(js.read_bytes())}


def build_web() -> str:
    version = __import__("json").loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    stamp = time.strftime("%Y%m%d%H%M")
    build_id = f"{version}+{stamp}-offline" + ("-cuda" if CUDA else "")
    keep = {name: (ROOT / name).read_bytes() for name in ("tsconfig.json", "next-env.d.ts") if (ROOT / name).exists()}
    env = {**os.environ, "MOTIONLAB_OFFLINE_BUILD": "1", "MOTIONLAB_BUILD_STAMP": stamp, "NEXT_TELEMETRY_DISABLED": "1",
           "MOTIONLAB_OFFLINE_CUDA": "1" if CUDA else "0"}  # the page's build id must equal offline-build.txt
    for name in [k for k in env if k.startswith("VERCEL")]:
        env.pop(name)
    try:
        subprocess.run([node(), "node_modules/next/dist/bin/next", "build"], cwd=ROOT, env=env, check=True)
    finally:
        for name, data in keep.items():
            (ROOT / name).write_bytes(data)
    source = ROOT / ".next-offline"
    if not (source / "index.html").is_file():
        sys.exit("static export failed: .next-offline/index.html missing")
    if WEB_OUT.exists():
        remove_output(WEB_OUT)
    shutil.copytree(source, WEB_OUT, ignore=shutil.ignore_patterns("cache", "types", "trace*", "*.tsbuildinfo"))
    remove_output(source)  # keep only one copy; tsc would also pick up its types
    if page_build_ids(WEB_OUT, stamp) != {build_id}:  # else the update notice would never go away (CUDA, 12-07)
        sys.exit(f"page build id {sorted(page_build_ids(WEB_OUT, stamp))} differs from {build_id}")
    (WEB_OUT / "offline-build.txt").write_text(build_id, encoding="utf-8")
    print(f"web: {WEB_OUT} ({build_id})")
    return build_id


def build_exe():
    if "torch" in sys.modules or (Path(sys.prefix) / "Lib/site-packages/torch").exists():
        sys.exit("Build from backend/.venv-helper (no PyTorch), not the server environment.")
    build_work = WORK / ('offline-cuda-build' if CUDA else 'offline-build')
    command = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir", "--console",
               "--name", "MotionLabOffline", "--distpath", str(DIST), "--workpath", str(build_work),
               "--specpath", str(build_work), "--paths", str(BACKEND), "--paths", str(BACKEND / "scripts"),
               "--paths", str(ROOT / "scripts"),
               "--collect-submodules", "app", "--collect-data", "app", "--collect-submodules", "uvicorn",
               "--collect-submodules", "rtmlib", "--collect-submodules", "websockets", "--collect-all", "onnxruntime", "--collect-all", "av",
               "--hidden-import", "multipart", "--hidden-import", "python_multipart",
               "--exclude-module", "torch", "--exclude-module", "matplotlib", "--exclude-module", "tkinter",
               str(BACKEND / "scripts" / "run_offline.py")]
    if CUDA:
        from cuda_bundle import inventory
        dlls, licenses, versions = inventory()
        for path in dlls.values():
            command.extend(['--add-binary', f'{path};cuda'])
    subprocess.run(command, check=True, cwd=BACKEND)
    target = DIST / "MotionLabOffline"
    remove_output(target / "_internal" / "data")  # never ship data a test run left behind
    shutil.copytree(WEB_OUT, target / "web", dirs_exist_ok=True)
    for name in MODEL_FILES:
        src, dst = BACKEND / "models" / name, target / "models" / name
        dst.parent.mkdir(parents=True, exist_ok=True)
        (shutil.copytree(src, dst, dirs_exist_ok=True) if src.is_dir() else shutil.copy2(src, dst))
    (target / "사용법.txt").write_text(
        "MotionLab 완전 오프라인판\r\n\r\n"
        "1. MotionLabOffline.exe를 실행하면 잠시 뒤 브라우저에 http://127.0.0.1:47300 이 열립니다.\r\n"
        "2. 인터넷·서버 없이 영상 분석, 웹캠, 기록, 통계, 비교를 이 PC에서 씁니다.\r\n"
        "   회원가입·로그인은 없습니다. 이 PC를 쓰는 사람은 모두 같은 기록을 봅니다.\r\n"
        "3. 끝내려면 검은 창을 닫습니다. 창을 닫으면 화면도 멈춥니다.\r\n"
        "4. 기록은 %LOCALAPPDATA%\\MotionLabOffline\\data 에 저장됩니다. 백업·복원 전에는 검은 실행 창을 닫으세요.\r\n"
        "   백업: 기록_백업.cmd를 두 번 클릭하면 C:\\Users\\(사용자 이름)\\MotionLab 기록 백업 폴더에 날짜가 붙은 백업 파일이\r\n"
        "   생깁니다. OneDrive가 동기화하는 문서·바탕화면 폴더 밖이라 PC 밖으로 올라가지 않습니다. USB 등에 복사해 보관하세요.\r\n"
        "   복원: 백업 파일을 기록_복원.cmd 위로 끌어다 놓고 Y를 누릅니다. 지금 기록은 지우지 않고\r\n"
        "   data-before-restore-날짜 폴더로 남겨 둡니다. 다른 PC로 옮길 때도 같은 방법을 씁니다.\r\n"
        "   백업에는 API 키가 포함되지 않으며 새 PC에서 다시 입력합니다. data 폴더 복사는 같은 PC·같은 경로로 되돌릴 때만 씁니다.\r\n"
        "   명령으로 하려면 이 폴더에서 PowerShell을 열고: .\\MotionLabOffline.exe --backup-records D:\\MotionLab-backup.tar.gz\r\n"
        "   새 폴더에 복원: .\\MotionLabOffline.exe --restore-records D:\\MotionLab-backup.tar.gz --data D:\\MotionLab-restored\r\n"
        "   웹사이트로 보내거나 동기화하지 않습니다. OneDrive 폴더를 백업 위치로 직접 고르면 경고합니다. 영상은 500개까지 보관합니다.\r\n"
        "5. AI 설명은 인터넷과 OpenAI API 키가 있을 때만 만들어집니다. 결과 화면 AI 설명 버튼 옆 'API 키 입력'에서 넣으면\r\n"
        "   이 PC의 기록 폴더에 저장됩니다(화면에는 끝 4자리만 표시).\r\n"
        "6. 서명되지 않은 프로그램이라 Windows가 경고하면 '추가 정보 → 실행'을 누릅니다.\r\n"
        "7. VideoPose3D 모델은 CC BY-NC 4.0(비상업)입니다. 상업적으로 배포하지 마세요.\r\n", encoding="utf-8-sig", newline="")
    # Double-click backup / drag-and-drop restore (2026-12-07). ASCII only: the EXE prints every message.
    for name, arguments in RECORD_TOOLS.items():
        (target / name).write_text(f'@echo off\r\nchcp 65001 >nul\r\n"%~dp0MotionLabOffline.exe" {arguments}\r\n'
                                   'echo.\r\npause\r\n', encoding="utf-8", newline="")
    if CUDA:
        from cuda_bundle import drop_duplicate_copies, finalize
        print(f"CUDA: removed duplicate _internal/nvidia ({drop_duplicate_copies(target) / 1e6:.0f} MB)")
        manifest = finalize(target, dlls, licenses, versions)
        (target / 'CUDA_사용안내.txt').write_text(
            'MotionLab NVIDIA CUDA 포함판 (Windows 64비트)\n\n'
            'RTX 3060 노트북용입니다. 최신 NVIDIA 그래픽 드라이버를 설치한 뒤 실행하세요.\n'
            'CUDA 12.9·cuDNN 9·ONNX Runtime·Python 실행 환경이 포함되어 있습니다.\n'
            'Python, pip, CUDA Toolkit, cuDNN을 따로 설치하지 않아도 됩니다.\n'
            '폴더 전체를 풀고 MotionLabOffline.exe를 실행하세요. _internal 폴더를 분리하지 마세요.\n'
            'GPU_확인.cmd를 실행하면 실제 GPU와 모델별 CUDA 실행 여부를 검사합니다.\n'
            '검사 입력은 장치 확인용이며 운동 기록에 저장되지 않습니다.\n'
            'GPU가 없거나 초기화에 실패하면 CPU로 실행합니다. 현재 PC에서는 CPU 대체만 검증 가능합니다.\n'
            '원판 자동 선택은 검출 추론 시간 기준이며 전체 영상 처리 시간은 GPU별로 확인해야 합니다.\n'
            '라이브러리 목록·해시는 gpu-runtime.json, 이용 조건은 licenses/cuda에 있습니다.\n',
            encoding='utf-8-sig')
        (target / 'GPU_확인.cmd').write_text(
            '@echo off\r\nchcp 65001 >nul\r\n'
            'if not exist "%LOCALAPPDATA%\\MotionLabOffline" mkdir "%LOCALAPPDATA%\\MotionLabOffline"\r\n'
            '"%~dp0MotionLabOffline.exe" --diagnose-gpu --diagnostics-report "%LOCALAPPDATA%\\MotionLabOffline\\gpu-diagnostics.json"\r\n'
            'echo.\r\necho Report: %LOCALAPPDATA%\\MotionLabOffline\\gpu-diagnostics.json\r\npause\r\n', encoding='utf-8')
        print(f"CUDA runtime: {len(manifest['files'])} DLLs, inventory verified")
    size = sum(p.stat().st_size for p in target.rglob("*") if p.is_file()) / 1e6
    print(f"built {target} ({size:.0f} MB)")


def main():
    global CUDA, WEB_OUT, DIST
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", action="store_true", help="also build MotionLabOffline.exe")
    parser.add_argument("--skip-web", action="store_true", help="reuse work/offline-web")
    parser.add_argument("--cuda", action="store_true", help="separate CUDA bundle; run from .venv-cuda")
    args = parser.parse_args()
    CUDA = args.cuda
    if CUDA:
        WEB_OUT = WORK / 'offline-cuda-web'
        DIST = WORK / 'offline-cuda-dist'
    if not args.skip_web:
        build_web()
    elif not (WEB_OUT / "index.html").is_file():
        sys.exit("work/offline-web is missing; run without --skip-web")
    if args.exe:
        build_exe()


if __name__ == "__main__":
    main()
