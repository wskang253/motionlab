"""Zip the built 완전 오프라인판 for publishing (2026-11-14).

    backend\\.venv\\Scripts\\python.exe -X utf8 scripts/zip_offline.py

Reads work/offline-dist/MotionLabOffline (backend/scripts/build_offline.py --exe), names the zip after the exported build
id (web/offline-build.txt "0.1.0+202611141104-offline" -> work/downloads/MotionLabOffline-0.1.0-202611141104.zip), keeps
the single top folder "MotionLabOffline/" like the earlier zips, refuses to overwrite, refuses a folder that carries a
test run's data (_internal/data), checks every entry's CRC afterwards and prints the size and SHA-256 that
src/lib/downloads.ts needs. Publish with scripts/publish_offline_download.py.
"""
import hashlib
import argparse
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / "work" / "offline-dist" / "MotionLabOffline"
OUT_DIR = ROOT / "work" / "downloads"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--folder', type=Path, default=FOLDER)
args = parser.parse_args()
FOLDER = args.folder.resolve()
cuda = (FOLDER / 'gpu-runtime.json').is_file()
if cuda:
    sys.path.insert(0, str(ROOT / 'backend' / 'scripts'))
    from cuda_bundle import verify
    verify(FOLDER)

build = (FOLDER / "web" / "offline-build.txt").read_text(encoding="utf-8").strip()  # 0.1.0+202611141104-offline
version, stamp = build.split("+", 1)
stamp = stamp.removesuffix("-cuda").removesuffix("-offline")
if not (FOLDER / "MotionLabOffline.exe").is_file():
    sys.exit(f"MotionLabOffline.exe is missing in {FOLDER}")
if (FOLDER / "_internal" / "data").exists():
    sys.exit("_internal/data exists: a test run wrote data into the program folder; rebuild before zipping")
target = OUT_DIR / f"MotionLabOffline{'-CUDA' if cuda else ''}-{version}-{stamp}.zip"
if target.exists():
    sys.exit(f"{target} already exists")
OUT_DIR.mkdir(parents=True, exist_ok=True)
files = sorted(p for p in FOLDER.rglob("*") if p.is_file())
partial = target.with_suffix(".zip.part")
with zipfile.ZipFile(partial, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for path in files:
        archive.write(path, "MotionLabOffline/" + path.relative_to(FOLDER).as_posix())
with zipfile.ZipFile(partial) as archive:
    bad = archive.testzip()
    if bad:
        sys.exit(f"CRC check failed for {bad}")
    count = len(archive.namelist())
partial.rename(target)
with target.open('rb') as stream:
    digest = hashlib.file_digest(stream, 'sha256').hexdigest()
report = {"file": target.name, "build": build, "entries": count, "bytes": target.stat().st_size,
          "source_bytes": sum(p.stat().st_size for p in files), "sha256": digest}
print(json.dumps(report, ensure_ascii=False, indent=1))
