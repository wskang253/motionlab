import type {Exercise} from './types';

/** Joint angles and body-line metrics computed in the browser from RTMPose keypoints ([x,y] normalised to the video, conf): the
 * COCO17 body points, followed by the six Halpe26 foot points when the frame has them (frame.foot_keypoints, see withFeet).
 * Values are geometric estimates from a 2D image, not a form score. Ankle angle and foot flatness/fore-aft metrics need those
 * foot points; analyses without them (older COCO17-only model) list the labels in UNSUPPORTED instead of guessing. */
export type Point=[number,number];
export type Side='left'|'right';
export type JointName='knee'|'hip'|'elbow'|'shoulder'|'ankle';
export type View='front'|'side'|'unknown';
export type MetricKey='knee'|'hip'|'elbow'|'shoulder'|'ankle'|'torso_lean'|'torso_side_tilt'|'neck_lean'|'head_hip_line'|'elbow_angle_avg'|'knee_align'|'foot_width'|'foot_x_asymmetry'|'foot_flatness'|'foot_foreaft_asymmetry'|'hand_width'|'hand_height_diff'|'shoulder_height_diff'|'wrist_shoulder_y_diff';
export type MetricGroup='joint'|'foot'|'upper'|'head';
export type Metric={key:MetricKey;group:MetricGroup;label:string;value:number;unit:'°'|'×'|'%';hint:string};
export type AngleMark={joint:JointName;side:Side;vertex:Point;a:Point;c:Point;value:number;primary:boolean};
export type LineMark={key:'torso_lean'|'neck_lean';from:Point;to:Point;value:number};

export const MIN_CONF=.35;
/** Foot points in the combined array [...keypoints(17), ...foot_keypoints(6)] (Halpe26 indices 20–25, same order). */
export const FOOT_INDEX={lBigToe:17,rBigToe:18,lSmallToe:19,rSmallToe:20,lHeel:21,rHeel:22};
const IDX={nose:0,lEar:3,rEar:4,lSho:5,rSho:6,lElb:7,rElb:8,lWri:9,rWri:10,lHip:11,rHip:12,lKnee:13,rKnee:14,lAnk:15,rAnk:16,...FOOT_INDEX};
export const TRIPLES:Record<JointName,Record<Side,[number,number,number]>>={
 knee:{left:[11,13,15],right:[12,14,16]},
 hip:{left:[5,11,13],right:[6,12,14]},
 elbow:{left:[5,7,9],right:[6,8,10]},
 shoulder:{left:[7,5,11],right:[8,6,12]},
 ankle:{left:[13,15,17],right:[14,16,18]}, // knee–ankle–big toe: needs the foot points
};
export const PRIMARY_JOINT:Record<Exercise,JointName>={squat:'knee',bench_press:'elbow',deadlift:'hip'};
/** Joints drawn on the video per exercise, most relevant first (keeps the overlay readable). */
export const OVERLAY_JOINTS:Record<Exercise,JointName[]>={squat:['knee','hip','ankle'],bench_press:['elbow','shoulder'],deadlift:['hip','knee']};
export const JOINT_LABEL:Record<JointName,string>={knee:'무릎',hip:'고관절',elbow:'팔꿈치',shoulder:'어깨',ankle:'발목'};
/** Foot metrics that need the foot points; listed instead of guessed when a frame has none (see missingFootMetrics). */
export const UNSUPPORTED=['발목 각도','발 앞뒤 차이','발바닥 기울기'];
/** Foot bones for drawing (combined indices): ankle–heel, ankle–big toe, heel–big toe (the sole line), big toe–small toe; left, right. */
export const FOOT_EDGES=[[15,21],[15,17],[21,17],[17,19],[16,22],[16,18],[22,18],[18,20]];

/** COCO17 keypoints followed by the six foot points when the frame has both complete, otherwise frame.keypoints unchanged. */
export function withFeet(frame:{keypoints?:number[][];foot_keypoints?:number[][]}|null|undefined):number[][]|undefined{
 const k=frame?.keypoints,f=frame?.foot_keypoints;
 return k?.length===17&&f?.length===6?[...k,...f]:k;
}
export const hasFeet=(keypoints:number[][]|undefined)=>(keypoints?.length??0)>=23;
/** Foot metric labels these keypoints cannot show (no foot points); none when the feet are present. */
export function missingFootMetrics(keypoints:number[][]|undefined):string[]{return hasFeet(keypoints)?[]:UNSUPPORTED;}

const deg=(r:number)=>r*180/Math.PI;
/** Interior angle at b in degrees (0–180), null when a bone has no length. */
export function angleAt(a:Point,b:Point,c:Point):number|null{
 const ux=a[0]-b[0],uy=a[1]-b[1],vx=c[0]-b[0],vy=c[1]-b[1],n=Math.hypot(ux,uy)*Math.hypot(vx,vy);
 if(n<1e-9)return null;
 return deg(Math.acos(Math.max(-1,Math.min(1,(ux*vx+uy*vy)/n))));
}
/** Angle of the from→to segment away from straight up (image y grows downward), 0–180. */
export function fromVertical(from:Point,to:Point):number|null{
 const dx=to[0]-from[0],dy=from[1]-to[1];
 if(Math.hypot(dx,dy)<1e-9)return null;
 return deg(Math.atan2(Math.abs(dx),dy));
}
/** Tilt of a left–right segment from horizontal, 0–90 regardless of which end is left. */
export function tilt(p:Point,q:Point):number|null{
 const dx=Math.abs(q[0]-p[0]),dy=Math.abs(q[1]-p[1]);
 if(Math.hypot(dx,dy)<1e-9)return null;
 return deg(Math.atan2(dy,dx));
}
const dist=(p:Point,q:Point)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
const mid=(p:Point,q:Point):Point=>[(p[0]+q[0])/2,(p[1]+q[1])/2];

/** Keypoints in a uniform pixel space: x scaled by aspect (width/height) so angles match what is on screen. */
export function pointsOf(keypoints:number[][]|undefined,aspect:number,minConf=MIN_CONF):(Point|null)[]{
 const k=Number.isFinite(aspect)&&aspect>0?aspect:1;
 return (keypoints||[]).map(p=>p&&p.length>=3&&p[2]>=minConf&&Number.isFinite(p[0])&&Number.isFinite(p[1])?[p[0]*k,p[1]]:null);
}
const conf=(keypoints:number[][],ids:number[])=>Math.min(...ids.map(i=>keypoints[i]?.[2]??0));

/** Front view when the shoulders are wide relative to the torso; side view when they overlap or the far one is hidden. */
export function viewOf(pts:(Point|null)[]):View{
 const ls=pts[IDX.lSho],rs=pts[IDX.rSho],lh=pts[IDX.lHip],rh=pts[IDX.rHip];
 const hip=lh&&rh?mid(lh,rh):lh||rh;if(!hip||(!ls&&!rs))return 'unknown';
 if(!ls||!rs)return 'side';
 const torso=dist(mid(ls,rs),hip);if(torso<1e-6)return 'unknown';
 return dist(ls,rs)/torso>=.35?'front':'side';
}

/** The side whose joint triple is most confidently tracked (camera-facing side in a side view). */
export function bestSide(keypoints:number[][],joint:JointName):Side|null{
 const l=conf(keypoints,TRIPLES[joint].left),r=conf(keypoints,TRIPLES[joint].right);
 if(Math.max(l,r)<MIN_CONF)return null;
 return l>=r?'left':'right';
}

function jointAngle(pts:(Point|null)[],joint:JointName,side:Side):number|null{
 const [a,b,c]=TRIPLES[joint][side].map(i=>pts[i]);
 return a&&b&&c?angleAt(a,b,c):null;
}

/** Arcs to draw on the video. Side view: one (best) side per joint. Front view: both visible sides. */
export function angleMarks(keypoints:number[][]|undefined,aspect:number,exercise:Exercise|null|undefined,joints?:JointName[]):AngleMark[]{
 if(!keypoints?.length)return [];
 const pts=pointsOf(keypoints,aspect),view=viewOf(pts),list=joints||(exercise?OVERLAY_JOINTS[exercise]:['knee','hip','elbow'] as JointName[]);
 const primary=exercise?PRIMARY_JOINT[exercise]:null,out:AngleMark[]=[];
 for(const joint of list){
  // From the front the foot points at the camera, so a 2D knee–ankle–toe angle means nothing there.
  if(joint==='ankle'&&view!=='side')continue;
  const best=bestSide(keypoints,joint);if(!best)continue;
  const sides:Side[]=view==='front'?['left','right']:[best];
  for(const side of sides){
   const [ia,ib,ic]=TRIPLES[joint][side],a=pts[ia],b=pts[ib],c=pts[ic];if(!a||!b||!c)continue;
   const value=angleAt(a,b,c);if(value===null)continue;
   out.push({joint,side,vertex:b,a,c,value,primary:joint===primary});
  }
 }
 return out;
}

/** Torso lean (hip→shoulder) and neck lean (shoulder→ear) on the best-tracked side. Side view only: from the front the shoulder
 * sits outside the hip and the ear inside the shoulder, so these lines lean even for an upright body. */
export function lineMarks(keypoints:number[][]|undefined,aspect:number):LineMark[]{
 if(!keypoints?.length)return [];
 const pts=pointsOf(keypoints,aspect),out:LineMark[]=[];
 if(viewOf(pts)!=='side')return out;
 const side=bestSide(keypoints,'hip')||'left',s=pts[side==='left'?IDX.lSho:IDX.rSho],h=pts[side==='left'?IDX.lHip:IDX.rHip],e=pts[side==='left'?IDX.lEar:IDX.rEar];
 if(s&&h){const v=fromVertical(h,s);if(v!==null)out.push({key:'torso_lean',from:h,to:s,value:v});}
 if(s&&e){const v=fromVertical(s,e);if(v!==null)out.push({key:'neck_lean',from:s,to:e,value:v});}
 return out;
}

const pair=(pts:(Point|null)[],l:number,r:number):[Point,Point]|null=>pts[l]&&pts[r]?[pts[l]!,pts[r]!]:null;

/** All metrics measurable on this frame. Front-only metrics (widths, left–right differences) are skipped in a side view,
 * where the two sides overlap and the ratios would be meaningless. Ankle angle and the foot sole/fore–aft metrics are side-view
 * only and need confidently tracked foot points (withFeet). */
export function frameMetrics(keypoints:number[][]|undefined,aspect:number,exercise?:Exercise|null):{view:View;metrics:Metric[]}{
 if(!keypoints?.length)return {view:'unknown',metrics:[]};
 const pts=pointsOf(keypoints,aspect),view=viewOf(pts),out:Metric[]=[];
 const add=(m:Omit<Metric,'value'>,value:number|null)=>{if(value!==null&&Number.isFinite(value))out.push({...m,value});};
 const primary=exercise?PRIMARY_JOINT[exercise]:null,order:JointName[]=primary?[primary,...(['knee','hip','elbow','shoulder'] as JointName[]).filter(j=>j!==primary)]:['knee','hip','elbow','shoulder'];
 if(view==='side')order.push('ankle'); // after the body joints; side view only (see angleMarks)
 for(const joint of order){
  const side=bestSide(keypoints,joint);if(!side)continue;
  add({key:joint,group:'joint',label:`${JOINT_LABEL[joint]} 각도`,unit:'°',hint:`${side==='left'?'왼쪽':'오른쪽'} · ${joint==='ankle'?'무릎-발목-엄지발가락 ':''}안쪽 각도`},jointAngle(pts,joint,side));
 }
 const lines=lineMarks(keypoints,aspect);
 const torso=lines.find(l=>l.key==='torso_lean'),neck=lines.find(l=>l.key==='neck_lean');
 add({key:'torso_lean',group:'joint',label:'몸통 기울기',unit:'°',hint:'엉덩이→어깨 선과 수직선 사이'},torso?.value??null);
 const side=bestSide(keypoints,'hip')||'left',s=pts[side==='left'?IDX.lSho:IDX.rSho],h=pts[side==='left'?IDX.lHip:IDX.rHip],e=pts[side==='left'?IDX.lEar:IDX.rEar];
 add({key:'neck_lean',group:'head',label:'목 기울기',unit:'°',hint:'어깨→귀 선과 수직선 사이'},neck?.value??null);
 // Head–hip line: how far the shoulder→ear direction bends away from the hip→shoulder (torso) direction.
 if(view==='side'&&s&&h&&e){const bend=angleAt(h,s,e);add({key:'head_hip_line',group:'head',label:'머리-엉덩이 정렬',unit:'°',hint:'몸통 연장선에서 머리가 벗어난 각도'},bend===null?null:180-bend);}
 const elbows=(['left','right'] as Side[]).map(sd=>conf(keypoints,TRIPLES.elbow[sd])>=MIN_CONF?jointAngle(pts,'elbow',sd):null).filter((v):v is number=>v!==null);
 if(elbows.length===2)add({key:'elbow_angle_avg',group:'head',label:'평균 팔꿈치 각도',unit:'°',hint:'양쪽 팔꿈치 평균'},(elbows[0]+elbows[1])/2);
 const knees=pair(pts,IDX.lKnee,IDX.rKnee),ankles=pair(pts,IDX.lAnk,IDX.rAnk),shoulders=pair(pts,IDX.lSho,IDX.rSho),hips=pair(pts,IDX.lHip,IDX.rHip),wrists=pair(pts,IDX.lWri,IDX.rWri);
 if(view==='side'){
  // Knee travel past the ankle, as a share of shin length (side view).
  const kSide=bestSide(keypoints,'knee'),k=kSide&&pts[kSide==='left'?IDX.lKnee:IDX.rKnee],a=kSide&&pts[kSide==='left'?IDX.lAnk:IDX.rAnk];
  if(k&&a&&dist(k,a)>1e-6)add({key:'knee_align',group:'foot',label:'무릎-발목 수평 거리',unit:'%',hint:'무릎과 발목의 수평 거리 ÷ 정강이 길이 (앞뒤 방향은 구분하지 않음)'},Math.abs(k[0]-a[0])/dist(k,a)*100);
  // Sole line (heel→big toe) against horizontal on the better-tracked foot. Image y grows downward, so a raised heel is positive.
  const lf=conf(keypoints,[IDX.lHeel,IDX.lBigToe]),rf=conf(keypoints,[IDX.rHeel,IDX.rBigToe]),fSide:Side|null=Math.max(lf,rf)>=MIN_CONF?(lf>=rf?'left':'right'):null;
  const heel=fSide&&pts[fSide==='left'?IDX.lHeel:IDX.rHeel],toe=fSide&&pts[fSide==='left'?IDX.lBigToe:IDX.rBigToe];
  if(heel&&toe&&dist(heel,toe)>=1e-6)add({key:'foot_flatness',group:'foot',label:'발바닥 기울기',unit:'°',hint:'뒤꿈치→엄지발가락 선과 수평선 사이 · +면 뒤꿈치가 들림'},deg(Math.atan2(toe[1]-heel[1],Math.abs(toe[0]-heel[0]))));
  // Fore–aft offset of the two foot centres (heel–big toe midpoints) as a share of the mean foot length.
  const lh=pts[IDX.lHeel],lt=pts[IDX.lBigToe],rh=pts[IDX.rHeel],rt=pts[IDX.rBigToe];
  if(lh&&lt&&rh&&rt){const len=(dist(lh,lt)+dist(rh,rt))/2;if(len>=1e-6)add({key:'foot_foreaft_asymmetry',group:'foot',label:'발 앞뒤 차이',unit:'%',hint:'두 발 중심의 앞뒤 거리 ÷ 발 길이'},Math.abs(mid(lh,lt)[0]-mid(rh,rt)[0])/len*100);}
 }
 if(view==='front'&&shoulders){
  const sw=dist(...shoulders);
  if(hips)add({key:'torso_side_tilt',group:'joint',label:'몸통 좌우 기울기',unit:'°',hint:'골반 중심→어깨 중심 선과 수직선 사이'},fromVertical(mid(...hips),mid(...shoulders)));
  if(knees&&ankles&&dist(...ankles)>1e-6)add({key:'knee_align',group:'foot',label:'무릎 간격 비율',unit:'×',hint:'무릎 사이 ÷ 발목 사이 (1보다 작으면 무릎이 안쪽)'},dist(...knees)/dist(...ankles));
  if(ankles&&sw>1e-6)add({key:'foot_width',group:'foot',label:'발 너비',unit:'×',hint:'발목 사이 ÷ 어깨 너비'},dist(...ankles)/sw);
  if(ankles&&hips&&sw>1e-6)add({key:'foot_x_asymmetry',group:'foot',label:'발 좌우 치우침',unit:'%',hint:'발 중심과 엉덩이 중심의 수평 차이 ÷ 어깨 너비'},Math.abs(mid(...ankles)[0]-mid(...hips)[0])/sw*100);
  if(wrists&&sw>1e-6)add({key:'hand_width',group:'upper',label:'그립 너비',unit:'×',hint:'손목 사이 ÷ 어깨 너비'},dist(...wrists)/sw);
  if(wrists)add({key:'hand_height_diff',group:'upper',label:'손 높이 차이',unit:'°',hint:'양 손목을 이은 선의 기울기'},tilt(...wrists));
  add({key:'shoulder_height_diff',group:'upper',label:'어깨 높이 차이',unit:'°',hint:'양 어깨를 이은 선의 기울기'},tilt(...shoulders));
  if(wrists&&hips){const torsoLen=dist(mid(...shoulders),mid(...hips));if(torsoLen>1e-6)add({key:'wrist_shoulder_y_diff',group:'upper',label:'손목-어깨 높이',unit:'%',hint:'(손목 높이 − 어깨 높이) ÷ 몸통 길이, +면 손목이 아래'},(mid(...wrists)[1]-mid(...shoulders)[1])/torsoLen*100);}
 }
 return {view,metrics:out};
}

/** How close two values are, for "기준 대비" hints only (not a score). */
export const TOLERANCE:Record<Metric['unit'],number>={'°':10,'×':.15,'%':12};
export function closeness(unit:Metric['unit'],mine:number,other:number):'similar'|'different'{
 return Math.abs(mine-other)<=TOLERANCE[unit]?'similar':'different';
}
export function formatMetric(m:{value:number;unit:Metric['unit']}){
 return m.unit==='×'?`${m.value.toFixed(2)}×`:m.unit==='%'?`${m.value.toFixed(0)}%`:`${m.value.toFixed(0)}°`;
}
export const VIEW_LABEL:Record<View,string>={front:'정면 촬영',side:'측면 촬영',unknown:'방향 확인 중'};
