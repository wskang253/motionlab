'use client';
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {X,SlidersHorizontal} from 'lucide-react';

/** Native modal focus trap. Bottom sheet on phones, side sheet on wide screens. */
export function Drawer({title,children,open:controlled,onOpenChange,placement='auto',icon,iconOnly=false,triggerLabel,triggerAriaLabel,triggerClass=''}:{title:string;children:ReactNode;open?:boolean;onOpenChange?:(open:boolean)=>void;placement?:'auto'|'side'|'left'|'help';icon?:ReactNode;iconOnly?:boolean;triggerLabel?:string;triggerAriaLabel?:string;triggerClass?:string}){
 const [local,setLocal]=useState(false),[ready,setReady]=useState(false),dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null),id=useId();
 const open=controlled??local,setOpen=onOpenChange??setLocal;
 useEffect(()=>setReady(true),[]);
 useEffect(()=>{if(!open||!dialog.current)return;const el=dialog.current,previous=document.body.style.overflow;el.showModal();document.body.style.overflow='hidden';return()=>{el.close();document.body.style.overflow=previous;trigger.current?.focus({preventScroll:true});};},[open,ready]);
 return <><button ref={trigger} type="button" className={`cmp-btn drawer-trigger ${triggerClass}${iconOnly?' icon-only':''}`} aria-label={triggerAriaLabel??triggerLabel??title} title={iconOnly?(triggerLabel??title):undefined} aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(true)}>{icon??<SlidersHorizontal size={16}/>}<span className={iconOnly?'sr-only':'drawer-trigger-label'}>{triggerLabel??title}</span></button>{ready&&createPortal(<dialog ref={dialog} className={`ml-drawer placement-${placement}`} aria-labelledby={id} onKeyDown={e=>e.stopPropagation()} onCancel={()=>setOpen(false)} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)setOpen(false);}}}><header><h2 id={id}>{title}</h2><button type="button" className="icon-button" aria-label={`${title} 닫기`} onClick={()=>setOpen(false)}><X size={22}/></button></header><div className="drawer-content">{open&&children}</div></dialog>,document.body)}</>;
}
