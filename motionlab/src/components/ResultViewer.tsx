'use client';
import {PlateReport} from './plate/PlateReport';
import {PlateProcessing} from './plate/PlateProcessing';
import {HelpLink} from './ui/HelpLink';
import {OFFLINE} from '../lib/build';
import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,CalendarDays,Check,Clock3,Download,GitCompareArrows,Layers3,Loader2,RefreshCw,Repeat2,Trash2,TriangleAlert,X} from 'lucide-react';
import {api,holdMediaUrl,type HeldUrl} from '../lib/client';
import {EXERCISES,exerciseName,formatDate,formatTime,nearestFrame,phaseLabel,statusName,type Analysis,type Exercise,type PersonSelection,type Reference,type Repetition,type Session} from '../lib/types';
import {ComparisonWorkspace} from './ComparisonWorkspace';
import {PersonPicker} from './PersonPicker';
import {seoulDate,shortDate,type LinkedKind} from './compare/reference';
import {AnalysisPlayer} from './result/AnalysisPlayer';
import {AngleTimeline} from './result/AngleTimeline';
import {JointMetrics} from './result/JointMetrics';
import {ViewMetrics} from './result/ViewMetrics';
import {ProcessingPanel} from './result/ProcessingPanel';
import {RepCards} from './result/RepCards';
import {averageRepSeconds,keyNotes,repSummaries,trackingLevel} from './result/timeline';
import {fallbackCopy,jointFallbackNote} from '../lib/plate';
import {usePlayback} from './result/usePlayback';
import {useSmoothing} from './ui/SmoothingToggle';
const NO_REPS:Repetition[]=[];
const safePercent=(n:number)=>`${Math.round(Math.max(0,Math.min(1,n||0))*100)}%`;
const wantsCompare=(id:string)=>{try{const q=new URLSearchParams(window.location.search);return q.get('focus')==='compare'&&(!q.get('id')||q.get('id')===id);}catch{return false;}};
/** Scrolls to the comparison and moves focus to its heading so keyboard and screen-reader users land there too.
 * Page order: summary → 2D/3D player → explicit comparison choices → metrics/timeline. The comparison
 * starts below the two visible choice buttons unless a record or reference video is linked or the URL asks for it (?focus=compare). */
function focusCompare(){const heading=document.getElementById('compare-heading'),section=document.getElementById('compare');if(!heading||!section)return false;let smooth=true;try{smooth=!window.matchMedia('(prefers-reduced-motion: reduce)').matches;}catch{}heading.focus({preventScroll:true});section.scrollIntoView({behavior:smooth?'smooth':'auto',block:'start'});return true;}
export function ResultViewer({id,onBack,onChange,onOpenRecords}:{id:string;onBack:()=>void;onChange:()=>void;onOpenRecords?:(date:string)=>void}){
 const [metricsOpen,setMetricsOpen]=useState(false);const metricsTrigger=useRef<HTMLButtonElement>(null);
 const [session,setSession]=useState<Session|null>(null),[analysis,setAnalysis]=useState<Analysis|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [videoUrl,setVideoUrl]=useState(''),[referenceId,setReferenceId]=useState<string|null>(null),[referenceKind,setReferenceKind]=useState<LinkedKind|null>(null),[reload,setReload]=useState(0);
 const [compareKind,setCompareKind]=useState<'all'|'session'|'reference'>('all');
 const [aspect,setAspect]=useState(1),[selectedRep,setSelectedRep]=useState<number|null>(null),[compareOpen,setCompareOpen]=useState(false),[focusPending,setFocusPending]=useState(false);
 const [confirmDelete,setConfirmDelete]=useState(false),[selection,setSelection]=useState<PersonSelection|null>(null);
 // FR-THEME-02 (12-06 integration test): the delete confirm takes focus on 돌아가기, Escape closes it, Tab stays inside, and
 // closing gives focus back to 기록 삭제.
 const deleteTrigger=useRef<HTMLButtonElement>(null),deleteCancel=useRef<HTMLButtonElement>(null),deleteWasOpen=useRef(false);
 useEffect(()=>{if(confirmDelete){deleteWasOpen.current=true;deleteCancel.current?.focus();}else if(deleteWasOpen.current){deleteWasOpen.current=false;deleteTrigger.current?.focus();}},[confirmDelete]);
 function deleteKeys(e:{key:string;shiftKey:boolean;currentTarget:HTMLDivElement;preventDefault():void;stopPropagation():void}){
  if(e.key==='Escape'){e.stopPropagation();setConfirmDelete(false);return;}
  if(e.key!=='Tab')return;
  const items=[...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')];if(!items.length)return;
  const first=items[0],last=items[items.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
 }
 const heldUrl=useRef<HeldUrl|null>(null),focused=useRef('');
 const [userEl,setUserEl]=useState<HTMLVideoElement|null>(null);
 useEffect(()=>{let alive=true;let timer:ReturnType<typeof setTimeout>;const load=async()=>{try{const r=await api<{session:Session;analysis:Analysis|null;video_url:string;reference_id:string|null;reference_kind?:LinkedKind|null;selection?:PersonSelection|null}>(`/sessions/${id}`);if(!alive)return;setSession(r.session);setSelection(r.selection??null);setAnalysis(r.analysis);heldUrl.current=holdMediaUrl(heldUrl.current,id,r.video_url);setVideoUrl(heldUrl.current.url);setReferenceId(r.reference_id);setReferenceKind(r.reference_kind??null);setError('');if(r.session.status==='queued'||r.session.status==='processing')timer=setTimeout(load,1700);else {/* completed/failed/cancelled, or needs_selection: waits for the owner's choice, so no fast polling */onChange();timer=setTimeout(load,600000);}}catch(e){if(!alive)return;setError((e as Error).message);if((e as {status?:number}).status===404){setSession(null);setAnalysis(null);setVideoUrl('');heldUrl.current=null;return;}timer=setTimeout(load,5000);}};load();return()=>{alive=false;clearTimeout(timer);};},[id,onChange,reload]);
 // Paired upload (내 영상 + 기준 영상): the linked record's progress. While it is still queued/processing the processing screen
 // stays up after my own analysis ends, so both results appear together (2026-11-30). failed/cancelled/needs_selection
 // open the report, which handles them. "내 결과 먼저 보기" (skipWait) opens the report without waiting.
 const [linkedRef,setLinkedRef]=useState<{record:Reference;video_url:string}|null>(null),[skipWait,setSkipWait]=useState(false);
 const plateSession=!!session?.plate_options;
 useEffect(()=>{setLinkedRef(null);if(!referenceId||!plateSession)return;let alive=true;let timer:ReturnType<typeof setTimeout>;
  const load=async()=>{try{const d=await api<{record:Reference;video_url:string}>(`/sessions/${id}/reference-detail`);if(!alive)return;setLinkedRef(d);if(d.record.status==='queued'||d.record.status==='processing')timer=setTimeout(load,2500);}catch{if(alive)timer=setTimeout(load,5000);}};
  void load();return()=>{alive=false;clearTimeout(timer);};},[id,referenceId,plateSession]);
 // ?focus=compare: once this session's data is on screen (first load per id, client-side pushState included) and again on back/forward.
 const ready=!!session&&session.id===id;
 // The comparison may still be a closed card: open it first, then focus its heading once it is on screen.
 useEffect(()=>{if(!ready||focused.current===id)return;focused.current=id;if(!wantsCompare(id))return;setCompareOpen(true);setFocusPending(true);},[ready,id]);
 useEffect(()=>{const pop=()=>{if(wantsCompare(id)){setCompareOpen(true);setFocusPending(true);}};window.addEventListener('popstate',pop);return()=>window.removeEventListener('popstate',pop);},[id]);
 useEffect(()=>{if(!focusPending)return;const raf=requestAnimationFrame(()=>{if(focusCompare())setFocusPending(false);});return()=>cancelAnimationFrame(raf);});
 const playback=usePlayback(userEl,analysis?.duration_seconds||0,analysis?.fps),time=playback.time;
 useSmoothing();  // re-read the frame when 흔들림 보정 is switched while paused
 const frame=analysis?nearestFrame(analysis.frames,time):null;
 const reps=analysis?.repetitions??NO_REPS,currentIndex=reps.findIndex(r=>time>=r.start&&time<=r.end);
 const summaries=useMemo(()=>analysis?repSummaries(analysis.exercise,analysis.repetitions,analysis.frames):[],[analysis]);
 const chooseRep=(index:number)=>{setSelectedRep(index);const rep=reps[index];if(rep)playback.seek(rep.start);};
 const playRep=(index:number,loop:boolean)=>{const rep=reps[index];if(!rep)return;setSelectedRep(index);void playback.playSegment({index,start:rep.start,end:rep.end,loop});};
 // Once a linked record has opened the comparison it stays open, so unlinking or deleting that record inside it (the next
 // poll then returns no reference) does not unmount the workspace mid-use. ResultViewer is keyed by id, so this never carries over.
 if(referenceId&&!compareOpen)setCompareOpen(true);
 const openCompare=()=>{setCompareOpen(true);setFocusPending(true);};
 /** A failed 종목 자동 인식 (or a wrong pick): analyse again with the exercise the owner chooses. */
 async function chooseExercise(exercise:Exercise){setBusy(true);setError('');try{const r=await api<{session:Session}>(`/sessions/${id}/exercise`,{method:'POST',body:JSON.stringify({exercise})});setSession(r.session);setAnalysis(null);setReload(n=>n+1);onChange();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function action(kind:'retry'|'cancel'|'delete'){setBusy(true);setError('');try{if(kind==='delete'){await api(`/sessions/${id}`,{method:'DELETE'});onChange();onBack();}else{const r=await api<{session:Session}>(`/sessions/${id}/${kind}`,{method:'POST'});setSession(r.session);if(kind==='retry'){setAnalysis(null);setReload(n=>n+1);}onChange();}}catch(e){setError((e as Error).message);}finally{setBusy(false);setConfirmDelete(false);}}
 if(!session)return <section className="panel loading-panel">{error?<><TriangleAlert size={28}/><h3>분석 정보를 불러오지 못했어요</h3><p>{error}</p><button className="button button-light" onClick={onBack}>돌아가기</button></>:<><Loader2 size={28} className="spin"/><p>운동 기록을 불러오고 있어요.</p></>}</section>;
 const mineWorking=session.status==='queued'||session.status==='processing',choosing=session.status==='needs_selection';
 const refWorking=!!analysis?.plate&&!skipWait&&(linkedRef?.record.status==='queued'||linkedRef?.record.status==='processing');
 const working=mineWorking||refWorking;
 return <div className="result-page"><div className="result-top"><button className="text-button back-link" onClick={onBack}><ArrowLeft size={17}/>운동 기록</button><div className="result-actions">{!choosing&&<button type="button" className="button button-light button-sm" onClick={openCompare}><GitCompareArrows size={15} aria-hidden="true"/>{referenceId?'기준 영상 비교 보기':'기준 영상과 비교'}</button>}{analysis&&<a className="button button-light button-sm" href={`/api/export/${id}`} download><Download size={15}/>결과 내보내기</a>}<button type="button" className="button button-light button-sm danger-text" ref={deleteTrigger} onClick={()=>setConfirmDelete(true)}><Trash2 size={15} aria-hidden="true"/>기록 삭제</button></div></div>
 <div className="result-title"><div><span className="eyebrow">{exerciseName(session.exercise)} <span> / </span>{session.input_type==='webcam'?'웹캠':'업로드 영상'}</span><h1>{session.title||exerciseName(session.exercise)}</h1><p>{formatDate(session.created_at)} · {formatTime(session.duration_seconds)} · {session.filename}</p>{seoulDate(session.created_at)&&<p className="cmp-record-link"><CalendarDays size={15} aria-hidden="true"/>{session.status==='completed'?<span>이 분석은 운동 기록에 자동으로 저장돼요.</span>:working||choosing?<span>분석이 끝나면 운동 기록에 자동으로 저장돼요.</span>:null}<a href={`?view=records&date=${seoulDate(session.created_at)}`} onClick={e=>{if(!onOpenRecords||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();onOpenRecords(seoulDate(session.created_at));}}>{shortDate(session.created_at)} 운동 기록 보기</a></p>}</div><span className={`status-pill ${session.status}`}><i/>{statusName(session.status)}</span></div>
 {error&&<div className="notice error"><TriangleAlert size={17}/>{error}</div>}
 {choosing&&<PersonPicker kind="session" id={id} videoUrl={videoUrl} selection={selection} onChosen={stale=>{if(!stale)setSession(s=>s&&{...s,status:'queued',progress:0,stage:''});onChange();setReload(n=>n+1);}} onCancel={()=>action('cancel')}/>}
 
 {working&&(session.plate_options?<PlateProcessing session={session} videoUrl={videoUrl} reference={linkedRef} mineDone={!mineWorking} busy={busy} onCancel={()=>action('cancel')} onSkip={()=>setSkipWait(true)}/>:<ProcessingPanel session={session} busy={busy} onCancel={()=>action('cancel')}/>)}
 {(session.status==='failed'||session.status==='cancelled')&&<section className="panel failed-panel"><TriangleAlert size={30}/><div><h3>{session.status==='failed'?'분석을 완료하지 못했어요':'분석을 취소했어요'}</h3><p>{session.error||'원본 영상으로 분석을 다시 시작할 수 있습니다.'}</p></div><button className="button button-dark" disabled={busy} onClick={()=>action('retry')}><RefreshCw size={16}/>다시 분석</button>{session.exercise==='auto'&&<div className="exercise-options" role="group" aria-label="종목을 골라 다시 분석">{EXERCISES.map(e=><button key={e.id} className="exercise-option" disabled={busy} onClick={()=>void chooseExercise(e.id)}><strong>{e.name}(으)로 분석</strong></button>)}</div>}</section>}
 {analysis?.plate&&!refWorking&&<PlateReport key={`${session.id}-${analysis.plate.options.plate_mm}`} session={session} analysis={analysis} videoUrl={videoUrl} initialReferenceId={referenceId} onReanalyzed={s=>{setSession(s);setAnalysis(null);setReload(n=>n+1);onChange();}}/>}
 {analysis&&!analysis.plate&&<ResultSummary analysis={analysis} phase={frame?.phase}/>}
 {analysis&&!analysis.plate&&<><div className="rep-first"><label>살펴볼 반복<select aria-label="살펴볼 반복" value={selectedRep??''} onChange={e=>{if(e.target.value===''){setSelectedRep(null);playback.stopSegment();}else chooseRep(Number(e.target.value));}}><option value="">전체 세트 · {reps.length}회 검출</option>{reps.map((r,i)=><option value={i} key={i}>{i+1}회 · {formatTime(r.start)}–{formatTime(r.end)}</option>)}</select></label>{selectedRep!==null&&<button className="cmp-btn" onClick={()=>playRep(selectedRep,true)}>선택 반복 재생</button>}<HelpLink section="result"/><button ref={metricsTrigger} className="cmp-btn metric-toggle" aria-expanded={metricsOpen} aria-controls="result-inspector" onClick={()=>{setMetricsOpen(v=>!v);if(!metricsOpen&&innerWidth>760)requestAnimationFrame(()=>document.querySelector('.result-review')?.scrollIntoView({block:'start',behavior:'instant'}));}}>관절 지표 {metricsOpen?'닫기':'열기'}</button></div><div className={`result-review${metricsOpen?' inspector-open':''}`}><div className="player-grid"><AnalysisPlayer analysis={analysis} videoUrl={videoUrl} frame={frame} bind={setUserEl} element={userEl} playback={playback} onAspect={setAspect}/></div><aside id="result-inspector" className="result-inspector" aria-label="관절 지표 패널" hidden={!metricsOpen} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setMetricsOpen(false);metricsTrigger.current?.focus();}}}><header><h2>관절 지표</h2><button className="icon-button" aria-label="관절 지표 패널 닫기" onClick={()=>{setMetricsOpen(false);metricsTrigger.current?.focus();}}><X size={20}/></button></header><div className="inspector-body"><section className="result-angle-panel"><h3>지금 순간의 관절 지표</h3><JointMetrics frame={frame} aspect={aspect} exercise={analysis.exercise} collapsible/></section><ViewMetrics analysis={analysis} frame={frame} aspect={aspect}/></div></aside></div>
 <section className="compare-entry panel"><div><span className="eyebrow">다음 동작과 비교</span><h2>무엇과 비교할까요?</h2><p>내 기록 또는 전문가 영상을 바로 선택하세요.</p></div><div className="compare-entry-actions"><button type="button" className={`cmp-btn ${compareKind==='session'?'primary':''}`} onClick={()=>{setCompareKind('session');openCompare();}}>내 과거 기록과 비교</button><button type="button" className={`cmp-btn ${compareKind==='reference'?'primary':''}`} onClick={()=>{setCompareKind('reference');openCompare();}}>전문가 영상과 비교</button><a className="cmp-btn" href="?view=progress">이전·이후 영상 새로 고르기</a></div></section>
 {(compareOpen||referenceId)&&<ComparisonWorkspace session={session} analysis={analysis} videoUrl={videoUrl} initialReferenceId={referenceId} initialReferenceKind={referenceKind} targetMode={compareKind}/>}

 <AngleTimeline exercise={analysis.exercise} frames={analysis.frames} reps={analysis.repetitions} duration={analysis.duration_seconds} time={time} selectedRep={selectedRep} onSeek={playback.seek}/>
 <RepCards exercise={analysis.exercise} reps={selectedRep===null?summaries:summaries.filter(r=>r.index===selectedRep)} current={currentIndex} selected={selectedRep} segment={playback.segment} onSelect={chooseRep} onPlay={playRep} onStop={playback.stopSegment}/>
 <section className="panel feedback-panel"><span className="eyebrow">관찰</span><h2>이번 운동에서 확인할 점</h2>{analysis.feedback.length?analysis.feedback.map((item,i)=><div className="feedback-item" key={i}><span>{String(i+1).padStart(2,'0')}</span><p>{item}</p></div>):<p className="muted">추가 피드백이 없습니다.</p>}<p className="micro-copy">영상에서 추정한 관절과 운동 규칙을 바탕으로 한 참고 정보입니다.</p></section></>}
 {analysis&&<details className="analysis-provenance"><summary>분석 정보</summary><p>분석 엔진 {analysis.engine} · 모델 {analysis.model_version} · 규칙 {analysis.rules_version} · {analysis.fps} FPS{analysis.analyzed_on?.where==='local-helper'?` · 내 PC 분석 도우미(${analysis.analyzed_on.providers.join('·')||'장치 정보 없음'})`:OFFLINE?' · 이 PC(오프라인판)':' · 분석 서버'}</p></details>}
 {confirmDelete&&<div className="modal-backdrop" onClick={()=>setConfirmDelete(false)}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="delete-title" onClick={e=>e.stopPropagation()} onKeyDown={deleteKeys}><button className="icon-button modal-close" aria-label="닫기" onClick={()=>setConfirmDelete(false)}><X size={19}/></button><Trash2 size={28}/><h2 id="delete-title">이 분석 기록을 삭제할까요?</h2><p>저장된 영상과 분석 결과가 함께 삭제됩니다. 이 분석으로 자동 저장된 그날의 운동 기록(입력한 무게·메모 포함)도 함께 삭제돼요. 직접 입력한 운동 기록은 남아요.</p><div className="modal-actions"><button ref={deleteCancel} className="button button-light" onClick={()=>setConfirmDelete(false)}>돌아가기</button><button className="button button-danger" disabled={busy} onClick={()=>action('delete')}>{busy?'삭제 중':'분석 기록 삭제'}</button></div></div></div>}
 </div>;
}

/** Top of the result: measured numbers only (no form score) and, when the analyser flagged something about this video
 * (unstable tracking, occlusion, no complete rep, partial reps), its first two notes. The full list stays in MOVEMENT NOTES. */
function ResultSummary({analysis,phase}:{analysis:Analysis;phase?:string}){
 const fallback=analysis.count_source==='joint'?analysis.plate_fallback:undefined;
 const avg=averageRepSeconds(analysis.repetitions),level=trackingLevel(analysis.valid_frame_ratio),notes=keyNotes(fallback?analysis.feedback.slice(1):analysis.feedback);
 const copy=fallback?fallbackCopy(fallback,analysis.plate_association?.message):null;
 return <>{fallback&&copy&&<div className="result-insight result-fallback" role="note"><TriangleAlert size={18} aria-hidden="true"/><div><strong>{copy.title}</strong>
  <p>{copy.text}</p>
  {jointFallbackNote(analysis.exercise)&&<p>{jointFallbackNote(analysis.exercise)}</p>}</div></div>}
  <div className="result-metrics" role="group" aria-label="분석 요약"><div><span><Repeat2 size={16}/>{fallback?'완료한 반복 (관절 기준)':'완료한 반복'}</span><strong>{analysis.rep_count}<small>회</small></strong></div>
  <div><span><Clock3 size={16}/>평균 반복 시간</span><strong>{avg!==null?<>{avg.toFixed(1)}<small>초</small></>:'—'}</strong></div>
  <div><span><Check size={16}/>관절 검출 비율</span><strong>{safePercent(analysis.valid_frame_ratio)}</strong><em className={`metric-note ${level.tone}`}>{level.label} · 자세 점수 아님</em></div>
  <div><span><Layers3 size={16}/>현재 운동 단계</span><strong className="phase-metric">{phaseLabel(phase||'ready')}</strong></div></div>
  {notes.length>0&&<div className="result-insight" role="note"><TriangleAlert size={18} aria-hidden="true"/><div><strong>이 영상에서 확인할 점</strong><ul>{notes.slice(0,2).map((m,i)=><li key={i}>{m}</li>)}</ul></div></div>}</>;
}
