'use client';
import dynamic from 'next/dynamic';
import {useCallback,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {COCO_BONES,DEMO_BONES,clipDuration,demoOverlay,demoPose,demoVideo,exampleReps,frameAt,locate,parseOverlay,type DemoExercise,type DemoOverlay,type DemoRep} from '../../../lib/demo';

/** Only a validated offline export can turn a clip into a real-data example. */
export type Clip={exercise:DemoExercise;reps:DemoRep[];duration:number;overlay:DemoOverlay|null;real:boolean;sameSource?:boolean;mediaKind?:'main'|'reference'};
const cache=new Map<string,Promise<DemoOverlay|null>>();
function loadOverlay(url:string){
 if(!cache.has(url))cache.set(url,fetch(url,{cache:'force-cache'}).then(r=>r.ok?r.json():null).then(parseOverlay).catch(()=>null));
 return cache.get(url)!;
}
export function useClip(exercise:DemoExercise,kind:'main'|'reference'='main'):Clip{
 const [loaded,setLoaded]=useState<{key:string;value:DemoOverlay|null;mediaKind:'main'|'reference';sameSource:boolean}|null>(null);
 const key=`${exercise}:${kind}`;
 useEffect(()=>{
  let live=true;
  async function read(){
   let value=await loadOverlay(demoOverlay(exercise,kind)),mediaKind=kind,sameSource=false;
   if(kind==='reference'&&!value){value=await loadOverlay(demoOverlay(exercise));mediaKind='main';sameSource=!!value;}
   if(live)setLoaded({key,value:value?.exercise===exercise?value:null,mediaKind,sameSource});
  }
  void read();return()=>{live=false;};
 },[exercise,kind,key]);
 const real=loaded?.key===key?loaded:null;
 if(real?.value)return {exercise,reps:real.value.reps,duration:real.value.duration,overlay:real.value,real:true,mediaKind:real.mediaKind,sameSource:real.sameSource};
 const reps=exampleReps(exercise);return {exercise,reps,duration:clipDuration(reps),overlay:null,real:false,mediaKind:kind};
}

/** Playback state shared by a stage, its timeline and the readouts. The stage reports time while playing. */
export function useClock(duration:number){
 const [time,setTime]=useState(0),[playing,setPlaying]=useState(false);
 const seek=useCallback((t:number)=>setTime(Math.min(duration,Math.max(0,t))),[duration]);
 useEffect(()=>{setTime(t=>Math.min(t,duration));},[duration]);
 return {time,playing,setPlaying,seek,report:setTime,duration};
}
export type Clock=ReturnType<typeof useClock>;
const reducedMotion=()=>typeof window!=='undefined'&&!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

type StageProps={clip:Clip;kind?:'main'|'reference';time:number;playing:boolean;
 /** Master stage: reports the clock. A follower only shows `time`. */
 onTime?:(t:number)=>void;onEnd?:()=>void;
 skeleton?:boolean;path?:boolean;variant?:number;label:string;children?:ReactNode;ghost?:Clip&{time:number};rate?:number};
/** Video and exported observations are an inseparable pair. Missing media never becomes a synthetic analysis. */
export function ClipStage({clip,kind='main',time,playing,onTime,onEnd,skeleton=true,path=true,variant=0,label,children,ghost,rate=1}:StageProps){
 const video=useRef<HTMLVideoElement>(null),[attempt,setAttempt]=useState(0),[state,setState]=useState<{key:string;status:'ready'|'missing'}|null>(null),[blocked,setBlocked]=useState(false);
 const src=demoVideo(clip.exercise,clip.mediaKind??kind),mediaKey=`${src}:${clip.overlay?.duration??0}:${attempt}`,timeRef=useRef(time);timeRef.current=time;
 const ready=clip.real&&state?.key===mediaKey&&state.status==='ready',missing=clip.real&&state?.key===mediaKey&&state.status==='missing';
 // Keep paused videos exactly on the selected scene. Followers also correct drift while playing.
 useEffect(()=>{const v=video.current;if(!v||!ready)return;const limit=playing?(onTime?.6:.3):.035;if(Math.abs(v.currentTime-time)>limit)v.currentTime=Math.min(v.duration,Math.max(0,time));},[time,ready,playing,onTime]);
 useEffect(()=>{const v=video.current;if(!v||!ready)return;v.playbackRate=rate;if(playing){setBlocked(false);void v.play().catch(()=>setBlocked(true));}else v.pause();},[playing,ready,rate]);
 useEffect(()=>{
  if(!playing||!onTime||(clip.real&&!ready))return;
  let frame=0,last=performance.now(),base=timeRef.current,sent=base;
  const slow=reducedMotion()?.5:1;
  const tick=(now:number)=>{
   const dt=Math.min(.1,(now-last)/1000);last=now;
   if(Math.abs(timeRef.current-sent)>.05)base=timeRef.current;
   const v=video.current,useVideo=ready&&!!v,t=useVideo?v!.currentTime:(base+=dt*rate*slow);
   const end=useVideo&&Number.isFinite(v!.duration)?Math.min(clip.duration,v!.duration):clip.duration;
   if((useVideo&&v!.ended)||t>=end-.02){onTime(end);onEnd?.();return;}
   sent=t;onTime(t);frame=requestAnimationFrame(tick);
  };
  frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
 },[playing,onTime,onEnd,ready,clip.real,clip.duration,rate]);
 const spot=locate(clip.reps,time),overlay=clip.overlay,aspect=overlay?`${overlay.width} / ${overlay.height}`:'16 / 11';
 return <figure className={`clip-stage${ready?' has-video':''}${overlay&&overlay.height>overlay.width?' is-portrait':''}`}  style={{aspectRatio:aspect}} aria-label={label}>
  {clip.real&&!missing&&<video key={mediaKey} ref={video} src={src} muted playsInline preload="auto" aria-hidden={!ready} tabIndex={-1}
   onLoadedData={e=>{const v=e.currentTarget,match=!!overlay&&v.videoWidth===overlay.width&&v.videoHeight===overlay.height&&Number.isFinite(v.duration)&&Math.abs(v.duration-overlay.duration)<=.35;setState({key:mediaKey,status:match?'ready':'missing'});}}
   onError={()=>setState({key:mediaKey,status:'missing'})}/>}
  {ready&&overlay&&<RealOverlay overlay={overlay} time={time} skeleton={skeleton} path={path} rep={clip.reps[spot.index]}/>}
  {clip.real&&!ready&&<div className="clip-unavailable" role="status"><strong>{missing?'영상 예시를 불러올 수 없어요':'실제 영상을 불러오고 있어요'}</strong><p>{missing?'영상과 분석 파일이 함께 준비됐는지 확인해 주세요.':'미리 분석한 영상과 관절 정보를 연결하고 있어요.'}</p>{missing&&<button type="button" className="tour-link" onClick={()=>{setAttempt(a=>a+1);setBlocked(false);}}>다시 불러오기</button>}</div>}
  {!clip.real&&<PoseDiagram exercise={clip.exercise} progress={spot.progress} variant={variant} label={label} trail={path} skeleton={skeleton} ghost={ghost?locate(ghost.reps,ghost.time).progress:undefined}/>}
  {ready&&blocked&&playing&&<button className="clip-resume" type="button" onClick={()=>{void video.current?.play().then(()=>setBlocked(false)).catch(()=>setBlocked(true));}}>영상 재생</button>}
  {children}
 </figure>;
}

function freshFrame<T>(frames:[number,T][],time:number):[number,T]|null{
 const frame=frameAt(frames,time);return frame&&Math.abs(frame[0]-time)<=.4?frame:null;
}
export function RealOverlay({overlay,time,skeleton,path,rep}:{overlay:DemoOverlay;time:number;skeleton:boolean;path:boolean;rep?:DemoRep}){
 const w=1000,h=1000*overlay.height/overlay.width,frame=freshFrame(overlay.frames,time),pts=(frame?.[1]??[]).map(([x,y,s])=>[x*w,y*h,s]);
 const trails:string[][]=[];let last=-Infinity;
 if(rep)for(const [t,x,y] of overlay.plate){if(t<rep.start||t>Math.min(time,rep.end))continue;if(t-last>.4)trails.push([]);trails.at(-1)!.push(`${(x*w).toFixed(1)},${(y*h).toFixed(1)}`);last=t;}
 return <svg className="clip-overlay" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
  {path&&trails.map((points,i)=>points.length>1&&<polyline key={i} points={points.join(' ')} fill="none" stroke="var(--tour-plate)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/>)}
  {skeleton&&pts.length===17&&<>{COCO_BONES.map(([a,b])=>pts[a][2]>.3&&pts[b][2]>.3&&<line key={`${a}-${b}`} x1={pts[a][0]} y1={pts[a][1]} x2={pts[b][0]} y2={pts[b][1]} stroke="#fff" strokeWidth="5" strokeLinecap="round" opacity={Math.min(pts[a][2],pts[b][2])>.5?1:.45}/>)}
   {pts.slice(5).map(([x,y,s],i)=>s>.3&&<circle key={i} cx={x} cy={y} r="7" fill="var(--tour-joint)" stroke="#fff" strokeWidth="2"/>)}</>}
 </svg>;
}

/** Position and trunk scale are aligned, while original 2D joint directions and pixel aspect are preserved. */
export function RealPoseCompare({left,right,leftTime,rightTime}:{left:DemoOverlay;right:DemoOverlay;leftTime:number;rightTime:number}){
 function aligned(overlay:DemoOverlay,time:number){
  const kp=freshFrame(overlay.frames,time)?.[1];if(!kp||kp.length!==17||[5,6,11,12].some(i=>kp[i][2]<.3))return null;
  const points=kp.map(([x,y,s])=>[x*overlay.width,y*overlay.height,s]);
  const cx=(points[11][0]+points[12][0])/2,cy=(points[11][1]+points[12][1])/2,sx=(points[5][0]+points[6][0])/2,sy=(points[5][1]+points[6][1])/2;
  const trunk=Math.hypot(sx-cx,sy-cy);if(trunk<1)return null;
  return points.map(([x,y,s])=>[200+(x-cx)*68/trunk,215+(y-cy)*68/trunk,s]);
 }
 const a=aligned(left,leftTime),b=aligned(right,rightTime);
 if(!a||!b)return <div className="clip-unavailable" role="status"><p>이 장면은 관절을 충분히 찾지 못했어요. 다른 포지션을 골라 주세요.</p></div>;
 return <svg className="clip-real-compare" viewBox="0 0 400 400" role="img" aria-label="실제 2D 관절 겹쳐 보기 · 흰색 내 반복, 주황색 기준 반복">
  {[b,a].map((points,k)=><g key={k} fill={k?'var(--tour-joint)':'var(--tour-ref)'} stroke={k?'#fff':'var(--tour-ref)'} opacity={k?1:.7}>
   {COCO_BONES.map(([i,j])=>points[i][2]>.3&&points[j][2]>.3&&<line key={`${i}-${j}`} x1={points[i][0]} y1={points[i][1]} x2={points[j][0]} y2={points[j][1]} strokeWidth="4" strokeLinecap="round"/>)}
   {points.slice(5).map(([x,y,s],i)=>s>.3&&<circle key={i} cx={x} cy={y} r="4" strokeWidth="1"/>)}</g>)}
 </svg>;
}
const ExportedPose3D=dynamic(()=>import('../../Pose3D').then(m=>m.Pose3D),{ssr:false,loading:()=> <p className="clip-3d-status">3D 화면을 불러오는 중이에요.</p>});
export function RealPose3D({overlay,time,exercise}:{overlay:DemoOverlay;time:number;exercise:DemoExercise}){
 const points=freshFrame(overlay.frames3d??[],time)?.[1];
 if(!points?.length)return <p className="clip-3d-status" role="status">이 장면에는 3D 추정 결과가 없어요. 다른 장면을 골라 주세요.</p>;
 return <div className="clip-real-3d"><ExportedPose3D exercise={exercise} points={points} style="stick" view="side"/><span>실제 VideoPose3D 추정 · 드래그하여 회전</span></div>;
}

/** Stylized figure (fallback, 3D example, overlay compare). progress 0..100 across one rep. */
export function PoseDiagram({exercise,progress,threeD=false,variant=0,label,trail=false,skeleton=true,ghost,compact=false}:{exercise:DemoExercise;progress:number;threeD?:boolean;variant?:number;label:string;trail?:boolean;skeleton?:boolean;ghost?:number;compact?:boolean}){
 const gid=useId().replace(/:/g,'');
 const project=(p:number[])=>threeD?[p[0]*.82+p[2]*1.1+34,p[1]-p[2]*.45+8]:[p[0],p[1]];
 const points=demoPose(exercise,progress,variant).map(project);
 const ghostPts=ghost===undefined?null:demoPose(exercise,ghost,0).map(project);
 const hand=points[6];
 // Plate trail: hand height across the rep so far (diagram only).
 const trailPts=trail?Array.from({length:Math.max(2,Math.round(progress/4))},(_,i)=>{const p=demoPose(exercise,i*4,variant).map(project)[6];return `${p[0]+34},${p[1]}`;}).join(' '):'';
 return <svg className={`pose-diagram${compact?' compact':''}`} viewBox="0 0 320 280" role="img" aria-label={`${label} · 움직임 도식(실제 관절 분석 아님)`}>
  <defs><pattern id={`g${gid}`} width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="currentColor" strokeOpacity=".07"/></pattern></defs>
  {!compact&&<rect width="320" height="280" fill={`url(#g${gid})`}/>}
  <path d="M28 245H292" stroke="currentColor" opacity=".2"/>
  {threeD&&<path d="M40 252L110 222H300L230 252Z" fill="currentColor" opacity=".06"/>}
  {exercise==='bench_press'&&<path d="M84 182H196M105 183V242M183 183V242" fill="none" stroke="currentColor" strokeWidth="7" opacity=".28"/>}
  {trail&&<polyline points={trailPts} fill="none" stroke="var(--tour-plate)" strokeWidth="3" strokeDasharray="2 5" strokeLinecap="round" opacity=".9"/>}
  {ghostPts&&DEMO_BONES.map(([a,b])=><line key={`g${a}-${b}`} x1={ghostPts[a][0]} y1={ghostPts[a][1]} x2={ghostPts[b][0]} y2={ghostPts[b][1]} stroke="var(--tour-ref)" strokeWidth="5" strokeLinecap="round" opacity=".75"/>)}
  {skeleton&&<>{DEMO_BONES.map(([a,b])=><line key={`${a}-${b}`} x1={points[a][0]} y1={points[a][1]} x2={points[b][0]} y2={points[b][1]} stroke="currentColor" strokeWidth="5" strokeLinecap="round" opacity={a===7||b===7?.4:1}/>)}
   <circle cx={points[0][0]} cy={points[0][1]} r="12" fill="var(--tour-stage)" stroke="currentColor" strokeWidth="4"/>
   {points.slice(1).map(([x,y],i)=><circle key={i} cx={x} cy={y} r="4.5" fill="var(--tour-joint)"/>)}</>}
  <line x1={hand[0]-37} y1={hand[1]} x2={hand[0]+45} y2={hand[1]} stroke="var(--tour-plate)" strokeWidth="5"/>
  <circle cx={hand[0]+34} cy={hand[1]} r="20" fill="var(--tour-stage)" stroke="var(--tour-plate)" strokeWidth="5"/>
  <circle cx={hand[0]+34} cy={hand[1]} r="5" fill="var(--tour-plate)"/>
 </svg>;
}

/** Colored set timeline like the app: down / pause / up segments per rep, numbered bookmarks, keyboard slider. */
export function Timeline({clip,time,onSeek,marks=[],className='',label='진행 바'}:{clip:Clip;time:number;onSeek:(t:number)=>void;marks?:{no:number;time:number}[];className?:string;label?:string}){
 const bar=useRef<HTMLDivElement>(null),pct=(t:number)=>`${(100*t/clip.duration).toFixed(2)}%`;
 const at=(x:number)=>{const r=bar.current?.getBoundingClientRect();if(!r)return 0;return clip.duration*Math.min(1,Math.max(0,(x-r.left)/r.width));};
 const spot=locate(clip.reps,time);
 return <div className={`tour-timeline ${className}`}>
  <div ref={bar} className="tour-timeline-bar" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={Math.round(clip.duration*10)/10} aria-valuenow={Math.round(time*10)/10} aria-valuetext={`${time.toFixed(1)}초 · ${spot.index+1}회`}
   onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);onSeek(at(e.clientX));}} onPointerMove={e=>{if(e.buttons)onSeek(at(e.clientX));}}
   onKeyDown={e=>{const step=e.shiftKey?1:.1;let t:number|null=null;
    if(e.key==='ArrowRight')t=time+step;else if(e.key==='ArrowLeft')t=time-step;else if(e.key==='Home')t=0;else if(e.key==='End')t=clip.duration;
    else if(e.key==='PageDown')t=clip.reps[Math.min(clip.reps.length-1,spot.index+1)].start;else if(e.key==='PageUp')t=clip.reps[Math.max(0,spot.index-(time>clip.reps[spot.index].start+.05?0:1))].start;
    if(t!==null){e.preventDefault();onSeek(Math.min(clip.duration,Math.max(0,t)));}}}>
   {clip.reps.map(r=><span key={r.n}><i className={clip.exercise==='deadlift'?'seg-b':'seg-a'} style={{left:pct(r.start),width:pct(r.bottom-r.start)}}/><i className="seg-p" style={{left:pct(r.bottom),width:pct(r.turn-r.bottom)}}/><i className={clip.exercise==='deadlift'?'seg-a':'seg-b'} style={{left:pct(r.turn),width:pct(r.end-r.turn)}}/><b style={{left:pct(r.start)}}>{r.n}</b></span>)}
   {[...marks].sort((a,b)=>a.time-b.time).map((m,i,all)=>{
    // Bookmarks at (almost) the same moment sit side by side instead of on top of each other.
    let shift=0;for(let k=i-1;k>=0&&m.time-all[k].time<clip.duration*.025;k--)shift++;
    return <em key={m.no} style={{left:pct(m.time),marginLeft:shift*18}}>{m.no}</em>;})}
   <u style={{left:pct(time)}}/>
  </div>
 </div>;
}
export const fmt=(t:number)=>`${Math.floor(t/60)}:${(t%60).toFixed(1).padStart(4,'0')}`;
