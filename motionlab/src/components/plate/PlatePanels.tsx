'use client';
import {VIDEO_ACCEPT} from '../../lib/uploadLimits';
/* Static panels of the plate report. Memoised: they do not depend on the playback clock. */
import {memo,type ReactNode} from 'react';
import {EXERCISES,exerciseName,type Exercise,type ExerciseDetection,type PlateAnalysis,type PlateOptions,type PlateRep,type Reference,type Session} from '../../lib/types';
import {plateAt,plateFormat as fmt,plateMean as mean,plateMedian as median,speedRange,type PlateGeo} from '../../lib/plate';
import {PersonPicker} from '../PersonPicker';
import {PlateFields,validPlate} from './PlateFields';
import type {Linked} from './usePlateData';
import {SmoothingToggle} from '../ui/SmoothingToggle';

export function PlateOverlay({plate,time,who}:{plate:PlateAnalysis;time:number;who:'user'|'ref'}){
 const current=plateAt(plate,time),rep=plate.repetitions.find(r=>time>=r.start-.25&&time<=r.back+.6);
 const paths:string[]=[];
 if(rep){let path='',last=-Infinity;for(const f of plate.frames){if(f.time<rep.start-.25||f.time>time)continue;if(!f.center||f.time-last>.2){if(path)paths.push(path);path='';}if(f.center){path+=`${path?' L':'M'}${f.center[0]} ${f.center[1]}`;last=f.time;}}if(path)paths.push(path);}
 const color=who==='ref'?'#4F8CFF':'#C6F432',sw=Math.max(2,plate.width/320);
 const radius=current?.box?((current.box[2]-current.box[0])+(current.box[3]-current.box[1]))/4:0;
 return <svg className="plate-overlay" viewBox={`0 0 ${plate.width} ${plate.height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">{paths.map((d,i)=><path key={i} d={d} fill="none" stroke={color} strokeWidth={sw*1.3} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={who==='ref'?`${sw*4} ${sw*3}`:undefined}/>)}{current?.center&&<><circle cx={current.center[0]} cy={current.center[1]} r={radius} fill="none" stroke={color} strokeWidth={sw} opacity=".9"/><circle cx={current.center[0]} cy={current.center[1]} r={sw*2} fill={color}/></>}</svg>;
}

const angleText=(p:PlateAnalysis,geo?:PlateGeo|null)=>{const reliable=geo?geo.angle_reliable:p.geometry.angle_reliable,deg=geo?geo.cam_angle:p.geometry.angle_deg;return reliable?`${Math.round(deg)}°`:'측정 어려움';};

/** Heading chips and the four KPIs (team buildKpis). */
/** Exercise chip: chosen by the user, or 종목 자동 인식 (team model probability, or followed the compared record). */
function exerciseChip(exercise:Exercise,detection?:ExerciseDetection|null){
 if(!detection)return `선택한 종목 · ${exerciseName(exercise)}`;
 if(detection.source==='linked')return `자동 인식 · ${exerciseName(exercise)} (비교 영상 종목을 따름${detection.model_exercise?` · 이 영상만으로는 ${exerciseName(detection.model_exercise)}로 확실하지 않음`:detection.recognition==='failed'?' · 이 영상만으로는 알아보지 못함':detection.recognition==='unavailable'?' · 인식 모델이 없어 확인하지 못함':''})`;
 const p=detection.probabilities?.[exercise];
 return `자동 인식 · ${exerciseName(exercise)}${p!=null?` ${Math.round(p*100)}%`:''}${detection.confident===false?' · 확실하지 않음':''}`;
}

/** Re-analyse with another exercise (a wrong automatic guess or a wrong pick); only on the owner's request. */
function ExerciseChange({exercise,onChange,busy}:{exercise:Exercise;onChange:(e:Exercise)=>void;busy?:boolean}){
 return <label className="plate-exercise-change">종목 바꾸기<select value="" disabled={busy} onChange={e=>{const v=e.target.value as Exercise;e.target.value='';if(v)onChange(v);}}>
  <option value="">다시 분석할 종목</option>{EXERCISES.filter(e=>e.id!==exercise).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>;
}

export const PlateHeader=memo(function PlateHeader({exercise,plate,other,refRepNo,userGeo,refGeo,jointAdded=0,refJointAdded=0,detection,onChangeExercise,busy}:{exercise:Exercise;plate:PlateAnalysis;other?:PlateAnalysis;refRepNo?:number;userGeo?:PlateGeo|null;refGeo?:PlateGeo|null;
 detection?:ExerciseDetection|null;onChangeExercise?:(e:Exercise)=>void;busy?:boolean;
 /** Repetitions the joint path counted while the plate was not seen (count_paths); they have no plate measurements. */
 jointAdded?:number;refJointAdded?:number;}){
 const reps=plate.repetitions,hasRef=!!other,sp=speedRange(reps),refSp=other?speedRange(other.repetitions):null;
 const total=reps.length+jointAdded,refTotal=other?other.repetitions.length+refJointAdded:0;
 const cmp=(content:ReactNode,alone:string)=>hasRef?<><span className="plate-dash"/>기준 {content}</>:alone;
 const range=(r:readonly [number,number]|null)=>r?`${fmt(r[0],2)}–${fmt(r[1],2)}`:'—';
 const dead=exercise==='deadlift';
 const tempo=(rs:readonly PlateRep[])=>{if(!rs.length)return '—';const d=median(rs.map(r=>r.down)),u=median(rs.map(r=>r.up));return dead?`${fmt(u,2)} · ${fmt(d,2)}`:`${fmt(d,2)} · ${fmt(u,2)}`;};
 return <>
  <div className="plate-report-heading"><div><span className="eyebrow">내 세트 {total}회{hasRef?` · 기준 영상 ${refTotal}회`:''}</span><h2 id="compare-heading" tabIndex={-1}>{exerciseName(exercise)} {hasRef?'비교 리포트':'기록 리포트'}</h2></div>
   <div className="plate-badges"><span className={detection?.confident===false?'unsure':undefined}>{exerciseChip(exercise,detection)}</span>{detection?.linked_mismatch&&detection.linked&&<span className="unsure">비교 영상은 {exerciseName(detection.linked)} · 종목이 달라 비교하지 않아요</span>}{onChangeExercise&&<ExerciseChange exercise={exercise} onChange={onChangeExercise} busy={busy}/>}<span><b/>원판 추적 {fmt(Math.min(plate.tracking_ratio,other?.tracking_ratio??1)*100,0)}%</span><span><b/>카메라 각도 {angleText(plate,userGeo)}{other?` / ${angleText(other,refGeo)}`:''}</span>{hasRef&&<span className="ref"><b/>기준 {refRepNo??'—'}회차</span>}</div></div>
  <div className="plate-kpis">
   <div className="plate-hero"><div><span>횟수</span><strong>{total}<small>회</small></strong></div><p>원판 {reps.length}회{jointAdded>0?` + 관절 ${jointAdded}회`:''}{hasRef?<> · 기준 영상 <b>{refTotal}</b>회 (원판 {other.repetitions.length}회{refJointAdded>0?` + 관절 ${refJointAdded}회`:''})</>:null}</p></div>
   <div><span>평균 깊이 (원판 이동)</span><strong>{fmt(mean(reps.map(r=>r.rom_cm)))}<small>cm</small></strong><p>{cmp(<><b>{fmt(other?mean(other.repetitions.map(r=>r.rom_cm)):null)}</b> cm</>,'원판이 위아래로 움직인 거리')}</p></div>
   <div><span>올리는 평균 속도</span><strong>{range(sp)}<small>m/s</small></strong><p>{cmp(<><b>{range(refSp)}</b> m/s</>,'완료 반복별 평균')}</p></div>
   {/* 2026-11-08: the fourth headline is a plate measurement (tempo). The joint angle used to sit here, but it is an
       unvalidated 3D estimate; it stays in "포지션별 자세" with its repeat count. The speed loss is card 1 and a table column. */}
   <div><span>템포 ({dead?'올림 · 내림':'내림 · 올림'})</span><strong>{tempo(reps)}<small>초</small></strong><p>{cmp(<><b>{tempo(other?.repetitions??[])}</b> 초</>,'회차 중앙값')}</p></div>
  </div>
  {(jointAdded>0||(hasRef&&refJointAdded>0))&&<p className="plate-note">원판 지표 대상: 내 영상 {reps.length}회{hasRef?` · 기준 영상 ${other.repetitions.length}회`:''}. 깊이·속도·템포와 회차별 비교는 원판으로 센 반복만 사용해요.</p>}
 </>;
});

export function PlateReferencePicker({referenceId,choices,linked,hasPlateRef,options,onOptions,uploading,error,onLink,onUpload,onAbort,onRetry,onChosen,crossed=null}:{referenceId:string|null;choices:(Session|Reference)[];linked:Linked|null;hasPlateRef:boolean;options:PlateOptions;onOptions:(o:PlateOptions)=>void;uploading:number|null;error:string;onLink:(id:string|null)=>void;onUpload:(f?:File)=>void;onAbort:()=>void;onRetry:()=>void;onChosen:()=>void;
 /** RV-10: the connected record was analysed as another exercise ({other, mine}); it is not compared. */
 crossed?:{other:Exercise;mine:Exercise}|null}){
 const record=linked?.record;
 return <section className="panel plate-reference-picker"><h3>기준 영상</h3>
  {crossed&&<p className="notice" role="status">연결한 영상은 {exerciseName(crossed.other)}, 내 영상은 {exerciseName(crossed.mine)}(으)로 분석돼 종목이 달라 비교하지 않아요. 내 영상 종목이 틀렸다면 위의 종목 바꾸기로 다시 분석하고, 맞다면 같은 종목의 영상을 골라 주세요.</p>}
  <label>저장한 기준·내 기록<select aria-label="비교할 영상" value={referenceId??''} onChange={e=>onLink(e.target.value||null)}><option value="">내 영상만 보기 (기록 리포트)</option>{referenceId&&!choices.some(c=>c.id===referenceId)&&<option value={referenceId}>{record?.title||'연결된 영상'}</option>}{choices.map(c=>{const empty=c.status==='completed'&&!c.rep_count;return <option key={c.id} value={c.id} disabled={empty&&c.id!==referenceId}>{c.title} · {empty?'반복 없음 · 비교 불가':`${c.rep_count??'—'}회`}{c.plate_options?'':' · 관절 기반 이전 분석'}</option>;})}</select></label>
  {linked&&record&&record.status!=='completed'&&<div className="plate-reference-state"><p role="status">기준 영상 · {record.stage} {fmt(record.progress,0)}%</p>
   {record.status==='needs_selection'&&<PersonPicker kind={linked.kind} id={record.id} videoUrl={linked.video_url} selection={linked.selection??null} onChosen={onChosen}/>}
   {['failed','cancelled'].includes(record.status)&&<><p>{record.error}</p><button className="cmp-btn" onClick={onRetry}>기준 영상 다시 분석</button></>}</div>}
  {linked?.analysis?.plate&&linked.analysis.plate.repetitions.length===0&&<p className="notice">이 기준 영상에서는 완료 반복을 찾지 못해 비교하지 않고 내 기록만 보여 줘요. 다른 기준 영상을 골라 주세요.</p>}
  {linked?.analysis&&!linked.analysis.plate&&<p className="notice">{linked.analysis.count_source==='joint'?'이 기준 영상은 원판을 찾지 못해 관절 움직임으로만 분석됐어요. 원판 비교를 하려면 원판 전체가 옆에서 보이는 영상으로 다시 올려 주세요.':'이 기록은 관절 기반의 이전 분석이에요. 원판 수치·포지션 비교를 하려면 아래에서 원판 설정과 함께 다시 올려 주세요.'}</p>}
  <details><summary>새 기준 영상 업로드</summary><PlateFields value={options} onChange={onOptions} label="기준 영상" disabled={uploading!==null}/>
   <input aria-label="새 기준 영상 파일" type="file" accept={VIDEO_ACCEPT} disabled={uploading!==null||!validPlate(options)} onChange={e=>{onUpload(e.target.files?.[0]);e.target.value='';}}/>
   {uploading!==null&&<p role="status">전송 {uploading}% <button className="cmp-btn" onClick={onAbort}>전송 취소</button></p>}</details>
  {error&&<p className="notice error" role="alert">{error}</p>}</section>;
}

/** Skeleton settings at the top of the explanation rail (sticky on desktop; first panel when stacked at <=900px). */
export function PlateSettingsAside({open,onOpen,skeleton,onSkeleton,angles,onAngles,show3d,onShow3d,poses,options}:{open:boolean;onOpen:(v:boolean)=>void;skeleton:boolean;onSkeleton:(v:boolean)=>void;angles:boolean;onAngles:(v:boolean)=>void;show3d:boolean;onShow3d:(v:boolean)=>void;poses:ReactNode;options:PlateOptions}){
 return <div className="plate-settings"><details open={open} onToggle={e=>onOpen(e.currentTarget.open)}><summary>골격 설정</summary><div className="plate-settings-body">
  <label><input type="checkbox" checked={skeleton} onChange={e=>onSkeleton(e.target.checked)}/>2D 골격 표시</label>
  <label><input type="checkbox" checked={angles} disabled={!skeleton} onChange={e=>onAngles(e.target.checked)}/>관절 각도 표시</label>
  <SmoothingToggle plain/>
  <label><input type="checkbox" checked={show3d} onChange={e=>onShow3d(e.target.checked)}/>3D 골격 보기</label>{poses}<hr/>
  <h4>분석에 사용한 값</h4><dl><dt>원판 지름</dt><dd>{options.plate_mm} mm</dd><dt>바 무게</dt><dd>{options.load_kg==null?'입력 안 함':`${options.load_kg} kg`}</dd><dt>키</dt><dd>{options.height_cm==null?'입력 안 함':`${options.height_cm} cm`}</dd></dl>
  <p className="plate-note">횟수·깊이·템포·속도는 원판 추적으로, 골격과 각도는 RTMPose·VideoPose3D 추정으로 계산합니다.</p><p className="plate-note">추적 비율은 좌표가 남은 프레임의 비율이며 검출 정확도나 자세 점수가 아닙니다.</p></div></details></div>;
}
