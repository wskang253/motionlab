'use client';
import {useCallback,useEffect,useLayoutEffect,useState} from 'react';
export type Theme='light'|'dark';
export const THEME_KEY='motionlab-theme'; // also read by the inline <head> script in app/layout.tsx
const useIsoLayoutEffect=typeof window==='undefined'?useEffect:useLayoutEffect;
const readStored=():Theme|null=>{try{const t=localStorage.getItem(THEME_KEY);return t==='light'||t==='dark'?t:null;}catch{return null;}};
const systemTheme=():Theme=>typeof window!=='undefined'&&window.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light';
const currentTheme=():Theme=>{if(typeof document==='undefined')return 'light';const t=document.documentElement.dataset.theme;return t==='dark'||t==='light'?t:readStored()??systemTheme();};
/** Switches html[data-theme] without letting per-element transitions animate the swap. */
function applyTheme(theme:Theme){const root=document.documentElement;if(root.dataset.theme===theme)return;root.classList.add('theme-switching');root.dataset.theme=theme;requestAnimationFrame(()=>requestAnimationFrame(()=>root.classList.remove('theme-switching')));}
function subscribe(onChange:()=>void){if(typeof document==='undefined')return()=>{};const observer=new MutationObserver(onChange);observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});return()=>observer.disconnect();}
export function useTheme():{theme:Theme;setTheme(t:Theme):void;toggle():void}{
 const [theme,setState]=useState<Theme>('light');
 // Re-apply after React resets <html> attributes (dev Strict Mode remount); no-op in production.
 useIsoLayoutEffect(()=>{const t=readStored()??currentTheme();if(document.documentElement.dataset.theme!==t)document.documentElement.dataset.theme=t;setState(t);return subscribe(()=>setState(currentTheme()));},[]);
 useEffect(()=>{if(!window.matchMedia)return;const media=window.matchMedia('(prefers-color-scheme: dark)');const follow=()=>{if(!readStored())applyTheme(media.matches?'dark':'light');};media.addEventListener?.('change',follow);return()=>media.removeEventListener?.('change',follow);},[]);
 // Another MotionLab tab changed the saved theme: follow it (the MutationObserver above then updates state).
 useEffect(()=>{const sync=(e:StorageEvent)=>{if(e.key===THEME_KEY&&(e.newValue==='light'||e.newValue==='dark'))applyTheme(e.newValue);};window.addEventListener('storage',sync);return()=>window.removeEventListener('storage',sync);},[]);
 const setTheme=useCallback((t:Theme)=>{try{localStorage.setItem(THEME_KEY,t);}catch{}applyTheme(t);setState(t);},[]);
 const toggle=useCallback(()=>setTheme(currentTheme()==='dark'?'light':'dark'),[setTheme]);
 return {theme,setTheme,toggle};
}
const readTokens=(names:string[])=>{const out:Record<string,string>={};if(typeof document==='undefined')return out;const style=getComputedStyle(document.documentElement);names.forEach(n=>{const key=n.startsWith('--')?n:`--${n}`;out[n]=style.getPropertyValue(key).trim();});return out;};
/** Resolved CSS custom properties for canvas/three.js/SVG. Keys are the names passed in ('--mine' or 'mine'); values are '' during SSR. */
export function useThemeTokens(names:string[]):Record<string,string>{
 const key=names.join('|');
 const [tokens,setTokens]=useState<Record<string,string>>({});
 useIsoLayoutEffect(()=>{const list=key?key.split('|'):[];const update=()=>setTokens(readTokens(list));update();return subscribe(update);},[key]);
 return tokens;
}
