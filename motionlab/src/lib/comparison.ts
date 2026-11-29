import type {Analysis,Exercise} from './types';
import type {DtwAlignment} from './dtw.ts';
import {mapTimeDtw} from './dtw.ts';

export type ComparisonMethod='dtw'|'phase'|'repetition'|'time'|'waiting'|'hold';
const clamp=(value:number,max:number)=>Math.min(Math.max(0,value),Math.max(0,max));
/** Selected repetition endpoints only. Phase labels and DTW never affect this mapping. */
export function repetitionTime(time:number,mine:Analysis|null,other:Analysis|null,mineIndex:number,otherIndex:number,offset=0):{time:number;method:ComparisonMethod}{
 if(!other)return {time:0,method:'waiting'};
 const a=mine?.repetitions[mineIndex],b=other.repetitions[otherIndex];
 if(!a||!b||a.end<=a.start||b.end<=b.start)return {time:clamp(time+offset,other.duration_seconds),method:'time'};
 const ratio=Math.max(0,Math.min(1,(time-a.start)/(a.end-a.start)));
 return {time:clamp(b.start+ratio*(b.end-b.start),other.duration_seconds),method:time<a.start||time>a.end?'hold':'repetition'};
}
/** Media seconds, not frame indices: recordings can have different FPS/speeds. A DTW alignment for the selected expert repetition wins when present. */
export function comparisonTime(time:number,mine:Analysis|null,expert:Analysis|null,expertRep:number,sync:boolean,offset:number,alignment?:DtwAlignment|null):{time:number; method:ComparisonMethod}{
 if(!expert)return {time:0,method:'waiting'};
 if(sync&&mine){
  if(alignment&&alignment.expertRep===expertRep){
   const mapped=mapTimeDtw(alignment,time);
   if(mapped!==null)return {time:clamp(mapped,expert.duration_seconds),method:'dtw'};
  }
  const source=mine.repetitions.find(rep=>time>=rep.start&&time<=rep.end);
  const target=expert.repetitions[expertRep];
  if(source&&target){
   const phase=source.phases.find(p=>time>=p.start&&time<=p.end);
   const other=phase&&target.phases.find(p=>p.name===phase.name);
   if(phase&&other&&phase.end>phase.start)return {time:clamp(other.start+(time-phase.start)/(phase.end-phase.start)*(other.end-other.start),expert.duration_seconds),method:'phase'};
   if(source.end>source.start)return {time:clamp(target.start+(time-source.start)/(source.end-source.start)*(target.end-target.start),expert.duration_seconds),method:'repetition'};
  }
 }
 return {time:clamp(time+offset,expert.duration_seconds),method:'time'};
}

/**
 * Playback mapping for the comparison UI. Same as comparisonTime, except that with sync on and both sides having repetitions,
 * times outside my repetitions ('time' fallback) hold the expert at the start of its matched rep (before my selected rep) or at its end
 * (after it), instead of jumping to unrelated media time + offset between reps.
 */
export function syncTime(time:number,mine:Analysis|null,expert:Analysis|null,expertRep:number,sync:boolean,offset:number,alignment?:DtwAlignment|null,mineRep?:number):{time:number; method:ComparisonMethod}{
 const mapped=comparisonTime(time,mine,expert,expertRep,sync,offset,alignment);
 if(mapped.method!=='time'||!sync||!mine||!expert)return mapped;
 const target=expert.repetitions?.[expertRep],reps=mine.repetitions??[];
 if(!target||!reps.length)return mapped;
 const anchor=reps[mineRep??alignment?.mineRep??0]??reps[0];
 return {time:clamp(time<anchor.start?target.start:target.end,expert.duration_seconds),method:'hold'};
}

const PHASE_TITLES:Record<Exercise,Record<string,string>>={
 squat:{lowering:'하강',bottom:'최저점',rising:'상승'},
 bench_press:{lowering:'바 내리기',bottom:'가슴 지점',rising:'밀어 올리기'},
 deadlift:{lowering:'내려놓기',bottom:'바닥 지점',rising:'들어 올리기',lockout:'몸통 펴기'},
};
/** Korean, exercise-specific name for a merged comparison phase. */
export function phaseTitle(exercise:Exercise,phase:string):string{
 if(phase==='repetition')return '반복 전체';
 return PHASE_TITLES[exercise]?.[phase]??PHASE_TITLES.squat[phase]??phase;
}

/** Manual start-point alignment: the time offset that maps my current moment onto the other video's current moment
 * (other = mine + offset), rounded to 0.01 s. Every real pair of moments lies in [−my length, +other length]; my length falls
 * back to my current time when it is unknown, so the chosen moment is never cut off. */
export function startOffset(mineTime:number,expertTime:number,expertDuration:number,mineDuration?:number):number{
 const fin=(v:number|undefined)=>typeof v==='number'&&Number.isFinite(v)?v:0;
 const mine=fin(mineTime),raw=fin(expertTime)-mine,hi=Math.max(0,fin(expertDuration)),lo=-Math.max(0,fin(mineDuration)||mine);
 return Math.round(Math.min(hi,Math.max(lo,raw))*100)/100;
}
