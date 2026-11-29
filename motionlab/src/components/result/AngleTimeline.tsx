'use client';
import {useEffect,useMemo,useRef,useState,type KeyboardEvent,type MouseEvent} from 'react';
import type {Exercise,PoseFrame,Repetition} from '../../lib/types';
import {formatTime,nearestFrame} from '../../lib/types';
import {JOINT_SHORT,angleSeries,availableAngles,primaryAngle} from './timeline';

const H=220,L=42,R=14,T=22,B=30,DASH:Record<string,string|undefined>={knee:undefined,hip:'7 4',elbow:'2 4',torso:'10 3 2 3'};
const clamp=(v:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,v));
const linePath=(pts:([number,number]|null)[])=>{let d='',pen=false;pts.forEach(p=>{if(!p){pen=false;return;}d+=`${pen?'L':'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`;pen=true;});return d;};
/** Joint angle over the whole video with repetition bands and a playback cursor. Click or arrow keys seek the main video.
 * The hover readout follows a mouse or pen only: on touch a tap seeks and the readout keeps following playback. */
export function AngleTimeline({exercise,frames,reps,duration,time,selectedRep,onSeek}:{exercise:Exercise;frames:PoseFrame[];reps:Repetition[];duration:number;time:number;selectedRep:number|null;onSeek:(time:number)=>void}){
 const primary=primaryAngle(exercise),available=useMemo(()=>availableAngles(frames),[frames]);
 const [shown,setShown]=useState<string[]>([primary]),[width,setWidth]=useState(640),[hover,setHover]=useState<number|null>(null);
 const box=useRef<HTMLDivElement>(null);
 useEffect(()=>{const el=box.current;if(!el)return;const fit=()=>setWidth(Math.max(280,Math.round(el.clientWidth)));fit();const o=new ResizeObserver(fit);o.observe(el);return()=>o.disconnect();},[]);
 const keys=available.filter(k=>shown.includes(k)),span=Math.max(duration||frames[frames.length-1]?.time||0,.01),IW=width-L-R,IH=H-T-B;
 const keyList=keys.join('|'),series=useMemo(()=>angleSeries(frames,keyList?keyList.split('|'):[]),[frames,keyList]);
 const values=series.flatMap(s=>s.points).filter((p):p is [number,number]=>!!p).map(p=>p[1]);
 const lo=values.length?Math.max(0,Math.floor((Math.min(...values)-5)/10)*10):0,hi=values.length?Math.min(190,Math.ceil((Math.max(...values)+5)/10)*10):180;
 const sx=(t:number)=>L+clamp(t/span,0,1)*IW,sy=(v:number)=>T+IH-(hi>lo?(v-lo)/(hi-lo):0)*IH,tx=(px:number)=>clamp((px-L)/IW,0,1)*span;
 const ticks=hi-lo>=60?[lo,lo+(hi-lo)/3,lo+(hi-lo)*2/3,hi]:[lo,(lo+hi)/2,hi],timeTicks=Array.from({length:Math.min(7,Math.floor(span/5)+1)},(_,i)=>i*Math.max(5,Math.ceil(span/6/5)*5)).filter(t=>t<=span);
 const pointer=(e:MouseEvent<SVGSVGElement>)=>{const r=e.currentTarget.getBoundingClientRect();return tx((e.clientX-r.left)/r.width*width);};
 const repAt=(t:number)=>reps.findIndex(r=>t>=r.start&&t<=r.end);
 const key=(e:KeyboardEvent<SVGSVGElement>)=>{let next:number|null=null;const step=e.shiftKey?2:.5;
  if(e.key==='ArrowLeft'||e.key==='ArrowDown')next=time-step;else if(e.key==='ArrowRight'||e.key==='ArrowUp')next=time+step;else if(e.key==='Home')next=0;else if(e.key==='End')next=span;
  else if(e.key==='PageDown'){const r=reps.find(r=>r.start>time+.05);next=r?r.start:null;}else if(e.key==='PageUp'){const r=[...reps].reverse().find(r=>r.start<time-.3);next=r?r.start:0;}
  if(next!==null){e.preventDefault();onSeek(clamp(next,0,span));}};
 const toggle=(k:string)=>setShown(old=>old.includes(k)?(old.length>1?old.filter(x=>x!==k):old):[...old,k]);
 const readAt=hover??time,readFrame=nearestFrame(frames,readAt),readRep=repAt(readAt);
 const tipLeft=hover===null?null:clamp(sx(hover)/width*100,8,92);
 return <section className="panel rt-chart" aria-labelledby="rt-chart-title"><div className="section-heading"><div><span className="eyebrow">시간별 각도</span><h2 id="rt-chart-title">시간에 따른 관절 각도</h2><p>반복 구간은 색 띠로 표시돼요. 그래프를 누르면 그 시점으로 이동합니다.</p></div>
  {available.length>1&&<div className="rt-seg" role="group" aria-label="표시할 관절">{available.map(k=><button type="button" key={k} aria-pressed={shown.includes(k)} className={shown.includes(k)?'active':''} onClick={()=>toggle(k)}>{JOINT_SHORT[k]||k}{k===primary?' (주요)':''}</button>)}</div>}</div>
  <div className="rt-plot" ref={box}>
   {!values.length?<p className="rt-empty">각도를 계산할 수 있는 프레임이 없어요. 관절이 화면 안에 보이는지 확인해 주세요.</p>:<svg className="rt-svg" width={width} height={H} viewBox={`0 0 ${width} ${H}`} tabIndex={0} role="slider" aria-label="관절 각도 그래프 재생 위치" aria-valuemin={0} aria-valuemax={Math.round(span*10)/10} aria-valuenow={Math.round(time*10)/10} aria-valuetext={`${formatTime(time)}${readRep>=0&&hover===null?`, ${readRep+1}번째 반복`:''}`} aria-describedby="rt-chart-help"
    onClick={e=>onSeek(pointer(e))} onPointerMove={e=>{if(e.pointerType!=='touch')setHover(pointer(e));}} onPointerDown={e=>{if(e.pointerType==='touch')setHover(null);}} onPointerLeave={()=>setHover(null)} onKeyDown={key}>
    {reps.map((r,i)=>{const x=sx(r.start),w=Math.max(1,sx(r.end)-x);return <g key={i}><rect className={`rt-band${i%2?' alt':''}${selectedRep===i?' selected':''}`} x={x} y={T} width={w} height={IH} rx={3}/>{w>=18&&<text className="rt-band-label" x={x+w/2} y={T-7} textAnchor="middle">{i+1}</text>}</g>;})}
    {ticks.map(v=><g key={v}><line className="rt-grid" x1={L} x2={L+IW} y1={sy(v)} y2={sy(v)}/><text className="rt-tick" x={L-7} y={sy(v)+3.5} textAnchor="end">{Math.round(v)}°</text></g>)}
    {timeTicks.map(t=><text key={t} className="rt-tick" x={sx(t)} y={H-9} textAnchor={t===0?'start':'middle'}>{formatTime(t)}</text>)}
    {series.map(s=><path key={s.key} className={`rt-line${s.key===primary?' primary':''}`} d={linePath(s.points.map(p=>p?[sx(p[0]),sy(p[1])]:null))} strokeDasharray={DASH[s.key]}/>)}
    {hover!==null&&<line className="rt-hover" x1={sx(hover)} x2={sx(hover)} y1={T} y2={T+IH}/>}
    <line className="rt-cursor" x1={sx(time)} x2={sx(time)} y1={T-2} y2={T+IH+2}/><circle className="rt-cursor-dot" cx={sx(time)} cy={T+IH+2} r={4}/>
   </svg>}
   {tipLeft!==null&&readFrame&&<div className="rt-tip" style={{left:`${tipLeft}%`}} aria-hidden="true"><strong>{formatTime(readAt)}{readRep>=0?` · ${readRep+1}회차`:''}</strong>{keys.map(k=>{const v=readFrame.angles?.[k];return <span key={k}>{JOINT_SHORT[k]||k} {Number.isFinite(v)?`${v.toFixed(0)}°`:'—'}</span>;})}</div>}
  </div>
  <div className="rt-legend">{keys.length>1?keys.map(k=><span key={k}><svg width="26" height="8" aria-hidden="true"><line className={`rt-key${k===primary?' primary':''}`} x1="0" x2="26" y1="4" y2="4" strokeDasharray={DASH[k]}/></svg>{JOINT_SHORT[k]||k}</span>):<span>{JOINT_SHORT[primary]||primary} 각도 (이 종목의 반복 판정 기준)</span>}<span><i className="rt-key-band"/>반복 구간</span></div>
  <p id="rt-chart-help" className="rt-help">키보드: ←/→ 0.5초 이동(Shift 2초), PageUp/PageDown 이전·다음 반복. 각도는 영상에서 추정한 값이에요.</p>
 </section>;
}
