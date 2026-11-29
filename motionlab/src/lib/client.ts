import type {Health,User} from './types';
import {APP_PREVIEW} from './build';
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {credentials:'include',...init, headers:{...(init?.body && !(init.body instanceof FormData) ? {'Content-Type':'application/json'} : {}),...init?.headers}});
  const data = await response.json().catch(() => null);
  // status lets callers tell 404 (record gone or owned by another account) from a server outage.
  if (!response.ok) throw Object.assign(new Error(typeof data?.detail === 'string' ? data.detail : '요청을 처리하지 못했습니다. 서버 연결을 확인해 주세요.'), {status: response.status});
  return data as T;
}
export function upload<T>(path: string, form: FormData, onProgress: (progress:number)=>void, requestKey:string=crypto.randomUUID()): {promise:Promise<T>;abort:()=>void} {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<T>((resolve,reject) => {
    xhr.upload.onprogress=e=>{if(e.lengthComputable)onProgress(Math.round(e.loaded/e.total*100));};
    xhr.onload=()=>{let data;try{data=JSON.parse(xhr.responseText);}catch{reject(new Error(xhr.status===413?'영상이 전송 한도를 넘었습니다. 300MB 이하 영상을 사용해 주세요.':'서버 응답을 확인할 수 없습니다.'));return;}
      if(xhr.status>=200&&xhr.status<300)resolve(data);else reject(new Error(typeof data.detail==='string'?data.detail:'업로드에 실패했습니다.'));};
    xhr.onerror=()=>reject(new Error('연결이 끊어졌습니다. 영상을 다시 전송해 주세요.'));
    xhr.onabort=()=>reject(new Error('업로드를 취소했습니다.'));
    let cancelled=false;
    const originalAbort=xhr.abort.bind(xhr);
    xhr.abort=()=>{cancelled=true;originalAbort();reject(new Error('업로드를 취소했습니다.'));};
    (async()=>{
      const config=await api<{direct_upload:boolean}>('/config');
      let url=`/api${path}`,body=form;
      if(config.direct_upload){
        const file=form.get('file') as File;
        const ticket=await api<{upload_url:string}>('/uploads/ticket',{method:'POST',body:JSON.stringify({
          filename:file.name,bytes:file.size,exercise:form.get('exercise'),title:form.get('title')||'',
          input_type:form.get('input_type')||'upload',kind:path==='/references'?'reference':'session',request_key:requestKey,plate_options:form.has('plate_options')?JSON.parse(String(form.get('plate_options'))):undefined
        })});
        url=ticket.upload_url;body=new FormData();body.append('file',file);
      }
      if(cancelled)return;
      xhr.open('POST',url);xhr.withCredentials=!config.direct_upload;
      if(!config.direct_upload)xhr.setRequestHeader('Idempotency-Key',requestKey);
      xhr.send(body);
    })().catch(reject);
  });
  return {promise,abort:()=>xhr.abort()};
}
/** Public mode signs media URLs per request, so every poll returns a new URL and a new <video> src (reload, rate reset).
 * Keep the URL already in use for the same record while it is younger than this (tokens live 900 s; slow polls are 600 s apart). */
export const MEDIA_URL_REUSE_MS=8*60*1000;
export type HeldUrl={key:string;url:string;at:number};
export function holdMediaUrl(previous:HeldUrl|null,key:string,next:string,now=Date.now()):HeldUrl{
  if(previous&&previous.key===key&&previous.url&&next&&(previous.url===next||now-previous.at<MEDIA_URL_REUSE_MS))return previous;
  return {key,url:next,at:now};
}
export type ServerStatus={online:boolean;model_ready:boolean;message:string;health?:Health};
export const OFFLINE_MESSAGE='분석 서버에 연결할 수 없어요';
/** Health of the PC inference server through the Next proxy. 4 s timeout; never throws (offline instead). */
export async function serverStatus():Promise<ServerStatus>{
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),4000);
  try{
    const response=await fetch('/api/health',{credentials:'include',cache:'no-store',signal:controller.signal});
    const data=await response.json().catch(()=>null) as Health|null;
    if(!response.ok||data?.status!=='ok')return {online:false,model_ready:false,message:OFFLINE_MESSAGE};
    const ready=Boolean(data.model_ready);
    return {online:true,model_ready:ready,health:data,message:APP_PREVIEW?'미리 분석한 체험 데이터가 준비됐어요':ready?'분석 서버에 연결되었어요':`분석 서버는 켜져 있지만 포즈 모델이 준비되지 않았어요${data.model_status?`: ${data.model_status}`:''}`};
  }catch{return {online:false,model_ready:false,message:OFFLINE_MESSAGE};}
  finally{clearTimeout(timer);}
}
// Accounts (CONTRACT.md · Auth). The HttpOnly owner cookie is the only credential; the proxy forwards Set-Cookie both ways.
export type SignupInput={username:string;password:string;display_name?:string};
export type LoginInput={username:string;password:string};
const post=(body?:unknown):RequestInit=>({method:'POST',cache:'no-store',...(body===undefined?{}:{body:JSON.stringify(body)})});
/** Current account or null (anonymous browser). Throws when the server is unreachable. */
export const me=()=>api<{user:User|null}>('/auth/me',{cache:'no-store'});
/** Turns the current anonymous owner into an account, so records made before signing up stay. */
export const signup=(input:SignupInput)=>api<{user:User}>('/auth/signup',post(input));
/** merged = number of records moved from the previous anonymous browser owner into the account. */
export const login=(input:LoginInput)=>api<{user:User;merged:number}>('/auth/login',post(input));
/** Revokes the current token; the server issues a fresh anonymous owner cookie. */
export const logout=()=>api<{ok:boolean}>('/auth/logout',post());
