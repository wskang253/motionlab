'use client';
import {PageHeader} from '../ui/PageHeader';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {CalendarCheck,ChartColumn,Dumbbell,Flame,FlaskConical,RefreshCw,Repeat,TrendingUp,Video,Weight} from 'lucide-react';
import {StatsDashboard,type StatTile} from './StatsDashboard';
import {useAuth} from '../../lib/auth';
import {clearDemo,isAuthError,isOfflineError,listWorkouts,seedDemo,seoulToday,workoutStats,type WorkoutEntry,type WorkoutStats} from '../../lib/workouts';
import {RANGE_OPTIONS,STAT_EXERCISES,bestE1rm,dailyFromEntries,daysBetween,entrySummary,exName,filterEntries,formatNumber,longDate,rangeFor,weekVolume,type ExerciseFilter,type RangeKey} from '../../lib/stats';
import {AuthPrompt} from '../auth/AuthPanel';
import {Segmented,useChartColors} from './ChartCard';
import {DailyChart,MovementChart,ShareChart,StrengthChart,WeeklyVolumeChart} from './charts';
import {WorkoutHeatmap} from './Heatmap';
import {ExerciseTable} from './ExerciseTable';
import {RecentEntries} from './RecentEntries';

type Data={stats:WorkoutStats;entries:WorkoutEntry[];from:string;to:string};
type Failure={kind:'auth'|'offline'|'other';message:string};
const RANGE_KEY='motionlab-stats-range';
const readRange=():RangeKey=>{try{const v=localStorage.getItem(RANGE_KEY);return RANGE_OPTIONS.some(o=>o.key===v)?v as RangeKey:'12w';}catch{return '12w';}};
const EX_KEY='motionlab-stats-exercise',EX_OPTIONS:{key:ExerciseFilter;label:string}[]=[{key:'all',label:'전체 종목'},...STAT_EXERCISES.map(e=>({key:e as ExerciseFilter,label:exName(e)}))];
const readExercise=():ExerciseFilter=>{try{const v=localStorage.getItem(EX_KEY);return EX_OPTIONS.some(o=>o.key===v)?v as ExerciseFilter:'all';}catch{return 'all';}};

/** ?view=stats — statistics from the signed-in account's workout log (GET /api/workouts/stats + /api/workouts). */
export function StatsView({onNavigate,onOpenRecords}:{onNavigate:(view:string)=>void;onOpenRecords?:(date:string)=>void}){
 const {user,loading:authLoading,version}=useAuth();
 const [exercise,setExerciseState]=useState<ExerciseFilter>('all');
 const [range,setRangeState]=useState<RangeKey>('12w'),[data,setData]=useState<Data|null>(null),[loading,setLoading]=useState(false),[failure,setFailure]=useState<Failure|null>(null),[reload,setReload]=useState(0);
 const today=seoulToday();
 const {from,to}=rangeFor(range,today);
 const seq=useRef(0);
 useEffect(()=>{setRangeState(readRange());setExerciseState(readExercise());},[]);
 const setRange=(r:RangeKey)=>{setRangeState(r);try{localStorage.setItem(RANGE_KEY,r);}catch{}};
 const setExercise=(x:ExerciseFilter)=>{setExerciseState(x);try{localStorage.setItem(EX_KEY,x);}catch{}};
 useEffect(()=>{
  if(!user){setData(null);return;}
  const n=++seq.current;setLoading(true);setFailure(null);
  Promise.all([workoutStats(from,to),listWorkouts(from,to)]).then(([stats,entries])=>{if(n===seq.current)setData({stats,entries,from,to});})
   .catch((e:unknown)=>{if(n!==seq.current)return;setFailure({kind:isAuthError(e)?'auth':isOfflineError(e)?'offline':'other',message:(e as Error)?.message||'통계를 불러오지 못했어요.'});})
   .finally(()=>{if(n===seq.current)setLoading(false);});
 },[user,from,to,version,reload]);
 const retry=useCallback(()=>setReload(r=>r+1),[]);
 const intro=<PageHeader className="stats-intro" eyebrow="통계" title="기록으로 보는 나의 변화" description="운동량과 반복의 변화를 기간별로 살펴보세요. 영상에서 계산한 값은 추정값이에요." actions={user&&<div className="stats-filters"><div className="stats-filter"><span aria-hidden="true">기간</span><Segmented label="기간" value={range} onChange={setRange} options={RANGE_OPTIONS.map(o=>({key:o.key,label:o.label}))}/></div><div className="stats-filter"><span aria-hidden="true">종목</span><Segmented label="종목" value={exercise} onChange={setExercise} options={EX_OPTIONS}/></div></div>}/>;
 if(authLoading)return <>{intro}<div className="skeleton-lines" aria-label="계정 확인 중"><i/><i/><i/></div></>;
 if(!user||failure?.kind==='auth')return <>{intro}<AuthPrompt title="통계는 계정에서 볼 수 있어요" text="계정을 만들거나 로그인하면 날짜별 운동 기록과 영상 분석 기록이 모여 주간 볼륨, 연속 운동일, 템포 추세 같은 통계로 보여요."/></>;
 return <div className="stats-view">{intro}
  {failure&&<div className={`notice${failure.kind==='other'?' error':''} stats-failure`} role="alert"><span>{failure.kind==='offline'?'분석 서버에 연결할 수 없어 통계를 불러오지 못했어요.':failure.message}{data&&<small>아래는 마지막으로 불러온 통계예요.</small>}</span><button type="button" className="button button-light button-sm" onClick={retry}><RefreshCw size={14} aria-hidden="true"/>다시 시도</button></div>}
  {!data&&loading&&<div className="skeleton-lines" aria-label="통계 불러오는 중"><i/><i/><i/><i/></div>}
  {data&&<StatsBody data={data} today={today} range={range} exercise={exercise} loading={loading} onNavigate={onNavigate} onOpenRecords={onOpenRecords} onChanged={retry}/>}
 </div>;
}

/** With one exercise picked, the KPIs, volume, daily and heatmap views are recomputed from that exercise's entries; the share
 * chart (a cross-exercise view) is shown only for 'all', and streaks stay account-wide (labelled so). */
function StatsBody({data,today,range,exercise,loading,onNavigate,onOpenRecords,onChanged}:{data:Data;today:string;range:RangeKey;exercise:ExerciseFilter;loading:boolean;onNavigate:(view:string)=>void;onOpenRecords?:(date:string)=>void;onChanged:()=>void}){
 const colors=useChartColors();
 const {stats,entries:all,from,to}=data,s=stats.summary,days=daysBetween(from,to)+1;
 const empty=!all.length&&!s.workout_days;
 const weeks=Math.max(1,days/7),one=exercise==='all'?null:exercise;
 const entries=useMemo(()=>filterEntries(all,exercise),[all,exercise]);
 // Volume and e1RM need a weight; analysis records get one only when the bar weight was entered at upload.
 const missing=entries.filter(e=>e.weight_kg==null&&e.reps>0),noWeight=missing.length,noWeightDate=missing[0]?.date;
 const daily=useMemo(()=>one?dailyFromEntries(entries):stats.daily,[one,entries,stats.daily]);
 const trends=useMemo(()=>filterEntries(stats.trends,exercise),[stats.trends,exercise]);
 const sum=one?entrySummary(entries):{days:s.workout_days,sets:s.total_sets,reps:s.total_reps,volume_kg:s.total_volume_kg,analyzed:s.analyzed_sessions};
 const week=weekVolume(entries,today,from),change=week.lastWeek===null?null:week.thisWeek-week.lastWeek;
 const lifts=(one?[one]:STAT_EXERCISES).map(x=>({x,best:bestE1rm(all,x)})).filter(r=>r.best);
 // 종목 비중: the largest exercise's share of sets (the tile used to show a weekly day count under this title)
 const shareRows=stats.by_exercise.filter(r=>r.sets>0),totalSets=shareRows.reduce((t,r)=>t+r.sets,0),top=shareRows.reduce<(typeof shareRows)[number]|null>((b,r)=>!b||r.sets>b.sets?r:b,null);
 const cards:StatTile[]=[
 {id:'weekly',title:'주간 볼륨',value:`${formatNumber(week.thisWeek)} kg`,meta:`기간 총 ${formatNumber(sum.volume_kg)} kg`,icon:Weight,detail:<><p className="stats-caption">{week.clipped?`${longDate(week.start)}부터 오늘까지 · 선택한 기간 기준`:change===null?'월요일부터 오늘까지':`지난주 같은 기간 대비 ${change>=0?'+':'−'}${formatNumber(Math.abs(change))} kg`}</p><WeeklyVolumeChart entries={entries} from={from} to={to} colors={colors}/></>},
 {id:'daily',title:'반복 수',value:`${formatNumber(sum.reps)} 회`,meta:`기간 합계 · ${formatNumber(sum.sets)}세트 · 그래프는 날짜별`,icon:Repeat,series:daily.map(d=>d.reps),detail:<DailyChart daily={daily} from={from} to={to} colors={colors}/>},
 {id:'strength',title:'무게 · 추정 1RM',value:lifts[0]?.best?`${formatNumber(lifts[0].best.value,1)} kg`:'기록 없음',meta:lifts[0]?`${exName(lifts[0].x)} · ${lifts[0].best?.demo?'더미 · ':''}Epley 추정`:'중량과 횟수를 기록하세요',icon:TrendingUp,detail:<><dl className="stats-kpis"><E1rmKpi lifts={lifts}/></dl><StrengthChart entries={all} range={range} forced={one} colors={colors}/></>},
 {id:'movement',title:'동작 추세',value:`${formatNumber(sum.analyzed)} 영상`,meta:'템포 · 가동 범위 추정',icon:Video,detail:<MovementChart trends={trends} forced={one} colors={colors}/>},
 {id:'activity',title:'운동한 날',value:`${sum.days} 일`,meta:`주 평균 ${formatNumber(sum.days/weeks,1)}일 · 현재 연속 ${s.current_streak}일 · 최장 ${s.longest_streak}일${one?' (전체 종목)':''}`,icon:CalendarCheck,detail:<WorkoutHeatmap daily={daily} from={from} today={today} onOpenDate={onOpenRecords}/>},
 {id:'share',title:'종목 비중',value:one?exName(one):top?`${exName(top.exercise)} ${Math.round(100*top.sets/totalSets)}%`:'기록 없음',meta:one?'선택한 종목만 보는 중':`세트 기준 가장 많은 종목 · 전체 ${shareRows.length}종목`,icon:ChartColumn,detail:<ShareChart rows={one?stats.by_exercise.filter(r=>r.exercise===one):stats.by_exercise} colors={colors}/>},
 {id:'recent',title:'최근 기록',value:`${entries.length} 건`,meta:'최근 10건 · 날짜별 기록 열기',icon:Flame,detail:<RecentEntries entries={entries} onOpenDate={onOpenRecords}/>},
 {id:'exercises',title:'종목별 요약',value:`${formatNumber(sum.sets)} 세트`,meta:'최고 무게 · 반복 · 볼륨',icon:Dumbbell,detail:<ExerciseTable rows={one?stats.by_exercise.filter(r=>r.exercise===one):stats.by_exercise} entries={all}/>}
 ];
 return <div className={`stats-body${loading?' is-loading':''}`} aria-busy={loading}>
  <p className="stats-range-label" aria-live="polite">{longDate(from)} ~ {longDate(to)} · {formatNumber(days)}일{loading?' · 새로 불러오는 중…':''}</p>
  <DemoBanner count={s.demo_entries} empty={empty} onChanged={onChanged}/>
  {!empty&&noWeight>0&&<p className="stats-weight-note" role="note">무게가 비어 있는 기록 {formatNumber(noWeight)}건은 볼륨·추정 1RM에 들어가지 않아요. <button type="button" className="stats-weight-link" onClick={()=>noWeightDate&&onOpenRecords?onOpenRecords(noWeightDate):onNavigate('records')}>운동 기록에서 무게 넣기</button></p>}
  {empty?<EmptyStats onNavigate={onNavigate} onChanged={onChanged}/>:<>
   <StatsDashboard cards={cards}/>
  </>}
  <details className="stats-notes-disclosure"><summary>수치 계산 방법</summary><MetricNotes/></details>
 </div>;
}

/** Estimated 1RM per exercise (Epley, real entries only when there are any; dummy-only values are marked). Not a measured max. */
function E1rmKpi({lifts}:{lifts:{x:string;best:ReturnType<typeof bestE1rm>}[]}){
 return <div className="stats-kpi stats-kpi-1rm"><dt><TrendingUp size={14} aria-hidden="true"/>추정 1RM <small>Epley · 측정값 아님</small></dt>
  {lifts.length?lifts.map(({x,best})=><dd key={x} className="stats-1rm-row"><span>{exName(x)}</span><b>{formatNumber(best!.value,1)}</b><small>kg</small>{best!.demo&&<em className="stats-badge demo">더미</em>}</dd>)
   :<><dd><b>—</b></dd><dd className="stats-kpi-sub">무게와 반복을 기록하면 계산돼요</dd></>}</div>;
}

/** Dummy entries are always announced; clearing them takes a second confirming click (no confirm() in the viewer). */
function DemoBanner({count,empty,onChanged}:{count:number;empty:boolean;onChanged:()=>void}){
 const [confirming,setConfirming]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 if(!count||empty)return null;
 const clear=async()=>{setBusy(true);setError('');try{await clearDemo();setConfirming(false);onChanged();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 return <div className="stats-demo" role="note"><FlaskConical size={18} aria-hidden="true"/><div><strong>더미 기록 {formatNumber(count)}건이 포함된 통계예요</strong><details><summary>더미 포함 기준</summary><p>화면을 미리 보기 위해 만든 예시 데이터로, 실제 운동이나 영상 분석 결과가 아니에요. 요약 숫자(이번 주 볼륨·운동한 날·연속·세트·볼륨)와 주간 볼륨·일별·종목 비중·운동한 날 그래프, 종목별 요약의 운동한 날·세트·반복·볼륨에는 더미가 합쳐져 있어요. 추정 1RM·최고 무게(요약 칸과 종목별 요약)는 기간 안에 실제 기록이 있으면 더미를 빼고, 더미만 있으면 &lsquo;더미&rsquo;를 붙여요. 무게 추이·동작 추세 그래프는 같은 날(또는 같은 주·달) 안에서만 더미를 빼고, 더미만 있는 날은 속이 빈 점과 &lsquo;더미&rsquo;로 보여 줘요. 최근 기록에서도 더미는 &lsquo;더미&rsquo;로 표시돼요.</p></details>{error&&<p className="stats-error" role="alert">{error}</p>}</div>
  {confirming?<div className="stats-demo-actions"><button type="button" className="button button-danger button-sm" onClick={clear} disabled={busy}>{busy?'지우는 중…':'더미 기록 모두 지우기'}</button><button type="button" className="button button-light button-sm" onClick={()=>setConfirming(false)} disabled={busy}>취소</button></div>
   :<button type="button" className="button button-light button-sm" onClick={()=>setConfirming(true)}>더미 기록 지우기</button>}</div>;
}

function EmptyStats({onNavigate,onChanged}:{onNavigate:(view:string)=>void;onChanged:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const seed=async()=>{setBusy(true);setError('');try{await seedDemo(8);onChanged();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 return <section className="panel stats-empty-card" aria-labelledby="stats-empty-title"><ChartColumn size={28} aria-hidden="true"/><h2 id="stats-empty-title">이 기간에는 아직 기록이 없어요</h2>
  <p>운동 기록 탭에서 날짜별로 세트·반복·무게를 입력하거나, 영상을 분석하면 그날 기록에 자동으로 추가돼요. 기록이 쌓이면 여기에서 통계를 볼 수 있어요.</p>
  <div className="stats-empty-actions"><button type="button" className="button button-dark" onClick={()=>onNavigate('records')}>운동 기록하기</button><button type="button" className="button button-light" onClick={()=>onNavigate('upload')}>영상 분석하기</button><button type="button" className="button button-light" onClick={seed} disabled={busy}><FlaskConical size={15} aria-hidden="true"/>{busy?'더미 기록 만드는 중…':'더미 기록으로 미리 보기 (8주)'}</button></div>
  <p className="stats-empty-note">더미 기록은 &lsquo;더미&rsquo;로 표시되는 예시 데이터이며 언제든 지울 수 있어요. 실제 기록과 섞여도 통계 상단에 건수가 표시돼요.</p>
  {error&&<p className="stats-error" role="alert">{error}</p>}</section>;
}

function MetricNotes(){
 return <section className="stats-notes" aria-labelledby="stats-notes-title"><h2 id="stats-notes-title">수치는 이렇게 계산해요</h2><ul>
  <li><b>볼륨</b> 세트 × 반복 × 무게(kg). 무게를 입력하지 않은 기록(예: 영상에서 자동 기록된 운동)은 0kg으로 계산돼요.</li>
  <li><b>추정 1RM</b> Epley 공식(무게 × (1 + 반복 ÷ 30))으로 계산한 추정치예요. 실제로 측정한 최대 중량이 아니며, 세트당 반복이 10회를 넘으면 오차가 커져요.</li>
  <li><b>템포 · 각도</b> 템포는 업로드 영상은 원판 추적, 웹캠은 관절 위치로, 각도는 RTMPose가 추정한 2D 관절 좌표로 계산한 값이에요. 촬영 각도와 거리에 따라 달라지므로 같은 조건에서 찍은 영상끼리 비교하세요.</li>
  <li><b>추적 신뢰도</b> 관절이 안정적으로 인식된 프레임 비율이에요. 자세가 좋은지 나타내는 점수가 아니에요.</li>
  <li><b>연속 운동일</b> 오늘 또는 어제까지 하루도 빠지지 않고 운동한 날 수예요(한국 시간 기준).</li>
  <li><b>더미</b> 미리 보기용 예시 데이터예요. 실제 운동이나 분석 결과로 보지 마세요.</li>
 </ul></section>;
}
