'use client';
import {ArrowLeftRight} from 'lucide-react';
import type {Repetition} from '../../lib/types';

export function RepPairPicker({mineReps,expertReps,mineRep,expertRep,auto,best,onMine,onExpert,other='기준 동작'}:{other?:string;mineReps:Repetition[];expertReps:Repetition[];mineRep:number;expertRep:number;auto:boolean;best:{index:number;cost:number}|null;onMine:(index:number)=>void;onExpert:(index:number|null)=>void}){
 return <div className="cmp-reps"><label className="cmp-field mine"><span>내 반복</span><select aria-label="비교할 내 반복" value={mineReps.length?mineRep:-1} disabled={!mineReps.length} onChange={e=>onMine(Number(e.target.value))}>{mineReps.length?mineReps.map((r,i)=><option key={i} value={i}>{i+1}번째 · {r.duration.toFixed(1)}초</option>):<option value={-1}>반복 검출 대기</option>}</select></label>
  <ArrowLeftRight size={17} aria-hidden="true" className="cmp-reps-arrow"/>
  <label className="cmp-field expert"><span>{other} 반복</span><select aria-label={`비교할 ${other} 반복`} value={auto?'auto':String(expertRep)} disabled={!expertReps.length} onChange={e=>onExpert(e.target.value==='auto'?null:Number(e.target.value))}>{expertReps.length?<><option value="auto">같은 순서 · {expertRep+1}번째</option>{expertReps.map((r,i)=><option key={i} value={i}>{i+1}번째 · {r.duration.toFixed(1)}초</option>)}</>:<option value="auto">반복 검출 대기</option>}</select></label>
</div>;
}
