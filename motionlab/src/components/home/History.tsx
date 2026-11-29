'use client';
import {useMemo,useState} from 'react';
import {ArrowUpRight,Camera,ChevronRight,Dumbbell,FileVideo,RefreshCw,Search,UserRoundSearch,X} from 'lucide-react';
import {EXERCISES,exerciseName,formatDateTime,formatTime,inputTypeName,statusName,type Exercise,type Session} from '../../lib/types';
import {STATUS_FILTERS,filterSessions,statusGroup,type StatusFilter} from './route';
/** One clickable row per record: exercise, input type, date + time, status chip, reps (U6). */
export function SessionRows({sessions,onOpen}:{sessions:Session[];onOpen:(session:Session)=>void}){
 return <ul className="session-list" role="list">{sessions.map(s=>{const active=s.status==='queued'||s.status==='processing',Input=s.input_type==='webcam'?Camera:FileVideo;return <li key={s.id}><button type="button" className="session-row" onClick={()=>onOpen(s)}><span className={`session-thumbnail ${s.exercise}`} aria-hidden="true"><Dumbbell size={24}/><span><Input size={11}/></span></span><span className="session-info"><strong>{s.title||exerciseName(s.exercise)}</strong><span><span>{exerciseName(s.exercise)}</span><i/><span className="session-input"><Input size={12} aria-hidden="true"/>{inputTypeName(s.input_type)}</span><i/><time dateTime={s.created_at}>{formatDateTime(s.created_at)}</time>{s.status==='completed'&&<><i/><span>{formatTime(s.duration_seconds)}</span></>}</span></span><span className={`status-pill ${s.status}`}>{s.status==='needs_selection'?<UserRoundSearch size={11} aria-hidden="true"/>:<i aria-hidden="true"/>}{statusName(s.status)}{active&&s.status==='processing'&&Number.isFinite(s.progress)?` ${Math.round(s.progress)}%`:''}</span><span className="session-reps">{s.rep_count!==null&&s.rep_count!==undefined?<>{s.rep_count}<small>회</small></>:<span className="muted" aria-label="횟수 없음">—</span>}</span><ChevronRight size={18} aria-hidden="true"/></button></li>;})}</ul>;
}
type Props={sessions:Session[];loading:boolean;offline:boolean;error:string;onOpen:(s:Session)=>void;onUpload:()=>void;onRetry:()=>void;title?:string;note?:string};
/** Searchable list of the analysed videos of the current owner (real records only; UI-only dummy rows were retired 2026-10-27). */
export function HistoryView({sessions,loading,offline,error,onOpen,onUpload,onRetry,title='분석한 영상',note='기록은 현재 브라우저에 연결됩니다. 로그인하면 계정으로 옮겨져 다른 기기에서도 볼 수 있어요.'}:Props){
 const [exercise,setExercise]=useState<Exercise|'all'>('all'),[status,setStatus]=useState<StatusFilter>('all'),[query,setQuery]=useState('');
 const filtered=useMemo(()=>filterSessions(sessions,{exercise,status,query},exerciseName),[sessions,exercise,status,query]);
 const counts=useMemo(()=>{const c:Record<StatusFilter,number>={all:0,completed:0,active:0,failed:0};sessions.forEach(s=>{if(exercise!=='all'&&s.exercise!==exercise)return;c.all++;c[statusGroup(s.status)]++;});return c;},[sessions,exercise]);
 const filtering=exercise!=='all'||status!=='all'||!!query.trim();
 const reset=()=>{setExercise('all');setStatus('all');setQuery('');};
 return <>
  <section className="panel history-panel" aria-labelledby="history-heading">
   <div className="section-heading"><div><span className="eyebrow">영상 기록</span><h2 id="history-heading">{title}</h2></div></div>
   <div className="history-toolbar">
    <div className="filter-tabs" role="group" aria-label="종목 필터">{[{id:'all' as const,name:'전체 종목'},...EXERCISES].map(e=><button type="button" key={e.id} className={exercise===e.id?'active':''} aria-pressed={exercise===e.id} onClick={()=>setExercise(e.id)}>{e.name}</button>)}</div>
    <div className="search-field"><Search size={17} aria-hidden="true"/><input type="search" placeholder="제목·파일명·종목 검색" value={query} onChange={e=>setQuery(e.target.value)} aria-label="분석한 영상 검색"/>{query&&<button type="button" className="icon-button" aria-label="검색어 지우기" onClick={()=>setQuery('')}><X size={14}/></button>}</div>
   </div>
   <div className="status-filter" role="group" aria-label="분석 상태 필터">{STATUS_FILTERS.map(f=><button type="button" key={f.id} className={`status-filter-chip chip-${f.id} ${status===f.id?'is-active':''}`} aria-pressed={status===f.id} onClick={()=>setStatus(f.id)}><i aria-hidden="true"/>{f.name}<span>{counts[f.id]}</span></button>)}</div>
   {note&&<p className="muted small history-note">{note}</p>}
   <div className="history-count" aria-live="polite">{filtering?<>조건에 맞는 기록 <strong>{filtered.length}</strong>개 / 전체 {sessions.length}개 <button type="button" className="text-button" onClick={reset}>필터 초기화</button></>:<>총 <strong>{sessions.length}</strong>개의 기록</>}</div>
   {loading?<div className="skeleton-lines" aria-label="기록 불러오는 중"><i/><i/><i/></div>
   :filtered.length?<SessionRows sessions={filtered} onOpen={onOpen}/>
   :offline&&!sessions.length?<div className="empty-records large"><span aria-hidden="true"><FileVideo size={30}/></span><h3>분석 서버가 꺼져 있어 기록을 불러올 수 없어요</h3><p>서버 연결이 복구되면 내 기록이 다시 보여요.</p><div className="empty-actions"><button type="button" className="button button-light" onClick={onRetry}><RefreshCw size={15}/>다시 확인</button></div></div>
   :<div className="empty-records large"><span aria-hidden="true"><FileVideo size={30}/></span><h3>{filtering?'조건에 맞는 기록이 없어요':'아직 분석한 영상이 없어요'}</h3><p>{filtering?'다른 종목이나 상태, 검색어로 다시 찾아보세요.':'내 운동 영상을 분석하면 기록이 자동으로 저장돼요.'}</p><div className="empty-actions">{filtering?<button type="button" className="button button-light" onClick={reset}>필터 초기화</button>:<button type="button" className="button button-light" onClick={onUpload}>내 영상 분석 <ArrowUpRight size={16}/></button>}</div></div>}
  </section>
  {error&&!offline&&<div className="notice error" role="alert">{error}</div>}
 </>;
}
