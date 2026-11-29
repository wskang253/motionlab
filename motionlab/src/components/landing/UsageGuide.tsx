'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,Menu,Play,Search,X} from 'lucide-react';
import {USAGE,USAGE_GROUPS,type UsagePage} from './usage';
import {DownloadButton,GithubButton,LogoMark} from './LandingPage';

const text=(p:UsagePage)=>[p.title,p.lede,...p.blocks.flatMap(b=>[b.h,b.callout??'',...(b.list??[]),...(b.steps??[]).flatMap(s=>[s.t,s.d]),...(b.qa??[]).flatMap(q=>[q.q,q.a])])].join(' ');
/** #page or #block-id → page id. */
function pageFor(hash:string){const id=hash.replace(/^#/,'');return USAGE.find(p=>p.id===id||p.blocks.some(b=>b.id===id))?.id??USAGE[0].id;}

/** 사용법: page list (left), one page at a time (centre), this page's headings (right). Hash = page or heading. */
export function UsageGuide(){
 const [page,setPage]=useState(USAGE[0].id),[query,setQuery]=useState(''),[side,setSide]=useState(false);
 const main=useRef<HTMLElement>(null);
 useEffect(()=>{
  const sync=()=>{const h=window.location.hash;setPage(pageFor(h));setSide(false);
   requestAnimationFrame(()=>{const el=h?document.getElementById(h.slice(1)):null;if(el&&!USAGE.some(p=>p.id===h.slice(1)))el.scrollIntoView();else window.scrollTo({top:0});});};
  sync();window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync);
 },[]);
 useEffect(()=>{const p=USAGE.find(x=>x.id===page);if(p)document.title=`${p.title} · MotionLab 사용법`;},[page]);
 const current=USAGE.find(p=>p.id===page)!,index=USAGE.indexOf(current),prev=USAGE[index-1],next=USAGE[index+1];
 const results=useMemo(()=>{const q=query.trim().toLowerCase();if(q.length<1)return [];return USAGE.filter(p=>text(p).toLowerCase().includes(q)).slice(0,8);},[query]);
 return <div className="lp ug">
  <a className="skip-link" href="#ug-main">본문으로 건너뛰기</a>
  <header className="ug-top"><div className="ug-top-row">
   <button type="button" className="lp-menu ug-menu" aria-expanded={side} aria-controls="ug-side" aria-label={side?'페이지 목록 닫기':'페이지 목록 열기'} onClick={()=>setSide(v=>!v)}>{side?<X size={20}/>:<Menu size={20}/>}</button>
   <a className="lp-logo" href="/"><LogoMark/>motionlab<small>사용법</small></a>
   <div className="ug-search" role="search"><Search size={16} aria-hidden="true"/><input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="궁금한 내용 검색" aria-label="사용법 검색" onKeyDown={e=>{if(e.key==='Escape')setQuery('');}}/>
    {query.trim()&&<div className="ug-results">{results.length?results.map(p=><a key={p.id} href={`#${p.id}`} onClick={()=>setQuery('')}><strong>{p.title}</strong><small>{p.group} · {p.lede.slice(0,38)}…</small></a>):<p>찾는 내용이 없어요. <a href="#trouble" onClick={()=>setQuery('')}>문제 해결</a>을 확인해 보세요.</p>}</div>}</div>
   <nav className="ug-top-links" aria-label="사이트"><a href="/">앱 소개</a><a href="/#about">기능 소개</a></nav>
   <GithubButton compact/><DownloadButton compact/>
  </div></header>
  <div className="ug-shell">
   <nav id="ug-side" className={`ug-side${side?' open':''}`} aria-label="사용법 페이지">{USAGE_GROUPS.map(g=><div key={g}><h2>{g}</h2>{USAGE.filter(p=>p.group===g).map(p=><a key={p.id} href={`#${p.id}`} aria-current={p.id===page?'page':undefined}>{p.title}</a>)}</div>)}</nav>
   <main id="ug-main" ref={main} tabIndex={-1}>
    <article>
     <div className="ug-crumb">{current.group}</div>
     <h1>{current.title}</h1>
     <p className="ug-lede">{current.lede}</p>
     {current.tour&&<a className="ug-try" href={`/#tour-${current.tour}`}><Play size={18}/><span><strong>먼저 눌러 보기</strong><small>기능 설명 속 실제 앱 화면을 조작해요</small></span><ArrowRight size={18}/></a>}
     {current.blocks.map(b=><section key={b.id} aria-labelledby={b.id}>
      <h2 id={b.id}>{b.h}</h2>
      {b.steps&&<ol className="ug-steps">{b.steps.map(s=><li key={s.t}><strong>{s.t}</strong><p>{s.d}</p></li>)}</ol>}
      {b.list&&<ul className="ug-list">{b.list.map(l=><li key={l}>{l}</li>)}</ul>}
      {b.qa&&<div className="ug-qa">{b.qa.map(q=><details key={q.q}><summary>{q.q}</summary><p>{q.a}</p></details>)}</div>}
      {b.callout&&<p className="ug-callout">{b.callout}</p>}
     </section>)}
     <nav className="ug-pager" aria-label="이전·다음 페이지">{prev?<a href={`#${prev.id}`}><ArrowLeft size={16}/><span><small>이전</small>{prev.title}</span></a>:<span/>}{next&&<a href={`#${next.id}`} className="next"><span><small>다음</small>{next.title}</span><ArrowRight size={16}/></a>}</nav>
    </article>
   </main>
   <aside className="ug-toc" aria-label="이 페이지 목차"><h2>이 페이지</h2>{current.blocks.map(b=><a key={b.id} href={`#${b.id}`}>{b.h}</a>)}</aside>
  </div>
  <footer className="lp-footer"><div className="lp-wrap lp-footer-row"><a href="/" className="lp-logo"><LogoMark/>motionlab</a><p>결과는 영상에서 추정한 관찰값이에요. 자세 점수나 의학적 진단을 제공하지 않아요.</p></div></footer>
 </div>;
}
