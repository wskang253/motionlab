'use client';
/* Sections of the teammate's template3 report, rebuilt as React parts in MotionLab's theme. */
import {memo,useState,type KeyboardEvent} from 'react';
import type {Exercise,PlateAnalysis,PlateRep} from '../../lib/types';
import {plateFormat as fmt,plateMedian as median,positionLabels,positionTime,POSITIONS,velocityLoss,findingOrder,quietLines,type PlateCard,type PlateReportData,type PlateGeo,type Position} from '../../lib/plate';

const cardColor=(c:PlateCard)=>c.kind==='ref'?'var(--plate-ref)':'var(--plate-mine)';
const PHASE_COLOR={down:'var(--plate-down)',pause:'var(--plate-pause)',up:'var(--plate-up)'};

/** Progress bar with phase segments, rep labels and numbered bookmarks (team buildTimeline). */
export function PlateTimeline({plate,exercise,duration,time,cards,outliers,onSeek,onStep,onFinding,onMark}:{plate:PlateAnalysis;exercise:Exercise;duration:number;time:number;cards:PlateCard[];outliers:{rep:number;t:number;text:string}[];onSeek:(t:number)=>void;onStep:(d:-1|1)=>void;onFinding:(c:PlateCard)=>void;onMark:(rep:number,t:number,card?:number)=>void}){
 const reps=plate.repetitions,D=Math.max(duration,.1),pct=(t:number)=>`${Math.max(0,Math.min(100,100*t/D))}%`;
 const wide=cards.filter(c=>c.all);
 const marks:{t:number;no:string;color?:string;title:string;rep:number;card?:number}[]=[];
 cards.filter(c=>!c.all).forEach(c=>c.reps.forEach(n=>{const r=reps[n-1];if(r)marks.push({t:positionTime(r,c.pos),no:String(c.no),color:cardColor(c),title:`${c.no}. ${c.text} · rep ${n}`,rep:n,card:c.no});}));
 outliers.forEach(o=>marks.push({t:o.t,no:'!',title:o.text,rep:o.rep}));
 marks.sort((a,b)=>a.t-b.t);
 let lastX=-1e9;const placed=marks.map(m=>{let x=100*m.t/D;if(x-lastX<1.6)x=lastX+1.6;lastX=x;return {...m,x,hit:Math.abs(m.t-time)<.12};});
 const dead=exercise==='deadlift';
 const current=reps.find(r=>time>=r.start&&time<=r.back);
 // Keyboard slider (WAI-ARIA): arrows = 1 frame (like the page shortcut), Shift+arrows = 1 s, PageUp/PageDown = rep, Home/End.
 const key=(e:KeyboardEvent<HTMLDivElement>)=>{if(e.target!==e.currentTarget||e.ctrlKey||e.metaKey||e.altKey)return;
  const go=(t:number)=>onSeek(Math.max(0,Math.min(D,t))),starts=reps.map(r=>r.start);let done=true;
  if(e.key==='ArrowRight'||e.key==='ArrowUp'){if(e.shiftKey)go(time+1);else onStep(1);}
  else if(e.key==='ArrowLeft'||e.key==='ArrowDown'){if(e.shiftKey)go(time-1);else onStep(-1);}
  else if(e.key==='PageDown'){const n=starts.find(s=>s>time+.05);if(n!=null)go(n);}
  else if(e.key==='PageUp'){const p=[...starts].reverse().find(s=>s<time-.3);go(p??0);}
  else if(e.key==='Home')go(0);else if(e.key==='End')go(D);else done=false;
  if(done){e.preventDefault();e.stopPropagation();}};
 return <div className="plate-tline">
  {/* The slider is the track only; the numbered buttons sit beside it in the same box (a button inside role=slider is
     nested-interactive, axe 2026-11-08). The track fills the box under them, so clicking anywhere else still seeks. */}
  <div className="plate-tline-track" title="눌러서 이동 · 선택 후 방향키로 이동" role="slider" tabIndex={0} aria-label="영상 진행 위치" aria-valuemin={0} aria-valuemax={Number(D.toFixed(2))} aria-valuenow={Number(Math.min(time,D).toFixed(2))}
  aria-valuetext={`${time.toFixed(1)}초 / ${D.toFixed(1)}초${current?` · ${current.n}회차`:''}`} aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight PageUp PageDown Home End" onKeyDown={key}
  onClick={e=>{const rc=e.currentTarget.getBoundingClientRect();onSeek(D*(e.clientX-rc.left)/rc.width);}}>
  {reps.map(r=><span key={r.n}>{([['down',r.start,r.far_in],['pause',r.far_in,Math.max(r.far_out,r.far_in+.04)],['up',r.far_out,r.back]] as const).map(([k,a,b])=><i key={k} className="seg" style={{left:pct(a),width:`${100*(b-a)/D}%`,background:PHASE_COLOR[dead&&k!=='pause'?(k==='down'?'up':'down'):k]}}/>)}<span className="rl" style={{left:pct(r.start)}}>{r.n}회차</span></span>)}
  <span className="head" style={{left:pct(time)}}/>
  </div>
  {wide.length>0&&reps.length>0&&<div className="plate-setspan" style={{left:pct(reps[0].start),width:`${100*(reps[reps.length-1].back-reps[0].start)/D}%`}}><span className="lab">{wide.map(c=><button type="button" key={c.no} className="n" style={{background:cardColor(c)}} title={`${c.no}. ${c.text} · 모든 반복`} onClick={e=>{e.stopPropagation();onFinding(c);}}>{c.no}</button>)}<span>모든 반복</span></span></div>}
  {placed.map((m,i)=><button type="button" key={i} className={`mk ${m.card?'':'out'} ${m.hit?'hit':''}`} style={{left:`${m.x}%`}} title={m.title} aria-label={m.title} onClick={e=>{e.stopPropagation();onMark(m.rep,m.t,m.card);}}><span className="n" style={m.color?{background:m.color}:undefined}>{m.no}</span><span className="st" style={{background:m.color??'var(--muted)'}}/></button>)}
 </div>;
}

function PlateFindingsView({report,flash,onGo}:{report:PlateReportData;flash:number|null;onGo:(c:PlateCard)=>void}){
 const cards=report.findings.cards,quiet=quietLines(report);
 return <section className="panel plate-card"><h3>{report.has_ref?'기준 영상과 다른 점':'세트에서 찾은 점'} <small>진행 바의 번호와 같음</small></h3>
  <div className="plate-fb">{cards.map(c=><div key={c.no} id={`plate-fc${c.no}`} className={`plate-fcard ${flash===c.no?'hl':''}`}><span className="pt" style={{background:cardColor(c)}}/><div><p><span className="no" style={{background:cardColor(c)}}>{c.no}</span>{c.text} <span className="v">({c.val})</span>.</p><button type="button" className="go" onClick={()=>onGo(c)}>이 장면 보기 · {c.all?'모든 반복':`${findingOrder(c).join(', ')}회차`}</button></div></div>)}</div>
  {!cards.length&&!quiet.length&&<p className="plate-note">{report.has_ref?'판정 기준을 넘는 차이가 없습니다.':'세트 안에서 판정 기준을 넘는 변화가 없습니다.'}</p>}
  {quiet.length>0&&<p className="plate-quiet">{quiet.map((q,i)=><span key={i}>{q}</span>)}</p>}
  <p className="plate-note">카드는 원판 시간·속도와 추정 관절 각도의 비교입니다. 좋은 자세·나쁜 자세를 판정하는 점수가 아닙니다.</p>
 </section>;
}

/** Bar height per rep: all my reps faint, the selected one bold, reference dashed (team drawHeight). */
function PlateHeightChartView({plate,selected,other,refRep,exercise}:{plate:PlateAnalysis;selected?:PlateRep;other?:PlateAnalysis;refRep?:PlateRep;exercise:Exercise}){
 const all=[...plate.repetitions,...(other&&refRep?[refRep]:[])];
 if(!all.length)return <p className="plate-note">완료 반복이 없어 높이 그래프를 표시할 수 없습니다.</p>;
 const W=720,H=260,L=44,R=12,T=12,B=28,maxT=Math.max(...all.map(r=>r.back-r.start))+.2;
 const dmax=(p:PlateAnalysis,r:PlateRep)=>Math.max(0,...p.frames.filter(f=>f.time>=r.start&&f.time<=r.back&&f.depth_cm!=null).map(f=>f.depth_cm!));
 const maxD=Math.ceil(Math.max(...plate.repetitions.map(r=>dmax(plate,r)),other&&refRep?dmax(other,refRep):0,1)/10)*10+5;
 const X=(s:number)=>L+(s/maxT)*(W-L-R),Y=(d:number)=>T+(exercise==='deadlift'?1-d/maxD:d/maxD)*(H-T-B);
 const curve=(p:PlateAnalysis,r:PlateRep)=>{let d='',last=-Infinity;for(const f of p.frames){if(f.time<r.start||f.time>r.back)continue;if(f.depth_cm==null){last=-Infinity;continue;}d+=`${f.time-last>.2?' M':' L'}${X(f.time-r.start).toFixed(1)} ${Y(f.depth_cm).toFixed(1)}`;last=f.time;}return d;};
 const grid=[];for(let d=0;d<=maxD;d+=20)grid.push(d);const ticks=[];for(let s=0;s<=maxT;s+=1)ticks.push(s);
 return <svg className="plate-height-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="반복 시작부터 시간에 따른 원판 높이"><title>{exercise==='deadlift'?'바닥에서 높이 cm':'원판 이동 cm'}, 가로축 초</title>
  {grid.map(d=><g key={d}><line x1={L} x2={W-R} y1={Y(d)} y2={Y(d)} stroke="currentColor" opacity=".12"/><text x="6" y={Y(d)+4} fill="currentColor" opacity=".6" fontSize="12">{d}</text></g>)}
  {ticks.map(s=><text key={s} x={X(s)-6} y={H-8} fill="currentColor" opacity=".6" fontSize="12">{s}s</text>)}
  {plate.repetitions.filter(r=>r.n!==selected?.n).map(r=><path key={r.n} d={curve(plate,r)} fill="none" stroke="var(--plate-mine-line)" strokeWidth="1.5" opacity=".3"/>)}
  {other&&refRep&&<path d={curve(other,refRep)} fill="none" stroke="var(--plate-ref)" strokeWidth="2.5" strokeDasharray="7 5"/>}
  {selected&&<path d={curve(plate,selected)} fill="none" stroke="var(--plate-mine-line)" strokeWidth="3"/>}
 </svg>;
}

function PlateTempoView({reps,other,exercise}:{reps:PlateRep[];other?:PlateRep[];exercise:Exercise}){
 const dead=exercise==='deadlift';
 const ref=other?.length?{down:median(other.map(r=>r.down))!,pause:median(other.map(r=>r.pause))!,up:median(other.map(r=>r.up))!}:null;
 const maxT=Math.max(...reps.map(r=>r.down+r.pause+r.up),ref?ref.down+ref.pause+ref.up:0,.1);
 const row=(label:string,d:number,p:number,u:number,isRef=false)=>{const total=Math.max(d+p+u,1e-6),first=dead?u:d,last=dead?d:u;
  return <div className={`plate-trow ${isRef?'refrow':''}`} key={label}><span>{label}</span><div className="plate-tbar" style={{width:`${100*total/maxT}%`}}><i style={{width:`${100*first/total}%`,background:`var(--plate-${dead?'up':'down'})`}}/><i style={{width:`${Math.max(.6,100*p/total)}%`,background:'var(--plate-pause)'}}/><i style={{flex:1,background:`var(--plate-${dead?'down':'up'})`}}/></div><span className="nums">{fmt(first,2)} / {fmt(p,2)} / {fmt(last,2)}</span></div>;};
 return <><div className="plate-tempo">{reps.map(r=>row(`${r.n}회차`,r.down,r.pause,r.up))}{ref&&row('기준 영상',ref.down,ref.pause,ref.up,true)}</div>
  <div className="plate-legend">{(dead?[['up','올림'],['pause','정점에서 멈춤'],['down','내림']]:[['down','내림'],['pause','바닥에서 멈춤'],['up','올림']]).map(([k,n])=><span key={k}><b style={{background:`var(--plate-${k})`}}/>{n}</span>)}{ref&&<span><span className="plate-dash"/>기준 영상 (반복 중앙값)</span>}</div></>;
}

function PlateRepTableView({reps,load,selected,onSelect}:{reps:PlateRep[];load:number|null;selected?:number;onSelect:(index:number)=>void}){
 const loss=velocityLoss(reps);
 return <div className="plate-table-scroll"><table><thead><tr><th>회차</th><th>깊이 cm</th><th>내림 s</th><th>멈춤 s</th><th>올림 s</th><th>속도 m/s</th><th>속도 저하</th>{load!=null&&<th>파워 W</th>}</tr></thead>
  <tbody>{reps.map((r,i)=><tr key={r.n} className={r.n===selected?'selected':''}><th><button type="button" onClick={()=>onSelect(i)}>{r.n}회차</button></th><td>{fmt(r.rom_cm)}</td><td>{fmt(r.down,2)}</td><td>{fmt(r.pause,2)}</td><td>{fmt(r.up,2)}</td><td>{fmt(r.velocity_m_s,2)}</td><td className={i===reps.length-1?'hi':''}>{loss[i]==null?'—':`${loss[i]!.toFixed(0)}%`}</td>{load!=null&&<td>{r.velocity_m_s==null?'—':Math.round(load*9.81*r.velocity_m_s)}</td>}</tr>)}</tbody></table>
  {!reps.length&&<p className="plate-note">완료 반복이 없습니다. 원판 추적 경로와 촬영 범위를 확인해 주세요.</p>}</div>;
}

function PlateVelocityBarsView({reps}:{reps:PlateRep[]}){
 const vs=reps.map(r=>r.velocity_m_s),max=Math.max(0,...vs.filter((v):v is number=>v!=null&&Number.isFinite(v)));
 return <div className="plate-vbars">{reps.map((r,i)=><div key={r.n} className="col"><i className={i===reps.length-1?'last':''} style={{height:`${r.velocity_m_s!=null&&max>0?100*r.velocity_m_s/max:0}%`}}><span className="val">{fmt(r.velocity_m_s,2)}</span></i><span className="lab">{r.n}회차</span></div>)}</div>;
}

const METRICS=[['knee','무릎각'],['hip','엉덩이각'],['trunk','몸통 기울기']] as const;
function PlatePostureTableView({report,exercise}:{report:PlateReportData;exercise:Exercise}){
 const labels=positionLabels(exercise),deg=(v:number|null|undefined)=>v==null||!Number.isFinite(v)?'—':`${Math.round(v)}°`,total=report.user.reps.length;
 return <div className="plate-table-scroll"><table className="plate-ptable"><thead><tr><th>지표</th>{POSITIONS.map(p=><th key={p}>{labels[p]}</th>)}</tr></thead>
  <tbody>{METRICS.map(([key,name])=><tr key={key}><th>{name}</th>{POSITIONS.map(p=>{const j=report.angle_judgments[p]?.[key];const cls=report.has_ref&&report.posture_cards&&j?.k!=null?(j.k>1.5?'k2':j.k>1?'k1':''):'';
   const few=j?.n!=null&&j.mu!=null&&j.n<total;  // averaged over fewer repeats than the set has (3D missing in some)
   return <td key={p}>{cls?<span className={cls}>{deg(j?.mu)}</span>:deg(j?.mu)}{few&&<small className="n" title={`3D 좌표가 있는 ${j!.n}개 회차의 평균`}> ({j!.n}회)</small>}{report.has_ref&&<span className="rv">{deg(j?.mr)}</span>}</td>;})}</tr>)}</tbody></table></div>;
}

/** "원판으로 알아낸 값": camera geometry, segment lengths, plate-size check, load (team buildGeo). */
function PlateGeometryView({report,mine,other,load,onLoad,onReanalyze,busy}:{report:PlateReportData;mine:PlateAnalysis;other?:PlateAnalysis;load:number|null;onLoad:(kg:number|null)=>void;onReanalyze:(role:'user'|'ref',plateMm:number)=>void;busy:boolean}){
 const [mm,setMm]=useState({user:String(mine.options.plate_mm),ref:other?String(other.options.plate_mm):''});
 const videos=([['user',report.user.geo,mine],['ref',report.ref?.geo??null,other]] as [('user'|'ref'),PlateGeo|null,PlateAnalysis|undefined][]).filter((v):v is ['user'|'ref',PlateGeo,PlateAnalysis]=>!!v[1]&&!!v[2]);
 const rows:[string,(g:PlateGeo)=>React.ReactNode][]=[
  ['카메라가 옆에서 벗어난 각도',g=>g.angle_reliable?<>{Math.round(g.cam_angle)}<small>°</small></>:'측정 어려움'],
  ['카메라까지 거리 (추정)',g=><>{fmt(g.dist_m)}<small>m</small></>],
  ['입력한 키',g=>g.stature_cm==null?<span className="muted-cell">키를 넣으면 분절 길이가 나옵니다</span>:<>{g.stature_cm}<small>cm</small></>],
  ['넙다리 / 정강이',g=>g.thigh_cm==null?'—':<>{Math.round(g.thigh_cm)} / {g.shin_cm==null?'—':Math.round(g.shin_cm)}<small>cm</small></>],
  ['몸통 (어깨–엉덩이)',g=>g.torso_cm==null?'—':<>{Math.round(g.torso_cm)}<small>cm</small></>]];
 const warn=[videos.some(([,g])=>g.check.warn)?'입력 키와 원판으로 잰 키가 15% 넘게 다릅니다. 원판 지름 입력이나 촬영을 확인해 주세요.':'',videos.some(([,g])=>g.retake_warn)?'카메라를 더 옆으로 두면 깊이·속도가 더 정확해집니다.':''].filter(Boolean).join(' ');
 const vs=mine.repetitions.map(r=>r.velocity_m_s).filter((v):v is number=>v!=null&&Number.isFinite(v)),powers=load?vs.map(v=>load*9.81*v):[];
 const work=load?mine.repetitions.reduce((a,r)=>a+load*9.81*r.rom_cm/100,0):0;
 return <section className="panel plate-card"><div className="plate-geo-head"><h3>원판으로 알아낸 값</h3>
  <div className="plate-mm">{videos.map(([role,,p])=><label key={role}><span>{role==='user'?'내 원판 지름':'기준 지름'}</span><input type="number" min="50" max="1000" step="1" value={mm[role]} disabled={busy} aria-label={role==='user'?'내 원판 지름 mm':'기준 원판 지름 mm'} onChange={e=>setMm(s=>({...s,[role]:e.target.value}))}/><span>mm</span>{Number(mm[role])!==p.options.plate_mm&&Number(mm[role])>=50&&Number(mm[role])<=1000&&<button type="button" className="cmp-btn" disabled={busy} onClick={()=>onReanalyze(role,Number(mm[role]))}>이 지름으로 다시 분석</button>}</label>)}</div></div>
  <div className={`plate-geo ${videos.length>1?'two':''}`}><div className="h"/><div className="hdr">내 영상</div>{videos.length>1&&<div className="hdr">기준 영상</div>}
   {rows.map(([name,f])=><div key={name} style={{display:'contents'}}><div className="h">{name}</div>{videos.map(([role,g])=><div key={role} className="v">{f(g)}</div>)}</div>)}</div>
  {warn&&<p className="plate-quiet">{warn}</p>}
  {videos.map(([role,g,p])=>{if(!g.check.plate_suggest||g.check.plate_mm_implied==null)return null;const suggest=Math.round(g.check.plate_mm_implied/10)*10,used=p.options.plate_mm;
   return <p key={role} className="plate-quiet">{role==='user'?'내 영상':'기준 영상'}: 원판이 {used} mm보다 {suggest<used?'작아':'커'} 보입니다 (약 {suggest} mm · {g.check.plate_mm_basis==='input_height'?'입력 키 기준':'키 170 cm 가정'}). <button type="button" className="cmp-btn" disabled={busy} onClick={()=>onReanalyze(role,suggest)}>이 크기로 다시 분석</button></p>;})}
  <div className="plate-loadrow">{load&&vs.length?<><span className="label">{load} kg 기준</span><span className="chip">평균 파워 <b>{Math.round(powers.reduce((a,b)=>a+b,0)/powers.length)}</b> W</span><span className="chip">가장 큰 파워 <b>{Math.round(Math.max(...powers))}</b> W · {powers.indexOf(Math.max(...powers))+1}회차</span><span className="chip">세트 일 <b>{(work/1000).toFixed(1)}</b> kJ</span></>
   :<><span className="label">바 무게</span><input type="number" min="0" step="2.5" placeholder="kg" aria-label="바 무게 kg" onChange={e=>{const v=parseFloat(e.target.value);onLoad(Number.isFinite(v)&&v>0?v:null);}}/><span className="label">넣으면 회차별 파워와 세트 일을 계산합니다</span></>}</div>
  <p className="plate-note">지름을 바꾸면 저장된 원본 영상으로 다시 분석합니다(몇 분 걸릴 수 있음). 파워·일은 중력에 대한 간이 추정값입니다.</p>
 </section>;
}
export type {Position};
// Static sections: memoised so the 15 Hz playback clock does not re-render charts and tables.
export const PlateFindings=memo(PlateFindingsView);
export const PlateHeightChart=memo(PlateHeightChartView);
export const PlateTempo=memo(PlateTempoView);
export const PlateRepTable=memo(PlateRepTableView);
export const PlateVelocityBars=memo(PlateVelocityBarsView);
export const PlatePostureTable=memo(PlatePostureTableView);
export const PlateGeometry=memo(PlateGeometryView);
