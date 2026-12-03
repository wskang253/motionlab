'use client';
import {SectionHeader} from './ui/PageHeader';
import {VIDEO_ACCEPT,videoFileError,willConvert,LIMIT_TEXT} from '../lib/uploadLimits';
import {PlateFields,DEFAULT_PLATE,validPlate} from './plate/PlateFields';
import {HelpLink} from './ui/HelpLink';
import {useEffect,useRef,useState} from 'react';
import {ArrowRight,Check,FileVideo,Loader2,UploadCloud,X,TriangleAlert} from 'lucide-react';
import {EXERCISES,decidedExercise,formatTime,type Exercise,type ExerciseChoice,type Reference,type Session} from '../lib/types';
import {api,upload} from '../lib/client';
import {OfflineDownloadInline} from './OfflineDownloadInline';
import {APP_PREVIEW,OFFLINE} from '../lib/build';
import {previewExample} from './preview/examples';

type Clip={file:File;duration:number|null;error:string;previewFailed?:boolean};
function ClipPicker({label,subtitle,clip,onChange,disabled,tone,exercise,onExampleExercise}:{label:string;subtitle:string;clip:Clip|null;onChange:(clip:Clip|null)=>void;disabled:boolean;tone:string;exercise:Exercise;onExampleExercise:(exercise:Exercise)=>void}){
 const input=useRef<HTMLInputElement>(null);
 const [url,setUrl]=useState(''),[drag,setDrag]=useState(false),[error,setError]=useState(''),[loadingExample,setLoadingExample]=useState(false);
 async function example(value:Exercise){if(disabled||loadingExample)return;setLoadingExample(true);setError('');try{const item=await previewExample(value);onExampleExercise(value);onChange({file:item.file,duration:item.analysis.duration_seconds,error:''});}catch(e){setError((e as Error).message);}finally{setLoadingExample(false);}}
 useEffect(()=>{if(!clip){setUrl('');return;}const link=URL.createObjectURL(clip.file);setUrl(link);return()=>URL.revokeObjectURL(link);},[clip?.file]);
 function choose(file?:File){if(APP_PREVIEW){setError('웹 미리보기에서는 아래의 공개 예시 영상을 선택해 주세요.');return;}if(!file||disabled)return;setError('');const problem=videoFileError(file);if(problem){setError(problem);return;}onChange({file,duration:null,error:''});}
 return <section className={`pair-upload-card ${tone}`}><header><span className="clip-role">{tone==='expert'?'기준':'나'}</span><h3>{label}</h3><p>{subtitle}</p></header>
 <input ref={input} type="file" hidden disabled={APP_PREVIEW} aria-label={`${label} 파일 선택`} accept={VIDEO_ACCEPT} onChange={e=>{choose(e.target.files?.[0]);e.target.value='';}}/>
 {APP_PREVIEW&&<div className="preview-example-picker"><p className="privacy-note">미리 분석한 영상 불러오기 · 공개용 실제 영상 3개로 기능을 체험해요.</p><div className="exercise-options" role="group" aria-label={`${label} 공개 예시 선택`}>{EXERCISES.map(e=><button type="button" key={e.id} className={`exercise-option ${clip&&exercise===e.id?'selected':''}`} disabled={disabled||loadingExample} onClick={()=>void example(e.id)}><strong>{e.name}</strong>{loadingExample&&exercise===e.id&&<Loader2 size={16} className="spin"/>}</button>)}</div></div>}
 {clip?<><div className="pair-preview"><video src={url||undefined} controls playsInline preload="metadata" onLoadedMetadata={e=>{const d=e.currentTarget.duration;onChange({...clip,duration:Number.isFinite(d)&&d>0?d:0,error:d>180&&Number.isFinite(d)?'영상은 180초 이하여야 합니다.':''});}} onError={()=>onChange({...clip,duration:clip.duration??0,error:'',previewFailed:true})}/></div><div className="file-summary"><FileVideo size={18}/><div><strong>{clip.file.name}</strong><span>{(clip.file.size/1024/1024).toFixed(1)} MB · {clip.duration?formatTime(clip.duration):willConvert(clip.file)||clip.previewFailed?'서버에서 확인':'길이 확인'}</span>{(willConvert(clip.file)||clip.previewFailed)&&<span className="convert-note">올린 뒤 서버가 MP4로 줄여 저장해요. 이 브라우저에서 미리보기가 안 될 수 있어요.</span>}</div><button className="icon-button" aria-label={`${label} 제거`} disabled={disabled} onClick={()=>{onChange(null);setError('');}}><X size={18}/></button></div></>:<button className={`pair-drop ${drag?'dragging':''}`} disabled={disabled||loadingExample} onClick={()=>APP_PREVIEW?void example(exercise):input.current?.click()} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);choose(e.dataTransfer.files[0]);}}><UploadCloud size={30}/><strong>{APP_PREVIEW?'미리 분석한 영상 불러오기':`${label} 선택`}</strong><span>{APP_PREVIEW?'위에서 종목을 고르거나 눌러 현재 종목을 불러오세요':'클릭하거나 영상을 끌어 놓으세요'}</span><small>{LIMIT_TEXT}</small></button>}
 {(error||clip?.error)&&<p className="notice error" role="alert">{error||clip?.error}</p>}</section>;
}
export function UploadPanel({onUploaded}:{onUploaded:(session:Session)=>void}){
 const [mine,setMine]=useState<Clip|null>(null),[expert,setExpert]=useState<Clip|null>(null),[compare,setCompare]=useState(false),[exercise,setExercise]=useState<ExerciseChoice>('squat');
 const [busy,setBusy]=useState(false),[progress,setProgress]=useState(0),[stage,setStage]=useState(''),[error,setError]=useState(''),[title,setTitle]=useState('');
 const [saved,setSaved]=useState<Session|null>(null),[savedExpert,setSavedExpert]=useState<Reference|null>(null);
 const [plate,setPlate]=useState({...DEFAULT_PLATE}),[refPlate,setRefPlate]=useState({...DEFAULT_PLATE});
 const abort=useRef<(()=>void)|null>(null);
 useEffect(()=>()=>abort.current?.(),[]);
 const valid=(clip:Clip|null)=>!!clip&&clip.duration!==null&&!clip.error;
 /** Why the submit button is disabled, shown next to it (empty when it can be pressed). */
 const clipReason=(clip:Clip|null,who:string)=>!clip?`${who}을 선택하세요.`:clip.error?`${who}을 열 수 없어요. 다른 파일을 선택하세요.`:clip.duration===null?`${who} 정보를 읽고 있어요.`:'';
 async function submit(){if(busy||!valid(mine)||(compare&&!valid(expert))||!validPlate(plate)||(compare&&!validPlate(refPlate)))return;setBusy(true);setError('');
  try{
   let own=saved,ref=savedExpert;
   if(!own){setStage(APP_PREVIEW?'미리 분석한 내 영상 불러오기':'내 운동 영상 업로드');setProgress(0);const form=new FormData();form.append('file',mine!.file);form.append('plate_options',JSON.stringify(plate));form.append('exercise',exercise);form.append('title',title.trim()||mine!.file.name.replace(/\.[^.]+$/,''));const task=upload<{session:Session}>('/sessions/upload',form,setProgress);abort.current=task.abort;own=(await task.promise).session;setSaved(own);}
   if(compare&&!ref){setStage(APP_PREVIEW?'미리 분석한 기준 영상 불러오기':'기준 영상 업로드');setProgress(0);const form=new FormData();form.append('file',expert!.file);form.append('plate_options',JSON.stringify(refPlate));form.append('exercise',exercise);form.append('title',expert!.file.name.replace(/\.[^.]+$/,''));const task=upload<{reference:Reference}>('/references',form,setProgress);abort.current=task.abort;ref=(await task.promise).reference;setSavedExpert(ref);}
   if(compare&&ref){setStage('두 영상 연결');await api(`/sessions/${own.id}/reference`,{method:'POST',body:JSON.stringify({reference_id:ref.id})});}
   onUploaded(own);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);abort.current=null;}
 }
 return <section className="panel pair-upload"><SectionHeader title="분석할 영상을 선택해 주세요" description={APP_PREVIEW?'공개된 실제 영상과 미리 분석한 결과로 앱을 직접 사용해 보세요.':'내 영상만 올려도 분석할 수 있어요.'}/>
 <div className="pair-mode tab-switch" role="group" aria-label="영상 분석 방식"><button disabled={busy||!!saved} aria-pressed={!compare} className={!compare?'active':''} onClick={()=>setCompare(false)}>내 영상만 분석</button><button disabled={busy||!!saved} aria-pressed={compare} className={compare?'active':''} onClick={()=>setCompare(true)}>기준 영상도 함께 올리기</button></div>
 {/* Three ways reach the same comparison; each says which one it is (2026-11-08 audit). */}
 <p className="pair-mode-note">{compare?'두 영상을 한 번에 올려 바로 비교해요. 이미 올린 기록과 비교하려면 결과 화면의 "기준 영상과 비교"나 메뉴의 "이전·이후 비교"를 쓰세요.':'기준 영상은 나중에 결과 화면의 "기준 영상과 비교"에서 붙일 수 있어요.'}</p>
 <div className={`pair-upload-grid ${!compare?'single':''}`}><ClipPicker label="내 운동 영상" subtitle="비교하고 싶은 내 동작을 올려주세요." tone="mine" exercise={decidedExercise(exercise)} onExampleExercise={e=>{setExercise(e);if(e!==exercise)setExpert(null);}} clip={mine} onChange={setMine} disabled={busy||!!saved}/>{compare&&<ClipPicker label="기준 영상" subtitle="기준으로 삼고 싶은 동작을 올려주세요." tone="expert" exercise={decidedExercise(exercise)} onExampleExercise={e=>{setExercise(e);if(e!==exercise)setMine(null);}} clip={expert} onChange={setExpert} disabled={busy||!!savedExpert}/>}</div>
 <div className="pair-form"><div><span className="field-label" id="upload-exercise-label">운동 종목</span><div className="exercise-options" role="group" aria-labelledby="upload-exercise-label">{EXERCISES.map(e=><button key={e.id} disabled={busy||!!saved} aria-pressed={exercise===e.id} className={`exercise-option ${exercise===e.id?'selected':''}`} onClick={()=>{setExercise(e.id);if(APP_PREVIEW){setMine(null);setExpert(null);}}}><strong>{e.name}</strong>{exercise===e.id&&<Check size={16}/>}</button>)}{!APP_PREVIEW&&<button disabled={busy||!!saved} aria-pressed={exercise==='auto'} aria-describedby="upload-auto-note" className={`exercise-option ${exercise==='auto'?'selected':''}`} onClick={()=>setExercise('auto')}><strong>자동 인식</strong>{exercise==='auto'&&<Check size={16}/>}</button>}</div>{exercise==='auto'&&<p className="privacy-note" id="upload-auto-note">분석을 시작할 때 영상 앞 10초 동작을 팀이 학습한 ST-GCN/TCN 모델로 보고 종목을 정해요(팀 시험 영상 73개 중 68개 맞음). {compare?'두 영상은 먼저 정해진 쪽 종목으로 함께 분석해요. ':''}틀리면 결과 화면에서 종목을 바꿔 다시 분석할 수 있어요.</p>}</div><label className="text-field">기록 이름<input value={title} maxLength={100} disabled={busy||!!saved} onChange={e=>setTitle(e.target.value)} placeholder="예: 스쿼트 자세 비교"/></label></div>
 <PlateFields value={plate} onChange={setPlate} disabled={APP_PREVIEW||busy||!!saved}/>{compare&&<PlateFields value={refPlate} onChange={setRefPlate} disabled={APP_PREVIEW||busy||!!savedExpert} label="기준 영상"/>}<p className="plate-capture-note">{APP_PREVIEW&&<>이 체험은 원판 450mm·무게와 키 미입력으로 분석한 결과를 사용해요. 설정을 바꾼 재분석은 오프라인판에서 할 수 있어요. </>}카메라를 고정하고 측면에서 원판 전체와 전신이 보이도록 촬영해 주세요. 원판 지름이 다르면 거리·속도 추정값도 달라집니다.</p>
 <HelpLink section="upload" topic="upload-limits" label="촬영 방법·파일 제한"/>
 {!OFFLINE&&<OfflineDownloadInline/>}
 {error&&<div className="notice error" role="alert"><TriangleAlert size={18}/><div>{error}{saved&&<small>내 영상은 이미 저장됐습니다. 다시 시도하면 남은 업로드·연결부터 진행합니다.</small>}</div></div>}
 {busy&&<div className="upload-progress" aria-live="polite"><div><strong>{stage}</strong><span>{progress}%</span></div><div className="progress-track"><i style={{width:`${progress}%`}}/></div><button className="text-button" onClick={()=>abort.current?.()}>전송 중단</button></div>}
 <div className="form-footer"><div className="pair-submit">{saved&&!busy&&error&&<button className="text-button" onClick={()=>onUploaded(saved)}>저장된 내 기록 열기</button>}{(()=>{const reason=busy?'':clipReason(mine,'내 영상')||(compare?clipReason(expert,'기준 영상'):'')||(!validPlate(plate)?'내 영상의 원판 지름을 확인하세요.':'')||(compare&&!validPlate(refPlate)?'기준 영상의 원판 지름을 확인하세요.':'');return reason?<p className="submit-reason" id="upload-submit-reason" role="status">{reason}</p>:null;})()}<button className="button button-dark" aria-describedby="upload-submit-reason" disabled={busy||!valid(mine)||(compare&&!valid(expert))||!validPlate(plate)||(compare&&!validPlate(refPlate))} onClick={submit}>{busy?<Loader2 size={18} className="spin"/>:<ArrowRight size={18}/>} {busy?(APP_PREVIEW?'불러오는 중':'업로드 중'):saved?'남은 작업 다시 시도':APP_PREVIEW?(compare?'두 영상 비교 결과 열기':'미리 분석한 결과 열기'):compare?'두 영상 비교 분석':'내 영상 분석'}</button></div></div>
 </section>;
}
