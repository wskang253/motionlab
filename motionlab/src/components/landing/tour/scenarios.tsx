'use client';
import {useCallback,useEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {Camera,Check,ChevronRight,FileVideo,Loader2,Mic,Minus,Pause,Play,Plus,RotateCcw,Square,Video} from 'lucide-react';
import {COMPARE_ROWS,DEMO_EXERCISES,DEMO_LOG,DEMO_TODAY,EXERCISE_IDS,PIPELINE,REFERENCE_CHOICES,estimate1rm,findings,locate,phaseName,positionTime,progressTime,realCompareRows,scaledRom,simplePower,summary,volumeOf,weekLabel,weeklySeries,type DemoExercise} from '../../../lib/demo';
import {ClipStage,PoseDiagram,RealPoseCompare,RealPose3D,Timeline,fmt,useClip,useClock} from './media';
import type {ScenarioId} from './steps';

export type ScenarioProps={stage:number;reach:(n:number)=>void;mark:(n:number)=>string;exercise:DemoExercise;setExercise:(e:DemoExercise)=>void;open:(id:ScenarioId)=>void};

/* ---------- small controls ---------- */
function Seg<T extends string>({value,options,onChange,label,className=''}:{value:T;options:{id:T;label:ReactNode}[];onChange:(v:T)=>void;label:string;className?:string}){
 return <div className={`tour-seg ${className}`} role="group" aria-label={label}>{options.map(o=><button key={o.id} type="button" aria-pressed={value===o.id} onClick={()=>onChange(o.id)}>{o.label}</button>)}</div>;
}
function Stepper({label,value,unit,step,min,max,onChange}:{label:string;value:number;unit:string;step:number;min:number;max:number;onChange:(v:number)=>void}){
 const set=(v:number)=>onChange(Math.min(max,Math.max(min,Math.round(v*10)/10)));
 return <div className="tour-stepper"><span>{label}</span><div><button type="button" onClick={()=>set(value-step)} aria-label={`${label} ${step}${unit} 줄이기`} disabled={value<=min}><Minus size={16}/></button><output aria-live="polite">{value}<small>{unit}</small></output><button type="button" onClick={()=>set(value+step)} aria-label={`${label} ${step}${unit} 늘리기`} disabled={value>=max}><Plus size={16}/></button></div></div>;
}
function ExerciseChips({value,onChange,className=''}:{value:DemoExercise;onChange:(e:DemoExercise)=>void;className?:string}){
 return <Seg className={className} label="종목" value={value} onChange={onChange} options={EXERCISE_IDS.map(id=>({id,label:DEMO_EXERCISES[id].name}))}/>;
}
function Kpi({label,value,unit,note,warn,active,onClick}:{label:string;value:ReactNode;unit?:string;note?:string;warn?:boolean;active?:boolean;onClick?:()=>void}){
 const body=<><span>{label}</span><strong>{value}{unit&&<small>{unit}</small>}</strong>{note&&<em className={warn?'warn':undefined}>{note}</em>}</>;
 return onClick?<button type="button" className="tour-kpi" aria-pressed={!!active} onClick={onClick}>{body}</button>:<div className="tour-kpi">{body}</div>;
}
function AppHead({title,sub,right}:{title:string;sub?:string;right?:ReactNode}){return <div className="tour-app-head"><div><h4>{title}</h4>{sub&&<p>{sub}</p>}</div>{right}</div>;}
function PlayButton({playing,onClick,label='재생'}:{playing:boolean;onClick:()=>void;label?:string}){
 return <button type="button" className="tour-play" onClick={onClick} aria-label={playing?'일시정지':label}>{playing?<Pause size={18}/>:<Play size={18}/>}</button>;
}
/** Replays from the start when it already reached the end. */
function usePlayer(duration:number){
 const clock=useClock(duration);
 const toggle=useCallback(()=>{if(!clock.playing&&clock.time>=duration-.05)clock.seek(0);clock.setPlaying(!clock.playing);},[clock,duration]);
 const stop=useCallback(()=>clock.setPlaying(false),[clock]);
 return {...clock,toggle,stop};
}

/* ---------- 01 영상 분석 ---------- */
export function UploadScenario({stage,reach,mark,exercise,setExercise,open}:ScenarioProps){
 const info=DEMO_EXERCISES[exercise],clip=useClip(exercise);
 const [mode,setMode]=useState<'single'|'pair'>('single'),[plate,setPlate]=useState(450),[load,setLoad]=useState<number>(info.load),[height,setHeight]=useState(175);
 const [running,setRunning]=useState(-1);
 useEffect(()=>{setLoad(clip.real?(clip.overlay?.load_kg??0):info.load);setPlate(clip.overlay?.plate_mm??450);},[exercise,clip.real,clip.overlay,info.load]);
 // Pipeline: one step after another, each with its own (shortened) duration.
 useEffect(()=>{
  if(running<0||running>=PIPELINE.length)return;
  const t=setTimeout(()=>setRunning(r=>r+1),PIPELINE[running].ms);return()=>clearTimeout(t);
 },[running]);
 useEffect(()=>{if(running>=PIPELINE.length)reach(5);},[running,reach]);
 const done=stage>=5,chosen=stage>=2,started=(running>=0&&stage>=4)||done;
 useEffect(()=>{if(stage<4)setRunning(-1);},[stage]);
 const s=summary(clip.reps),rom0=clip.reps[0]?.rom??0,actualPlate=clip.overlay?.plate_mm??450,shown=scaledRom(rom0,actualPlate,plate||actualPlate);
 const total=PIPELINE.reduce((a,p)=>a+p.ms,0),elapsed=PIPELINE.slice(0,Math.max(0,running)).reduce((a,p)=>a+p.ms,0);
 const pct=done?100:Math.round(100*elapsed/total);
 if(started)return <div className="tour-app-body">
  <AppHead title={done?'분석이 끝났어요':'영상을 분석하고 있어요'} sub={`${info.name} · ${exercise}_side.mp4 · 원판 ${plate}mm`}/>
  <div className="tour-processing">
   <div className="tour-processing-preview"><ClipStage clip={clip} time={done?clip.reps[0].bottom:(clip.duration*pct/100)} playing={false} label="처리 미리보기" skeleton={running>=3||done} path={running>=4||done}/><span className="tour-chip">{done?'분석 완료':'처리 미리보기'}</span></div>
   <div>
    <div className="tour-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="분석 진행"><i style={{width:`${pct}%`}}/></div>
    <p className="tour-progress-label"><strong>{pct}%</strong>{done?' · 결과가 운동 기록에도 저장됐어요':' · 예시 속도로 빠르게 보여 드려요'}</p>
    <ol className="tour-pipeline">{PIPELINE.map((p,i)=>{const state=done||i<running?'done':i===running?'now':'wait';return <li key={p.title} data-state={state}><span>{state==='done'?<Check size={15}/>:state==='now'?<Loader2 size={15} className="spin"/>:i+1}</span><div><strong>{p.title}</strong><small>{p.detail}</small></div></li>;})}</ol>
    {done?<div className="tour-done"><div><span>원판으로 센 횟수</span><strong>{s.count}<small>회</small></strong></div><button type="button" className="tour-cta" onClick={()=>open('result')}>결과 보기<ChevronRight size={18}/></button></div>
    :<button type="button" className="tour-link" onClick={()=>{setRunning(PIPELINE.length);}}>기다리지 않고 결과로 건너뛰기</button>}
    {done&&<button type="button" className="tour-link" onClick={()=>{setRunning(-1);reach(0);}}><RotateCcw size={14}/>처음부터 다시 해 보기</button>}
   </div>
  </div>
 </div>;
 return <div className="tour-app-body">
  <AppHead title="운동 영상을 분석해 볼까요?" sub="영상에서 횟수와 움직임을 확인해요."/>
  <Seg label="분석 방식" value={mode} onChange={setMode} options={[{id:'single',label:'내 영상만 분석'},{id:'pair',label:'기준 영상도 함께 올리기'}]}/>
  <div className="tour-form">
   <section className={`tour-field${mark(0)}`}><h5><b>1</b>종목</h5><ExerciseChips value={exercise} onChange={e=>{setExercise(e);reach(1);}}/><p className="tour-hint">{info.focus}을 중심으로 봐요.</p></section>
   <section className={`tour-field${mark(1)}`}><h5><b>2</b>내 운동 영상</h5>
    {chosen?<div className="tour-file"><div className="tour-file-thumb"><ClipStage clip={clip} time={clip.reps[0].bottom} playing={false} label="선택한 영상" path={false}/></div><div><strong>{exercise}_side.mp4</strong><span>{fmt(clip.duration)} · {clip.overlay?`${clip.overlay.width}×${clip.overlay.height}`:'화면 구성 예시'} · {clip.real?'실제 운동 영상':'설명용 도식'}</span><span className="tour-ok"><Check size={14}/>원판 전체와 전신이 보여요</span></div></div>
    :<button type="button" className="tour-drop" onClick={()=>reach(2)}><FileVideo size={26}/><strong>예시 영상 선택</strong><span>MP4 · 90MB · Full HD 이하 · 측면에서 고정 촬영</span></button>}
    {mode==='pair'&&<p className="tour-hint">기준 영상도 같은 방식으로 고르면, 분석이 끝난 뒤 바로 비교 화면이 열려요.</p>}
   </section>
   <section className={`tour-field${mark(2)}`}><h5><b>3</b>원판 지름</h5>
    <div className="tour-plate-row"><label className="tour-input"><input type="number" inputMode="numeric" min={200} max={500} step={5} value={plate} onChange={e=>setPlate(Number(e.target.value)||0)} onBlur={()=>{setPlate(p=>Math.min(500,Math.max(200,p||450)));reach(Math.max(stage,3));}} aria-label="원판 지름(mm)"/><span>mm</span></label>
     <Seg label="자주 쓰는 지름" value={String(plate) as string} onChange={v=>{setPlate(Number(v));if(stage>=1)reach(3);}} options={[{id:'450',label:'450 표준'},{id:'400',label:'400'},{id:'350',label:'350'}]}/></div>
    <div className={`tour-scale${plate&&plate!==actualPlate?' warn':''}`}><span>1회 이동 거리</span><strong>{shown}<small>cm</small></strong><em>{!plate||plate===actualPlate?`분석 입력 지름(${actualPlate}mm)과 같아요`:`입력 기준 ${rom0}cm · ${Math.abs(Math.round((plate/actualPlate-1)*100))}% ${plate>actualPlate?'크게':'작게'} 계산돼요`}</em></div>
   </section>
   <section className={`tour-field${mark(3)}`}><h5><b>4</b>더 정확하게 보기 <small>선택</small></h5>
    <div className="tour-steppers"><Stepper label="바 전체 무게" value={load} unit="kg" step={2.5} min={0} max={300} onChange={v=>{setLoad(v);reach(Math.max(stage,4));}}/><Stepper label="키" value={height} unit="cm" step={1} min={140} max={210} onChange={v=>{setHeight(v);reach(Math.max(stage,4));}}/></div>
    <p className="tour-hint">{load>0?<>{load}kg × 평균 {s.speed}m/s → 간이 파워 약 <b>{simplePower(load,s.speed)}W</b> · 입력 체험값</>:'영상 속 실제 무게가 확인되지 않아 간이 파워를 표시하지 않아요.'}{height?` · 키 ${height}cm 입력 체험`:''}</p>
   </section>
  </div>
  <div className={`tour-actions${mark(4)}`}><button type="button" className="tour-cta" disabled={stage<2} onClick={()=>{reach(4);setRunning(0);}}><Video size={18}/>{mode==='pair'?'두 영상 비교 분석':'내 영상 분석'}</button>{stage<2&&<span className="tour-hint">영상을 먼저 선택해 주세요</span>}</div>
 </div>;
}

/* ---------- 02 결과 보기 ---------- */
const KPI_HELP:Record<string,string>={
 count:'원판이 내려갔다 올라온(데드리프트는 올라갔다 내려온) 움직임을 한 번으로 셌어요.',
 rom:'반복마다 원판 중심이 위아래로 움직인 거리의 평균이에요. 입력한 원판 지름으로 cm로 바꿨어요.',
 speed:'올리는 구간에서 원판이 움직인 평균 속도예요. 같은 무게에서 속도가 줄면 힘든 반복이라는 신호일 수 있어요.',
 tempo:'내림·멈춤·올림에 걸린 평균 시간(초)이에요.',
};
export function ResultScenario({stage,reach,mark,exercise,setExercise}:ScenarioProps){
 const info=DEMO_EXERCISES[exercise],clip=useClip(exercise),player=usePlayer(clip.duration);
 const [kpi,setKpi]=useState<string|null>(null),[skeleton,setSkeleton]=useState(true),[path,setPath]=useState(true),[three,setThree]=useState(false),[position,setPosition]=useState(2);
 const s=summary(clip.reps),spot=locate(clip.reps,player.time),rep=clip.reps[spot.index],cards=useMemo(()=>findings(exercise,clip.reps),[exercise,clip.reps]);
 const go=(index:number,pos:number)=>{player.stop();setPosition(pos);player.seek(positionTime(clip.reps[index],pos));};
 // Keyboard 1–5 like the app, while focus is inside this screen.
 const root=useRef<HTMLDivElement>(null);
 useEffect(()=>{const el=root.current;if(!el)return;const key=(e:KeyboardEvent)=>{if(e.target instanceof HTMLInputElement||e.altKey||e.ctrlKey||e.metaKey)return;const n=Number(e.key);if(n>=1&&n<=5){e.preventDefault();go(spot.index,n-1);reach(Math.max(stage,4));}};el.addEventListener('keydown',key);return()=>el.removeEventListener('keydown',key);});
 const marks=cards.map(c=>({no:c.no,time:positionTime(clip.reps[c.rep],c.position)}));
 return <div className="tour-app-body" ref={root}>
  <AppHead title={`${info.name} 분석 결과`} sub={`${clip.real?(clip.overlay?.load_kg?`${clip.overlay.load_kg}kg`:'무게 미입력'):`${info.load}kg`} · 원판 ${clip.overlay?.plate_mm??450}mm · ${clip.real?'오프라인판 분석 결과':'예시 수치'}`} right={<ExerciseChips value={exercise} onChange={e=>{setExercise(e);player.stop();player.seek(0);}} className="tour-seg-sm"/>}/>
  <div className={`tour-kpis${mark(0)}`}>
   <Kpi label="원판으로 센 횟수" value={s.count} unit="회" active={kpi==='count'} onClick={()=>{setKpi('count');reach(1);}}/>
   <Kpi label="평균 이동 거리" value={s.rom} unit="cm" active={kpi==='rom'} onClick={()=>{setKpi('rom');reach(1);}}/>
   <Kpi label="평균 올리는 속도" value={s.speed} unit="m/s" note={s.loss>0?`마지막 반복 ${s.loss}% 느림`:undefined} warn active={kpi==='speed'} onClick={()=>{setKpi('speed');reach(1);}}/>
   <Kpi label="템포 내림·멈춤·올림" value={`${s.down}·${s.pause}·${s.up}`} unit="초" active={kpi==='tempo'} onClick={()=>{setKpi('tempo');reach(1);}}/>
  </div>
  {kpi&&<p className="tour-explain" role="status">{KPI_HELP[kpi]}</p>}
  <div className="tour-result">
   <div className="tour-result-main">
    <ClipStage clip={clip} time={player.time} playing={player.playing} onTime={player.report} onEnd={player.stop} skeleton={skeleton} path={path} label={`${info.name} 결과 영상`}>
     <span className="tour-chip">{rep.n}회 · {phaseName(exercise,spot.phase)}</span>
    </ClipStage>
    <div className={`tour-transport${mark(1)}`}><PlayButton playing={player.playing} onClick={player.toggle}/><Timeline clip={clip} time={player.time} marks={marks} onSeek={t=>{player.seek(t);reach(Math.max(stage,2));}}/><span className="tour-time">{fmt(player.time)}</span></div>
    <div className="tour-legend" aria-hidden="true"><span className="a">내림</span><span className="p">멈춤</span><span className="b">올림</span><span className="m">찾은 점</span></div>
    <div className={`tour-reptabs${mark(2)}`} role="group" aria-label="반복 선택">{clip.reps.map((r,i)=><button key={r.n} type="button" aria-pressed={spot.index===i} onClick={()=>{go(i,position);reach(Math.max(stage,3));}}><strong>{r.n}회</strong><span>{r.speed}m/s</span><i style={{height:`${Math.round(100*r.up/Math.max(...clip.reps.map(x=>x.up)))}%`}}/></button>)}</div>
    <div className={`tour-positions${mark(3)}`} role="group" aria-label="포지션 1–5">{info.positions.map((p,i)=><button key={p} type="button" aria-pressed={position===i&&!player.playing} onClick={()=>{go(spot.index,i);reach(Math.max(stage,4));}}><b>{i+1}</b>{p}</button>)}</div>
   </div>
   <aside className="tour-rail">
    <section className={`tour-rail-card${mark(4)}`}><h5>골격 설정</h5>
     {[['골격',skeleton,setSkeleton],['원판 경로',path,setPath],['3D 보기',three,setThree]].map(([label,on,set])=><label key={label as string} className="tour-switch"><span>{label as string}</span><input type="checkbox" role="switch" checked={on as boolean} onChange={e=>{(set as (v:boolean)=>void)(e.target.checked);reach(Math.max(stage,5));}}/><i aria-hidden="true"/></label>)}
     {three&&<div className="tour-3d">{clip.overlay?<RealPose3D overlay={clip.overlay} time={player.time} exercise={exercise}/>:<><PoseDiagram exercise={exercise} progress={spot.progress} threeD label="설명용 3D 도식"/><span>설명용 3D 도식</span></>}</div>}
    </section>
    <section className={`tour-rail-card${mark(5)}`}><h5>세트에서 찾은 점</h5>
     <ol className="tour-findings">{cards.map(c=><li key={c.no}><b>{c.no}</b><div><strong>{c.title}</strong><p>{c.text}</p><button type="button" className="tour-link" onClick={()=>{go(c.rep,c.position);reach(Math.max(stage,6));}}>이 장면 보기 <ChevronRight size={14}/></button></div></li>)}</ol>
    </section>
   </aside>
  </div>
  <details className="tour-table-wrap"><summary>회차별 기록 표</summary>
   <table className="tour-table"><thead><tr><th scope="col">회</th><th scope="col">이동</th><th scope="col">내림</th><th scope="col">멈춤</th><th scope="col">올림</th><th scope="col">속도</th><th scope="col">간이 파워</th></tr></thead>
    <tbody>{clip.reps.map((r,i)=><tr key={r.n} aria-selected={spot.index===i} onClick={()=>go(i,position)}><th scope="row">{r.n}</th><td>{r.rom}cm</td><td>{r.down}초</td><td>{r.pause}초</td><td>{r.up}초</td><td>{r.speed}m/s</td><td>{clip.real?(clip.overlay?.load_kg?`${simplePower(clip.overlay.load_kg,r.speed)}W`:'—'): `${simplePower(info.load,r.speed)}W`}</td></tr>)}</tbody></table>
  </details>
 </div>;
}

/* ---------- 03 기준 비교 ---------- */
export function CompareScenario({stage,reach,mark,exercise,setExercise}:ScenarioProps){
 const info=DEMO_EXERCISES[exercise],me=useClip(exercise),ref=useClip(exercise,'reference');
 const [choice,setChoice]=useState<string|null>(null),[myRep,setMyRep]=useState(4),[refRep,setRefRep]=useState(0),[sync,setSync]=useState(false),[overlay,setOverlay]=useState(false);
 const [progress,setProgress]=useState(50),[playing,setPlaying]=useState(false),[column,setColumn]=useState(2);
 useEffect(()=>{setMyRep(r=>Math.min(r,me.reps.length-1));setRefRep(r=>Math.min(r,ref.reps.length-1));},[me.reps.length,ref.reps.length]);
 // One shared progress (0..100) plays both reps. Without position sync the reference runs on its own clock: shifted by 0.5 s.
 useEffect(()=>{if(!playing)return;let f=0,last=performance.now();const tick=(now:number)=>{const dt=(now-last)/1000;last=now;setProgress(p=>{const n=p+dt*32;if(n>=100){setPlaying(false);return 100;}return n;});f=requestAnimationFrame(tick);};f=requestAnimationFrame(tick);return()=>cancelAnimationFrame(f);},[playing]);
 const mr=me.reps[Math.min(myRep,me.reps.length-1)],rr=ref.reps[Math.min(refRep,ref.reps.length-1)];
 const myTime=progressTime(mr,progress);
 const refTime=sync?progressTime(rr,progress):Math.min(rr.end+.6,rr.start+(myTime-mr.start)*.82+.5);
 const myPhase=phaseName(exercise,locate(me.reps,myTime).phase),refPhase=phaseName(exercise,locate(ref.reps,refTime).phase);
 const realPair=!!me.overlay&&!!ref.overlay;
 const rows=realPair?realCompareRows(me.overlay!,ref.overlay!,mr,rr):COMPARE_ROWS[exercise];
 const choices=me.real?[{id:'coach',title:ref.sameSource?'같은 영상의 다른 반복':'공개 기준 영상',detail:ref.sameSource?'한 세트의 서로 다른 반복을 비교해요':'미리 분석한 기준 영상과 비교해요',badge:'실제 영상'}]:REFERENCE_CHOICES;
 const chosen=stage>=1||choice!==null;
 return <div className="tour-app-body">
  <AppHead title="기준 영상과 비교" sub={`${info.name} · ${ref.sameSource?'같은 영상의 반복 비교':'기준 영상 비교'} · ${mr.n}회 / ${rr.n}회`} right={<ExerciseChips value={exercise} onChange={e=>{setExercise(e);setPlaying(false);}} className="tour-seg-sm"/>}/>
  <div className={`tour-ref-choices${mark(0)}`} role="group" aria-label="비교할 영상">{choices.map(c=><button key={c.id} type="button" aria-pressed={(choice??(stage>=1?'coach':null))===c.id} onClick={()=>{setChoice(c.id);reach(1);}}><span className="tour-badge">{c.badge}</span><strong>{c.title}</strong><small>{c.detail}</small></button>)}</div>
  {chosen&&<>
   <div className={`tour-rep-pick${mark(1)}`}>
    <label>내 반복<select value={myRep} onChange={e=>{setMyRep(Number(e.target.value));reach(Math.max(stage,2));}}>{me.reps.map((r,i)=><option key={r.n} value={i}>{r.n}회 · {r.speed}m/s</option>)}</select></label>
    <label>기준 반복<select value={refRep} onChange={e=>{setRefRep(Number(e.target.value));reach(Math.max(stage,2));}}>{ref.reps.map((r,i)=><option key={r.n} value={i}>{r.n}회 · {r.speed}m/s</option>)}</select></label>
    <label className={`tour-switch wide${mark(2)}`}><span>포지션 맞춤<small>{sync?(mr.knots&&rr.knots?'같은 상대 원판 높이로 맞춰 재생 중':'반복 단계에 맞춰 재생 중'):'꺼짐 · 각자 시간대로 재생'}</small></span><input type="checkbox" role="switch" checked={sync} onChange={e=>{setSync(e.target.checked);if(e.target.checked)reach(Math.max(stage,3));}}/><i aria-hidden="true"/></label>
   </div>
   <div className="tour-pair">
    {overlay?<figure className="clip-stage tour-overlay-stage" aria-label="겹쳐 보기">{realPair?<RealPoseCompare left={me.overlay!} right={ref.overlay!} leftTime={myTime} rightTime={refTime}/>:<PoseDiagram exercise={exercise} progress={locate(me.reps,myTime).progress} ghost={locate(ref.reps,refTime).progress} label="겹쳐 보기 도식" variant={6}/>}<span className="tour-chip">흰색 내 골격 · <em className="ref">주황 기준</em></span></figure>
    :<><ClipStage clip={me} time={myTime} playing={false} label="내 영상" variant={6}><span className="tour-chip">{ref.sameSource?'선택 반복':'내 영상'} · {mr.n}회 · {myPhase}</span></ClipStage>
     <ClipStage clip={ref} kind="reference" time={refTime} playing={false} label="기준 영상"><span className={`tour-chip${myPhase!==refPhase?' warn':''}`}>{ref.sameSource?'비교 반복':'기준'} · {rr.n}회 · {refPhase}</span></ClipStage></>}
   </div>
   <div className="tour-transport"><PlayButton playing={playing} onClick={()=>{if(progress>=100)setProgress(0);setPlaying(v=>!v);}}/><label className="tour-range"><span>반복 진행 {Math.round(progress)}%</span><input type="range" min={0} max={100} value={Math.round(progress)} onChange={e=>{setPlaying(false);setProgress(Number(e.target.value));}} aria-label="두 반복의 진행 위치"/></label>
    <label className={`tour-switch${mark(4)}`}><span>겹쳐 보기</span><input type="checkbox" role="switch" checked={overlay} onChange={e=>{setOverlay(e.target.checked);if(e.target.checked)reach(Math.max(stage,5));}}/><i aria-hidden="true"/></label></div>
   {!sync&&<p className="tour-hint">포지션 맞춤이 꺼져 있으면 두 영상의 속도가 달라 같은 순간이 어긋나요. 위 단계 이름을 비교해 보세요.</p>}
   <div className={`tour-table-scroll${mark(3)}`}><table className="tour-table tour-compare-table"><caption>포지션별 관찰값 · 큰 숫자 내 값, 작은 숫자 기준 · {realPair?'실제 2D 관절에서 계산 · 미검출은 —':'예시 수치'}</caption>
    <thead><tr><th scope="col">항목</th>{info.positions.map((p,i)=><th key={p} scope="col"><button type="button" aria-pressed={column===i} onClick={()=>{setColumn(i);setPlaying(false);setSync(true);setProgress([0,25,50,75,100][i]);reach(Math.max(stage,4));}}>{i+1} {p}</button></th>)}</tr></thead>
    <tbody>{rows.map(r=><tr key={r.label}><th scope="row">{r.label}</th>{r.me.map((v,i)=>{const reference=r.ref[i],d=v!==null&&reference!==null?v-reference:null,big=d!==null&&r.unit==='°'&&Math.abs(d)>=5;return <td key={i} data-col={column===i||undefined} data-diff={big||undefined}><strong>{v===null?'—':`${v}${r.unit}`}</strong><small>{reference??'—'}</small>{big&&d!==null&&<em>{d>0?'+':''}{d}{r.unit}</em>}</td>;})}</tr>)}</tbody></table></div>
  </>}
 </div>;
}

/* ---------- 04 실시간 웹캠 ---------- */
export function LiveScenario({stage,reach,mark,exercise,setExercise,open}:ScenarioProps){
 const info=DEMO_EXERCISES[exercise],clip=useClip(exercise),player=usePlayer(clip.duration);
 const [device,setDevice]=useState('builtin'),[mode,setMode]=useState<'solo'|'follow'>('solo'),[voice,setVoice]=useState(false),[check,setCheck]=useState(0),[spoken,setSpoken]=useState(''),[started,setStarted]=useState(false);
 const on=stage>=1,ended=stage>=4,checking=started&&!ended&&check<1,counting=started&&!ended&&check>=1;
 // Coach jumped ahead: behave as if the check already passed. Jumped back: start over.
 useEffect(()=>{if(stage===3&&!started){setStarted(true);setCheck(1);}if(stage<=2&&started&&check>=1){setStarted(false);setCheck(0);player.stop();player.seek(0);}},[stage]);// eslint-disable-line react-hooks/exhaustive-deps
 // Camera-angle check: hold the start pose ~1 s (shown slower so it can be read).
 useEffect(()=>{if(!checking)return;const t=setInterval(()=>setCheck(c=>Math.min(1,c+.05)),80);return()=>clearInterval(t);},[checking]);
 useEffect(()=>{if(started&&check>=1&&stage===2)reach(3);},[started,check,stage,reach]);
 useEffect(()=>{if(counting&&!player.playing&&player.time<.01)player.setPlaying(true);},[counting,player]);
 const count=clip.reps.filter(r=>r.end<=player.time).length,spot=locate(clip.reps,player.time);
 const lastCount=useRef(0);
 useEffect(()=>{const prev=lastCount.current;lastCount.current=count;if(!counting||!voice||count<=prev)return;const text=`${count}회`;setSpoken(text);
  try{const u=new SpeechSynthesisUtterance(text);u.lang='ko-KR';window.speechSynthesis?.speak(u);}catch{/* voice is optional */}},[count,counting,voice]);
 const issue=check<.35?(exercise==='squat'?'시작 자세를 잠깐 유지해 주세요':'몸의 옆면이 보이게 서 주세요'):check<.7?'관절을 확인하고 있어요':'거의 다 됐어요';
 return <div className="tour-app-body">
  <AppHead title="실시간 웹캠" sub="실제 녹화 영상을 재생하는 웹캠 화면 체험이에요. 카메라는 켜지지 않아요."/>
  <div className="tour-live">
   <div className="tour-live-cam">
    {!on?<div className={`tour-cam-off${mark(0)}`}><Camera size={34}/><strong>카메라가 꺼져 있어요</strong><span>체험에서는 실제 카메라를 켜지 않고 예시 화면을 보여 드려요.</span><button type="button" className="tour-cta" onClick={()=>reach(1)}><Camera size={18}/>카메라 켜기</button></div>
    :<ClipStage clip={clip} time={player.time} playing={player.playing} onTime={player.report} onEnd={()=>{player.stop();reach(4);}} label="웹캠 화면 예시" skeleton={started||ended} path={false}>
     <span className="tour-chip rec">{started&&!ended?<><i/>분석 중 · {fmt(player.time)} / 1:00</>:'미리보기'}</span>
     {checking&&<div className="tour-check" role="status"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="16"/><circle cx="20" cy="20" r="16" style={{strokeDasharray:`${100*check} 100`}} pathLength={100}/></svg><span>{issue}</span></div>}
     {counting&&<div className="tour-live-count"><strong>{count}</strong><span>회 · {phaseName(exercise,spot.phase)}</span></div>}
     {counting&&voice&&spoken&&<span className="tour-voice" key={spoken}><Mic size={14}/>“{spoken}”</span>}
    </ClipStage>}
   </div>
   <div className="tour-live-panel">
    <label className="tour-select">카메라 장치<select value={device} onChange={e=>setDevice(e.target.value)} disabled={!on||stage>=3}><option value="builtin">내장 웹캠 (예시)</option><option value="phone">DroidCam · 휴대폰 (예시)</option></select></label>
    <div className={`tour-field${mark(1)}`}><Seg label="분석 방식" value={mode} onChange={v=>{setMode(v);if(on)reach(Math.max(stage,2));}} options={[{id:'solo',label:'혼자 운동'},{id:'follow',label:'영상 따라하기'}]}/>
     <ExerciseChips value={exercise} onChange={e=>{setExercise(e);if(on)reach(Math.max(stage,2));}}/>
     {mode==='follow'&&<p className="tour-hint">기준 영상을 고르면 3-2-1 뒤 함께 재생되고, 기준과의 각도 차이를 옆에 보여 줘요.</p>}</div>
    <label className="tour-switch"><span>음성 피드백<small>{voice?'반복 횟수를 읽어 줘요':'꺼짐'}</small></span><input type="checkbox" role="switch" checked={voice} onChange={e=>setVoice(e.target.checked)}/><i aria-hidden="true"/></label>
    {!started&&!ended&&<button type="button" className={`tour-cta${mark(2)}`} disabled={!on} onClick={()=>{setCheck(0);player.seek(0);setStarted(true);reach(Math.max(stage,2));}}><Play size={18}/>{mode==='follow'?'따라하기 시작':'분석 시작'}</button>}
    {started&&!ended&&<button type="button" className="tour-cta danger" disabled={!counting} onClick={()=>{player.stop();reach(4);}}><Square size={16}/>운동 종료</button>}
    {ended&&<div className={`tour-save${mark(4)}`}><div className="tour-kpis two"><Kpi label="반복 횟수" value={count||clip.reps.length} unit="회"/><Kpi label="운동 시간" value={fmt(Math.max(player.time,1))}/></div>
     {stage>=5?<><p className="tour-ok"><Check size={15}/>운동 기록에 저장했어요</p><button type="button" className="tour-cta" onClick={()=>open('result')}>결과 화면 보기<ChevronRight size={18}/></button></>
     :<button type="button" className="tour-cta" onClick={()=>reach(5)}>운동 기록 저장</button>}</div>}
    <p className="tour-hint">{info.name}은 {exercise==='squat'?'정면이나 측면':'측면'}에서 전신이 보이게 카메라를 두세요.{voice?' 음성은 이 브라우저의 읽기 기능을 써요.':''}</p>
   </div>
  </div>
 </div>;
}

/* ---------- 05 운동 기록 ---------- */
type SetRow={kg:number;reps:number;sec:number};
export function RecordsScenario({stage,reach,mark,exercise,setExercise}:ScenarioProps){
 const info=DEMO_EXERCISES[exercise];
 const [kg,setKg]=useState<number>(info.load),[reps,setReps]=useState(5),[sets,setSets]=useState<SetRow[]>(()=>stage>=3?[{kg:info.load,reps:5,sec:41},{kg:info.load,reps:5,sec:44},{kg:info.load,reps:5,sec:47}]:[]),[running,setRunning]=useState<number|null>(null),[restFrom,setRestFrom]=useState<number|null>(null),[now,setNow]=useState(0);
 const [hold,setHold]=useState(0),[saved,setSaved]=useState(stage>=5),[day,setDay]=useState(DEMO_TODAY);
 useEffect(()=>{setKg(DEMO_EXERCISES[exercise].load);},[exercise]);
 useEffect(()=>{if(running===null&&restFrom===null)return;const t=setInterval(()=>setNow(Date.now()),250);return()=>clearInterval(t);},[running,restFrom]);
 // Hold-to-finish: 1.5 s of continuous press, cancelled on release.
 const holdTimer=useRef<number|null>(null);
 const startHold=()=>{if(holdTimer.current!==null||!sets.length)return;const t0=performance.now();const tick=()=>{const p=Math.min(1,(performance.now()-t0)/1500);setHold(p);if(p>=1){holdTimer.current=null;setRestFrom(null);reach(Math.max(stage,4));return;}holdTimer.current=requestAnimationFrame(tick);};holdTimer.current=requestAnimationFrame(tick);};
 const stopHold=()=>{if(holdTimer.current!==null){cancelAnimationFrame(holdTimer.current);holdTimer.current=null;}setHold(h=>h>=1?1:0);};
 useEffect(()=>()=>{if(holdTimer.current!==null)cancelAnimationFrame(holdTimer.current);},[]);
 const sec=(from:number|null)=>from===null?0:Math.max(0,Math.floor((now-from)/1000));
 const total=sets.reduce((a,s)=>a+s.kg*s.reps,0),finished=stage>=4;
 const log=saved&&sets.length?[...DEMO_LOG,{day:DEMO_TODAY,exercise,kg:sets[0].kg,reps:sets[0].reps,sets:sets.length}]:DEMO_LOG;
 const dayEntries=log.filter(e=>e.day===day);
 return <div className="tour-app-body">
  <AppHead title="운동 기록" sub="세트를 시작하고 끝낼 때 버튼만 누르면 기록돼요."/>
  <div className="tour-records">
   <div className="tour-workout">
    {!finished?<>
     <div className={`tour-field${mark(0)}`}><ExerciseChips value={exercise} onChange={e=>{setExercise(e);reach(Math.max(stage,1));}}/>
      <div className="tour-steppers"><Stepper label="무게" value={kg} unit="kg" step={2.5} min={20} max={300} onChange={v=>{setKg(v);reach(Math.max(stage,1));}}/><Stepper label="횟수" value={reps} unit="회" step={1} min={1} max={30} onChange={v=>{setReps(v);reach(Math.max(stage,1));}}/></div></div>
     <div className="tour-set-status" aria-live="polite">{running!==null?<><span className="tour-badge live">세트 진행 중</span><strong>{fmt(sec(running)).replace(/\.\d$/,'')}</strong></>:restFrom!==null?<><span className="tour-badge">휴식</span><strong>{fmt(sec(restFrom)).replace(/\.\d$/,'')}</strong></>:<><span className="tour-badge">{sets.length+1}세트 준비</span><strong>{kg}kg × {reps}회</strong></>}</div>
     {running===null?<button type="button" className={`tour-cta${mark(1)}`} onClick={()=>{setRunning(Date.now());setRestFrom(null);setNow(Date.now());reach(Math.max(stage,2));}}><Play size={18}/>{sets.length+1}세트 시작</button>
     :<button type="button" className={`tour-cta dark${mark(2)}`} onClick={()=>{setSets(s=>[...s,{kg,reps,sec:Math.max(18,sec(running))}]);setRunning(null);setRestFrom(Date.now());reach(Math.max(stage,3));}}><Square size={16}/>세트 중단 · 기록하기</button>}
     <button type="button" className={`tour-hold${mark(3)}`} data-holding={hold>0||undefined} disabled={!sets.length||running!==null} style={{'--hold':hold} as CSSProperties}
      onPointerDown={startHold} onPointerUp={stopHold} onPointerLeave={stopHold} onPointerCancel={stopHold}
      onKeyDown={e=>{if((e.key===' '||e.key==='Enter')&&!e.repeat){e.preventDefault();startHold();}}} onKeyUp={e=>{if(e.key===' '||e.key==='Enter')stopHold();}}
      aria-label="운동 끝 · 1.5초간 누르기"><span>{hold>0&&hold<1?'계속 누르고 있어요…':'운동 끝 · 1.5초간 누르기'}</span></button>
    </>:<div className={`tour-summary${mark(4)}`}><span className="tour-badge">오늘의 운동</span><h5>{info.name} {sets.length}세트</h5>
     <div className="tour-kpis two"><Kpi label="총 볼륨" value={Math.round(total).toLocaleString()} unit="kg"/><Kpi label="추정 1RM" value={estimate1rm(Math.max(...sets.map(s=>s.kg),kg),reps)} unit="kg"/></div>
     {saved?<p className="tour-ok"><Check size={15}/>11월 {DEMO_TODAY}일에 저장했어요. 달력에서 확인해 보세요.</p>:<button type="button" className="tour-cta" onClick={()=>{setSaved(true);setDay(DEMO_TODAY);}}>기록 저장</button>}
     <button type="button" className="tour-link" onClick={()=>{setSets([]);setSaved(false);setHold(0);reach(0);}}><RotateCcw size={14}/>다시 해 보기</button></div>}
    {sets.length>0&&<table className="tour-table"><thead><tr><th scope="col">세트</th><th scope="col">무게</th><th scope="col">횟수</th><th scope="col">시간</th></tr></thead><tbody>{sets.map((s,i)=><tr key={i}><th scope="row">{i+1}</th><td>{s.kg}kg</td><td>{s.reps}회</td><td>{s.sec}초</td></tr>)}</tbody></table>}
   </div>
   <MonthCalendar log={log} day={day} onPick={d=>{setDay(d);if(saved)reach(Math.max(stage,5));}} highlight={saved?DEMO_TODAY:null} className={mark(4)}>
    <div className="tour-day"><strong>11월 {day}일</strong>{dayEntries.length?dayEntries.map((e,i)=><div key={i} className="tour-entry"><span>{DEMO_EXERCISES[e.exercise].name}</span><em>{e.kg}kg × {e.reps}회 × {e.sets}세트</em><small>{volumeOf(e).toLocaleString()}kg</small></div>):<p className="tour-hint">기록이 없는 날이에요.</p>}</div>
   </MonthCalendar>
  </div>
 </div>;
}
function MonthCalendar({log,day,onPick,highlight,className='',children}:{log:typeof DEMO_LOG;day:number;onPick:(d:number)=>void;highlight:number|null;className?:string;children?:ReactNode}){
 // November 2026 starts on Sunday.
 const days=new Set(log.map(e=>e.day));
 return <div className={`tour-calendar${className}`}><div className="tour-cal-head"><strong>2026년 11월</strong><span>운동한 날 {days.size}일</span></div>
  <div className="tour-cal-grid">{['일','월','화','수','목','금','토'].map(d=><span key={d} aria-hidden="true">{d}</span>)}
   {Array.from({length:30},(_,i)=>i+1).map(d=><button key={d} type="button" aria-pressed={day===d} data-today={d===DEMO_TODAY||undefined} data-new={highlight===d||undefined} aria-label={`11월 ${d}일${days.has(d)?' · 운동 기록 있음':''}`} onClick={()=>onPick(d)}><span>{d}</span>{days.has(d)&&<i aria-hidden="true"/>}</button>)}</div>
  {children}</div>;
}

/* ---------- 06 통계 ---------- */
export function StatsScenario({stage,reach,mark,open}:ScenarioProps){
 const [period,setPeriod]=useState<'4'|'12'>('4'),[metric,setMetric]=useState<'volume'|'rm'|'days'>('volume'),[view,setView]=useState<'chart'|'table'>('chart'),[day,setDay]=useState<number|null>(null);
 const all=weeklySeries(),n=period==='4'?4:12;
 const weeks=all.volume.slice(-n),rmWeeks=all.rm.slice(-n),dayWeeks=all.days.slice(-n);
 const best=DEMO_LOG.filter(e=>e.exercise==='squat').reduce((a,e)=>estimate1rm(e.kg,e.reps)>estimate1rm(a.kg,a.reps)?e:a);
 const rm=estimate1rm(best.kg,best.reps);
 const series=metric==='volume'?weeks:metric==='rm'?rmWeeks:dayWeeks,unit=metric==='days'?'일':'kg';
 const max=Math.max(...series),floor=metric==='rm'?Math.min(...series)-8:0;
 const vol=new Map<number,number>();DEMO_LOG.forEach(e=>vol.set(e.day,(vol.get(e.day)??0)+volumeOf(e)));
 const vmax=Math.max(...vol.values());
 const picked=day===null?[]:DEMO_LOG.filter(e=>e.day===day);
 return <div className="tour-app-body">
  <AppHead title="통계" sub="기록으로 보는 나의 변화" right={<Seg className={`tour-seg-sm${mark(0)}`} label="기간" value={period} onChange={v=>{setPeriod(v);reach(Math.max(stage,1));}} options={[{id:'4',label:'4주'},{id:'12',label:'12주'}]}/>}/>
  <div className={`tour-kpis${mark(1)}`}>
   <Kpi label="이번 주 볼륨" value={weeks.at(-1)!.toLocaleString()} unit="kg" note="11월 22일부터 · 진행 중" active={metric==='volume'} onClick={()=>{setMetric('volume');reach(Math.max(stage,2));}}/>
   <Kpi label="추정 1RM · 스쿼트" value={rm} unit="kg" note={`${best.kg}kg × ${best.reps}회 기준`} active={metric==='rm'} onClick={()=>{setMetric('rm');reach(Math.max(stage,2));}}/>
   <Kpi label="운동한 날" value={dayWeeks.reduce((a,b)=>a+b,0)} unit="일" note={`${n}주 동안`} active={metric==='days'} onClick={()=>{setMetric('days');reach(Math.max(stage,2));}}/>
   <Kpi label="기간 총 볼륨" value={weeks.reduce((a,b)=>a+b,0).toLocaleString()} unit="kg" note={`${n}주 합계`}/>
  </div>
  <div className="tour-stats">
   <section className={`tour-chart-card${mark(2)}`}><div className="tour-chart-head"><h5>{metric==='volume'?'주간 볼륨':metric==='rm'?'스쿼트 추정 1RM':'주별 운동한 날'}</h5><Seg className="tour-seg-sm" label="보기 방식" value={view} onChange={v=>{setView(v);reach(Math.max(stage,3));}} options={[{id:'chart',label:'그래프'},{id:'table',label:'표'}]}/></div>
    {view==='chart'?<div className="tour-bars" role="img" aria-label={`${series.map((v,i)=>`${weekLabel(i,series.length)} ${v}${unit}`).join(', ')}`}>{series.map((v,i)=><div key={i} data-last={i===series.length-1||undefined}><span>{v.toLocaleString()}</span><i style={{height:`${Math.max(6,Math.round(100*(v-floor)/Math.max(1,max-floor)))}%`}}/><small>{weekLabel(i,series.length)}</small></div>)}</div>
    :<table className="tour-table"><thead><tr><th scope="col">주</th><th scope="col">값</th></tr></thead><tbody>{series.map((v,i)=><tr key={i}><th scope="row">{weekLabel(i,series.length)}</th><td>{v.toLocaleString()}{unit}</td></tr>)}</tbody></table>}
   </section>
   <section className={`tour-heat${mark(3)}`}><h5>11월 운동 히트맵</h5>
    <div className="tour-heat-grid">{Array.from({length:30},(_,i)=>i+1).map(d=>{const v=vol.get(d)??0,lvl=v?Math.ceil(4*v/vmax):0;return <button key={d} type="button" data-level={lvl} aria-pressed={day===d} aria-label={`11월 ${d}일${v?` · 볼륨 ${v.toLocaleString()}kg`:' · 기록 없음'}`} onClick={()=>{setDay(d);if(v)reach(Math.max(stage,4));}}>{d}</button>;})}</div>
    {day!==null&&<div className="tour-day"><strong>11월 {day}일</strong>{picked.length?<>{picked.map((e,i)=><div key={i} className="tour-entry"><span>{DEMO_EXERCISES[e.exercise].name}</span><em>{e.kg}kg × {e.reps}회 × {e.sets}세트</em></div>)}<button type="button" className="tour-link" onClick={()=>open('records')}>기록 보기<ChevronRight size={14}/></button></>:<p className="tour-hint">운동하지 않은 날이에요.</p>}</div>}
   </section>
  </div>
 </div>;
}
