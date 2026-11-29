import type {PoseFrame} from './types';
export type PoseView='front'|'side'|'back';
export type PoseGuides={shoulders:boolean;hips:boolean;knees:boolean;pelvis:boolean;chest:boolean};
export const DEFAULT_GUIDES:PoseGuides={shoulders:false,hips:false,knees:false,pelvis:false,chest:false};
export type Trail3D=([number,number,number]|null)[];
export function validPose(points:number[][]|undefined):points is number[][] {
 return !!points&&points.length===17&&points.every(p=>p.length>=3&&p.slice(0,3).every(Number.isFinite));
}
/** Fixed anatomical yaw from a reference frame, not a reorientation at every frame. */
export function bodyYaw(points:number[][]|undefined){
 if(!validPose(points))return 0;
 const dx=points[11][0]-points[14][0],dz=-(points[11][2]-points[14][2]);
 return Math.hypot(dx,dz)>1e-6?Math.atan2(dz,dx):0;
}
/** H36M left wrist=13/right=16. Pelvis-relative trajectory, not world-space bar tracking. */
export function wristTrail3D(frames:PoseFrame[],reps:{start:number;end:number}[],time:number,side:'left'|'right'|'best'='best'):Trail3D {
 const mean=(i:number)=>frames.reduce((sum,f)=>sum+(f.keypoints?.[i]?.[2]||0),0);
 const left=side==='left'||side==='best'&&mean(9)>=mean(10),wrist=left?13:16,confidence=left?9:10;
 const start=reps.find(r=>time>=r.start&&time<=r.end)?.start??time-2;
 const out:Trail3D=[];let last=-Infinity;
 const gap=()=>{if(out.length&&out.at(-1)!==null)out.push(null);};
 for(const f of frames){
  if(f.time<start||f.time>time)continue;
  if(!validPose(f.keypoints3d)||!(f.keypoints?.[confidence]?.[2]>=.35)){gap();continue;}
  if(f.time-last>.3)gap();
  const p=f.keypoints3d[wrist],o=f.keypoints3d[0];
  out.push([p[0]-o[0],-(p[1]-o[1]),-(p[2]-o[2])]);last=f.time;
 }
 return out;
}

export function wristTrails3D(frames:PoseFrame[],reps:{start:number;end:number}[],time:number){return {left:wristTrail3D(frames,reps,time,'left'),right:wristTrail3D(frames,reps,time,'right')};}
/** Ground-parallel bench guide, along the projected pelvis-to-chest direction. */
export function guideAxis(points:number[][],bench:boolean):[number,number,number]{
 if(!bench)return [0,1,0];
 const x=points[8][0]-points[0][0],z=-(points[8][2]-points[0][2]),n=Math.hypot(x,z);
 return n>1e-6?[x/n,0,z/n]:[1,0,0];
}
