"""Package the real offline React app for the browser-only landing preview.

No EXE, model, database, server source or private runtime is published.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[1]
PUBLIC=ROOT/'public'
OUT=PUBLIC/'app-preview'
BUILD=ROOT/'.next-app-preview'

def main():
    sys.path.insert(0,str(ROOT/'scripts'))
    from deploy_vercel import find_node
    node=find_node()
    if not node:raise SystemExit('Node runtime missing')
    manifest=PUBLIC/'app-preview-data/manifest.json'
    if not manifest.is_file():raise SystemExit('Prepare approved app-preview-data/manifest.json first')
    runtime=PUBLIC/'app-preview-runtime'
    if not all((runtime/name).is_file() for name in ('sw.js','loader.html')):raise SystemExit('Preview runtime missing')
    keep={name:(ROOT/name).read_bytes() for name in ('tsconfig.json','next-env.d.ts')}
    for target in (BUILD,OUT):
        assert target.resolve().is_relative_to(ROOT.resolve())
        assert target.name in ('.next-app-preview','app-preview')
    scratch=Path(tempfile.mkdtemp(prefix='preview-build-',dir=ROOT/'work'))
    try:
        if BUILD.exists():shutil.rmtree(BUILD)
        env={**os.environ,'MOTIONLAB_APP_PREVIEW_BUILD':'1','MOTIONLAB_OFFLINE_BUILD':'1','NEXT_TELEMETRY_DISABLED':'1'}
        for key in [k for k in env if k.startswith('VERCEL')]:env.pop(key)
        subprocess.run([node,'node_modules/next/dist/bin/next','build'],cwd=ROOT,env=env,check=True)
    finally:
        for name,data in keep.items():(ROOT/name).write_bytes(data)
    html=(BUILD/'index.html').read_text(encoding='utf-8')
    if '/app-preview/_next/static/' not in html or not any(marker in html for marker in ('app-shell','app-preview-loading')):raise SystemExit('Actual offline app or scoped assets missing')
    staged=scratch/'ready';staged.mkdir()
    # Explicit allowlist: static app document, routing payload and browser chunks only.
    for path in BUILD.iterdir():
        if path.is_file() and (path.suffix in ('.html','.txt','.svg')):shutil.copy2(path,staged/path.name)
    shutil.copytree(BUILD/'_next/static',staged/'_next/static')
    for name in ('sw.js','loader.html'):shutil.copy2(runtime/name,staged/name)
    if OUT.exists():shutil.rmtree(OUT)
    shutil.copytree(staged,OUT)  # Inherit public ACLs; do not move a private tempfile directory.
    print(f'Actual offline app packaged: {OUT}')
    print('Only the app-preview worker supplies API responses; the public API remains retired.')

if __name__=='__main__':main()
