'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowRight,BookOpen,CalendarDays,Camera,Check,ChevronDown,Cpu,Download,Github,GitCompareArrows,HardDrive,LineChart,ScanLine,ShieldCheck,Upload,WifiOff,X} from 'lucide-react';
import {OFFLINE_DOWNLOAD,OFFLINE_DOWNLOAD_CUDA,downloadSize} from '../../lib/downloads';
import {DEMO_EXERCISES,SITE_GITHUB,githubProjectUrl,locate,phaseName,summary} from '../../lib/demo';
import {AppPreview,PREVIEW_SCREENS,type PreviewScreen} from './AppPreview';
import {ClipStage,useClip,useClock} from './tour/media';

const GITHUB=githubProjectUrl(process.env.NEXT_PUBLIC_GITHUB_URL)??githubProjectUrl(SITE_GITHUB);
const SIZE=downloadSize(OFFLINE_DOWNLOAD.bytes),CUDA_SIZE=downloadSize(OFFLINE_DOWNLOAD_CUDA.bytes);

export function DownloadButton({compact=false,className=''}:{compact?:boolean;className?:string}){
 return <a className={`lp-btn lp-btn-primary${compact?' lp-btn-sm':''} ${className}`} href={OFFLINE_DOWNLOAD.url} download={OFFLINE_DOWNLOAD.file}>
  <Download size={compact?16:20} aria-hidden="true"/>{compact?'다운로드':<>Windows용 다운로드<small>{SIZE}</small></>}</a>;
}
export function GithubButton({compact=false}:{compact?:boolean}){
 if(!GITHUB)return <span className={`lp-btn lp-btn-quiet${compact?' lp-btn-sm lp-icon-only':''}`} aria-disabled="true" title="GitHub 저장소는 공개 준비 중이에요"><Github size={compact?18:20} aria-hidden="true"/>{compact?<span className="sr-only">GitHub · 공개 준비 중</span>:'GitHub 준비 중'}</span>;
 return <a className={`lp-btn lp-btn-quiet${compact?' lp-btn-sm lp-icon-only':''}`} href={GITHUB} target="_blank" rel="noopener noreferrer"><Github size={compact?18:20} aria-hidden="true"/>{compact?<span className="sr-only">GitHub 저장소 (새 탭)</span>:<>GitHub 저장소<span className="sr-only"> (새 탭)</span></>}</a>;
}
export function LogoMark(){return <span className="lp-mark" aria-hidden="true"><i/><i/><i/></span>;}

/** Hero: the squat clip loops on its own; the numbers beside it follow the clip. */
function HeroStage(){
 const clip=useClip('squat'),clock=useClock(clip.duration),s=summary(clip.reps);
 const [paused,setPaused]=useState(false),[visible,setVisible]=useState(true),[ended,setEnded]=useState(false),box=useRef<HTMLDivElement>(null);
 // End of clip: stop; the effect below rewinds and plays again while visible.
 const restart=useCallback(()=>{clock.setPlaying(false);setEnded(true);},[clock]);
 useEffect(()=>{if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)setPaused(true);},[]);
 // Only animate while the hero is on screen and the tab is visible.
 useEffect(()=>{const el=box.current;if(!el||typeof IntersectionObserver==='undefined')return;const io=new IntersectionObserver(([e])=>setVisible(e.isIntersecting));io.observe(el);return()=>io.disconnect();},[]);
 const {setPlaying}=clock;
 useEffect(()=>{setPlaying(visible&&!paused);},[visible,paused,setPlaying]);
 useEffect(()=>{if(ended&&visible&&!paused){setEnded(false);clock.seek(0);clock.setPlaying(true);}},[ended,visible,paused,clock]);
 const spot=locate(clip.reps,clock.time),count=clip.reps.filter(r=>r.end<=clock.time).length;
 const speeds=clip.reps.map(r=>r.speed),lo=Math.min(...speeds),hi=Math.max(...speeds);
 return <div className="lp-hero-stage" ref={box}>
  <div className="lp-hero-window">
   <div className="lp-hero-bar"><span><ScanLine size={15}/>스쿼트 · {clip.real?(clip.overlay?.load_kg?`${clip.overlay.load_kg}kg`:'실제 운동 영상'):`${DEMO_EXERCISES.squat.load}kg 예시`}</span><button type="button" onClick={()=>setPaused(p=>!p)} aria-label={paused?'예시 영상 재생':'예시 영상 일시정지'}>{paused?'재생':'일시정지'}</button></div>
   <ClipStage clip={clip} time={clock.time} playing={clock.playing} onTime={clock.report} onEnd={restart} label="스쿼트 분석 화면 예시">
    <span className="tour-chip">{count}회 완료 · {phaseName('squat',spot.phase)}</span>
   </ClipStage>
   <div className="lp-hero-reps" aria-label="반복별 올리는 속도">{clip.reps.map((r,i)=><div key={r.n} data-on={i===spot.index||undefined}><i style={{height:`${Math.round(20+80*(r.speed-lo)/Math.max(.01,hi-lo))}%`}}/><span>{r.n}회</span></div>)}</div>
  </div>
  <div className="lp-float lp-float-a"><span>원판으로 센 횟수</span><strong>{s.count}<small>회</small></strong></div>
  <div className="lp-float lp-float-b"><span>마지막 반복 올리는 속도</span><strong>{s.loss>0?'−':s.loss<0?'+':''}{Math.abs(s.loss)}<small>%</small></strong><em>첫 반복 대비 {s.loss>0?'느림':s.loss<0?'빠름':'동일'}</em></div>
  <p className="lp-caption">{clip.real?'공개용 실제 영상 · 원판 450mm 입력 기준의 추정 결과예요.':'기능 설명을 위한 예시 화면과 수치예요.'}</p>
 </div>;
}

const FEATURES=[
 {id:'upload',no:'01',icon:Upload,title:'측면 영상 하나면 충분해요',lede:'원판 지름만 알려 주면 영상 속 원판을 따라가며 반복을 나눠요.',points:['스쿼트 · 벤치프레스 · 데드리프트','MP4 · 90MB · Full HD 이하, 최대 3분','바 무게와 키를 넣으면 간이 파워·분절 길이까지'],visual:'pipeline'},
 {id:'result',no:'02',icon:ScanLine,title:'한 세트를 반복 단위로',lede:'몇 번 했는지보다, 몇 번째 반복에서 무엇이 달라졌는지 보여 줘요.',points:['횟수 · 이동 거리 · 올리는 속도 · 템포','진행 바와 포지션 1–5로 같은 장면 바로 찾기','2D 골격 · 원판 경로 · 3D 자세'],visual:'reps'},
 {id:'compare',no:'03',icon:GitCompareArrows,title:'같은 순간끼리 나란히',lede:'내 이전 기록이나 기준 영상과 같은 원판 높이의 순간을 맞춰 비교해요.',points:['포지션 맞춤으로 속도가 달라도 같은 자세끼리','포지션별 각도·높이 차이 표','두 골격을 겹쳐 관절 방향만 비교'],visual:'compare'},
 {id:'live',no:'04',icon:Camera,title:'운동하면서 바로 확인',lede:'웹캠 앞에서 운동하면 골격과 추정 횟수를 실시간으로 보여 줘요.',points:['촬영 각도 확인 뒤 자동으로 세기 시작','음성으로 횟수 듣기 · 기준 영상 따라하기','휴대폰 웹캠 앱(DroidCam 등)도 카메라로'],visual:'live'},
 {id:'records',no:'05',icon:CalendarDays,title:'운동한 날이 기록으로',lede:'세트 시작과 끝만 누르면 무게·횟수·휴식이 쌓이고, 분석한 영상도 그날 기록에 붙어요.',points:['세트 시작 · 중단 · 휴식 타이머','실수 방지 1.5초 길게 눌러 끝내기','날짜별 달력과 분석 결과 바로 열기'],visual:'calendar'},
 {id:'stats',no:'06',icon:LineChart,title:'쌓인 기록이 변화로',lede:'주간 볼륨과 추정 1RM이 어떻게 바뀌는지 그래프와 표로 봐요.',points:['4주 · 12주 · 올해 · 전체 기간','추정 1RM · 운동한 날 · 기간 총 볼륨','히트맵에서 그날 기록으로 이동'],visual:'bars'},
] as const;


const FAQ=[
 {q:'웹사이트에서 내 영상을 분석할 수 있나요?',a:'아니요. 이 사이트는 제품 소개와 체험용이에요. 영상 분석·웹캠·기록은 오프라인판을 내려받아 내 PC에서 실행해 주세요. 웹에서 영상을 받거나 저장하지 않아요.'},
 {q:'그래픽카드가 꼭 필요한가요?',a:'아니요. 쓸 수 있는 GPU(DirectML)가 있으면 모델별로 실제 속도를 재서 더 빠른 쪽을 골라요. GPU가 없거나 실패하면 CPU로 이어서 분석해요. 처리 시간은 PC와 영상 길이에 따라 달라요.'},
 {q:'인터넷 없이도 쓸 수 있나요?',a:'네. 내려받은 뒤에는 영상 분석·웹캠·기록·통계·비교를 인터넷 없이 써요. 선택 기능인 AI 설명만 인터넷과 OpenAI API 키가 필요해요.'},
 {q:'Windows가 경고 창을 띄워요.',a:'서명되지 않은 프로그램이라 SmartScreen 경고가 나올 수 있어요. ‘추가 정보 → 실행’을 누르면 돼요. 내려받은 파일의 SHA-256을 아래 값과 비교하면 파일이 바뀌지 않았는지 확인할 수 있어요.'},
 {q:'제 영상과 기록은 어디에 저장되나요?',a:'%LOCALAPPDATA%\\MotionLabOffline\\data 폴더에만 저장돼요. 이 폴더를 복사하면 백업이 돼요. 회원가입·로그인은 없고, 이 PC를 쓰는 사람은 같은 기록을 봐요.'},
 {q:'결과를 자세 점수로 봐도 되나요?',a:'아니요. 횟수·거리·속도·각도는 영상에서 추정한 관찰값이에요. 가려짐이나 촬영 방향에 따라 달라질 수 있고, 자세 점수나 의학적 진단을 하지 않아요.'},
];

export function LandingPage(){
 const [menu,setMenu]=useState(false);
 const nav=useRef<HTMLElement>(null);
 useEffect(()=>{if(!menu)return;const close=(e:KeyboardEvent)=>{if(e.key==='Escape')setMenu(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[menu]);
 return <div className="lp">
  <a className="skip-link" href="#lp-main">본문으로 건너뛰기</a>
  <header className="lp-nav" ref={nav}><div className="lp-wrap lp-nav-row">
   <a href="#top" className="lp-logo" aria-label="MotionLab 처음으로"><LogoMark/>motionlab</a>
   <nav aria-label="페이지 안 이동" className={menu?'open':''} onClick={()=>setMenu(false)}>
    <a href="#about">기능 소개</a><a href="#start">시작하기</a><a href="/guide">사용법</a><a href="#faq">자주 묻는 것</a>
   </nav>
   <div className="lp-nav-actions"><GithubButton compact/><DownloadButton compact/>
    <button type="button" className="lp-menu" aria-expanded={menu} aria-label={menu?'메뉴 닫기':'메뉴 열기'} onClick={()=>setMenu(v=>!v)}>{menu?<X size={20}/>:<span aria-hidden="true"><i/><i/></span>}</button></div>
  </div></header>
  <main id="lp-main">
   <section className="lp-hero" id="top" aria-labelledby="lp-title"><div className="lp-wrap lp-hero-grid">
    <div className="lp-hero-copy">
     <span className="lp-pill"><HardDrive size={15}/>Windows용 오프라인 운동 분석 · 무료</span>
     <h1 id="lp-title">한 세트를,<br/><em>반복마다</em> 다시 봐요.</h1>
     <p className="lp-lede">스쿼트·벤치프레스·데드리프트 영상을 올리면 원판을 따라가며 횟수·이동 거리·속도·템포를 재고, 반복마다 무엇이 달라졌는지 보여 줘요. 모든 분석은 <b>내 PC에서</b> 끝나요.</p>
     <div className="lp-ctas"><DownloadButton/><GithubButton/></div>
     <ul className="lp-facts"><li><Check size={15}/>Windows 10 · 11 (64비트)</li><li><Check size={15}/>회원가입 없음</li><li><Check size={15}/>영상은 PC 밖으로 나가지 않아요</li></ul>
     <a href="#about" className="lp-explore">기능 소개<ChevronDown size={18} aria-hidden="true"/></a>
    </div>
    <HeroStage/>
   </div></section>

   <section className="lp-section lp-problem" aria-labelledby="lp-problem-title"><div className="lp-wrap">
    <div className="lp-head"><span className="lp-kicker">왜 MotionLab인가요</span><h2 id="lp-problem-title">느낌이 아니라,<br/><em>반복마다 숫자로.</em></h2></div>
    <div className="lp-versus">
     <div><h3>영상만 다시 볼 때</h3><ul><li>몇 번째 반복부터 느려졌는지 눈으로 찾아야 해요</li><li>지난주 영상과 같은 순간을 맞추기 어려워요</li><li>무게·횟수는 메모장에 따로 적어요</li></ul></div>
     <div className="on"><h3>MotionLab과 함께</h3><ul><li>반복별 올리는 속도와 템포가 표로 정리돼요</li><li>같은 원판 높이의 순간끼리 나란히 비교해요</li><li>분석한 영상이 그날 운동 기록에 붙어요</li></ul></div>
    </div>
   </div></section>

   <section className="lp-section lp-features" id="about" aria-labelledby="lp-about-title"><div className="lp-wrap" id="features">
    <div className="lp-head"><span className="lp-kicker">기능 소개</span><h2 id="lp-about-title">촬영부터 기록까지,<br/>한 앱에서.</h2><p>설명 옆의 실제 앱 화면을 직접 조작해 보세요. 공개된 실제 영상의 분석 결과를 사용하며, 체험 기록은 각 화면 안에서만 유지돼요.</p></div>
    {FEATURES.map(f=>{const Icon=f.icon;return <article key={f.id} id={`tour-${f.id}`} className="lp-feature" aria-labelledby={`feature-${f.id}-title`}>
     <div className="lp-feature-copy"><span className="lp-feature-no">{f.no}</span><h3 id={`feature-${f.id}-title`}><Icon size={22} aria-hidden="true"/>{f.title}</h3><p>{f.lede}</p><ul>{f.points.map(p=><li key={p}><Check size={16} aria-hidden="true"/>{p}</li>)}</ul><p className="lp-feature-hint">{PREVIEW_SCREENS.find(s=>s.id===f.id)?.hint}</p></div>
     <div className="lp-feature-visual actual-app-feature"><AppPreview screen={f.id as PreviewScreen} compact/></div>
    </article>;})}
   </div></section>

   <section className="lp-section lp-local" aria-labelledby="lp-local-title"><div className="lp-wrap">
    <div className="lp-head"><span className="lp-kicker">내 PC에서 끝나요</span><h2 id="lp-local-title">영상은 올리지 않고,<br/>분석은 내 컴퓨터로.</h2></div>
    <div className="lp-cards">
     <article><ShieldCheck size={26}/><h3>영상이 PC 밖으로 나가지 않아요</h3><p>분석과 저장 모두 내 PC에서 해요. 기록은 %LOCALAPPDATA% 아래 한 폴더에 모여 백업도 쉬워요.</p></article>
     <article><Cpu size={26}/><h3>GPU가 있으면 자동으로</h3><p>모델마다 GPU와 CPU 속도를 재서 빠른 쪽을 골라요. GPU가 실패하면 CPU로 이어서 분석해요.</p></article>
     <article><WifiOff size={26}/><h3>인터넷 없이 작동</h3><p>내려받은 뒤에는 인터넷이 없어도 돼요. 선택 기능인 AI 설명만 인터넷과 API 키가 필요해요.</p></article>
    </div>
    <p className="lp-models">사용 모델 · YOLOX(사람 찾기) · RTMPose(관절) · VideoPose3D(3D 자세, CC BY-NC 4.0) · 팀 원판 검출 모델</p>
   </div></section>

   <section className="lp-section lp-start" id="start" aria-labelledby="lp-start-title"><div className="lp-wrap">
    <div className="lp-head"><span className="lp-kicker">시작하기</span><h2 id="lp-start-title">세 단계면 준비 끝.</h2></div>
    <ol className="lp-steps">
     <li><span>1</span><h3>내려받고 압축을 모두 풀어요</h3><p>ZIP을 원하는 폴더에 전체 압축 해제해요. EXE 옆의 _internal·models·web 폴더가 모두 필요해요.</p></li>
     <li><span>2</span><h3>MotionLabOffline.exe를 실행해요</h3><p>잠시 뒤 브라우저에 앱이 열려요(127.0.0.1:47300). 경고가 나오면 ‘추가 정보 → 실행’을 눌러요.</p></li>
     <li><span>3</span><h3>영상을 올리거나 웹캠을 켜요</h3><p>영상 분석에서 종목과 원판 지름을 넣고 시작해요. 끝내려면 검은 실행 창을 닫아요.</p></li>
    </ol>
    <a className="lp-guide-link" href="/guide"><BookOpen size={20}/><span><strong>사용법 자세히 보기</strong><small>촬영 방법 · 화면별 사용 순서 · 문제 해결</small></span><ArrowRight size={18}/></a>
   </div></section>

   <section className="lp-section lp-faq" id="faq" aria-labelledby="lp-faq-title"><div className="lp-wrap lp-faq-grid">
    <div className="lp-head"><span className="lp-kicker">자주 묻는 것</span><h2 id="lp-faq-title">시작 전에<br/>궁금한 점.</h2><p>더 많은 질문은 <a href="/guide#trouble">사용법 · 문제 해결</a>에 있어요.</p></div>
    <div>{FAQ.map(f=><details key={f.q}><summary>{f.q}<ChevronDown size={18} aria-hidden="true"/></summary><p>{f.a}</p></details>)}</div>
   </div></section>

   <section className="lp-download" id="download" aria-labelledby="lp-download-title"><div className="lp-wrap">
    <span className="lp-kicker">MotionLab for Windows</span>
    <h2 id="lp-download-title">다음 세트부터,<br/>반복마다 기록해 보세요.</h2>
    <div className="lp-ctas center"><DownloadButton/><a className="lp-btn lp-btn-quiet" href={OFFLINE_DOWNLOAD_CUDA.url} download={OFFLINE_DOWNLOAD_CUDA.file}><Cpu size={20} aria-hidden="true"/>NVIDIA GPU용 (CUDA)<small>{CUDA_SIZE}</small></a><GithubButton/></div>
    <dl className="lp-file"><div><dt>버전</dt><dd>{OFFLINE_DOWNLOAD.build}</dd></div><div><dt>파일</dt><dd>ZIP · {SIZE}</dd></div><div><dt>지원</dt><dd>Windows 10 · 11 64비트 · DirectML GPU 또는 CPU</dd></div></dl>
    <details className="lp-file-more"><summary>파일 확인 · NVIDIA CUDA판 · 라이선스</summary>
     <p>SHA-256 <code>{OFFLINE_DOWNLOAD.sha256}</code></p>
     <p>PowerShell에서 <code>Get-FileHash .\{OFFLINE_DOWNLOAD.file}</code>로 비교할 수 있어요.</p>
     <p>NVIDIA CUDA판({OFFLINE_DOWNLOAD_CUDA.build}, ZIP · {CUDA_SIZE})은 RTX 같은 NVIDIA 그래픽카드가 있는 PC용이에요. CUDA·cuDNN이 들어 있어 따로 설치할 필요가 없고, 최신 NVIDIA 드라이버만 있으면 돼요. 압축을 푼 뒤 <b>GPU_확인.cmd</b>로 GPU 사용 여부를 확인하세요. GPU를 쓸 수 없으면 CPU로 분석해요. 개발 PC에 NVIDIA GPU가 없어 실제 GPU 실행은 아직 확인 전이에요. SHA-256 <code>{OFFLINE_DOWNLOAD_CUDA.sha256}</code></p>
     <p>두 판은 같은 기록 폴더를 써요. 파일 서버가 꺼져 있으면 잠시 뒤 다시 시도해 주세요.</p>
     <p>VideoPose3D 모델은 CC BY-NC 4.0(비상업 이용) 조건이에요. 상업적으로 배포하지 마세요.</p>
    </details>
   </div></section>
  </main>
  <footer className="lp-footer"><div className="lp-wrap lp-footer-row">
   <a href="#top" className="lp-logo"><LogoMark/>motionlab</a>
   <nav aria-label="바닥글"><a href="/guide">사용법</a><a href="#about">기능 소개</a>{GITHUB&&<a href={GITHUB} target="_blank" rel="noopener noreferrer">GitHub</a>}<a href="#download">다운로드</a></nav>
   <p>자세 점수나 의학적 진단을 제공하지 않아요. 결과는 영상에서 추정한 관찰값이에요. © 2026 MotionLab</p>
  </div></footer>
 </div>;
}
