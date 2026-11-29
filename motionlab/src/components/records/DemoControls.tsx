'use client';
import {HelpLink} from '../ui/HelpLink';
import {useState} from 'react';
import {Eraser,FlaskConical} from 'lucide-react';
import {clearDemo,seedDemo} from '../../lib/workouts';
type Props={demoCount:number;disabled:boolean;onSeeded:(created:number)=>void;onCleared:(deleted:number)=>void;onError:(e:unknown)=>void};
/** Server-side dummy entries (source 'demo') for trying the calendar and statistics. Always labelled '더미'. */
export function DemoControls({demoCount,disabled,onSeeded,onCleared,onError}:Props){
 const [busy,setBusy]=useState<'seed'|'clear'|null>(null),[confirm,setConfirm]=useState(false),[message,setMessage]=useState('');
 async function run(kind:'seed'|'clear'){
  setBusy(kind);setMessage('');setConfirm(false);
  try{if(kind==='seed'){const r=await seedDemo(8);setMessage(`최근 8주 더미 기록 ${r.created}건을 만들었어요.`);onSeeded(r.created);}else{const r=await clearDemo();setMessage(r.deleted?`더미 기록 ${r.deleted}건을 지웠어요.`:'지울 더미 기록이 없어요.');onCleared(r.deleted);}}
  catch(e){setMessage((e as Error).message||'더미 데이터를 처리하지 못했어요.');onError(e);}
  finally{setBusy(null);}
 }
 return <section className="panel rec-demo" aria-labelledby="rec-demo-heading">
  <div className="rec-demo-copy"><span className="rec-demo-icon" aria-hidden="true"><FlaskConical size={20}/></span><div><h2 id="rec-demo-heading">더미 데이터로 둘러보기</h2>
   <p>가상 운동 기록 · 실제 분석 아님</p><HelpLink section="records" topic="demo" label="더미 기록 안내"/></div></div>
  <div className="rec-demo-actions">
   <button type="button" className="button button-light button-sm" disabled={disabled||!!busy} onClick={()=>run('seed')}><FlaskConical size={14}/>{busy==='seed'?'만드는 중…':'더미 데이터 불러오기'}</button>
   {confirm?<span className="rec-confirm-inline" role="alert">더미 기록을 모두 지울까요?<button type="button" className="button button-light button-sm" onClick={()=>setConfirm(false)}>취소</button><button type="button" className="button button-danger button-sm" onClick={()=>run('clear')}>지우기</button></span>
   :<button type="button" className="button button-light button-sm" disabled={disabled||!!busy} onClick={()=>setConfirm(true)}><Eraser size={14}/>{busy==='clear'?'지우는 중…':'더미 데이터 지우기'}</button>}
  </div>
  <p className="muted small rec-demo-status" aria-live="polite">{message||(demoCount?`지금 보이는 달력에 더미 기록 ${demoCount}건이 있어요.`:'')}</p>
 </section>;
}
