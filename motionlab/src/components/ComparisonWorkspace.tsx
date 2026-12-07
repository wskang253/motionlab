'use client';
import {VIDEO_ACCEPT,videoFileError} from '../lib/uploadLimits';
import {ResponsiveSettings} from './ui/ResponsiveSettings';
import {Drawer} from './ui/Drawer';
import {HelpLink} from './ui/HelpLink';
import {useCallback,useEffect,useMemo,useRef,useState,type SyntheticEvent} from 'react';
import {Keyboard,Link2Off,Loader2,Plus,Trash2,TriangleAlert,X} from 'lucide-react';
import {api,holdMediaUrl,upload,type HeldUrl} from '../lib/client';
import {repetitionTime,startOffset,syncTime} from '../lib/comparison';
import {PRIMARY} from '../lib/dtw';
import {useTheme,useThemeTokens} from '../lib/theme';
import {decidedExercise,exerciseName,nearestFrame,statusName,type Analysis,type PersonSelection,type Reference,type Repetition,type Session} from '../lib/types';
import {PersonPicker} from './PersonPicker';
import {AngleCurves} from './compare/AngleCurves';
import {Pose3D,type PoseView} from './Pose3D';
import {DEFAULT_GUIDES,wristTrails3D} from '../lib/pose3dview';
import {PoseControls} from './result/PoseControls';
import {ViewMetrics} from './result/ViewMetrics';
import {CompareToolbar} from './compare/CompareToolbar';
import {OverlaySkeleton} from './compare/OverlaySkeleton';
import {PersonPanel} from './compare/PersonPanel';
import {JointMetrics} from './result/JointMetrics';
import {ManualAlign} from './compare/ManualAlign';
import {SummaryStrip} from './compare/SummaryStrip';
import {PlaybackBar} from './compare/PlaybackBar';
import {RepPairPicker} from './compare/RepPairPicker';
import {JOINTS,METHOD_TEXT,cellAspect,clampTo,meanTempoRatio,type MappedMethod,type Range,type SyncMethod,type ViewMode} from './compare/shared';
import {crossedExercise,linkedLabels,normalizeLinked,ownSessionOptions,sessionOptionLabel,type Linked,type LinkedKind} from './compare/reference';
import {SmoothingToggle,useSmoothing} from './ui/SmoothingToggle';

/** Linked record via /sessions/{id}/reference-detail; older backends (or a stale link) fall back to the record's own detail route. */
async function fetchLinked(sessionId:string,id:string,hint?:LinkedKind):Promise<Linked>{
 try{const data=normalizeLinked(await api(`/sessions/${sessionId}/reference-detail`));if(data&&data.id===id)return data;}catch{}
 let last:Error|null=null;
 for(const kind of (hint==='session'?['session','reference']:['reference','session']) as LinkedKind[]){try{const data=normalizeLinked(await api(`/${kind==='session'?'sessions':'references'}/${id}`),kind);if(data)return data;}catch(e){last=e as Error;}}
 throw last??new Error('비교 대상을 불러오지 못했습니다.');
}
const TOKENS=['--mine','--expert','--mine-ink','--expert-ink'],NO_REPS:Repetition[]=[];
const aspectOf=(el:HTMLVideoElement|null)=>el?.videoWidth&&el.videoHeight?el.videoWidth/el.videoHeight:1;
const knownAspect=(el:HTMLVideoElement|null)=>el?.videoWidth&&el.videoHeight?el.videoWidth/el.videoHeight:null;
const seekTarget=(el:HTMLVideoElement,time:number)=>Math.min(time,Math.max(0,(el.duration||0)-.02));
export function ComparisonWorkspace({session,analysis,videoUrl,initialReferenceId,initialReferenceKind=null,targetMode='all',comparisonLabels}:{session:Session;analysis:Analysis|null;videoUrl:string;initialReferenceId:string|null;initialReferenceKind?:LinkedKind|null;targetMode?:'all'|'session'|'reference';comparisonLabels?:{mine:string;other:string}}){
 const exercise=decidedExercise(session.exercise),primary=PRIMARY[exercise]??'knee';
 const [referenceId,setReferenceId]=useState<string|null>(initialReferenceId),[references,setReferences]=useState<Reference[]>([]),[sessions,setSessions]=useState<Session[]>([]),[offline,setOffline]=useState(false),[expert,setExpert]=useState<Linked|null>(null),[reload,setReload]=useState(0),[listReload,setListReload]=useState(0);
 const [poseGuides,setPoseGuides]=useState(DEFAULT_GUIDES),[wrist,setWrist]=useState(false),[overlayDimension,setOverlayDimension]=useState<'2d'|'3d'>('2d');
 const [pick,setPick]=useState<{id:string;selection:PersonSelection|null;video_url:string;error?:string}|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[uploading,setUploading]=useState(false),[uploadProgress,setUploadProgress]=useState(0),[confirmDelete,setConfirmDelete]=useState(false);
 const [mode,setMode]=useState<ViewMode>('split'),[style,setStyle]=useState<'stick'|'body'>('stick'),[view,setView]=useState<PoseView>('front'),[rotation,setRotation]=useState(0),[overlay,setOverlay]=useState(true),[guides,setGuides]=useState(true),[angles,setAngles]=useState(true),[mirror,setMirror]=useState(false);
 const [time,setTime]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1),[syncMethod,setSyncMethod]=useState<SyncMethod>('repetition'),[offset,setOffset]=useState(0),[metadata,setMetadata]=useState(0);
 // `linked` false: the other video stays where the user moved it (manual start-point alignment) instead of following mine.
 const [linked,setLinked]=useState(true),[expertClock,setExpertClock]=useState(0),[ghost,setGhost]=useState(.6),[alignNote,setAlignNote]=useState<{text:string;offset:number;ref:string|null}|null>(null);
 const [mineRep,setMineRep]=useState(0),[expertChoice,setExpertChoice]=useState<number|null>(null),[loop,setLoop]=useState(false);
 const [mineEl,setMineEl]=useState<HTMLVideoElement|null>(null),[expertEl,setExpertEl]=useState<HTMLVideoElement|null>(null);
 const input=useRef<HTMLInputElement>(null),abort=useRef<(()=>void)|null>(null),root=useRef<HTMLElement>(null),loopRef=useRef<Range|null>(null),keyRef=useRef<(e:KeyboardEvent)=>void>(()=>{});
 const targetRef=useRef(0),pollError=useRef(''),heldUrl=useRef<HeldUrl|null>(null),engaged=useRef(false),trashRef=useRef<HTMLButtonElement>(null),cancelRef=useRef<HTMLButtonElement>(null),selectRef=useRef<HTMLSelectElement>(null),confirmOpened=useRef(false),backendRef=useRef<string|null>(null);
 const bindMine=useCallback((el:HTMLVideoElement|null)=>setMineEl(el),[]),bindExpert=useCallback((el:HTMLVideoElement|null)=>setExpertEl(el),[]);
 const tokens=useThemeTokens(TOKENS),{theme}=useTheme();
 useEffect(()=>{setReferenceId(initialReferenceId);backendRef.current=initialReferenceId;},[session.id,initialReferenceId]);
 useEffect(()=>{let alive=true;api<{references:Reference[]}>('/references').then(r=>{if(alive){setReferences(r.references);setOffline(false);}}).catch(()=>{if(alive)setOffline(true);});
  api<{sessions:Session[]}>('/sessions').then(r=>{if(alive)setSessions(r.sessions);}).catch(()=>{});return()=>{alive=false;};},[reload,listReload]);
 const kindOf=(id:string|null):LinkedKind|undefined=>!id?undefined:expert?.id===id?expert.kind:sessions.some(s=>s.id===id)?'session':references.some(r=>r.id===id)?'reference':id===initialReferenceId&&initialReferenceKind?initialReferenceKind:undefined;
 const hintRef=useRef<LinkedKind|undefined>(undefined);hintRef.current=kindOf(referenceId);
 useEffect(()=>()=>abort.current?.(),[]);
 // Reference (expert) state belongs to one reference: reset only when the reference changes, not on a retry/refresh of the same one.
 useEffect(()=>{setExpert(null);setExpertChoice(null);setConfirmDelete(false);setLinked(true);heldUrl.current=null;},[referenceId]);
 // Manual alignment only exists in time-correction mode; leaving it re-links the other video.
 useEffect(()=>{if(syncMethod!=='time')setLinked(true);},[syncMethod]);
 useEffect(()=>{
  if(!referenceId)return;
  let alive=true;let timer:ReturnType<typeof setTimeout>;
  const read=async()=>{try{const data=await fetchLinked(session.id,referenceId,hintRef.current);if(!alive)return;
   if(pollError.current){const message=pollError.current;pollError.current='';setError(old=>old===message?'':old);}
   heldUrl.current=holdMediaUrl(heldUrl.current,data.id,data.video_url);const url=heldUrl.current.url;
   setExpert(url===data.video_url?data:{...data,video_url:url});const patch={status:data.status,stage:data.stage,progress:data.progress,title:data.title};
   if(data.kind==='reference')setReferences(old=>old.map(r=>r.id===data.id?{...r,...patch}:r));else setSessions(old=>old.map(s=>s.id===data.id?{...s,...patch,stage:data.stage??s.stage,progress:data.progress??s.progress,rep_count:data.rep_count??s.rep_count}:s));
   timer=setTimeout(read,['queued','processing'].includes(data.status)?1700:600000);}
   catch(e){if(alive){const message=(e as Error).message;pollError.current=message;setError(message);timer=setTimeout(read,5000);}}};read();return()=>{alive=false;clearTimeout(timer);};
 },[referenceId,reload,session.id]);
 // A linked video waiting for the exerciser choice: its own detail route carries the candidate boxes. Polling stays slow meanwhile
 // (read() above); after the choice a reload resumes the queued/processing polling.
 const choosing=expert?.status==='needs_selection'&&expert.id===referenceId?expert:null;
 useEffect(()=>{if(!choosing)return;let alive=true;const {id,kind}=choosing;
  api<{selection?:PersonSelection|null;video_url?:string}>(`/${kind==='session'?'sessions':'references'}/${id}`).then(r=>{if(alive)setPick({id,selection:r.selection??null,video_url:r.video_url??''});}).catch(e=>{if(alive)setPick({id,selection:null,video_url:'',error:(e as Error).message});});
  return()=>{alive=false;};},[choosing?.id,choosing?.kind,reload]);// eslint-disable-line react-hooks/exhaustive-deps
 // Space/arrow shortcuts with nothing focused apply only when the last pointer or focus interaction was inside the comparison.
 useEffect(()=>{const mark=(e:Event)=>{engaged.current=!!root.current&&e.target instanceof Node&&root.current.contains(e.target);};window.addEventListener('pointerdown',mark,true);window.addEventListener('focusin',mark,true);return()=>{window.removeEventListener('pointerdown',mark,true);window.removeEventListener('focusin',mark,true);};},[]);
 useEffect(()=>{if(confirmDelete){confirmOpened.current=true;cancelRef.current?.focus();}else if(confirmOpened.current){confirmOpened.current=false;(trashRef.current??selectRef.current)?.focus();}},[confirmDelete]);
 // ~15Hz UI clock; the loop check runs every animation frame so short phases do not overshoot.
 useEffect(()=>{if(!playing||!mineEl)return;let raf=0,last=0;const tick=(now:number)=>{const r=loopRef.current;if(r&&r.end-r.start>.05&&mineEl.currentTime>=r.end)mineEl.currentTime=r.start;if(now-last>65){setTime(mineEl.currentTime);last=now;}raf=requestAnimationFrame(tick);};raf=requestAnimationFrame(tick);return()=>cancelAnimationFrame(raf);},[playing,mineEl]);
 // A linked record analysed as another exercise is shown but never compared (its analysis is left out, the note explains).
 const crossed=expert&&expert.id===referenceId?crossedExercise(expert,session.exercise):null;
 const expertAnalysis=crossed?null:expert?.analysis??null,reps=analysis?.repetitions??NO_REPS,expertReps=expertAnalysis?.repetitions??NO_REPS;
 const mineIndex=reps.length?Math.min(mineRep,reps.length-1):-1;
 
 const best=null,auto=expertChoice===null||expertChoice>=expertReps.length,expertRep=auto?Math.min(Math.max(0,mineIndex),Math.max(0,expertReps.length-1)):expertChoice;
 // Pair matching uses ordinal repetition numbers; no DTW or phase labels.
 const mapped=syncMethod==='repetition'?repetitionTime(time,analysis,expertAnalysis,Math.max(0,mineIndex),expertRep,offset):syncTime(time,analysis,expertAnalysis,expertRep,false,offset),method=mapped.method as MappedMethod;
 const shownExpert=linked?mapped.time:expertClock,momentText=linked?METHOD_TEXT[method]:'연결 해제 · 직접 고른 순간';
 const mapTime=useCallback((t:number)=>expertAnalysis?(syncMethod==='repetition'?repetitionTime(t,analysis,expertAnalysis,Math.max(0,mineIndex),expertRep,offset):syncTime(t,analysis,expertAnalysis,expertRep,false,offset)).time:null,[analysis,expertAnalysis,expertRep,syncMethod,offset,mineIndex]);
 // A target that arrives while the expert video is still seeking is re-applied on 'seeked', so scrubbing never leaves a stale frame.
 // With a plain time offset the mapping is linear, so while playing the other video plays itself at the same speed and is only
 // corrected when it drifts more than 0.25 s (seeking it ~15 times a second stutters, especially over the tunnel). DTW/phase
 // mappings are non-linear and keep the seek-follow. Unlinked (manual alignment), the other video is left alone.
 const rawTime=time+offset,free=linked&&playing&&method==='time'&&rawTime>0&&rawTime<(expertAnalysis?.duration_seconds??0)-.05,followRef=useRef({linked,free});followRef.current={linked,free};
 useEffect(()=>{targetRef.current=mapped.time;if(!linked||!expertEl||expertEl.readyState<1)return;const target=seekTarget(expertEl,mapped.time);
  // play() on an ended video starts a seek to 0; assigning currentTime right after replaces it with the target.
  if(free){expertEl.playbackRate=speed;const wasEnded=expertEl.ended;if(expertEl.paused&&target<(expertEl.duration||0)-.05)void expertEl.play().catch(()=>{});if((wasEnded||!expertEl.seeking)&&Math.abs(expertEl.currentTime-target)>.25)expertEl.currentTime=target;return;}
  if(!expertEl.paused)expertEl.pause();
  if(!expertEl.seeking&&Math.abs(expertEl.currentTime-target)>.035)expertEl.currentTime=target;},[expertEl,mapped.time,metadata,linked,free,speed]);
 useEffect(()=>{if(!mineEl||!expertEl)return;const hold=()=>{if(followRef.current.free&&!expertEl.paused&&mineEl.readyState<3)expertEl.pause();};mineEl.addEventListener('waiting',hold);mineEl.addEventListener('stalled',hold);return()=>{mineEl.removeEventListener('waiting',hold);mineEl.removeEventListener('stalled',hold);};},[mineEl,expertEl]);
 useEffect(()=>{if(!expertEl)return;const settle=()=>{const f=followRef.current;if(!f.linked||f.free)return;const target=seekTarget(expertEl,targetRef.current);if(expertEl.readyState>=1&&Math.abs(expertEl.currentTime-target)>.035)expertEl.currentTime=target;};expertEl.addEventListener('seeked',settle);return()=>expertEl.removeEventListener('seeked',settle);},[expertEl]);
 useEffect(()=>{if(mineEl)mineEl.playbackRate=speed;},[speed,mineEl]);
 const rep=mineIndex>=0?reps[mineIndex]:null,expertRepObj=expertReps[expertRep]??null;
 const activeRange:Range|null=rep?{start:rep.start,end:rep.end}:null;
 const loopRange=loop?activeRange:null;
 useEffect(()=>{loopRef.current=loopRange;});
 // While not looping, the selected repetition follows the video clock.
 useEffect(()=>{if(loop)return;const i=reps.findIndex(r=>time>=r.start&&time<=r.end);if(i>=0&&i!==mineIndex){setMineRep(i);}},[time,loop,reps,mineIndex]);
 const duration=analysis?.duration_seconds||session.duration_seconds||0;
 const expertDuration=expert?.analysis?.duration_seconds||expert?.duration_seconds||60;
 const linkedKind=expert?.kind??hintRef.current,own=linkedKind==='session',originalLabels=linkedLabels(expert,session,hintRef.current),labels=comparisonLabels?{...originalLabels,name:comparisonLabels.other,short:comparisonLabels.other}:originalLabels,other=labels.short;
 const ownOptions=(targetMode==='reference'?[]:ownSessionOptions(sessions,session,referenceId)),refOptions=targetMode==='session'?[]:references.filter(r=>r.exercise===session.exercise),listed=!referenceId||ownOptions.some(s=>s.id===referenceId)||refOptions.some(r=>r.id===referenceId);
 useSmoothing();  // re-read the frame when 흔들림 보정 is switched while paused
 const mineFrame=analysis?nearestFrame(analysis.frames,time):null,expertFrame=expertAnalysis?nearestFrame(expertAnalysis.frames,shownExpert):null;
 function seekRaw(value:number){const next=clampTo(value,0,duration);if(mineEl)mineEl.currentTime=next;setTime(next);}
 /** User seeks outside the active phase/rep end the phase loop instead of being snapped back. */
 function seek(value:number){if(activeRange&&(value<activeRange.start-.01||value>activeRange.end+.01)){setLoop(false);}seekRaw(value);}
 function step(direction:-1|1){if(mineEl&&!mineEl.paused)mineEl.pause();seek((mineEl?.currentTime??time)+direction/(analysis?.fps||10));}
 function chooseMine(index:number){const target=reps[index];if(!target)return;setMineRep(index);seekRaw(target.start);}
 /** Turning the loop on outside the selected range (e.g. between reps) starts from that range instead of jumping back later. */
 function toggleLoop(on:boolean){setLoop(on);if(on&&activeRange&&(time<activeRange.start-.01||time>activeRange.end+.01))seekRaw(activeRange.start);}
 /** Keyboard brackets move between complete repetitions. */
 function stepRepetition(direction:-1|1){chooseMine(mineIndex+direction);}
 async function togglePlay(){if(!mineEl)return;setError('');if(!mineEl.paused){mineEl.pause();return;}if(mineEl.ended)seek(loopRange?.start??0);try{await mineEl.play();}catch{setError('내 영상을 재생할 수 없습니다. 화면을 다시 열거나 영상 형식을 확인해 주세요.');}}
 function seekExpert(value:number){if(!expertEl)return;setLinked(false);setAlignNote(null);if(!expertEl.paused)expertEl.pause();const next=clampTo(value,0,expertEl.duration||expertDuration);expertEl.currentTime=next;setExpertClock(next);}
 function stepExpert(direction:-1|1){seekExpert((expertEl?.currentTime??expertClock)+direction/(expertAnalysis?.fps||10));}
 /** Make the two moments on screen the start point: switch to time correction with offset = other − mine, then follow again. */
 function alignHere(){const mineNow=mineEl?.currentTime??time,expertNow=expertEl?.currentTime??expertClock,o=startOffset(mineNow,expertNow,expertDuration,duration||mineEl?.duration||mineNow);
  setOffset(o);setSyncMethod('time');setLinked(true);setAlignNote({text:`시작점을 맞췄어요 · 내 ${mineNow.toFixed(1)}초 = ${other} ${expertNow.toFixed(1)}초 (${o>0?'+':''}${o.toFixed(2)}초 차이로 함께 재생)`,offset:o,ref:referenceId});}
 function unlink(on:boolean){setLinked(on);setAlignNote(null);if(!on&&expertEl){if(!expertEl.paused)expertEl.pause();setExpertClock(expertEl.currentTime);}}
 async function serverLink(id:string|null){await api(`/sessions/${session.id}/reference`,{method:'POST',body:JSON.stringify({reference_id:id})});backendRef.current=id;}
 /** Persist the selected expert video with this workout record. */
 async function link(id:string|null){
  await serverLink(id);
  setError('');setReferenceId(id);setOffset(0);}
 async function select(id:string){setBusy(true);setError('');try{await link(id||null);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const uploadBlock=offline?'분석 서버에 연결할 수 없어 기준 영상을 올릴 수 없어요. 서버 연결을 확인해 주세요.':'';
 function pickFile(){if(!uploadBlock)input.current?.click();}
 async function add(file?:File){if(!file||uploadBlock)return;{const problem=videoFileError(file);if(problem){setError(problem);return;}}setBusy(true);setUploading(true);setError('');setUploadProgress(0);try{const form=new FormData();form.append('file',file);form.append('exercise',session.exercise);form.append('title',file.name.replace(/\.[^.]+$/,''));const task=upload<{reference:Reference}>('/references',form,setUploadProgress);abort.current=task.abort;const result=await task.promise;abort.current=null;setUploading(false);setReferences(old=>[result.reference,...old]);await link(result.reference.id);}catch(e){setError((e as Error).message);setListReload(n=>n+1);}finally{setBusy(false);setUploading(false);abort.current=null;}}
 /** Delete/retry only touch uploaded reference videos; an own session record is only ever unlinked here. */
 async function referenceAction(action:'delete'|'retry'){if(!referenceId||own)return;setBusy(true);setConfirmDelete(false);try{await api(`/references/${referenceId}${action==='retry'?'/retry':''}`,{method:action==='delete'?'DELETE':'POST'});if(action==='delete'){setReferences(old=>old.filter(r=>r.id!==referenceId));if(backendRef.current===referenceId)backendRef.current=null;setReferenceId(null);}else setReload(n=>n+1);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 useEffect(()=>{keyRef.current=(e:KeyboardEvent)=>{
  if(e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey)return;const active=document.activeElement as HTMLElement|null;
  const inside=!!active&&!!root.current?.contains(active),idle=(!active||active===document.body)&&engaged.current;if(!inside&&!idle)return;
  // Range sliders keep their arrow keys and checkboxes their Space; everything else typed into fields is left alone.
  const kind=active?.tagName==='INPUT'?(active as HTMLInputElement).type:'',range=kind==='range',check=kind==='checkbox';
  if(active&&((active.tagName==='INPUT'&&!range&&!check)||/^(SELECT|TEXTAREA)$/.test(active.tagName)||active.isContentEditable))return;
  if(e.key===' '){if(check||(active&&/^(BUTTON|A|SUMMARY)$/.test(active.tagName)))return;e.preventDefault();if(!e.repeat)void togglePlay();}
  else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){if(range)return;e.preventDefault();step(e.key==='ArrowLeft'?-1:1);}
  else if(e.key==='['||e.key===']'){e.preventDefault();stepRepetition(e.key==='['?-1:1);}
 };});
 useEffect(()=>{const handle=(e:KeyboardEvent)=>keyRef.current(e);window.addEventListener('keydown',handle);return()=>window.removeEventListener('keydown',handle);},[]);
 const fallback=syncMethod==='repetition'&&method==='time';
 const announce=uploading?`기준 영상 올리는 중 ${Math.floor(uploadProgress/25)*25}%`:busy?'처리 중':expert&&['queued','processing'].includes(expert.status)?`${other} 영상 분석 중 · ${expert.stage||statusName(expert.status)}`:'';
 const working=expert&&['queued','processing'].includes(expert.status);
 const expertNote=method==='dtw'?'DTW 대응 순간':method==='phase'?'같은 단계 비율':method==='repetition'?'같은 반복 비율':method==='hold'?'반복 사이 · 멈춤':method==='time'&&referenceId?(offset?`시간 ${offset>0?'+':''}${offset.toFixed(1)}초`:'같은 영상 시간'):undefined;
 const mineVideo={onLoadedMetadata:(e:SyntheticEvent<HTMLVideoElement>)=>{setMetadata(n=>n+1);e.currentTarget.playbackRate=speed;e.currentTarget.currentTime=time;if(playing)void e.currentTarget.play().catch(()=>setPlaying(false));setMetadata(n=>n+1);},onTimeUpdate:(e:SyntheticEvent<HTMLVideoElement>)=>setTime(e.currentTarget.currentTime),onPlay:()=>setPlaying(true),onPause:()=>setPlaying(false),
  onEnded:(e:SyntheticEvent<HTMLVideoElement>)=>{const r=loopRef.current;if(r){e.currentTarget.currentTime=r.start;void e.currentTarget.play().catch(()=>setPlaying(false));}else setPlaying(false);},onError:()=>setError('내 운동 영상을 재생할 수 없습니다. 다시 열거나 MP4 H.264 파일을 사용해 주세요.')};
 // The other video's own clock is only needed while it is unlinked; following it at 15 Hz would double the renders.
 const ownClock=(e:SyntheticEvent<HTMLVideoElement>)=>{if(!followRef.current.linked)setExpertClock(e.currentTarget.currentTime);};
 const expertVideo={onLoadedMetadata:()=>setMetadata(n=>n+1),onTimeUpdate:ownClock,onSeeked:ownClock,onError:()=>setError(`${own?'비교할 내 기록':'기준 동작'} 영상을 재생할 수 없습니다. 다시 열거나 MP4 H.264 파일을 사용해 주세요.`)};
 const shared={mode,poseGuides,wrist,overlay2d:overlay,guides,style,view,rotation,onRotate:setRotation,busy,angles,exercise,aspect:cellAspect(knownAspect(mineEl),expert?.video_url?knownAspect(expertEl):null)};
 const tempo=expertAnalysis&&reps.length&&expertReps.length?meanTempoRatio(reps,expertReps):null;
 return <section ref={root} id="compare" data-section="compare" tabIndex={-1} className="panel compare-workspace cmp-root" aria-labelledby="compare-heading">
  <div className="cmp-heading"><div><span className="cmp-eyebrow">{own?'내 기록끼리':linkedKind?'내 영상 · 기준 영상':'비교'}</span><h2 id="compare-heading" tabIndex={-1}>{own?`이번 기록과 ${other} 비교`:linkedKind?'내 자세와 기준 자세 비교':'내 동작 비교하기'}</h2><HelpLink section="compare"/></div>{targetMode!=='session'&&<button type="button" className="cmp-btn" disabled={busy||!!uploadBlock} onClick={pickFile}>{busy?<Loader2 size={16} className="spin" aria-hidden="true"/>:<Plus size={16} aria-hidden="true"/>}기준 영상 {referenceId?'추가':'올리기'}</button>}<input ref={input} type="file" hidden aria-label="기준 영상 추가" accept={VIDEO_ACCEPT} onChange={e=>{add(e.target.files?.[0]);e.target.value='';}}/></div>
  <div className="cmp-reference"><label className="cmp-field grow"><span>비교 대상</span><select ref={selectRef} aria-label="비교 대상" value={referenceId||''} disabled={busy} onChange={e=>select(e.target.value)}><option value="">내 이전 기록이나 기준 영상을 선택하세요</option>
    {!listed&&<option value={referenceId!}>{expert?(own?labels.name:expert.title):'연결된 기록'}</option>}
    {ownOptions.length>0&&<optgroup label="내 운동 기록">{ownOptions.map(s=><option key={s.id} value={s.id}>{sessionOptionLabel(s)}</option>)}</optgroup>}
    {refOptions.length>0&&<optgroup label="기준 동작 영상">{refOptions.map(r=><option key={r.id} value={r.id}>{r.title} · {statusName(r.status)}</option>)}</optgroup>}</select></label>
   {own&&referenceId&&<button type="button" className="cmp-btn" disabled={busy} onClick={()=>select('')}><Link2Off size={16} aria-hidden="true"/>연결 해제</button>}
   {!own&&expert&&['failed','cancelled'].includes(expert.status)&&<button type="button" className="cmp-btn" disabled={busy} onClick={()=>referenceAction('retry')}>기준 영상 분석 재시도</button>}
   {referenceId&&!own&&(confirmDelete?<div className="cmp-confirm" role="alertdialog" aria-label="기준 영상 삭제 확인" aria-describedby="cmp-confirm-text" onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setConfirmDelete(false);}}}><span id="cmp-confirm-text">이 기준 영상과 분석 결과를 삭제할까요? 연결된 비교에서도 해제됩니다.</span><button type="button" className="cmp-btn danger" disabled={busy} onClick={()=>referenceAction('delete')}>삭제</button><button ref={cancelRef} type="button" className="cmp-btn" onClick={()=>setConfirmDelete(false)}>취소</button></div>:<button ref={trashRef} type="button" className="cmp-icon danger" aria-label="기준 영상 삭제" disabled={busy} onClick={()=>setConfirmDelete(true)}><Trash2 size={17}/></button>)}</div>
  
  <span className="cmp-sr" aria-live="polite">{announce}</span>
  <div className="cmp-status">{uploading?<span className="cmp-upload"><Loader2 size={15} className="spin" aria-hidden="true"/>기준 영상 올리는 중 {uploadProgress}%<i className="cmp-upload-bar" role="progressbar" aria-label="기준 영상 업로드 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress}><b style={{width:`${uploadProgress}%`}}/></i><button type="button" className="cmp-link" onClick={()=>abort.current?.()}><X size={14} aria-hidden="true"/>업로드 취소</button></span>:busy?<span><Loader2 size={15} className="spin" aria-hidden="true"/>처리 중</span>:working?<span><Loader2 size={15} className="spin" aria-hidden="true"/>{other} 영상 분석 중 · {expert?.stage||statusName(expert!.status)}{expert?.progress?` ${Math.round(expert.progress)}%`:''}</span>:null}</div>
  {choosing&&<div className="cmp-pick">{pick?.id===choosing.id&&!pick.error?<PersonPicker compact kind={choosing.kind} id={choosing.id} videoUrl={pick.video_url} selection={pick.selection} onChosen={stale=>{setPick(null);if(!stale)setExpert(e=>e&&e.id===choosing.id?{...e,status:'queued'}:e);setReload(n=>n+1);}}/>:pick?.id===choosing.id?<div className="cmp-error" role="alert"><TriangleAlert size={17} aria-hidden="true"/><span>{own?'비교할 내 기록':'기준 영상'}의 사람 후보를 불러오지 못했어요. {pick.error}</span><button type="button" className="cmp-link" onClick={()=>{setPick(null);setReload(n=>n+1);}}>다시 불러오기</button></div>:<span className="cmp-pick-loading"><Loader2 size={15} className="spin" aria-hidden="true"/>{own?'비교할 내 기록':'기준 영상'}에 여러 사람이 보여요. 사람 후보를 불러오는 중</span>}</div>}
  {crossed&&<div className="cmp-error" role="status"><TriangleAlert size={17} aria-hidden="true"/><span>연결한 기록은 {exerciseName(crossed)}, 이 기록은 {exerciseName(session.exercise)}(으)로 분석돼 종목이 달라 비교하지 않아요. 다른 비교 대상을 고르거나 종목을 바꿔 다시 분석해 주세요.</span></div>}
  {error&&<div className="cmp-error" role="alert"><TriangleAlert size={17} aria-hidden="true"/><span>{error}</span><button type="button" className="cmp-icon" aria-label="오류 메시지 닫기" onClick={()=>setError('')}><X size={15}/></button></div>}
  <CompareToolbar mode={mode} onMode={setMode} sync={syncMethod} onSync={setSyncMethod} method={method} fallback={fallback}>
   <PlaybackBar unlinked={!linked} playing={playing} disabled={!videoUrl} time={time} duration={duration} speed={speed} reps={reps} loopRange={loopRange} onToggle={()=>void togglePlay()} onStep={step} onSpeed={setSpeed} onSeek={seek}/>
  </CompareToolbar>
  {(reps.length>0||expertReps.length>0)&&<div className="cmp-selection"><RepPairPicker mineReps={reps} expertReps={expertReps} mineRep={Math.max(0,mineIndex)} expertRep={expertRep} auto={auto} best={best} onMine={chooseMine} onExpert={setExpertChoice} other={other}/><label className="cmp-chip-toggle"><input type="checkbox" checked={loop} onChange={e=>toggleLoop(e.target.checked)}/>선택한 반복 되풀이</label></div>}
  {expertAnalysis&&analysis&&<SummaryStrip mineReps={reps.length} referenceReps={expertReps.length} tempo={tempo} cost={null} pair={rep&&expertRepObj?`내 ${mineIndex+1}번째 ↔ ${other} ${expertRep+1}번째`:''} other={other}/>}
  {referenceId&&expert?.video_url&&expertAnalysis&&(syncMethod==='time'||method==='time')&&<ManualAlign other={other} linked={linked} note={alignNote&&alignNote.ref===referenceId&&alignNote.offset===offset?alignNote.text:''} mineTime={time} expertTime={shownExpert} expertDuration={expertDuration} step={1/(expertAnalysis?.fps||10)} repStart={expertRepObj?expertRepObj.start:null} onLink={unlink} onSeekExpert={seekExpert} onStepExpert={stepExpert} onAlign={alignHere}/>}
  {referenceId&&(syncMethod==='time'||method==='time')&&<div className="cmp-offset"><label htmlFor="cmp-offset">{other} 시간 보정 <strong>{offset>0?'+':''}{offset.toFixed(1)}초</strong></label><input id="cmp-offset" aria-label={`${other} 영상 시간 보정`} type="range" min={-(duration||expertDuration)} max={expertDuration} step={.1} value={offset} onChange={e=>setOffset(Number(e.target.value))}/><button type="button" className="cmp-link" onClick={()=>setOffset(0)}>초기화</button><p>{syncMethod==='time'?`${other} 영상이 내 영상보다 먼저 또는 나중에 시작하면 시간을 조절하세요.`:'반복이 검출되지 않았어요. 시간 보정을 선택해 시작점을 맞추세요.'}</p></div>}
  <div className="cmp-sheet-actions"><ResponsiveSettings title="표시 설정">  <div className="cmp-view-tools"><SmoothingToggle/><label className="cmp-chip-toggle"><input type="checkbox" checked={overlay} onChange={e=>setOverlay(e.target.checked)}/>2D 관절</label><label className="cmp-chip-toggle"><input type="checkbox" checked={angles} disabled={!overlay} onChange={e=>setAngles(e.target.checked)}/>각도 표시</label><label className="cmp-chip-toggle"><input type="checkbox" checked={guides} onChange={e=>setGuides(e.target.checked)}/>2D 어깨·골반·무릎 선</label>
   {!(mode==='3d'||mode==='split'||mode==='overlay'&&overlayDimension==='3d')&&<label className="cmp-chip-toggle"><input type="checkbox" checked={wrist} onChange={e=>setWrist(e.target.checked)}/>손목 경로</label>}<span className="cmp-tip keys"><Keyboard size={14} aria-hidden="true"/>Space 재생 · ←/→ 프레임 · [ ] 반복 이동</span></div>
  {(mode==='3d'||mode==='split'||mode==='overlay'&&overlayDimension==='3d')&&<PoseControls exercise={exercise} style={style} onStyle={setStyle} view={view} onView={v=>{setView(v);setRotation(0);}} guides={poseGuides} onGuides={setPoseGuides} wrist={wrist} onWrist={setWrist}/>}
</ResponsiveSettings></div>
  {mode==='overlay'&&<div className="cmp-seg" role="group" aria-label="겹쳐보기 차원"><button type="button" className={overlayDimension==='2d'?'active':''} aria-pressed={overlayDimension==='2d'} onClick={()=>setOverlayDimension('2d')}>2D 겹쳐보기</button><button type="button" className={overlayDimension==='3d'?'active':''} aria-pressed={overlayDimension==='3d'} onClick={()=>setOverlayDimension('3d')}>3D 겹쳐보기</button></div>}
  {mode==='overlay'&&overlayDimension==='3d'&&<><div className="overlay-3d-stage"><Pose3D exercise={exercise} style={style} points={mineFrame?.keypoints3d??[]} secondary={expertFrame?.keypoints3d??[]} basis={analysis?.frames.find(f=>f.keypoints3d?.length===17)?.keypoints3d} secondaryBasis={expertAnalysis?.frames.find(f=>f.keypoints3d?.length===17)?.keypoints3d} view={view} rotation={rotation} onRotate={setRotation} guides={poseGuides} opacity={ghost} mirror={mirror} trail={wrist&&analysis?wristTrails3D(analysis.frames,reps,time):undefined} secondaryTrail={wrist&&expertAnalysis?wristTrails3D(expertAnalysis.frames,expertReps,shownExpert):undefined}/>{(!mineFrame?.keypoints3d?.length||!expertFrame?.keypoints3d?.length)&&<p className="player-3d-gap">양쪽 모두 3D 좌표가 있는 순간에 겹쳐볼 수 있어요.</p>}</div><div className="overlay-controls"><label>비교 대상 투명도 <input aria-label="3D 비교 대상 투명도" type="range" min="0.1" max="0.85" step="0.05" value={ghost} onChange={e=>setGhost(Number(e.target.value))}/></label><label><input type="checkbox" checked={mirror} onChange={e=>setMirror(e.target.checked)}/>비교 대상 좌우 반전</label><small>내 골격 흰색 · 비교 대상 반투명</small></div></>}
  {mode==='overlay'&&overlayDimension==='2d'&&<OverlaySkeleton trails={wrist&&analysis&&expertAnalysis?{mine:analysis.frames,expert:expertAnalysis.frames,mineStart:rep?.start??time-2,expertStart:expertRepObj?.start??shownExpert-2,mineTime:time,expertTime:shownExpert}:undefined} opacity={ghost} onOpacity={setGhost} mineFrame={mineFrame} expertFrame={expertFrame} mineAspect={aspectOf(mineEl)} expertAspect={aspectOf(expertEl)} mirror={mirror} onMirror={setMirror} guides={guides} other={other} mineLabel="나" expertLabel={expert?`${other} · ${momentText}`:`${other} (영상 대기)`}/>}
  <div className={`cmp-pair mode-${mode}`}>
   <PersonPanel role="mine" name={comparisonLabels?.mine??"내 운동"} data={analysis} frame={mineFrame} url={videoUrl} element={mineEl} bind={bindMine} color={tokens['--mine']||undefined} color3d={(theme==='light'?tokens['--mine-ink']:tokens['--mine'])||undefined} state={session.status} stage={session.stage} progress={session.progress} time={time} videoProps={mineVideo} {...shared}/>
   <PersonPanel role="expert" name={labels.name} roleLabel={labels.role} pending={!!referenceId&&!expert} data={expertAnalysis} frame={expertFrame} url={expert?.video_url} element={expertEl} bind={bindExpert} color={tokens['--expert']||undefined} color3d={(theme==='light'?tokens['--expert-ink']:tokens['--expert'])||undefined} state={expert?.status} stage={expert?.stage} progress={expert?.progress} time={shownExpert} note={linked?expertNote:'연결 해제 · 따로 이동'} videoProps={expertVideo} onUpload={targetMode==='session'?undefined:pickFile} uploadNote={uploadBlock} onRetry={expert&&!own?()=>referenceAction('retry'):undefined} {...shared}/>
  </div>
  <Drawer title="관절 수치 · 차이 보기"><div className="cmp-analysis">
   {analysis&&<section className="cmp-metrics" aria-labelledby="cmp-metrics-title"><h3 id="cmp-metrics-title">이 순간의 관절 지표</h3>{expertAnalysis&&!linked&&<p className="jm-warn">연결 해제됨 · 각자 고른 순간의 차이</p>}<JointMetrics frame={mineFrame} aspect={aspectOf(mineEl)} exercise={exercise} other={expertAnalysis?{frame:expertFrame,aspect:aspectOf(expertEl),label:other}:null}/></section>}
   {analysis&&<ViewMetrics analysis={analysis} frame={mineFrame} aspect={aspectOf(mineEl)}/>}
   {expertAnalysis&&<ViewMetrics analysis={expertAnalysis} frame={expertFrame} aspect={aspectOf(expertEl)} label={other}/>}
   {analysis&&expertAnalysis&&rep&&<AngleCurves expertNow={linked?null:shownExpert} other={other} exercise={exercise} mineFrames={analysis.frames} expertFrames={expertAnalysis.frames} range={{start:rep.start,end:rep.end}} phases={[]} mapTime={mapTime} time={time} primary={primary} methodText={syncMethod==='repetition'?'반복 전체 비례':'시간 보정'} onSeek={seek}/>}
   {analysis&&expertAnalysis&&<details className="cmp-card cmp-angles-card"><summary><span>현재 순간의 2D 관절 각도 표</span><small>{linked?'위 관절 지표와 같은 순간':'각자 고른 순간'}</small></summary><div className="cmp-angles"><table><caption>현재 순간의 2D 관절 각도 <small>{other} 값: {momentText}</small></caption><thead><tr><th scope="col">관절</th><th scope="col" className="mine-ink">내 운동</th><th scope="col" className="expert-ink">{other}</th><th scope="col">차이</th></tr></thead><tbody>{JOINTS.map(({key,name})=>{const a=mineFrame?.angles[key],b=expertFrame?.angles[key];return <tr key={key} className={key===primary?'primary':''}><th scope="row">{name}{key===primary&&<small> 주요</small>}</th><td>{Number.isFinite(a)?`${a!.toFixed(1)}°`:'—'}</td><td>{Number.isFinite(b)?`${b!.toFixed(1)}°`:'—'}</td><td>{Number.isFinite(a)&&Number.isFinite(b)?`${Math.abs(a!-b!).toFixed(1)}°`:'—'}</td></tr>;})}</tbody></table>
    <HelpLink section="compare"/></div></details>}
  </div></Drawer>
 </section>;
}
