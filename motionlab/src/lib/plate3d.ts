/* Plate report 3D mannequin (team template3 init3D/draw3D) on MotionLab VideoPose3D frames.
 * The server sends each video's team body_basis (standing-frame axes) and foot anchor; frames are oriented with it so
 * both people stand upright on one floor. Without it the camera axes are used (camera y assumed vertical). */
import type {PoseFrame} from './types.ts';
import type {PoseView} from './pose3dview.ts';

export type Vec3=[number,number,number];
export type PlatePoseFrame={basis:number[][];anchor:number[];upright:boolean};
/** VideoPose3D camera space is x right, y down, z away: flipping y and z keeps a right-handed y-up frame. */
const CAMERA_BASIS=[[1,0,0],[0,-1,0],[0,0,-1]];

export function validPoints(points:number[][]|undefined|null):points is number[][]{
 return !!points&&points.length===17&&points.every(p=>p.length>=3&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Number.isFinite(p[2]));
}
/** H36M joints in the display frame: oriented, feet on y=0 (per frame, team scale_floor), standing anchor at x=z=0. */
/** `scale` (bodyScale) resizes about the standing foot centre on the floor, so feet stay on the floor at the same spot. */
export function orientPose(points:number[][]|undefined|null,frame?:PlatePoseFrame|null,scale=1):Vec3[]|null{
 if(!validPoints(points))return null;
 const b=frame?.basis?.length===3?frame.basis:CAMERA_BASIS,a=frame?.anchor??[0,0];
 const out=points.map(p=>[0,1,2].map(r=>b[r][0]*p[0]+b[r][1]*p[1]+b[r][2]*p[2]) as Vec3);
 const floor=Math.min(out[3][1],out[6][1]);
 return out.map(([x,y,z])=>[(x-a[0])*scale,(y-floor)*scale,(z-a[1])*scale]);
}

/** Display body length: ankle→knee→hip (mean of both legs) + pelvis→thorax + thorax→head top. About 1.5 for a
 * standing ~1.7 m person in VideoPose3D units, which the 3D camera framing assumes. */
export const BODY_CHAIN=1.5;
/** VideoPose3D has no metric scale: the size of its output follows how big the person looks in the frame (the same
 * kind of body came out 1.48 in a landscape and 2.02 in a portrait video). For the mannequins both people are scaled
 * to BODY_CHAIN using the video's median body length (posture and angles are unchanged). 1 when there is too little 3D. */
export function bodyScale(frames:readonly {keypoints3d?:number[][]|null}[]|undefined|null):number{
 const lengths:number[]=[];
 for(const f of frames??[]){
  const p=f.keypoints3d;if(!validPoints(p))continue;
  const d=(i:number,j:number)=>Math.hypot(p[i][0]-p[j][0],p[i][1]-p[j][1],p[i][2]-p[j][2]);
  lengths.push((d(3,2)+d(2,1)+d(6,5)+d(5,4))/2+d(0,8)+d(8,10));
 }
 if(lengths.length<5)return 1;
 lengths.sort((x,y)=>x-y);
 const mid=lengths.length>>1,median=lengths.length%2?lengths[mid]:(lengths[mid-1]+lengths[mid])/2;
 return median>1e-6?Math.min(3,Math.max(1/3,BODY_CHAIN/median)):1;
}

/** Team mannequin parts translated to H36M ids (MP 11/12 shoulders -> 11/14, 23/24 hips -> 4/1, ...). */
export const MANNEQUIN_SEGMENTS:[number,number,number][]=[[11,12,.045],[12,13,.04],[14,15,.045],[15,16,.04],[4,5,.065],[5,6,.05],[1,2,.065],[2,3,.05],[11,14,.05],[4,1,.07]];
export const MANNEQUIN_BALLS=[11,14,12,15,4,1,5,2,6,3];
const mid=(a:Vec3,b:Vec3):Vec3=>[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];
export function torsoEnds(p:Vec3[]){return {hips:mid(p[1],p[4]),shoulders:mid(p[11],p[14]),neck:p[9],head:mid(p[9],p[10])};}
/** Team bar: through the wrists, horizontal along the shoulder line (back squat / deadlift / bench grip). */
export function barPose(p:Vec3[]):{center:Vec3;dir:Vec3}{
 const center=mid(p[13],p[16]),dx=p[14][0]-p[11][0],dz=p[14][2]-p[11][2],n=Math.hypot(dx,dz);
 return {center,dir:n>1e-6?[dx/n,0,dz/n]:[1,0,0]};
}
/** Team view presets (setView): 측면/정면/위/뒤. Front = +z (the toe direction), side = -x. */
export type PlateView=PoseView|'top';
export const VIEW_YAW:Record<PlateView,number>={front:Math.PI/2,side:Math.PI,back:-Math.PI/2,top:Math.PI-.01};
export const VIEW_PITCH:Record<PlateView,number>={front:.12,side:.12,back:.2,top:1.3};
export const VIEW_LABELS:[PlateView,string][]=[['side','측면'],['front','정면'],['top','위'],['back','뒤']];
export function orbit(yaw:number,pitch:number,dist:number,target:Vec3):Vec3{
 return [target[0]+dist*Math.cos(pitch)*Math.cos(yaw),target[1]+dist*Math.sin(pitch),target[2]+dist*Math.cos(pitch)*Math.sin(yaw)];
}
/** Team draw3D: side-by-side people are shifted perpendicular to the view direction (mine -offset, reference +offset). */
export function pairOffset(yaw:number,side:boolean,gap=.5):[number,number]{
 return side?[Math.sin(yaw)*gap,-Math.cos(yaw)*gap]:[0,0];
}
/** Wrist paths (H36M 13 left / 16 right) of the current rep up to `time`, in the same display frame. */
export function orientedWristTrails(frames:PoseFrame[],reps:{start:number;end:number}[],time:number,frame?:PlatePoseFrame|null,scale=1){
 const start=reps.find(r=>time>=r.start&&time<=r.end)?.start??time-2,left:(Vec3|null)[]=[],right:(Vec3|null)[]=[];let last=-Infinity;
 for(const f of frames){
  if(f.time<start||f.time>time)continue;
  const p=orientPose(f.keypoints3d,frame,scale);
  if(!p||f.time-last>.3){if(left.at(-1))left.push(null);if(right.at(-1))right.push(null);}
  if(!p)continue;
  if((f.keypoints?.[9]?.[2]??0)>=.35)left.push(p[13]);else if(left.at(-1))left.push(null);
  if((f.keypoints?.[10]?.[2]??0)>=.35)right.push(p[16]);else if(right.at(-1))right.push(null);
  last=f.time;
 }
 return {left,right};
}
