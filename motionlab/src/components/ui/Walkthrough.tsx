'use client';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {X,ArrowLeft,ArrowRight} from 'lucide-react';
import type {HelpStep as Step} from './helpContent';
/** On-demand slides and a spotlight; never interrupts first-time visitors automatically. */
export function Walkthrough({steps,onClose}:{steps:Step[];onClose:()=>void}){
 const [step,setStep]=useState(0),[rect,setRect]=useState<{left:number;top:number;width:number;height:number}|null>(null),dialog=useRef<HTMLDialogElement>(null),current=steps[step];
 useEffect(()=>{const el=dialog.current;if(!el)return;const previous=document.activeElement as HTMLElement|null;el.showModal();return()=>{el.close();previous?.focus?.({preventScroll:true});};},[]);
 useEffect(()=>{
  const target=[...document.querySelectorAll<HTMLElement>(current.target)].find(el=>el.getBoundingClientRect().width>0);
  const measure=()=>{if(!target){setRect(null);return;}const r=target.getBoundingClientRect(),left=Math.max(4,r.left-4),top=Math.max(4,r.top-4),card=dialog.current?.querySelector('.coach-card')?.getBoundingClientRect();const bottom=innerWidth<=760&&card?card.top-12:innerHeight-4;setRect(bottom<=top?null:{left,top,width:Math.min(innerWidth-left-4,r.width+8),height:Math.min(bottom-top,r.height+8)});};
  if(target){target.scrollIntoView({block:innerWidth<=760?'start':'center',behavior:'instant'});if(innerWidth<=760)window.scrollBy({top:-24,behavior:'instant'});}
  const raf=requestAnimationFrame(measure);window.addEventListener('resize',measure);window.addEventListener('scroll',measure,true);return()=>{cancelAnimationFrame(raf);window.removeEventListener('resize',measure);window.removeEventListener('scroll',measure,true);};
 },[current]);
 return createPortal(<dialog ref={dialog} className="coach-dialog" aria-label="화면 따라보기" onCancel={onClose} onKeyDown={e=>{e.stopPropagation();if(e.key==='ArrowRight')setStep(i=>Math.min(steps.length-1,i+1));if(e.key==='ArrowLeft')setStep(i=>Math.max(0,i-1));}}>{rect&&<div className="coach-spotlight" style={rect} aria-hidden="true"/>}<section className="coach-card"><header><span>사용법 {step+1} / {steps.length}</span><button type="button" className="icon-button" aria-label="사용법 안내 닫기" onClick={onClose}><X size={20}/></button></header><div key={step} className="coach-slide" aria-live="polite"><strong className="coach-number">{String(step+1).padStart(2,'0')}</strong><h2>{current.title}</h2><p>{current.text}</p></div><div className="coach-dots" aria-hidden="true">{steps.map((_,i)=><i className={step===i?'active':''} key={i}/>)}</div><footer><button type="button" className="button button-light" disabled={step===0} onClick={()=>setStep(i=>i-1)}><ArrowLeft size={15}/>이전</button><button type="button" className="button button-dark" onClick={()=>step===steps.length-1?onClose():setStep(i=>i+1)}>{step===steps.length-1?'시작하기':'다음'}<ArrowRight size={15}/></button></footer></section></dialog>,document.body);
}
