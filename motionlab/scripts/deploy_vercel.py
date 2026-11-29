"""Point the Vercel production deployment at the PC inference server and redeploy.

Used by `run_demo.py --vercel` (which passes the fresh quick-tunnel URL and proxy key), or
standalone: INFERENCE_PROXY_TOKEN=... python scripts/deploy_vercel.py --api-url https://x.trycloudflare.com
Secrets never appear in argv of printed commands or in logs: env values go through stdin and the
Vercel token is shown as <VERCEL_TOKEN>. `--dry-run` prints the plan and contacts nothing.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT.parent / '.runtime'
CLI_HOME = RUNTIME / 'vercel'
VERCEL_CLI_VERSION = '63.1.2'  # pinned for the local install command; any recent CLI with env add/deploy --prod works
INSTALL_HINT = rf'npm.cmd install --prefix ..\.runtime\vercel vercel@{VERCEL_CLI_VERSION}'
SAMPLE_WARN_BYTES = 80 * 1024 * 1024  # Vercel limits CLI source uploads per plan; keep samples small
# The CLI runs in a clean copy: it scans its whole cwd, and motionlab/ can hold folders other tools created
# with unreadable ACLs (e.g. .pytest_cache -> EPERM). An allowlist also guarantees nothing else is uploaded.
STAGE = ROOT.parent / 'work' / 'vercel-stage'
STAGE_FILES = ('package.json', 'package-lock.json', 'next.config.ts', 'tsconfig.json', 'postcss.config.mjs',
               'next-env.d.ts', 'src', 'public')
STAGE_EXCLUDE = ('samples',)  # public/samples was retired at the user's request; never publish copies


class DeployError(RuntimeError):
    pass


def load_env_file(env: dict[str, str]) -> dict[str, str]:
    """motionlab/.env.local values (VERCEL_TOKEN, VERCEL_PROJECT_URL, VERCEL_SCOPE) unless already set."""
    merged = dict(env)
    path = ROOT / '.env.local'
    if not path.is_file(): return merged
    try:
        from dotenv import dotenv_values
        values = dotenv_values(path)
    except ImportError:
        values = {}
        for line in path.read_text(encoding='utf-8').splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                key, value = line.split('=', 1)
                values[key.strip()] = value.strip().strip('"').strip("'")
    for key, value in values.items():
        if value and not merged.get(key): merged[key] = value
    return merged


def normalize_origin(url: str) -> str:
    """'https://name.vercel.app/' or 'name.vercel.app' -> 'https://name.vercel.app' (browser Origin form)."""
    url = (url or '').strip()
    if not url: return ''
    if '://' not in url: url = 'https://' + url
    parts = urlsplit(url)
    if parts.scheme not in ('https', 'http') or not parts.hostname:
        raise DeployError(f'올바른 주소가 아닙니다: {url}')
    port = f':{parts.port}' if parts.port else ''
    return f'{parts.scheme}://{parts.hostname.lower()}{port}'


def find_cli(node: str | None) -> list[str] | None:
    """Prefer ../.runtime/vercel (run with the bundled node), then a global `vercel` on PATH."""
    package = CLI_HOME / 'node_modules' / 'vercel' / 'package.json'
    if package.is_file() and node:
        try:
            bin_field = json.loads(package.read_text(encoding='utf-8')).get('bin')
            entry = bin_field if isinstance(bin_field, str) else (bin_field or {}).get('vercel')
            if entry and (package.parent / entry).is_file(): return [node, str(package.parent / entry)]
        except (OSError, ValueError): pass
    for shim in (CLI_HOME / 'node_modules/.bin/vercel.cmd', CLI_HOME / 'node_modules/.bin/vercel'):
        if shim.is_file(): return [str(shim)]
    found = shutil.which('vercel')
    return [found] if found else None


def find_node() -> str | None:
    found = shutil.which('node')
    if found: return found
    local = sorted(RUNTIME.glob('node-*-win-x64/node.exe'), reverse=True)
    return str(local[0]) if local else None


def project_linked(env: dict[str, str]) -> bool:
    return (ROOT / '.vercel/project.json').is_file() or bool(env.get('VERCEL_ORG_ID') and env.get('VERCEL_PROJECT_ID'))


def prepare_stage() -> Path:
    """Fresh allowlisted copy of the frontend in work/vercel-stage, carrying motionlab/.vercel (project link)."""
    if STAGE.name != 'vercel-stage' or STAGE.parent.name != 'work': raise DeployError('배포 준비 폴더 경로가 올바르지 않습니다.')
    if STAGE.exists(): shutil.rmtree(STAGE)
    STAGE.mkdir(parents=True)
    ignore = shutil.ignore_patterns(*STAGE_EXCLUDE, '__pycache__', '*.tsbuildinfo', '.env*')
    for name in STAGE_FILES:
        source = ROOT / name
        if source.is_dir(): shutil.copytree(source, STAGE / name, ignore=ignore)
        elif source.is_file(): shutil.copy2(source, STAGE / name)
    if (ROOT / '.vercel').is_dir(): shutil.copytree(ROOT / '.vercel', STAGE / '.vercel')
    return STAGE


def redact(text: str, secrets_: list[str]) -> str:
    for secret in secrets_:
        if secret: text = text.replace(secret, '<redacted>')
    return text


def plan(api_url: str, proxy_token: str, env: dict[str, str], cli: list[str] | None) -> list[dict]:
    """Ordered Vercel CLI steps. `stdin` carries env values; `display` is the redacted command line."""
    base = cli or ['vercel']
    common, shown = [], []
    if env.get('VERCEL_TOKEN'):
        common += ['--token', env['VERCEL_TOKEN']]; shown += ['--token', '<VERCEL_TOKEN>']
    if env.get('VERCEL_SCOPE'):
        common += ['--scope', env['VERCEL_SCOPE']]; shown += ['--scope', env['VERCEL_SCOPE']]
    steps = [{'label': 'Vercel 인증 확인', 'args': ['whoami'], 'check': True}]
    for name, value, secret in (('INFERENCE_API_URL', api_url, False), ('INFERENCE_PROXY_TOKEN', proxy_token, True)):
        steps.append({'label': f'{name} 기존 값 제거(없으면 무시)', 'args': ['env', 'rm', name, 'production', '--yes'], 'check': False})
        steps.append({'label': f'{name} 설정(값은 stdin으로 전달)', 'args': ['env', 'add', name, 'production'], 'check': True,
                      'stdin': value, 'stdin_display': '<INFERENCE_PROXY_TOKEN>' if secret else value})
    steps.append({'label': '프로덕션 배포', 'args': ['deploy', '--prod', '--yes'], 'check': True, 'deploy': True})
    for step in steps:
        step['command'] = base + step['args'] + common
        step['display'] = ' '.join(['vercel'] + step['args'] + shown)
    return steps


def sample_bytes() -> int:
    folder = ROOT / 'public/samples'
    return sum(p.stat().st_size for p in folder.rglob('*') if p.is_file()) if folder.is_dir() else 0


def deploy(api_url: str, proxy_token: str, *, dry_run: bool = False, env: dict[str, str] | None = None,
           out=print) -> dict:
    """Set production env vars and deploy. Returns {'deployment_url', 'production_url'}; raises DeployError."""
    env = load_env_file(env if env is not None else os.environ.copy())
    api_url = normalize_origin(api_url)
    if not api_url.startswith('https://'): raise DeployError('Vercel에서 접속하려면 분석 서버 주소가 HTTPS여야 합니다.')
    if not proxy_token and not dry_run: raise DeployError('INFERENCE_PROXY_TOKEN이 비어 있습니다.')
    production_url = normalize_origin(env.get('VERCEL_PROJECT_URL', ''))
    node = find_node()
    cli = find_cli(node)
    child_env = {**env, 'PATH': (str(Path(node).parent) + os.pathsep if node else '') + env.get('PATH', '')}
    child_env.pop('VERCEL_TOKEN', None)  # passed only as --token; keep it out of child env dumps
    child_env.setdefault('NO_UPDATE_NOTIFIER', '1')
    steps = plan(api_url, proxy_token, env, cli)
    secrets_ = [proxy_token, env.get('VERCEL_TOKEN', '')]
    size = sample_bytes()
    if size > SAMPLE_WARN_BYTES:
        out(f'주의: public/samples가 {size / 1048576:.0f}MB입니다. Vercel CLI 업로드 한도를 넘을 수 있습니다.')
    if not cli:
        out(f'Vercel CLI가 없습니다. motionlab 폴더에서 한 번 설치하세요:\n  {INSTALL_HINT}')
        if not dry_run: raise DeployError('Vercel CLI가 설치되어 있지 않습니다.')
    if not project_linked(env):
        out('Vercel 프로젝트가 연결되지 않았습니다(.vercel/project.json 없음). motionlab 폴더에서 한 번 `vercel link`를 실행하세요.')
        if not dry_run: raise DeployError('Vercel 프로젝트를 먼저 연결해 주세요(README의 Vercel 배포 참고).')
    if not production_url:
        out('VERCEL_PROJECT_URL이 없어 CORS 허용 주소와 최종 주소를 알 수 없습니다. .env.local에 설정하세요.')
    if dry_run:
        out('[dry-run] 아래 명령을 순서대로 실행합니다(아무것도 실행하지 않음):')
        for step in steps:
            stdin = f'   (stdin: {step["stdin_display"]})' if 'stdin' in step else ''
            out(f'  - {step["label"]}: {step["display"]}{stdin}')
        return {'deployment_url': None, 'production_url': production_url or None, 'dry_run': True}
    deployment_url = None
    stage = prepare_stage()
    for step in steps:
        out(f'{step["label"]}...')
        try:
            result = subprocess.run(step['command'], cwd=stage, env=child_env, input=step.get('stdin', ''),
                                    capture_output=True, text=True, encoding='utf-8', errors='replace',
                                    timeout=1200 if step.get('deploy') else 120)
        except subprocess.TimeoutExpired as error:
            raise DeployError(f'{step["display"]} 시간이 초과되었습니다.') from error
        if result.returncode != 0:
            if step['check']:
                detail = redact((result.stderr or result.stdout or '').strip()[-1200:], secrets_)
                hint = ' `vercel login` 또는 .env.local의 VERCEL_TOKEN을 확인하세요.' if step['args'][0] == 'whoami' else ''
                raise DeployError(f'{step["display"]} 실패.{hint}\n{detail}')
            continue
        if step.get('deploy'):
            urls = re.findall(r'https://[^\s"\']+\.vercel\.app', result.stdout or '')
            deployment_url = urls[-1] if urls else None
    return {'deployment_url': deployment_url, 'production_url': production_url or deployment_url}


def link(project: str, out=print) -> None:
    """One-time `vercel link` (creates the project if missing); stores the link in motionlab/.vercel."""
    env = load_env_file(os.environ.copy())
    node = find_node(); cli = find_cli(node)
    if not cli: raise DeployError(f'Vercel CLI가 설치되어 있지 않습니다:\n  {INSTALL_HINT}')
    extra = ['--token', env['VERCEL_TOKEN']] if env.get('VERCEL_TOKEN') else []
    if env.get('VERCEL_SCOPE'): extra += ['--scope', env['VERCEL_SCOPE']]
    child_env = {**env, 'PATH': (str(Path(node).parent) + os.pathsep if node else '') + env.get('PATH', '')}
    child_env.pop('VERCEL_TOKEN', None)
    stage = prepare_stage()
    result = subprocess.run(cli + ['link', '--yes', '--project', project] + extra, cwd=stage, env=child_env,
                            capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=180,
                            stdin=subprocess.DEVNULL)
    if result.returncode != 0 or not (stage / '.vercel/project.json').is_file():
        raise DeployError('vercel link 실패.\n' + redact((result.stderr or result.stdout or '').strip()[-1200:],
                                                       [env.get('VERCEL_TOKEN', '')]))
    if (ROOT / '.vercel').exists(): shutil.rmtree(ROOT / '.vercel')
    shutil.copytree(stage / '.vercel', ROOT / '.vercel')
    out(f'Vercel 프로젝트 "{project}" 연결 완료 (.vercel/project.json).')


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='Set Vercel INFERENCE_* env vars and deploy production.')
    parser.add_argument('--api-url', help='Public HTTPS URL of the PC inference API')
    parser.add_argument('--dry-run', action='store_true', help='Print planned commands with secrets redacted')
    parser.add_argument('--link', metavar='PROJECT', help='One-time: create/link the Vercel project, then exit')
    args = parser.parse_args(argv)
    if args.link:
        try: link(args.link)
        except DeployError as error:
            print(str(error), file=sys.stderr); return 1
        return 0
    if not args.api_url: parser.error('--api-url이 필요합니다(또는 --link PROJECT).')
    token = os.environ.get('INFERENCE_PROXY_TOKEN', '')
    try:
        result = deploy(args.api_url, token, dry_run=args.dry_run)
    except DeployError as error:
        print(redact(str(error), [token]), file=sys.stderr)
        return 1
    if not args.dry_run: print(f'배포 완료: {result["production_url"]}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
