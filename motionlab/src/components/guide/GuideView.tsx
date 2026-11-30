'use client';
import {PageHeader} from '../ui/PageHeader';
import {ArrowRight,CalendarDays,Camera,ChartColumn,Clapperboard,GitCompareArrows,Info,Lightbulb,ListChecks,TriangleAlert,Upload,UserRound,Workflow} from 'lucide-react';
import {OfflineDownload} from './OfflineDownload';
import {useEffect,useState,type MouseEvent} from 'react';
import type {View} from '../home/route';
import {FLOW,SECTIONS,type GuideSection} from './content';
import {OFFLINE} from '../../lib/build';

import {CaptureGuide} from '../training/CaptureGuide';
import {EXERCISES,type Exercise} from '../../lib/types';
function CameraExamples(){const [exercise,setExercise]=useState<Exercise>('squat');return <div><label>촬영 예시 종목<select aria-label="촬영 예시 종목" value={exercise} onChange={e=>setExercise(e.target.value as Exercise)}>{EXERCISES.map(e=><option value={e.id} key={e.id}>{e.name}</option>)}</select></label><CaptureGuide exercise={exercise}/></div>;}
const ICONS:Record<string,typeof Upload>={upload:Upload,result:Clapperboard,compare:GitCompareArrows,live:Camera,records:CalendarDays,stats:ChartColumn,account:UserRound};
const anchor=(id:string)=>`guide-${id}`;

/** Scrolls to a section and moves focus to its heading (smooth unless reduced motion is set). */
function reveal(el:HTMLElement,smooth:boolean){
 const reduce=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 el.scrollIntoView({behavior:smooth&&!reduce?'smooth':'auto',block:'start'});
 el.querySelector<HTMLElement>('h2')?.focus({preventScroll:true});
}
/** In-page jump for plain clicks; modified clicks keep the #hash href, which the mount effect in GuideView resolves. */
function jump(e:MouseEvent<HTMLAnchorElement>,id:string){
 if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
 const el=document.getElementById(anchor(id));if(!el)return;e.preventDefault();reveal(el,true);
}

function Section({s,onNavigate}:{s:GuideSection;onNavigate:(v:View)=>void}){
 const Icon=ICONS[s.id]??Info,title=`${anchor(s.id)}-title`;
 return <section id={anchor(s.id)} className="gd-section panel" aria-labelledby={title}>
  <header className="gd-head">
   <span className="gd-icon" aria-hidden="true"><Icon size={20}/></span>
   <div className="gd-head-text"><span className="eyebrow">{s.eyebrow}</span><h2 id={title} tabIndex={-1}>{s.title}</h2><p>{s.summary}</p>
    <ul className="gd-needs" role="list" aria-label="필요한 것">{s.needs.map(n=><li key={n}>{n}</li>)}</ul></div>
   {s.go&&<button type="button" className="button button-light button-sm gd-go" onClick={()=>onNavigate(s.go!.view)}>{s.go.label}<ArrowRight size={14} aria-hidden="true"/></button>}
  </header>
  {s.id==='live'&&<CameraExamples/>}<div className="gd-grid">
   <div className="gd-column"><h3 className="gd-sub"><Workflow size={17} aria-hidden="true"/>처리 과정</h3>
    <ol className="gd-steps" role="list">{s.pipeline.map(p=><li key={p.title}><strong>{p.title}</strong><p>{p.detail}</p>{p.tech&&<span className="gd-tech">{p.tech}</span>}</li>)}</ol>
   </div>
   <div className="gd-column gd-column-usage"><h3 className="gd-sub"><ListChecks size={17} aria-hidden="true"/>사용 방법</h3>
    <ol className="gd-usage" role="list">{s.usage.map(u=><li key={u.text}><p>{u.text}</p>{u.labels&&<ul className="gd-labels" role="list" aria-label="화면 문구">{u.labels.map(l=><li key={l} className="gd-label">{l}</li>)}</ul>}</li>)}</ol>
   </div>
  </div>
  {s.rules&&<div className="gd-table-wrap" role="region" aria-label="종목별 반복 판정 규칙" tabIndex={0}><table className="gd-table"><caption>종목별 반복 판정 규칙</caption>
   <thead><tr><th scope="col">종목</th><th scope="col">보는 값</th><th scope="col">1회로 세는 조건</th></tr></thead>
   <tbody>{s.rules.map(r=><tr key={r.exercise}><th scope="row">{r.exercise}</th><td>{r.signal}</td><td>{r.rule}</td></tr>)}</tbody></table></div>}
  <div className="gd-notes">
   <div className="gd-note limits"><h3 className="gd-sub"><TriangleAlert size={15} aria-hidden="true"/>알아 둘 점</h3><ul>{s.limits.map(l=><li key={l}>{l}</li>)}</ul></div>
   {s.tips&&<div className="gd-note tips"><h3 className="gd-sub"><Lightbulb size={15} aria-hidden="true"/>이렇게 하면 좋아요</h3><ul>{s.tips.map(t=><li key={t}>{t}</li>)}</ul></div>}
  </div>
 </section>;
}

/** Feature guide page: the whole-system flow, then each feature's processing pipeline, usage steps and honest limits. */
export function GuideView({onNavigate}:{onNavigate:(v:View)=>void}){
 // The page renders after the client route is parsed, too late for the browser's own #fragment scroll (new tab, shared link).
 useEffect(()=>{let id='';try{id=decodeURIComponent(window.location.hash.slice(1));}catch{return;}if(!id.startsWith('guide-'))return;const el=document.getElementById(id);if(el)reveal(el,false);},[]);
 return <div className="guide">
  <PageHeader eyebrow="기능 안내" title={<>처음이라면 여기서 시작해요</>} description={<>촬영부터 분석, 기록까지. 필요한 사용법을 찾아보세요.</>}/>
  <nav className="gd-toc" aria-label="기능 바로가기"><p className="gd-toc-title">궁금한 기능으로 바로 이동하세요</p><ul role="list">{SECTIONS.map(s=>{const Icon=ICONS[s.id]??Info;return <li key={s.id}><a href={`#${anchor(s.id)}`} onClick={e=>jump(e,s.id)}><Icon size={15} aria-hidden="true"/>{s.title}</a></li>;})}</ul></nav>
  <aside className="gd-honest" aria-labelledby="gd-honest-title"><h2 id="gd-honest-title"><Info size={16} aria-hidden="true"/>먼저 알아 두세요</h2>
   <ul><li>업로드 영상의 반복 횟수·깊이·템포·속도는 원판 추적으로, 각도와 골격은 RTMPose가 추정한 관절 위치로, 웹캠 횟수는 관절 위치로 계산한 <strong>추정값</strong>이에요.</li>
    <li>자세 점수나 자세 진단은 하지 않아요. 품질 수치는 관절이 얼마나 잘 잡혔는지(추적 신뢰도)예요.</li>
    <li>원판이 보이지 않는 구간과 웹캠의 반복은 팀이 학습한 ST-GCN/TCN 동작 단계 모델(준비·내림·올림)이 관절 움직임으로 세요.</li></ul></aside>
  <section className="gd-flow-wrap panel" aria-labelledby="gd-flow-title"><span className="eyebrow">시스템</span><h2 id="gd-flow-title">전체 구조</h2>
   <p className="gd-flow-lead">{OFFLINE?'오프라인판은 화면·분석·기록 저장을 모두 이 PC에서 해요. 영상과 웹캠 화면은 인터넷으로 나가지 않아요.':'화면은 Vercel에서 제공하고, 분석과 기록 저장은 Azure 서버가 맡아요. 영상과 웹캠 화면은 Azure로 바로 전송돼요.'}</p>
   <ol className="gd-flow" role="list">{FLOW.map((f,i)=><li key={f.title}><span className="gd-flow-num" aria-hidden="true">{i+1}</span><strong>{f.title}</strong><span>{f.detail}</span></li>)}</ol></section>


  {!OFFLINE&&<OfflineDownload/>}

  {SECTIONS.map(s=><Section key={s.id} s={s} onNavigate={onNavigate}/>)}
 </div>;
}
