'use client';
/* After a deploy an open tab keeps running the old build (that is how an outdated 3D view was reported).
 * Check /version when the tab becomes visible and every 15 minutes; a chunk-load failure means the same thing. */
import {useEffect,useState} from 'react';
import {RefreshCw,X} from 'lucide-react';
import {BUILD_ID,APP_PREVIEW,isChunkError,isNewerBuild} from '../../lib/build';

export function UpdateNotice(){
 const [stale,setStale]=useState(false),[hidden,setHidden]=useState(false);
 useEffect(()=>{if(APP_PREVIEW||BUILD_ID==='dev')return;let alive=true,last=0;
  const check=async()=>{const now=Date.now();if(now-last<60_000)return;last=now;
   try{const r=await fetch('/version',{cache:'no-store'});if(!r.ok)return;const {build}=await r.json() as {build?:unknown};if(alive&&isNewerBuild(BUILD_ID,build))setStale(true);}catch{}};
  const visible=()=>{if(document.visibilityState==='visible')void check();};
  const failed=(e:ErrorEvent|PromiseRejectionEvent)=>{const reason='reason' in e?e.reason:e.message;if(isChunkError(reason instanceof Error?`${reason.name} ${reason.message}`:reason))setStale(true);};
  const timer=setInterval(()=>void check(),15*60_000);
  document.addEventListener('visibilitychange',visible);window.addEventListener('error',failed);window.addEventListener('unhandledrejection',failed);
  return()=>{alive=false;clearInterval(timer);document.removeEventListener('visibilitychange',visible);window.removeEventListener('error',failed);window.removeEventListener('unhandledrejection',failed);};
 },[]);
 if(!stale||hidden)return null;
 return <div className="update-notice" role="status"><p>새 버전이 배포됐어요. 새로고침하면 최신 화면을 볼 수 있어요.</p>
  <button type="button" className="button button-dark button-sm" onClick={()=>window.location.reload()}><RefreshCw size={15} aria-hidden="true"/>새로고침</button>
  <button type="button" className="icon-button" aria-label="새 버전 안내 닫기" onClick={()=>setHidden(true)}><X size={16}/></button></div>;
}
