// URL-state navigation (U3): ?view=home|upload|live|records|stats|guide|account|result&id=<id>&focus=compare. Pure helpers so tests can run them with node --test.
import type {Exercise,Session} from '../../lib/types';
export type View='home'|'upload'|'live'|'records'|'stats'|'guide'|'progress'|'account'|'result';
export const VIEWS:readonly View[]=['home','upload','live','records','stats','guide','progress','account','result'];
/** date: optional 'YYYY-MM-DD' day to select in the records calendar (?view=records&date=, linked from a result). */
export type Route={view:View;id:string|null;focus:string|null;date?:string};
export const HOME:Route={view:'home',id:null,focus:null};
const isDay=(v:string|null):v is string=>{if(!v||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(`${v}T00:00:00Z`);return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v;};
const isView=(v:string|null):v is View=>!!v&&(VIEWS as readonly string[]).includes(v);
/** Old view names kept working for shared links: overview -> home, history -> records. */
const ALIASES:Record<string,View>={overview:'home',history:'records'};
/** Maps a view name coming from a child component (string) to a known View; unknown names go home. */
export function toView(name:string):View{const v=ALIASES[name]??name;return isView(v)&&v!=='result'?v:'home';}
/** Reads a location.search string. Legacy links (?session=<id>, ?view=overview|history) still open; unknown views fall back to home. */
export function parseRoute(search:string):Route{
 const q=new URLSearchParams(search),id=(q.get('id')||q.get('session')||'').trim()||null;
 let view=q.get('view');if(view&&ALIASES[view])view=ALIASES[view];if(!view&&id)view='result';
 if(!isView(view)||id?.startsWith('sample-'))return HOME;
 if(view==='result')return id?{view,id,focus:q.get('focus')||null}:HOME;
 const date=q.get('date');
 return view==='records'&&isDay(date)?{view,id:null,focus:null,date}:{view,id:null,focus:null};
}
/** Inverse of parseRoute. Home is the bare path ('' search). */
export function routeSearch(r:Route):string{
 if(r.view==='home')return '';
 const q=new URLSearchParams({view:r.view});if(r.view==='result'&&r.id){q.set('id',r.id);if(r.focus)q.set('focus',r.focus);}
 if(r.view==='records'&&r.date)q.set('date',r.date);
 return `?${q}`;
}
export const sameRoute=(a:Route,b:Route)=>routeSearch(a)===routeSearch(b);
// History list filtering (U6).
export type StatusFilter='all'|'completed'|'active'|'failed';
export const STATUS_FILTERS:{id:StatusFilter;name:string}[]=[{id:'all',name:'전체 상태'},{id:'completed',name:'분석 완료'},{id:'active',name:'대기·분석 중'},{id:'failed',name:'실패·취소'}];
/** needs_selection (waiting for the owner to pick the exerciser) is still an unfinished analysis, so it counts as active. */
export function statusGroup(status:Session['status']):Exclude<StatusFilter,'all'>{return status==='completed'?'completed':status==='queued'||status==='processing'||status==='needs_selection'?'active':'failed';}
export function filterSessions(sessions:Session[],{exercise='all',status='all',query=''}:{exercise?:Exercise|'all';status?:StatusFilter;query?:string},names:(id:string)=>string=id=>id):Session[]{
 const needle=query.trim().toLowerCase();
 return sessions.filter(s=>(exercise==='all'||s.exercise===exercise)&&(status==='all'||statusGroup(s.status)===status)&&(!needle||`${s.title} ${s.filename??''} ${names(s.exercise)}`.toLowerCase().includes(needle)));
}
// Calendar dates for the home week summary ('YYYY-MM-DD' in Asia/Seoul, CONTRACT.md).
export function seoulDate(at:Date=new Date()):string{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(at).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}`;}
export function shiftDate(ymd:string,days:number):string{const [y,m,d]=ymd.split('-').map(Number);return new Date(Date.UTC(y,m-1,d+days)).toISOString().slice(0,10);}
/** Inclusive last-7-days range ending today (Seoul). */
export function lastWeek(at:Date=new Date()):{from:string;to:string}{const to=seoulDate(at);return {from:shiftDate(to,-6),to};}
