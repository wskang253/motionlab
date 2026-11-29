"""Password changes, single-use recovery codes and revocable account sessions."""
from __future__ import annotations
import asyncio
import hashlib
import hmac
import secrets
from fastapi import HTTPException, Request
from .accounts import LoginThrottle, clean_password, clean_username, verify_password
from .accounts import hash_password
from .storage import utc_now


def digest_code(code):
    text=code.replace('-','').replace(' ','').lower() if isinstance(code,str) and len(code)<=128 else ''
    return hashlib.sha256(text.encode()).hexdigest()


def register_account_security(app, store, json_object, client_address, require_account):
    with store.connection() as db:
        db.execute('''CREATE TABLE IF NOT EXISTS account_recovery (
            owner_id TEXT PRIMARY KEY REFERENCES owners(id) ON DELETE CASCADE,
            code_hash TEXT NOT NULL, created_at TEXT NOT NULL)''')
    throttle=LoginThrottle(limit=5,client_limit=20)

    def attempt(username,request):
        client=client_address(request)
        stamp=throttle.attempt(username,client)
        if stamp is None:
            raise HTTPException(429,'시도가 너무 많아요. 10분 후 다시 시도해 주세요.')
        return client,stamp

    async def verified(request,body):
        user=require_account(request)
        client,stamp=attempt(user['username'],request)
        account=await asyncio.to_thread(store.account_by_username,user['username'])
        password=body.get('current_password','')
        valid=isinstance(password,str) and len(password)<=128 and await asyncio.to_thread(verify_password,password,account['password_hash'])
        if not valid:
            raise HTTPException(401,'현재 비밀번호가 올바르지 않습니다.')
        throttle.succeeded(user['username'],client,stamp)
        return account

    def current_row(db,account):
        row=db.execute('SELECT password_hash FROM accounts WHERE id=?',(account['id'],)).fetchone()
        if row is None or row['password_hash']!=account['password_hash']:
            raise HTTPException(409,'계정 정보가 변경됐어요. 다시 로그인해 주세요.')

    @app.get('/api/auth/security')
    async def security(request:Request):
        require_account(request)
        with store.connection() as db:
            row=db.execute('SELECT created_at FROM account_recovery WHERE owner_id=?',(request.state.owner,)).fetchone()
        return {'recovery_ready':bool(row),'created_at':row['created_at'] if row else None}

    @app.post('/api/auth/recovery-code')
    async def recovery_code(request:Request):
        body=await json_object(request)
        account=await verified(request,body)
        raw=secrets.token_hex(16)
        code='-'.join(raw[i:i+8] for i in range(0,32,8))
        def save():
            with store.connection() as db:
                db.execute('BEGIN IMMEDIATE');current_row(db,account)
                db.execute('''INSERT INTO account_recovery(owner_id,code_hash,created_at) VALUES (?,?,?)
                    ON CONFLICT(owner_id) DO UPDATE SET code_hash=excluded.code_hash,created_at=excluded.created_at''',
                    (account['owner_id'],digest_code(code),utc_now()))
        await asyncio.to_thread(save)
        return {'code':code}  # Only this response contains the secret; never persist plaintext or log it.

    @app.post('/api/auth/password')
    async def password_change(request:Request):
        body=await json_object(request)
        account=await verified(request,body)
        try: password=clean_password(body.get('new_password'))
        except ValueError as error: raise HTTPException(400,str(error)) from error
        hashed=await asyncio.to_thread(hash_password,password)
        def save():
            with store.connection() as db:
                db.execute('BEGIN IMMEDIATE');current_row(db,account)
                db.execute('UPDATE accounts SET password_hash=? WHERE id=?',(hashed,account['id']))
                db.execute('DELETE FROM owner_tokens WHERE owner_id=?',(account['owner_id'],))
                db.execute('DELETE FROM account_recovery WHERE owner_id=?',(account['owner_id'],))
                return store._issue_token(db,account['owner_id'])
        request.state.set_token=await asyncio.to_thread(save)
        return {'ok':True}

    @app.post('/api/auth/logout-all')
    async def logout_all(request:Request):
        account=await verified(request,await json_object(request))
        def revoke():
            with store.connection() as db:
                db.execute('BEGIN IMMEDIATE');current_row(db,account)
                db.execute('DELETE FROM owner_tokens WHERE owner_id=?',(account['owner_id'],))
        await asyncio.to_thread(revoke)
        owner,token=await asyncio.to_thread(store.create_owner)
        request.state.owner,request.state.set_token=owner,token
        return {'ok':True}

    @app.post('/api/auth/recover')
    async def recover(request:Request):
        body=await json_object(request)
        try:
            username=clean_username(body.get('username'))
            password=clean_password(body.get('new_password'))
        except ValueError as error: raise HTTPException(400,str(error)) from error
        client,stamp=attempt(username,request)
        candidate=digest_code(body.get('code'))
        with store.connection() as db:
            row=db.execute('''SELECT a.id,a.owner_id,r.code_hash FROM accounts a
                LEFT JOIN account_recovery r ON r.owner_id=a.owner_id WHERE a.username=?''',(username,)).fetchone()
        expected=row['code_hash'] if row and row['code_hash'] else '0'*64
        if not hmac.compare_digest(candidate,expected):
            raise HTTPException(401,'아이디 또는 복구 코드가 올바르지 않습니다.')
        hashed=await asyncio.to_thread(hash_password,password)
        def save():
            with store.connection() as db:
                db.execute('BEGIN IMMEDIATE')
                changed=db.execute('DELETE FROM account_recovery WHERE owner_id=? AND code_hash=?',(row['owner_id'],candidate)).rowcount
                if changed!=1:
                    raise HTTPException(401,'아이디 또는 복구 코드가 올바르지 않습니다.')
                db.execute('UPDATE accounts SET password_hash=? WHERE id=?',(hashed,row['id']))
                db.execute('DELETE FROM owner_tokens WHERE owner_id=?',(row['owner_id'],))
        await asyncio.to_thread(save)
        throttle.succeeded(username,client,stamp)
        return {'ok':True}
