'use client';
import {useEffect,useRef,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';
/** Mounted only while selected: one chart, native modal focus handling, no hidden charts. */
export function DetailDialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=ref.current!,previous=document.activeElement as HTMLElement|null,overflow=document.body.style.overflow;el.showModal();document.body.style.overflow='hidden';return()=>{el.close();document.body.style.overflow=overflow;previous?.focus({preventScroll:true});};},[]);
 return createPortal(<dialog ref={ref} className="detail-dialog" aria-label={title} onCancel={onClose} onKeyDown={e=>e.stopPropagation()} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}}><header><h2>{title}</h2><button type="button" className="icon-button" aria-label={`${title} 닫기`} onClick={onClose}><X size={22}/></button></header><div className="detail-body">{children}</div></dialog>,document.body);
}
