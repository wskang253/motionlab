'use client';
import {Check,Loader2} from 'lucide-react';
import type {Session} from '../../lib/types';

const STEPS=[{title:'영상 접수',hint:'서버에 영상이 저장됐어요.'},{title:'분석 대기',hint:'앞선 분석이 끝나면 차례로 시작해요.'},{title:'2D 관절 추적',hint:'RTMPose로 프레임마다 관절을 찾아요.'},{title:'3D 추정·정리',hint:'3D 골격과 반복 구간을 정리해요.'},{title:'결과 준비',hint:'반복별 기록을 볼 수 있어요.'}];
/** Which pipeline step a queued/processing session is in (backend progress: 1-88 2D tracking, 90+ 3D/finishing). */
export function processingStep(session:Pick<Session,'status'|'progress'>):number{
 if(session.status==='completed')return 4;
 if(session.status==='queued')return 1;
 const p=session.progress||0;return p>=89?3:2;
}
/** U5: shows where the analysis is (queue → tracking → 3D) instead of a bare spinner. Only the step name is a live region:
 * the percentage and stage text change on every 1.7 s poll and would otherwise interrupt screen readers constantly. */
export function ProcessingPanel({session,busy,onCancel}:{session:Session;busy:boolean;onCancel?:()=>void}){
 const step=processingStep(session),pct=Math.round(session.progress||0);
 return <section className="analysis-progress panel fl-processing"><div className="progress-orbit"><Loader2 size={34} className="spin"/></div><div className="fl-processing-body"><span className="eyebrow">분석 중</span><h2>{session.status==='queued'?'분석 순서를 기다리고 있어요':'움직임을 자세히 살펴보고 있어요'}</h2><p>{session.stage||'분석 서버가 영상을 처리하고 있습니다.'}</p>
  <ol className="fl-steps" aria-label="분석 진행 단계">{STEPS.map((s,i)=><li key={s.title} className={i<step?'done':i===step?'current':''} aria-current={i===step?'step':undefined}><span>{i<step?<Check size={13}/>:i+1}</span><div><strong>{s.title}</strong><small>{s.hint}</small></div></li>)}</ol>
  <p className="fl-sr-only" role="status">{STEPS[step].title} 단계</p>
  <div className="progress-track" role="progressbar" aria-label="분석 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{width:`${pct}%`}}/></div><div className="progress-meta"><span>{pct}%</span><span>{session.status==='queued'?'다른 분석이 진행 중이면 대기열에서 차례를 기다려요. ':''}{session.analyzer==='local'?'내 PC에서 분석 중이라 이 탭을 닫으면 멈춰요(사이트 안 이동은 괜찮아요).':'이 화면을 나가도 접수된 분석은 계속됩니다.'}</span></div></div>
  {onCancel&&<button className="text-button" disabled={busy} onClick={onCancel}>분석 취소</button>}</section>;
}
