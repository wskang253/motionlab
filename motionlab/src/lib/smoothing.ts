// "흔들림 보정": display-time joint smoothing. Saved results are never changed — the screens read frames through displayFrames()
// (nearestFrame, poseAt, wrist paths), so switching the setting off shows the analysed points exactly as before.
// Kalman joint filter (관절 안정화, team presentation 2026-11-19). Server twin: backend/app/kalman.py (same filter and constants).
import type {PoseFrame} from './types';

/** Joints below this score are not drawn (PoseCanvas) and are never used to smooth their neighbours. */
export const DRAW_MIN=.25;
/** Joints below this score are drawn faded: mostly a body part hidden behind the body in side views (measured: the far wrist and
 * elbow sit below 0.5 in 79–100% of frames of a side-view squat and shake 20–26% of the torso length frame to frame). */
export const UNCERTAIN=.5;
const SMOOTH_MIN=.3, GAP_FRAMES=2, MAX_STEP=.25;
/** Kalman constants, equal to backend/app/kalman.py Q_ACCEL / R_STD (chosen on the 466 labelled videos, SYS-11 §17). */
export const KALMAN_Q=.05, KALMAN_R=.008;

let enabled=true;
const listeners=new Set<()=>void>();
const KEY='motionlab.smoothing';
try{const v=globalThis.localStorage?.getItem(KEY);if(v==='off')enabled=false;}catch{/* private mode */}
export const smoothingEnabled=()=>enabled;
export function setSmoothing(on:boolean){enabled=on;try{globalThis.localStorage?.setItem(KEY,on?'on':'off');}catch{/* private mode */}listeners.forEach(l=>l());}
export function subscribeSmoothing(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}

type Points=number[][];
/** Fill short low-score gaps between confident, close frames with a straight line (score SMOOTH_MIN, drawn faded). */
function fillGaps(frames:PoseFrame[],get:(f:PoseFrame)=>Points|undefined,count:number):(Points|undefined)[]{
 const out=frames.map(f=>{const k=get(f);return k?.length===count?k.map(p=>[...p]):k;});
 for(let j=0;j<count;j++){
  const at=(i:number)=>{const k=out[i];return k&&k.length===count?k[j]:undefined;};
  for(let i=1;i<frames.length;i++){
   const p=at(i);if(!p||p[2]>=SMOOTH_MIN)continue;
   const a=i-1,pa=at(a);if(!pa||pa[2]<UNCERTAIN)continue;
   let b=i;while(b<frames.length&&b-i<GAP_FRAMES&&at(b)&&at(b)![2]<SMOOTH_MIN)b++;
   const pb=at(b);if(!pb||pb[2]<UNCERTAIN||frames[b].time-frames[a].time>MAX_STEP*(b-a))continue;
   for(let m=i;m<b;m++){const k=(frames[m].time-frames[a].time)/(frames[b].time-frames[a].time),q=at(m)!;q[0]=pa[0]+(pb[0]-pa[0])*k;q[1]=pa[1]+(pb[1]-pa[1])*k;q[2]=SMOOTH_MIN;}
   i=b;
  }
 }
 return out;
}
/** One joint set over the whole recording: gap filling, then the Kalman filter frame by frame (reset where a frame has no points). */
function smoothTrack(frames:PoseFrame[],get:(f:PoseFrame)=>Points|undefined,count:number):(Points|undefined)[]{
 const filled=fillGaps(frames,get,count),kalman=new KalmanPoints();
 return filled.map((k,i)=>{if(!k||k.length!==count){kalman.reset();return k;}return kalman.update(k,frames[i].time);});
}

export function smoothPoseFrames(frames:PoseFrame[]):PoseFrame[]{
 if(frames.length<3)return frames;
 const body=smoothTrack(frames,f=>f.keypoints,17),feet=smoothTrack(frames,f=>f.foot_keypoints,6);
 return frames.map((f,i)=>({...f,keypoints:body[i]??f.keypoints,...(f.foot_keypoints?{foot_keypoints:feet[i]??f.foot_keypoints}:{})}));
}

const cache=new WeakMap<PoseFrame[],PoseFrame[]>();
/** The frames the screens draw: smoothed (cached per analysis) while 흔들림 보정 is on, else the analysed frames themselves. */
export function displayFrames(frames:PoseFrame[]):PoseFrame[]{
 if(!enabled||!Array.isArray(frames))return frames;
 let done=cache.get(frames);if(!done){done=smoothPoseFrames(frames);cache.set(frames,done);}
 return done;
}

/** Constant-velocity Kalman filter per joint and axis: the previous position and speed predict the current one and the RTMPose
 * point corrects it (measurement std KALMAN_R ÷ confidence). Causal, so the live webcam uses it too. A joint below minConf passes
 * through unchanged and drops its state; a gap above maxGap seconds restarts every joint. Same arithmetic as backend/app/kalman.py. */
export class KalmanPoints{
 private x:(number[]|null)[]|null=null;private v:number[][]=[];private p:number[][][]=[];private t:number|null=null;
 private q:number;private r:number;private minConf:number;private maxGap:number;
 constructor(q=KALMAN_Q,r=KALMAN_R,minConf=.3,maxGap=.5){this.q=q;this.r=r;this.minConf=minConf;this.maxGap=maxGap;}
 reset(){this.x=null;this.v=[];this.p=[];this.t=null;}
 private fresh(){return [[this.r*this.r,0,1],[this.r*this.r,0,1]];}
 update(points:Points,time:number):Points{
  if(!points?.length)return points;
  const dt=this.t===null?0:time-this.t;
  if(this.t===null||dt<=0||dt>this.maxGap||!this.x||this.x.length!==points.length){
   this.x=points.map(p=>p[2]>=this.minConf?[p[0],p[1]]:null);this.v=points.map(()=>[0,0]);this.p=points.map(()=>this.fresh());this.t=time;return points;
  }
  this.t=time;const {q,r}=this;
  return points.map((pt,i)=>{
   if(pt[2]<this.minConf){this.x![i]=null;return pt;}
   const prev=this.x![i];if(!prev){this.x![i]=[pt[0],pt[1]];this.v[i]=[0,0];this.p[i]=this.fresh();return pt;}
   const r2=(r/Math.max(pt[2],this.minConf))**2,out=[0,0];
   for(let a=0;a<2;a++){
    let [pp,pv,vv]=this.p[i][a];const x=prev[a]+this.v[i][a]*dt;
    pp=pp+2*dt*pv+dt*dt*vv+q*dt**3/3;pv=pv+dt*vv+q*dt*dt/2;vv=vv+q*dt;
    const s=pp+r2,k0=pp/s,k1=pv/s,innovation=pt[a]-x;
    out[a]=x+k0*innovation;this.v[i][a]+=k1*innovation;
    this.p[i][a]=[(1-k0)*pp,(1-k0)*pv,vv-k1*pv];
   }
   this.x![i]=out;return [out[0],out[1],pt[2],...pt.slice(3)];
  });
 }
}
