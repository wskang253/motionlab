'use client';
import {useState} from 'react';
import {CircleHelp,ArrowUpRight,Play} from 'lucide-react';
import {Drawer} from './Drawer';
import {Walkthrough} from './Walkthrough';
import {HELP_STEPS,HELP_TOPICS,guideHref,helpSection} from './helpContent';

/** 도움말 button. With `topic` (or `detail`, e.g. one joint metric) the drawer first explains the item next to the button;
 * the screen's numbered steps follow (folded when an item is explained) and 화면 따라보기 walks through them on the page. */
export function HelpLink({section,label='이용 안내',topic,detail}:{section:string;label?:string;topic?:keyof typeof HELP_TOPICS;detail?:{title:string;text:string}}){
 const [open,setOpen]=useState(false),[tour,setTour]=useState(false),[resolved,setResolved]=useState(section);
 const steps=HELP_STEPS[resolved]??HELP_STEPS.upload,item=topic?HELP_TOPICS[topic]:undefined,focused=!!(item||detail);
 const onOpen=(value:boolean)=>{if(value)setResolved(helpSection(section,!!document.querySelector('.plate-report')));setOpen(value);};
 const list=<ol className="help-steps">{steps.map((s,i)=><li key={i}><strong>{s.title}</strong><span>{s.text}</span></li>)}</ol>;
 return <><Drawer title={label} triggerClass="help-link" icon={<CircleHelp size={17} aria-hidden="true"/>} triggerLabel="도움말" triggerAriaLabel={label} placement="help" open={open} onOpenChange={onOpen}><div className="help-hint">
  {focused&&<section className="help-topic" aria-label="이 항목 설명">
   {detail&&<><span className="eyebrow">이 지표</span><h3>{detail.title}</h3><p>{detail.text}</p></>}
   {item&&<>{!detail&&<span className="eyebrow">이 항목</span>}<h3>{item.title}</h3><ul>{item.points.map(p=><li key={p}>{p}</li>)}</ul></>}
  </section>}
  {focused?<details className="help-steps-more"><summary>이 화면 사용 순서 {steps.length}단계</summary>{list}</details>:<><span className="eyebrow">이 화면 사용 순서</span>{list}</>}
  <button type="button" className="button button-dark" onClick={()=>{setOpen(false);setTour(true);}}><Play size={16}/>화면에서 따라보기</button>
  <div className="help-guide-question"><p>원리·제한까지 더 알고 싶다면</p><a className="button button-light" href={guideHref(resolved,item)} target="_blank" rel="noreferrer" onClick={()=>setOpen(false)}>자세한 안내 열기 <ArrowUpRight size={16}/><span className="sr-only">새 탭</span></a></div>
 </div></Drawer>{tour&&<Walkthrough steps={steps} onClose={()=>setTour(false)}/>}</>;
}
