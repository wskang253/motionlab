'use client';
import {useId,useState,type FormEvent} from 'react';
import {Check,X} from 'lucide-react';
import {EXERCISES,formatDateTime,type Exercise,type Session} from '../../lib/types';
import {formatDayLong,validateWorkoutForm,type FormErrors,type WorkoutForm,type WorkoutInput} from '../../lib/workouts';
type Props={date:string;initial:WorkoutForm;mode:'create'|'edit';
 /** Auto entries: exercise, reps and the linked analysis are owned by the server. */
 locked?:boolean;sessions:Session[];onSubmit:(value:WorkoutInput)=>Promise<void>;onCancel:()=>void};
export function EntryForm({date,initial,mode,locked=false,sessions,onSubmit,onCancel}:Props){
 const [form,setForm]=useState<WorkoutForm>(initial),[errors,setErrors]=useState<FormErrors>({}),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const uid=useId(),id=(k:string)=>`${uid}-${k}`;
 const set=(k:keyof WorkoutForm,v:string)=>{setForm(f=>{const next={...f,[k]:v};if(k==='exercise'&&f.session_id&&!sessions.some(s=>s.id===f.session_id&&s.exercise===v))next.session_id='';return next;});setErrors(e=>({...e,[k]:undefined}));};
 const linkable=sessions.filter(s=>s.status==='completed'&&s.exercise===form.exercise).sort((a,b)=>b.created_at.localeCompare(a.created_at));
 async function submit(e:FormEvent){
  e.preventDefault();setError('');
  const result=validateWorkoutForm(date,form);
  if(!result.ok){setErrors(result.errors);const first=Object.keys(result.errors)[0];document.getElementById(id(first))?.focus();return;}
  setSaving(true);try{await onSubmit(result.value);}catch(err){setError((err as Error).message||'저장하지 못했어요.');}finally{setSaving(false);}
 }
 const field=(k:keyof WorkoutForm,label:string,props:{unit?:string;min?:number;max?:number;step?:string;disabled?:boolean;placeholder?:string;required?:boolean})=>
  <div className={`rec-field${errors[k]?' invalid':''}`}><label htmlFor={id(k)}>{label}{!props.required&&<span>선택</span>}</label>
   <div className="rec-input"><input id={id(k)} type="number" inputMode="decimal" min={props.min} max={props.max} step={props.step??'1'} value={form[k]} disabled={props.disabled||saving} placeholder={props.placeholder} required={props.required}
    aria-invalid={!!errors[k]} aria-describedby={errors[k]?id(`${k}-err`):undefined} onChange={e=>set(k,e.target.value)}/>{props.unit&&<span aria-hidden="true">{props.unit}</span>}</div>
   {errors[k]&&<small id={id(`${k}-err`)} className="rec-field-error">{errors[k]}</small>}</div>;
 return <form className="rec-form" onSubmit={submit} noValidate aria-label={mode==='create'?'운동 추가':'운동 기록 수정'}>
  <div className="rec-form-head"><strong>{mode==='create'?'운동 추가':'기록 수정'}</strong><span>{formatDayLong(date)}</span></div>
  {locked&&<p className="rec-form-note">분석 영상에서 자동으로 기록된 항목이에요. 종목·반복 수·연결된 영상은 분석 결과를 따르고, 무게·세트·RPE·시간·메모만 고칠 수 있어요.</p>}
  <div className="rec-form-grid">
   <div className={`rec-field wide${errors.exercise?' invalid':''}`}><label htmlFor={id('exercise')}>종목</label>
    <select id={id('exercise')} value={form.exercise} disabled={locked||saving} onChange={e=>set('exercise',e.target.value as Exercise)}>{EXERCISES.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
    {errors.exercise&&<small className="rec-field-error">{errors.exercise}</small>}</div>
   {field('sets','세트',{min:1,max:50,required:true,unit:'세트'})}
   {field('reps','세트당 반복',{min:0,max:500,required:true,unit:'회',disabled:locked})}
   {field('weight','무게',{min:0,max:1000,step:'0.5',unit:'kg',placeholder:'맨몸이면 비워 두기'})}
   {field('rpe','RPE (체감 강도)',{min:1,max:10,step:'0.5',placeholder:'1~10'})}
   {field('duration','운동 시간',{min:0,max:600,unit:'분'})}
   {!locked&&<div className="rec-field wide"><label htmlFor={id('session_id')}>분석 영상 연결<span>선택</span></label>
    <select id={id('session_id')} value={form.session_id} disabled={saving} onChange={e=>set('session_id',e.target.value)}>
     <option value="">연결하지 않음</option>{linkable.map(s=><option key={s.id} value={s.id}>{formatDateTime(s.created_at)} · {s.title||'제목 없음'}{s.rep_count!=null?` · ${s.rep_count}회`:''}</option>)}
    </select>{!linkable.length&&<small className="rec-field-hint">이 종목으로 분석을 마친 영상이 없어요.</small>}</div>}
   <div className={`rec-field wide${errors.memo?' invalid':''}`}><label htmlFor={id('memo')}>메모<span>{form.memo.length}/500</span></label>
    <textarea id={id('memo')} rows={2} maxLength={500} value={form.memo} disabled={saving} placeholder="컨디션, 느낀 점 등" aria-invalid={!!errors.memo} onChange={e=>set('memo',e.target.value)}/>
    {errors.memo&&<small className="rec-field-error">{errors.memo}</small>}</div>
  </div>
  {error&&<div className="notice error" role="alert">{error}</div>}
  <div className="rec-form-actions"><button type="button" className="button button-light button-sm" onClick={onCancel} disabled={saving}><X size={14}/>취소</button><button type="submit" className="button button-dark button-sm" disabled={saving}><Check size={14}/>{saving?'저장 중…':mode==='create'?'기록 저장':'수정 저장'}</button></div>
 </form>;
}
