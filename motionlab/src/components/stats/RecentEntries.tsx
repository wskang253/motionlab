'use client';
import {Pencil} from 'lucide-react';
import type {WorkoutEntry} from '../../lib/workouts';
import {exName,formatNumber,longDate,recentEntries} from '../../lib/stats';

const SOURCE:Record<WorkoutEntry['source'],string>={auto:'영상 분석',manual:'직접 입력',demo:'더미'};
/** The newest entries of the range with what was recorded. Editing stays on the records screen (its form keeps the auto-entry
 * locks), so each row only opens that day there. Form errors are not listed: MotionLab has no form judge (CON-02). */
export function RecentEntries({entries,onOpenDate}:{entries:WorkoutEntry[];onOpenDate?:(date:string)=>void}){
 const list=recentEntries(entries,10);
 return <section className="panel stats-card wide" aria-labelledby="stats-recent-title"><header className="stats-card-head"><div><span className="eyebrow">최근</span><h2 id="stats-recent-title">최근 기록<small>최신 {list.length}건</small></h2></div></header>
  {list.length?<ul className="stats-recent">{list.map(e=>{const tracking=e.metrics?.tracking;return <li key={e.id} className={e.source==='demo'?'demo':''}>
   <div className="stats-recent-main"><strong>{exName(e.exercise)}</strong><span>{longDate(e.date)}</span><span className={`stats-badge ${e.source}`}>{SOURCE[e.source]}</span></div>
   <dl className="stats-recent-values"><div><dt>세트 × 반복</dt><dd>{e.sets} × {e.reps}회</dd></div><div><dt>무게</dt><dd>{e.weight_kg?`${formatNumber(e.weight_kg,1)}kg`:'—'}</dd></div><div><dt>볼륨</dt><dd>{e.weight_kg?`${formatNumber(e.sets*e.reps*e.weight_kg)}kg`:'—'}</dd></div>
    {Number.isFinite(tracking)&&<div><dt>추적 신뢰도 <small>자세 점수 아님</small></dt><dd>{Math.round((tracking as number)*100)}%</dd></div>}</dl>
   {onOpenDate&&<button type="button" className="button button-light button-sm" onClick={()=>onOpenDate(e.date)} aria-label={`${longDate(e.date)} ${exName(e.exercise)} 기록 수정하러 운동 기록 열기`}><Pencil size={14} aria-hidden="true"/>수정</button>}
  </li>;})}</ul>:<div className="stats-empty">이 기간에는 기록이 없어요.</div>}
  <p className="stats-caption">수정은 운동 기록 화면의 그 날짜에서 해요. 영상에서 자동 기록된 운동은 종목·반복 수·연결된 영상은 분석 결과를 따르고, 무게·세트·RPE·시간·메모는 고칠 수 있어요.</p>
 </section>;
}
