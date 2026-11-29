'use client';
import {Crosshair,Link2,Link2Off,SkipBack,StepBack,StepForward} from 'lucide-react';
import {clock} from './shared';

/** Manual start-point alignment for the time-correction mode, for when automatic DTW/phase matching is impossible (no reps found,
 * e.g. bench press) or looks off. The user stops my video at a moment with the main playback bar, moves the other video on its own
 * to the same moment (unlinking it), then makes those two moments the start point: offset = other time − my time. */
export function ManualAlign({note='',other,linked,mineTime,expertTime,expertDuration,step,repStart,onLink,onSeekExpert,onStepExpert,onAlign}:{note?:string;other:string;linked:boolean;mineTime:number;expertTime:number;expertDuration:number;step:number;repStart:number|null;onLink:(on:boolean)=>void;onSeekExpert:(time:number)=>void;onStepExpert:(direction:-1|1)=>void;onAlign:()=>void}){
 const max=Math.max(expertDuration,.01);
 return <section id="cmp-manual" className="cmp-manual" tabIndex={-1} aria-labelledby="cmp-manual-title">
  <div className="cmp-manual-head"><div><h3 id="cmp-manual-title"><Crosshair size={16} aria-hidden="true"/>시작점 직접 맞추기</h3>
   <p>두 영상을 같은 순간(예: 내려가기 시작)에 각각 멈춘 뒤 시작점으로 맞추세요. 맞춘 뒤에는 그 시간 차이만큼 함께 재생돼요.</p></div>
   {linked?<button type="button" className="cmp-btn" onClick={()=>onLink(false)}><Link2Off size={16} aria-hidden="true"/>{other} 영상 따로 움직이기</button>
    :<button type="button" className="cmp-btn" onClick={()=>onLink(true)}><Link2 size={16} aria-hidden="true"/>다시 연결</button>}</div>
  <ol className="cmp-manual-steps">
   <li><span className="cmp-step-no" aria-hidden="true">1</span><div><strong>내 영상</strong><span className="cmp-step-text">위 재생 줄로 원하는 순간에 멈추세요. 지금 <b className="mine-ink">{clock(mineTime)}</b></span></div></li>
   <li><span className="cmp-step-no" aria-hidden="true">2</span><div><strong>{other} 영상</strong><span className="cmp-step-text">{linked?'따로 움직이면 내 영상과의 연결이 잠시 풀려요.':`연결이 풀려 있어요. 지금 ${clock(expertTime)}`}</span>
    <div className="cmp-manual-controls">
     <button type="button" className="cmp-icon" aria-label={`${other} 영상 한 프레임 뒤로`} onClick={()=>onStepExpert(-1)}><StepBack size={17}/></button>
     <button type="button" className="cmp-icon" aria-label={`${other} 영상 한 프레임 앞으로`} onClick={()=>onStepExpert(1)}><StepForward size={17}/></button>
     <input type="range" aria-label={`${other} 영상 위치`} aria-valuetext={`${clock(expertTime)} / ${clock(expertDuration)}`} min={0} max={max} step={Math.max(.02,Math.min(step,.1))} value={Math.min(expertTime,max)} onChange={e=>onSeekExpert(Number(e.target.value))}/>
     <span className="cmp-clock">{clock(expertTime)}</span>
     {repStart!==null&&<button type="button" className="cmp-link" onClick={()=>onSeekExpert(repStart)}><SkipBack size={14} aria-hidden="true"/>고른 반복 시작으로</button>}
    </div></div></li>
   <li><span className="cmp-step-no" aria-hidden="true">3</span><div><strong>맞추기</strong><span className="cmp-step-text">지금 두 화면의 순간을 같은 시작점으로 정해요.</span>
    <button type="button" className="cmp-btn primary" onClick={onAlign}><Crosshair size={16} aria-hidden="true"/>이 두 순간을 시작점으로 맞추기</button><p className="cmp-align-note" role="status">{note}</p></div></li>
  </ol>
 </section>;
}
