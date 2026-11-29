'use client';
/* Playback helpers for the plate report: the reference video follows the user video, and team keyboard shortcuts. */
import {useEffect,useRef} from 'react';

/** Always-current value for long-lived callbacks (rAF loops, window listeners) without re-subscribing. */
export function useLatest<T>(value:T){const ref=useRef(value);ref.current=value;return ref;}

const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));

/**
 * Team template3 follow rule. The user video is the master. Paused: the reference is seeked to the mapped time.
 * Playing: its playbackRate is steered by the mapping slope plus a proportional correction (pause when the slope
 * is ~0, e.g. the reference rep holds while mine is still moving); a large error triggers one seek.
 * `target` may change every render (selected rep, sync toggle); it is read through a ref so the loop never goes stale.
 */
export function useReferenceFollow({mine,ref,playing,speed,time,target,enabled}:{mine:HTMLVideoElement|null;ref:HTMLVideoElement|null;playing:boolean;speed:number;time:number;target:(t:number)=>number;enabled:boolean}){
 const latest=useLatest({target,speed});
 useEffect(()=>{if(playing||!ref||ref.readyState<1)return;const t=latest.current.target(time);if(Math.abs(ref.currentTime-t)>.035)ref.currentTime=t;},[playing,ref,time,target,latest]);
 useEffect(()=>{if(!playing||!ref||!mine||!enabled)return;let raf=0,lastRate=1;
  const loop=()=>{const {target:map,speed:rate0}=latest.current,tu=mine.currentTime,goal=map(tu),e=.05,slope=(map(tu+e)-map(tu-e))/(2*e)*rate0,err=goal-ref.currentTime;
   if(ref.readyState>=2&&!ref.seeking){
    if(Math.abs(err)>.3)ref.currentTime=goal+.08*rate0;
    else{const rate=slope+err*1.5;if(rate<.07){if(!ref.paused)ref.pause();}else{if(ref.paused)void ref.play().catch(()=>{});const rr=clamp(rate,.07,4);if(Math.abs(rr-lastRate)>.02){ref.playbackRate=rr;lastRate=rr;}}}}
   raf=requestAnimationFrame(loop);};
  raf=requestAnimationFrame(loop);
  return()=>{cancelAnimationFrame(raf);ref.pause();ref.playbackRate=1;};
 },[playing,ref,mine,enabled,latest]);
}

export type ShortcutHandlers={toggle:()=>void;step:(d:-1|1)=>void;position:(index:number)=>void;active:boolean};
/** Space play/pause, ←/→ one frame, 1–5 positions. Form fields, dialogs and 3D dragging keep their keys. */
export function usePlateShortcuts(handlers:ShortcutHandlers){
 const latest=useLatest(handlers);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{const h=latest.current,el=e.target instanceof HTMLElement?e.target:document.body;
  if(!h.active||e.ctrlKey||e.metaKey||e.altKey||['INPUT','SELECT','TEXTAREA'].includes(el.tagName)||el.isContentEditable||el.closest('.pose-3d,[role=dialog]'))return;
  if(e.code==='Space'){if(el.tagName==='BUTTON'&&!el.closest('.plate-report'))return;e.preventDefault();h.toggle();}
  else if(e.key==='ArrowRight'){e.preventDefault();h.step(1);}
  else if(e.key==='ArrowLeft'){e.preventDefault();h.step(-1);}
  else if(e.key>='1'&&e.key<='5')h.position(Number(e.key)-1);};
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[latest]);
}
