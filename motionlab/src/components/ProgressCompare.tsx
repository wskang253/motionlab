'use client';
import {PageHeader} from './ui/PageHeader';
import {VIDEO_ACCEPT,videoFileError} from '../lib/uploadLimits';
import {useEffect,useRef,useState} from 'react';
import {api,holdMediaUrl,upload,type HeldUrl} from '../lib/client';
import {EXERCISES,statusName,type Analysis,type Exercise,type PersonSelection,type Session} from '../lib/types';
import {PlateReport} from './plate/PlateReport';
import {PlateFields,DEFAULT_PLATE,validPlate} from './plate/PlateFields';
import {ComparisonWorkspace} from './ComparisonWorkspace';
import {PersonPicker} from './PersonPicker';
import {sessionOptionLabel} from './compare/reference';
type Detail={session:Session;analysis:Analysis|null;video_url:string;selection?:PersonSelection|null};
function SourceCard({label,exercise,sessions,id,onPick,onReady,onRefresh,exclude}:{label:string;exercise:Exercise;sessions:Session[];id:string|null;onPick:(id:string|null)=>void;onReady:(d:Detail|null)=>void;onRefresh:()=>void;exclude:string|null}){
 const [source,setSource]=useState<'record'|'upload'>('record'),[detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState(''),[progress,setProgress]=useState<number|null>(null),[reload,setReload]=useState(0);
 const [plateOptions,setPlateOptions]=useState({...DEFAULT_PLATE});
 const abort=useRef<(()=>void)|null>(null),held=useRef<HeldUrl|null>(null),ready=useRef(onReady);ready.current=onReady;
 useEffect(()=>()=>abort.current?.(),[]);
 useEffect(()=>{let alive=true;let timer:ReturnType<typeof setTimeout>;setDetail(null);ready.current(null);setError('');held.current=null;
  if(!id)return;
  const load=async()=>{try{const d=await api<Detail>(`/sessions/${id}`);if(!alive)return;held.current=holdMediaUrl(held.current,id,d.video_url);d.video_url=held.current.url;setDetail(d);ready.current(d);setError('');if(['queued','processing'].includes(d.session.status))timer=setTimeout(load,1800);else timer=setTimeout(load,600000);}catch(e){if(alive){setError((e as Error).message);timer=setTimeout(load,5000);}}};void load();return()=>{alive=false;clearTimeout(timer);};
 },[id,reload]);
 async function add(file?:File){if(!file||!validPlate(plateOptions))return;{const problem=videoFileError(file);if(problem){setError(problem);return;}}setProgress(0);setError('');try{const form=new FormData();form.append('file',file);form.append('plate_options',JSON.stringify(plateOptions));form.append('exercise',exercise);form.append('title',`${label} · ${file.name.replace(/\.[^.]+$/,'')}`);const task=upload<{session:Session}>('/sessions/upload',form,setProgress);abort.current=task.abort;const d=await task.promise;onPick(d.session.id);onRefresh();}catch(e){setError((e as Error).message);}finally{setProgress(null);abort.current=null;}}
 async function retry(){if(!id)return;try{await api(`/sessions/${id}/retry`,{method:'POST'});setReload(n=>n+1);}catch(e){setError((e as Error).message);}}
 return <section className="panel progress-source"><h2>{label}</h2><div className="cmp-seg" role="group" aria-label={`${label} 가져오는 방식`}><button type="button" aria-pressed={source==='record'} className={source==='record'?'active':''} disabled={progress!==null} onClick={()=>setSource('record')}>내 기록에서 선택</button><button type="button" aria-pressed={source==='upload'} className={source==='upload'?'active':''} disabled={progress!==null} onClick={()=>setSource('upload')}>새 영상 업로드</button></div>
 {source==='record'?<label className="cmp-field"><span>{label} 기록</span><select aria-label={`${label} 기록`} value={id??''} disabled={progress!==null} onChange={e=>onPick(e.target.value||null)}><option value="">같은 종목의 내 기록 선택</option>{id&&!sessions.some(s=>s.id===id)&&<option value={id}>{detail?.session.title||'업로드한 기록'}</option>}{sessions.filter(s=>s.exercise===exercise&&s.id!==exclude).map(s=><option value={s.id} key={s.id}>{sessionOptionLabel(s)} · {statusName(s.status)}</option>)}</select></label>:<label className="progress-upload"><strong>{label} 파일 선택</strong><input type="file" accept={VIDEO_ACCEPT} disabled={progress!==null} onChange={e=>{void add(e.target.files?.[0]);e.target.value='';}}/><small>최대 180초 · 90MB · MP4/WebM</small></label>}
 {source==='upload'&&<PlateFields value={plateOptions} onChange={setPlateOptions} label={label} disabled={progress!==null}/>}
 {progress!==null&&<div role="status">업로드 {progress}% <button type="button" className="cmp-btn" onClick={()=>abort.current?.()}>취소</button></div>}
 {detail&&<><p><strong>{detail.session.title}</strong> · {statusName(detail.session.status)}</p>{detail.session.status==='needs_selection'?<PersonPicker compact kind="session" id={detail.session.id} selection={detail.selection??null} videoUrl={detail.video_url} onChosen={()=>setReload(n=>n+1)}/>:<video src={detail.video_url} controls playsInline preload="metadata" aria-label={`${label} 미리보기`}/>}<p>{detail.session.stage}</p>{['failed','cancelled'].includes(detail.session.status)&&<button type="button" className="cmp-btn" onClick={()=>void retry()}>이 영상 다시 분석</button>}</>}
 {error&&<p role="alert" className="notice error">{error}</p>}
 </section>;
}
export function ProgressCompare(){
 const [exercise,setExercise]=useState<Exercise>('squat'),[sessions,setSessions]=useState<Session[]>([]),[beforeId,setBeforeId]=useState<string|null>(null),[afterId,setAfterId]=useState<string|null>(null),[before,setBefore]=useState<Detail|null>(null),[after,setAfter]=useState<Detail|null>(null),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{let alive=true;api<{sessions:Session[]}>('/sessions').then(d=>{if(alive){setSessions(d.sessions);setError('');}}).catch(e=>{if(alive)setError((e as Error).message);});return()=>{alive=false;};},[reload]);
 const valid=!!before&&!!after&&before.session.id===beforeId&&after.session.id===afterId&&beforeId!==afterId&&before.session.exercise===exercise&&after.session.exercise===exercise&&before.session.status==='completed'&&after.session.status==='completed'&&!!before.analysis&&!!after.analysis;
 async function compare(){if(!valid||!afterId||!beforeId)return;setBusy(true);try{await api(`/sessions/${afterId}/reference`,{method:'POST',body:JSON.stringify({reference_id:beforeId})});setOpen(true);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <div className="progress-page"><PageHeader eyebrow="이전 · 이후" title={<>이전·이후 비교</>} description={<>이전과 이후의 내 운동을 반복별로 비교하세요. 두 영상은 기록에서 가져오거나 각각 새로 올릴 수 있어요.</>}/><div className="panel"><label className="cmp-field"><span>두 영상의 운동 종목</span><select aria-label="두 영상의 운동 종목" value={exercise} disabled={busy} onChange={e=>{setExercise(e.target.value as Exercise);setBeforeId(null);setAfterId(null);setBefore(null);setAfter(null);setOpen(false);}}>{EXERCISES.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label><p>같은 종목·촬영 방향으로 준비하세요. 비교를 시작하면 이후 기록의 비교 대상이 이전 기록으로 저장됩니다. 올린 영상은 운동 기록에도 남습니다.</p></div><div className="progress-pair" key={exercise}>
 <SourceCard label="이전 영상" exercise={exercise} sessions={sessions} id={beforeId} exclude={afterId} onPick={id=>{setBeforeId(id);setBefore(null);setOpen(false);}} onReady={setBefore} onRefresh={()=>setReload(n=>n+1)}/>
 <SourceCard label="이후 영상" exercise={exercise} sessions={sessions} id={afterId} exclude={beforeId} onPick={id=>{setAfterId(id);setAfter(null);setOpen(false);}} onReady={setAfter} onRefresh={()=>setReload(n=>n+1)}/>
 </div>{error&&<p role="alert" className="notice error">{error}<button type="button" className="cmp-btn" onClick={()=>setReload(n=>n+1)}>다시 불러오기</button></p>}<div className="progress-start"><button type="button" className="button button-dark" disabled={!valid||busy} onClick={()=>void compare()}>{busy?'두 기록 연결 중':'이전·이후 비교 시작'}</button><p>서로 다른 두 영상의 분석이 완료되면 시작할 수 있어요.</p></div>
 {open&&valid&&after&&before&&(after.analysis?.plate?<PlateReport key={`${afterId}-${beforeId}`} session={after.session} analysis={after.analysis} videoUrl={after.video_url} initialReferenceId={before.session.id}/>:<ComparisonWorkspace key={`${afterId}-${beforeId}`} session={after.session} analysis={after.analysis} videoUrl={after.video_url} initialReferenceId={before.session.id} initialReferenceKind="session" targetMode="session" comparisonLabels={{mine:'이후 영상',other:'이전 영상'}}/>)}
 </div>;
}
