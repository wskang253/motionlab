"""Offline record transfer: no web server, model or external account is needed."""
import gc
import importlib.util
from pathlib import Path
import sqlite3
import subprocess
import sys
import tarfile

import pytest
from app.storage import Storage

ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / 'backend/scripts/run_offline.py'
spec = importlib.util.spec_from_file_location('offline_records_launcher', LAUNCHER)
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


def saved_records(root):
    store = Storage(root)
    owner, _ = store.create_owner()
    _, token = store.signup(owner, 'local', '이 PC', '!offline')
    (root / '.offline-owner').write_text(token, encoding='utf-8')
    (root / '.openai-key').write_text('synthetic-key-not-a-real-credential', encoding='utf-8')
    rows = []
    for kind in ('reference', 'session'):
        clip = store.temporary / f'{kind}.mp4'
        clip.write_bytes(b'synthetic-video')
        row = store.create_session(owner=owner, kind=kind, title=kind, exercise='squat', input_type='upload',
            filename=clip.name, temporary_path=clip, mime='video/mp4', size=15, duration=1, request_key=None)
        job = store.claim_next()
        store.complete(job['id'], job['generation'], {'rep_count':3, 'duration_seconds':1, 'frames':[], 'repetitions':[]})
        rows.append(store.get(row['id'], owner, kind))
    with store.connection() as db:
        db.execute('INSERT INTO session_references VALUES (?,?)', (rows[1]['id'], rows[0]['id']))
    feedback = root / 'feedback'; feedback.mkdir()
    with sqlite3.connect(feedback / 'feedback.sqlite3') as db:
        db.execute('CREATE TABLE example (text TEXT)'); db.execute("INSERT INTO example VALUES ('saved explanation')")
    return store, owner, token, rows


@pytest.mark.parametrize('destination_name', ['restored', '다른 사용자/기록 복원'])
def test_launcher_transfers_records_to_new_path_without_key_or_original_changes(tmp_path, monkeypatch, destination_name):
    monkeypatch.setattr(launcher, 'running', lambda port: False)
    store, owner, token, rows = saved_records(tmp_path / 'original')
    before = {row['id']:row['video_path'] for row in rows}
    archive = tmp_path / 'backup.tar.gz'
    launcher.transfer_records(store.root, archive, restore=False, port=47300)
    with tarfile.open(archive) as tar:
        assert '.openai-key' not in tar.getnames()
    target = tmp_path / destination_name
    launcher.transfer_records(target, archive, restore=True, port=47300)
    restored = Storage(target)
    assert restored.owner_for_token(token) == owner
    assert (target / '.offline-owner').read_text(encoding='utf-8') == token
    assert not (target / '.openai-key').exists()
    for row in rows:
        saved = restored.get(row['id'], owner, row['kind'])
        assert restored.safe_path(saved['video_path']).read_bytes() == b'synthetic-video'
        assert restored.analysis(saved)['rep_count'] == 3
        assert store.get(row['id'], owner, row['kind'])['video_path'] == before[row['id']]
    with restored.connection() as db:
        assert db.execute('SELECT reference_id FROM session_references').fetchone()[0] == rows[0]['id']
        assert db.execute('SELECT reps FROM workout_entries').fetchone()[0] == 3
    with sqlite3.connect(target / 'feedback/feedback.sqlite3') as db:
        assert db.execute('SELECT text FROM example').fetchone()[0] == 'saved explanation'
    with pytest.raises(ValueError, match='이미'):
        launcher.transfer_records(target, archive, restore=True, port=47300)
    with pytest.raises(ValueError, match='이미'):
        launcher.transfer_records(store.root, archive, restore=False, port=47300)


def test_record_transfer_refuses_running_app_missing_source_and_corruption(tmp_path, monkeypatch):
    archive = tmp_path / 'bad.tar.gz'; archive.write_bytes(b'bad archive')
    target = tmp_path / 'new'
    monkeypatch.setattr(launcher, 'running', lambda port: True)
    with pytest.raises(ValueError, match='실행 창'):
        launcher.transfer_records(target, archive, restore=True, port=47300)
    monkeypatch.setattr(launcher, 'running', lambda port: False)
    with pytest.raises(ValueError, match='데이터베이스'):
        launcher.transfer_records(target, tmp_path / 'out.tar.gz', restore=False, port=47300)
    assert not target.exists()
    with pytest.raises(tarfile.TarError):
        launcher.transfer_records(target, archive, restore=True, port=47300)
    assert not target.exists()


def test_cli_backup_restore_exits_before_missing_web_or_models_are_loaded(tmp_path):
    store, owner, _, rows = saved_records(tmp_path / 'source')
    archive = tmp_path / 'records.tar.gz'
    target = tmp_path / 'restored'
    common = [sys.executable, '-X', 'utf8', str(LAUNCHER), '--no-browser', '--port', '47473',
              '--web', str(tmp_path / 'no-web'), '--models', str(tmp_path / 'no-models')]
    for args in (['--data', str(store.root), '--backup-records', str(archive)],
                 ['--data', str(target), '--restore-records', str(archive)]):
        result = subprocess.run(common + args, capture_output=True, text=True, encoding='utf-8', timeout=30)
        assert result.returncode == 0, result.stdout + result.stderr
        assert 'API 키는 백업에 포함하지 않습니다' in result.stdout
        assert 'synthetic-key' not in result.stdout + result.stderr
    assert Storage(target).analysis(Storage(target).get(rows[1]['id'], owner))['rep_count'] == 3


def test_backup_without_a_name_makes_a_dated_file_in_the_backup_folder(tmp_path, monkeypatch):
    """기록_백업.cmd runs --backup-records with no file: a new dated file in Documents\\MotionLab 기록 백업
    (or in a folder that is given); a file name is used as given."""
    documents = launcher.documents_folder()
    assert isinstance(documents, Path) and documents.is_absolute()  # the real folder is only located, never written
    monkeypatch.setattr(launcher, 'documents_folder', lambda: tmp_path / 'docs')
    automatic = launcher.backup_file('')
    assert automatic.parent == tmp_path / 'docs' / launcher.BACKUP_FOLDER
    assert automatic.name.startswith('MotionLab-기록-') and automatic.name.endswith('.tar.gz')
    (tmp_path / 'usb').mkdir()
    assert launcher.backup_file(str(tmp_path / 'usb')).parent == tmp_path / 'usb'
    assert launcher.backup_file(str(tmp_path / 'my.tar.gz')) == tmp_path / 'my.tar.gz'


def test_restore_in_place_keeps_the_previous_records_and_the_saved_key(tmp_path, monkeypatch):
    """기록_복원.cmd: the folder the app uses gets the backup; the records that were there are renamed, never deleted,
    and moved back when the backup is damaged. The key of this PC stays usable (backups never hold it)."""
    monkeypatch.setattr(launcher, 'running', lambda port: False)
    store, owner, token, rows = saved_records(tmp_path / 'old-pc')
    archive = tmp_path / 'backup.tar.gz'
    launcher.transfer_records(store.root, archive, restore=False, port=47300)
    data = tmp_path / 'MotionLabOffline' / 'data'
    current_owner = saved_records(data)[1]
    gc.collect()  # the app is closed before a restore: no SQLite handle may keep the folder open
    damaged = tmp_path / 'damaged.tar.gz'
    damaged.write_bytes(archive.read_bytes()[:-200])
    with pytest.raises((tarfile.TarError, EOFError, OSError, ValueError)):
        launcher.restore_in_place(data, damaged, port=47300)
    assert sorted(p.name for p in data.parent.iterdir()) == ['data']  # moved back, nothing left over
    assert Storage(data).owner_for_token((data / '.offline-owner').read_text(encoding='utf-8')) == current_owner
    with pytest.raises(ValueError, match='찾을 수 없'):
        launcher.restore_in_place(data, tmp_path / 'missing.tar.gz', port=47300)
    gc.collect()
    result = launcher.restore_in_place(data, archive, port=47300)
    kept = Path(result['previous_records'])
    assert kept.parent == data.parent and kept.name.startswith('data-before-restore-')
    assert Storage(kept).owner_for_token((kept / '.offline-owner').read_text(encoding='utf-8')) == current_owner
    restored = Storage(data)
    assert restored.owner_for_token(token) == owner
    for row in rows:
        saved = restored.get(row['id'], owner, row['kind'])
        assert restored.safe_path(saved['video_path']).read_bytes() == b'synthetic-video'
    assert (data / '.openai-key').read_bytes() == (kept / '.openai-key').read_bytes()
    monkeypatch.setattr(launcher, 'running', lambda port: True)
    with pytest.raises(ValueError, match='실행 창'):
        launcher.restore_in_place(data, archive, port=47300)


def test_record_tool_files_call_the_launcher_options():
    """build_offline writes the two .cmd files from RECORD_TOOLS; their options must exist in the launcher."""
    spec = importlib.util.spec_from_file_location('offline_build_script', ROOT / 'backend/scripts/build_offline.py')
    build = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build)
    assert set(build.RECORD_TOOLS) == {'기록_백업.cmd', '기록_복원.cmd'}
    for arguments in build.RECORD_TOOLS.values():
        assert arguments.isascii()
        for option in (word for word in arguments.split() if word.startswith('--')):
            assert option in LAUNCHER.read_text(encoding='utf-8')


def test_cli_restore_without_a_dropped_file_explains_and_changes_nothing(tmp_path):
    data = tmp_path / 'data'
    result = subprocess.run([sys.executable, '-X', 'utf8', str(LAUNCHER), '--data', str(data), '--port', '47473',
                             '--restore-records', '', '--replace-current'],
                            capture_output=True, text=True, encoding='utf-8', timeout=30, stdin=subprocess.DEVNULL)
    assert result.returncode == 2 and '끌어다 놓아' in result.stdout and not data.exists()
