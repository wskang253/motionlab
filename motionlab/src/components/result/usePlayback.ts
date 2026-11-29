'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {clampTime,leavesSegment,segmentStep,stepSeconds,type PlaySegment} from '../../lib/playback.ts';

const PLAY_ERROR='영상을 재생할 수 없어요. 화면을 다시 열거나 MP4(H.264) 파일인지 확인해 주세요.';
/** Clock and controls for the result page's one video. While playing, the UI clock runs on requestAnimationFrame (~15 Hz) instead
 * of `timeupdate` (~4 Hz), so the summary, joint panel and angle-timeline cursor move smoothly. A playing repetition segment is
 * checked every animation frame and on `timeupdate` (which still fires in a background tab), so it stops or loops at its end.
 * A play() interrupted by pause/seek (AbortError) is not an error; a refused play() sets `error`. */
export function usePlayback(video:HTMLVideoElement|null,duration:number,fps:number|null|undefined){
 const [time,setTime]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1),[segment,setSegment]=useState<PlaySegment|null>(null),[error,setError]=useState('');
 const segmentRef=useRef<PlaySegment|null>(null),speedRef=useRef(1);
 const changeSegment=useCallback((next:PlaySegment|null)=>{segmentRef.current=next;setSegment(next);},[]);
 /** Applies the segment rule at the current media time. */
 const enforce=useCallback((el:HTMLVideoElement)=>{const s=segmentRef.current,action=segmentStep(el.currentTime,s);
  if(action==='restart'&&s)el.currentTime=s.start;else if(action==='stop'&&s){el.pause();el.currentTime=s.end;changeSegment(null);}},[changeSegment]);
 useEffect(()=>{speedRef.current=speed;if(video)video.playbackRate=speed;},[video,speed]);
 useEffect(()=>{if(!video)return;
  const sync=()=>setTime(video.currentTime);
  const play=()=>{setPlaying(true);setError('');},pause=()=>{setPlaying(false);sync();};
  // A new src resets playbackRate to 1, so the chosen speed is applied again once metadata arrives.
  const loaded=()=>{video.playbackRate=speedRef.current;sync();};
  const tick=()=>{if(video.paused)sync();else enforce(video);};
  const ended=()=>{const s=segmentRef.current;if(s?.loop){video.currentTime=s.start;void video.play().catch(()=>pause());return;}if(s)changeSegment(null);pause();};
  const events:[string,()=>void][]=[['play',play],['pause',pause],['ended',ended],['seeked',sync],['timeupdate',tick],['loadedmetadata',loaded]];
  events.forEach(([name,fn])=>video.addEventListener(name,fn));setPlaying(!video.paused&&!video.ended);sync();
  return()=>events.forEach(([name,fn])=>video.removeEventListener(name,fn));
 },[video,changeSegment,enforce]);
 useEffect(()=>{if(!playing||!video)return;let raf=0,last=0;
  const tick=(now:number)=>{enforce(video);if(now-last>65){setTime(video.currentTime);last=now;}raf=requestAnimationFrame(tick);};
  raf=requestAnimationFrame(tick);return()=>cancelAnimationFrame(raf);
 },[playing,video,enforce]);
 const tryPlay=useCallback(async():Promise<'ok'|'aborted'|'failed'>=>{if(!video)return 'failed';try{await video.play();return 'ok';}catch(e){return (e as DOMException)?.name==='AbortError'?'aborted':'failed';}},[video]);
 const seek=useCallback((value:number)=>{const next=clampTime(value,duration||video?.duration||0);if(leavesSegment(next,segmentRef.current))changeSegment(null);if(video)video.currentTime=next;setTime(next);},[video,duration,changeSegment]);
 const step=useCallback((direction:-1|1)=>{if(video&&!video.paused)video.pause();seek((video?.currentTime??time)+direction*stepSeconds(fps));},[video,seek,time,fps]);
 const toggle=useCallback(async()=>{if(!video)return;setError('');if(!video.paused){video.pause();return;}if(video.ended)seek(segmentRef.current?.start??0);if(await tryPlay()==='failed')setError(PLAY_ERROR);},[video,seek,tryPlay]);
 const playSegment=useCallback(async(next:PlaySegment)=>{if(!video)return;setError('');changeSegment(next);video.currentTime=next.start;setTime(next.start);
  if(await tryPlay()==='failed'){changeSegment(null);setError(PLAY_ERROR);}},[video,changeSegment,tryPlay]);
 const stopSegment=useCallback(()=>{changeSegment(null);video?.pause();},[video,changeSegment]);
 return {time,playing,speed,setSpeed,segment,error,setError,seek,step,toggle,playSegment,stopSegment};
}
export type Playback=ReturnType<typeof usePlayback>;
