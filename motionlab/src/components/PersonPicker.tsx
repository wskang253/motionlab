'use client';
import {useId,useRef,useState,type KeyboardEvent} from 'react';
import {Loader2,Play,TriangleAlert,UserRoundSearch} from 'lucide-react';
import {api} from '../lib/client';
import {boxPercent,boxSide,candidateLabel} from '../lib/selection';
import type {PersonSelection} from '../lib/types';

/** needs_selection: several comparable people appear early in the uploaded video, so the owner picks the exerciser before the analysis
 * starts. The paused frame sits in a box with the video's aspect ratio so the server's normalised boxes map 1:1; the drawn boxes are
 * aria-hidden duplicates of the radio buttons. POST .../target, then onChosen() reloads the record (status becomes queued;
 * onChosen(true) after a 409: the record is no longer waiting, so the caller reloads without assuming queued). */
export function PersonPicker({kind,id,videoUrl,selection,onChosen,onCancel,cancelLabel='분석 취소',compact=false}:{kind:'session'|'reference';id:string;videoUrl:string;selection:PersonSelection|null;onChosen:(stale?:boolean)=>void;onCancel?:()=>void;cancelLabel?:string;compact?:boolean}){
 const candidates=selection?.candidates??[],heading=useId();
 const [picked,setChosen]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[videoFailed,setVideoFailed]=useState(false);
 const radios=useRef<(HTMLButtonElement|null)[]>([]),chosen=picked<candidates.length?picked:0;// a new selection with fewer people falls back to 1
 const sized=!!selection&&selection.width>0&&selection.height>0,ratio=sized?selection!.width/selection!.height:16/9,time=Number.isFinite(selection?.time)?selection!.time:0;
 const pick=(i:number)=>{if(!busy&&candidates[i])setChosen(i);};
 function onKey(e:KeyboardEvent<HTMLDivElement>){const step=e.key==='ArrowDown'||e.key==='ArrowRight'?1:e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:0;if(!step||!candidates.length)return;e.preventDefault();const next=(chosen+step+candidates.length)%candidates.length;pick(next);radios.current[next]?.focus();}
 async function submit(){if(busy||!candidates[chosen])return;setBusy(true);setError('');
  try{await api(`/${kind==='session'?'sessions':'references'}/${id}/target`,{method:'POST',body:JSON.stringify({candidate:chosen})});onChosen();}
  // 409: no longer waiting for a choice (chosen elsewhere or cancelled) — reload to show the real state.
  catch(e){if((e as {status?:number}).status===409){onChosen(true);return;}setError((e as Error).message);}finally{setBusy(false);}}
 const showVideo=!!videoUrl&&!videoFailed,Heading=compact?'h3':'h2';
 // The server offers the person at a detected plate first (preselected as 0); the plate is drawn as a dashed outline.
 const atPlate=!!candidates[0]?.plate_near,plateBox=atPlate&&selection?.plate?boxPercent(selection.plate.box):null;
 return <section className={`person-picker${compact?' compact':' panel'}`} aria-labelledby={heading}>
  <div className="pp-head"><span className="pp-icon" aria-hidden="true"><UserRoundSearch size={compact?17:20}/></span><div><span className="eyebrow">운동자 선택</span><Heading id={heading}>분석할 사람을 골라 주세요</Heading><p>영상 앞부분에 여러 사람이 보여요. 운동하는 사람을 고르면 그 사람만 따라가며 분석해요.</p></div></div>
  {!candidates.length?<div className="notice error" role="alert"><TriangleAlert size={16}/>사람 후보 정보를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.</div>:<div className="pp-body">
   <div className="pp-stage"><div className="pp-frame" style={{aspectRatio:`${sized?selection!.width:16} / ${sized?selection!.height:9}`,maxWidth:`calc(${compact?42:60}vh * ${ratio.toFixed(4)})`}}>
    {showVideo&&<video src={videoUrl} muted playsInline preload="auto" aria-label={`영상 ${time.toFixed(1)}초 장면`} onLoadedMetadata={e=>{const v=e.currentTarget;v.pause();v.currentTime=Math.max(0,Math.min(time,(v.duration||time)-.05));}} onError={()=>setVideoFailed(true)}/>}
    {!showVideo&&<div className="pp-novideo">영상 장면을 불러오지 못했어요. 네모 위치나 아래 버튼으로 골라 주세요.</div>}
    {candidates.map((c,i)=>{const pos=boxPercent(c.box);return pos&&<span key={i} aria-hidden="true" className={`pp-box${i===chosen?' active':''}`} style={{left:`${pos.left}%`,top:`${pos.top}%`,width:`${pos.width}%`,height:`${pos.height}%`}} onClick={()=>pick(i)}><b>{i+1}</b></span>;})}
    {plateBox&&<span aria-hidden="true" className="pp-plate" style={{left:`${plateBox.left}%`,top:`${plateBox.top}%`,width:`${plateBox.width}%`,height:`${plateBox.height}%`}}/>}
   </div></div>
   <div className="pp-side">
    <div className="pp-options" role="radiogroup" aria-labelledby={heading} onKeyDown={onKey}>{candidates.map((c,i)=><button key={i} ref={el=>{radios.current[i]=el;}} type="button" role="radio" aria-checked={i===chosen} tabIndex={i===chosen?0:-1} className={`pp-option${i===chosen?' active':''}`} disabled={busy} onClick={()=>pick(i)}><b aria-hidden="true">{i+1}</b><span><strong>{candidateLabel(i,c)}</strong>{boxSide(c.box)&&<small>{boxSide(c.box)}</small>}</span></button>)}</div>
    <p className="pp-note">네모 칸은 영상 {time.toFixed(1)}초 장면에서 찾은 사람이에요. 고른 사람이 영상 내내 따라가는 기준이 돼요.</p>
    {atPlate&&<p className="pp-note">점선 원은 이 장면에서 찾은 원판이에요. 원판과 가장 가까운 사람을 먼저 골라 두었어요. 운동하는 사람이 아니면 다른 사람을 골라 주세요.</p>}
    {error&&<div className="notice error" role="alert"><TriangleAlert size={16}/>{error}</div>}
    <div className="pp-actions"><button type="button" className="button button-dark" disabled={busy} onClick={submit}>{busy?<Loader2 size={16} className="spin"/>:<Play size={16}/>}{busy?'요청 중':'이 사람으로 분석 시작'}</button>{onCancel&&<button type="button" className="text-button" disabled={busy} onClick={onCancel}>{cancelLabel}</button>}</div>
   </div></div>}
 </section>;
}
