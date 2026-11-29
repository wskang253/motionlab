'use client';
import {ResponsiveSettings} from '../ui/ResponsiveSettings';
import {HelpLink} from '../ui/HelpLink';
import {useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {Layers3,Maximize2,Minimize2,Volume2,VolumeX} from 'lucide-react';
import type {Analysis,PoseFrame} from '../../lib/types';
import {PlaybackBar} from '../compare/PlaybackBar';
import {PoseCanvas} from '../PoseCanvas';
import {Pose3D} from '../Pose3D';
import {DEFAULT_GUIDES,wristTrails3D,type PoseView} from '../../lib/pose3dview';
import {PoseControls} from './PoseControls';
import type {Playback} from './usePlayback';
import {SmoothingToggle} from '../ui/SmoothingToggle';

const SPEEDS=[.25,.5,1,1.5];
type IOSVideo=HTMLVideoElement&{webkitEnterFullscreen?:()=>void};
/** The result page's one video: 2D overlay (interpolated between analysed frames) or 3D skeleton, with the comparison's 44px
 * playback bar instead of native controls so play, one-analysed-frame steps, speed and the phase-coloured scrubber look and
 * behave the same on both players. Space and ←/→ work while focus is inside the player. Fullscreen takes the whole player
 * (stage and playback bar); where only the video can go fullscreen (iPhone) it uses the native player without the overlay. */
export function AnalysisPlayer({analysis,videoUrl,frame,bind,element,playback,onAspect}:{analysis:Analysis;videoUrl:string;frame:PoseFrame|null;bind:(el:HTMLVideoElement|null)=>void;element:HTMLVideoElement|null;playback:Playback;onAspect:(aspect:number)=>void}){
 const [mode,setMode]=useState<'2d'|'3d'|'split'>('split'),[overlay,setOverlay]=useState(true),[angles,setAngles]=useState(true),[wrist,setWrist]=useState(false),[muted,setMuted]=useState(true);
 const [view,setView]=useState<PoseView>('front'),[rotation,setRotation]=useState(0),[guides,setGuides]=useState(DEFAULT_GUIDES);
 const [fullscreen,setFullscreen]=useState(false),[fsKind,setFsKind]=useState<'element'|'video'|null>(null);
 const root=useRef<HTMLElement>(null),stage=useRef<HTMLDivElement>(null);
 const has3d=analysis.pose3d_status==='ready'||analysis.frames.some(f=>f.keypoints3d?.length);
 useEffect(()=>{let kind:'element'|'video'|null=null;try{kind=document.fullscreenEnabled?'element':typeof (element as IOSVideo|null)?.webkitEnterFullscreen==='function'?'video':null;}catch{}setFsKind(kind);},[element]);
 useEffect(()=>{const change=()=>setFullscreen(!!root.current&&document.fullscreenElement===root.current);document.addEventListener('fullscreenchange',change);return()=>document.removeEventListener('fullscreenchange',change);},[]);
 const toggleFullscreen=async()=>{
  // iOS refuses (InvalidStateError) until the video has loaded; the first play loads it.
  if(fsKind==='video'){try{(element as IOSVideo|null)?.webkitEnterFullscreen?.();}catch{playback.setError('영상을 한 번 재생한 뒤 전체 화면을 눌러 주세요.');}return;}
  try{if(document.fullscreenElement)await document.exitFullscreen();else if(root.current){await root.current.requestFullscreen();stage.current?.focus({preventScroll:true});}}catch{}
 };
 const key=(e:KeyboardEvent<HTMLElement>)=>{
  if(e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey)return;const target=e.target as HTMLElement;
  // The scrubber keeps its arrows but Space plays; buttons keep Space; other fields keep everything.
  const range=target instanceof HTMLInputElement&&target.type==='range';
  if(!range&&(/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)||target.isContentEditable))return;
  if(e.key===' '){if(/^(BUTTON|A|SUMMARY)$/.test(target.tagName))return;e.preventDefault();if(!e.repeat)void playback.toggle();}
  else if(!range&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();playback.step(e.key==='ArrowLeft'?-1:1);}
 };
 // The 3D-gap note shows only while paused: during playback single gap frames would make it blink at the 15 Hz clock.
 const segment=playback.segment,missing3d=mode!=='2d'&&has3d&&!frame?.keypoints3d?.length&&!playback.playing;
 return <section ref={root} className={`panel analysis-player${fullscreen?' is-fullscreen':''}`} aria-label="내 운동 영상" onKeyDown={key}>
  <div className="player-toolbar">
   <div className="cmp-seg" role="group" aria-label="보기 방식"><button type="button" aria-pressed={mode==='2d'} className={mode==='2d'?'active':''} onClick={()=>setMode('2d')}>2D 자세</button><button type="button" aria-pressed={mode==='3d'} className={mode==='3d'?'active':''} onClick={()=>setMode('3d')}>3D 골격</button><button type="button" aria-pressed={mode==='split'} className={mode==='split'?'active':''} onClick={()=>setMode('split')}>2D + 3D</button></div>
   <div className="player-toggles">{mode!=='3d'&&<><SmoothingToggle/><label className="cmp-chip-toggle"><input type="checkbox" checked={overlay} onChange={e=>setOverlay(e.target.checked)}/>관절 표시</label><label className="cmp-chip-toggle"><input type="checkbox" checked={angles} disabled={!overlay} onChange={e=>setAngles(e.target.checked)}/>각도 표시</label>{mode==='2d'&&<label className="cmp-chip-toggle"><input type="checkbox" checked={wrist} disabled={!overlay} onChange={e=>setWrist(e.target.checked)} aria-describedby={overlay&&wrist?'wrist-note':undefined}/>손목 경로</label>}</>}
    <button type="button" className="cmp-icon" aria-label={muted?'소리 켜기':'소리 끄기'} title={muted?'소리 켜기':'소리 끄기'} onClick={()=>setMuted(m=>!m)}>{muted?<VolumeX size={17}/>:<Volume2 size={17}/>}</button>
    {fsKind&&<button type="button" className="cmp-icon" aria-label={fullscreen?'전체 화면 끝내기':fsKind==='video'?'영상만 전체 화면(관절 표시 없음)':'전체 화면'} title={fullscreen?'전체 화면 끝내기':'전체 화면'} onClick={()=>void toggleFullscreen()}>{fullscreen?<Minimize2 size={17}/>:<Maximize2 size={17}/>}</button>}</div>
  </div>
  {mode!=='2d'&&<div className="skeleton-settings-row"><ResponsiveSettings title="골격 표시 설정"><PoseControls exercise={analysis.exercise} view={view} onView={v=>{setView(v);setRotation(0);}} guides={guides} onGuides={setGuides} wrist={wrist} onWrist={setWrist}/></ResponsiveSettings></div>}
  <div ref={stage} className={`player-stage player-mode-${mode}`} tabIndex={0} role="group" aria-label="영상 화면. Space로 재생, 왼쪽·오른쪽 화살표로 한 프레임씩 이동">
   <div className="single-video-pane"><video ref={bind} src={videoUrl||undefined} playsInline muted={muted} preload="metadata" onClick={()=>void playback.toggle()} onLoadedMetadata={e=>{const v=e.currentTarget;if(v.videoWidth&&v.videoHeight)onAspect(v.videoWidth/v.videoHeight);}} onError={()=>playback.setError('영상을 불러오지 못했어요. 화면을 다시 열어 주세요.')} style={mode==='3d'?{opacity:0,pointerEvents:'none'}:undefined}/>
   {mode!=='3d'&&overlay&&<PoseCanvas frame={frame} frames={analysis.frames} video={element} angles={angles} exercise={analysis.exercise} trail={wrist?analysis.repetitions:null}/>}
   <div className="video-label">2D · 내 운동 영상</div></div>
   {/* Pose3D stays mounted across frames without 3D points (it hides its skeleton below 17 points), so the WebGL context is not rebuilt at 15 Hz. */}
   {mode!=='2d'&&<div className="single-pose-pane">{has3d?<><Pose3D exercise={analysis.exercise} points={frame?.keypoints3d??[]} basis={analysis.frames.find(f=>f.keypoints3d?.length===17)?.keypoints3d} view={view} rotation={rotation} onRotate={setRotation} guides={guides} trail={wrist?wristTrails3D(analysis.frames,analysis.repetitions,playback.time):undefined}/><p className="player-3d-gap" hidden={!missing3d}>이 순간의 3D 관절을 추정하지 못했어요. 다른 순간으로 이동하거나 2D 자세를 확인해 주세요.</p></>
    :<div className="unavailable-3d"><Layers3 size={32}/><h3>3D 결과가 아직 준비되지 않았어요</h3><p>{analysis.pose3d_message||'이 분석에는 3D 추정 좌표가 포함되어 있지 않습니다.'}</p><button type="button" className="cmp-btn" onClick={()=>setMode('2d')}>2D 자세 확인</button></div>}</div>}
  </div>
  <div className="player-controls"><PlaybackBar single playing={playback.playing} disabled={!videoUrl} time={playback.time} duration={analysis.duration_seconds} speed={playback.speed} speeds={SPEEDS} reps={analysis.repetitions} loopRange={segment?.loop?segment:null} onToggle={()=>void playback.toggle()} onStep={playback.step} onSpeed={playback.setSpeed} onSeek={playback.seek}/></div>
  {wrist&&<div id="wrist-note" className="wrist-legend"><span>● 왼손</span><span>● 오른손</span><HelpLink section="result" topic="wrist" label="손목 경로 해석"/></div>}
  {playback.error&&<p className="player-error" role="alert">{playback.error}</p>}
  <div className="player-bottom"><span><i className="tiny-dot"/>RTMPose 2D 분석 · 분석 프레임 초당 {Math.round(analysis.fps||10)}개</span><span>Space 재생 · ←/→ 한 프레임</span></div>
 </section>;
}
