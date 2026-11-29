"""Start only this demo's processes; Ctrl+C closes them and its temporary tunnels.

Modes: default (local web+API), --public (quick tunnels for web and API),
--vercel (API + ONE quick tunnel; Vercel hosts the web and is redeployed with the new tunnel URL/key).
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from datetime import datetime

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT.parent / '.runtime'
sys.path.insert(0, str(Path(__file__).resolve().parent))
import deploy_vercel  # noqa: E402

parser = argparse.ArgumentParser()
mode = parser.add_mutually_exclusive_group()
mode.add_argument('--public', action='store_true', help='Create temporary Cloudflare URLs')
mode.add_argument('--vercel', action='store_true', help='API tunnel only; set Vercel env vars and deploy production')
parser.add_argument('--vercel-url', default='', help='Vercel production URL (default: VERCEL_PROJECT_URL in .env.local)')
parser.add_argument('--dry-run', action='store_true', help='With --vercel: print the plan, start nothing')
parser.add_argument('--web-port', type=int, default=3030)
parser.add_argument('--api-port', type=int, default=8030)
args = parser.parse_args()
if args.vercel and not args.dry_run and (ROOT / '.run/azure.json').exists():
    parser.error('Production uses Azure. Use deploy-cloud-frontend.cmd to preserve its connection; PC tunnel deployment is disabled.')
if args.dry_run and not args.vercel: parser.error('--dry-run is only supported with --vercel')
run = ROOT / '.run' / datetime.now().strftime('%Y%m%d-%H%M%S')
children, handles = [], []
env = os.environ.copy()
env['PYTHONUTF8'] = '1'
try:
    from dotenv import dotenv_values
    for config in (ROOT / 'backend/.env', ROOT / '.env.local'):
        env.update({k:v for k,v in dotenv_values(config).items() if v is not None})
except ImportError:
    pass
deploy_env = dict(env)  # Vercel settings stay with the deploy step only
for name in [key for key in env if key.startswith('VERCEL_')]: env.pop(name)

def executable(name, local):
    found = shutil.which(name)
    if found: return found
    for candidate in local:
        if candidate.is_file(): return str(candidate)
    raise RuntimeError(f'{name} is missing. See README.md installation steps.')

def spawn(label, command, cwd=ROOT):
    handle = (run / f'{label}.log').open('wb')
    handles.append(handle)
    child = subprocess.Popen(command, cwd=cwd, env=env, stdout=handle, stderr=subprocess.STDOUT,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    children.append(child)
    return child

def wait_url(url, child, timeout=90):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if child.poll() is not None: raise RuntimeError(f'Server stopped. See logs: {run}')
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status == 200: return
        except Exception: pass
        time.sleep(.5)
    raise RuntimeError(f'Server did not become ready: {url}')

def tunnel(label, port, cloudflared):
    child = spawn(label, [cloudflared, 'tunnel', '--url', f'http://127.0.0.1:{port}',
                          '--protocol', 'http2', '--no-autoupdate'])
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if child.poll() is not None: raise RuntimeError(f'Tunnel stopped. See {run / (label + ".log")}')
        log = (run / f'{label}.log').read_text(encoding='utf-8', errors='replace')
        match = re.search(r'https://[a-z0-9-]+\.trycloudflare\.com', log)
        if match: return match.group()
        time.sleep(.5)
    raise RuntimeError(f'Tunnel URL unavailable. See logs: {run}')

def vercel_origins():
    """Production URL plus optional VERCEL_EXTRA_ORIGINS (custom domains). Preview URLs are not allowed."""
    origins = [deploy_vercel.normalize_origin(args.vercel_url or deploy_env.get('VERCEL_PROJECT_URL', ''))]
    origins += [deploy_vercel.normalize_origin(o) for o in deploy_env.get('VERCEL_EXTRA_ORIGINS', '').split(',') if o.strip()]
    if not origins[0]:
        raise RuntimeError('VERCEL_PROJECT_URL is missing. Add it to motionlab/.env.local (see .env.example) or pass --vercel-url.')
    if not origins[0].startswith('https://'): raise RuntimeError('VERCEL_PROJECT_URL must be an https:// URL.')
    return list(dict.fromkeys(origins))

def write_state(state):
    (ROOT / '.run/latest.json').write_text(json.dumps(state, indent=2), encoding='utf-8')

try:
    if args.vercel:
        origins = vercel_origins()
        deploy_env['VERCEL_PROJECT_URL'] = origins[0]
    if args.dry_run:
        executable('cloudflared', [RUNTIME / 'cloudflared.exe'])
        executable('motionlab-python', [ROOT / 'backend/.venv/Scripts/python.exe', ROOT / 'backend/.venv/bin/python'])
        print('[dry-run] Planned: API on 127.0.0.1:%d, one Cloudflare quick tunnel for the API,' % args.api_port)
        print('[dry-run]   BACKEND_PUBLIC_URL=<tunnel URL> (direct upload, signed video, WebSocket), FRONTEND_ORIGINS=%s' % ','.join(origins))
        print('[dry-run]   INFERENCE_PROXY_TOKEN=<new random key, never printed>')
        deploy_vercel.deploy('https://example-tunnel.trycloudflare.com', '<generated>', dry_run=True, env=deploy_env)
        sys.exit(0)
    run.mkdir(parents=True, exist_ok=True)
    for port in ((args.api_port,) if args.vercel else (args.web_port, args.api_port)):
        with socket.socket() as probe:
            if probe.connect_ex(('127.0.0.1', port)) == 0:
                raise RuntimeError(f'Port {port} is already in use. Stop the previous demo or select another port.')
    python = executable('motionlab-python', [ROOT / 'backend/.venv/Scripts/python.exe', ROOT / 'backend/.venv/bin/python'])
    if not args.vercel:
        node = executable('node', sorted(RUNTIME.glob('node-*-win-x64/node.exe'), reverse=True))
        if not (ROOT / '.next/BUILD_ID').is_file(): raise RuntimeError('Run npm.cmd run build first.')
    web_url = f'http://127.0.0.1:{args.web_port}'
    api_url = f'http://127.0.0.1:{args.api_port}'
    env['INFERENCE_PROXY_TOKEN'] = secrets.token_urlsafe(32)
    if args.public or args.vercel:
        cloudflared = executable('cloudflared', [RUNTIME / 'cloudflared.exe'])
        print('Opening temporary demo connections...', flush=True)
        api_url = tunnel('api-tunnel', args.api_port, cloudflared)
        if args.public: web_url = tunnel('web-tunnel', args.web_port, cloudflared)
    env['BACKEND_PUBLIC_URL'] = api_url if (args.public or args.vercel) else ''
    local_origins = [f'http://127.0.0.1:{args.web_port}', f'http://localhost:{args.web_port}']
    env['FRONTEND_ORIGINS'] = ','.join(origins + local_origins if args.vercel else [web_url] + local_origins)
    env['INFERENCE_API_URL'] = f'http://127.0.0.1:{args.api_port}'
    env['COOKIE_SECURE'] = ''  # API checks the trusted proxy's scheme per request.
    api_process = spawn('api', [python, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1',
                                '--port', str(args.api_port), '--no-access-log'], ROOT / 'backend')
    wait_url(env['INFERENCE_API_URL'] + '/api/health', api_process)
    state = {'web_url':web_url, 'api_url':api_url, 'logs':str(run), 'pid':os.getpid(), 'public':args.public or args.vercel,
             'mode':'vercel' if args.vercel else 'public' if args.public else 'local'}
    if args.vercel:
        write_state({**state, 'web_url':origins[0], 'deploy':'pending'})  # stop_demo.py finds this run; it stops once the deploy step returns
        try: wait_url(api_url + '/api/health', api_process, timeout=60)
        except RuntimeError: print('Tunnel is not reachable yet; deploying anyway.', flush=True)
        print('Updating Vercel environment and deploying (1-3 minutes)...', flush=True)
        result = deploy_vercel.deploy(api_url, env['INFERENCE_PROXY_TOKEN'], env=deploy_env,
                                      out=lambda line: print(line, flush=True))
        web_url = result['production_url'] or origins[0]
        state.update(web_url=web_url, deployment_url=result['deployment_url'], deploy='done',
                     deployed_at=datetime.now().isoformat(timespec='seconds'))
    else:
        web_process = spawn('web', [node, 'node_modules/next/dist/bin/next', 'start', '--hostname',
                                   '127.0.0.1', '--port', str(args.web_port)])
        wait_url(f'http://127.0.0.1:{args.web_port}', web_process)
    write_state(state)
    if args.vercel:
        print(f'\nMotionLab ready (Vercel): {web_url}\nInference API (PC): {api_url}', flush=True)
        print('Keep this window and your PC running. Ctrl+C stops the PC server; the Vercel site then shows samples only.', flush=True)
    else:
        print(f'\nMotionLab ready: {web_url}\nLocal: http://127.0.0.1:{args.web_port}', flush=True)
        print('Keep this process and your PC running. Ctrl+C stops this demo. Public URLs change on restart.', flush=True)
    while all(p.poll() is None for p in children):
        if (run / 'stop.request').exists(): raise KeyboardInterrupt
        time.sleep(1)
    raise RuntimeError(f'A demo process stopped. Logs: {run}')
except KeyboardInterrupt:
    print('\nStopping MotionLab...', flush=True)
except deploy_vercel.DeployError as error:
    print(f'Vercel deploy failed: {error}', file=sys.stderr, flush=True)
    sys.exit(1)
except Exception as error:
    print(str(error), file=sys.stderr, flush=True)
    sys.exit(1)
finally:
    for child in reversed(children):
        if child.poll() is None:
            child.terminate()
            try: child.wait(timeout=5)
            except subprocess.TimeoutExpired: child.kill()
    for handle in handles: handle.close()
