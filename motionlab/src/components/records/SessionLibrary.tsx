'use client';
import {useMemo,useState} from 'react';
import {ArrowUpRight,FileVideo,RefreshCw,Search,X} from 'lucide-react';
import {EXERCISES,exerciseName,type Exercise,type Session} from '../../lib/types';
import {SessionRows} from '../home/History';
import {filterSessions} from '../home/route';
type Props={sessions:Session[];loading:boolean;offline:boolean;error:string;onOpen:(id:string)=>void;onUpload:()=>void;onRetry:()=>void};
/** Every analysed video (any status), so results stay reachable from the records tab. */
export function SessionLibrary({sessions,loading,offline,error,onOpen,onUpload,onRetry}:Props){
 const [exercise,setExercise]=useState<Exercise|'all'>('all'),[query,setQuery]=useState('');
 const rows=useMemo(()=>filterSessions(sessions,{exercise,query},exerciseName),[sessions,exercise,query]);
 const filtering=exercise!=='all'||!!query.trim();
 return <section className="panel rec-library" aria-labelledby="rec-library-heading">
  <div className="rec-section-head"><div><span className="eyebrow">분석한 영상</span><h2 id="rec-library-heading">내 분석 기록</h2><p className="muted small">분석이 끝난 영상은 영상을 올린 날짜의 운동 기록에 자동으로 추가돼요.</p></div>
   <button type="button" className="button button-light button-sm" onClick={onUpload}>영상 분석<ArrowUpRight size={14}/></button></div>
  <div className="history-toolbar">
   <div className="filter-tabs" role="group" aria-label="종목 필터">{[{id:'all' as const,name:'전체 종목'},...EXERCISES].map(e=><button type="button" key={e.id} className={exercise===e.id?'active':''} aria-pressed={exercise===e.id} onClick={()=>setExercise(e.id)}>{e.name}</button>)}</div>
   <div className="search-field"><Search size={17} aria-hidden="true"/><input type="search" placeholder="제목·파일명·종목 검색" value={query} onChange={e=>setQuery(e.target.value)} aria-label="분석 기록 검색"/>{query&&<button type="button" className="icon-button" aria-label="검색어 지우기" onClick={()=>setQuery('')}><X size={14}/></button>}</div>
  </div>
  <div className="history-count" aria-live="polite">{filtering?<>조건에 맞는 기록 <strong>{rows.length}</strong>개 / 전체 {sessions.length}개</>:<>총 <strong>{sessions.length}</strong>개의 분석 기록</>}</div>
  {loading&&!sessions.length?<div className="skeleton-lines" aria-label="분석 기록 불러오는 중"><i/><i/><i/></div>
  :rows.length?<SessionRows sessions={rows} onOpen={s=>onOpen(s.id)}/>
  :offline&&!sessions.length?<div className="empty-records"><span aria-hidden="true"><FileVideo size={26}/></span><h3>분석 서버가 꺼져 있어 기록을 불러올 수 없어요</h3><p>서버 연결이 복구되면 내 기록이 다시 보여요.</p><div className="empty-actions"><button type="button" className="button button-light" onClick={onRetry}><RefreshCw size={15}/>다시 확인</button></div></div>
  :<div className="empty-records"><span aria-hidden="true"><FileVideo size={26}/></span><h3>{filtering?'조건에 맞는 기록이 없어요':'아직 분석한 영상이 없어요'}</h3><p>{filtering?'다른 종목이나 검색어로 찾아보세요.':'내 운동 영상을 분석하면 여기와 달력에 함께 기록돼요.'}</p></div>}
  {error&&!offline&&<div className="notice error" role="alert">{error}</div>}
 </section>;
}
