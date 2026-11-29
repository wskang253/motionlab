import type {Exercise} from './types';
export type Plan={exercise:Exercise;weight:number;reps:number;sets:number};
export type SetLog=Plan&{id:string;started:number;ended:number;rest:number;video?:string|null};
export type Training={id:string;started:number;ended:number|null;active:number|null;plan:Plan;sets:SetLog[]};
export type Routine={id:string;name:string;exercises:Plan[]};
export type Notice={id:string;date:string;exercise:Exercise;weight:number;reps:number;kinds:string[]};
export type TrainingData={routines:Routine[];drafts:Training[];history:Training[];notifications:Notice[]};
export const INITIAL_PLAN:Plan={exercise:'squat',weight:20,reps:5,sets:3};
export const duration=(ms:number)=>{const s=Math.max(0,Math.floor(ms/1000));return `${Math.floor(s/3600)?`${Math.floor(s/3600)}:`:''}${String(Math.floor(s/60)%60).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};
export function trainingTimes(t:Training,now:number){const end=t.ended??now,work=t.sets.reduce((sum,s)=>sum+s.ended-s.started,0)+(t.active===null?0:Math.max(0,end-t.active));return {total:Math.max(0,end-t.started),work,rest:Math.max(0,end-t.started-work),current:t.active!==null?Math.max(0,end-t.active):Math.max(0,end-(t.sets.at(-1)?.ended??t.started))};}
export function stopSet(t:Training,now:number,id:string):Training{if(t.active===null||t.ended!==null)return t;const end=Math.max(t.active,now),previous=t.sets.at(-1)?.ended??t.started;return {...t,active:null,sets:[...t.sets,{...t.plan,id,started:t.active,ended:end,rest:Math.max(0,t.active-previous),video:null}]};}
/** Midrank empirical percentile. This describes the selected competition sample, never the population. */
export function percentile(values:number[],value:number){if(!values.length||!Number.isFinite(value))return null;return 100*(values.filter(v=>v<value).length+.5*values.filter(v=>v===value).length)/values.length;}
export function quantile(values:number[],p:number){if(!values.length)return null;const a=[...values].sort((a,b)=>a-b),x=(a.length-1)*p,i=Math.floor(x);return a[i]+(a[Math.min(i+1,a.length-1)]-a[i])*(x-i);}
