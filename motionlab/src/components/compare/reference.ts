import {exerciseName,type Analysis,type Exercise,type ExerciseChoice,type Reference,type Session} from '../../lib/types.ts';

/** What the comparison is linked to: an uploaded reference video or one of my own analysed sessions. */
export type LinkedKind='reference'|'session';
export type Linked={kind:LinkedKind;id:string;title:string;exercise?:ExerciseChoice;status:Session['status'];stage?:string;progress?:number;error?:string|null;created_at:string;duration_seconds?:number;rep_count?:number|null;analysis:Analysis|null;video_url:string};
/** The linked record's exercise when both records are decided and differ (RV-10: a sure recognition that differed, or a changed
 * exercise), else null. Such a pair is never compared side by side (review 2026-12-07: PlateReport already did this, the joint
 * comparison did not). */
export function crossedExercise(linked:Pick<Linked,'exercise'>|null|undefined,mine:ExerciseChoice):Exercise|null{
 const other=linked?.exercise;return other&&other!=='auto'&&mine!=='auto'&&other!==mine?other:null;
}
type DetailResponse={kind?:LinkedKind;record?:Session|Reference;reference?:Reference;session?:Session;analysis?:Analysis|null;video_url?:string};

/** 'YYYY-MM-DD' of an ISO timestamp in Asia/Seoul ('' when unparsable). */
export function seoulDate(iso:string):string{
 const d=new Date(iso);if(Number.isNaN(d.getTime()))return '';
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);
 const get=(t:string)=>parts.find(p=>p.type===t)?.value??'';return `${get('year')}-${get('month')}-${get('day')}`;
}
/** '10월 27일' style short label of a Seoul date. */
export function shortDate(iso:string):string{const day=seoulDate(iso);if(!day)return '';const [,m,d]=day.split('-');return `${Number(m)}월 ${Number(d)}일`;}
/** Own sessions I can compare with: completed, same exercise, not the current one, newest first. A linked id stays listed even if not completed. */
export function ownSessionOptions(sessions:Session[],current:Pick<Session,'id'|'exercise'>,linkedId:string|null=null):Session[]{
 return sessions.filter(s=>s.id!==current.id&&s.exercise===current.exercise&&(s.status==='completed'||s.id===linkedId)).sort((a,b)=>b.created_at.localeCompare(a.created_at));
}
export function sessionOptionLabel(s:Session):string{
 const reps=s.rep_count===null||s.rep_count===undefined?'':` · ${s.rep_count}회`;
 return `${shortDate(s.created_at)} · ${s.title||exerciseName(s.exercise)}${reps}${s.status==='completed'?'':` · ${s.status==='failed'?'분석 실패':s.status==='cancelled'?'취소됨':s.status==='needs_selection'?'운동자 선택 필요':'분석 중'}`}`;
}
/** Normalises /sessions/{id}/reference-detail, /references/{id} and /sessions/{id} responses into one shape. */
export function normalizeLinked(data:DetailResponse,hint?:LinkedKind):Linked|null{
 const kind:LinkedKind|undefined=data.kind??(data.reference?'reference':data.session?'session':hint);
 const record=data.record??data.reference??data.session;if(!record||!kind)return null;
 const r=record as Partial<Session&Reference>;
 return {kind,id:record.id,title:record.title||exerciseName(record.exercise),exercise:record.exercise,status:record.status,stage:r.stage,progress:r.progress,error:r.error,created_at:record.created_at,duration_seconds:r.duration_seconds,rep_count:r.rep_count,analysis:data.analysis??null,video_url:data.video_url??''};
}
/** Panel title and role badge for the linked side. */
export function linkedLabels(linked:Pick<Linked,'kind'|'title'|'created_at'>|null,current:Pick<Session,'created_at'>,pendingKind?:LinkedKind):{name:string;role:string;short:string}{
 const kind=linked?.kind??pendingKind;
 if(!kind)return {name:'비교 대상',role:'비교',short:'비교 대상'}; // nothing linked yet (or kind still unknown): neutral wording
 if(kind!=='session')return {name:linked?.title||'기준 동작',role:'기준',short:'기준 영상'};
 if(!linked)return {name:'이전 기록',role:'이전',short:'이전 기록'};
 const earlier=linked.created_at<=current.created_at,word=earlier?'이전 기록':'다른 기록';
 return {name:`${word} · ${shortDate(linked.created_at)}`,role:earlier?'이전':'내 기록',short:word};
}
