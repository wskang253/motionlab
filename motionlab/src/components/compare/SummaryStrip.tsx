'use client';
import {tempoText} from './shared';

/** One-line overview: completed reps on both sides, mean tempo ratio and the relative DTW cost of the pair on screen. */
export function SummaryStrip({mineReps,referenceReps,tempo,cost,pair,other='기준'}:{mineReps:number|null;referenceReps:number|null;tempo:number|null;cost:number|null;pair:string;other?:string}){
 return <dl className="cmp-summary" aria-label="비교 요약">
  <div className="mine"><dt>내 반복</dt><dd>{mineReps!==null?`${mineReps}회`:'—'}</dd></div>
  <div className="expert"><dt>{other} 반복</dt><dd>{referenceReps!==null?`${referenceReps}회`:'—'}</dd></div>
  <div><dt>평균 템포 비율 <small>{other}÷나</small></dt><dd>{tempo!==null?`×${tempo.toFixed(2)}`:'—'}<small>{tempo!==null?tempoText(tempo,other):'반복 검출 후 계산'}</small></dd></div>
  <div><dt>선택한 반복 쌍</dt><dd><small>{pair||'반복 검출 후 선택'}</small><small>반복 전체 진행률 기준 · 자세 점수 아님</small></dd></div>
 </dl>;
}
