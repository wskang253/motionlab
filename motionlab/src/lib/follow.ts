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
