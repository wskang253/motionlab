'use client';
import type {ReactNode} from 'react';
import {Info} from 'lucide-react';
import type {DtwAlignment} from '../../lib/dtw';
import {phaseTitle} from '../../lib/comparison';
import type {Exercise} from '../../lib/types';
import {AlignmentChart} from './AlignmentChart';
import {JOINTS,secs,tempoText,type PhaseKey} from './shared';

export function DtwPanel({exercise,alignment,empty,emptyAction,time,expertTime,live,activePhase,onSeek,onPhase,other='기준 동작'}:{other?:string;exercise:Exercise;alignment:DtwAlignment|null;empty:string;emptyAction?:ReactNode;time:number;expertTime:number;live:boolean;activePhase:PhaseKey;onSeek:(time:number)=>void;onPhase:(key:PhaseKey)=>void}){
 return <section className="cmp-card cmp-dtw" aria-labelledby="cmp-dtw-title"><header className="cmp-card-head"><div><span className="cmp-eyebrow">동작 시간 맞춤 (DTW)</span><h3 id="cmp-dtw-title">DTW 동작 정렬</h3></div>{alignment&&<span className="cmp-badge">{alignment.method==='phase-dtw'?'단계별 DTW':'반복 전체 DTW'} · 비용 {alignment.cost.toFixed(2)}</span>}</header>
  <p className="cmp-explain"><Info size={15} aria-hidden="true"/><span>속도가 달라도 같은 동작 순간끼리 맞춥니다. 내 관절 각도 곡선과 {other} 곡선을 시간축에서 늘이고 줄여 모양이 가장 잘 겹치는 대응(경로)을 찾습니다.{alignment?.method==='phase-dtw'?` 단계 경계(${(['lowering','bottom','rising'] as const).map(p=>phaseTitle(exercise,p)).join('·')})는 서로 고정하고 단계마다 따로 맞춥니다.`:alignment?' 두 반복의 단계 구성이 달라 반복 전체를 한 번에 맞췄습니다.':''} DTW 비용은 낮을수록 움직임 모양이 더 비슷하다는 뜻이며, 자세 점수나 올바른 자세 판정이 아닙니다.</span></p>
  {!alignment?<div className="cmp-empty-card"><span>{empty}</span>{emptyAction}</div>:<div className="cmp-dtw-body"><AlignmentChart alignment={alignment} exercise={exercise} other={other} time={time} expertTime={expertTime} live={live} onSeek={onSeek}/>
   <ol className="cmp-seg-cards">{alignment.segments.map((s,i)=>{const key:PhaseKey=s.phase==='repetition'?'all':s.phase,now=time>=s.mine.start&&time<=s.mine.end,stats=`cmp-seg-stats-${i}`;return <li key={i} className={`cmp-seg-card phase-${key}${activePhase===key?' active':''}${now?' now':''}`}>
    <button type="button" className="cmp-seg-pick" aria-pressed={activePhase===key} aria-describedby={stats} onClick={()=>onPhase(key)}>{phaseTitle(exercise,s.phase)}{now&&<em>지금</em>}</button>
    <div id={stats} className="cmp-seg-stats"><dl><div><dt>나</dt><dd className="mine-ink">{secs(s.mine.end-s.mine.start)}</dd></div><div><dt>{other}</dt><dd className="expert-ink">{secs(s.expert.end-s.expert.start)}</dd></div><div><dt>템포 비율</dt><dd>×{Number.isFinite(s.tempoRatio)?s.tempoRatio.toFixed(2):'—'}</dd></div><div><dt>DTW 비용</dt><dd>{Number.isFinite(s.cost)?s.cost.toFixed(2):'—'}</dd></div></dl>
    <small>{tempoText(s.tempoRatio,other)}</small>
    <ul aria-label="관절별 평균 각도 차이">{JOINTS.filter(j=>s.jointDiff[j.key]!==null&&s.jointDiff[j.key]!==undefined).map(j=><li key={j.key}><span>{j.name}</span><b>{s.jointDiff[j.key]!.toFixed(1)}°</b></li>)}</ul></div>
   </li>;})}</ol></div>}
  {alignment&&<p className="cmp-footnote">관절별 값은 DTW로 맞춘 순간끼리의 평균 각도 차이입니다. 영상에서 추정한 2D 각도라 촬영 방향이 다르면 차이가 커질 수 있습니다. 템포 비율은 {other} 구간 시간 ÷ 내 구간 시간입니다. DTW 비용은 같은 화면의 반복 쌍끼리만 비교하는 상대값입니다.</p>}
 </section>;
}
