'use client';
import {HelpLink} from '../ui/HelpLink';
import {Play,Repeat,Repeat2,Square} from 'lucide-react';
import {formatTime,type Exercise} from '../../lib/types';
import {JOINT_SHORT,percent,primaryAngle,type RepSummary} from './timeline';

export type Segment={index:number;loop:boolean};
/** Rep-by-rep timeline: duration, primary-angle range and merged phase durations; each card seeks or plays just that rep.
 * The play and loop buttons stay mounted and turn into the stop button while their mode plays, so keyboard focus never drops
 * to the page; one always-present status line announces what is playing. */
export function RepCards({exercise,reps,current,selected,segment,onSelect,onPlay,onStop}:{exercise:Exercise;reps:RepSummary[];current:number;selected:number|null;segment:Segment|null;onSelect:(index:number)=>void;onPlay:(index:number,loop:boolean)=>void;onStop:()=>void}){
 const joint=JOINT_SHORT[primaryAngle(exercise)]||'주요 관절';
 const longest=Math.max(...reps.map(r=>r.duration),.01);
 return <section className="panel rt-reps" aria-labelledby="rt-reps-title"><div className="section-heading"><div><span className="eyebrow">반복별</span><h2 id="rt-reps-title">반복별 움직임</h2><HelpLink section="result"/></div><span className="count-bubble">{reps.length}</span></div>
  {reps.length?<ol className="rt-rep-grid">{reps.map(rep=>{const active=current===rep.index||selected===rep.index,playing=segment?.index===rep.index,total=rep.phases.reduce((s,p)=>s+p.duration,0);
   return <li key={rep.index} className={`rt-rep${active?' active':''}${playing?' playing':''}`}>
    <button type="button" className="rt-rep-main" aria-current={current===rep.index?'true':undefined} onClick={()=>onSelect(rep.index)} aria-label={`${rep.index+1}번째 반복, ${formatTime(rep.start)}부터, ${rep.duration.toFixed(1)}초. 이 반복으로 이동`}>
     <span className="rt-rep-index">{String(rep.index+1).padStart(2,'0')}</span>
     <span className="rt-rep-head"><strong>{rep.index+1}번째 반복</strong><small>{formatTime(rep.start)} — {formatTime(rep.end)}</small></span>
     <span className="rt-rep-dur">{rep.duration.toFixed(1)}<small>초</small></span>
    </button>
    <span className="rt-rep-bar" aria-hidden="true"><i style={{width:`${Math.round(rep.duration/longest*100)}%`}}/></span>
    <dl className="rt-rep-stats"><div><dt>{joint} 최저</dt><dd>{rep.min!==null?`${rep.min.toFixed(0)}°`:'—'}</dd></div><div><dt>{joint} 최고</dt><dd>{rep.max!==null?`${rep.max.toFixed(0)}°`:'—'}</dd></div><div><dt>움직인 범위</dt><dd>{rep.min!==null&&rep.max!==null?`${(rep.max-rep.min).toFixed(0)}°`:'—'}</dd></div><div><dt>추적 신뢰도</dt><dd>{Number.isFinite(rep.quality)?percent(rep.quality):'—'}</dd></div></dl>
    {rep.phases.length>0&&<div className="rt-phases"><span className="rt-phase-bar" aria-hidden="true">{rep.phases.map(p=><i key={p.name} className={`ph-${p.name}`} style={{flexGrow:Math.max(p.duration,.01)/Math.max(total,.01)}}/>)}</span><ul>{rep.phases.map(p=><li key={p.name}><i className={`ph-${p.name}`} aria-hidden="true"/>{p.title} <b>{p.duration.toFixed(1)}초</b></li>)}</ul></div>}
    <div className="rt-rep-actions">{([false,true] as const).map(loop=>{const on=playing&&!!segment?.loop===loop,n=rep.index+1;
     return <button key={loop?'loop':'once'} type="button" className="button button-light button-sm" onClick={()=>on?onStop():onPlay(rep.index,loop)}
      aria-label={on?`${n}번째 반복 ${loop?'구간 반복':'재생'} 멈춤`:loop?`${n}번째 반복 구간 반복 재생`:`${n}번째 반복 재생`}>{on?<Square size={13}/>:loop?<Repeat size={13}/>:<Play size={13}/>}{on?'재생 멈춤':loop?'구간 반복':'이 반복 재생'}</button>;})}
     {playing&&<span className="rt-playing" aria-hidden="true">{segment?.loop?'구간 반복 중':'이 반복 재생 중'}</span>}</div>
   </li>;})}</ol>:<div className="inline-empty"><Repeat2 size={26}/><p>완료된 반복을 찾지 못했어요.</p><span>준비 자세부터 온전한 반복이 보이는 영상인지 확인해 주세요. 관절이 가려진 구간은 판정을 보류합니다.</span></div>}
 <p className="fl-sr-only" role="status">{segment&&reps.some(r=>r.index===segment.index)?`${segment.index+1}번째 반복 ${segment.loop?'구간 반복 중':'재생 중'}`:''}</p>
 </section>;
}
