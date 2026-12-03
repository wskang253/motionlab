'use client';
import {Volume2} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {isCameraChecking,isCounting,liveCameraCopy} from '../../lib/cameracheck';
import type {Exercise,PoseFrame} from '../../lib/types';

/** Follow-mode cue timing: a difference is spoken only after it has stayed the same (part and direction) for CUE_HOLD_MS,
 * at most once per CUE_GAP_MS, never over another announcement; "좋아요" once after a spoken difference has resolved. */
export const CUE_HOLD_MS=1000,CUE_GAP_MS=4000,RESOLVED_MS=1500;
const RESOLVED_TEXT='좋아요, 기준과 비슷해요';

/** Speaks, by priority: camera check, repetition count, missing pose, then (follow mode) the largest difference from the
 * reference video. `cue` is null when there is nothing to compare or everything is within ±10°. */
export function VoiceFeedback({frame,active,exercise,cue=null,follow=false}:{frame:PoseFrame|null;active:boolean;exercise:Exercise;cue?:{key:string;text:string}|null;follow?:boolean}){
 const [enabled,setEnabled]=useState(false),[supported,setSupported]=useState(false),[spoken,setSpoken]=useState(''),last=useRef({text:'',at:0,reps:0});
 const cueState=useRef({key:'',since:0,said:0,pending:false});
 useEffect(()=>{setSupported('speechSynthesis' in window);return()=>window.speechSynthesis?.cancel();},[]);
 function say(text:string){const u=new SpeechSynthesisUtterance(text);u.lang='ko-KR';u.rate=1;window.speechSynthesis.cancel();window.speechSynthesis.speak(u);setSpoken(text);}
 const cueKey=cue?.key??'',cueText=cue?.text??'';
 useEffect(()=>{if(!enabled||!supported||!active||!frame){if(supported&&!active)window.speechSynthesis.cancel();if(!active){last.current={text:'',at:0,reps:0};cueState.current={key:'',since:0,said:0,pending:false};}return;}
  let text='';if(isCameraChecking(frame)){text=liveCameraCopy(exercise,{issue:frame.camera?.issue??null}).title;}else if(isCounting(frame)&&frame.rep_count>last.current.reps){text=`${frame.rep_count}회`;last.current.reps=frame.rep_count;}else if(frame.tracking_reason==='no_pose'||frame.tracking_reason==='low_joint_confidence')text='전신이 카메라에 보이도록 위치를 확인해 주세요.';
  const now=Date.now();if(text&&((text.endsWith('회')&&now-last.current.at>1200)||(text!==last.current.text&&now-last.current.at>7000))){say(text);last.current={...last.current,text,at:now};}
  if(text)return; // camera/pose messages and counts come first
  const c=cueState.current,busy=window.speechSynthesis.speaking||now-last.current.at<1500;
  if(cueKey!==c.key){c.key=cueKey;c.since=now;}
  if(cueKey){
   if(now-c.since>=CUE_HOLD_MS&&now-c.said>=CUE_GAP_MS&&!busy){say(cueText);c.said=now;c.pending=true;}
  }else if(c.pending&&now-c.since>=RESOLVED_MS&&!busy){say(RESOLVED_TEXT);c.said=now;c.pending=false;}
 },[frame,active,enabled,supported,exercise,cueKey,cueText]);
 const about=follow?'촬영 상태·반복 횟수·기준 영상과 다른 점을':'촬영 상태와 반복 횟수를';
 return <div className="tr-voice"><Volume2 size={17} aria-hidden="true"/><label><input type="checkbox" disabled={!supported} checked={enabled} onChange={e=>{setEnabled(e.target.checked);if(e.target.checked)say(`음성 안내를 켰습니다. ${about} 안내합니다.`);else window.speechSynthesis.cancel();}}/>음성 피드백</label><span>{!supported?'이 브라우저는 음성 안내를 지원하지 않아요':enabled?spoken||`${about} 안내해요`:follow?'켜면 기준 영상과 다른 점을 말로 알려 줘요':'켜면 촬영 위치·반복 횟수를 안내해요'}</span></div>;
}
