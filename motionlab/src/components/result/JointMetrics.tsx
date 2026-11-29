'use client';
import {HelpLink} from '../ui/HelpLink';
import {useMemo,useState,type ReactNode} from 'react';
import type {Exercise,PoseFrame} from '../../lib/types';
import {UNSUPPORTED,VIEW_LABEL,closeness,formatMetric,frameMetrics,withFeet,type Metric,type MetricGroup} from '../../lib/posemetrics';

const GROUPS:{id:MetricGroup;title:string}[]=[{id:'joint',title:'관절 각도·몸통'},{id:'foot',title:'발·무릎 위치'},{id:'upper',title:'손·상체'},{id:'head',title:'머리·목·팔'}];

/** Per-frame joint metrics (reference-photo style side panel). With `other`, each row also shows the compared record's value
 * at the synced moment and whether the two are within a simple tolerance — a comparison hint, not a form score.
 * `collapsible` (result page only) makes each group a disclosure; joint angles start open. The open set is kept per group id,
 * so a group that disappears for a frame without those joints comes back as the user left it. */
export function JointMetrics({frame,aspect,exercise,other,compact=false,collapsible=false}:{frame:PoseFrame|null;aspect:number;exercise:Exercise;other?:{frame:PoseFrame|null;aspect:number;label:string}|null;compact?:boolean;collapsible?:boolean}){
 const [open,setOpen]=useState<ReadonlySet<MetricGroup>>(()=>new Set<MetricGroup>(['joint']));
 const mine=useMemo(()=>frameMetrics(withFeet(frame),aspect,exercise),[frame,aspect,exercise]);
 const otherFrame=other?.frame,otherAspect=other?.aspect,hasOther=!!other;
 const theirs=useMemo(()=>hasOther?frameMetrics(withFeet(otherFrame),otherAspect??1,exercise):null,[hasOther,otherFrame,otherAspect,exercise]);
 const lookup=new Map<string,Metric>((theirs?.metrics||[]).map(m=>[m.key,m]));
 const groups=GROUPS.map(g=>({...g,rows:mine.metrics.filter(m=>m.group===g.id)})).filter(g=>g.rows.length);
 // A foot model puts foot_keypoints on every frame ([] without a pose), so a frame without the field comes from an older COCO17-only analysis.
 const oldModel=!!frame&&frame.foot_keypoints===undefined,feet=UNSUPPORTED.join('·');
 const note=['2D 영상에서 추정한 참고값이에요.',mine.view==='side'?'발 너비·그립 너비 같은 좌우 지표는 정면 촬영에서만 보여요.':mine.view==='front'?(oldModel?'몸통·목 기울기와 머리-엉덩이 정렬은 측면 촬영에서만 보여요.':`몸통·목 기울기, 머리-엉덩이 정렬, ${feet}는 측면 촬영에서만 보여요.`):'',
  oldModel?`발 관절이 없는 이전 모델의 결과라 ${feet}는 표시하지 않아요.`:''].filter(Boolean).join(' ');
 return <div className={`joint-metrics${compact?' compact':''}`} role="group" aria-label="관절 지표">
  <div className="jm-head"><span className="jm-view">{VIEW_LABEL[mine.view]}</span>{other&&<span className="jm-legend"><i className="mine"/>나<i className="other"/>{other.label}</span>}</div>
  {theirs&&mine.view!=='unknown'&&theirs.view!=='unknown'&&mine.view!==theirs.view&&<p className="jm-warn" role="note">내 영상은 {VIEW_LABEL[mine.view]}, {other!.label} 영상은 {VIEW_LABEL[theirs.view]}이라 같은 지표라도 값이 달라 보일 수 있어요.</p>}
  {!groups.length&&<p className="jm-empty">{frame?'이 순간에는 관절이 충분히 보이지 않아요.':'영상을 재생하면 관절 지표가 표시돼요.'}</p>}
  {groups.map(g=>{const rows=<ul>{g.rows.map(m=>{
   const found=lookup.get(m.key),o=found&&found.unit===m.unit?found:undefined,state=o?closeness(m.unit,m.value,o.value):null;
   return <li key={m.key} className={state?`jm-${state}`:''}><div className="jm-label"><strong>{m.label}</strong><HelpLink section="compare" topic="metrics" detail={{title:m.label,text:m.hint}} label={`${m.label} 설명`}/></div>
    <div className="jm-values"><b>{formatMetric(m)}</b>{other&&<span className="jm-other">{o?formatMetric(o):'—'}</span>}{state&&<span className="jm-state">{o?`차이 ${Math.abs(m.value-o.value).toFixed(m.unit==='×'?2:1)}${m.unit==='%'?'%p':m.unit}`:''}</span>}</div></li>;})}</ul>;
   return collapsible?<Disclosure key={g.id} title={g.title} count={g.rows.length} open={open.has(g.id)} onToggle={v=>setOpen(s=>{if(s.has(g.id)===v)return s;const n=new Set(s);if(v)n.add(g.id);else n.delete(g.id);return n;})}>{rows}</Disclosure>
    :<section key={g.id} className="jm-group"><h3>{g.title}</h3>{rows}</section>;})}
  <HelpLink section="compare" topic="metrics" label="관절 지표 해석"/>
 </div>;
}

/** One collapsible group. React writes `open` itself on mount, which also fires `toggle`; the parent ignores unchanged values. */
function Disclosure({title,count,open,onToggle,children}:{title:string;count:number;open:boolean;onToggle:(open:boolean)=>void;children:ReactNode}){
 return <details className="jm-group" open={open} onToggle={e=>onToggle((e.currentTarget as HTMLDetailsElement).open)}><summary><span className="jm-group-title">{title}</span><small>{count}개</small></summary>{children}</details>;
}
