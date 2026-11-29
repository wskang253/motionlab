import type {FeatureKey} from '../../lib/dtw';
import type {PoseFrame} from '../../lib/types';

export type SyncMethod='repetition'|'time';
export type ViewMode='2d'|'3d'|'split'|'overlay';
export type PhaseName='lowering'|'bottom'|'rising'|'lockout';
export type PhaseKey='all'|PhaseName;
export type Range={start:number;end:number};
export type MappedMethod='dtw'|'phase'|'repetition'|'time'|'waiting'|'hold';
export const JOINTS:{key:FeatureKey;name:string}[]=[{key:'knee',name:'무릎'},{key:'hip',name:'고관절'},{key:'elbow',name:'팔꿈치'}];
export const EDGES=[[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16],[0,1],[0,2],[1,3],[2,4]];
export const clampTo=(v:number,lo:number,hi:number)=>Math.min(Math.max(v,lo),Math.max(lo,hi));
/** m:ss.s — phases last fractions of a second, so whole seconds are too coarse here. */
export const clock=(t:number=0)=>{const s=Math.max(0,t);return `${Math.floor(s/60)}:${(s%60).toFixed(1).padStart(4,'0')}`;};
export const secs=(t:number)=>`${t.toFixed(t<10?2:1)}초`;
export const METHOD_TEXT:Record<MappedMethod,string>={dtw:'DTW 정렬 적용 중',phase:'단계 비례로 맞추는 중',repetition:'반복 비례로 맞추는 중',time:'영상 시간 기준',waiting:'비교 영상 대기',hold:'반복 사이 · 멈춤'};
/** Subject particle 이/가 for a Korean word (final consonant check). */
export const subject=(word:string)=>{const c=word.charCodeAt(word.length-1);return `${word}${c>=0xac00&&c<=0xd7a3&&(c-0xac00)%28?'이':'가'}`;};
/** Plain-language tempo for a ratio of the other side's time ÷ my time (>1: the other side moves more slowly). `other` names that side (기준 동작 / 이전 기록 …). */
export const tempoText=(r:number|null,other='기준 동작')=>r===null||!Number.isFinite(r)||r<=0?'':r>1.08?`${subject(other)} ${r.toFixed(1)}배 더 천천히`:r<.92?`내가 ${(1/r).toFixed(1)}배 더 천천히`:'비슷한 속도';
/** Mean reference repetition length ÷ mean my repetition length over all completed reps; null when either side has none. */
export function meanTempoRatio(mine:Range[],reference:Range[]):number|null{
 const mean=(reps:Range[])=>{const d=reps.map(r=>r.end-r.start).filter(v=>Number.isFinite(v)&&v>0);return d.length?d.reduce((a,b)=>a+b,0)/d.length:null;};
 const a=mean(mine),b=mean(reference);return a&&b?b/a:null;
}
/** Linear interpolation of a joint angle between the nearest tracked frames (gaps over 0.4s stay empty). */
export function angleAt(frames:PoseFrame[],time:number,key:string):number|null{
 if(!frames.length)return null;
 let lo=0,hi=frames.length-1;while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(frames[mid].time<=time)lo=mid;else hi=mid-1;}
 const at=(i:number)=>{const v=frames[i]?.angles?.[key];return Number.isFinite(v)?v:null;};
 let a=lo,b=lo+1;if(frames[lo].time>time)b=lo;
 while(a>=0&&at(a)===null&&time-frames[a].time<.4)a--;while(b<frames.length&&at(b)===null&&frames[b].time-time<.4)b++;
 const va=a>=0&&a!==b?at(a):null,vb=b<frames.length?at(b):null;
 if(va!==null&&vb!==null){const ta=frames[a].time,tb=frames[b].time;if(time===ta)return va;if(time===tb)return vb;if(tb-ta>.4+1e-9)return null;return tb>ta?va+(vb-va)*clampTo((time-ta)/(tb-ta),0,1):va;}
 if(va!==null&&time-frames[a].time<.4)return va;if(vb!==null&&frames[b].time-time<.4)return vb;return null;
}
/** SVG path with gaps where a point is missing. */
export function linePath(points:([number,number]|null)[]){let d='',open=false;for(const p of points){if(!p){open=false;continue;}d+=`${open?'L':'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;open=true;}return d;}
/** One aspect ratio for both video cells so the two panels line up: the narrower (taller) of the two videos, kept between 9:16
 * and 16:9 so a portrait phone clip is not shrunk into a landscape box. 4:3 until a video's size is known. */
export function cellAspect(...ratios:(number|null|undefined)[]):number{
 const known=ratios.filter((r):r is number=>typeof r==='number'&&Number.isFinite(r)&&r>0);
 return known.length?clampTo(Math.min(...known),9/16,16/9):4/3;
}
