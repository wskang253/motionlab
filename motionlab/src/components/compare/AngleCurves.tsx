'use client';
import {useMemo,useState,type MouseEvent} from 'react';
import type {FeatureKey} from '../../lib/dtw';
import {phaseTitle} from '../../lib/comparison';
import type {Exercise,PoseFrame} from '../../lib/types';
import {JOINTS,angleAt,clampTo,linePath,type Range} from './shared';

const W=640,H=230,L=40,R=12,T=14,B=28,IW=W-L-R,IH=H-T-B,DASH:Record<FeatureKey,string|undefined>={knee:undefined,hip:'7 4',elbow:'2 4'};
/** Mine vs expert joint angle over my repetition; expert values are warped onto my timeline via mapTime (DTW path when active). */
/** `expertNow` (unlinked manual alignment) reads the other side's values at the moment its video actually shows; the curves
 * themselves stay on the mapping because they are drawn on my timeline. */
export function AngleCurves({exercise,mineFrames,expertFrames,range,phases,mapTime,time,primary,methodText,onSeek,other='기준 동작',expertNow=null}:{expertNow?:number|null;other?:string;exercise:Exercise;mineFrames:PoseFrame[];expertFrames:PoseFrame[];range:Range;phases:{name:string;start:number;end:number}[];mapTime:(time:number)=>number|null;time:number;primary:FeatureKey;methodText:string;onSeek:(time:number)=>void}){
 const [shown,setShown]=useState<FeatureKey[]>([primary]);
 const keys=JOINTS.filter(j=>shown.includes(j.key)).map(j=>j.key);
 const data=useMemo(()=>{
  const frames=mineFrames.filter(f=>f.time>=range.start&&f.time<=range.end);
  const series=JOINTS.map(({key})=>({key,mine:frames.map(f=>Number.isFinite(f.angles?.[key])?[f.time,f.angles[key]] as [number,number]:null),
   expert:frames.map(f=>{const e=mapTime(f.time);const v=e===null?null:angleAt(expertFrames,e,key);return v===null?null:[f.time,v] as [number,number];})}));
  return series;
 },[mineFrames,expertFrames,range.start,range.end,mapTime]);
 const visible=data.filter(s=>keys.includes(s.key));
 const all=visible.flatMap(s=>[...s.mine,...s.expert]).filter((p):p is [number,number]=>!!p).map(p=>p[1]);
 const lo=all.length?Math.floor((Math.min(...all)-5)/10)*10:0,hi=all.length?Math.ceil((Math.max(...all)+5)/10)*10:180;
 const span=Math.max(range.end-range.start,.01),sx=(t:number)=>L+clampTo((t-range.start)/span,0,1)*IW,sy=(v:number)=>T+IH-(hi>lo?(v-lo)/(hi-lo):0)*IH;
 const toPts=(pts:([number,number]|null)[])=>pts.map(p=>p?[sx(p[0]),sy(p[1])] as [number,number]:null);
 const ticks=[lo,(lo+hi)/2,hi];
 const inside=time>=range.start&&time<=range.end,cx=sx(time);
 const readout=keys.map(key=>{const m=angleAt(mineFrames,time,key),e=expertNow??mapTime(time),x=e===null?null:angleAt(expertFrames,e,key);return {key,name:JOINTS.find(j=>j.key===key)!.name,m,x};});
 const click=(e:MouseEvent<SVGSVGElement>)=>{const r=e.currentTarget.getBoundingClientRect();const px=(e.clientX-r.left)/r.width*W;onSeek(range.start+clampTo((px-L)/IW,0,1)*span);};
 const toggle=(key:FeatureKey)=>setShown(old=>old.includes(key)?(old.length>1?old.filter(k=>k!==key):old):[...old,key]);
 return <section className="cmp-card cmp-curves" aria-labelledby="cmp-curves-title"><header className="cmp-card-head"><div><span className="cmp-eyebrow">맞춘 각도 곡선</span><h3 id="cmp-curves-title">맞춘 관절 각도 곡선</h3></div>
  <div className="cmp-seg" role="group" aria-label="표시할 관절">{JOINTS.map(j=><button type="button" key={j.key} aria-pressed={shown.includes(j.key)} className={shown.includes(j.key)?'active':''} onClick={()=>toggle(j.key)}>{j.name}{j.key===primary?' (주요)':''}</button>)}</div></header>
  <div className="cmp-chart-scroll"><svg className="cmp-curve-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`내 반복 시간축 위의 ${keys.map(k=>JOINTS.find(j=>j.key===k)!.name).join(', ')} 각도. ${other} 곡선은 ${methodText} 기준으로 맞춘 값입니다. 마우스로 클릭하면 이동하고, 키보드로는 재생 위치 슬라이더를 사용하세요.`} onClick={click}>
   {phases.map((p,i)=><g key={i}><rect className={`cmp-band band-${p.name}`} x={sx(p.start)} y={T} width={Math.max(0,sx(p.end)-sx(p.start))} height={IH}/>{sx(p.end)-sx(p.start)>48&&<text className="cmp-chart-label" x={(sx(p.start)+sx(p.end))/2} y={T+12} textAnchor="middle">{phaseTitle(exercise,p.name)}</text>}</g>)}
   {ticks.map(v=><g key={v}><line className="cmp-gridline" x1={L} x2={L+IW} y1={sy(v)} y2={sy(v)}/><text className="cmp-tick" x={L-6} y={sy(v)+3} textAnchor="end">{Math.round(v)}°</text></g>)}
   {visible.map(s=><g key={s.key}><path className="cmp-line expert" d={linePath(toPts(s.expert))} strokeDasharray={DASH[s.key]}/><path className="cmp-line mine" d={linePath(toPts(s.mine))} strokeDasharray={DASH[s.key]}/></g>)}
   {inside&&<line className="cmp-cursor-line" x1={cx} x2={cx} y1={T} y2={T+IH}/>}
   <text className="cmp-tick" x={L} y={H-8}>{range.start.toFixed(1)}초</text><text className="cmp-tick" x={L+IW} y={H-8} textAnchor="end">{range.end.toFixed(1)}초</text>
  </svg></div>
  <div className="cmp-legend"><span><i className="key-mine"/>나</span><span><i className="key-expert"/>{other} ({methodText})</span>{keys.length>1&&keys.map(k=><span key={k} className="cmp-dash-key"><svg width="24" height="8" aria-hidden="true"><line x1="0" x2="24" y1="4" y2="4" strokeDasharray={DASH[k]}/></svg>{JOINTS.find(j=>j.key===k)!.name}</span>)}</div>
  <dl className="cmp-readout" aria-live="off">{readout.map(r=><div key={r.key}><dt>{r.name}</dt><dd><b className="mine-ink">{r.m!==null?`${r.m.toFixed(0)}°`:'—'}</b><b className="expert-ink">{r.x!==null?`${r.x.toFixed(0)}°`:'—'}</b><small>{r.m!==null&&r.x!==null?`차이 ${Math.abs(r.m-r.x).toFixed(0)}°`:''}</small></dd></div>)}</dl>
 </section>;
}
