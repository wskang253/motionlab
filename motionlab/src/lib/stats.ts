/** Pure transforms for the statistics view (GET /api/workouts/stats + GET /api/workouts). No React, no fetch: tested in tests/stats.test.ts. */
export type StatsExercise='squat'|'bench_press'|'deadlift';
export const STAT_EXERCISES:StatsExercise[]=['squat','bench_press','deadlift'];
export const STAT_EXERCISE_NAME:Record<StatsExercise,string>={squat:'스쿼트',bench_press:'벤치프레스',deadlift:'데드리프트'};
export const exName=(e:string)=>STAT_EXERCISE_NAME[e as StatsExercise]??e;
/** Joint whose angle the analysis tracks per exercise (backend/app/workouts.py PRIMARY_JOINT). */
export const PRIMARY_JOINT_NAME:Record<StatsExercise,string>={squat:'무릎',bench_press:'팔꿈치',deadlift:'엉덩이(고관절)'};
/** Structural subsets of the contract types (WorkoutEntry / WorkoutStats in src/lib/workouts.ts). */
export type StatEntry={date:string;exercise:string;sets:number;reps:number;weight_kg:number|null;source:string;session_id?:string|null};
export type StatDaily={date:string;sets:number;reps:number;volume_kg:number;exercises:string[];entries:number};
export type StatByExercise={exercise:string;days:number;sets:number;reps:number;volume_kg:number;best_weight_kg:number|null;est_1rm_kg:number|null;strength_demo?:boolean};
export type StatTrend={date:string;exercise:string;avg_rep_seconds:number|null;min_angle:number|null;tracking:number|null;source:string};

export type RangeKey='4w'|'12w'|'year'|'all';
export const RANGE_OPTIONS:{key:RangeKey;label:string}[]=[{key:'4w',label:'4주'},{key:'12w',label:'12주'},{key:'year',label:'올해'},{key:'all',label:'전체 기간'}];
/** 'all' is capped at 400 days, the API maximum. */
export const MAX_RANGE_DAYS=400;

const DAY=86400000;
const toMs=(date:string)=>{const [y,m,d]=date.split('-').map(Number);return Date.UTC(y,m-1,d);};
const fromMs=(ms:number)=>new Date(ms).toISOString().slice(0,10);
export const addDays=(date:string,n:number)=>fromMs(toMs(date)+n*DAY);
export const daysBetween=(from:string,to:string)=>Math.round((toMs(to)-toMs(from))/DAY);
/** Monday of the week containing date. */
export const weekStart=(date:string)=>addDays(date,-((new Date(toMs(date)).getUTCDay()+6)%7));
export const shortDate=(date:string)=>{const [,m,d]=date.split('-').map(Number);return `${m}.${d}`;};
export const longDate=(date:string)=>{const [y,m,d]=date.split('-').map(Number);return `${y}년 ${m}월 ${d}일`;};
const round=(v:number,digits=0)=>{const f=10**digits;return Math.round(v*f)/f;};
export const formatNumber=(v:number,digits=0)=>round(v,digits).toLocaleString('ko-KR',{maximumFractionDigits:digits});

/** Inclusive {from,to} for a range key, ending today (Seoul date supplied by the caller). */
export function rangeFor(key:RangeKey,today:string):{from:string;to:string;days:number}{
 const from=key==='4w'?addDays(today,-27):key==='12w'?addDays(today,-83):key==='year'?`${today.slice(0,4)}-01-01`:addDays(today,-(MAX_RANGE_DAYS-1));
 return {from,to:today,days:daysBetween(from,today)+1};
}
export const entryVolume=(e:Pick<StatEntry,'sets'|'reps'|'weight_kg'>)=>e.sets*e.reps*(e.weight_kg??0);
/** Epley estimate for one set: weight × (1 + reps/30). */
export const epley=(weight:number,reps:number)=>weight*(1+Math.max(0,reps)/30);
/** Exercises in fixed order (colour follows the exercise, never its rank). */
export const presentExercises=(names:Iterable<string>)=>{const s=new Set(names);return STAT_EXERCISES.filter(e=>s.has(e));};

export type WeekRow={week_start:string;label:string;total:number}&Record<StatsExercise,number>;
/** Monday-first weeks covering from..to with volume (kg) per exercise; empty weeks stay as zero rows. */
export function weeklyVolumeByExercise(entries:StatEntry[],from:string,to:string):WeekRow[]{
 const rows:WeekRow[]=[],index=new Map<string,WeekRow>();
 for(let w=weekStart(from);w<=to;w=addDays(w,7)){const row={week_start:w,label:shortDate(w),total:0,squat:0,bench_press:0,deadlift:0};rows.push(row);index.set(w,row);}
 entries.forEach(e=>{if(e.date<from||e.date>to)return;const row=index.get(weekStart(e.date));const k=e.exercise as StatsExercise;if(!row||!STAT_EXERCISES.includes(k))return;const v=entryVolume(e);row[k]+=v;row.total+=v;});
 rows.forEach(r=>{STAT_EXERCISES.forEach(k=>{r[k]=round(r[k]);});r.total=round(r.total);});
 return rows;
}
export type DayRow={date:string;label:string;sets:number;reps:number;volume_kg:number};
/** Every day from..to; rest days are real zeros. */
export function dailySeries(daily:StatDaily[],from:string,to:string):DayRow[]{
 const by=new Map(daily.map(d=>[d.date,d]));const out:DayRow[]=[];
 for(let d=from;d<=to;d=addDays(d,1)){const x=by.get(d);out.push({date:d,label:shortDate(d),sets:x?.sets??0,reps:x?.reps??0,volume_kg:round(x?.volume_kg??0)});}
 return out;
}
/** Dummy and real values are never mixed in one point: a day with any real (non-demo) value shows only the real ones
 * (demoExcluded = dummy entries left out that day); a day with dummy values only is a dummy point (demo=true). */
const splitDemo=<T extends {source:string}>(items:T[])=>{const real=items.filter(x=>x.source!=='demo');return real.length?{use:real,demo:false,demoExcluded:items.length-real.length}:{use:items,demo:true,demoExcluded:0};};
const groupBy=<T extends {date:string}>(items:T[])=>{const by=new Map<string,T[]>();items.forEach(x=>{const list=by.get(x.date);if(list)list.push(x);else by.set(x.date,[x]);});return [...by.entries()].sort((a,b)=>a[0]<b[0]?-1:1);};
export type StrengthRow={date:string;label:string;best:number;e1rm:number;demo:boolean;demoExcluded:number};
/** Entries that can give a 1RM estimate: a weight and at least one repetition (FR-STAT-04, same rule as the server). */
const liftable=(e:StatEntry)=>!!e.weight_kg&&e.weight_kg>0&&e.reps>0;
/** Per workout day with a recorded weight: heaviest weight and best Epley estimate for one exercise (dummy kept apart, see splitDemo).
 * A 0-rep entry (an analysis that found no complete rep, with a weight typed in later) is not a lift and is left out. */
export function strengthSeries(entries:StatEntry[],exercise:string):StrengthRow[]{
 return groupBy(entries.filter(e=>e.exercise===exercise&&liftable(e))).map(([date,list])=>{const {use,demo,demoExcluded}=splitDemo(list);
  return {date,label:shortDate(date),best:round(Math.max(...use.map(e=>e.weight_kg!)),1),e1rm:round(Math.max(...use.map(e=>epley(e.weight_kg!,e.reps))),1),demo,demoExcluded};});
}
export type TrendRow={date:string;label:string;tempo:number|null;angle:number|null;tracking:number|null;demo:boolean;count:number;demoExcluded:number};
/** Movement trend for one exercise: per-day means (several analysed videos on one day are averaged; dummy kept apart, see splitDemo). */
export function trendSeries(trends:StatTrend[],exercise:string):TrendRow[]{
 const mean=(v:(number|null|undefined)[],digits:number)=>{const ok=v.filter((x):x is number=>Number.isFinite(x));return ok.length?round(ok.reduce((a,b)=>a+b,0)/ok.length,digits):null;};
 return groupBy(trends.filter(t=>t.exercise===exercise)).map(([date,list])=>{const {use,demo,demoExcluded}=splitDemo(list);
  return {date,label:shortDate(date),tempo:mean(use.map(t=>t.avg_rep_seconds),2),angle:mean(use.map(t=>t.min_angle),1),tracking:mean(use.map(t=>t.tracking),3),demo,count:use.length,demoExcluded};}).filter(r=>r.tempo!==null||r.angle!==null);
}
export type HeatCell={date:string;sets:number;reps:number;volume_kg:number;exercises:string[];level:0|1|2|3|4;/** future day, or before the selected range (no data fetched) */ outside:boolean;/** after today (outside for that reason) */ future?:boolean};
export type Heatmap={weeks:{start:string;days:HeatCell[]}[];months:{col:number;label:string}[];thresholds:number[];active:number};
/** GitHub-style grid: `weeks` Monday-first columns ending with the week of today. Levels split non-zero set counts into quartiles. */
export function heatmap(daily:StatDaily[],today:string,weeks:number,from=''):Heatmap{
 const by=new Map(daily.map(d=>[d.date,d]));const first=addDays(weekStart(today),-(Math.max(1,weeks)-1)*7);
 const values=daily.filter(d=>d.sets>0&&d.date>=first&&d.date>=from&&d.date<=today).map(d=>d.sets).sort((a,b)=>a-b);
 const q=(p:number)=>values.length?values[Math.min(values.length-1,Math.floor(p*(values.length-1)))]:0;const thresholds=[q(.25),q(.5),q(.75)];
 const level=(s:number):HeatCell['level']=>s<=0?0:s<=thresholds[0]?1:s<=thresholds[1]?2:s<=thresholds[2]?3:4;
 const out:Heatmap={weeks:[],months:[],thresholds,active:values.length};let lastMonth='';
 for(let c=0;c<Math.max(1,weeks);c++){const start=addDays(first,c*7);const days:HeatCell[]=[];
  for(let i=0;i<7;i++){const date=addDays(start,i),d=by.get(date),outside=date>today||date<from;days.push({future:date>today,date,sets:d?.sets??0,reps:d?.reps??0,volume_kg:round(d?.volume_kg??0),exercises:d?.exercises??[],level:outside?0:level(d?.sets??0),outside,...(outside?{sets:0,reps:0,volume_kg:0,exercises:[]}:{})});}
  const month=days.find(d=>d.date.endsWith('-01'))?.date.slice(0,7)??(c===0?start.slice(0,7):'');
  if(month&&month!==lastMonth){out.months.push({col:c,label:`${Number(month.slice(5,7))}월`});lastMonth=month;}
  out.weeks.push({start,days});}
 out.months=out.months.filter((m,i,all)=>!all[i+1]||all[i+1].col-m.col>=3); // drop a label that would collide with the next one
 return out;
}
/** Columns covering the range (from its Monday to the current week), capped at 53 weeks. */
export const heatmapWeeks=(from:string,today:string)=>Math.min(53,Math.floor(daysBetween(weekStart(from),weekStart(today))/7)+1);
export type ShareRow={exercise:StatsExercise;name:string;days:number;sets:number;share:number};
/** Share of sets per exercise (percent, 1 decimal), fixed exercise order, zero rows dropped. */
export function exerciseShare(rows:StatByExercise[]):ShareRow[]{
 const total=rows.reduce((a,r)=>a+(r.sets||0),0);
 return STAT_EXERCISES.map(k=>rows.find(r=>r.exercise===k)).filter((r):r is StatByExercise=>!!r&&r.sets>0).map(r=>({exercise:r.exercise as StatsExercise,name:exName(r.exercise),days:r.days,sets:r.sets,share:total?round(r.sets/total*100,1):0}));
}

/* Accessible one-sentence summaries (rendered as visible captions under each chart). */
export function weeklySummary(rows:WeekRow[]):string{
 const active=rows.filter(r=>r.total>0);if(!active.length)return '이 기간에는 무게가 기록된 운동이 없어요.';
 const best=active.reduce((a,b)=>b.total>a.total?b:a);const avg=active.reduce((a,b)=>a+b.total,0)/active.length;
 return `${rows.length}주 중 ${active.length}주에 볼륨이 기록됐어요. 가장 많은 주는 ${shortDate(best.week_start)} 시작 주(${formatNumber(best.total)}kg), 운동한 주 평균은 ${formatNumber(avg)}kg이에요.`;
}
export function dailySummary(rows:DayRow[],metric:'reps'|'volume_kg'):string{
 const active=rows.filter(r=>r[metric]>0);const unit=metric==='reps'?'회':'kg';if(!active.length)return '이 기간에는 기록된 값이 없어요.';
 const best=active.reduce((a,b)=>b[metric]>a[metric]?b:a);
 return `${rows.length}일 중 ${active.length}일 기록. 가장 많은 날은 ${longDate(best.date)} ${formatNumber(best[metric])}${unit}이에요.`;
}
/** One sentence from the plotted rows only (dummy-only points are counted as such), so it never disagrees with the chart. */
export function strengthSummary(rows:StrengthRow[],exercise:string,when:(r:StrengthRow)=>string=r=>longDate(r.date)):string{
 if(!rows.length)return `${exName(exercise)}에 무게가 기록된 날이 없어요.`;
 const first=rows[0],last=rows[rows.length-1],best=rows.reduce((a,b)=>b.best>a.best?b:a),top=rows.reduce((a,b)=>b.e1rm>a.e1rm?b:a);
 const diff=round(last.e1rm-first.e1rm,1),demo=rows.filter(r=>r.demo).length;
 return `${exName(exercise)} 최고 무게는 ${formatNumber(best.best,1)}kg(${when(best)}${best.demo?', 더미':''}). 추정 1RM은 ${formatNumber(first.e1rm,1)}kg에서 ${formatNumber(last.e1rm,1)}kg으로 ${diff===0?'변화가 없어요':diff>0?`${formatNumber(diff,1)}kg 올랐어요`:`${formatNumber(-diff,1)}kg 내려갔어요`}. 이 기간 가장 높은 추정 1RM은 ${formatNumber(top.e1rm,1)}kg${top.demo?'(더미)':''}이에요.${demo?` ${rows.length}개 점 중 ${demo}개는 더미 데이터예요.`:''}`;
}
export function trendSummary(rows:TrendRow[],key:'tempo'|'angle',exercise:string):string{
 const pts=rows.filter(r=>r[key]!==null);const label=key==='tempo'?'반복당 평균 시간':'최저 관절 각도';const unit=key==='tempo'?'초':'°';
 if(!pts.length)return `${exName(exercise)}의 ${label} 기록이 없어요. 영상을 분석하면 자동으로 쌓여요.`;
 const first=pts[0][key]!,last=pts[pts.length-1][key]!;const demo=pts.filter(p=>p.demo).length;
 return `${exName(exercise)} ${label}: ${pts.length}일 기록, 처음 ${formatNumber(first,key==='tempo'?1:0)}${unit} → 최근 ${formatNumber(last,key==='tempo'?1:0)}${unit}.${demo?` 이 중 ${demo}일은 더미 데이터예요.`:''}`;
}
export function heatmapSummary(h:Heatmap):string{
 const days=h.weeks.flatMap(w=>w.days).filter(d=>!d.outside);const active=days.filter(d=>d.sets>0).length;
 return `표시한 ${days.length}일 중 ${active}일 운동했어요. 색이 진할수록 그날 세트 수가 많아요.`;
}
export function shareSummary(rows:ShareRow[]):string{
 if(!rows.length)return '종목별 기록이 없어요.';
 return rows.map(r=>`${r.name} ${formatNumber(r.share,1)}%(${r.sets}세트, ${r.days}일)`).join(', ')+'.';
}

/* Page-level exercise filter (stats view): 'all' keeps the server aggregates, one exercise is recomputed from the entries. */
export type ExerciseFilter='all'|StatsExercise;
export const filterEntries=<T extends {exercise:string}>(items:T[],ex:ExerciseFilter)=>ex==='all'?items:items.filter(e=>e.exercise===ex);
/** Daily aggregates from entries (same shape as the server's `daily`), for a filtered exercise. */
export function dailyFromEntries(entries:StatEntry[]):StatDaily[]{
 return groupBy(entries).map(([date,list])=>({date,sets:list.reduce((a,e)=>a+e.sets,0),reps:list.reduce((a,e)=>a+e.sets*e.reps,0),volume_kg:round(list.reduce((a,e)=>a+entryVolume(e),0),1),exercises:presentExercises(list.map(e=>e.exercise)),entries:list.length}));
}
/** Days, sets, reps (sets × reps), volume and auto-recorded analyses for the given entries (one exercise). */
export function entrySummary(entries:StatEntry[]){
 return {days:new Set(entries.map(e=>e.date)).size,sets:entries.reduce((a,e)=>a+e.sets,0),reps:entries.reduce((a,e)=>a+e.sets*e.reps,0),
  volume_kg:round(entries.reduce((a,e)=>a+entryVolume(e),0)),analyzed:new Set(entries.map(e=>e.session_id).filter((id):id is string=>!!id)).size};
}
/** Volume (kg) from Monday of today's week to today, and the same span of the previous week when it lies inside the fetched
 * range (`from`); otherwise lastWeek is null instead of a misleading partial number. When the week began before `from` (the
 * 'year' range in early January) the sum starts at `from` and `clipped` says so. */
export function weekVolume(entries:StatEntry[],today:string,from:string):{start:string;clipped:boolean;thisWeek:number;lastWeek:number|null}{
 const monday=weekStart(today),clipped=monday<from,start=clipped?from:monday,prevStart=addDays(monday,-7),prevEnd=addDays(today,-7);
 const sum=(a:string,b:string)=>round(entries.filter(e=>e.date>=a&&e.date<=b).reduce((t,e)=>t+entryVolume(e),0));
 return {start,clipped,thisWeek:sum(start,today),lastWeek:prevStart>=from?sum(prevStart,prevEnd):null};
}
/** Heaviest weight among entries that can give a 1RM (weight and reps), real entries first like bestE1rm. */
export function bestWeight(entries:StatEntry[],exercise:string):{value:number;demo:boolean}|null{
 const list=entries.filter(e=>e.exercise===exercise&&liftable(e));if(!list.length)return null;
 const real=list.filter(e=>e.source!=='demo'),use=real.length?real:list;
 return {value:round(Math.max(...use.map(e=>e.weight_kg!)),1),demo:!real.length};
}
/** Highest Epley estimate for one exercise in the range: real entries only when there are any, else dummy (demo=true). */
export function bestE1rm(entries:StatEntry[],exercise:string):{value:number;date:string;weight:number;reps:number;demo:boolean}|null{
 const list=entries.filter(e=>e.exercise===exercise&&liftable(e));if(!list.length)return null;
 const real=list.filter(e=>e.source!=='demo'),use=real.length?real:list;
 const top=use.reduce((a,b)=>epley(b.weight_kg!,b.reps)>epley(a.weight_kg!,a.reps)?b:a);
 return {value:round(epley(top.weight_kg!,top.reps),1),date:top.date,weight:top.weight_kg!,reps:top.reps,demo:!real.length};
}
export type Period='day'|'week'|'month';
/** Strength rows grouped by week (Monday) or month: per period the highest weight and estimate. Real days win over dummy days
 * inside a period, like splitDemo does inside a day. */
export function strengthByPeriod(rows:StrengthRow[],period:Period):StrengthRow[]{
 if(period==='day')return rows;
 const key=(d:string)=>period==='week'?weekStart(d):`${d.slice(0,7)}-01`;
 const by=new Map<string,StrengthRow[]>();rows.forEach(r=>{const k=key(r.date);const l=by.get(k);if(l)l.push(r);else by.set(k,[r]);});
 const keys=[...by.keys()].sort(),multiYear=keys.length>1&&keys[0].slice(0,4)!==keys[keys.length-1].slice(0,4);
 return [...by.entries()].sort((a,b)=>a[0]<b[0]?-1:1).map(([k,list])=>{const real=list.filter(r=>!r.demo),use=real.length?real:list;
  return {date:k,label:period==='week'?shortDate(k):multiYear?`${k.slice(2,4)}.${Number(k.slice(5,7))}월`:`${Number(k.slice(5,7))}월`,best:Math.max(...use.map(r=>r.best)),e1rm:Math.max(...use.map(r=>r.e1rm)),demo:!real.length,demoExcluded:use.reduce((a,r)=>a+r.demoExcluded,0)+(real.length?list.length-real.length:0)};});
}
/** Default grouping for a range: daily points for 4 and 12 weeks, weekly for longer ranges. */
export const defaultPeriod=(range:RangeKey):Period=>range==='4w'||range==='12w'?'day':'week';
/** Newest first (date, then last update) for the recent-records list. */
export function recentEntries<T extends {date:string;updated_at?:string;created_at?:string}>(entries:T[],n=10):T[]{
 return [...entries].sort((a,b)=>a.date!==b.date?(a.date<b.date?1:-1):((b.updated_at??b.created_at??'')>(a.updated_at??a.created_at??'')?1:-1)).slice(0,n);
}
