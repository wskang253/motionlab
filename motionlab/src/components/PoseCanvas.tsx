'use client';
import {useEffect,useRef} from 'react';
import type {Exercise,PoseFrame} from '../lib/types';
import {FOOT_EDGES,JOINT_LABEL,angleMarks,lineMarks,withFeet,type AngleMark} from '../lib/posemetrics';
import {useThemeTokens} from '../lib/theme';
import {poseAt} from './result/timeline';
import {wristPath} from '../lib/wristpath';
import {UNCERTAIN} from '../lib/smoothing';
import {useSmoothing} from './ui/SmoothingToggle';
/** COCO17 bones, then the foot bones (drawn only when the frame has foot points; combined indices, see withFeet). */
const EDGES=[[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16],[0,1],[0,2],[1,3],[2,4],...FOOT_EDGES];
const TOKENS=['--pose','--pose-guide','--pose-joint','--pose-joint-ring','--angle-bg','--angle-ink','--pose-trail'];
type FrameVideo=HTMLVideoElement&{requestVideoFrameCallback?:(cb:(now:number,meta:{mediaTime:number})=>void)=>number;cancelVideoFrameCallback?:(handle:number)=>void};
/** Colours default to theme tokens (globals.css); `color` overrides the bone colour.
 * Without `frames` it draws `frame` (live webcam). With `frames` it follows the video clock itself — requestVideoFrameCallback while
 * playing (requestAnimationFrame fallback), seek/pause events otherwise — and blends neighbouring analysed frames; `frame` is then ignored.
 * `angles` draws joint-angle arcs with degree labels (exercise-relevant joints, primary one in the bone colour) and, except for
 * bench press, the torso-lean guide against vertical. Angles are measured in screen space, so mirroring does not change them.
 * Frames that carry foot points (Halpe26 model) also get the foot bones, mirrored like the rest, and side-view squat ankle arcs.
 * `trail` (needs `frames`) draws the estimated wrist path of the repetition being played (see wristPath) — a joint path, not a barbell. */
export function PoseCanvas({frame,video,mirror=false,color,guides=false,frames,angles=false,exercise,trail}:{frame:PoseFrame|null;video:HTMLVideoElement|null;mirror?:boolean;color?:string;guides?:boolean;frames?:PoseFrame[]|null;angles?:boolean;exercise?:Exercise|null;trail?:{start:number;end:number}[]|null}) {
  const ref=useRef<HTMLCanvasElement>(null),latestFrame=useRef(frame),redraw=useRef<()=>void>(()=>{});
  latestFrame.current=frame;
  const tokens=useThemeTokens(TOKENS),bone=color||tokens['--pose'],guide=tokens['--pose-guide'],joint=tokens['--pose-joint'],ring=tokens['--pose-joint-ring'],labelBg=tokens['--angle-bg']||'rgba(12,20,16,.78)',labelInk=tokens['--angle-ink']||'#fff',trailInk=tokens['--pose-trail']||'#7fd3ff';
  const driven=!!(frames&&frames.length&&video);
  const smooth=useSmoothing();
  useEffect(()=>{
    const canvas=ref.current;if(!canvas)return;
    let size='';
    const paint=(f:PoseFrame|null,at?:number)=>{
      const rect=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1,key=`${rect.width}x${rect.height}@${dpr}`;
      if(key!==size){size=key;canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);}
      const ctx=canvas.getContext('2d');if(!ctx)return;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,rect.width,rect.height);
      if(!f||!video?.videoWidth||!bone)return;
      const scale=Math.min(rect.width/video.videoWidth,rect.height/video.videoHeight);
      const w=video.videoWidth*scale,h=video.videoHeight*scale,x=(rect.width-w)/2,y=(rect.height-h)/2;
      if(trail&&frames&&at!==undefined){for(const side of ['left','right'] as const){const ink=side==='left'?'#65dcff':'#ffae68',path=wristPath(frames,trail,at,f,2,.25,.25,side);ctx.save();ctx.strokeStyle=ink;ctx.lineWidth=2.5;ctx.lineJoin='round';ctx.lineCap='round';ctx.setLineDash([]);
        let pen=false;ctx.beginPath();path.forEach(p=>{if(!p){pen=false;return;}const px=x+(mirror?1-p[0]:p[0])*w,py=y+p[1]*h;if(pen)ctx.lineTo(px,py);else{ctx.moveTo(px,py);pen=true;}});ctx.stroke();
        const end=path[path.length-1];if(end){ctx.beginPath();ctx.arc(x+(mirror?1-end[0]:end[0])*w,y+end[1]*h,4,0,Math.PI*2);ctx.fillStyle=ink;ctx.fill();}ctx.restore();}}
      const kp=withFeet(f)||[],point=(i:number)=>{const p=kp[i];return p&&p[2]>=.25?[x+(mirror?1-p[0]:p[0])*w,y+p[1]*h]:null;};
      ctx.lineWidth=3;ctx.strokeStyle=bone;ctx.lineCap='round';
      // 흔들림 보정: joints the model is unsure of (mostly the far side in side views) are drawn faded, with their bones.
      const faint=(i:number)=>smooth&&(kp[i]?.[2]??0)<UNCERTAIN;
      EDGES.forEach(([a,b])=>{const p=point(a),q=point(b);if(p&&q){ctx.globalAlpha=faint(a)||faint(b)?.35:1;ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.stroke();}});ctx.globalAlpha=1;
      if(guides){ctx.strokeStyle=guide||bone;ctx.setLineDash([6,4]);[[5,6],[11,12],[13,14]].forEach(([a,b])=>{const p=point(a),q=point(b);if(p&&q){ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.stroke();}});ctx.setLineDash([]);}
      kp.forEach((_,i)=>{const p=point(i);if(p){ctx.globalAlpha=faint(i)?.35:1;ctx.beginPath();ctx.arc(p[0],p[1],4,0,Math.PI*2);ctx.fillStyle=joint||bone;ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle=ring||bone;ctx.stroke();}});ctx.globalAlpha=1;
      if(angles){
        const screen=kp.map(p=>p?[x+(mirror?1-p[0]:p[0])*w,y+p[1]*h,p[2]]:p);
        const r=Math.max(14,Math.min(30,Math.min(w,h)*.045));
        const labels:Labels={rects:[],w:rect.width,h:rect.height};
        angleMarks(screen,1,exercise).sort((p,q)=>Number(q.primary)-Number(p.primary)).forEach(m=>drawArc(ctx,m,r,m.primary?bone:guide||bone,labelBg,labelInk,labels));
        if(exercise!=='bench_press')lineMarks(screen,1).filter(l=>l.key==='torso_lean').forEach(l=>drawLean(ctx,l.from,l.to,l.value,r,guide||bone,labelBg,labelInk,labels));
      }
    };
    const list=driven?frames!:null,v=video as FrameVideo|null;
    const draw=()=>paint(list&&v?poseAt(list,v.currentTime):latestFrame.current,list&&v?v.currentTime:undefined);
    redraw.current=draw;draw();
    const observer=new ResizeObserver(draw);observer.observe(canvas);
    let handle=0,kind:''|'vfc'|'raf'='';
    const halt=()=>{if(kind==='vfc')v?.cancelVideoFrameCallback?.(handle);else if(kind==='raf')cancelAnimationFrame(handle);kind='';};
    const run=()=>{if(!list||!v)return;halt();
      if(typeof v.requestVideoFrameCallback==='function'){const step=(_:number,meta:{mediaTime:number})=>{paint(poseAt(list,meta.mediaTime),meta.mediaTime);handle=v.requestVideoFrameCallback!(step);};kind='vfc';handle=v.requestVideoFrameCallback(step);}
      else{const step=()=>{draw();if(v.paused||v.ended){kind='';return;}handle=requestAnimationFrame(step);};kind='raf';handle=requestAnimationFrame(step);}
    };
    const pause=()=>{halt();draw();};
    const still=()=>{if(!v||v.paused)draw();};
    const events:[string,()=>void][]=list?[['play',run],['playing',run],['pause',pause],['ended',pause],['seeked',draw],['seeking',draw],['timeupdate',still],['loadedmetadata',draw],['loadeddata',draw]]:[['loadedmetadata',draw]];
    events.forEach(([name,fn])=>video?.addEventListener(name,fn));
    if(list&&v&&!v.paused&&!v.ended)run();
    return()=>{halt();observer.disconnect();events.forEach(([name,fn])=>video?.removeEventListener(name,fn));redraw.current=()=>{};};
  },[driven,frames,video,mirror,bone,guide,joint,ring,guides,angles,exercise,labelBg,labelInk,trail,trailInk,smooth]);
  // Frame-prop mode (live webcam): repaint when a new result arrives without re-binding listeners.
  useEffect(()=>{if(!driven)redraw.current();},[frame,driven]);
  return <canvas ref={ref} className="pose-canvas" aria-hidden="true"/>;
}
type Rect={x:number;y:number;w:number;h:number};type Labels={rects:Rect[];w:number;h:number};
const hits=(a:Rect,b:Rect)=>a.x<b.x+b.w+3&&b.x<a.x+a.w+3&&a.y<b.y+b.h+3&&b.y<a.y+a.h+3;
/** Label pill kept inside the canvas; when it would cover an earlier label it steps further out along (dx,dy). */
function pill(ctx:CanvasRenderingContext2D,text:string,cx:number,cy:number,bg:string,ink:string,accent:string,labels:Labels,dx=0,dy=1){
  ctx.font='600 12px system-ui,-apple-system,"Segoe UI",sans-serif';
  const tw=ctx.measureText(text).width,pw=tw+12,ph=20,clampX=(x:number)=>Math.max(2,Math.min(labels.w-pw-2,x)),clampY=(y:number)=>Math.max(2,Math.min(labels.h-ph-2,y));
  const n=Math.hypot(dx,dy)||1,ux=dx/n,uy=dy/n;
  let box:Rect={x:clampX(cx-pw/2),y:clampY(cy-ph/2),w:pw,h:ph};
  for(let i=1;i<=8&&labels.rects.some(o=>hits(box,o));i++){const flip=i%2?1:-1,step=Math.ceil(i/2)*(ph+4)*flip;box={...box,x:clampX(cx-pw/2+ux*step),y:clampY(cy-ph/2+uy*step)};}
  labels.rects.push(box);
  const px=box.x,py=box.y;cx=px+pw/2;cy=py+ph/2;
  ctx.beginPath();ctx.roundRect?ctx.roundRect(px,py,pw,ph,6):ctx.rect(px,py,pw,ph);ctx.fillStyle=bg;ctx.fill();
  ctx.lineWidth=1.5;ctx.strokeStyle=accent;ctx.stroke();
  ctx.fillStyle=ink;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,cx,cy+.5);
}
/** Wedge between the two bones at the vertex, swept the short way, with the label on the bisector. */
function drawArc(ctx:CanvasRenderingContext2D,m:AngleMark,r:number,accent:string,bg:string,ink:string,labels:Labels){
  const [bx,by]=m.vertex,ta=Math.atan2(m.a[1]-by,m.a[0]-bx),tc=Math.atan2(m.c[1]-by,m.c[0]-bx);
  let diff=tc-ta;while(diff>Math.PI)diff-=Math.PI*2;while(diff<=-Math.PI)diff+=Math.PI*2;
  ctx.save();ctx.beginPath();ctx.moveTo(bx,by);ctx.arc(bx,by,r,ta,ta+diff,diff<0);ctx.closePath();
  ctx.globalAlpha=.28;ctx.fillStyle=accent;ctx.fill();ctx.globalAlpha=1;
  ctx.beginPath();ctx.arc(bx,by,r,ta,ta+diff,diff<0);ctx.lineWidth=m.primary?3:2;ctx.strokeStyle=accent;ctx.stroke();
  const mid=ta+diff/2,d=r+18;
  pill(ctx,`${JOINT_LABEL[m.joint]} ${Math.round(m.value)}°`,bx+Math.cos(mid)*d,by+Math.sin(mid)*d,bg,ink,accent,labels,Math.cos(mid),Math.sin(mid));
  ctx.restore();
}
/** Dashed vertical reference from the hip, the torso line, and the lean angle between them. */
function drawLean(ctx:CanvasRenderingContext2D,from:number[],to:number[],value:number,r:number,accent:string,bg:string,ink:string,labels:Labels){
  const len=Math.hypot(to[0]-from[0],to[1]-from[1]);if(len<1)return;
  ctx.save();ctx.strokeStyle=accent;ctx.lineWidth=1.5;ctx.setLineDash([5,5]);
  ctx.beginPath();ctx.moveTo(from[0],from[1]);ctx.lineTo(from[0],from[1]-len);ctx.stroke();ctx.setLineDash([]);
  const up=-Math.PI/2,tt=Math.atan2(to[1]-from[1],to[0]-from[0]),rr=r*1.6;let diff=tt-up;while(diff>Math.PI)diff-=Math.PI*2;while(diff<=-Math.PI)diff+=Math.PI*2;
  ctx.beginPath();ctx.arc(from[0],from[1],rr,up,tt,diff<0);ctx.lineWidth=2;ctx.stroke();
  const mid=up+diff/2,d=rr+20;
  pill(ctx,`몸통 ${Math.round(value)}°`,from[0]+Math.cos(mid)*d,from[1]+Math.sin(mid)*d-(Math.abs(diff)<.2?12:0),bg,ink,accent,labels,Math.cos(mid),Math.sin(mid));
  ctx.restore();
}
