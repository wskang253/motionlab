// Status polling for an AI explanation that is being generated (PlateAiFeedback). A failed check (network blip) used to end
// the polling and leave "AI 설명 만드는 중" on screen until a reload; now it retries with a growing delay and reports it, and
// gives up with a refresh hint after `maxFails` failures in a row (about a minute).
export type PollHandlers<T>={
 load:()=>Promise<T>;
 running:(v:T)=>boolean;
 onView:(v:T)=>void;
 /** '' clears the message. */
 onError:(message:string)=>void;
 /** False once the screen moved on (other goal, unmounted): the loop stops silently. */
 current:()=>boolean;
};
export const POLL_MS=1500, MAX_FAILS=12;
export const POLL_RETRY='연결이 잠시 끊겨 AI 설명 상태를 다시 확인하고 있어요.';
export const POLL_GAVE_UP='AI 설명 상태를 확인하지 못했어요. 새로고침하면 저장된 결과를 다시 불러와요.';

export function pollWhileRunning<T>(h:PollHandlers<T>,schedule:(fn:()=>void,ms:number)=>unknown=setTimeout,maxFails=MAX_FAILS){
 let fails=0;
 const tick=async()=>{
  if(!h.current())return;
  try{const v=await h.load();if(!h.current())return;fails=0;h.onError('');h.onView(v);if(h.running(v))schedule(()=>void tick(),POLL_MS);}
  catch{if(!h.current())return;fails++;
   if(fails>=maxFails){h.onError(POLL_GAVE_UP);return;}
   h.onError(POLL_RETRY);schedule(()=>void tick(),Math.min(8000,POLL_MS*2**fails));}
 };
 schedule(()=>void tick(),POLL_MS);
}
