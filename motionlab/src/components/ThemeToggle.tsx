'use client';
import {Moon,Sun} from 'lucide-react';
import {useTheme} from '../lib/theme';
/** Dark-mode switch. `compact` renders an icon-only button for the mobile top bar.
 * Icon and track visuals follow html[data-theme] in CSS (set before first paint), so they are right before hydration; aria-checked follows React state. */
export function ThemeToggle({compact=false,className=''}:{compact?:boolean;className?:string}){
 const {theme,toggle}=useTheme(),dark=theme==='dark';
 const icons=(size:number)=><><Sun size={size} className="icon-sun"/><Moon size={size} className="icon-moon"/></>;
 if(compact)return <button type="button" role="switch" aria-checked={dark} aria-label="다크 모드" title={dark?'라이트 모드로 전환':'다크 모드로 전환'} className={`icon-button theme-toggle-compact ${className}`} onClick={toggle}>{icons(19)}</button>;
 return <button type="button" role="switch" aria-checked={dark} className={`theme-toggle ${className}`} onClick={toggle}><span className="theme-toggle-icon" aria-hidden="true">{icons(15)}</span><span className="theme-toggle-label">다크 모드</span><span className="theme-toggle-track" aria-hidden="true"><i/></span></button>;
}
