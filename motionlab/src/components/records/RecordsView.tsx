'use client';
import {PageHeader} from '../ui/PageHeader';
import {Drawer} from '../ui/Drawer';
import {HelpLink} from '../ui/HelpLink';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ChartColumn,LogIn,Plus,RefreshCw,UserPlus} from 'lucide-react';
import {useAuth} from '../../lib/auth';
import type {Session} from '../../lib/types';
import {addMonths,createWorkout,deleteWorkout,formatCount,formatMonth,formatVolume,gridRange,groupByDate,isAuthError,isOfflineError,listSessions,listWorkouts,monthGrid,monthOf,msUntilSeoulMidnight,seoulToday,summarizePeriod,updateWorkout,type WorkoutEntry,type WorkoutInput} from '../../lib/workouts';
import {TrainingHub} from '../training/TrainingHub';
import {ComparePicker} from './ComparePicker';
import {DayPanel} from './DayPanel';
import {DemoControls} from './DemoControls';
import {MonthCalendar} from './MonthCalendar';
import {SessionLibrary} from './SessionLibrary';
/** onDateChange: the selected day is written to the URL (?view=records&date=) so back from a result, or a reload, returns to it. */
type Props={onOpenSession:(id:string,opts?:{focus?:'compare'})=>void;onNavigate:(view:string)=>void;initialDate?:string|null;onDateChange?:(date:string)=>void};
type LoadState='loading'|'ready'|'error'|'offline'|'auth';
const motionOk=()=>typeof window!=='undefined'&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const pad=(n:number)=>String(n).padStart(2,'0');
/** 운동 기록: month calendar + selected day + own-record comparison + analysed videos. Entries are fetched per visible grid range. */
export function RecordsView({onOpenSession,onNavigate,initialDate=null,onDateChange}:Props){
 const [dayOpen,setDayOpen]=useState(false);
 const {user,loading:authLoading,error:authError,version,refresh:refreshAuth}=useAuth(),uid=user?.id??null;
 const [today,setToday]=useState(()=>seoulToday());
 // A tab left open past midnight (Seoul) moves 'today' on: timer at the next midnight, plus a re-check when the tab is shown again.
 useEffect(()=>{let timer:ReturnType<typeof setTimeout>;const check=()=>setToday(seoulToday());
  const schedule=()=>{clearTimeout(timer);timer=setTimeout(()=>{check();schedule();},msUntilSeoulMidnight()+500);};
  const wake=()=>{if(document.visibilityState==='visible'){check();schedule();}};
  schedule();document.addEventListener('visibilitychange',wake);window.addEventListener('focus',wake);
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake);};},[]);
 const [view,setView]=useState(()=>monthOf(initialDate??today)),[selected,setSelected]=useState(initialDate??today);
 // ?view=records&date= (e.g. from a result's '운동 기록 보기' link or back/forward): select that day.
 useEffect(()=>{if(initialDate){setSelected(initialDate);setView(monthOf(initialDate));}},[initialDate]);
 const [entries,setEntries]=useState<WorkoutEntry[]>([]),[state,setState]=useState<LoadState>('loading'),[fetching,setFetching]=useState(true),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const [sessions,setSessions]=useState<Session[]>([]),[sessionsLoading,setSessionsLoading]=useState(true),[sessionsOffline,setSessionsOffline]=useState(false),[sessionsError,setSessionsError]=useState('');
 const [seed,setSeed]=useState<{id:string;n:number}|null>(null);
 const grid=useMemo(()=>monthGrid(view.year,view.month),[view]),{from,to}=gridRange(grid);
 const bump=useCallback(()=>setReload(n=>n+1),[]);
 const retry=()=>{if(!uid)refreshAuth();bump();};
 const fail=useCallback((e:unknown)=>{if(isAuthError(e))setState('auth');else if(isOfflineError(e))setState('offline');},[]);
 // Workout entries for the visible 6-week grid. A newer request wins.
 const seq=useRef(0);
 useEffect(()=>{
  if(authLoading)return;
  // /auth/me failed (server offline): say so instead of asking an existing account to sign in.
  if(!uid){seq.current++;setEntries([]);setState(authError?'offline':'auth');setError(authError);setFetching(false);return;}
  const n=++seq.current;setFetching(true);
  listWorkouts(from,to).then(list=>{if(n!==seq.current)return;setEntries(list);setState('ready');setError('');})
   .catch(e=>{if(n!==seq.current)return;setError((e as Error).message);setState(isAuthError(e)?'auth':isOfflineError(e)?'offline':'error');})
   .finally(()=>{if(n===seq.current)setFetching(false);});
 },[from,to,uid,authLoading,authError,version,reload]);
 // Analysed videos. While one is queued/processing poll, and refetch entries when a new analysis completes (auto record).
 const completedKey=useRef<string|null>(null);
 const loadSessions=useCallback(()=>listSessions().then(list=>{
  setSessions(list);setSessionsOffline(false);setSessionsError('');
  const key=list.filter(s=>s.status==='completed').map(s=>s.id).sort().join('|');
  if(completedKey.current!==null&&completedKey.current!==key)bump();completedKey.current=key;
 }).catch(e=>{setSessionsOffline(isOfflineError(e));setSessionsError((e as Error).message);}).finally(()=>setSessionsLoading(false)),[bump]);
 useEffect(()=>{loadSessions();},[loadSessions,version]);
 const active=sessions.some(s=>s.status==='queued'||s.status==='processing');
 useEffect(()=>{
  const tick=()=>{if(document.visibilityState==='visible')loadSessions();};
  const timer=setInterval(tick,active?6000:30000);document.addEventListener('visibilitychange',tick);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',tick);};
 },[active,loadSessions]);
 const byDate=useMemo(()=>groupByDate(entries),[entries]);
 const monthKey=`${view.year}-${pad(view.month)}`;
 const month=useMemo(()=>summarizePeriod(entries,d=>d.startsWith(monthKey)),[entries,monthKey]);
 const gridDemo=useMemo(()=>entries.filter(e=>e.source==='demo').length,[entries]);
 function choose(date:string){setSelected(date);onDateChange?.(date);}
 function select(date:string,open=true){if(open)setDayOpen(true);choose(date);const m=monthOf(date);if(m.year!==view.year||m.month!==view.month)setView(m);}
 function shiftMonth(delta:number){const m=addMonths(view.year,view.month,delta),t=monthOf(today);setView(m);choose(m.year===t.year&&m.month===t.month?today:`${m.year}-${pad(m.month)}-01`);}
 const goToday=()=>{setView(monthOf(today));choose(today);};
 const mutate=async<T,>(run:()=>Promise<T>)=>{try{const r=await run();bump();return r;}catch(e){fail(e);throw e;}};
 // The saved entry is shown at once; the refetch (bump) then brings the server's full list.
 const upsert=(entry:WorkoutEntry)=>setEntries(old=>[entry,...old.filter(e=>e.id!==entry.id)]);
 const compare=(id:string)=>{setSeed({id,n:Date.now()});requestAnimationFrame(()=>document.getElementById('rec-compare')?.scrollIntoView({behavior:motionOk()?'smooth':'auto',block:'start'}));};
 const anonymous=state==='auth';
 return <TrainingHub onChange={bump} onDate={select} onOpenSession={id=>onOpenSession(id)} refreshToken={reload} initialTab={initialDate?'calendar':'workout'} calendar={<div className="rec-root">
  <PageHeader className="rec-intro" eyebrow="운동 기록" title="하루하루 쌓이는 나의 운동" description="달력에서 운동한 날을 고르고, 기록을 이어가세요." actions={
   <div className="rec-intro-actions"><button type="button" className="button button-light" onClick={()=>onNavigate('stats')}><ChartColumn size={16}/>통계 보기</button><button type="button" className="button button-dark" onClick={()=>onNavigate('upload')}><Plus size={16}/>영상 분석</button></div>}><HelpLink section="records"/></PageHeader>
  {anonymous?<section className="panel rec-auth" aria-labelledby="rec-auth-heading">
   <span className="rec-auth-icon" aria-hidden="true"><UserPlus size={24}/></span>
   <div><h2 id="rec-auth-heading">운동 기록은 계정에 저장돼요</h2>
    <p>계정을 만들면 달력에 날짜별 운동을 기록하고, 분석한 영상이 그날의 운동으로 자동 저장돼요. 계정을 만들기 전에 이 브라우저에서 분석한 영상과 기록도 그대로 계정에 남아요.</p>
    <div className="empty-actions"><button type="button" className="button button-dark" onClick={()=>onNavigate('account')}><UserPlus size={15}/>계정 만들기</button><button type="button" className="button button-light" onClick={()=>onNavigate('account')}><LogIn size={15}/>로그인</button></div></div>
  </section>
  :<>
   {state==='offline'&&<div className="notice" role="status"><span>분석 서버에 연결할 수 없어 운동 기록을 불러오지 못했어요. 서버가 켜지면 다시 확인해 주세요.</span><button type="button" className="text-button" onClick={retry}><RefreshCw size={13}/>다시 시도</button></div>}
   {state==='error'&&<div className="notice error" role="alert"><span>{error||'운동 기록을 불러오지 못했어요.'}</span><button type="button" className="text-button" onClick={retry}><RefreshCw size={13}/>다시 시도</button></div>}
   <div className="rec-layout">
    <section className="panel rec-cal-panel" aria-label="운동 달력">
     <MonthCalendar year={view.year} month={view.month} today={today} selected={selected} byDate={byDate} busy={fetching} onSelect={select} onMonth={shiftMonth} onToday={goToday}/>
     <div className="rec-month-summary" aria-label={`${formatMonth(view.year,view.month)} 요약`}>
      <h3>{view.month}월 요약{fetching&&<span className="muted small"> · 불러오는 중…</span>}</h3>
      <dl className="rec-chips">
       <div><dt>운동일수</dt><dd>{month.days}<small>일</small></dd></div>
       <div><dt>총 세트</dt><dd>{formatCount(month.sets)}<small>세트</small></dd></div>
       <div><dt>총 반복</dt><dd>{formatCount(month.reps)}<small>회</small></dd></div>
       <div><dt>볼륨</dt><dd>{formatVolume(month.volume)}</dd></div>
      </dl>
      <p className="muted small">볼륨 = 세트 × 반복 × 무게(무게가 없으면 0). {month.demoEntries?<strong className="rec-demo-text">이번 달 수치에 더미 기록 {month.demoEntries}건이 포함돼 있어요.</strong>:'자동 기록의 반복 수는 영상에서 센 추정값이에요(원판 추적 또는 관절 움직임).'}</p>
     </div>
    </section>
    <Drawer title={`${selected} 운동 기록`} open={dayOpen} onOpenChange={setDayOpen}><DayPanel key={selected} date={selected} today={today} entries={byDate[selected]??[]} sessions={sessions} loading={fetching}
     onCreate={async v=>{upsert(await mutate(()=>createWorkout(v)));}} onUpdate={async(id,patch:Partial<WorkoutInput>)=>{upsert(await mutate(()=>updateWorkout(id,patch)));}} onDelete={async id=>{await mutate(()=>deleteWorkout(id));setEntries(old=>old.filter(e=>e.id!==id));}}
     onOpenSession={id=>onOpenSession(id)} onCompare={id=>{setDayOpen(false);compare(id);}}/></Drawer>
   </div>
  </>}
  <ComparePicker sessions={sessions} loading={sessionsLoading} seed={seed} onOpen={id=>onOpenSession(id,{focus:'compare'})} onNavigate={onNavigate}/>
  {!anonymous&&<DemoControls demoCount={gridDemo} disabled={state==='offline'} onSeeded={()=>{goToday();bump();}} onCleared={bump} onError={fail}/>}
  <details className="panel record-disclosure"><summary>내 분석 기록 펼치기</summary><SessionLibrary sessions={sessions} loading={sessionsLoading} offline={sessionsOffline} error={sessionsError} onOpen={id=>onOpenSession(id)} onUpload={()=>onNavigate('upload')} onRetry={()=>{setSessionsLoading(true);loadSessions();}}/></details>
 </div>}/>;
}
