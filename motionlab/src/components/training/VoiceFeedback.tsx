'use client';
import {Volume2} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {isCameraChecking,isCounting,liveCameraCopy} from '../../lib/cameracheck';
import type {Exercise,PoseFrame} from '../../lib/types';
export function VoiceFeedback({frame,active,exercise}:{frame:PoseFrame|null;active:boolean;exercise:Exercise}){
 const [enabled,setEnabled]=useState(false),[supported,setSupported]=useState(false),[spoken,setSpoken]=useState(''),last=useRef({text:'',at:0,reps:0});
 useEffect(()=>{setSupported('speechSynthesis' in window);return()=>window.speechSynthesis?.cancel();},[]);
 function say(text:string){const u=new SpeechSynthesisUtterance(text);u.lang='ko-KR';u.rate=1;window.speechSynthesis.cancel();window.speechSynthesis.speak(u);setSpoken(text);}
 useEffect(()=>{if(!enabled||!supported||!active||!frame){if(supported&&!active)window.speechSynthesis.cancel();if(!active)last.current={text:'',at:0,reps:0};return;}
  let text='';if(isCameraChecking(frame)){text=liveCameraCopy(exercise,{issue:frame.camera?.issue??null}).title;}else if(isCounting(frame)&&frame.rep_count>last.current.reps){text=`${frame.rep_count}회`;last.current.reps=frame.rep_count;}else if(frame.tracking_reason==='no_pose'||frame.tracking_reason==='low_joint_confidence')text='전신이 카메라에 보이도록 위치를 확인해 주세요.';
  const now=Date.now();if(text&&((text.endsWith('회')&&now-last.current.at>1200)||(text!==last.current.text&&now-last.current.at>7000))){say(text);last.current={...last.current,text,at:now};}
 },[frame,active,enabled,supported,exercise]);
 return <div className="tr-voice"><Volume2 size={17} aria-hidden="true"/><label><input type="checkbox" disabled={!supported} checked={enabled} onChange={e=>{setEnabled(e.target.checked);if(e.target.checked)say('음성 안내를 켰습니다. 촬영 상태와 반복 횟수를 안내합니다.');else window.speechSynthesis.cancel();}}/>음성 피드백</label><span>{!supported?'이 브라우저는 음성 안내를 지원하지 않아요':enabled?spoken||'촬영 상태와 반복 횟수를 안내해요':'켜면 촬영 위치·반복 횟수를 안내해요'}</span></div>;
}
