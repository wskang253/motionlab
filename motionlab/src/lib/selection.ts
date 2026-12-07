import type {Exercise,LiveTarget,PoseFrame} from './types';

/** Choosing the exerciser when several people are visible (CONTRACT.md · needs_selection, live target). Pure helpers: the boxes and
 * hold times come from the server's detections; nothing here invents a person or a pose. Boxes are [x1,y1,x2,y2] normalised 0..1. */
export type Box=[number,number,number,number];
const clamp01=(n:number)=>Math.max(0,Math.min(1,n));
/** A usable normalised box (4 finite numbers, clamped to 0..1, corners ordered), or null. */
export function normBox(box:readonly number[]|null|undefined):Box|null{
 if(!box||box.length<4||!box.slice(0,4).every(Number.isFinite))return null;
 const x1=clamp01(Math.min(box[0],box[2])),x2=clamp01(Math.max(box[0],box[2])),y1=clamp01(Math.min(box[1],box[3])),y2=clamp01(Math.max(box[1],box[3]));
 return x2>x1&&y2>y1?[x1,y1,x2,y2]:null;
}
/** The same box in a horizontally mirrored view (the webcam is shown like a mirror). */
export function mirrorBox(box:readonly number[]):Box|null{const b=normBox(box);return b&&[1-b[2],b[1],1-b[0],b[3]];}
/** CSS position of a box inside an element with the video's aspect ratio, in percent. */
export function boxPercent(box:readonly number[]):{left:number;top:number;width:number;height:number}|null{
 const b=normBox(box);if(!b)return null;const r=(n:number)=>Math.round(n*1e4)/100;
 return {left:r(b[0]),top:r(b[1]),width:r(b[2]-b[0]),height:r(b[3]-b[1])};
}
/** Button label of candidate i. The server puts the person at a detected plate first (plate_near), the rest largest first,
 * and marks exactly one candidate `largest` (review 2026-12-07: `area` is rounded to 3 decimals, so two people could both
 * reach 1). Selections saved before that have no `largest`: then an area of 1 marks the largest person, as before. */
export function candidateLabel(i:number,candidate?:{area?:number;largest?:boolean;plate_near?:boolean}):string{
 const largest=!candidate?i===0:typeof candidate.largest==='boolean'?candidate.largest:(candidate.area??0)>=.999;
 const notes=[candidate?.plate_near?'원판과 가장 가까움':'',largest?'가장 크게 보임':''].filter(Boolean);
 return `${i+1}번 사람${notes.length?` (${notes.join(' · ')})`:''}`;
}
/** Where the box sits horizontally in the (unmirrored) video. */
export function boxSide(box:readonly number[]):string{const b=normBox(box);if(!b)return '';const c=(b[0]+b[2])/2;return c<1/3?'화면 왼쪽':c>2/3?'화면 오른쪽':'화면 가운데';}
const TITLES:Record<Exercise,string>={squat:'똑바로 선 채로 2초간 가만히 있어 주세요',bench_press:'바를 든 채 팔을 펴고 2초간 유지해 주세요',deadlift:'바 앞에서 준비 자세로 2초간 유지해 주세요'};
/** Overlay texts while the live server is still choosing the exerciser. A lone person is chosen at once, so the search shows
 * only with nobody in view or with two or more comparable people (then the start-pose hold decides). */
export function liveTargetCopy(exercise:Exercise,target:Pick<LiveTarget,'lost'|'candidates'>|null|undefined):{title:string;detail:string}{
 if(target&&Array.isArray(target.candidates)&&!target.candidates.length)return {title:'카메라에 전신이 보이게 서 주세요',detail:target.lost?'운동자를 놓쳤어요. 사람이 보이면 다시 정해요.':'사람이 한 명 보이면 바로 운동자로 정해요.'};
 return {title:TITLES[exercise]??TITLES.squat,detail:target?.lost?'운동자를 놓쳤어요. 시작 자세를 다시 2초간 유지해 주세요.':'여러 사람이 보여요. 시작 자세를 2초 동안 유지한 사람을 운동자로 정해요.'};
}
/** Share 0..1 of the required start-pose hold reached by the leading person (required defaults to 2 s). */
export function holdRatio(target:Pick<LiveTarget,'hold'|'required'>|null|undefined):number{
 const hold=Number(target?.hold),required=Number(target?.required)>0?Number(target!.required):2;
 return Number.isFinite(hold)&&hold>0?clamp01(hold/required):0;
}
/** True while the live server is still looking for the exerciser (nothing is counted then). */
export const isSearching=(frame:Pick<PoseFrame,'target'>|null|undefined)=>frame?.target?.state==='searching';
/** A frame whose person is settled: locked, or from an older backend that sends no target at all. */
export const isLocked=(frame:Pick<PoseFrame,'target'>|null|undefined)=>!!frame&&(!frame.target||frame.target.state!=='searching');
/** Frame for PoseCanvas that draws the leading candidate's server keypoints during the search (no angles, phase or count). */
export function leaderFrame(frame:PoseFrame|null|undefined):PoseFrame|null{
 const kp=frame?.target?.state==='searching'?frame.target.leader_keypoints:undefined;
 return kp&&kp.length?{time:frame!.time,keypoints:kp,phase:'',rep_count:0,angles:{},quality:0}:null;
}
