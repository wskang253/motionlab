"""OpenAI API key typed into the offline app next to the AI 설명 button (2026-12-01)."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.plate_vendor.llm_feedback import provider, service

KEY = 'sk-test-' + 'a' * 30 + 'WXYZ'


@pytest.fixture(autouse=True)
def no_key(monkeypatch):
    for name in ('OPENAI_API_KEY', 'PLATE_OPENAI_KEY_FILE'):
        monkeypatch.delenv(name, raising=False)


def test_saved_key_comes_first_and_is_cleaned(tmp_path, monkeypatch):
    saved = tmp_path / provider.SAVED_KEY
    assert provider.key_source(saved) is None and provider.load_key(saved) is None
    monkeypatch.setenv('OPENAI_API_KEY', 'sk-env-' + 'b' * 30)
    assert provider.key_source(saved) == 'env'
    provider.save_key(saved, f'  OPENAI_API_KEY="{KEY}"\n')
    assert KEY.encode() not in saved.read_bytes()             # current-user DPAPI, never plaintext
    assert provider.key_source(saved) == 'app' and provider.load_key(saved) == KEY
    assert provider.key_hint(KEY) == '…WXYZ'
    with pytest.raises(ValueError):
        provider.save_key(saved, 'too short')
    assert provider.load_key(saved) == KEY                    # a rejected key never replaces the saved one
    assert provider.delete_key(saved) and not provider.delete_key(saved)
    assert provider.key_source(saved) == 'env'


def test_service_picks_up_a_key_saved_while_running(tmp_path):
    feedback = service.FeedbackService(tmp_path / 'feedback')
    assert not feedback.provider.configured()
    provider.save_key(tmp_path / provider.SAVED_KEY, KEY)     # data folder = feedback root's parent
    assert feedback.provider.configured()
    assert feedback.provider.saved_key == tmp_path / provider.SAVED_KEY


def test_key_api_is_offline_only_and_never_returns_the_key(tmp_path):
    app = create_app(tmp_path / 'data', start_worker=False)
    with TestClient(app) as client:
        status = client.get('/api/ai-key').json()
        assert status == {'source': None, 'saved': False, 'hint': None, 'editable': False}
        assert client.put('/api/ai-key', json={'key': KEY}).status_code == 404   # hosted server: no key from visitors
        assert client.delete('/api/ai-key').status_code == 404
        app.state.offline = True
        assert client.get('/api/ai-key').json()['editable'] is True
        bad = client.put('/api/ai-key', json={'key': 'not a key'})
        assert bad.status_code == 400 and 'not a key' not in bad.text
        invalid = client.put('/api/ai-key', json={'key': KEY, 'extra': KEY})
        assert invalid.status_code == 422 and KEY not in invalid.text
        saved = client.put('/api/ai-key', json={'key': KEY})
        assert saved.status_code == 200 and KEY not in saved.text
        assert saved.json() == {'source': 'app', 'saved': True, 'hint': '…WXYZ', 'editable': True}
        assert KEY.encode() not in (tmp_path / 'data' / provider.SAVED_KEY).read_bytes()
        assert KEY not in client.get('/api/ai-key').text
        assert app.state.feedback.provider.configured()
        assert client.delete('/api/ai-key').json() == {'source': None, 'saved': False, 'hint': None, 'editable': True}
        assert not (tmp_path / 'data' / provider.SAVED_KEY).exists()
        assert not app.state.feedback.provider.configured()
