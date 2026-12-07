'use client';
/* Plate report: the teammate's template3 report (원판 추적 기반 세트 리포트) inside MotionLab.
 * Counting, depth, tempo and speed come from the plate model; the 2D/3D skeleton is MotionLab's RTMPose/VideoPose3D.
 * This component orchestrates state; data loading is in usePlateData, playback sync/shortcuts in usePlateFollow,
 * static sections in PlatePanels/PlateParts (memoised, so the playback clock re-renders only the stage).
 * Layout: video + charts on the left, a sticky rail (settings, numbered findings, AI explanation) on the right with a
 * draggable splitter (PlateSplitLayout), so explanations can be read while the video plays. */
import {memo,useCallback,useEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {Pause,Play} from 'lucide-react';
import {api,holdMediaUrl,upload,type HeldUrl} from '../../lib/client';
import {APP_PREVIEW} from '../../lib/build';
import {decidedExercise,exerciseName,nearestFrame,type Analysis,type Exercise,type Session,type Reference} from '../../lib/types';
import {plateFormat as fmt,plateAt,phaseAt,phaseName,mapReferenceTime,positionLabels,positionTime,POSITIONS,findingOrder,plateTrackingNotice,type PlateCard,type Position} from '../../lib/plate';
import {PoseCanvas} from '../PoseCanvas';
import {DEFAULT_GUIDES,type PoseView} from '../../lib/pose3dview';
import type {PlateView} from '../../lib/plate3d';
import {bodyScale,orientedWristTrails} from '../../lib/plate3d';
/** MEDIA_ERR_SRC_NOT_SUPPORTED: e.g. an MPEG-4 Part 2 (mp4v) file stored before the offline edition converted such uploads (2026-11-30). */
const UNPLAYABLE='이 영상은 브라우저가 재생할 수 없는 형식(예: MPEG-4 Part 2)이라 화면이 검게 보여요. 분석 결과는 그대로 볼 수 있고, 영상을 다시 올리면 재생 가능한 MP4로 바꿔 저장해요.';
import {PlateMannequin3D} from './PlateMannequin3D';
import {PlateHeightBox} from './PlateHeightBox';
import {PlateSplitLayout} from './PlateSplitLayout';
import {PoseControls} from '../result/PoseControls';
import {JointMetrics} from '../result/JointMetrics';
import {usePlayback} from '../result/usePlayback';
import {DEFAULT_PLATE,validPlate} from './PlateFields';
import {PlateAiFeedback} from './PlateAiFeedback';
import {PlateTimeline,PlateFindings,PlateHeightChart,PlateTempo,PlateRepTable,PlateVelocityBars,PlatePostureTable,PlateGeometry} from './PlateParts';
import {PlateHeader,PlateOverlay,PlateReferencePicker,PlateSettingsAside} from './PlatePanels';
import {useLinkedReference,usePlateReport,useReferenceChoices} from './usePlateData';
import {useLatest,usePlateShortcuts,useReferenceFollow} from './usePlateFollow';
import {useSmoothing} from '../ui/SmoothingToggle';

const PHASE_VAR={down:'var(--plate-down)',pause:'var(--plate-pause)',up:'var(--plate-up)',rest:'var(--muted)'};
const AiFeedback=memo(PlateAiFeedback);
const motion=():ScrollBehavior=>{try{return window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';}catch{return 'auto';}};
const scrollToStage=()=>document.getElementById('plate-stage')?.scrollIntoView({block:'start',behavior:motion()});
/** Bring a card into view inside the sticky rail only (never the page: the video must stay visible). No-op when stacked. */
const revealInRail=(no:number)=>{const el=document.getElementById(`plate-fc${no}`),rail=el?.closest<HTMLElement>('.plate-rail');if(!el||!rail||rail.scrollHeight<=rail.clientHeight+1)return;
 const a=el.getBoundingClientRect(),b=rail.getBoundingClientRect();if(a.top>=b.top&&a.bottom<=b.bottom)return;rail.scrollTo({top:rail.scrollTop+a.top-b.top-12,behavior:motion()});};
const SETTINGS_KEY='motionlab.plate.settingsOpen';

/** Video box sized to the video: as wide as the column allows, but never taller than --plate-vh (no black side bars). */
const vboxStyle=(w:number,h:number):CSSProperties=>({aspectRatio:`${w}/${h}`,maxWidth:`calc(var(--plate-vh) * ${w} / ${h})`});
export function PlateReport({session,analysis,videoUrl,initialReferenceId,onReanalyzed}:{session:Session;analysis:Analysis;videoUrl:string;initialReferenceId:string|null;onReanalyzed?:(s:Session)=>void}){
 const plate=analysis.plate!,reps=plate.repetitions,exercise=decidedExercise(session.exercise),labels=positionLabels(exercise);
 // Pairing and server data
 const [referenceId,setReferenceId]=useState(initialReferenceId),[refresh,setRefresh]=useState(0),[error,setError]=useState(''),[unplayable,setUnplayable]=useState(false);
 useEffect(()=>{setReferenceId(initialReferenceId);},[initialReferenceId]);
 const pair=useLinkedReference(session.id,referenceId,refresh,setError);
 // RV-10 (2026-12-07): a connected record analysed as another exercise (a sure recognition that differed, or a changed
 // exercise) is never shown side by side; the picker explains it instead (the server's plate pair ignores it as well).
 const pairExercise=pair?.record.exercise,crossed=pairExercise&&pairExercise!=='auto'&&pairExercise!==exercise?{other:pairExercise,mine:exercise}:null;
 const linked=crossed?null:pair;
 const choices=useReferenceChoices(session.id,exercise,refresh,setError);
 // A reference without a complete repetition is not compared (the server reports the set alone, ref_issue no_reps).
 const other=linked?.analysis?.plate,hasRef=!!other&&other.repetitions.length>0;
 const refKey=other?`${linked!.record.id}:${linked!.record.generation}:${other.options.plate_mm}:${other.repetitions.length}:${other.frames.length}`:'none';
 const {report,error:reportError,reload:reloadReport}=usePlateReport(session.id,`${session.generation}:${refKey}`,referenceId);
 const usable=report&&report.has_ref===hasRef?report:null;
 // View state
 const [selected,setSelected]=useState(0),[refSelected,setRefSelected]=useState(0),[sync,setSync]=useState(true),[path,setPath]=useState(true),[skeleton,setSkeleton]=useState(true),[angles,setAngles]=useState(false),[wrist,setWrist]=useState(false);
 const [view,setView]=useState<PlateView>('front'),[viewNonce,setViewNonce]=useState(0),[guides,setGuides]=useState(DEFAULT_GUIDES),[rotation,setRotation]=useState(0),[poseMode,setPoseMode]=useState<'overlay'|'side'>('side'),[show3d,setShow3d]=useState(exercise!=='bench_press');
 const [load,setLoad]=useState<number|null>(plate.options.load_kg),[flash,setFlash]=useState<number|null>(null);
 const [options,setOptions]=useState({...DEFAULT_PLATE}),[uploading,setUploading]=useState<number|null>(null),[busy,setBusy]=useState(false);
 // Settings sit above the explanations in the rail: collapsed by default so the explanations are visible; the choice is remembered.
 const [settingsOpen,setSettingsOpen]=useState(false);
 useEffect(()=>{try{if(localStorage.getItem(SETTINGS_KEY)==='1')setSettingsOpen(true);}catch{}},[]);
 const onSettings=useCallback((v:boolean)=>{setSettingsOpen(v);try{localStorage.setItem(SETTINGS_KEY,v?'1':'0');}catch{}},[]);
 useEffect(()=>{setRefSelected(0);},[linked?.record.id]);
 // Playback
 const [mine,setMine]=useState<HTMLVideoElement|null>(null),[refVideo,setRefVideo]=useState<HTMLVideoElement|null>(null);
 const ownHeld=useRef<HeldUrl|null>(null),abort=useRef<(()=>void)|null>(null),cycle=useRef<Record<number,number>>({}),flashTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),lastMark=useRef('');
 ownHeld.current=holdMediaUrl(ownHeld.current,session.id,videoUrl);
 useEffect(()=>()=>{abort.current?.();clearTimeout(flashTimer.current);},[]);
 const playback=usePlayback(mine,analysis.duration_seconds,analysis.fps),time=playback.time;
 const active=reps.find(r=>time>=r.start&&time<=r.back),rep=active??reps[selected],refRep=other?.repetitions[refSelected];
 useEffect(()=>{if(active&&active.n-1!==selected)setSelected(active.n-1);},[active,selected]);
 const refDuration=linked?.analysis?.duration_seconds??0;
 const target=useCallback((t:number)=>mapReferenceTime(reps,refRep,t,sync,refDuration,rep),[reps,refRep,sync,refDuration,rep]);
 useReferenceFollow({mine,ref:refVideo,playing:playback.playing,speed:playback.speed,time,target,enabled:!!refRep});
 const mediaRetry=useRef(0);
 const refTime=playback.playing&&refVideo?refVideo.currentTime:target(time);
 useSmoothing();  // re-read the frame when 흔들림 보정 is switched while paused
 const frame=nearestFrame(analysis.frames,time),refFrame=linked?.analysis?nearestFrame(linked.analysis.frames,refTime):null;

 // Actions. Highlighting never scrolls the page (the video must stay in view); it only scrolls the rail to the card.
 const flashCard=useCallback((no:number)=>{setFlash(no);clearTimeout(flashTimer.current);flashTimer.current=setTimeout(()=>setFlash(null),1600);requestAnimationFrame(()=>revealInRail(no));},[]);
 const actions=useLatest({
  pause:()=>{if(mine&&!mine.paused)mine.pause();},
  seek:(t:number)=>playback.seek(t),
  choose:(index:number)=>{setSelected(index);const r=reps[index];if(r)playback.seek(Math.max(0,r.start-.4));},
  seekPos:(pos:Position,r=rep)=>{if(mine&&!mine.paused)mine.pause();if(r)playback.seek(positionTime(r,pos));},
  goFinding:(card:PlateCard)=>{const list=findingOrder(card);if(!list.length)return;const i=((cycle.current[card.no]??-1)+1)%list.length;cycle.current[card.no]=i;const r=reps[list[i]-1];if(!r)return;
   actions.current.pause();setSelected(r.n-1);playback.seek(positionTime(r,card.pos));actions.current.view('side');flashCard(card.no);},
  findingByNo:(no:number)=>usable?.findings.cards.find(c=>c.no===no),
  view:(v:PlateView)=>{setView(v);setRotation(0);setViewNonce(n=>n+1);},
 });
 const onGo=useCallback((c:PlateCard)=>actions.current.goFinding(c),[actions]);
 const chooseView=useCallback((v:PlateView)=>actions.current.view(v),[actions]);
 const onChoose=useCallback((i:number)=>actions.current.choose(i),[actions]);
 const onAiFinding=useCallback((no:number)=>{const c=actions.current.findingByNo(no);if(c){actions.current.goFinding(c);scrollToStage();}},[actions]);
 const onAiSeek=useCallback((t:number,n:number)=>{actions.current.pause();if(n>=1&&n<=reps.length)setSelected(n-1);actions.current.seek(t);scrollToStage();},[actions,reps.length]);
 // Bookmark under the playhead lights its card while playing (team loop).
 useEffect(()=>{if(!playback.playing||!usable)return;for(const c of usable.findings.cards)if(!c.all)for(const n of c.reps){const r=reps[n-1];if(r&&Math.abs(positionTime(r,c.pos)-time)<.12){const key=`${c.no}:${n}`;if(lastMark.current!==key){lastMark.current=key;flashCard(c.no);}return;}}lastMark.current='';},[time,playback.playing,usable,reps,flashCard]);
 usePlateShortcuts({active:reps.length>0,toggle:()=>void playback.toggle(),step:playback.step,position:i=>actions.current.seekPos(POSITIONS[i])});

 async function link(id:string|null){setError('');try{await api(`/sessions/${session.id}/reference`,{method:'POST',body:JSON.stringify({reference_id:id})});setReferenceId(id);setRefresh(n=>n+1);}catch(e){setError((e as Error).message);}}
 async function addReference(file?:File){if(!file||!validPlate(options)||uploading!==null)return;setError('');setUploading(0);try{const form=new FormData();form.append('file',file);form.append('exercise',exercise);form.append('title',file.name);form.append('plate_options',JSON.stringify(options));const task=upload<{reference:Reference}>('/references',form,setUploading);abort.current=task.abort;const r=await task.promise;await link(r.reference.id);}catch(e){setError((e as Error).message);}finally{abort.current=null;setUploading(null);}}
 const recordPath=(l=linked)=>l?`/${l.kind==='session'?'sessions':'references'}/${l.record.id}`:'';
 async function retryReference(){if(!linked)return;try{await api(`${recordPath()}/retry`,{method:'POST'});setRefresh(n=>n+1);}catch(e){setError((e as Error).message);}}
 const reanalyze=useLatest(async(role:'user'|'ref',plateMm:number)=>{
  const own=role==='user',base=own?plate.options:other?.options;if(!base||(!own&&!linked))return;
  if(!window.confirm(`${own?'내 영상':'기준 영상'}을 원판 지름 ${plateMm} mm로 다시 분석할까요? 원본 영상으로 다시 계산하며 몇 분 걸릴 수 있습니다.`))return;
  setBusy(true);setError('');
  try{const r=await api<{session?:Session;reference?:Reference}>(`${own?`/sessions/${session.id}`:recordPath()}/plate-options`,{method:'POST',body:JSON.stringify({...base,plate_mm:plateMm})});
   if(own&&r.session)onReanalyzed?.(r.session);else setRefresh(n=>n+1);}catch(e){setError((e as Error).message);}finally{setBusy(false);}});
 const onReanalyze=useCallback((role:'user'|'ref',mm:number)=>void reanalyze.current(role,mm),[reanalyze]);
 const changeExercise=useLatest(async(next:Exercise)=>{
  if(!window.confirm(`내 영상을 ${exerciseName(next)}(으)로 다시 분석할까요? 원본 영상으로 다시 계산하며 몇 분 걸릴 수 있습니다.`))return;
  setBusy(true);setError('');
  try{const r=await api<{session:Session}>(`/sessions/${session.id}/exercise`,{method:'POST',body:JSON.stringify({exercise:next})});onReanalyzed?.(r.session);}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}});
 const onChangeExercise=useCallback((next:Exercise)=>void changeExercise.current(next),[changeExercise]);

 const myScale=useMemo(()=>bodyScale(analysis.frames),[analysis.frames]),refScale=useMemo(()=>bodyScale(linked?.analysis?.frames),[linked?.analysis?.frames]);
 const marked=useMemo(()=>new Set([...(usable?.findings.cards.filter(c=>!c.all).flatMap(c=>c.reps)??[]),...(usable?.findings.outliers.map(o=>o.rep)??[])]),[usable]);
 const phase=phaseAt(reps,time,exercise),refPhase=other?phaseAt(other.repetitions,refTime,exercise):'rest';

 const stage=<section className="panel plate-stage" id="plate-stage">
  <div className={`plate-sgrid ${linked?.analysis?'paired':''}`} style={linked?.analysis?{gridTemplateColumns:`minmax(0,${plate.width/plate.height}fr) minmax(0,${other?other.width/other.height:plate.width/plate.height}fr)`}:undefined}>
   <div className="plate-vbox" style={vboxStyle(plate.width,plate.height)}><video ref={setMine} src={ownHeld.current?.url} playsInline muted preload="auto" onClick={()=>void playback.toggle()} onError={e=>{if(e.currentTarget.error?.code===4)setUnplayable(true);}}/>{unplayable&&<p className="plate-unplayable" role="alert">{UNPLAYABLE}</p>}{skeleton&&<PoseCanvas frame={frame} frames={analysis.frames} video={mine} angles={angles} exercise={exercise} trail={wrist?analysis.repetitions:null}/>}{path&&<PlateOverlay plate={plate} time={time} who="user"/>}
    <span className="plate-chip tl"><b/>내 영상</span><span className="plate-cnt tr">{reps.filter(r=>r.back<=time).length}<small>/ {reps.length}회</small></span>
    <span className="plate-bl"><span>원판 이동</span><strong>{fmt(plateAt(plate,time)?.depth_cm)}</strong><small>cm</small></span><span className="plate-phase br"><b style={{background:PHASE_VAR[phase]}}/>{phaseName(phase,exercise)}</span></div>
   {linked?.analysis&&<div className="plate-vbox refv" style={other?vboxStyle(other.width,other.height):vboxStyle(plate.width,plate.height)}><video ref={setRefVideo} src={linked.video_url} playsInline muted preload="auto" onLoadedMetadata={e=>{const v=e.currentTarget;v.currentTime=target(time);v.playbackRate=playback.speed;if(playback.playing)void v.play().catch(()=>{});}} onError={()=>{if(Date.now()-mediaRetry.current>10000){mediaRetry.current=Date.now();setRefresh(n=>n+1);}else setError('기준 영상을 재생하지 못했어요. 잠시 후 다시 선택해 주세요.');}}/>{skeleton&&<PoseCanvas frame={refFrame} frames={linked.analysis.frames} video={refVideo} angles={angles} exercise={exercise} trail={wrist?linked.analysis.repetitions:null}/>}{path&&other&&<PlateOverlay plate={other} time={refTime} who="ref"/>}
    <span className="plate-chip tl ref"><b/>기준 영상</span>{refRep&&<span className="plate-cnt tr"><small>기준</small> {refRep.n}회차</span>}
    {other&&<><span className="plate-bl"><span>원판 이동</span><strong>{fmt(plateAt(other,refTime)?.depth_cm)}</strong><small>cm</small></span><span className="plate-phase br"><b style={{background:PHASE_VAR[refPhase]}}/>{phaseName(refPhase,exercise)}</span></>}</div>}
  </div>
  {show3d&&<div className="plate-three">
   <PlateHeightBox className="plate-3d-grid"><PlateMannequin3D exercise={exercise} mode={poseMode} onMode={setPoseMode} view={view} viewNonce={viewNonce} onView={chooseView} rotation={rotation} onRotate={setRotation} guides={guides}
    subtitle={usable?.user.skeleton_source==='2d'?'3D 좌표 없음 · 각도는 2D':usable?.user.pose3d?.upright?'서 있는 자세로 수직축 맞춤 · 몸 크기 맞춤':'카메라 축 기준 · 몸 크기 맞춤'}
    mine={{points:frame?.keypoints3d,frame:usable?.user.pose3d,scale:myScale,plateMm:plate.options.plate_mm,trail:wrist?orientedWristTrails(analysis.frames,analysis.repetitions,time,usable?.user.pose3d,myScale):undefined}}
    other={linked?.analysis?{points:refFrame?.keypoints3d,frame:usable?.ref?.pose3d,scale:refScale,plateMm:other?.options.plate_mm}:null}/></PlateHeightBox>
   <p className="plate-note">{linked?.analysis?'흰 모형: 내 자세 · 파란 모형: 기준 자세. ':''}3D 모형의 바벨은 두 손목 사이에 그린 표시이며 원판 추적 위치가 아닙니다. 영상마다 3D 크기가 달라(세로 영상은 더 크게 나옴) 두 모형을 같은 몸 길이로 맞춰 그립니다. 3D 자세와 각도는 표시용 추정값이며 실측 공간 좌표가 아닙니다.{!frame?.keypoints3d?.length&&' 이 순간의 3D 좌표가 없습니다.'}</p></div>}
  <PlateTimeline plate={plate} exercise={exercise} duration={analysis.duration_seconds} time={time} cards={usable?.findings.cards??[]} outliers={usable?.findings.outliers??[]} onSeek={t=>{actions.current.pause();playback.seek(t);}} onStep={d=>{actions.current.pause();playback.step(d);}} onFinding={onGo} onMark={(n,t,card)=>{actions.current.pause();setSelected(n-1);playback.seek(t);if(card)flashCard(card);}}/>
  <div className="plate-ctrl">
   <button type="button" className="plate-play" aria-label={playback.playing?'일시정지':'재생'} onClick={()=>void playback.toggle()}>{playback.playing?<Pause size={20}/>:<Play size={20}/>}</button>
   <button type="button" className="plate-btn" aria-label="1프레임 뒤로" onClick={()=>playback.step(-1)}>−1</button><button type="button" className="plate-btn" aria-label="1프레임 앞으로" onClick={()=>playback.step(1)}>+1</button>
   <span className="sep"/><span className="label">속도</span>{[.25,.5,1].map(s=><button type="button" key={s} className={`plate-btn ${playback.speed===s?'on':''}`} onClick={()=>playback.setSpeed(s)}>{s}×</button>)}
   <span className="sep"/>{linked?.analysis&&<button type="button" className={`plate-btn ${sync?'on':''}`} aria-pressed={sync} disabled={!refRep} onClick={()=>setSync(v=>!v)}>포지션 맞춤</button>}
   <button type="button" className={`plate-btn ${path?'on':''}`} aria-pressed={path} onClick={()=>setPath(v=>!v)}>원판 경로</button><button type="button" className={`plate-btn ${skeleton?'on':''}`} aria-pressed={skeleton} onClick={()=>setSkeleton(v=>!v)}>골격</button>
   <span className="sep"/><span className="label">포지션</span>{POSITIONS.map((p,i)=><button type="button" key={p} className="plate-btn" disabled={!rep} onClick={()=>actions.current.seekPos(p)}>{i+1} {labels[p]}</button>)}
   {other&&other.repetitions.length>0&&<select className="plate-btn plate-refsel" aria-label="기준 회차" value={refSelected} onChange={e=>setRefSelected(Number(e.target.value))}>{other.repetitions.map((r,i)=><option key={r.n} value={i}>기준 {r.n}회차</option>)}</select>}
  </div>
  <div className="plate-reptabs">{reps.map((r,i)=><button type="button" key={r.n} className={rep?.n===r.n?'on':''} onClick={()=>onChoose(i)}>{marked.has(r.n)&&<span className="d"/>}{r.n}회차</button>)}{rep&&<button type="button" className="loop" onClick={()=>void playback.playSegment({index:rep.n-1,start:rep.start,end:rep.back,loop:true})}>선택 회차 되풀이</button>}</div>
  <p className="plate-keys">단축키: Space 재생 · ←/→ 1프레임 · 1–5 포지션 이동 · 진행 바를 Tab으로 선택하면 Shift+←/→ 1초 · PageUp/PageDown 회차 이동 · Home/End</p>
  {playback.error&&<p role="alert" className="notice error">{playback.error}</p>}
 </section>;
 const pending=(title:string)=><section className="panel plate-card"><h3>{title}</h3><p className="plate-note" role="status">{reportError||'비교 결과를 계산하고 있습니다.'}</p>{reportError&&<button className="text-button" onClick={reloadReport}>다시 불러오기</button>}</section>;
 const findings=usable?<PlateFindings report={usable} flash={flash} onGo={onGo}/>:pending(hasRef?'기준 영상과 다른 점':'세트에서 찾은 점');
 const height=<section className="panel plate-card"><h3>원판 높이 <small>{exercise==='deadlift'?'반복 시작부터 초 · 바닥에서 높이 cm':'반복 시작부터 초 · cm'}</small></h3><PlateHeightChart plate={plate} selected={rep} other={other} refRep={refRep} exercise={exercise}/><div className="plate-legend"><span><span className="plate-solid"/>내 반복 (선택한 회차 굵게)</span>{hasRef&&<span><span className="plate-dash"/>기준 반복</span>}</div></section>;
 const tempo=<section className="panel plate-card"><h3>템포 <small>초 · 같은 시간 축</small></h3><PlateTempo reps={reps} other={other?.repetitions} exercise={exercise}/></section>;
 const table=<section className="panel plate-card"><h3>회차별 기록</h3><PlateRepTable reps={reps} load={load} selected={rep?.n} onSelect={onChoose}/></section>;
 const posture=usable?<section className="panel plate-card"><h3>포지션별 자세 <small>{hasRef?'추정 · 회차 평균 · 작은 숫자는 기준':'추정 · 회차 평균'}</small></h3>{usable.posture_comparison?.message&&<p className="notice" role="status">{usable.posture_comparison.message}</p>}<PlatePostureTable report={usable} exercise={exercise}/><p className="plate-note">{hasRef?'굵은 숫자: 기준 영상과 차이가 큰 칸 · 테두리: 차이가 아주 큰 칸. ':''}자세 각도는 {usable.user.skeleton_source==='2d'?'2D 화면 기준 ':'3D 추정 골격 기준 '}추정값이며, 실제 각도와 얼마나 맞는지는 아직 검증하지 않았습니다. 3D 좌표가 없는 회차는 빼고 평균했고, 일부 회차만 쓴 칸은 (N회)로 표시합니다.</p></section>:pending('포지션별 자세');
 const geometry=usable?.user.geo?<PlateGeometry key={`${plate.options.plate_mm}-${other?.options.plate_mm}`} report={usable} mine={plate} other={other} load={load} onLoad={setLoad} onReanalyze={onReanalyze} busy={busy}/>:null;
 const aiKey=`${session.id}:${session.generation}:${referenceId}:${refKey}`;
 const aiPanel=usable?<AiFeedback key={aiKey} sessionId={session.id} refKey={aiKey} hasRef={hasRef} onFinding={onAiFinding} onSeek={onAiSeek}/>:pending('운동 설명');
 const poses=<PoseControls exercise={exercise} view={view as PoseView} onView={chooseView} guides={guides} onGuides={setGuides} wrist={wrist} onWrist={setWrist}/>;

 const velocity=<section className="panel plate-card"><h3>회차별 올리는 속도 <small>m/s · 마지막 회차 강조</small></h3><PlateVelocityBars reps={reps}/></section>;
 const main=<>
  {stage}
  {hasRef?<><div className="plate-row">{height}{tempo}</div>{table}</>:<><div className="plate-row overview">{velocity}{table}</div><div className="plate-row">{height}{tempo}</div></>}
  <div className="plate-row">{posture}{geometry}</div>
  <details className="panel plate-joints"><summary>현재 순간의 관절 지표</summary><JointMetrics frame={frame} aspect={plate.width/plate.height} exercise={exercise}/></details>
  {(()=>{const notes=analysis.feedback.filter(t=>t.trim()!==usable?.summary?.trim());return notes.length>0&&<section className="panel plate-card"><h3>세트 관찰</h3>{notes.map((t,i)=><p className="plate-note" key={i}>{t}</p>)}</section>;})()}
  <PlateReferencePicker referenceId={referenceId} choices={choices} linked={linked} crossed={crossed} hasPlateRef={hasRef} options={options} onOptions={setOptions} uploading={uploading} error={error}
   onLink={id=>void link(id)} onUpload={f=>void addReference(f)} onAbort={()=>abort.current?.()} onRetry={()=>void retryReference()} onChosen={()=>setRefresh(n=>n+1)}/>
 </>;
 const rail=<>
  <PlateSettingsAside open={settingsOpen} onOpen={onSettings} skeleton={skeleton} onSkeleton={setSkeleton} angles={angles} onAngles={setAngles} show3d={show3d} onShow3d={setShow3d} poses={poses} options={plate.options}/>
  <section className="plate-explain" aria-label="설명">{findings}{aiPanel}</section>
 </>;

 const trackingNote=plateTrackingNotice(plate.tracking_ratio);
 return <div className="plate-report" id="compare">
  {trackingNote&&<p className="notice" role="status">{trackingNote}</p>}
  {analysis.count_review?.message&&<p className="notice" role="status">{analysis.count_review.message}</p>}
  {analysis.plate_association?.message&&<p className="notice" role="status">{analysis.plate_association.message}</p>}
  <PlateHeader exercise={exercise} plate={plate} other={other} refRepNo={refRep?.n} userGeo={usable?.user.geo} refGeo={usable?.ref?.geo} jointAdded={analysis.count_paths?.joint_added??0} refJointAdded={linked?.analysis?.count_paths?.joint_added??0} detection={session.exercise_detection} onChangeExercise={APP_PREVIEW?undefined:onChangeExercise} busy={busy}/>
  <PlateSplitLayout main={main} rail={rail}/>
 </div>;
}
