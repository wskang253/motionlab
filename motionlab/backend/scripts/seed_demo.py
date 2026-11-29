"""Create or refresh the local demo account and its dummy (source='demo') workout log.

Password: MOTIONLAB_DEMO_PASSWORD env, --password, or an interactive prompt. It is never
printed or written to disk in plain text. Data dir: MOTIONLAB_DATA_DIR or backend/data.
Dummy entries are labelled '더미' and are not real RTMPose analyses.
"""
import argparse
import getpass
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.accounts import clean_password, clean_username, hash_password  # noqa: E402
from app.workouts import demo_entries, seoul_today  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument('--username', default='demo')
parser.add_argument('--password', help='prefer MOTIONLAB_DEMO_PASSWORD to keep it out of the shell history')
parser.add_argument('--weeks', type=int, default=8, choices=range(4, 13), metavar='4-12')
parser.add_argument('--data-dir', type=Path, default=Path(os.getenv('MOTIONLAB_DATA_DIR', Path(__file__).resolve().parents[1] / 'data')))
parser.add_argument('--allow-short-password', action='store_true',
                    help='demo account only: accept a 4-7 character password (signup still requires 8+)')
parser.add_argument('--rename-from', help='rename this existing account to --username first (keeps its data)')
args = parser.parse_args()

username = clean_username(args.username)
password = args.password or os.getenv('MOTIONLAB_DEMO_PASSWORD') or getpass.getpass('데모 계정 비밀번호: ')
try:
    if not (args.allow_short_password and 4 <= len(password) < 8):
        clean_password(password)
except ValueError as error:
    sys.exit(str(error))

if os.getenv('STORAGE_MODE', 'local') == 'supabase':
    from app.postgres_storage import PostgresStorage as StorageType
else:
    from app.storage import Storage as StorageType
store = StorageType(args.data_dir)
if args.rename_from:
    old = clean_username(args.rename_from)
    if store.account_by_username(username):
        sys.exit(f'이미 사용 중인 아이디입니다: {username}')
    if not store.account_by_username(old):
        sys.exit(f'계정을 찾을 수 없습니다: {old}')
    with store.connection() as db:
        db.execute("UPDATE accounts SET username=?, display_name=? WHERE username=?", (username, '데모 사용자', old))
account = store.account_by_username(username)
if account:
    store.set_password(username, hash_password(password))
else:
    owner, _ = store.create_owner()
    store.signup(owner, username, '데모 사용자', hash_password(password))
    account = store.account_by_username(username)
created = store.replace_demo(account['owner_id'], demo_entries(account['id'], args.weeks, seoul_today()))
print(f'demo account ready: {username} ({created} dummy workout entries, {args.weeks} weeks)')
