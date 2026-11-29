import type {PoseFrame} from './types';
import {displayFrames} from './smoothing.ts';

/** Normalised [x, y] image point of the tracked wrist; null breaks the line (wrist hidden or a tracking gap). */
export type PathPoint=[number,number]|null;

/** Path of one wrist (COCO 9 left / 10 right) from the start of the repetition being played — or the last `back` seconds outside
 * a repetition — up to `time`. It is the estimated wrist joint, not a tracked barbell. One wrist is used for the whole video (the
 * one with the higher mean confidence over all frames) so the line never switches hands while it plays, not even at a rep end. Frames where it is below `minConf` and gaps longer than `maxGap` seconds break the line instead of bridging it. `now` is the
 * blended pose being drawn (poseAt); its wrist ends the line so the line reaches the drawn joint between analysed frames. */
export function wristPath(source:PoseFrame[],reps:{start:number;end:number}[],time:number,now:PoseFrame|null=null,back=2,minConf=.25,maxGap=.25,side:'left'|'right'|'best'='best'):PathPoint[]{
 const frames=displayFrames(source);
 const rep=reps.find(r=>time>=r.start&&time<=r.end),start=rep?rep.start:time-back;
 const mean=(i:number)=>{const c=frames.map(f=>f.keypoints?.[i]?.[2]).filter((v):v is number=>Number.isFinite(v));return c.length?c.reduce((a,b)=>a+b,0)/c.length:0;};
 const wrist=side==='left'?9:side==='right'?10:mean(10)>mean(9)?10:9;
 const out:PathPoint[]=[];let last=-Infinity;
 const brk=()=>{if(out.length&&out[out.length-1]!==null)out.push(null);};
 for(const f of frames){
  if(f.time<start||f.time>time)continue;
  const p=f.keypoints?.[wrist];
  if(!p||!(p[2]>=minConf)){brk();continue;}
  if(f.time-last>maxGap)brk();
  out.push([p[0],p[1]]);last=f.time;
 }
 while(out.length&&out[out.length-1]===null)out.pop();
 const q=now?.keypoints?.[wrist],end=out[out.length-1];
 if(q&&q[2]>=minConf&&time-last<=maxGap&&!(end&&end[0]===q[0]&&end[1]===q[1]))out.push([q[0],q[1]]);
 return out;
}
