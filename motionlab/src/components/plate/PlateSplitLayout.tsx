'use client';
/* Report body: main column (video, charts) | drag handle | sticky explanation rail (settings + explanations).
 * The handle is a WAI-ARIA window splitter: drag with the mouse/touch, or focus it and use ←/→ (Shift = larger), Home/End;
 * double-click resets. The width is a per-browser convenience (localStorage, optional). At <=900px the CSS stacks
 * everything and hides the handle. Width state lives here, so dragging never re-renders the report sections. */
import {useCallback,useEffect,useRef,useState,type KeyboardEvent,type PointerEvent,type ReactNode} from 'react';

const KEY='motionlab.plate.railWidth',MIN=260,MAX=760,DEFAULT=380,MAIN_MIN=420;
const read=()=>{try{const v=Number(localStorage.getItem(KEY));return Number.isFinite(v)&&v>=MIN&&v<=MAX?v:null;}catch{return null;}};
const save=(v:number)=>{try{localStorage.setItem(KEY,String(v));}catch{}};

export function PlateSplitLayout({main,rail}:{main:ReactNode;rail:ReactNode}){
 const box=useRef<HTMLDivElement>(null),drag=useRef<{x:number;w:number}|null>(null);
 const [width,setWidth]=useState(DEFAULT),[dragging,setDragging]=useState(false);
 useEffect(()=>{const v=read();if(v!=null)setWidth(v);},[]);
 // The CSS also caps the rail at (layout - MAIN_MIN), so a narrow window never squeezes the video below that.
 const limit=useCallback((v:number)=>{const total=box.current?.clientWidth??1280;return Math.round(Math.max(MIN,Math.min(MAX,total-MAIN_MIN-16,v)));},[]);
 const set=useCallback((v:number,persist=true)=>{const w=limit(v);setWidth(w);if(persist)save(w);},[limit]);
 const down=(e:PointerEvent<HTMLDivElement>)=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
  drag.current={x:e.clientX,w:box.current?.querySelector<HTMLElement>('.plate-rail')?.offsetWidth??width};setDragging(true);};
 const move=(e:PointerEvent<HTMLDivElement>)=>{const d=drag.current;if(d)set(d.w+(d.x-e.clientX),false);};
 const up=()=>{if(!drag.current)return;drag.current=null;setDragging(false);setWidth(w=>{save(w);return w;});};
 const key=(e:KeyboardEvent<HTMLDivElement>)=>{const step=e.shiftKey?80:24;let next:number|null=null;
  if(e.key==='ArrowLeft')next=width+step;else if(e.key==='ArrowRight')next=width-step;else if(e.key==='Home')next=MIN;else if(e.key==='End')next=MAX;else if(e.key==='Enter')next=DEFAULT;
  if(next==null)return;e.preventDefault();e.stopPropagation();set(next);};
 useEffect(()=>{if(!dragging)return;const b=document.body.style,prev=[b.userSelect,b.cursor];b.userSelect='none';b.cursor='col-resize';return()=>{b.userSelect=prev[0];b.cursor=prev[1];};},[dragging]);
 return <div className={`plate-layout ${dragging?'resizing':''}`} ref={box} style={{['--plate-rail' as string]:`${width}px`}}>
  <div className="plate-main">{main}</div>{/* a div, not a second main landmark: the app shell already has the one (12-06) */}
  <div className={`plate-split ${dragging?'drag':''}`} role="separator" aria-orientation="vertical" aria-label="영상 구역과 설명 구역 너비 조절" aria-valuemin={MIN} aria-valuemax={MAX} aria-valuenow={width}
   aria-valuetext={`설명 구역 ${width}픽셀`} tabIndex={0} title="드래그해서 영상·설명 너비 조절 · 두 번 눌러 기본값" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
   onDoubleClick={()=>set(DEFAULT)} onKeyDown={key}/>
  <aside className="plate-rail" aria-label="골격 설정과 설명">{rail}</aside>
 </div>;
}
