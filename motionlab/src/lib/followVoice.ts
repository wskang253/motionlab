import type {FollowDiff} from './follow.ts';
import {followCue} from './follow.ts';

export const CUE_HOLD_MS=1000,CUE_GAP_MS=4000,RESOLVED_MS=1500;
export const RESOLVED_TEXT='좋아요, 기준과 비슷해요';
export type VoiceComparison={state:'unavailable'}|{state:'similar'}|{state:'different';key:string;text:string};
export type CueState={key:string;since:number;said:number;pending:boolean};
export const emptyCueState=():CueState=>({key:'',since:0,said:0,pending:false});

/** An empty/missing comparison is not evidence of similarity. */
export function voiceComparison(diffs:FollowDiff[],available:boolean):VoiceComparison{
 if(!available||!diffs.length)return {state:'unavailable'};
 const cue=followCue(diffs);
 return cue?{state:'different',...cue}:{state:'similar'};
}

/** Timing advances on observed frames. Higher-priority speech defers a cue without losing the observed state. */
export function nextFollowCue(previous:CueState,comparison:VoiceComparison,now:number,busy:boolean):{state:CueState;text:string|null}{
 if(comparison.state==='unavailable')return {state:{...emptyCueState(),said:previous.said},text:null};
 const key=comparison.state==='different'?comparison.key:'similar';
 const state={...previous,...(key!==previous.key?{key,since:now}:{})};
 if(comparison.state==='different'&&now-state.since>=CUE_HOLD_MS&&now-state.said>=CUE_GAP_MS&&!busy){
  return {state:{...state,said:now,pending:true},text:comparison.text};
 }
 if(comparison.state==='similar'&&state.pending&&now-state.since>=RESOLVED_MS&&!busy){
  return {state:{...state,said:now,pending:false},text:RESOLVED_TEXT};
 }
 return {state,text:null};
}
