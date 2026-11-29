'use client';
import {useMemo} from 'react';
import {Pause,Play,StepBack,StepForward} from 'lucide-react';
import {mergePhases} from '../../lib/dtw';
import type {Repetition} from '../../lib/types';
import {clock,type Range} from './shared';

const SPEEDS=[.25,.5,1];
/** Play, one-analysed-frame steps, a scrubber coloured by repetition phases, clock and speed. `single` labels it for one video
 * (result page player) instead of the two-video comparison. */
export function PlaybackBar({playing,disabled,time,duration,speed,reps,loopRange,onToggle,onStep,onSpeed,onSeek,single=false,speeds=SPEEDS,unlinked=false}:{playing:boolean;disabled:boolean;time:number;duration:number;speed:number;reps:Repetition[];loopRange:Range|null;onToggle:()=>void;onStep:(direction:-1|1)=>void;onSpeed:(speed:number)=>void;onSeek:(time:number)=>void;single?:boolean;speeds?:number[];unlinked?:boolean}){
 const max=Math.max(duration,.01),pct=(t:number)=>`${Math.max(0,Math.min(100,t/max*100))}%`;
 const segments=useMemo(()=>reps.map((rep,i)=>({key:`rep-${i}`,name:'repetition',start:rep.start,end:rep.end})),[reps]);
 return <div className="cmp-playback">
  <button type="button" className="cmp-btn cmp-play" disabled={disabled} onClick={onToggle} aria-label={unlinked?(playing?'내 영상 일시정지':'내 영상만 재생 (비교 영상 연결 풀림)'):playing?(single?'일시정지':'두 영상 일시정지'):(single?'재생':'두 영상 함께 재생')}>{playing?<Pause size={17}/>:<Play size={17}/>}<span>{playing?'일시정지':single?'재생':unlinked?'내 영상 재생':'함께 재생'}</span></button>
  <button type="button" className="cmp-icon" disabled={disabled} onClick={()=>onStep(-1)} aria-label="한 프레임 뒤로"><StepBack size={17}/></button>
  <button type="button" className="cmp-icon" disabled={disabled} onClick={()=>onStep(1)} aria-label="한 프레임 앞으로"><StepForward size={17}/></button>
  <div className="cmp-scrub"><div className="cmp-scrub-track" aria-hidden="true">{segments.map(s=><i key={s.key} className={`seg-${s.name}`} style={{left:pct(s.start),width:`calc(${pct(s.end)} - ${pct(s.start)})`}}/>)}{loopRange&&<b style={{left:pct(loopRange.start),width:`calc(${pct(loopRange.end)} - ${pct(loopRange.start)})`}}/>}</div>
   <input aria-label={single?'영상 재생 위치':unlinked?'내 영상 재생 위치':'두 영상 비교 재생 위치'} aria-valuetext={`${clock(time)} / ${clock(duration)}`} type="range" min={0} max={max} step={.02} value={Math.min(time,max)} disabled={disabled} onChange={e=>onSeek(Number(e.target.value))}/></div>
  <span className="cmp-clock">{clock(time)}<small> / {clock(duration)}</small></span>
  <label className="mobile-speed"><select aria-label="재생 배속" value={speed} onChange={e=>onSpeed(Number(e.target.value))}>{speeds.map(s=><option key={s} value={s}>{s}×</option>)}</select></label><div className="cmp-seg cmp-speed" role="group" aria-label="재생 속도">{speeds.map(s=><button type="button" key={s} aria-pressed={speed===s} className={speed===s?'active':''} onClick={()=>onSpeed(s)}>{s}×</button>)}</div>
 </div>;
}
