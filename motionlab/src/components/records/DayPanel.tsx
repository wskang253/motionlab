'use client';
import {useState} from 'react';
import {ArrowUpRight,Clock,GitCompare,Pencil,Plus,Trash2} from 'lucide-react';
import {exerciseName,inputTypeName,type Session} from '../../lib/types';
import {EntryForm} from './EntryForm';
import {JOINT_LABEL,SOURCE_LABEL,emptyForm,entryVolume,formatAngle,formatDayLong,formatKg,formatSeconds,formatTracking,formatVolume,formFromEntry,summarizeDay,type WorkoutEntry,type WorkoutInput} from '../../lib/workouts';
type Props={date:string;today:string;entries:WorkoutEntry[];sessions:Session[];loading:boolean;
 onCreate:(value:WorkoutInput)=>Promise<void>;onUpdate:(id:string,patch:Partial<WorkoutInput>)=>Promise<void>;onDelete:(id:string)=>Promise<void>;
 onOpenSession:(id:string)=>void;onCompare:(sessionId:string)=>void};
export function DayPanel({date,today,entries,sessions,loading,onCreate,onUpdate,onDelete,onOpenSession,onCompare}:Props){
 const [adding,setAdding]=useState(false),[editing,setEditing]=useState<string|null>(null);
 const s=summarizeDay(entries),future=date>today;
 return <section className="panel rec-day-panel" aria-labelledby="rec-day-heading">
  <div className="rec-day-head">
   <div><span className="eyebrow">{date===today?'오늘':'선택한 날'}</span><h2 id="rec-day-heading">{formatDayLong(date)}</h2>
    <p className="muted small">{s.entries?`운동 ${s.entries}건 · ${s.sets}세트 · 총 ${s.reps}회${s.volume?` · 볼륨 ${formatVolume(s.volume)}`:''}`:loading?'기록을 불러오는 중…':'아직 기록이 없어요.'}</p></div>
   {!adding&&<button type="button" className="button button-dark button-sm" onClick={()=>{setAdding(true);setEditing(null);}}><Plus size={14}/>운동 추가</button>}
  </div>
  {s.hasDemo&&<p className="rec-demo-note"><span className="rec-badge demo">더미</span>이 날에는 연습용 더미 기록이 있어요. 실제 운동이나 분석 결과가 아니에요.</p>}
  {adding&&<EntryForm key={`new-${date}`} date={date} mode="create" initial={emptyForm(entries[0]?.exercise)} sessions={sessions} onCancel={()=>setAdding(false)} onSubmit={async v=>{await onCreate(v);setAdding(false);}}/>}
  {adding&&future&&<p className="muted small rec-future">미래 날짜예요. 계획을 미리 적어 둘 수 있어요.</p>}
  {entries.length?<ul className="rec-entries" role="list">{entries.map(e=>editing===e.id
   ?<li key={e.id}><EntryForm date={e.date} mode="edit" locked={e.source==='auto'} initial={formFromEntry(e)} sessions={sessions} onCancel={()=>setEditing(null)}
     onSubmit={async v=>{await onUpdate(e.id,e.source==='auto'?{sets:v.sets,weight_kg:v.weight_kg,rpe:v.rpe,duration_minutes:v.duration_minutes,memo:v.memo}:v);setEditing(null);}}/></li>
   :<li key={e.id}><EntryCard entry={e} onEdit={()=>{setEditing(e.id);setAdding(false);}} onDelete={()=>onDelete(e.id)} onOpenSession={onOpenSession} onCompare={onCompare}/></li>)}</ul>
  :!adding&&!loading&&<div className="inline-empty rec-day-empty"><p>{future?'아직 오지 않은 날이에요.':'이 날의 운동 기록이 없어요.'}</p><span>영상을 분석하면 영상을 올린 날짜에 자동으로 기록되고, ‘운동 추가’로 직접 적을 수도 있어요.</span></div>}
 </section>;
}
function EntryCard({entry:e,onEdit,onDelete,onOpenSession,onCompare}:{entry:WorkoutEntry;onEdit:()=>void;onDelete:()=>Promise<void>;onOpenSession:(id:string)=>void;onCompare:(id:string)=>void}){
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const m=e.metrics,volume=entryVolume(e),demo=e.source==='demo',linked=e.session&&e.session_id?e.session:null;
 async function remove(){setBusy(true);setError('');try{await onDelete();}catch(err){setError((err as Error).message||'삭제하지 못했어요.');setBusy(false);}}
 return <article className={`rec-entry ${e.source}`} aria-label={`${exerciseName(e.exercise)} ${SOURCE_LABEL[e.source]}`}>
  <header><span className={`rec-ex ${e.exercise}`}><i className={`rec-dot ${e.exercise}`} aria-hidden="true"/>{exerciseName(e.exercise)}</span><span className={`rec-badge ${e.source}`}>{SOURCE_LABEL[e.source]}</span>
   <span className="rec-entry-tools"><button type="button" className="icon-button" onClick={onEdit} aria-label="기록 수정" disabled={busy}><Pencil size={15}/></button><button type="button" className="icon-button" onClick={()=>setConfirm(true)} aria-label="기록 삭제" disabled={busy}><Trash2 size={15}/></button></span></header>
  <p className="rec-entry-main"><strong>{e.sets}세트 × {e.reps}회</strong>{e.weight_kg!=null&&<span>{formatKg(e.weight_kg)}</span>}{volume>0&&<span>볼륨 {formatVolume(volume)}</span>}{e.rpe!=null&&<span>RPE {e.rpe}</span>}{e.duration_minutes!=null&&<span><Clock size={12} aria-hidden="true"/>{e.duration_minutes}분</span>}</p>
  {e.memo&&<p className="rec-entry-memo">{e.memo}</p>}
  {linked&&<div className="rec-entry-session"><span><small>{e.source==='auto'?'분석 영상에서 자동 기록':'연결된 분석 영상'}</small><strong>{linked.title||'제목 없음'}</strong><small>{inputTypeName(linked.input_type)}{linked.rep_count!=null?` · 추정 ${linked.rep_count}회`:''}</small></span>
   <span className="rec-entry-actions"><button type="button" className="button button-light button-sm" onClick={()=>onOpenSession(linked.id)}>결과 보기<ArrowUpRight size={13}/></button>{linked.status==='completed'&&<button type="button" className="button button-light button-sm" onClick={()=>onCompare(linked.id)}><GitCompare size={13}/>내 기록과 비교</button>}</span></div>}
  {m&&(m.avg_rep_seconds!=null||m.min_angle!=null||m.tracking!=null)&&<>
   <dl className="rec-metrics">
    <div><dt>평균 반복 시간</dt><dd>{formatSeconds(m.avg_rep_seconds)}</dd></div>
    <div><dt>최저 {m.primary_joint?JOINT_LABEL[m.primary_joint]??'관절':'관절'} 각도</dt><dd>{formatAngle(m.min_angle)}</dd></div>
    <div><dt>추적 신뢰도</dt><dd>{formatTracking(m.tracking)}</dd></div>
   </dl>
   <p className="rec-metric-note">{demo?'더미 수치예요. 실제 영상 분석 결과가 아니에요.':'추정값이에요. 업로드 영상의 횟수는 원판 추적, 웹캠은 RTMPose 관절로 셉니다. 추적 신뢰도는 대상이 안정적으로 보인 프레임 비율이며 자세 점수가 아니에요.'}</p></>}
  {confirm&&<div className="rec-confirm" role="alert"><span>이 기록을 삭제할까요?{e.source==='auto'?' 분석 영상은 지워지지 않아요.':''}</span><span><button type="button" className="button button-light button-sm" onClick={()=>setConfirm(false)} disabled={busy}>취소</button><button type="button" className="button button-danger button-sm" onClick={remove} disabled={busy}>{busy?'삭제 중…':'삭제'}</button></span></div>}
  {error&&<div className="notice error" role="alert">{error}</div>}
 </article>;
}
