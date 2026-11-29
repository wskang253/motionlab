'use client';
import {APP_PREVIEW} from '../../lib/build';
import {VIDEO_ACCEPT,videoFileError} from '../../lib/uploadLimits';
import {useEffect,useRef,useState} from 'react';
import {Film,Loader2,RefreshCw,TriangleAlert,Upload,UserRoundSearch} from 'lucide-react';
import {api,upload} from '../../lib/client';
import {exerciseName,formatDateTime,formatTime,statusName,type Exercise,type PersonSelection,type Reference,type Session} from '../../lib/types';
import {PersonPicker} from '../PersonPicker';

export type FollowSource={kind:'reference'|'session';id:string;title:string};
type Item={kind:FollowSource['kind'];id:string;title:string;status:Session['status'];created_at:string;duration?:number;progress?:number;stage?:string};
const working=(s:string)=>s==='queued'||s==='processing';

/** Choose the video to follow live: an analysed reference video, one of my own analysed records, or a new upload
 * (stored as a reference video and analysed by the PC server first — its poses are what the webcam is compared with). */
export function ReferencePicker({exercise,onSelect,disabled,offline}:{exercise:Exercise;onSelect:(source:FollowSource)=>void;disabled?:boolean;offline?:boolean}){
 const [items,setItems]=useState<Item[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[progress,setProgress]=useState<number|null>(null),[reload,setReload]=useState(0),[listError,setListError]=useState(false);
 const input=useRef<HTMLInputElement>(null),abort=useRef<(()=>void)|null>(null);
 // A video waiting for the exerciser choice (needs_selection) opens the person picker under its row; no polling while it waits.
 const [choosing,setChoosing]=useState<string|null>(null),[pick,setPick]=useState<{key:string;selection:PersonSelection|null;video_url:string;error?:string}|null>(null);
 useEffect(()=>{let alive=true;setLoading(true);
  Promise.all([api<{references:Reference[]}>('/references'),api<{sessions:Session[]}>('/sessions')]).then(([r,s])=>{if(!alive)return;setListError(false);
   const refs:Item[]=r.references.filter(x=>x.exercise===exercise).map(x=>({kind:'reference',id:x.id,title:x.title||'기준 동작 영상',status:x.status,created_at:x.created_at,duration:x.duration_seconds,progress:x.progress,stage:x.stage}));
   const own:Item[]=s.sessions.filter(x=>x.exercise===exercise).map(x=>({kind:'session',id:x.id,title:x.title||`${exerciseName(x.exercise)} 기록`,status:x.status,created_at:x.created_at,duration:x.duration_seconds,progress:x.progress,stage:x.stage}));
   setItems([...refs,...own]);setLoading(false);}).catch(()=>{if(alive){setLoading(false);setListError(true);}});
  return()=>{alive=false;};},[exercise,reload]);
 // An uploaded video is analysed on the PC first; refresh while anything is still queued/processing.
 const pending=items.some(i=>working(i.status));
 useEffect(()=>{if(!pending)return;const t=setTimeout(()=>setReload(n=>n+1),2500);return()=>clearTimeout(t);},[pending,items]);
 useEffect(()=>()=>abort.current?.(),[]);
 const keyOf=(i:Pick<Item,'kind'|'id'>)=>`${i.kind}-${i.id}`,open=items.find(i=>keyOf(i)===choosing&&i.status==='needs_selection')??null;
 useEffect(()=>{if(!open)return;let alive=true;const key=keyOf(open);setPick(p=>p?.key===key?p:null);
  api<{selection?:PersonSelection|null;video_url?:string}>(`/${open.kind==='session'?'sessions':'references'}/${open.id}`).then(r=>{if(alive)setPick({key,selection:r.selection??null,video_url:r.video_url??''});}).catch(e=>{if(alive)setPick({key,selection:null,video_url:'',error:(e as Error).message});});
  return()=>{alive=false;};},[open?.kind,open?.id]);// eslint-disable-line react-hooks/exhaustive-deps
 function chosen(i:Item,stale?:boolean){setChoosing(null);setPick(null);if(!stale)setItems(old=>old.map(x=>keyOf(x)===keyOf(i)?{...x,status:'queued',progress:0,stage:''}:x));setReload(n=>n+1);}
 async function add(file?:File){if(!file)return;setError('');
  {const problem=videoFileError(file);if(problem){setError(problem);return;}}
  setProgress(0);try{const form=new FormData();form.append('file',file);form.append('exercise',exercise);form.append('title',file.name.replace(/\.[^.]+$/,''));
   const task=upload<{reference:Reference}>('/references',form,setProgress);abort.current=task.abort;await task.promise;setReload(n=>n+1);}
  catch(e){setError((e as Error).message);}finally{abort.current=null;setProgress(null);if(input.current)input.current.value='';}}
 const refs=items.filter(i=>i.kind==='reference'),own=items.filter(i=>i.kind==='session');
 const row=(i:Item)=>{const ready=i.status==='completed',needs=i.status==='needs_selection',key=keyOf(i),expanded=needs&&choosing===key;return <li key={key}><button type="button" className="follow-item" disabled={disabled||(!ready&&!needs)} aria-expanded={needs?expanded:undefined} onClick={()=>{if(ready)onSelect({kind:i.kind,id:i.id,title:i.title});else if(needs)setChoosing(expanded?null:key);}}>
  <Film size={16} aria-hidden="true"/><span><strong>{i.title}</strong><small>{formatDateTime(i.created_at)}{i.duration?` · ${formatTime(i.duration)}`:''}</small></span>
  <em className={`follow-status ${i.status}`}>{working(i.status)?<><Loader2 size={12} className="spin" aria-hidden="true"/>{i.stage||statusName(i.status)}{i.progress?` ${Math.round(i.progress)}%`:''}</>:ready?'선택':needs?<><UserRoundSearch size={12} aria-hidden="true"/>{expanded?'닫기':'운동자 고르기'}</>:statusName(i.status)}</em></button>
  {expanded&&<div className="follow-pick">{pick?.key===key&&!pick.error?<PersonPicker compact kind={i.kind} id={i.id} videoUrl={pick.video_url} selection={pick.selection} onChosen={stale=>chosen(i,stale)} onCancel={()=>setChoosing(null)} cancelLabel="닫기"/>:pick?.key===key?<p className="follow-empty" role="alert"><TriangleAlert size={16}/>사람 후보를 불러오지 못했어요. {pick.error}</p>:<p className="follow-empty"><Loader2 size={16} className="spin"/>사람 후보를 불러오는 중</p>}</div>}</li>;};
 return <div className="follow-picker">
  <div className="follow-picker-head"><div><span className="eyebrow">영상 따라하기</span><h3>따라 할 {exerciseName(exercise)} 영상을 골라 주세요</h3><p>분석이 끝난 영상만 실시간 비교에 쓸 수 있어요. 새 영상은 먼저 분석 서버에서 관절을 추출해요.</p></div>
   <button type="button" className="button button-lime button-sm" disabled={disabled||offline||progress!==null} onClick={()=>input.current?.click()}>{progress!==null?<><Loader2 size={15} className="spin"/>올리는 중 {progress}%</>:<><Upload size={15}/>새 영상 올리기</>}</button>
   <input ref={input} type="file" disabled={APP_PREVIEW} accept={VIDEO_ACCEPT} hidden onChange={e=>add(e.target.files?.[0])}/></div>
  {offline&&<div className="notice"><TriangleAlert size={16}/>{APP_PREVIEW?'웹 체험에서는 아래의 공개 예시 영상 중에서 골라 주세요.':'분석 서버에 연결할 수 없어 새 영상을 올릴 수 없어요.'}</div>}
  {error&&<div className="notice error" role="alert"><TriangleAlert size={16}/>{error}</div>}
  {listError?<p className="follow-empty"><TriangleAlert size={16}/>영상 목록을 불러오지 못했어요. 서버 연결을 확인한 뒤 아래 '목록 새로고침'을 눌러 주세요.</p>:loading&&!items.length?<p className="follow-empty"><Loader2 size={16} className="spin"/>영상 목록을 불러오는 중</p>:!items.length?<p className="follow-empty">아직 이 종목의 영상이 없어요. 따라 하고 싶은 영상을 올려 주세요.</p>:<>
   {!!refs.length&&<section><h4>기준 동작 영상</h4><ul>{refs.map(row)}</ul></section>}
   {!!own.length&&<section><h4>내 이전 기록</h4><ul>{own.map(row)}</ul></section>}</>}
  <button type="button" className="text-button follow-refresh" onClick={()=>setReload(n=>n+1)}><RefreshCw size={13}/>목록 새로고침</button>
 </div>;
}
