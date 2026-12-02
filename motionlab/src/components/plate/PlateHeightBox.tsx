'use client';
/* 3D 자세 칸 높이 조절 (2026-12-02): a horizontal WAI-ARIA window splitter under the box. Drag up/down with the mouse,
 * or focus it and use ↑/↓ (Shift = larger), Home/End, Enter or double-click to reset. The height is a per-browser
 * convenience (localStorage, optional); the 3D canvas follows its box through its own ResizeObserver. */
import {useCallback,useEffect,useRef,useState,type KeyboardEvent,type PointerEvent,type ReactNode} from 'react';

const KEY='motionlab.plate.poseHeight',MIN=240,MAX=1400,DEFAULT=380;
const read=()=>{try{const v=Number(localStorage.getItem(KEY));return Number.isFinite(v)&&v>=MIN&&v<=MAX?v:null;}catch{return null;}};
const save=(v:number)=>{try{localStorage.setItem(KEY,String(v));}catch{}};
const clamp=(v:number)=>Math.round(Math.max(MIN,Math.min(MAX,v)));

export function PlateHeightBox({children,className=''}:{children:ReactNode;className?:string}){
 const [height,setHeight]=useState(DEFAULT),[dragging,setDragging]=useState(false),drag=useRef<{y:number;h:number}|null>(null);
 useEffect(()=>{const v=read();if(v!=null)setHeight(v);},[]);
 const set=useCallback((v:number,persist=true)=>{const h=clamp(v);setHeight(h);if(persist)save(h);},[]);
 const down=(e:PointerEvent<HTMLDivElement>)=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);drag.current={y:e.clientY,h:height};setDragging(true);};
 const move=(e:PointerEvent<HTMLDivElement>)=>{const d=drag.current;if(d)set(d.h+(e.clientY-d.y),false);};
 const up=()=>{if(!drag.current)return;drag.current=null;setDragging(false);setHeight(h=>{save(h);return h;});};
 const key=(e:KeyboardEvent<HTMLDivElement>)=>{const step=e.shiftKey?120:40;let next:number|null=null;
  if(e.key==='ArrowDown')next=height+step;else if(e.key==='ArrowUp')next=height-step;else if(e.key==='Home')next=MIN;else if(e.key==='End')next=MAX;else if(e.key==='Enter')next=DEFAULT;
  if(next==null)return;e.preventDefault();e.stopPropagation();set(next);};
 useEffect(()=>{if(!dragging)return;const b=document.body.style,prev=[b.userSelect,b.cursor];b.userSelect='none';b.cursor='row-resize';return()=>{b.userSelect=prev[0];b.cursor=prev[1];};},[dragging]);
 return <>
  <div className={className} style={{height}}>{children}</div>
  <div className={`plate-hsplit ${dragging?'drag':''}`} role="separator" aria-orientation="horizontal" aria-label="3D 자세 칸 높이 조절" aria-valuemin={MIN} aria-valuemax={MAX} aria-valuenow={height}
   aria-valuetext={`3D 자세 칸 ${height}픽셀`} tabIndex={0} title="위아래로 끌어서 3D 자세 칸 높이 조절 · 두 번 눌러 기본값" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
   onDoubleClick={()=>set(DEFAULT)} onKeyDown={key}/>
 </>;
}
