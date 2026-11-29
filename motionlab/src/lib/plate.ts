import type {Exercise,PlateAnalysis,PlateFallback,PlateRep} from './types.ts';
import type {PlatePoseFrame} from './plate3d.ts';
export const plateFormat=(value:number|null|undefined,digits=1)=>value==null||!Number.isFinite(value)?'—':value.toFixed(digits);
/** Plate tracked in less than this share of frames: the plate count was mostly too low. Development data (2026-11-13,
 * 397 labelled videos, plate path): 3 of 19 right below 0.8 (16 too low), 108 of 113 right at or above. SYS-11. */
export const LOW_PLATE_TRACKING=.8;
export function plateTrackingNotice(ratio:number|null|undefined):string|null{
 if(ratio==null||!Number.isFinite(ratio)||ratio>=LOW_PLATE_TRACKING)return null;
 return `원판을 영상의 ${Math.floor(ratio*100)}%에서만 따라갔어요. 놓친 반복이 있으면 횟수가 실제보다 적을 수 있어요. 원판 전체가 처음부터 끝까지 보이게 옆에서 다시 찍으면 더 정확해요.`;
}
/** Extra warning when a plate upload fell back to the joint count. Bench press from joints alone was mostly too low
 * (development data 2026-11-13: 9 of 60 right, 50 too low); squat and deadlift fallbacks were mostly right. */
export function jointFallbackNote(exercise:Exercise):string|null{
 return exercise==='bench_press'?'벤치프레스는 관절만으로 셀 때 실제보다 적게 세는 경우가 많아요. 원판이 처음부터 끝까지 보이게 벤치 바로 옆에서 다시 찍어 보세요.':null;
}
/** Banner copy of a plate upload that shows the joint count. The association message only belongs to person_selection. */
export function fallbackCopy(fallback:PlateFallback,associationMessage?:string|null):{title:string;text:string}{
 if(fallback.reason==='low_plate_tracking'){
  const share=fallback.tracking_ratio!=null&&Number.isFinite(fallback.tracking_ratio)?`영상의 ${Math.floor(fallback.tracking_ratio*100)}%`:'일부 구간';
  const found=fallback.plate_count!=null?` 원판으로는 ${fallback.plate_count}회만 찾았어요.`:'';
  return {title:`원판을 ${share}에서만 따라가 관절 움직임으로 센 횟수를 기록했어요`,
   text:`스쿼트에서 원판을 놓친 구간이 많으면 원판 횟수가 실제보다 적게 나와요.${found} 반복 구간을 재생해 확인해 주세요. 깊이·속도 같은 원판 수치는 없어요. 원판 전체가 처음부터 끝까지 보이게 옆에서 찍으면 원판으로 셀 수 있어요.`};
 }
 const title=fallback.reason==='person_selection'?'선택한 사람과 원판의 연결을 확인하지 못해 관절로 횟수를 셌어요':fallback.reason==='no_plate'?'원판을 찾지 못해 관절 움직임으로 횟수를 셌어요':'원판 반복을 찾지 못해 관절 움직임으로 횟수를 셌어요';
 const lead=fallback.reason==='person_selection'&&associationMessage?associationMessage:'반복 구간을 재생해 확인해 주세요.';
 return {title,text:`${lead} 깊이·속도 같은 원판 수치는 없어요. 손목과 원판이 가려지지 않게 촬영하면 연결 확인에 도움이 됩니다.`};
}
export function interpolate(xs:number[],ys:number[],x:number){
 if(!xs.length)return 0;if(x<=xs[0])return ys[0];if(x>=xs[xs.length-1])return ys[ys.length-1];
 let lo=0,hi=xs.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(xs[m]<x)lo=m;else hi=m;}
 const d=xs[hi]-xs[lo];return d<=0?ys[hi]:ys[lo]+(ys[hi]-ys[lo])*(x-xs[lo])/d;
}
export function plateReferenceTime(mine:PlateRep,other:PlateRep,time:number){
 return interpolate(other.knots[1],other.knots[0],interpolate(mine.knots[0],mine.knots[1],time));
}
export const plateMean=(values:(number|null|undefined)[])=>{const valid=values.filter((v):v is number=>v!=null&&Number.isFinite(v));return valid.length?valid.reduce((a,b)=>a+b,0)/valid.length:null;};
export const plateMedian=(values:number[])=>{const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b),n=sorted.length;return n?(n%2?sorted[(n-1)/2]:(sorted[n/2-1]+sorted[n/2])/2):null;};
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));

/** Team template3 positions: plate events plus the height-fraction midpoints (0.245 / 0.755). */
export const POSITIONS=['START','MID_DOWN','FAR','MID_UP','LOCKOUT'] as const;
export type Position=typeof POSITIONS[number];
const POS_P:Record<Position,number>={START:0,MID_DOWN:.245,FAR:.5,MID_UP:.755,LOCKOUT:1};
export function positionLabels(exercise:Exercise):Record<Position,string>{
 return exercise==='deadlift'?{START:'시작',MID_DOWN:'상승 중간',FAR:'정점',MID_UP:'하강 중간',LOCKOUT:'락아웃'}:{START:'시작',MID_DOWN:'하강 중간',FAR:'바닥',MID_UP:'상승 중간',LOCKOUT:'락아웃'};
}
/** Time at a height-fraction of the rep (team timeAt on the saved knots). */
export const repTimeAt=(rep:PlateRep,p:number)=>interpolate(rep.knots[1],rep.knots[0],p);
export function positionTime(rep:PlateRep,pos:Position){
 if(pos==='START')return rep.start;if(pos==='LOCKOUT')return rep.back;
 if(pos==='FAR')return (Math.min(rep.far_in,rep.far_out)+Math.max(rep.far_in,rep.far_out))/2;
 return repTimeAt(rep,POS_P[pos]);
}
export type PlatePhase='down'|'pause'|'up'|'rest';
/** Team phaseAt: deadlift goes up first, so its first segment is "up". */
export function phaseAt(reps:PlateRep[],t:number,exercise:Exercise):PlatePhase{
 for(const r of reps){if(t<r.start||t>r.back)continue;if(t<r.far_in)return exercise==='deadlift'?'up':'down';if(t<=r.far_out+.04)return 'pause';return exercise==='deadlift'?'down':'up';}
 return 'rest';
}
export function phaseName(phase:PlatePhase,exercise:Exercise){return {down:'내림',pause:exercise==='deadlift'?'정점':'바닥',up:'올림',rest:'쉼'}[phase];}
/**
 * Team mapRef: the user video is the master. Inside a rep the reference follows at the same bar-height
 * fraction; between reps it runs at clock speed from the nearer end of the chosen reference rep.
 */
export function mapReferenceTime(reps:PlateRep[],refRep:PlateRep|undefined,t:number,sync:boolean,refDuration:number,selected?:PlateRep){
 if(!refRep||!reps.length)return clamp(t,0,refDuration);
 if(!sync){const ur=selected??reps[0];return clamp(refRep.start+(t-ur.start),0,refDuration);}
 for(let i=0;i<reps.length;i++){const r=reps[i];
  if(t>=r.start&&t<=r.back)return plateReferenceTime(r,refRep,t);
  if(t<r.start){if(i===0)return clamp(refRep.start-(r.start-t),0,refDuration);const prev=reps[i-1],mid=(prev.back+r.start)/2;
   return t<mid?clamp(refRep.back+(t-prev.back),0,refDuration):clamp(refRep.start-(r.start-t),0,refDuration);}
 }
 return clamp(refRep.back+(t-reps[reps.length-1].back),0,refDuration);
}
/** Plate observation at a time (last frame at or before t). */
export function plateAt(plate:PlateAnalysis,time:number){const f=plate.frames;if(!f.length)return undefined;let lo=0,hi=f.length-1;while(lo<hi){const m=Math.ceil((lo+hi)/2);if(f[m].time<=time)lo=m;else hi=m-1;}return f[lo];}
/** Team velocity loss column: vs the fastest rep, hidden below 0.5 %. */
export function velocityLoss(reps:PlateRep[]){const vs=reps.map(r=>r.velocity_m_s),valid=vs.filter((v):v is number=>v!=null&&Number.isFinite(v)),max=valid.length?Math.max(...valid):NaN;
 return vs.map(v=>{if(v==null||!Number.isFinite(max)||max<=0)return null;const loss=100*(max-v)/max;return loss<.5?null:loss;});}
export function speedRange(reps:PlateRep[]){const valid=reps.map(r=>r.velocity_m_s).filter((v):v is number=>v!=null&&Number.isFinite(v));return valid.length?[Math.min(...valid),Math.max(...valid)] as const:null;}

/** GET /sessions/{id}/plate-report (backend app/plate_report.py). */
export type PlateCard={no:number;kind:'ref'|'inset';key:string|null;text:string;val:string;pos:Position;reps:number[];best:number;all:boolean};
export type PlateJudgment={d:number|null;k:number|null;mu:number|null;mr:number|null;hit:boolean;n?:number;nr?:number};
export type PlateGeo={cam_angle:number;angle_reliable:boolean;dist_m:number;retake_warn:boolean;stature_cm:number|null;thigh_cm?:number|null;shin_cm?:number|null;torso_cm?:number|null;
 check:{stature_plate_cm:number|null;warn:boolean;plate_mm_implied:number|null;plate_mm_basis:'input_height'|'prior_170';plate_suggest:boolean}};
export type PlateVideoReport={skeleton_source:'3d'|'2d';geo:PlateGeo|null;pose3d?:PlatePoseFrame;set_median:{down:number;pause:number;up:number}|null;reps:{n:number}[]};
export type PlateReportData={version:number;has_ref:boolean;posture_cards:boolean;summary:string|null;v_loss:number|null;
 posture_comparison?:{status:'available'|'no_reference'|'source_mismatch';message:string|null};
 sentences:{kind:string;text:string;key:string;shown:boolean}[];
 findings:{cards:PlateCard[];extra:{text:string;val:string}[];outliers:{rep:number;t:number;text:string}[]};
 angle_judgments:Record<Position,Record<'knee'|'hip'|'trunk',PlateJudgment>>;kpi:PlateJudgment|null;user:PlateVideoReport;ref:PlateVideoReport|null};
/** Quiet lines under the cards, in the team's order. */
export function quietLines(report:PlateReportData){
 const out:string[]=[],cards=report.findings.cards;
 if(!cards.some(c=>c.kind==='ref'&&c.pos==='MID_DOWN')){const s=report.sentences.find(x=>x.key==='none.vs_ref');if(s)out.push(s.text);}
 report.findings.extra.forEach(e=>out.push(`세트 평균으로만 보이는 차이: ${e.text} (${e.val}).`));
 report.findings.outliers.forEach(o=>out.push(`다른 회차와 차이가 큰 회차 · ${o.text}.`));
 return out;
}
/** Order in which "이 장면 보기" cycles through a card's reps (team goFinding). */
export function findingOrder(card:PlateCard){return card.all?[card.best,...card.reps.filter(n=>n!==card.best)]:card.reps;}
