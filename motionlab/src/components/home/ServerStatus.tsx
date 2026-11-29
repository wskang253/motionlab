'use client';
import {TriangleAlert,CircleCheck,LoaderCircle,PowerOff,RefreshCw} from 'lucide-react';
import type {Health} from '../../lib/types';
import {APP_PREVIEW} from '../../lib/build';
/** Shape returned by serverStatus() in lib/client.ts (shared contract). null = first check still running. */
export type ServerInfo={online:boolean;model_ready:boolean;message:string;health?:Health};
export type ServerTone='checking'|'ready'|'mine'|'busy'|'nomodel'|'offline';
export const OFFLINE_MESSAGE='분석 서버에 연결할 수 없어요';
export function serverTone(s:ServerInfo|null):ServerTone{if(!s)return 'checking';if(!s.online)return 'offline';if(!s.model_ready)return 'nomodel';return s.health?.busy?(s.health.busy_mine?'mine':'busy'):'ready';}
const LABEL:Record<ServerTone,string>={checking:'서버 확인 중',ready:'분석 가능',mine:'내 영상 분석 중',busy:'다른 분석 처리 중',nomodel:'모델 준비 안 됨',offline:'서버 연결 필요'};
const TITLE:Record<ServerTone,string>={checking:'분석 서버 연결을 확인하고 있어요',ready:'분석 서버 연결됨 · RTMPose 모델 준비 완료',mine:'내 영상을 분석하고 있어요',busy:'분석 서버가 다른 사람의 영상을 처리하고 있어요',nomodel:'서버는 켜져 있지만 관절 추정 모델이 준비되지 않았어요',offline:OFFLINE_MESSAGE};
const DETAIL:Record<ServerTone,string>={checking:'잠시만 기다려 주세요.',ready:'영상 업로드와 실시간 웹캠 분석을 사용할 수 있어요.',mine:'끝나면 기록 목록과 결과 화면에 자동으로 표시돼요. 분석하는 동안 실시간 웹캠 분석은 쓸 수 없어요.',busy:'새로 올린 영상은 앞선 작업이 끝난 뒤 순서대로 분석돼요. 실시간 분석은 잠시 후 다시 시도해 주세요.',nomodel:'모델이 준비되기 전에 올린 영상은 대기 상태로 남아요. 서버의 모델 설치 상태를 확인해 주세요.',offline:'영상 업로드와 실시간 웹캠은 분석 서버가 켜져 있을 때만 쓸 수 있어요.'};
const ICON={checking:LoaderCircle,ready:CircleCheck,mine:LoaderCircle,busy:TriangleAlert,nomodel:TriangleAlert,offline:PowerOff};
/** Small pill for the top bar / sidebar. */
export function StatusPill({status,onRetry}:{status:ServerInfo|null;onRetry?:()=>void}){
 const tone=serverTone(status),label=APP_PREVIEW?(tone==='ready'?'체험 데이터 준비':'체험 연결 확인'):LABEL[tone];
 return <button type="button" className={`status-chip ${tone}`} onClick={onRetry} title={`${APP_PREVIEW?'미리 분석한 실제 영상의 웹 체험':TITLE[tone]} · 눌러서 다시 확인`} aria-label={`${label}. 다시 확인`}><span className="status-chip-dot" aria-hidden="true"/><span>{label}</span></button>;
}
/** Full-width banner with explanation and actions. `hideWhenReady` keeps the home page quiet when everything works. */
export function ServerBanner({status,onRetry,hideWhenReady=false}:{status:ServerInfo|null;onRetry:()=>void;hideWhenReady?:boolean}){
 const tone=serverTone(status),Icon=ICON[tone];
 if(hideWhenReady&&(tone==='ready'||tone==='checking'))return null;
 const detail=tone==='nomodel'&&status?.message?status.message:DETAIL[tone];
 return <section className={`server-banner ${tone}`} role="status" aria-live="polite" aria-label="분석 서버 상태"><span className="server-banner-icon" aria-hidden="true"><Icon size={20} className={tone==='checking'||tone==='mine'?'spin':''}/></span><div><strong>{TITLE[tone]}</strong><p>{detail}</p></div><div className="server-banner-actions">{tone!=='checking'&&tone!=='ready'&&<button type="button" className="button button-light button-sm" onClick={onRetry}><RefreshCw size={14}/>다시 확인</button>}</div></section>;
}
/** Shown instead of upload / live panels while the inference PC is unreachable. */
export function OfflineGate({kind,onRetry}:{kind:'upload'|'live';onRetry:()=>void}){
 return <section className="panel offline-gate" aria-labelledby="offline-gate-title"><span className="offline-gate-icon" aria-hidden="true"><PowerOff size={28}/></span><h2 id="offline-gate-title">{OFFLINE_MESSAGE}</h2><p>{kind==='upload'?'영상 분석은 Azure의 RTMPose 분석 서버가 처리해요. 서버가 다시 켜지면 이 화면에서 바로 영상을 올릴 수 있어요.':'실시간 분석은 웹캠 프레임을 Azure 분석 서버로 보내 처리해요. 서버가 꺼져 있는 동안에는 카메라를 켜지 않아요.'}</p><div className="offline-gate-actions"><button type="button" className="button button-light" onClick={onRetry}><RefreshCw size={16}/>서버 다시 확인</button></div></section>;
}
