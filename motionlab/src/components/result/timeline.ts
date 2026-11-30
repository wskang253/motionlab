import type {Exercise,PoseFrame,Repetition} from '../../lib/types';
import {phaseLabel} from '../../lib/types.ts';
import {displayFrames} from '../../lib/smoothing.ts';
import {phaseTitle} from '../../lib/comparison.ts';
import {PRIMARY,mergePhases} from '../../lib/dtw.ts';

export const ANGLE_NAMES:Record<string,string>={knee:'무릎 각도',hip:'고관절 각도',elbow:'팔꿈치 각도',torso:'몸통 기울기'};
export const JOINT_SHORT:Record<string,string>={knee:'무릎',hip:'고관절',elbow:'팔꿈치',torso:'몸통'};
export const primaryAngle=(exercise:Exercise)=>PRIMARY[exercise]??'knee';
/** Largest gap (s) between analysed frames that is still interpolated; longer gaps mean tracking was lost. */
const MAX_GAP=.25;

/** 2D keypoints are [x,y,score]: blend x/y, keep the lower score. 3D keypoints blend every coordinate. */
function lerpPoints(a:number[][]|undefined,b:number[][]|undefined,k:number,scored:boolean){
 if(!a?.length||!b?.length||a.length!==b.length)return a;
 return a.map((p,i)=>{const q=b[i];if(!q||p.length!==q.length)return p;return p.map((v,j)=>scored&&j===2?Math.min(v,q[j]):v+(q[j]-v)*k);});
}
/** Pose at media time: linear blend of the two neighbouring analysed frames (keypoints, foot points, 3D), nearest frame across
 * tracking gaps. Foot points blend only when both frames have the same number of them, else frame a's stay (absent stays absent). */
export function poseAt(source:PoseFrame[],time:number):PoseFrame|null{
 const frames=displayFrames(source);
 if(!frames.length)return null;
 if(time<=frames[0].time)return frames[0];
 let low=0,high=frames.length-1;
 while(low<high){const mid=Math.ceil((low+high)/2);if(frames[mid].time<=time)low=mid;else high=mid-1;}
 const a=frames[low],b=frames[low+1];
 if(!b||b.time-a.time>MAX_GAP||b.time<=a.time||!a.keypoints?.length||!b.keypoints?.length)return a;
 const k=(time-a.time)/(b.time-a.time);
 return {...a,keypoints:lerpPoints(a.keypoints,b.keypoints,k,true)??a.keypoints,...(a.foot_keypoints&&{foot_keypoints:lerpPoints(a.foot_keypoints,b.foot_keypoints,k,true)}),keypoints3d:a.keypoints3d&&b.keypoints3d?lerpPoints(a.keypoints3d,b.keypoints3d,k,false):a.keypoints3d};
}

/** Korean phase name for a live/recorded frame; merged comparison phases use the exercise-specific titles. */
export function framePhase(exercise:Exercise,phase:string|undefined):string{
 if(!phase)return '분석 대기';
 if(phase==='lowering'||phase==='bottom'||phase==='rising')return phaseTitle(exercise,phase);
 if(phase==='complete')return '반복 완료';
 if(phase==='ready')return '준비 자세';
 return phaseLabel(phase);
}

export type RepSummary={index:number;start:number;end:number;duration:number;quality:number;min:number|null;max:number|null;phases:{name:string;title:string;duration:number}[]};
/** Per-rep numbers for the UI. Min/max come from the server metrics when present, else from the analysed frames inside the rep. */
export function repSummaries(exercise:Exercise,reps:Repetition[],frames:PoseFrame[]):RepSummary[]{
 const key=primaryAngle(exercise);
 return reps.map((rep,i)=>{
  const m=rep.metrics||{},fromFrames=frames.filter(f=>f.time>=rep.start&&f.time<=rep.end).map(f=>f.angles?.[key]).filter((v):v is number=>Number.isFinite(v));
  const min=Number.isFinite(m[`min_${key}_angle`])?m[`min_${key}_angle`]:fromFrames.length?Math.min(...fromFrames):null;
  const max=Number.isFinite(m[`max_${key}_angle`])?m[`max_${key}_angle`]:fromFrames.length?Math.max(...fromFrames):null;
  let phases:RepSummary['phases']=[];try{phases=mergePhases(rep).map(p=>({name:p.name,title:phaseTitle(exercise,p.name),duration:p.end-p.start}));}catch{phases=[];}
  return {index:i,start:rep.start,end:rep.end,duration:Number.isFinite(rep.duration)?rep.duration:rep.end-rep.start,quality:rep.quality,min,max,phases};
 });
}

export type AngleSeries={key:string;points:([number,number]|null)[]};
/** Angle-over-time series per joint; gaps (untracked frames or >0.5 s holes) become nulls so lines break instead of bridging. */
export function angleSeries(frames:PoseFrame[],keys:string[]):AngleSeries[]{
 return keys.map(key=>{const points:([number,number]|null)[]=[];let last=-Infinity;
  frames.forEach(f=>{const v=f.angles?.[key];if(!Number.isFinite(v)){if(points.length&&points[points.length-1]!==null)points.push(null);return;}if(f.time-last>.5&&points.length&&points[points.length-1]!==null)points.push(null);points.push([f.time,v]);last=f.time;});
  return {key,points};});
}
export const availableAngles=(frames:PoseFrame[])=>['knee','hip','elbow','torso'].filter(k=>frames.some(f=>Number.isFinite(f.angles?.[k])));
export const percent=(n:number|null|undefined)=>`${Math.round(Math.max(0,Math.min(1,n||0))*100)}%`;
/** Tracking confidence wording: share of frames where the joints were found, not a posture score. */
export function trackingLevel(ratio:number|null|undefined):{label:string;tone:'good'|'fair'|'low'}{
 const r=ratio||0;return r>=.8?{label:'안정적으로 추적',tone:'good'}:r>=.5?{label:'일부 구간 추적 끊김',tone:'fair'}:{label:'추적이 자주 끊김',tone:'low'};
}

/** Mean repetition duration in seconds, null without repetitions. */
export function averageRepSeconds(reps:Repetition[]):number|null{
 const d=reps.map(r=>Number.isFinite(r.duration)?r.duration:r.end-r.start).filter(v=>Number.isFinite(v)&&v>0);
 return d.length?d.reduce((a,b)=>a+b,0)/d.length:null;
}
/** The analyser always opens with "how reps are counted" and closes with "quality is tracking confidence" (counter.py feedback()).
 * The summary shows only the messages in between — tracking, camera and partial-rep notes about this video. */
const STANDING_NOTES=['선택한 종목의 관절 각도와 단계 전환으로 반복을 계산합니다','관절 경로 횟수는 팀이 학습한 ST-GCN/TCN','품질 수치는 관절 추적 신뢰도'];
export const keyNotes=(feedback:string[]|null|undefined)=>(feedback||[]).filter(m=>m&&!STANDING_NOTES.some(n=>m.startsWith(n)));
