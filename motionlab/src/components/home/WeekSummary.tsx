'use client';
import {useEffect,useState} from 'react';
import {ArrowRight,CalendarDays,ChartColumn,Dumbbell,Flame,Layers,UserPlus} from 'lucide-react';
import {useAuth} from '../../lib/auth';
import {api} from '../../lib/client';
import {lastWeek,type View} from './route';
// Subset of GET /api/workouts/stats (CONTRACT.md). Only the summary is needed here.
type Summary={workout_days:number;total_sets:number;total_reps:number;total_volume_kg:number;current_streak:number;analyzed_sessions:number;demo_entries:number};
const num=(n:number)=>Math.round(n||0).toLocaleString('ko-KR');
/** Home card: greeting + last-7-days numbers when signed in; a short invitation when anonymous. Never blocks the page. */
export function WeekSummary({offline,refreshKey,onNavigate}:{offline:boolean;refreshKey:string;onNavigate:(v:View)=>void}){
 const {user,loading,version}=useAuth(),[summary,setSummary]=useState<Summary|null>(null),[state,setState]=useState<'idle'|'loading'|'ready'|'error'>('idle');
 const uid=user?.id??null;
 useEffect(()=>{
  if(!uid||offline){setSummary(null);setState('idle');return;}
  let live=true;const {from,to}=lastWeek();setState(s=>s==='ready'?s:'loading');
  api<{summary:Summary}>(`/workouts/stats?from=${from}&to=${to}`,{cache:'no-store'}).then(r=>{if(live){setSummary(r.summary);setState('ready');}}).catch(()=>{if(live)setState('error');});
  return()=>{live=false;};
 },[uid,offline,version,refreshKey]);
 if(loading)return null;
 if(!user)return <section className="week-summary anonymous" aria-labelledby="week-title"><div className="week-summary-head"><div><span className="eyebrow">운동 기록</span><h2 id="week-title">날짜별 기록과 통계는 계정에서</h2><p>계정을 만들면 달력에 운동을 기록하고, 분석한 영상도 그날 기록에 자동으로 모여요. 가입 전 이 브라우저에서 분석한 기록은 계정으로 옮겨져요.</p></div><button type="button" className="button button-light button-sm" onClick={()=>onNavigate('account')}><UserPlus size={15}/>로그인 · 회원가입</button></div></section>;
 const name=user.display_name||user.username,s=summary;
 return <section className="week-summary" aria-labelledby="week-title"><div className="week-summary-head"><div><span className="eyebrow">최근 7일</span><h2 id="week-title">{name}님, 이번 주 운동이에요</h2>{s&&s.demo_entries>0&&<p><span className="tag demo-tag">더미 포함</span> 아래 수치에 더미 기록 {s.demo_entries}개가 섞여 있어요. 실제 분석 결과가 아니에요.</p>}</div><div className="week-summary-links"><button type="button" className="text-button" onClick={()=>onNavigate('records')}><CalendarDays size={15}/>운동 기록 <ArrowRight size={14}/></button><button type="button" className="text-button" onClick={()=>onNavigate('stats')}><ChartColumn size={15}/>통계 <ArrowRight size={14}/></button></div></div>
  {offline?<p className="muted small">분석 서버가 꺼져 있어 이번 주 기록을 불러올 수 없어요.</p>
  :state==='error'&&!s?<p className="muted small">이번 주 기록을 불러오지 못했어요. 잠시 후 다시 확인해 주세요.</p>
  :!s?<div className="skeleton-lines" aria-label="이번 주 기록 불러오는 중"><i/><i/></div>
  :<dl className="mini-stats week-stats"><div><dt><CalendarDays size={14} aria-hidden="true"/>운동한 날</dt><dd>{s.workout_days}<small>/ 7일</small></dd></div><div><dt><Layers size={14} aria-hidden="true"/>세트 · 반복</dt><dd>{num(s.total_sets)}<small>세트 · {num(s.total_reps)}회</small></dd></div><div><dt><Dumbbell size={14} aria-hidden="true"/>볼륨</dt><dd>{num(s.total_volume_kg)}<small>kg</small></dd></div><div><dt><Flame size={14} aria-hidden="true"/>연속 운동</dt><dd>{s.current_streak}<small>일</small></dd></div></dl>}
  {s&&s.workout_days===0&&!offline&&<p className="muted small">최근 7일 기록이 없어요. 운동 기록 탭에서 오늘 운동을 남기거나 영상을 분석해 보세요.</p>}
 </section>;
}
