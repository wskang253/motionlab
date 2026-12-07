'use client';
import {useAuth} from '../lib/auth';
import {APP_PREVIEW,OFFLINE} from '../lib/build';
import {previewExample,type PreviewExample} from './preview/examples';
import {anonymousRecordingScope,loadRecordingDraft,saveRecordingDraft,clearRecordingDraft} from '../lib/recordingDraft';
import {HelpLink} from './ui/HelpLink';
import {useCallback,useEffect,useRef,useState,type CSSProperties} from 'react';
import {Camera,Check,Clock3,FlipHorizontal2,Loader2,Pause,Play,RotateCcw,Save,Square,TriangleAlert,UserCheck,Users} from 'lucide-react';
import {api,upload} from '../lib/client';
import {DEFAULT_LAG,EMPTY_STATS,LAG_RANGE,addSample,followCue,followDiffs,laggedTime,primaryDiff,type FollowStats} from '../lib/follow';
import {EXERCISES,formatTime,nearestFrame,phaseLabel,type Analysis,type CameraIssue,type Exercise,type Health,type PoseFrame,type Session} from '../lib/types';
import {useThemeTokens} from '../lib/theme';
import {boxPercent,holdRatio,isSearching,leaderFrame,liveTargetCopy,mirrorBox} from '../lib/selection';
import {isCameraChecking,isCounting,liveCameraCopy,stableIssue,type IssueState} from '../lib/cameracheck';
import {availableChoice,browserStorage,deviceLabel,mirrorFor,readCameraDevice,shouldFallBack,videoConstraints,videoInputs,writeCameraDevice,type CameraDevice} from '../lib/cameraDevices';
import {CaptureGuide} from './training/CaptureGuide';
import {VoiceFeedback} from './training/VoiceFeedback';
import {voiceComparison} from '../lib/followVoice';
import {PoseCanvas} from './PoseCanvas';
import {FollowPanel} from './live/FollowPanel';
import {ReferencePicker,type FollowSource} from './live/ReferencePicker';
import {SmoothingToggle} from './ui/SmoothingToggle';
import {KalmanPoints,smoothingEnabled} from '../lib/smoothing';
type Followed={source:FollowSource;analysis:Analysis;url:string;at:number};
/** Reference clock when a webcam frame was captured, keyed by the frame timestamp the server echoes back as frame.time. */
type Capture={t:number;playing:boolean};
const URL_MAX_AGE=14*60*1000;
const detailPath=(s:FollowSource)=>`/${s.kind==='reference'?'references':'sessions'}/${s.id}`;
const EXPERT_TOKEN=['--expert'];
const aspectOf=(el:HTMLVideoElement|null)=>el?.videoWidth&&el.videoHeight?el.videoWidth/el.videoHeight:1;
// Follow-mode video boxes take the video's own shape (portrait 3:4 until it is known). Two landscape videos (most webcams and
// gym recordings) are stacked so each can use the full width instead of a narrow portrait box with black bars.
const wide=(aspect:number)=>aspect>1.15;
const boxAspect=(aspect:number)=>aspect===1?'3/4':String(Math.min(16/9,Math.max(9/16,aspect)).toFixed(4));
export function LivePanel({health,onSaved}:{health:Health|null;onSaved:(session:Session)=>void}){
 const auth=useAuth();
 const [draftScope,setDraftScope]=useState(''),[draftReady,setDraftReady]=useState(false);
 const recordingId=useRef('');
 const previewData=useRef<PreviewExample|null>(null),previewLoad=useRef(0);
 const [facing,setFacing]=useState<'user'|'environment'>('user'),[mirrored,setMirrored]=useState(true),[switching,setSwitching]=useState(false);
 // Camera device (FR-LIVE-14): a phone webcam app shows up as another camera; listed after permission, remembered here.
 const [devices,setDevices]=useState<CameraDevice[]>([]),[deviceId,setDeviceId]=useState('');
 useEffect(()=>{if(APP_PREVIEW)return;setDeviceId(readCameraDevice(browserStorage()));const md=typeof navigator!=='undefined'?navigator.mediaDevices:undefined;if(!md?.addEventListener)return;
  const refresh=()=>{void md.enumerateDevices().then(d=>setDevices(videoInputs(d))).catch(()=>{});};md.addEventListener('devicechange',refresh);return()=>md.removeEventListener('devicechange',refresh);},[]);
 const euro=useRef(new KalmanPoints());  // 흔들림 보정 (Kalman) for the live picture (display only; the server counts raw points)
 const video=useRef<HTMLVideoElement|null>(null),stream=useRef<MediaStream|null>(null),socket=useRef<WebSocket|null>(null),recorder=useRef<MediaRecorder|null>(null),chunks=useRef<Blob[]>([]),clock=useRef(0),ticker=useRef<ReturnType<typeof setInterval>|null>(null),frameTimer=useRef<ReturnType<typeof setTimeout>|null>(null),started=useRef(false),abort=useRef<(()=>void)|null>(null);
 const [videoElement,setVideoElement]=useState<HTMLVideoElement|null>(null),[camera,setCamera]=useState(false),[exercise,setExercise]=useState<Exercise>('squat'),[state,setState]=useState<'idle'|'connecting'|'live'|'stopped'>('idle'),[error,setError]=useState(''),[frame,setFrame]=useState<PoseFrame|null>(null),[elapsed,setElapsed]=useState(0),[recording,setRecording]=useState<Blob|null>(null),[saving,setSaving]=useState(false),[progress,setProgress]=useState(0);
 // Follow-along: the chosen video plays next to the webcam and its analysed pose is compared with the live one.
 const [mode,setMode]=useState<'solo'|'follow'>('solo'),[source,setSource]=useState<FollowSource|null>(null),[followed,setFollowed]=useState<Followed|null>(null),[loadingRef,setLoadingRef]=useState(false);
 const [refEl,setRefEl]=useState<HTMLVideoElement|null>(null),[refMirror,setRefMirror]=useState(false),[refRate,setRefRate]=useState(1),[loop,setLoop]=useState(true),[lag,setLag]=useState(DEFAULT_LAG),[refTime,setRefTime]=useState(0),[refPlaying,setRefPlaying]=useState(false),[refMeta,setRefMeta]=useState(0);
 const [countdown,setCountdown]=useState(0),[stats,setStats]=useState<FollowStats>(EMPTY_STATS),[offline,setOffline]=useState(false);
 const refVideo=useRef<HTMLVideoElement|null>(null),countTimer=useRef<ReturnType<typeof setInterval>|null>(null),followLive=useRef(false);
 const mounted=useRef(true),runId=useRef(0),captures=useRef(new Map<number,Capture>()),lastCapture=useRef(-1),looped=useRef(false),snapshot=useRef<{exercise:Exercise;source:FollowSource|null}|null>(null);
 const [capture,setCapture]=useState<Capture|null>(null),[refetch,setRefetch]=useState(0);
 // Exerciser choice (live target) and camera-angle check (live camera): until the server counts, the follow video waits
 // (refWaiting) and nothing is compared; the first counted frame (or any frame of an old backend without these fields) starts
 // it. Short toasts mark the exerciser being chosen and the camera check passing.
 const [refWaiting,setRefWaiting]=useState(false),[toast,setToast]=useState(''),waitingRef=useRef(false),searched=useRef(false),checked=useRef(false),toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 // The camera-check reason on screen changes only once the server has repeated a new one for 0.5 s (no flicker).
 const issueRef=useRef<IssueState|null>(null),[checkIssue,setCheckIssue]=useState<CameraIssue|null>(null);
 const showToast=(message:string)=>{setToast(message);if(toastTimer.current)clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),1500);};
 const bindVideo=useCallback((el:HTMLVideoElement|null)=>{video.current=el;setVideoElement(el);},[]);
 const bindRef=useCallback((el:HTMLVideoElement|null)=>{refVideo.current=el;setRefEl(el);},[]);
 const following=mode==='follow'&&!!followed,expertColor=useThemeTokens(EXPERT_TOKEN)['--expert']||undefined;
 useEffect(()=>{if(APP_PREVIEW){setDraftScope('app-preview');setDraftReady(true);return;}let alive=true;setDraftReady(false);const scope=auth.user?.id??anonymousRecordingScope();setDraftScope(scope);void loadRecordingDraft(scope).then(d=>{if(!alive)return;if(d){recordingId.current=d.id;snapshot.current={exercise:d.exercise,source:d.source};setRecording(d.blob);setExercise(d.exercise);setState('stopped');}setDraftReady(true);});return()=>{alive=false;};},[auth.user?.id]);
 useEffect(()=>{const warn=(e:BeforeUnloadEvent)=>{if(started.current||recording){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[recording]);
 const stop=()=>{if(APP_PREVIEW){video.current?.pause();if(started.current&&previewData.current){snapshot.current={exercise:previewData.current.analysis.exercise,source:followLive.current&&followed?followed.source:null};recordingId.current=crypto.randomUUID();setRecording(previewData.current.file);}}runId.current+=1;started.current=false;followLive.current=false;waitingRef.current=false;searched.current=false;checked.current=false;setRefWaiting(false);if(countTimer.current){clearInterval(countTimer.current);countTimer.current=null;}setCountdown(0);refVideo.current?.pause();if(frameTimer.current)clearTimeout(frameTimer.current);if(ticker.current)clearInterval(ticker.current);if(socket.current?.readyState===WebSocket.OPEN)socket.current.send(JSON.stringify({type:'stop'}));if(recorder.current?.state==='recording')recorder.current.stop();setState(s=>s==='idle'?'idle':'stopped');};
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;runId.current+=1;started.current=false;if(APP_PREVIEW)video.current?.pause();stream.current?.getTracks().forEach(t=>t.stop());socket.current?.close();if(recorder.current?.state==='recording')recorder.current.stop();if(ticker.current)clearInterval(ticker.current);if(frameTimer.current)clearTimeout(frameTimer.current);if(countTimer.current)clearInterval(countTimer.current);if(toastTimer.current)clearTimeout(toastTimer.current);abort.current?.();};},[]);
 useEffect(()=>{const pause=()=>{if(!document.hidden)return;if(started.current){stop();setError('화면을 벗어나 분석을 종료했습니다. 녹화한 영상은 저장할 수 있습니다.');}else if(countTimer.current){stop();setError('화면을 벗어나 따라하기 시작을 취소했어요.');}};document.addEventListener('visibilitychange',pause);return()=>document.removeEventListener('visibilitychange',pause);},[]);
 // Load the chosen video's analysis and (signed) video URL.
 useEffect(()=>{if(!source){setFollowed(null);return;}let alive=true;setLoadingRef(true);setError('');
  api<{analysis:Analysis|null;video_url:string}>(detailPath(source)).then(r=>{if(!alive)return;
   if(!r.analysis||!r.analysis.frames.length){setError('이 영상에는 분석된 관절 정보가 없어 따라하기에 쓸 수 없어요.');setSource(null);return;}
   setFollowed({source,analysis:r.analysis,url:r.video_url,at:Date.now()});setOffline(false);}).catch(e=>{if(!alive)return;setError((e as Error).message);setOffline((e as {status?:number}).status===undefined);setSource(null);}).finally(()=>{if(alive)setLoadingRef(false);});
  return()=>{alive=false;};},[source,refetch]);
 // Switching exercise invalidates the chosen video (it must be the same exercise).
 useEffect(()=>{setSource(null);setStats(EMPTY_STATS);},[exercise]);
 // Reference clock → state: ~10 Hz while it plays (live webcam results also re-render).
 useEffect(()=>{if(!refEl)return;const tick=()=>setRefTime(refEl.currentTime);const on=()=>setRefPlaying(!refEl.paused);let timer:ReturnType<typeof setInterval>|null=null;
  const play=()=>{on();if(!timer)timer=setInterval(tick,100);},halt=()=>{on();tick();if(timer){clearInterval(timer);timer=null;}};
  const events:[string,()=>void][]=[['play',play],['pause',halt],['ended',halt],['seeked',tick],['loadedmetadata',()=>{setRefMeta(n=>n+1);tick();}]];events.forEach(([n,f])=>refEl.addEventListener(n,f));
  return()=>{events.forEach(([n,f])=>refEl.removeEventListener(n,f));if(timer)clearInterval(timer);};},[refEl]);
 useEffect(()=>{if(refVideo.current)refVideo.current.playbackRate=refRate;},[refRate,followed,refMeta]);
 async function enableCamera(requested:'user'|'environment'=facing,chosen:string=deviceId){
  if(APP_PREVIEW){const request=++previewLoad.current;setSwitching(true);setError('');try{
   const item=await previewExample(exercise);if(!mounted.current||request!==previewLoad.current)return;
   const v=video.current;if(!v)throw new Error('영상 화면을 준비하지 못했어요. 다시 눌러 주세요.');
   previewData.current=item;v.srcObject=null;v.src=item.video_url||`/demo/${exercise}.mp4`;v.load();setMirrored(false);setFacing(requested);setCamera(true);setElapsed(0);setFrame(item.analysis.frames[0]??null);
   await v.play();v.pause();v.currentTime=0;
  }catch(e){if(mounted.current&&request===previewLoad.current){setError((e as Error).message);setCamera(false);}}finally{if(request===previewLoad.current)setSwitching(false);}return;}
  if(switching)return;setSwitching(true);setFacing(requested);setError('');stream.current?.getTracks().forEach(t=>t.stop());setCamera(false);try{if(!navigator.mediaDevices?.getUserMedia)throw new Error('카메라는 HTTPS 또는 localhost에서 사용할 수 있습니다.');
  let media:MediaStream,notice='';
  try{media=await navigator.mediaDevices.getUserMedia({video:videoConstraints(chosen,requested),audio:false});}
  catch(e){if(!shouldFallBack(chosen,(e as Error).name))throw e;chosen='';setDeviceId('');writeCameraDevice(browserStorage(),'');notice='고른 카메라 장치를 찾지 못해 기본 카메라를 연결했어요. 휴대폰 웹캠 앱이 연결돼 있는지 확인해 주세요.';media=await navigator.mediaDevices.getUserMedia({video:videoConstraints('',requested),audio:false});}
  stream.current=media;const actual=media.getVideoTracks()[0]?.getSettings().facingMode;setMirrored(mirrorFor(chosen,actual,requested));if(notice)setError(notice);else if(!chosen&&actual&&actual!==requested)setError('선택한 방향의 카메라가 없어 사용 가능한 카메라를 연결했어요.');if(video.current){video.current.srcObject=media;await video.current.play();}setCamera(true);
  try{setDevices(videoInputs(await navigator.mediaDevices.enumerateDevices()));}catch{/* the list stays as it was */}}catch(e){const name=(e as Error).name;setError(name==='NotAllowedError'?'카메라 권한이 필요합니다. 브라우저의 카메라 설정을 확인해 주세요.':name==='NotFoundError'?'연결된 카메라가 없습니다. 영상 업로드 분석을 이용해 주세요.':name==='NotReadableError'?'카메라를 다른 프로그램이 쓰고 있어요. 화상회의·카메라 앱을 닫고 다시 켜 주세요.':(e as Error).message);}finally{setSwitching(false);}}
 useEffect(()=>{if(APP_PREVIEW&&camera&&!started.current&&!recording)void enableCamera();},[exercise]); // the preview source follows the real exercise control
 async function startPreview(){
  if(!camera||!draftReady)return;if(recording||recordingId.current){setError('미리보기 기록을 먼저 저장하거나 지워 주세요.');return;}
  setError('');setState('connecting');setFrame(null);setElapsed(0);euro.current.reset();
  try{
   if(previewData.current?.analysis.exercise!==exercise)await enableCamera();
   const item=previewData.current,v=video.current;if(!item||item.analysis.exercise!==exercise||!v)throw new Error('공개 예시 영상을 다시 불러와 주세요.');
   v.currentTime=0;await v.play();clock.current=performance.now();started.current=true;setState('live');
   snapshot.current={exercise,source:followLive.current&&followed?followed.source:null};
   if(followLive.current&&refVideo.current){refVideo.current.currentTime=0;void refVideo.current.play().catch(()=>setError('기준 영상의 재생 버튼을 눌러 주세요.'));}
   waitingRef.current=false;setRefWaiting(false);
   const update=()=>{if(!started.current||!mounted.current)return;const t=v.currentTime;setElapsed(t);const raw=nearestFrame(item.analysis.frames,t);setFrame(raw??null);if(refVideo.current)setCapture({t:refVideo.current.currentTime,playing:!refVideo.current.paused&&!refVideo.current.ended});if(v.ended||t>=Math.min(60,item.analysis.duration_seconds)-.04)stop();};
   update();ticker.current=setInterval(update,80);
  }catch(e){started.current=false;setState('idle');setError((e as Error).message);}
 }
 async function start(){if(APP_PREVIEW){await startPreview();return;}if(!camera||!stream.current||!draftReady)return;if(recording||recordingId.current){setError('미저장 녹화를 먼저 저장하거나 아래의 녹화 지우기를 눌러 주세요.');return;}euro.current.reset();setError('');setState('connecting');setFrame(null);setElapsed(0);setRecording(null);chunks.current=[];
  const run=++runId.current;
  try{const result=await api<{ticket:string;websocket_url:string}>('/live/ticket',{method:'POST',body:JSON.stringify({exercise})});
   // Cancelled (stop/unmount) while the ticket was in flight: open nothing.
   if(!mounted.current||run!==runId.current)return;
   const link=new URL(result.websocket_url,window.location.origin);if(link.protocol==='http:')link.protocol='ws:';if(link.protocol==='https:')link.protocol='wss:';link.searchParams.set('ticket',result.ticket);const ws=new WebSocket(link.toString());socket.current=ws;
   const canvas=document.createElement('canvas');const send=()=>{if(!started.current||ws.readyState!==WebSocket.OPEN||!video.current?.videoWidth)return;const v=video.current;const scale=Math.min(1,640/v.videoWidth);canvas.width=Math.round(v.videoWidth*scale);canvas.height=Math.round(v.videoHeight*scale);const ctx=canvas.getContext('2d');if(!ctx)return;ctx.drawImage(v,0,0,canvas.width,canvas.height);const timestamp=Math.round((performance.now()-clock.current)/1000*1e4)/1e4,rv=refVideo.current;
    if(rv){if(rv.currentTime<lastCapture.current-.5)looped.current=true;lastCapture.current=rv.currentTime;captures.current.set(timestamp,{t:rv.currentTime,playing:!rv.paused&&!rv.ended});if(captures.current.size>40)captures.current.delete(captures.current.keys().next().value!);}
    ws.send(JSON.stringify({type:'frame',timestamp,image:canvas.toDataURL('image/jpeg',.75)}));};
   ws.onmessage=(event)=>{let data;try{data=JSON.parse(event.data);}catch{return;}if(!mounted.current){ws.close();return;}if(data.type==='ready'){if(run!==runId.current){ws.close();return;}
     if(typeof MediaRecorder==='undefined'){setError('이 브라우저는 녹화를 지원하지 않습니다.');ws.close();setState('idle');return;}
     const mime=['video/webm;codecs=vp8','video/webm','video/mp4'].find(m=>MediaRecorder.isTypeSupported(m));if(!mime){setError('이 브라우저에서 영상 녹화를 지원하지 않습니다. Chrome을 사용해 주세요.');ws.close();setState('idle');return;}
     const rec=new MediaRecorder(stream.current!,{mimeType:mime,videoBitsPerSecond:2000000});recorder.current=rec;recordingId.current=crypto.randomUUID();const id=recordingId.current,scope=draftScope,snap={exercise,source:followLive.current&&followed?followed.source:null};snapshot.current=snap;const parts:Blob[]=[];const keep=(final:boolean)=>{const blob=new Blob(parts,{type:mime});if(!blob.size)return;if(final&&mounted.current)setRecording(blob);void saveRecordingDraft(scope,{id,blob,...snap,savedAt:Date.now()}).catch(()=>{if(mounted.current)setError('브라우저 임시 저장 공간이 부족해요. 이 화면에서 녹화를 저장해 주세요.');});};rec.ondataavailable=e=>{if(e.data.size){parts.push(e.data);if(parts.length%5===0)keep(false);}};rec.onstop=()=>keep(true);clock.current=performance.now();started.current=true;rec.start(1000);setState('live');ticker.current=setInterval(()=>{const t=(performance.now()-clock.current)/1000;setElapsed(t);if(t>=59.5)stop();},250);send();
     captures.current.clear();lastCapture.current=-1;looped.current=false;setCapture(null);
     snapshot.current={exercise,source:followLive.current&&followed?followed.source:null};
     searched.current=false;checked.current=false;issueRef.current=null;if(followLive.current&&refVideo.current){refVideo.current.pause();refVideo.current.currentTime=0;waitingRef.current=true;setRefWaiting(true);}
    }else if(data.type==='result'){const raw=data.frame as PoseFrame|undefined,next=raw?.keypoints?.length&&smoothingEnabled()?{...raw,keypoints:euro.current.update(raw.keypoints,raw.time)}:raw;if(raw&&!raw.keypoints?.length)euro.current.reset();setCapture(captures.current.get(next?.time as number)??null);setFrame(next??null);
     if(run===runId.current&&next){if(isSearching(next))searched.current=true;else if(searched.current){searched.current=false;showToast('운동자를 정했어요');}
      if(isCameraChecking(next))checked.current=true;else if(checked.current&&isCounting(next)){checked.current=false;showToast('촬영 각도 확인 완료 · 횟수를 세요');}
      if(next.camera?.state==='checking'){issueRef.current=stableIssue(issueRef.current,next.camera,next.time);setCheckIssue(issueRef.current.shown);}else issueRef.current=null;
      if(waitingRef.current&&isCounting(next)){waitingRef.current=false;setRefWaiting(false);if(followLive.current&&refVideo.current){refVideo.current.currentTime=0;refVideo.current.play().catch(()=>setError('따라 할 영상을 재생하지 못했어요. 영상 아래 재생 버튼을 눌러 주세요.'));}}}
     if(started.current)frameTimer.current=setTimeout(send,60);
    }else if(data.type==='error'){setError(data.detail||'분석 서버에 오류가 발생했습니다.');stop();
    }else if(data.type==='stopped'){ws.close();}}
   ws.onerror=()=>{setError('실시간 분석 서버에 연결하지 못했습니다. 서버 실행 상태를 확인해 주세요.');stop();};
   ws.onclose=()=>{if(started.current){stop();setError('분석 연결이 종료되었습니다. 현재 녹화를 저장한 뒤 다시 시작해 주세요.');}if(!started.current)setState(s=>s==='idle'?'idle':'stopped');};
  }catch(e){setError((e as Error).message);setState('idle');followLive.current=false;}}
 /** Follow mode: 3-2-1 so the user can get into position, then analysis starts and the video plays from the beginning. */
 async function startFollow(){if(!following||countdown)return;if(recording||recordingId.current){setError('미저장 녹화를 먼저 저장하거나 지워 주세요.');return;}
  // Signed media URLs live 15 minutes: refresh an old one before the session (the countdown gives the new src time to load).
  if(Date.now()-followed!.at>URL_MAX_AGE){try{const r=await api<{analysis:Analysis|null;video_url:string}>(detailPath(followed!.source));setFollowed(f=>f&&{...f,url:r.video_url,at:Date.now()});}catch(e){setError((e as Error).message);return;}}setStats(EMPTY_STATS);refVideo.current?.pause();if(refVideo.current)refVideo.current.currentTime=0;followLive.current=true;let n=3;setCountdown(n);
  countTimer.current=setInterval(()=>{n-=1;if(n<=0){if(countTimer.current)clearInterval(countTimer.current);countTimer.current=null;setCountdown(0);start();}else setCountdown(n);},1000);}
 async function save(){if(!recording)return;setSaving(true);setError('');const form=new FormData();const ext=recording.type.includes('mp4')?'mp4':'webm';const snap=snapshot.current??{exercise,source:null};form.append('file',recording,APP_PREVIEW?`${snap.exercise}.mp4`:`webcam-${Date.now()}.${ext}`);form.append('exercise',snap.exercise);form.append('input_type','webcam');form.append('title',`${EXERCISES.find(e=>e.id===snap.exercise)?.name} 웹캠 기록${snap.source?' (따라하기)':''}`);const task=upload<{session:Session}>('/sessions/upload',form,setProgress,recordingId.current);abort.current=task.abort;try{const r=await task.promise;
  // Link the followed video so the result page opens the comparison with it (same owner and exercise; failure is harmless).
  // Uses the snapshot taken when recording started, so changing the video/exercise afterwards cannot relink it.
  if(snap.source)await api(`/sessions/${r.session.id}/reference`,{method:'POST',body:JSON.stringify({reference_id:snap.source.id})}).catch(()=>{});
  if(!APP_PREVIEW)await clearRecordingDraft(draftScope);recordingId.current="";setRecording(null);onSaved(r.session);}catch(e){setError((e as Error).message);}finally{setSaving(false);abort.current=null;}}
 const active=state==='live'||state==='connecting'||countdown>0;
 // Live: compare with the reference pose shown when this webcam frame was captured (covers network/inference delay), minus the
 // follower's reaction lag. Only while the reference was actually playing — an ended/paused video is not a pose to follow.
 const live=state==='live',refDuration=followed?.analysis.duration_seconds||refEl?.duration||0;
 const baseT=live?(capture?.t??refEl?.currentTime??refTime):refTime;
 const refFrame=following?nearestFrame(followed!.analysis.frames,live?laggedTime(baseT,lag,refRate,loop&&looped.current?refDuration:null):baseT):null;
 const refActive=live&&!refWaiting&&isCounting(frame)&&(capture?capture.playing:refPlaying);
 const mineAspect=aspectOf(videoElement),refAspect=aspectOf(refEl);
 const diff=following&&refActive?primaryDiff(frame,mineAspect,refFrame,refAspect,exercise):null;
 const diffs=following&&refActive?followDiffs(frame,mineAspect,refFrame,refAspect,exercise):[],cue=followCue(diffs);
 useEffect(()=>{if(live&&following&&frame&&refActive)setStats(s=>addSample(s,diff));
  // Only a new webcam result adds a sample; diff/refFrame change with it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[frame]);
 const target=live&&frame?.target?.state==='searching'?frame.target:null,targetCopy=target?liveTargetCopy(exercise,target):null,hold=holdRatio(target);
 const targetLayer=target&&<div className="live-target"><div className="live-target-layer" aria-hidden="true" style={{'--ar':mineAspect.toFixed(4)} as CSSProperties}><div className="live-target-frame">{(target.candidates??[]).map((box,i)=>{const pos=boxPercent((mirrored?mirrorBox(box):box)??[]);return pos&&<i key={i} className={i===target.leader?'leader':''} style={{left:`${pos.left}%`,top:`${pos.top}%`,width:`${pos.width}%`,height:`${pos.height}%`}}/>;})}</div></div>
  <div className="live-target-card"><p aria-live="polite"><strong>{targetCopy!.title}</strong><span>{targetCopy!.detail}</span>{following&&refWaiting&&<span className="follow-wait">운동자를 정하면 기준 영상이 시작돼요</span>}</p>
   <div className="live-target-bar" role="progressbar" aria-label="시작 자세 유지 시간" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hold*100)} aria-valuetext={`${Math.min(Number(target.hold)||0,Number(target.required)||2).toFixed(1)}초 / ${Number(target.required)||2}초`}><i style={{width:`${hold*100}%`}}/></div></div></div>;
 // Camera-angle check: the exerciser is shown (skeleton and angles) but nothing is counted until the server confirms the angle.
 const angleCheck=live&&!target&&isCameraChecking(frame)?frame!.camera!:null,checkCopy=angleCheck?liveCameraCopy(exercise,{issue:checkIssue}):null,checkHold=holdRatio(angleCheck);
 const checkLayer=angleCheck&&<div className="live-target"><div className="live-target-card"><p><strong aria-live="polite">{checkCopy!.title}</strong><span>{checkCopy!.detail}</span>{following&&refWaiting&&<span className="follow-wait">촬영 각도를 확인하면 기준 영상이 시작돼요</span>}</p>
  <div className="live-target-bar" role="progressbar" aria-label="촬영 각도 확인" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(checkHold*100)} aria-valuetext={`${Math.min(Number(angleCheck.hold)||0,Number(angleCheck.required)||1).toFixed(1)}초 / ${Number(angleCheck.required)||1}초`}><i style={{width:`${checkHold*100}%`}}/></div></div></div>;
 const stage=<div className="camera-stage"><video ref={bindVideo} className={mirrored?'mirror':''} autoPlay={!APP_PREVIEW} playsInline muted/>{camera&&<PoseCanvas frame={target?leaderFrame(frame):frame} video={videoElement} mirror={mirrored} angles={!target} exercise={exercise}/>}{camera&&targetLayer}{camera&&checkLayer}{camera&&!target&&!angleCheck&&diffs.length>0&&<div className={`follow-cue${cue?' different':' similar'}`} aria-hidden="true"><strong>{cue?cue.text:'기준과 비슷해요'}</strong>{cue&&<span>{diffs[0].label} {Math.abs(Math.round(diffs[0].diff))}° 차이</span>}</div>}{toast&&<div className="live-toast" role="status"><UserCheck size={16} aria-hidden="true"/>{toast}</div>}{!camera&&<div className="camera-empty"><span><Camera size={34}/></span><h3>{APP_PREVIEW?'실제 영상으로 웹캠 화면을 체험해요':'운동할 준비가 되셨나요?'}</h3><p>{APP_PREVIEW?'선택한 종목의 공개 녹화 영상과 저장된 관절 결과를 불러와요.':'전신이 보이도록 카메라를 배치해 주세요.'}</p><button className="button button-lime" disabled={switching} onClick={()=>void enableCamera()}><Camera size={17}/>{APP_PREVIEW?'미리 분석한 영상 불러오기':'카메라 켜기'}</button></div>}{camera&&<><div className="camera-corner">{APP_PREVIEW?'공개 녹화 영상 · 미리 분석한 결과 재생':following?(mirrored?'나 · 거울 방향':'나 · 후면 방향'):'한 명의 운동자가 전신으로 보이게 해 주세요'}</div><div className="camera-time"><Clock3 size={15}/>{formatTime(elapsed)} <span>/ 1:00</span></div></>}{countdown>0&&<div className="follow-countdown" aria-live="assertive"><b>{countdown}</b><span>준비 자세를 잡아 주세요</span></div>}</div>;
 return <div className={`live-layout${mode==='follow'?' follow-mode':''}`}><section className="panel live-main"><div className="section-heading"><div><span className="eyebrow">실시간 분석</span><h2>{mode==='follow'?'영상을 따라 하며 비교해 보세요':'지금의 움직임을 확인하세요'}</h2></div><span className={`live-pill ${state==='live'?'active':''}`}><i/>{state==='live'?'분석 중':'카메라'}</span></div>
 <div className="camera-choice"><label>카메라<select aria-label="카메라 방향" title={deviceId?'카메라 장치를 고르면 방향 선택은 쓰지 않아요.':undefined} disabled={APP_PREVIEW||active||saving||switching||Boolean(availableChoice(deviceId,devices))} value={facing} onChange={e=>{const f=e.target.value as 'user'|'environment';if(camera)void enableCamera(f);else{setFacing(f);setMirrored(f==='user');}}}><option value="user">전면 카메라</option><option value="environment">후면 카메라</option></select></label>
  {devices.length>1&&<label className="device-choice">카메라 장치<select aria-label="카메라 장치" disabled={active||saving||switching} value={availableChoice(deviceId,devices)} onChange={e=>{const id=e.target.value;setDeviceId(id);writeCameraDevice(browserStorage(),id);if(camera)void enableCamera(facing,id);}}><option value="">자동 (방향 기준)</option>{devices.map(d=><option key={d.id} value={d.id}>{deviceLabel(d)}</option>)}</select></label>}<HelpLink section="live" topic="camera" label="촬영 방법"/><SmoothingToggle/></div><VoiceFeedback frame={frame} active={state==='live'} exercise={exercise} follow={mode==='follow'} comparison={voiceComparison(diffs,!!refActive)}/>
 <div className="tab-switch live-mode" role="group" aria-label="실시간 분석 방식"><button type="button" aria-pressed={mode==='solo'} className={mode==='solo'?'active':''} disabled={active} onClick={()=>setMode('solo')}>혼자 운동</button><button type="button" aria-pressed={mode==='follow'} className={mode==='follow'?'active':''} disabled={active} onClick={()=>setMode('follow')}><Users size={14}/>영상 따라하기</button></div>
 {mode==='follow'?<div className={`follow-stage${following?'':' picking'}${following&&wide(refAspect)&&wide(mineAspect)?' stacked':''}`} style={following?{'--ref-ar':boxAspect(refAspect),'--cam-ar':boxAspect(mineAspect)} as CSSProperties:undefined}>
  <div className="follow-ref">{following?<><div className="follow-ref-video"><video key={followed!.url} ref={bindRef} src={followed!.url} className={refMirror?'mirror':''} playsInline muted loop={loop} preload="auto" onError={()=>{if(followed&&Date.now()-followed.at>60000)setRefetch(n=>n+1);else setError('따라 할 영상을 재생할 수 없습니다. 영상을 다시 선택해 주세요.');}}/><PoseCanvas frame={null} frames={followed!.analysis.frames} video={refEl} mirror={refMirror} angles exercise={exercise} color={expertColor}/><div className="camera-corner ref">기준 · {followed!.source.title}</div></div>
   <div className="follow-ref-tools"><button type="button" className="icon-button" aria-label={refPlaying?'기준 영상 일시정지':'기준 영상 재생'} disabled={state==='live'} onClick={()=>{const v=refVideo.current;if(!v)return;if(v.paused)v.play().catch(()=>{});else v.pause();}}>{refPlaying?<Pause size={16}/>:<Play size={16}/>}</button><button type="button" className="icon-button" aria-label="처음으로" disabled={state==='live'} onClick={()=>{if(refVideo.current){refVideo.current.currentTime=0;}}}><RotateCcw size={16}/></button>
    <label className="follow-tool"><span>속도</span><select value={refRate} onChange={e=>setRefRate(Number(e.target.value))}>{[.5,.75,1].map(r=><option key={r} value={r}>{r}×</option>)}</select></label>
    <label className="follow-tool check"><input type="checkbox" checked={loop} onChange={e=>setLoop(e.target.checked)}/>반복 재생</label>
    <label className="follow-tool check"><input type="checkbox" checked={refMirror} onChange={e=>setRefMirror(e.target.checked)}/><FlipHorizontal2 size={14} aria-hidden="true"/>좌우 반전</label>
    <label className="follow-tool lag" title="사람은 영상을 보고 조금 늦게 움직여요. 이 시간만큼 앞선 기준 자세와 비교합니다."><span>따라 하는 시간차 {lag.toFixed(1)}초</span><input type="range" min={LAG_RANGE.min} max={LAG_RANGE.max} step={LAG_RANGE.step} value={lag} onChange={e=>setLag(Number(e.target.value))}/></label>
    <button type="button" className="text-button" disabled={active} onClick={()=>{setSource(null);setStats(EMPTY_STATS);}}>다른 영상</button></div></>
   :loadingRef?<div className="follow-loading"><Loader2 size={22} className="spin"/>따라 할 영상을 불러오는 중</div>:<ReferencePicker exercise={exercise} onSelect={setSource} disabled={active} offline={APP_PREVIEW||offline||!health?.model_ready}/>}</div>
  {stage}</div>:stage}
 <div className="live-controls"><div className="exercise-select">{EXERCISES.map(e=><button key={e.id} disabled={active||saving} className={exercise===e.id?'selected':''} onClick={()=>setExercise(e.id)}>{e.name}</button>)}</div>{state==='live'?<button className="button button-danger" onClick={stop}><Square size={15}/>운동 종료</button>:countdown>0?<button className="button button-light" onClick={stop}>시작 취소</button>:mode==='follow'?<button className="button button-dark" disabled={!camera||!following||active||saving||!health?.model_ready} onClick={startFollow}>{state==='connecting'?<Loader2 size={17} className="spin"/>:<Users size={16}/>} {state==='connecting'?'연결 중':!following?'따라 할 영상을 골라 주세요':'따라하기 시작'}</button>:<button className="button button-dark" disabled={!camera||active||saving||!health?.model_ready} onClick={start}>{state==='connecting'?<Loader2 size={17} className="spin"/>:<Play size={16}/>} {state==='connecting'?'연결 중':APP_PREVIEW?'예시 재생 시작':'분석 시작'}</button>}</div>
 {error&&<div className="notice error" role="alert"><TriangleAlert size={18}/>{error}</div>}{exercise==='bench_press'&&!active&&<div className="notice"><TriangleAlert size={18}/><div>벤치프레스 실시간 횟수는 관절만으로 세서 실제보다 적게 나오는 경우가 많아요.<small>정확한 기록이 필요하면 벤치 바로 옆에서 찍은 영상을 영상 분석에 올려 원판으로 세어 주세요.</small></div></div>}{!health?.model_ready&&<div className="notice"><TriangleAlert size={18}/><div>분석 모델이 준비되면 시작할 수 있습니다.<small>{health?.model_status||'분석 서버 연결을 확인하고 있습니다.'}</small></div></div>}
 {recording&&<div className="recording-save"><div><Check size={20}/><div><strong>{APP_PREVIEW?'공개 예시 기록 · 웹 미리보기에서만 유지':'미저장 녹화 · 이 브라우저에 임시 보관 중'}</strong><span>{(recording.size/1024/1024).toFixed(1)} MB · 저장 후 반복별 분석과 3D 결과를 확인하세요.{snapshot.current?.source?` 따라 한 영상(${snapshot.current.source.title})과 자동으로 연결되어 결과 화면에서 바로 비교할 수 있어요.`:''}</span></div></div><button className="button button-dark" disabled={saving||active} onClick={save}>{saving?<Loader2 className="spin" size={17}/>:<Save size={17}/>} {saving?`저장 중 ${progress}%`:'운동 기록 저장'}</button><button className="text-button" disabled={saving||active} onClick={()=>{if(window.confirm('미저장 녹화를 지울까요?')){void (APP_PREVIEW?Promise.resolve():clearRecordingDraft(draftScope)).then(()=>{recordingId.current='';setRecording(null);chunks.current=[];}).catch(()=>setError('브라우저 임시 녹화를 지우지 못했어요. 다시 시도해 주세요.'));}}}>녹화 지우기</button></div>}
 <p className="privacy-note">{APP_PREVIEW?'웹 미리보기는 공개 녹화 영상과 미리 분석한 골격·횟수를 재생해요. 실제 카메라·마이크·녹화·추론 서버를 사용하지 않아요. 운동 기록 저장은 이 미리보기 안에서만 유지돼요.':(OFFLINE?'카메라 영상은 이 PC 안에서 분석합니다.':'분석 중에는 내 카메라 영상 프레임이 추론 서버로 전송됩니다.')+' 따라 할 영상은 이미 분석된 관절 정보를 사용합니다. 소리는 녹음하지 않으며, 녹화는 최대 60초까지 진행됩니다.'}</p>
 </section>{following?<FollowPanel exercise={exercise} live={live} waiting={live&&refWaiting} refEnded={live&&!refWaiting&&!!refEl?.ended} mine={live?frame:null} mineAspect={mineAspect} refFrame={refFrame} refAspect={refAspect} refMirror={refMirror} onRefMirror={setRefMirror} diff={diff} diffs={diffs} stats={stats} title={followed!.source.title}/>:<aside className="live-side"><section className="live-counter"><span className="eyebrow">반복 횟수</span><div className="rep-number">{frame?.rep_count??0}<span>회</span></div><span className="counter-phase">{state==='live'?(target?'운동자 찾는 중':angleCheck?'촬영 각도 확인 중':phaseLabel(frame?.phase||'unknown')):state==='stopped'?'운동 종료':'분석 대기'}</span><div className="counter-footer"><span className="tiny-dot"/>{target?'운동자를 정하면 횟수를 세요':angleCheck?'촬영 각도를 확인하면 횟수를 세요':frame?`관절 확인 ${Math.round((frame.quality||0)*100)}%`:'시작하면 실시간으로 표시됩니다'}</div></section></aside>}</div>;
}
