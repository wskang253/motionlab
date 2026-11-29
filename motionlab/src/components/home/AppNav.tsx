'use client';
import {GitCompareArrows,BookOpen,Camera,CalendarDays,ChartColumn,House,Upload,Download} from 'lucide-react';
import {OFFLINE,APP_PREVIEW} from '../../lib/build';
import {ThemeToggle} from '../ThemeToggle';
import {AccountMenu} from '../auth/AuthPanel';
import {StatusPill,serverTone,type ServerInfo} from './ServerStatus';
import {toView,type View} from './route';
export const NAV:{id:Exclude<View,'result'|'account'>;label:string;short:string;icon:typeof House;needsServer?:boolean}[]=[
 {id:'home',label:'홈',short:'홈',icon:House},
 {id:'upload',label:'영상 분석',short:'분석',icon:Upload,needsServer:true},
 {id:'live',label:'실시간 웹캠',short:'실시간',icon:Camera,needsServer:true},
 {id:'records',label:'운동 기록',short:'기록',icon:CalendarDays},
 {id:'progress',label:'이전·이후 비교',short:'이전·이후',icon:GitCompareArrows},
 {id:'stats',label:'통계',short:'통계',icon:ChartColumn},
 {id:'guide',label:'기능 안내',short:'안내',icon:BookOpen},
];
type NavProps={active:View|null;offline:boolean;onNavigate:(v:View)=>void};
const link=(v:View)=>v==='home'?'?':`?view=${v}`;
/** Real links (open in new tab works) whose plain clicks are routed in-app with pushState. */
function NavLinks({active,offline,onNavigate,className,compact=false}:NavProps&{className:string;compact?:boolean}){
 return <>{NAV.map(item=>{const current=active===item.id;return <a key={item.id} href={link(item.id)} className={`${className} ${current?'active':''}`} aria-current={current?'page':undefined} onClick={e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();onNavigate(item.id);}}><item.icon size={compact?21:19} aria-hidden="true"/><span>{compact?item.short:item.label}</span>{item.needsServer&&offline&&<span className="nav-off" title="분석 서버가 꺼져 있어요">{compact?<span className="sr-only">(서버 꺼짐)</span>:'꺼짐'}</span>}</a>;})}</>;
}
export function Sidebar({active,offline,onNavigate,status,onRetry}:NavProps&{status:ServerInfo|null;onRetry:()=>void}){
 const tone=serverTone(status);
 return <aside className="sidebar" aria-label="사이드바"><a href="?" className="brand" aria-label="MotionLab 홈" onClick={e=>{e.preventDefault();onNavigate('home');}}><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span><span>motion<span>lab</span><b>움직임을 이해하는 시간</b></span></a>
  <div className="nav-caption" aria-hidden="true">메뉴</div><nav aria-label="주 메뉴"><NavLinks active={active} offline={offline} onNavigate={onNavigate} className="nav-item"/></nav>
  <div className="sidebar-bottom"><ThemeToggle/><div className="engine-card"><span className={`connection-dot ${tone==='ready'||tone==='busy'||tone==='mine'?'ready':tone==='nomodel'||tone==='checking'?'waiting':''}`} aria-hidden="true"/><div><strong>{APP_PREVIEW?'공개 예시 체험':'RTMPose 분석 서버'}</strong><StatusPill status={status} onRetry={onRetry}/></div></div><AccountMenu onNavigate={v=>onNavigate(toView(v))}/>{!OFFLINE&&<a className="sidebar-download" href="?view=guide#guide-offline-download"><Download size={15} aria-hidden="true"/>오프라인판 내려받기 (Windows)</a>}<span className="sidebar-copyright">© 2026 MotionLab</span></div>
 </aside>;
}
/** Mobile (≤760px) bottom tab bar: 6 items with icon + short label, 56px tall targets (about 58px wide each at 360px). */
export function TabBar(props:NavProps){return <nav className="tabbar" aria-label="하단 메뉴"><NavLinks {...props} className="tabbar-item" compact/></nav>;}
