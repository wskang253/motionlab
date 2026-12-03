import type {Exercise,PoseFrame} from './types';
import {JOINT_LABEL,PRIMARY_JOINT,closeness,frameMetrics,withFeet,type JointName} from './posemetrics.ts';

/** Live "follow a video" helpers: the webcam pose is compared with the reference video's analysed pose at (reference clock − lag).
 * Lag exists because people react to what they see; differences are reference hints, never a form score. */
export const DEFAULT_LAG=.3;
export const LAG_RANGE={min:0,max:1.5,step:.1};

/** Reference (media) time to compare against. `lag` is the follower's reaction delay in wall-clock seconds, so it covers
 * lag×rate of media time at a slowed playback rate. Before 0 it clamps, or — once a looping video has wrapped — continues
 * from the end of the previous cycle (`wrapDuration`). */
export function laggedTime(refTime:number,lag:number,rate=1,wrapDuration:number|null=null):number{
 const t=Number.isFinite(refTime)?refTime:0,back=(Number.isFinite(lag)?Math.max(0,lag):0)*(Number.isFinite(rate)&&rate>0?rate:1),at=t-back;
 if(at>=0)return at;
 return wrapDuration&&wrapDuration>back?wrapDuration+at:0;
}

/** The webcam is shown mirrored; mirror the pose too (body and foot points) so overlays match what the user sees. Angles are
 * unchanged. Missing foot points stay missing. */
export function mirrorFrame(frame:PoseFrame|null):PoseFrame|null{
 if(!frame)return null;
 const flip=(points:number[][])=>points.map(p=>p&&p.length>=2?[1-p[0],...p.slice(1)]:p);
 return {...frame,keypoints:flip(frame.keypoints),...(frame.foot_keypoints&&{foot_keypoints:flip(frame.foot_keypoints)})};
}

export type JointDiff={joint:JointName;label:string;mine:number;ref:number;diff:number;state:'similar'|'different'};

/** Primary joint (squat knee, bench elbow, deadlift hip) of both poses, each on its own best-tracked side. */
export function primaryDiff(mine:PoseFrame|null,mineAspect:number,ref:PoseFrame|null,refAspect:number,exercise:Exercise):JointDiff|null{
 const joint=PRIMARY_JOINT[exercise];
 const a=frameMetrics(withFeet(mine),mineAspect,exercise).metrics.find(m=>m.key===joint);
 const b=frameMetrics(withFeet(ref),refAspect,exercise).metrics.find(m=>m.key===joint);
 if(!a||!b)return null;
 return {joint,label:`${JOINT_LABEL[joint]} 각도`,mine:a.value,ref:b.value,diff:a.value-b.value,state:closeness('°',a.value,b.value)};
}

/** Running summary of a follow session (primary joint only). */
export type FollowStats={count:number;sumAbs:number;similar:number;maxAbs:number};
export const EMPTY_STATS:FollowStats={count:0,sumAbs:0,similar:0,maxAbs:0};
export function addSample(stats:FollowStats,diff:JointDiff|null):FollowStats{
 if(!diff||!Number.isFinite(diff.diff))return stats;
 const abs=Math.abs(diff.diff);
 return {count:stats.count+1,sumAbs:stats.sumAbs+abs,similar:stats.similar+(diff.state==='similar'?1:0),maxAbs:Math.max(stats.maxAbs,abs)};
}
export function summarize(stats:FollowStats){
 return stats.count?{count:stats.count,meanAbs:stats.sumAbs/stats.count,similarRatio:stats.similar/stats.count,maxAbs:stats.maxAbs}:null;
}

/** Gauge position 0..1 for a signed difference, centred at 0.5 and saturating at ±range degrees. */
export function gauge(diff:number,range=40):number{
 if(!Number.isFinite(diff))return .5;
 return Math.min(1,Math.max(0,.5+diff/(2*range)));
}

/** Direction hint in plain words for the primary joint: positive diff = my joint is more open (straighter) than the reference. */
export function diffHint(d:JointDiff):string{
 if(d.state==='similar')return '기준 영상과 비슷해요';
 const name=JOINT_LABEL[d.joint],code=name.charCodeAt(name.length-1)-0xac00,object=`${name}${code>=0&&code%28?'을':'를'}`;
 return `기준보다 ${object} ${d.diff>0?'덜':'더'} 굽혔어요`;
}

/** Body parts compared in follow mode per exercise (primary joint first). Shoulder is left out for squat and deadlift: the
 * arm only holds the bar there, so its angle says little about following the movement. */
export const FOLLOW_KEYS:Record<Exercise,FollowKey[]>={squat:['knee','hip','torso_lean'],bench_press:['elbow','shoulder'],deadlift:['hip','knee','torso_lean']};
export type FollowKey=JointName|'torso_lean';
export type FollowDiff={key:FollowKey;label:string;mine:number;ref:number;diff:number;state:'similar'|'different';hint:string};

const object=(name:string)=>{const code=name.charCodeAt(name.length-1)-0xac00;return `${name}${code>=0&&code%28?'을':'를'}`;};
/** Short instruction for one difference. Joint angle: positive diff = my joint is straighter than the reference.
 * Torso lean (from vertical): positive diff = I lean further forward than the reference. */
export function followHint(key:FollowKey,diff:number,state:'similar'|'different'):string{
 if(key==='torso_lean'){
  if(state==='similar')return '상체 기울기가 기준과 비슷해요';
  return diff>0?'상체를 조금 더 세워 보세요':'상체를 조금 더 숙여 보세요';
 }
 const name=JOINT_LABEL[key];
 if(state==='similar')return `${name} 각도가 기준과 비슷해요`;
 return `${object(name)} 더 ${diff>0?'굽혀':'펴'} 보세요`;
}

/** Every compared body part of both poses, largest difference first (different before similar). Each pose is measured on its
 * own best-tracked side; parts missing in either pose are skipped. ±10° counts as similar (posemetrics TOLERANCE). */
export function followDiffs(mine:PoseFrame|null,mineAspect:number,ref:PoseFrame|null,refAspect:number,exercise:Exercise):FollowDiff[]{
 if(!mine||!ref)return [];
 const a=frameMetrics(withFeet(mine),mineAspect,exercise).metrics,b=frameMetrics(withFeet(ref),refAspect,exercise).metrics,out:FollowDiff[]=[];
 for(const key of FOLLOW_KEYS[exercise]){
  const m=a.find(x=>x.key===key),r=b.find(x=>x.key===key);
  if(!m||!r)continue;
  const diff=m.value-r.value,state=closeness('°',m.value,r.value);
  out.push({key,label:key==='torso_lean'?'상체 기울기':`${JOINT_LABEL[key]} 각도`,mine:m.value,ref:r.value,diff,state,hint:followHint(key,diff,state)});
 }
 return out.sort((x,y)=>(x.state===y.state?0:x.state==='different'?-1:1)||Math.abs(y.diff)-Math.abs(x.diff));
}

/** What to say/show right now: the largest difference, or null when every compared part is within ±10°. The key carries the
 * direction so a voice cue repeats only when the same correction persists. */
export function followCue(diffs:FollowDiff[]):{key:string;text:string}|null{
 const top=diffs.find(d=>d.state==='different');
 return top?{key:`${top.key}:${top.diff>0?'+':'-'}`,text:top.hint}:null;
}
