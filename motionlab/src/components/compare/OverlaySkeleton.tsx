'use client';
import {HelpLink} from '../ui/HelpLink';
import {FlipHorizontal2} from 'lucide-react';
import type {PoseFrame} from '../../lib/types';
import {FOOT_EDGES,withFeet} from '../../lib/posemetrics';
import {EDGES} from './shared';

type Pt=[number,number]|null;
const W=240,H=260,OX=120,OY=124,S=44,GUIDES=[[5,6],[11,12],[13,14]],BONES=[...EDGES,...FOOT_EDGES];
/** Hip centre to origin, shoulder–hip (torso) length to 1, in pixel-aspect space so both bodies share one scale.
 * Foot points, when the frame has them, follow the 17 body points (see withFeet). */
function normalize(frame:PoseFrame|null,aspect:number,mirror:boolean):Pt[]|null{
 const k=withFeet(frame);if(!k||k.length<13)return null;
 const at=(i:number):Pt=>{const p=k[i];return p&&p.length>=2&&(p[2]??1)>=.25?[(mirror?1-p[0]:p[0])*aspect,p[1]]:null;};
 const mid=(a:number,b:number):Pt=>{const p=at(a),q=at(b);return p&&q?[(p[0]+q[0])/2,(p[1]+q[1])/2]:p||q;};
 const hip=mid(11,12),shoulder=mid(5,6);if(!hip||!shoulder)return null;
 const torso=Math.hypot(shoulder[0]-hip[0],shoulder[1]-hip[1]);if(torso<1e-3)return null;
 return k.map((_,i)=>{const p=at(i);return p?[OX+(p[0]-hip[0])/torso*S,OY+(p[1]-hip[1])/torso*S]:null;});
}
function Skeleton({points,role,guides}:{points:Pt[];role:'mine'|'expert';guides:boolean}){
 return <g className={`cmp-skel ${role}`}>{BONES.map(([a,b],i)=>{const p=points[a],q=points[b];return p&&q?<line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]}/>:null;})}
  {guides&&GUIDES.map(([a,b],i)=>{const p=points[a],q=points[b];return p&&q?<line key={`g${i}`} className="guide" x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]}/>:null;})}
  {points.map((p,i)=>p&&i>4?<circle key={`j${i}`} cx={p[0]} cy={p[1]} r={2.6}/>:null)}</g>;
}
/** With `onOpacity` (comparison screen) a slider sets how strongly the other skeleton is drawn (0.2–1, '진하기') so the two bodies
 * can be read where they overlap. Without it (live follow) the skeleton is drawn as before. */
export function OverlaySkeleton({trails,mineFrame,expertFrame,mineAspect,expertAspect,mirror,onMirror,guides,mineLabel,expertLabel,other='기준 동작',opacity=1,onOpacity}:{trails?:{mine:PoseFrame[];expert:PoseFrame[];mineStart:number;expertStart:number;mineTime:number;expertTime:number};other?:string;mineFrame:PoseFrame|null;expertFrame:PoseFrame|null;mineAspect:number;expertAspect:number;mirror:boolean;onMirror:(on:boolean)=>void;guides:boolean;mineLabel:string;expertLabel:string;opacity?:number;onOpacity?:(value:number)=>void}){
 const mine=normalize(mineFrame,mineAspect,false),expert=normalize(expertFrame,expertAspect,mirror);
 return <section className="cmp-card cmp-overlay" aria-labelledby="cmp-overlay-title"><header className="cmp-card-head"><div><span className="cmp-eyebrow">겹쳐 보기</span><h3 id="cmp-overlay-title">두 자세 겹쳐보기</h3></div>
  <div className="cmp-overlay-tools">{onOpacity&&<label className="cmp-opacity"><span>{other} 진하기 <b>{Math.round(opacity*100)}%</b></span><input type="range" min={.2} max={1} step={.1} value={opacity} aria-valuetext={`${Math.round(opacity*100)}%`} onChange={e=>onOpacity(Number(e.target.value))}/></label>}
   <label className="cmp-chip-toggle"><input type="checkbox" checked={mirror} onChange={e=>onMirror(e.target.checked)}/><FlipHorizontal2 size={15} aria-hidden="true"/>{other} 좌우 반전</label></div></header>
  <div className={`cmp-overlay-stage${onOpacity?' ghosted':''}`} style={onOpacity?{['--ghost' as string]:String(opacity)}:undefined}><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`골반 중심과 몸통 길이를 맞춰 겹친 2D 골격. ${mineLabel}, ${expertLabel}`}>
   {[-2,-1,0,1,2].map(n=><line key={`v${n}`} className="cmp-gridline" x1={OX+n*S} x2={OX+n*S} y1={0} y2={H}/>)}{[-2,-1,0,1,2].map(n=><line key={`h${n}`} className="cmp-gridline" x1={0} x2={W} y1={OY+n*S} y2={OY+n*S}/>)}
   {trails&&<><Trails frames={trails.mine} start={trails.mineStart} time={trails.mineTime} aspect={mineAspect} mirror={false}/><Trails frames={trails.expert} start={trails.expertStart} time={trails.expertTime} aspect={expertAspect} mirror={mirror} opacity={opacity*.6}/></>}
   <circle className="cmp-origin" cx={OX} cy={OY} r={4}/>
   {expert&&<Skeleton points={expert} role="expert" guides={guides}/>}{mine&&<Skeleton points={mine} role="mine" guides={guides}/>}
  </svg>{(!mine||!expert)&&<p className="cmp-overlay-msg">{!mine&&!expert?'두 영상 모두 이 순간의 관절을 찾지 못했습니다.':!mine?'이 순간 내 관절을 찾지 못했습니다.':`이 순간 ${other} 관절을 찾지 못했습니다.`}</p>}</div>
  <div className="cmp-legend"><span><i className="key-mine"/>{mineLabel}</span><span><i className="key-expert"/>{expertLabel}</span></div>
  <HelpLink section="compare" topic="overlay" label="겹쳐보기 해석"/></section>;
}

function Trails({frames,start,time,aspect,mirror,opacity=1}:{frames:PoseFrame[];start:number;time:number;aspect:number;mirror:boolean;opacity?:number}){
 return <g opacity={opacity}>{[9,10].map(wrist=>{let d='',last=-Infinity;for(const f of frames){if(f.time<start||f.time>time)continue;const p=normalize(f,aspect,mirror)?.[wrist];if(!p){last=-Infinity;continue;}d+=`${f.time-last>.25?'M':'L'}${p[0]},${p[1]} `;last=f.time;}return <path key={wrist} d={d} fill="none" stroke={wrist===9?'#65dcff':'#ffae68'} strokeWidth={1.5} aria-label={wrist===9?'왼손 경로':'오른손 경로'}/>;})}</g>;
}
