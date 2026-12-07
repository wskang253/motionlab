"""Authenticate and admit uploads before Starlette consumes multipart bodies (one API worker)."""
from __future__ import annotations
import asyncio
import os
import shutil
from http.cookies import SimpleCookie
from urllib.parse import parse_qs
from fastapi.responses import JSONResponse


class UploadGuard:
    def __init__(self, app, *, store, tickets, max_bytes):
        self.app, self.store, self.tickets, self.max_bytes = app, store, tickets, max_bytes
        self.active = 0
        self.limit = max(1, int(os.getenv('MAX_CONCURRENT_UPLOADS', '2')))
        self.minimum_free = max(0, int(os.getenv('MIN_FREE_DISK_MB', '1024'))) * 1024**2

    async def __call__(self, scope, receive, send):
        path=scope.get('path','')
        if scope['type']!='http' or scope.get('method')!='POST' or path not in (
                '/api/uploads/direct','/api/sessions/upload','/api/references'):
            return await self.app(scope,receive,send)
        async def reject(status, message):
            await JSONResponse({'detail':message},status,headers={'Retry-After':'5'} if status==429 else None)(scope,receive,send)
        if self.active >= self.limit:
            return await reject(429,'다른 영상 전송을 처리 중이에요. 잠시 후 다시 올려 주세요.')
        self.active += 1
        try:
            headers=dict(scope.get('headers',[]))
            payload=None
            if path=='/api/uploads/direct':
                token=parse_qs(scope.get('query_string',b'').decode('ascii',errors='ignore')).get('ticket',[''])[0]
                payload=self.tickets.consume(token,'upload')
                if payload is None:
                    return await reject(401,'업로드 권한이 만료되었거나 이미 사용되었습니다. 다시 시도해 주세요.')
                scope.setdefault('state',{})['upload_payload']=payload
                owner=await asyncio.to_thread(self.store.resolve_owner,payload['owner'])
                if owner is None:
                    return await reject(409,'로그인 상태가 바뀌었어요. 영상을 다시 올려 주세요.')
            else:
                proxy=os.getenv('INFERENCE_PROXY_TOKEN','')
                if proxy:
                    import secrets
                    if not secrets.compare_digest(headers.get(b'x-proxy-token',b'').decode('utf-8',errors='ignore'),proxy):
                        return await reject(401,'허용되지 않은 API 연결입니다.')
                cookie=SimpleCookie()
                try: cookie.load(headers.get(b'cookie',b'').decode('latin1'))
                except Exception: pass
                value=cookie.get('motionlab_owner')
                owner=await asyncio.to_thread(self.store.owner_for_token,value.value if value else None)
            def capacity():
                with self.store.connection() as db:
                    total=db.execute('SELECT COUNT(*) FROM sessions').fetchone()[0]
                own=self.store.owner_usage(owner)[0] if owner else 0
                return total,own,shutil.disk_usage(self.store.root).free
            total,own,free=await asyncio.to_thread(capacity)
            kind=payload['kind'] if payload else ('reference' if path=='/api/references' else 'session')
            key=payload.get('request_key') if payload else headers.get(b'idempotency-key',b'').decode('utf-8',errors='ignore')
            existing=await asyncio.to_thread(self.store.find_request,owner,kind,key) if owner and key else None
            if not existing and (total+self.active>int(os.getenv('MAX_TOTAL_SESSIONS','100')) or own>=int(os.getenv('MAX_SESSIONS_PER_OWNER','20'))):
                return await reject(409,'보관 한도에 도달했어요. 기존 기록을 정리한 뒤 다시 올려 주세요.')
            if free < self.minimum_free + self.active*self.max_bytes*2:
                return await reject(507,'영상 기록을 저장하는 드라이브의 공간이 부족해요. 여유 공간을 확보한 뒤 다시 시도해 주세요.')
            await self.app(scope,receive,send)
        finally:
            self.active-=1
