'use client';
import {useEffect,useRef,useState} from 'react';
import {ExternalLink,Maximize2} from 'lucide-react';

export type PreviewScreen='upload'|'result'|'compare'|'live'|'records'|'stats';
export const PREVIEW_SCREENS:{id:PreviewScreen;label:string;hint:string}[]=[
 {id:'upload',label:'영상 분석',hint:'예시 영상을 선택하고 결과를 열어 보세요.'},
 {id:'result',label:'분석 결과',hint:'반복·포지션·골격·3D 보기를 직접 조작하세요.'},
 {id:'compare',label:'동작 비교',hint:'비교할 반복을 고르고 동기 재생해 보세요.'},
 {id:'live',label:'실시간 화면',hint:'녹화된 실제 영상으로 시작·종료·횟수 표시를 체험해요.'},
 {id:'records',label:'운동 기록',hint:'날짜를 고르고 기록을 추가·수정해 보세요.'},
 {id:'stats',label:'통계',hint:'기간과 종목을 바꾸고 체험 기록의 변화를 확인하세요.'},
];
export function AppPreview({screen='upload',compact=false}:{screen?:PreviewScreen;compact?:boolean}){
 const frame=useRef<HTMLIFrameElement>(null),initial=useRef(screen);
 useEffect(()=>{const send=()=>frame.current?.contentWindow?.postMessage({type:'motionlab-preview-navigate',screen},location.origin);send();const ready=(e:MessageEvent)=>{if(e.origin===location.origin&&e.source===frame.current?.contentWindow&&e.data?.type==='motionlab-preview-ready')send();};window.addEventListener('message',ready);return()=>window.removeEventListener('message',ready);},[screen]);
 const item=PREVIEW_SCREENS.find(s=>s.id===screen)!;
 return <div className={`actual-app-preview${compact?' compact':''}`}>
  <div className="actual-app-heading"><span>실제 오프라인 앱 화면</span><a href={`/app-preview/loader.html?screen=${screen}`} target="_blank" rel="noopener noreferrer"><Maximize2 size={16}/>큰 화면에서 사용<span className="sr-only"> (새 탭)</span></a></div>
  <iframe ref={frame} src={`/app-preview/loader.html?screen=${initial.current}`} title={`MotionLab 실제 앱 · ${item.label} 체험`} loading={compact?'lazy':'eager'} allow="camera 'none'; microphone 'none'; fullscreen"/>
  {!compact&&<p className="actual-app-note">{item.hint} 공개 영상의 분석 결과를 사용하며, 체험 기록은 현재 화면 안에서만 유지돼요.</p>}
 </div>;
}
export function InteractiveAppPreview({initial='upload'}:{initial?:PreviewScreen}){
 const [screen,setScreen]=useState<PreviewScreen>(initial);
 useEffect(()=>{const sync=()=>{const value=location.hash.replace('#tour-','');if(PREVIEW_SCREENS.some(s=>s.id===value)){setScreen(value as PreviewScreen);document.getElementById('features')?.scrollIntoView({block:'start'});}};sync();window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync);},[]);
 return <div className="interactive-app-preview">
  <div className="actual-app-tabs" role="group" aria-label="실제 앱에서 열 기능">{PREVIEW_SCREENS.map(s=><button key={s.id} type="button" aria-pressed={screen===s.id} onClick={()=>setScreen(s.id)}>{s.label}</button>)}</div>
  <AppPreview screen={screen}/>
  <p className="actual-app-boundary">오프라인판과 같은 화면·버튼을 사용해요. 제공된 영상은 미리 분석한 실제 결과이며, 새로운 영상 분석은 설치한 오프라인판에서 실행해요. <a href="/app-preview/loader.html?screen=upload" target="_blank" rel="noopener noreferrer">앱 체험 새 탭에서 열기 <ExternalLink size={14}/></a></p>
 </div>;
}
