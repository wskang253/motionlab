'use client';
import {PageHeader} from './ui/PageHeader';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ChevronRight,Plus,X,Menu} from 'lucide-react';
import {APP_VERSION,APP_PREVIEW,BUILD_ID,OFFLINE} from '../lib/build';
import {DOWNLOAD_PAGE} from '../lib/downloads';
import {PreviewNotice} from './preview/PreviewNotice';
import {UploadPanel} from './UploadPanel';import {LivePanel} from './LivePanel';import {ResultViewer} from './ResultViewer';import {ThemeToggle} from './ThemeToggle';
import {HelpLink} from './ui/HelpLink';
import {Sidebar} from './home/AppNav';import {HomeView} from './home/HomeView';import {HistoryView} from './home/History';
import {OfflineGate,ServerBanner,StatusPill,serverTone,type ServerInfo} from './home/ServerStatus';
import {HOME,parseRoute,routeSearch,sameRoute,toView,type Route,type View} from './home/route';
import {AccountMenu,AccountView,AuthPrompt} from './auth/AuthPanel';
import {ProgressCompare} from './ProgressCompare';
import {GuideView} from './guide/GuideView';import {RecordsView} from './records/RecordsView';import {StatsView} from './stats/StatsView';
import {AuthProvider,useAuth} from '../lib/auth';
import {api,serverStatus} from '../lib/client';import type {Session} from '../lib/types';
const TITLES:Record<View,string>={home:'홈',upload:'영상 분석',live:'실시간 웹캠',records:'운동 기록',stats:'통계',guide:'기능 안내',progress:'이전·이후 비교',account:'계정',result:'분석 결과'};
const motionOk=()=>!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const historyDepth=()=>{const d=(window.history.state as {ml?:unknown}|null)?.ml;return typeof d==='number'?d:0;};
// Comparison section rendered by ResultViewer / ComparisonWorkspace (flows/comparison agents). Fallback scroll target for ?focus=compare.
const COMPARE_TARGET='#compare,[data-section="compare"],.compare-workspace';
export default function Home(){
 const [ready,setReady]=useState(!APP_PREVIEW);
 useEffect(()=>{if(!APP_PREVIEW)return;
  const controller=navigator.serviceWorker?.controller;
  if(controller&&new URL(controller.scriptURL).pathname==='/app-preview/sw.js')setReady(true);
  else window.location.replace('/app-preview/loader.html'+window.location.search);
 },[]);
 return ready?<AuthProvider><App/></AuthProvider>:<div className="app-preview-loading" role="status">실제 앱 화면을 준비하고 있어요.</div>;
}
function App(){
 const [menuOpen,setMenuOpen]=useState(false),[uploadLayout,setUploadLayout]=useState<'stack'|'columns'>('stack');
 const [route,setRoute]=useState<Route|null>(null),[sessions,setSessions]=useState<Session[]>([]),[loading,setLoading]=useState(true),[serverError,setServerError]=useState(''),[status,setStatus]=useState<ServerInfo|null>(null);
 const mainRef=useRef<HTMLElement>(null),auth=useAuth();
 const currentRoute=useRef<Route|null>(null);currentRoute.current=route;
 // URL is the source of truth (U3): parse on load, follow back/forward, normalise legacy ?session= / ?view=history links in place.
 useEffect(()=>{const sync=()=>setRoute(parseRoute(window.location.search));const initial=parseRoute(window.location.search),canonical=routeSearch(initial)||window.location.pathname;if(window.location.search!==routeSearch(initial))window.history.replaceState({ml:historyDepth()},'',canonical);setRoute(initial);window.addEventListener('popstate',sync);return()=>window.removeEventListener('popstate',sync);},[]);
 const go=useCallback((next:Route)=>{const prev=currentRoute.current;if(!prev||!sameRoute(prev,next))window.history.pushState({ml:historyDepth()+1},'',routeSearch(next)||window.location.pathname);currentRoute.current=next;setRoute(next);if(next.focus!=='compare')window.scrollTo({top:0,behavior:motionOk()?'smooth':'auto'});requestAnimationFrame(()=>mainRef.current?.focus({preventScroll:true}));},[]);
 const navigate=useCallback((view:View)=>go({...HOME,view}),[go]);
 useEffect(()=>{
  if(!APP_PREVIEW)return;
  const receive=(event:MessageEvent)=>{
   if(event.origin!==window.location.origin||event.source!==window.parent||event.data?.type!=='motionlab-preview-navigate')return;
   const screen=event.data.screen;
   if(!['upload','result','compare','live','records','stats'].includes(screen))return;
   if(screen==='result'||screen==='compare'){
    const main=sessions.find(s=>s.exercise==='squat'&&!s.title.includes('동일 영상'))??sessions[0];
    if(main)go({view:'result',id:main.id,focus:screen==='compare'?'compare':null});
   }else go({...HOME,view:screen});
  };
  window.addEventListener('message',receive);
  if(sessions.length)window.parent.postMessage({type:'motionlab-preview-ready'},window.location.origin);
  return()=>window.removeEventListener('message',receive);
 },[go,sessions]);

 const navigateName=useCallback((name:string)=>navigate(toView(name)),[navigate]);
 const checkStatus=useCallback(()=>{serverStatus().then(setStatus).catch(()=>setStatus({online:false,model_ready:false,message:''}));},[]);
 useEffect(()=>{checkStatus();const timer=setInterval(()=>{if(document.visibilityState==='visible')checkStatus();},12000);const wake=()=>{if(document.visibilityState==='visible')checkStatus();};window.addEventListener('online',wake);document.addEventListener('visibilitychange',wake);return()=>{clearInterval(timer);window.removeEventListener('online',wake);document.removeEventListener('visibilitychange',wake);};},[checkStatus]);
 const refresh=useCallback(()=>{api<{sessions:Session[]}>('/sessions').then(r=>{setSessions(r.sessions);setServerError('');}).catch(e=>setServerError((e as Error).message)).finally(()=>setLoading(false));},[]);
 const online=status?.online??null,offline=online===false,hasActive=sessions.some(s=>s.status==='queued'||s.status==='processing');
 // Poll records only while the server answers; faster while a job is queued/processing.
 useEffect(()=>{if(online===null)return;if(!online){setLoading(false);return;}refresh();const timer=setInterval(()=>{if(document.visibilityState==='visible')refresh();},hasActive?6000:20000);return()=>clearInterval(timer);},[online,hasActive,refresh]);
 // Login/logout switch the cookie owner: reload the list (login merges anonymous records, logout starts a fresh anonymous owner).
 const uid=auth.loading?undefined:auth.user?.id??null,lastUid=useRef<string|null|undefined>(undefined);
 const viewRef=useRef<View|null>(null);viewRef.current=route?.view??null;
 useEffect(()=>{if(uid===undefined)return;const prev=lastUid.current;lastUid.current=uid;if(prev===undefined||prev===uid)return;
  setSessions([]);setServerError('');if(online){setLoading(true);refresh();}
  // Logged out (or switched account) while a result was open: that record belongs to the previous account.
  if(typeof prev==='string'&&viewRef.current==='result')go({...HOME,view:'records'});},[uid,online,refresh,go]);
 // /auth/me failed while the server was down: ask again once it answers.
 const {error:authError,refresh:refreshAuth,notice,clearNotice}=auth;
 useEffect(()=>{if(online&&authError)refreshAuth();},[online,authError,refreshAuth]);
 useEffect(()=>{if(!notice)return;const t=setTimeout(clearNotice,8000);return()=>clearTimeout(t);},[notice,clearNotice]);
 const view=route?.view??null,id=route?.id??null;
 useEffect(()=>{if(view)document.title=`${TITLES[view]} · MotionLab`;},[view]);
 // ?focus=compare: scroll to the comparison block once ResultViewer has rendered it (gives up after 15 s).
 useEffect(()=>{if(view!=='result'||route?.focus!=='compare')return;let tries=0;const timer=setInterval(()=>{const el=document.querySelector(COMPARE_TARGET);if(el){clearInterval(timer);setTimeout(()=>el.scrollIntoView({behavior:motionOk()?'smooth':'auto',block:'start'}),150);}else if(++tries>75)clearInterval(timer);},200);return()=>clearInterval(timer);},[view,id,route?.focus]);
 const openSession=(s:Session)=>{go({view:'result',id:s.id,focus:null});refresh();};
 const openRecords=useCallback((date:string)=>go({view:'records',id:null,focus:null,date}),[go]);
 // Records calendar: the picked day replaces the current history entry, so back from a result (or reload) returns to it.
 const recordsDate=useCallback((date:string)=>{const prev=currentRoute.current;if(!prev||prev.view!=='records'||prev.date===date)return;const next={...prev,date};window.history.replaceState(window.history.state,'',routeSearch(next));currentRoute.current=next;setRoute(next);},[]);
 const openById=useCallback((sid:string,opts?:{focus?:'compare'})=>{go({view:'result',id:sid,focus:opts?.focus??null});refresh();},[go,refresh]);
 const back=()=>{if(historyDepth()>0)window.history.back();else navigate('records');};
 const active:View|null=view==='result'?'records':view==='account'?null:view??'home';
 const tone=serverTone(status),parent=view==='result'?TITLES.records:null;
 const gate=auth.loading?<div className="skeleton-lines" aria-label="계정 확인 중"><i/><i/><i/></div>:null;
 return <div className={`app-shell push-shell${menuOpen?' menu-open':''}`}><a className="skip-link" href="#main">본문으로 건너뛰기</a>
  <div id="workspace-nav" className="push-nav" onKeyDown={e=>{if(e.key==='Escape'){setMenuOpen(false);document.querySelector<HTMLButtonElement>('.menu-trigger')?.focus();}}} inert={!menuOpen} aria-hidden={!menuOpen}><header><strong>메뉴</strong><button className="icon-button" aria-label="측면 메뉴 닫기" onClick={()=>{setMenuOpen(false);document.querySelector<HTMLButtonElement>('.menu-trigger')?.focus();}}><X size={20}/></button></header><Sidebar active={active} offline={offline} onNavigate={navigate} status={status} onRetry={checkStatus}/></div><div className="main-shell">{APP_PREVIEW&&<PreviewNotice/>}<header className="topbar"><div><button type="button" className="cmp-btn menu-trigger icon-only" aria-label={menuOpen?'메뉴 닫기':'메뉴 열기'} aria-expanded={menuOpen} aria-controls="workspace-nav" onClick={()=>setMenuOpen(v=>!v)}><Menu size={22}/></button><a href="?" className="mobile-brand" aria-label="MotionLab 홈" onClick={e=>{e.preventDefault();navigate('home');}}><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span></a>{view==='result'&&<button type="button" className="icon-button topbar-back" onClick={back} aria-label={`${parent}(으)로 돌아가기`}><ArrowLeft size={18}/></button>}<span className="breadcrumb"><span className="breadcrumb-root">MotionLab</span>{parent&&<><ChevronRight size={13} aria-hidden="true"/><span className="breadcrumb-parent">{parent}</span></>}<ChevronRight size={13} aria-hidden="true"/><strong>{view?TITLES[view]:''}</strong></span></div>
   <div className="topbar-right"><HelpLink section={view==='records'?'records':view==='result'?'result':view==='live'?'live':view==='progress'?'compare':view==='stats'?'stats':view==='account'?'account':view==='home'?'home':view==='guide'?'guide':'upload'} label="화면 사용법"/><StatusPill status={status} onRetry={checkStatus}/><ThemeToggle compact/><AccountMenu compact onNavigate={navigateName}/><button type="button" className="button button-dark button-sm topbar-cta" onClick={()=>navigate('upload')}><Plus size={16}/>새 분석</button></div></header>
   <div className="main-content">{notice&&<div className="auth-flash" role="status"><span>{notice}</span><button type="button" className="icon-button" onClick={clearNotice} aria-label="알림 닫기"><X size={15}/></button></div>}<main id="main" ref={mainRef} tabIndex={-1} aria-label={view?TITLES[view]:'불러오는 중'}>
    {!route&&<div className="skeleton-lines" aria-label="화면 불러오는 중"><i/><i/><i/></div>}
    {view==='home'&&<HomeView status={status} sessions={sessions} loading={loading} onNavigate={navigate} onOpenSession={openSession} onRetry={checkStatus}/>}
    {view==='upload'&&<><PageHeader eyebrow="영상 분석" title={<>운동 영상을 분석해 볼까요?</>} description={<>영상에서 횟수와 움직임을 확인해요. 기준 영상이 있으면 나란히 비교할 수 있어요.</>}/><div className="upload-arrangement" role="group" aria-labelledby="upload-arrangement-label"><span id="upload-arrangement-label" className="upload-arrangement-label">분석 기록 목록 위치</span><button type="button" aria-pressed={uploadLayout==='stack'} onClick={()=>setUploadLayout('stack')}>아래</button><button type="button" aria-pressed={uploadLayout==='columns'} onClick={()=>setUploadLayout('columns')}>옆</button></div><div className={`upload-workspace layout-${uploadLayout}`}><div className="upload-form-area">{offline?<OfflineGate kind="upload" onRetry={checkStatus}/>:<><ServerBanner status={status} onRetry={checkStatus} hideWhenReady/><UploadPanel onUploaded={openSession}/></>}</div><div className="upload-history"><HistoryView sessions={sessions} loading={loading&&!offline} offline={offline} error={serverError} onOpen={openSession} onUpload={()=>window.scrollTo({top:0,behavior:'smooth'})} onRetry={refresh} title="최근 분석 기록" note=""/></div></div></>}
    {view==='live'&&<><PageHeader eyebrow="실시간 웹캠" title={<>움직임을 실시간으로 확인해요</>} description={<>카메라로 골격과 추정 횟수를 확인해요. 소리는 녹음하지 않아요.</>}/><ServerBanner status={status} onRetry={checkStatus} hideWhenReady/><LivePanel key={auth.user?.id??'anonymous'} health={offline?null:status?.health??null} onSaved={openSession}/></>}
    {view==='records'&&(gate??(auth.user?<RecordsView key={auth.user.id} onOpenSession={openById} onNavigate={navigateName} initialDate={route?.date??null} onDateChange={recordsDate}/>:<><PageHeader eyebrow="운동 기록" title={<>나의 운동 기록</>} description={<>달력에 그날의 운동을 남기고, 분석한 영상끼리 비교해 보세요.</>}/><AuthPrompt title="운동 기록은 계정을 만들면 시작돼요" text="날짜별 기록은 계정에 저장돼요. 아래 목록에서 이 브라우저로 분석한 영상은 지금도 다시 열 수 있어요." offline={offline}/><HistoryView sessions={sessions} loading={loading&&!offline} offline={offline} error={serverError} onOpen={openSession} onUpload={()=>navigate('upload')} onRetry={checkStatus} title="이 브라우저에서 분석한 영상" note="로그인하지 않은 동안의 기록은 이 브라우저에 연결돼요. 가입하거나 로그인하면 계정으로 옮겨져요."/></>))}
    {view==='stats'&&(gate??(auth.user?<StatsView key={auth.user.id} onNavigate={navigateName} onOpenRecords={openRecords}/>:<><PageHeader eyebrow="통계" title={<>기록으로 보는 나의 변화</>} description={<>운동한 날, 세트·반복·볼륨, 연속 운동일과 종목별 추이를 한눈에 봐요.</>}/><AuthPrompt title="통계는 계정의 운동 기록으로 계산해요" text="계정을 만들고 운동을 기록하면 주간 볼륨과 종목별 추이가 여기에 쌓여요." offline={offline}/></>))}
    {view==='progress'&&<ProgressCompare key={auth.user?.id??'anonymous'}/>}
    {view==='guide'&&<GuideView onNavigate={navigate}/>}
    {view==='account'&&<AccountView onNavigate={navigateName}/>}
    {view==='result'&&id&&<ResultViewer key={id} id={id} onBack={back} onChange={refresh} onOpenRecords={openRecords}/>}
   </main>
   <footer className="page-footer"><span>motionlab {OFFLINE?BUILD_ID:APP_VERSION}{OFFLINE&&<> · <a href={DOWNLOAD_PAGE} target="_blank" rel="noopener noreferrer" title="공개 웹사이트의 다운로드 영역을 열어 이 빌드 번호와 비교해요. 앱이 스스로 확인하거나 보내는 정보는 없어요.">새 버전 확인</a></>} <i aria-hidden="true"> / </i> 원판 추적 기반 횟수 기록 · RTMPose 골격 · 기준 동작 비교</span><span>{tone==='offline'?'분석 서버 연결 필요':'움직임을 이해하는 시간'} · 자세 진단 서비스가 아니에요</span></footer></div>
  </div>

 </div>;
}
