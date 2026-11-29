// Workout log (운동 기록) client + pure calendar helpers. Dates are 'YYYY-MM-DD' in Asia/Seoul (UTC+9, no DST).
// Tests import this file with node --test, so it has no value imports: the fetch wrapper is local and keeps the HTTP status.
import type {Exercise,Session} from './types';
export type {User} from './types';
export type WorkoutSource='auto'|'manual'|'demo';
export type WorkoutMetrics={avg_rep_seconds?:number;min_angle?:number;max_angle?:number;primary_joint?:'knee'|'elbow'|'hip';tracking?:number};
export type WorkoutSessionRef={id:string;title:string;status:Session['status'];rep_count:number|null;duration_seconds:number;input_type:Session['input_type']};
export type WorkoutEntry={id:string;date:string;exercise:Exercise;sets:number;reps:number;weight_kg:number|null;duration_minutes:number|null;rpe:number|null;memo:string;
 session_id:string|null;source:WorkoutSource;metrics:WorkoutMetrics|null;created_at:string;updated_at:string;session:WorkoutSessionRef|null};
export type WorkoutInput={date:string;exercise:Exercise;sets:number;reps:number;weight_kg?:number|null;duration_minutes?:number|null;rpe?:number|null;memo?:string;session_id?:string|null};
export type WorkoutStats={range:{from:string;to:string};
 summary:{workout_days:number;total_sets:number;total_reps:number;total_volume_kg:number;current_streak:number;longest_streak:number;analyzed_sessions:number;demo_entries:number};
 daily:{date:string;sets:number;reps:number;volume_kg:number;exercises:string[];entries:number}[];
 by_exercise:{exercise:Exercise;days:number;sets:number;reps:number;volume_kg:number;best_weight_kg:number|null;est_1rm_kg:number|null;strength_demo?:boolean}[];
 weekly:{week_start:string;days:number;sets:number;reps:number;volume_kg:number}[];
 trends:{date:string;exercise:Exercise;avg_rep_seconds:number|null;min_angle:number|null;tracking:number|null;source:WorkoutSource}[]};

/** Error with the HTTP status (0 = network failure). 401 = login required, 503/0 = analysis server (PC) offline. */
export class ApiError extends Error{status:number;constructor(message:string,status:number){super(message);this.name='ApiError';this.status=status;}}
export const isAuthError=(e:unknown)=>e instanceof ApiError&&e.status===401;
export const isOfflineError=(e:unknown)=>e instanceof ApiError&&(e.status===0||e.status===502||e.status===503||e.status===504);
export async function request<T>(path:string,init?:RequestInit):Promise<T>{
 let response:Response;
 try{response=await fetch(`/api${path}`,{credentials:'include',cache:'no-store',...init,headers:{...(init?.body?{'Content-Type':'application/json'}:{}),...init?.headers}});}
 catch{throw new ApiError('분석 서버에 연결할 수 없어요. 네트워크와 서버 상태를 확인해 주세요.',0);}
 const data=await response.json().catch(()=>null);
 if(!response.ok)throw new ApiError(typeof data?.detail==='string'?data.detail:response.status===401?'로그인이 필요합니다.':'요청을 처리하지 못했습니다. 서버 연결을 확인해 주세요.',response.status);
 return data as T;
}
const json=(method:string,body?:unknown):RequestInit=>({method,...(body===undefined?{}:{body:JSON.stringify(body)})});
const range=(from?:string,to?:string)=>{const q=new URLSearchParams();if(from)q.set('from',from);if(to)q.set('to',to);const s=q.toString();return s?`?${s}`:'';};
export const listWorkouts=(from?:string,to?:string)=>request<{entries:WorkoutEntry[]}>(`/workouts${range(from,to)}`).then(r=>r.entries);
export const createWorkout=(input:WorkoutInput)=>request<{entry:WorkoutEntry}>('/workouts',json('POST',input)).then(r=>r.entry);
export const updateWorkout=(id:string,patch:Partial<WorkoutInput>)=>request<{entry:WorkoutEntry}>(`/workouts/${encodeURIComponent(id)}`,json('PATCH',patch)).then(r=>r.entry);
export const deleteWorkout=(id:string)=>request<{ok:true}>(`/workouts/${encodeURIComponent(id)}`,json('DELETE'));
export const workoutStats=(from?:string,to?:string)=>request<WorkoutStats>(`/workouts/stats${range(from,to)}`);
export const seedDemo=(weeks=8)=>request<{created:number}>('/workouts/demo',json('POST',{weeks}));
export const clearDemo=()=>request<{deleted:number}>('/workouts/demo',json('DELETE'));
export const listSessions=()=>request<{sessions:Session[]}>('/sessions').then(r=>r.sessions);
/** Own-record comparison: session A shows session B as its reference (same exercise, not itself). */
export const linkSessionReference=(sessionId:string,referenceId:string|null)=>request<{reference_id:string|null}>(`/sessions/${encodeURIComponent(sessionId)}/reference`,json('POST',{reference_id:referenceId}));

// ---- dates (pure) ----
const SEOUL_MS=9*3600*1000,DAY_MS=86400000;
const iso=(d:Date)=>d.toISOString().slice(0,10);
const utc=(date:string)=>new Date(`${date}T00:00:00Z`);
export const isIsoDate=(v:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=utc(v);return !Number.isNaN(d.getTime())&&iso(d)===v;};
/** Today's date in Seoul. */
export const seoulToday=(now:Date=new Date())=>iso(new Date(now.getTime()+SEOUL_MS));
/** Milliseconds until the next 00:00 in Asia/Seoul (fixed UTC+9), for re-reading 'today' in a tab left open. */
export const msUntilSeoulMidnight=(now:Date=new Date())=>DAY_MS-((now.getTime()+SEOUL_MS)%DAY_MS+DAY_MS)%DAY_MS;
/** Seoul calendar date of an ISO timestamp ('' if invalid). */
export const seoulDate=(timestamp:string)=>{const t=new Date(timestamp).getTime();return Number.isNaN(t)?'':iso(new Date(t+SEOUL_MS));};
export const addDays=(date:string,days:number)=>iso(new Date(utc(date).getTime()+days*DAY_MS));
/** month is 1-12; returns the shifted {year, month}. */
export function addMonths(year:number,month:number,delta:number){const i=year*12+(month-1)+delta;return {year:Math.floor(i/12),month:(i%12+12)%12+1};}
export const monthOf=(date:string)=>({year:Number(date.slice(0,4)),month:Number(date.slice(5,7))});
/** 0 = Monday … 6 = Sunday. */
export const weekdayIndex=(date:string)=>(utc(date).getUTCDay()+6)%7;
export const WEEKDAYS=['월','화','수','목','금','토','일'];
export type GridDay={date:string;day:number;inMonth:boolean};
/** Monday-first 6×7 grid (42 days) that contains the whole month. month is 1-12. */
export function monthGrid(year:number,month:number):GridDay[]{
 const first=`${year}-${String(month).padStart(2,'0')}-01`,start=addDays(first,-weekdayIndex(first));
 return Array.from({length:42},(_,i)=>{const date=addDays(start,i);return {date,day:Number(date.slice(8)),inMonth:monthOf(date).month===month};});
}
export const gridRange=(grid:GridDay[])=>({from:grid[0]?.date??'',to:grid[grid.length-1]?.date??''});

// ---- entries (pure) ----
export const entryVolume=(e:Pick<WorkoutEntry,'sets'|'reps'|'weight_kg'>)=>e.sets*e.reps*(e.weight_kg??0);
/** Entries keyed by date, keeping the incoming order inside each day. */
export function groupByDate<T extends {date:string}>(entries:T[]):Record<string,T[]>{
 const out:Record<string,T[]>={};for(const e of entries)(out[e.date]??=[]).push(e);return out;
}
export const EXERCISE_ORDER:Exercise[]=['squat','bench_press','deadlift'];
/** Theme token per exercise (calendar dots, chips, charts). Use var(--token) in CSS or useThemeTokens in JS. */
export const EXERCISE_TOKEN:Record<Exercise,string>={squat:'--mine',bench_press:'--expert',deadlift:'--scene-guide'};
export type DaySummary={entries:number;sets:number;reps:number;volume:number;exercises:Exercise[];onlyDemo:boolean;hasDemo:boolean};
export function summarizeDay(entries:WorkoutEntry[]):DaySummary{
 const set=new Set(entries.map(e=>e.exercise));
 return {entries:entries.length,sets:entries.reduce((a,e)=>a+e.sets,0),reps:entries.reduce((a,e)=>a+e.sets*e.reps,0),volume:entries.reduce((a,e)=>a+entryVolume(e),0),
  exercises:EXERCISE_ORDER.filter(x=>set.has(x)),onlyDemo:entries.length>0&&entries.every(e=>e.source==='demo'),hasDemo:entries.some(e=>e.source==='demo')};
}
export type PeriodSummary={days:number;sets:number;reps:number;volume:number;demoEntries:number;entries:number};
/** Totals for entries whose date satisfies `include` (e.g. the visible month only). reps = sets × reps per set. */
export function summarizePeriod(entries:WorkoutEntry[],include:(date:string)=>boolean=()=>true):PeriodSummary{
 const list=entries.filter(e=>include(e.date));
 return {days:new Set(list.map(e=>e.date)).size,sets:list.reduce((a,e)=>a+e.sets,0),reps:list.reduce((a,e)=>a+e.sets*e.reps,0),volume:list.reduce((a,e)=>a+entryVolume(e),0),demoEntries:list.filter(e=>e.source==='demo').length,entries:list.length};
}
/** Completed analysed sessions that can be compared with `base`: same exercise, not itself, newest first. */
export function comparableSessions(sessions:Session[],base:Pick<Session,'id'|'exercise'>|null):Session[]{
 return sessions.filter(s=>s.status==='completed'&&(!base||(s.exercise===base.exercise&&s.id!==base.id))).sort((a,b)=>b.created_at.localeCompare(a.created_at));
}

// ---- form validation (pure) ----
export type WorkoutForm={exercise:Exercise;sets:string;reps:string;weight:string;rpe:string;duration:string;memo:string;session_id:string};
export type FormErrors=Partial<Record<keyof WorkoutForm|'date',string>>;
export const emptyForm=(exercise:Exercise='squat'):WorkoutForm=>({exercise,sets:'3',reps:'5',weight:'',rpe:'',duration:'',memo:'',session_id:''});
export const formFromEntry=(e:WorkoutEntry):WorkoutForm=>({exercise:e.exercise,sets:String(e.sets),reps:String(e.reps),weight:e.weight_kg==null?'':String(e.weight_kg),rpe:e.rpe==null?'':String(e.rpe),duration:e.duration_minutes==null?'':String(e.duration_minutes),memo:e.memo??'',session_id:e.session_id??''});
const num=(v:string)=>{const t=v.trim().replace(',','.');return t===''?null:Number(t);};
/** Validates the add/edit form against the API limits. Optional numbers become null when blank. */
export function validateWorkoutForm(date:string,f:WorkoutForm):{ok:true;value:WorkoutInput}|{ok:false;errors:FormErrors}{
 const errors:FormErrors={},sets=num(f.sets),reps=num(f.reps),weight=num(f.weight),rpe=num(f.rpe),duration=num(f.duration);
 if(!isIsoDate(date))errors.date='날짜를 확인해 주세요.';
 if(!EXERCISE_ORDER.includes(f.exercise))errors.exercise='종목을 선택해 주세요.';
 if(sets===null||!Number.isInteger(sets)||sets<1||sets>50)errors.sets='세트는 1~50 사이 정수로 입력해 주세요.';
 if(reps===null||!Number.isInteger(reps)||reps<0||reps>500)errors.reps='세트당 반복은 0~500 사이 정수로 입력해 주세요.';
 if(weight!==null&&!(Number.isFinite(weight)&&weight>=0&&weight<=1000))errors.weight='무게는 0~1000kg 사이로 입력해 주세요.';
 if(rpe!==null&&!(Number.isFinite(rpe)&&rpe>=1&&rpe<=10))errors.rpe='RPE는 1~10 사이로 입력해 주세요.';
 if(duration!==null&&!(Number.isFinite(duration)&&duration>=0&&duration<=600))errors.duration='운동 시간은 0~600분 사이로 입력해 주세요.';
 if(f.memo.length>500)errors.memo='메모는 500자 이하로 입력해 주세요.';
 if(Object.keys(errors).length)return {ok:false,errors};
 return {ok:true,value:{date,exercise:f.exercise,sets:sets as number,reps:reps as number,weight_kg:weight,rpe,duration_minutes:duration,memo:f.memo.trim(),session_id:f.session_id||null}};
}

// ---- formatters (pure) ----
const trim1=(n:number)=>Number.isInteger(n)?String(n):n.toFixed(1);
export const formatKg=(kg:number|null|undefined)=>kg==null?'—':`${trim1(Math.round(kg*10)/10)}kg`;
/** 12,345kg / compact: 12.3t */
export function formatVolume(kg:number,compact=false){if(!kg)return '0kg';if(compact&&kg>=1000)return `${trim1(Math.round(kg/100)/10)}t`;return `${Math.round(kg).toLocaleString('ko-KR')}kg`;}
export const formatCount=(n:number)=>n.toLocaleString('ko-KR');
export const formatSeconds=(s:number|null|undefined)=>s==null||!Number.isFinite(s)?'—':`${s.toFixed(1)}초`;
export const formatAngle=(a:number|null|undefined)=>a==null||!Number.isFinite(a)?'—':`${Math.round(a)}°`;
/** tracking is a 0-1 ratio (valid_frame_ratio). */
export const formatTracking=(r:number|null|undefined)=>r==null||!Number.isFinite(r)?'—':`${Math.round(r*100)}%`;
export const SOURCE_LABEL:Record<WorkoutSource,string>={auto:'자동 기록',manual:'직접 입력',demo:'더미'};
export const JOINT_LABEL:Record<string,string>={knee:'무릎',elbow:'팔꿈치',hip:'엉덩이'};
export const formatMonth=(year:number,month:number)=>`${year}년 ${month}월`;
export const formatDay=(date:string)=>`${Number(date.slice(5,7))}월 ${Number(date.slice(8))}일`;
export const formatDayLong=(date:string)=>`${Number(date.slice(0,4))}년 ${formatDay(date)} (${WEEKDAYS[weekdayIndex(date)]})`;
/** Accessible calendar cell label, e.g. '10월 27일, 운동 2건' (+ 오늘 / 더미). */
export function dayAriaLabel(date:string,s:Pick<DaySummary,'entries'|'onlyDemo'>&{hasDemo?:boolean},today?:string){
 return `${formatDay(date)}${date===today?' 오늘':''}, ${s.entries?`운동 ${s.entries}건${s.onlyDemo?' (더미)':s.hasDemo?' (더미 포함)':''}`:'기록 없음'}`;
}
