'use client';
import {Repeat} from 'lucide-react';
import type {PhaseKey} from './shared';
import {secs} from './shared';

export type PhaseTab={key:PhaseKey;title:string;mine:number|null;expert:number|null};
export function PhaseTabs({tabs,active,current,loop,onSelect,onLoop,disabled,other='기준'}:{other?:string;tabs:PhaseTab[];active:PhaseKey;current:PhaseKey|null;loop:boolean;onSelect:(key:PhaseKey)=>void;onLoop:(on:boolean)=>void;disabled?:boolean}){
 return <div className="cmp-phases"><div className="cmp-phase-tabs" role="group" aria-label="운동 단계별로 보기">{tabs.map(tab=><button key={tab.key} type="button" className={`cmp-phase-tab phase-${tab.key}${active===tab.key?' active':''}${current===tab.key?' now':''}`} aria-pressed={active===tab.key} disabled={disabled} onClick={()=>onSelect(tab.key)}>
  <strong>{tab.title}{current===tab.key&&tab.key!=='all'&&<em>지금</em>}</strong>
  <span><b className="mine-ink">나 {tab.mine!==null?secs(tab.mine):'—'}</b><b className="expert-ink">{other} {tab.expert!==null?secs(tab.expert):'—'}</b></span></button>)}</div>
  <label className="cmp-chip-toggle"><input type="checkbox" checked={loop} disabled={disabled} onChange={e=>onLoop(e.target.checked)}/><Repeat size={15} aria-hidden="true"/>구간 반복</label></div>;
}
