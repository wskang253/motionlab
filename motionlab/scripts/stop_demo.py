"""Request graceful shutdown of the demo runner via its session directory."""
import json
from pathlib import Path
root = Path(__file__).resolve().parents[1]
state = json.loads((root / '.run/latest.json').read_text(encoding='utf-8'))
if state.get('mode') == 'azure':
    print('Azure mode: there is no PC analysis server to stop. Stop/deallocate the VM in Azure Portal.')
    raise SystemExit(0)
logs = Path(state['logs']).resolve()
if not logs.is_relative_to((root / '.run').resolve()):
    raise RuntimeError('Invalid demo session path')
(logs / 'stop.request').touch()
print('Stop requested. The current demo and its public connections will close.')
