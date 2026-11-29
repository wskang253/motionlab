'use client';
import {useState,type ReactNode} from 'react';
import {METHOD_TEXT,type MappedMethod,type SyncMethod,type ViewMode} from './shared';

const MODES:{id:ViewMode;label:string}[]=[{id:'2d',label:'2D 영상'},{id:'3d',label:'3D 골격'},{id:'split',label:'영상 + 골격'},{id:'overlay',label:'겹쳐보기'}];
const SYNCS:{id:SyncMethod;label:string;help:string}[]=[{id:'repetition',label:'반복별 비교',help:'양쪽에서 고른 반복의 시작부터 끝까지 같은 진행 비율로 맞춥니다.'},{id:'time',label:'시간 보정',help:'반복 검출이 맞지 않으면 시작점을 직접 맞춥니다.'}];
export function CompareToolbar({mode,onMode,sync,onSync,method,fallback,children}:{mode:ViewMode;onMode:(mode:ViewMode)=>void;sync:SyncMethod;onSync:(sync:SyncMethod)=>void;method:MappedMethod;fallback:boolean;children:ReactNode}){
 // The badge changes during playback (e.g. between reps), so only a sync choice made by the user is announced.
 const [said,setSaid]=useState('');
 return <div className="cmp-toolbar"><div className="cmp-toolbar-row"><div className="mobile-popups"><label>보기<select aria-label="비교 보기" value={mode} onChange={e=>onMode(e.target.value as ViewMode)}>{MODES.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label><label>맞추기<select aria-label="비교 맞추기" value={sync} onChange={e=>onSync(e.target.value as SyncMethod)}>{SYNCS.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label></div>
  <div className="cmp-seg" role="group" aria-label="비교 보기 방식">{MODES.map(m=><button type="button" key={m.id} aria-pressed={mode===m.id} className={mode===m.id?'active':''} onClick={()=>onMode(m.id)}>{m.label}</button>)}</div>
  <div className="cmp-seg cmp-sync" role="group" aria-label="두 영상 맞추는 방식">{SYNCS.map(s=><button type="button" key={s.id} title={s.help} aria-pressed={sync===s.id} className={sync===s.id?'active':''} onClick={()=>{onSync(s.id);setSaid(`${s.label}: ${s.help}`);}}>{s.label}</button>)}</div>
  <span className={`cmp-method method-${method}${fallback?' fallback':''}`}><i aria-hidden="true"/>{METHOD_TEXT[method]}{fallback&&method!=='waiting'?' (대체)':''}</span>
  <span className="cmp-sr" aria-live="polite">{said}</span>
 </div>{children}</div>;
}
