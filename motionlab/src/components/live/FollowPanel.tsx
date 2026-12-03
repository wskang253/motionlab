'use client';
import {phaseLabel,type Exercise,type PoseFrame} from '../../lib/types';
import {diffHint,gauge,mirrorFrame,summarize,type FollowDiff,type FollowStats,type JointDiff} from '../../lib/follow';
import {JointMetrics} from '../result/JointMetrics';
import {OverlaySkeleton} from '../compare/OverlaySkeleton';

/** Live follow-along comparison: primary-joint gauge, both phases/reps, overlaid skeletons and the full metric list.
 * Everything is a difference from the chosen video at the lag-adjusted moment, not a form score. */
export function FollowPanel({exercise,live,waiting=false,refEnded=false,mine,mineAspect,refFrame,refAspect,refMirror,onRefMirror,diff,diffs=[],stats,title}:{exercise:Exercise;live:boolean;waiting?:boolean;refEnded?:boolean;mine:PoseFrame|null;mineAspect:number;refFrame:PoseFrame|null;refAspect:number;refMirror:boolean;onRefMirror:(on:boolean)=>void;diff:JointDiff|null;diffs?:FollowDiff[];stats:FollowStats;title:string}){
 const summary=summarize(stats);
 return <aside className="live-side follow-side" aria-label="따라하기 실시간 비교">
  <section className={`panel follow-gauge${diff?` ${diff.state}`:''}`} aria-live="off">
   <span className="eyebrow">실시간 차이</span>
   <h3>{diff?diff.label:'주요 관절 각도'}</h3>
   <div className="follow-values"><div><small>나</small><b>{diff?`${Math.round(diff.mine)}°`:'—'}</b></div><div><small>기준</small><b className="ref">{diff?`${Math.round(diff.ref)}°`:'—'}</b></div><div><small>차이</small><b className="delta">{diff?`${diff.diff>0?'+':''}${Math.round(diff.diff)}°`:'—'}</b></div></div>
   <div className="follow-bar" role="img" aria-label={diff?`${diff.label} 차이 ${Math.abs(Math.round(diff.diff))}도, ${diffHint(diff)}`:'아직 비교할 각도가 없어요'}><i className="zone"/><i className="mark" style={{left:`${gauge(diff?.diff??0)*100}%`}}/></div>
   <div className="follow-bar-scale"><span>더 굽힘</span><span>같음</span><span>덜 굽힘</span></div>
   <p className="follow-hint">{waiting&&live?'운동자와 촬영 각도를 확인하면 기준 영상이 시작돼요':refEnded&&live?'기준 영상이 끝났어요. 반복 재생을 켜거나 운동을 종료해 주세요.':diff?diffHint(diff):live?'두 사람의 관절이 모두 보일 때 차이를 계산해요.':'시작하면 기준 영상과 내 각도를 실시간으로 비교해요.'}</p>
   <div className="follow-phases"><div><small>나</small><span>{mine?phaseLabel(mine.phase||'unknown'):'대기'}</span><em>{mine?.rep_count??0}회</em></div><div><small>기준</small><span>{refFrame?phaseLabel(refFrame.phase||'unknown'):'대기'}</span><em>{refFrame?.rep_count??0}회</em></div></div>
  </section>
  {live&&<section className="panel follow-diffs" aria-label="기준 영상과 다른 점"><span className="eyebrow">기준 영상과 다른 점</span>
   {diffs.length?<><h3>{diffs.some(d=>d.state==='different')?'지금 이렇게 맞춰 보세요':'기준과 비슷하게 따라 하고 있어요'}</h3>
    <ul>{diffs.map(d=><li key={d.key} className={d.state}><span><strong>{d.state==='different'?d.hint:d.label}</strong><small>{d.state==='different'?`${d.label} · `:''}나 {Math.round(d.mine)}° / 기준 {Math.round(d.ref)}°</small></span><b>{d.state==='similar'?'비슷함':`${Math.abs(Math.round(d.diff))}° 차이`}</b></li>)}</ul></>
   :<p className="micro-copy">두 사람의 관절이 모두 보이고 기준 영상이 재생 중일 때 다른 점을 보여 줘요.</p>}
   <p className="micro-copy">±10° 안은 '비슷함'이에요. 기준 영상과의 차이일 뿐 자세 점수가 아니에요.</p></section>}
  <OverlaySkeleton mineFrame={mirrorFrame(mine)} expertFrame={refFrame} mineAspect={mineAspect} expertAspect={refAspect} mirror={refMirror} onMirror={onRefMirror} guides other="기준 영상" mineLabel="나(거울 방향)" expertLabel={title}/>
  {summary&&<section className="panel follow-summary"><span className="eyebrow">{live?'지금까지':'세션 요약'}</span><h3>{live?'지금까지 따라 한 결과':'이번 따라하기 요약'}</h3>
   <dl><div><dt>주요 관절 평균 차이</dt><dd>{summary.meanAbs.toFixed(0)}°</dd></div><div><dt>비슷했던 순간</dt><dd>{Math.round(summary.similarRatio*100)}%</dd></div><div><dt>가장 큰 차이</dt><dd>{summary.maxAbs.toFixed(0)}°</dd></div></dl>
   <p className="micro-copy">±10° 안을 '비슷함'으로 센 단순 비교이며 자세 점수가 아니에요. 측정 {summary.count}회.</p></section>}
  <section className="panel follow-metrics"><span className="eyebrow">전체 지표</span><h3>이 순간의 관절 지표</h3><JointMetrics frame={mine} aspect={mineAspect} exercise={exercise} other={{frame:refFrame,aspect:refAspect,label:'기준'}} compact/></section>
 </aside>;
}
