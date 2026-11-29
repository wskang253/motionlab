'use client';
import {STAT_EXERCISES,bestE1rm,bestWeight,exName,formatNumber,type StatByExercise,type StatEntry} from '../../lib/stats';

const kg=(v:{value:number;demo:boolean}|null)=>!v?'—':<>{formatNumber(v.value,1)}kg{v.demo&&<> <em className="stats-badge demo">더미</em></>}</>;
/** Per-exercise numbers for the range: days/sets/reps/volume from the server (dummy included, see the banner); heaviest weight and
 * estimated 1RM from the entries with the KPI's rule (weight and reps, real entries first, dummy-only marked) so they agree. */
export function ExerciseTable({rows,entries}:{rows:StatByExercise[];entries:StatEntry[]}){
 const list=STAT_EXERCISES.map(k=>rows.find(r=>r.exercise===k)).filter((r):r is StatByExercise=>!!r&&(r.days>0||r.sets>0));
 return <section className="panel stats-card wide" aria-labelledby="stats-ex-title"><header className="stats-card-head"><div><span className="eyebrow">종목별</span><h2 id="stats-ex-title">종목별 요약</h2></div></header>
  {list.length?<div className="stats-table-scroll"><table className="stats-table stats-table-visible"><caption className="stats-sr">선택한 기간의 종목별 운동일, 세트, 반복, 볼륨, 최고 무게, 추정 1RM</caption>
   <thead><tr><th scope="col">종목</th><th scope="col">운동한 날</th><th scope="col">세트</th><th scope="col">반복</th><th scope="col">볼륨</th><th scope="col">최고 무게</th><th scope="col">추정 1RM<span className="stats-th-note">Epley</span></th></tr></thead>
   <tbody>{list.map(r=><tr key={r.exercise}><th scope="row">{exName(r.exercise)}</th><td>{formatNumber(r.days)}일</td><td>{formatNumber(r.sets)}</td><td>{formatNumber(r.reps)}회</td><td>{r.volume_kg?`${formatNumber(r.volume_kg)}kg`:'—'}</td><td>{kg(bestWeight(entries,r.exercise))}</td><td>{kg(bestE1rm(entries,r.exercise))}</td></tr>)}</tbody></table></div>
   :<div className="stats-empty">이 기간에는 종목별 기록이 없어요.</div>}
  <p className="stats-caption">최고 무게·추정 1RM은 무게와 반복이 있는 기록만 쓰고, 실제 기록이 있으면 더미는 빼요(더미만 있으면 &lsquo;더미&rsquo; 표시). 추정 1RM은 실제 측정값이 아닌 계산 추정치예요.</p>
 </section>;
}
