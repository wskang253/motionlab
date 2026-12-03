'use client';
import {HelpLink} from '../ui/HelpLink';
import {useEffect,useId,useMemo,useRef,useState} from 'react';
import {ArrowUpRight,GitCompare} from 'lucide-react';
import {EXERCISES,decidedExercise,exerciseName,formatDateTime,type Exercise,type Session} from '../../lib/types';
import {comparableSessions,linkSessionReference} from '../../lib/workouts';
const label=(s:Session)=>`${formatDateTime(s.created_at)} · ${s.title||'제목 없음'}${s.rep_count!=null?` · ${s.rep_count}회`:''}`;
type Props={sessions:Session[];loading:boolean;
 /** Pre-selects record A (from a day-panel entry). `n` changes on every request so the same session can be picked again. */
 seed:{id:string;n:number}|null;onOpen:(id:string)=>void;onNavigate:(view:string)=>void};
/** '내 기록 비교': two own completed analyses of the same exercise. A opens with B linked as its comparison target. */
export function ComparePicker({sessions,loading,seed,onOpen,onNavigate}:Props){
 const uid=useId();
 const done=useMemo(()=>comparableSessions(sessions,null),[sessions]);
 const counts=useMemo(()=>{const c:Record<string,number>={};done.forEach(s=>{c[s.exercise]=(c[s.exercise]??0)+1;});return c;},[done]);
 const [exercise,setExercise]=useState<Exercise>('squat'),[a,setA]=useState(''),[b,setB]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 // First load: start on the exercise with the most analysed records.
 const [picked,setPicked]=useState(false);
 useEffect(()=>{if(picked||!done.length)return;setPicked(true);setExercise(EXERCISES.map(x=>x.id).sort((x,y)=>(counts[y]??0)-(counts[x]??0))[0]);},[done,counts,picked]);
 // Apply each seed once (sessions are re-polled; that must not reset the user's B choice).
 const applied=useRef(0);
 useEffect(()=>{if(!seed||applied.current===seed.n)return;const s=sessions.find(x=>x.id===seed.id);if(!s)return;applied.current=seed.n;setPicked(true);setExercise(decidedExercise(s.exercise));setA(s.id);setB('');setError('');},[seed,sessions]);
 // Selections that no longer fit the chosen exercise read as empty.
 const pool=done.filter(s=>s.exercise===exercise),aSession=pool.find(s=>s.id===a)??null,targets=comparableSessions(pool,aSession),selA=aSession?a:'',selB=targets.some(s=>s.id===b)?b:'';
 async function open(){
  if(!selA||!selB)return;setBusy(true);setError('');
  try{await linkSessionReference(selA,selB);onOpen(selA);}catch(e){setError((e as Error).message||'비교를 열지 못했어요.');setBusy(false);}
 }
 return <section className="panel rec-compare" id="rec-compare" aria-labelledby={`${uid}-h`}>
  <div className="rec-section-head"><div><span className="eyebrow">내 기록 비교</span><h2 id={`${uid}-h`}>내가 한 운동끼리 비교하기</h2>
   </div></div>
  <div className="filter-tabs" role="group" aria-label="비교할 종목">{EXERCISES.map(x=><button type="button" key={x.id} className={exercise===x.id?'active':''} aria-pressed={exercise===x.id} onClick={()=>{setExercise(x.id);setError('');}}>{x.name} <span className="rec-count">{counts[x.id]??0}</span></button>)}</div>
  {loading&&!sessions.length?<div className="skeleton-lines" aria-label="분석 기록 불러오는 중"><i/><i/></div>
  :pool.length<2?<div className="inline-empty"><GitCompare size={26} aria-hidden="true"/><p>{exerciseName(exercise)} 분석 영상이 {pool.length?'1개뿐이에요':'아직 없어요'}.</p><span>같은 종목으로 분석을 마친 영상이 2개 이상 있어야 비교할 수 있어요.</span><button type="button" className="button button-light button-sm rec-empty-cta" onClick={()=>onNavigate('upload')}>영상 분석하기<ArrowUpRight size={14}/></button></div>
  :<div className="rec-compare-form">
   <div className="rec-field"><label htmlFor={`${uid}-a`}>A · 열어 볼 기록</label><select id={`${uid}-a`} value={selA} onChange={e=>{setA(e.target.value);setError('');}}><option value="">기록 선택</option>{pool.map(s=><option key={s.id} value={s.id}>{label(s)}</option>)}</select></div>
   <div className="rec-field"><label htmlFor={`${uid}-b`}>B · 비교 대상</label><select id={`${uid}-b`} value={selB} disabled={!selA} onChange={e=>{setB(e.target.value);setError('');}}><option value="">{selA?'비교할 기록 선택':'먼저 A를 고르세요'}</option>{targets.map(s=><option key={s.id} value={s.id}>{label(s)}</option>)}</select></div>
   <button type="button" className="button button-dark rec-compare-go" disabled={!selA||!selB||busy} onClick={open}><GitCompare size={15}/>{busy?'여는 중…':'비교 열기'}</button>
  </div>}
  <HelpLink section="compare"/>
  {error&&<div className="notice error" role="alert">{error}</div>}
 </section>;
}
