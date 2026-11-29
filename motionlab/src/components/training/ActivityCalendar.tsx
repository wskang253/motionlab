'use client';
import {useEffect,useState} from 'react';
import {listWorkouts,seoulToday,type WorkoutEntry} from '../../lib/workouts';
export function ActivityCalendar({version,onDate}:{version:number;onDate:(date:string)=>void}){
 const [page,setPage]=useState(0),[mobile,setMobile]=useState(false);
 useEffect(()=>{const q=window.matchMedia('(max-width:760px)'),update=()=>setMobile(q.matches);update();q.addEventListener('change',update);return()=>q.removeEventListener('change',update);},[]);
 const [rows,setRows]=useState<WorkoutEntry[]>([]),[error,setError]=useState('');const today=seoulToday();
 const end=new Date(today+'T12:00:00Z'),start=new Date(end);start.setUTCDate(start.getUTCDate()-364);const from=start.toISOString().slice(0,10);
 useEffect(()=>{let alive=true;listWorkouts(from,today).then(r=>{if(alive){setRows(r);setError('');}}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[from,today,version]);
 const cells=Array.from({length:365},(_,i)=>{const d=new Date(start);d.setUTCDate(d.getUTCDate()+i);const date=d.toISOString().slice(0,10),daily=rows.filter(r=>r.date===date&&r.source!=='demo'),sets=daily.reduce((n,r)=>n+r.sets,0);return {date,sets};});
 const visible=mobile?cells.slice(Math.max(0,365-(page+1)*84),365-page*84):cells;const pad=(new Date(visible[0].date+'T12:00:00Z').getUTCDay()+6)%7;
 return <section className="panel tr-panel"><div className="tr-row"><div><span className="eyebrow">최근 1년 활동</span><h2>꾸준함이 쌓이는 곳</h2></div><strong>{cells.filter(d=>d.sets>0).length}일 운동</strong></div><div className="activity-period"><span>{visible[0].date} – {visible.at(-1)?.date} · 더미 제외</span>{mobile&&<div><button className="cmp-btn" disabled={page>=4} onClick={()=>setPage(v=>v+1)}>이전</button><button className="cmp-btn" disabled={page===0} onClick={()=>setPage(v=>v-1)}>다음</button></div>}</div>{error?<p role="alert">{error}</p>:<div className="tr-heat-scroll"><div className="tr-heat" aria-label="365일 운동 활동 달력" style={{gridTemplateColumns:`repeat(${Math.ceil((visible.length+pad)/7)},minmax(0,1fr))`}}>{Array.from({length:pad},(_,i)=><span key={'pad'+i}/>)}{visible.map(d=><button key={d.date} className={`heat-${d.sets===0?0:d.sets<=3?1:d.sets<=6?2:d.sets<=10?3:4}`} title={`${d.date} · ${d.sets}세트`} aria-label={`${d.date} ${d.sets}세트`} onClick={()=>onDate(d.date)}/>)}</div></div>}<div className="tr-legend">적음 {[0,1,2,3,4].map(n=><i key={n} className={'heat-'+n}/>)} 많음</div></section>;
}
