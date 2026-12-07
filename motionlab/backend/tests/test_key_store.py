"""DPAPI tests use synthetic credentials only; no OpenAI call or user file is read."""
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from app import key_store
from app.main import create_app
from app.plate_vendor.llm_feedback import provider

KEY='synthetic-credential-for-dpapi-tests-1234'


@pytest.fixture(autouse=True)
def no_external_key(monkeypatch):
    monkeypatch.delenv('OPENAI_API_KEY',raising=False)
    monkeypatch.delenv('PLATE_OPENAI_KEY_FILE',raising=False)


@pytest.mark.skipif(os.name!='nt', reason='Windows current-user DPAPI')
def test_real_dpapi_roundtrip_is_ciphertext_and_legacy_file_migrates(tmp_path):
    path=tmp_path/'.openai-key'
    path.write_text(KEY,encoding='utf-8')
    assert provider.load_key(path)==KEY
    encrypted=path.read_bytes()
    assert encrypted.startswith(key_store.MAGIC) and KEY.encode() not in encrypted
    # Same Windows user can use it from another directory; cross-user operation is intentionally not supported.
    moved=tmp_path/'copy';moved.write_bytes(encrypted)
    assert provider.load_key(moved)==KEY
    assert not provider.saved_key_unreadable(moved)


def test_failed_migration_keeps_the_valid_key_and_failed_save_preserves_the_file(tmp_path,monkeypatch):
    """Review 2026-12-07: a legacy plaintext key whose protection fails is still used (it used to read as unreadable);
    the file stays as it was, nothing new is written in plaintext, and the next read tries again."""
    path=tmp_path/'.openai-key';path.write_text(KEY,encoding='utf-8')
    def fail(_):raise key_store.KeyProtectionError()
    monkeypatch.setattr(key_store,'protect',fail)
    assert provider.load_key(path)==KEY
    assert not provider.saved_key_unreadable(path) and key_store.legacy(path)
    assert path.read_text(encoding='utf-8')==KEY
    with pytest.raises(key_store.KeyProtectionError):provider.save_key(path,KEY+'different')
    assert path.read_text(encoding='utf-8')==KEY
    assert not list(tmp_path.glob('*.tmp'))
    def replace_fails(*_):raise PermissionError('held by another program')
    monkeypatch.setattr(key_store,'protect',lambda data:b'cipher:'+data)
    monkeypatch.setattr(key_store,'unprotect',lambda data:data[len(b'cipher:'):])
    monkeypatch.setattr(key_store.os,'replace',replace_fails)
    assert provider.load_key(path)==KEY and path.read_text(encoding='utf-8')==KEY
    assert not list(tmp_path.glob('*.tmp'))
    monkeypatch.undo();monkeypatch.delenv('OPENAI_API_KEY',raising=False);monkeypatch.delenv('PLATE_OPENAI_KEY_FILE',raising=False)
    monkeypatch.setattr(key_store,'protect',lambda data:b'cipher:'+data)
    monkeypatch.setattr(key_store,'unprotect',lambda data:data[len(b'cipher:'):])
    assert provider.load_key(path)==KEY and not key_store.legacy(path)  # retried on the next read: now protected
    assert path.read_bytes()==key_store.MAGIC+b'cipher:'+KEY.encode()


def test_key_status_warns_while_a_legacy_key_is_not_protected(tmp_path,monkeypatch):
    path=tmp_path/'data'/provider.SAVED_KEY;path.parent.mkdir();path.write_text(KEY,encoding='utf-8')
    def fail(_):raise key_store.KeyProtectionError()
    monkeypatch.setattr(key_store,'protect',fail)
    app=create_app(path.parent,start_worker=False);app.state.offline=True
    with TestClient(app) as client:
        status=client.get('/api/ai-key').json()
    assert status['source']=='app' and status['saved'] is True and status['hint']=='…'+KEY[-4:]
    assert '보호 형식으로 바꾸지 못했어요' in status['warning'] and KEY not in str(status)


def test_damaged_protected_file_is_not_read_as_plaintext_and_can_be_replaced(tmp_path,monkeypatch):
    monkeypatch.delenv('OPENAI_API_KEY',raising=False);monkeypatch.delenv('PLATE_OPENAI_KEY_FILE',raising=False)
    path=tmp_path/'data'/provider.SAVED_KEY;path.parent.mkdir()
    path.write_bytes(key_store.MAGIC+b'invalid-protected-data')
    app=create_app(path.parent,start_worker=False);app.state.offline=True
    with TestClient(app) as client:
        status=client.get('/api/ai-key')
        assert status.status_code==200 and status.json()['saved'] is True
        assert status.json()['source'] is None and status.json()['hint'] is None
        assert '다시 입력' in status.json()['warning']
        assert 'invalid-protected-data' not in status.text
        assert client.delete('/api/ai-key').json()['saved'] is False


def test_key_api_returns_protection_failure_without_echo_or_new_file(tmp_path,monkeypatch):
    app=create_app(tmp_path/'data',start_worker=False);app.state.offline=True
    def fail(_):raise key_store.KeyProtectionError()
    monkeypatch.setattr(key_store,'protect',fail)
    with TestClient(app) as client:
        response=client.put('/api/ai-key',json={'key':KEY})
    assert response.status_code==503 and KEY not in response.text
    assert not (tmp_path/'data'/provider.SAVED_KEY).exists()
