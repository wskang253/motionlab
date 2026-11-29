'use client';
import {useSyncExternalStore} from 'react';
import {setSmoothing,smoothingEnabled,subscribeSmoothing} from '../../lib/smoothing';

/** Current 흔들림 보정 setting (shared by every screen, remembered in this browser). */
export function useSmoothing(){return useSyncExternalStore(subscribeSmoothing,smoothingEnabled,()=>true);}

/** 흔들림 보정 switch. `plain` renders a plain checkbox row (plate settings), otherwise a chip like the other display toggles. */
export function SmoothingToggle({plain=false}:{plain?:boolean}){
 const on=useSmoothing();
 return <label className={plain?'smoothing-toggle':'cmp-chip-toggle smoothing-toggle'} title="관절 위치의 프레임 간 흔들림을 줄여 그려요. 저장된 분석 결과는 바뀌지 않아요.">
  <input type="checkbox" checked={on} onChange={e=>setSmoothing(e.target.checked)}/>흔들림 보정</label>;
}
