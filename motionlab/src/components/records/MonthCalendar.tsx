'use client';
import {useEffect,useMemo,useRef,type KeyboardEvent} from 'react';
import {CalendarCheck,ChevronLeft,ChevronRight} from 'lucide-react';
import {exerciseName} from '../../lib/types';
import {WEEKDAYS,addDays,addMonths,dayAriaLabel,formatMonth,formatVolume,monthGrid,monthOf,summarizeDay,weekdayIndex,type WorkoutEntry} from '../../lib/workouts';
type Props={year:number;month:number;today:string;selected:string;byDate:Record<string,WorkoutEntry[]>;busy:boolean;onSelect:(date:string,open?:boolean)=>void;onMonth:(delta:number)=>void;onToday:()=>void};
/** Monday-first month grid. Roving tabindex: arrows ±1 day/±1 week, Home/End = week start/end, PageUp/PageDown = ±1 month. */
export function MonthCalendar({year,month,today,selected,byDate,busy,onSelect,onMonth,onToday}:Props){
 const grid=useMemo(()=>monthGrid(year,month),[year,month]);
 const refs=useRef(new Map<string,HTMLButtonElement>()),moved=useRef(false);
 const focusDate=grid.some(d=>d.date===selected)?selected:grid.find(d=>d.inMonth)?.date;
 useEffect(()=>{if(!moved.current)return;moved.current=false;refs.current.get(selected)?.focus();},[selected,year,month]);
 function keyDown(e:KeyboardEvent<HTMLDivElement>){
  const from=selected,wd=weekdayIndex(from);let next:string|null=null;
  if(e.key==='ArrowLeft')next=addDays(from,-1);else if(e.key==='ArrowRight')next=addDays(from,1);
  else if(e.key==='ArrowUp')next=addDays(from,-7);else if(e.key==='ArrowDown')next=addDays(from,7);
  else if(e.key==='Home')next=addDays(from,-wd);else if(e.key==='End')next=addDays(from,6-wd);
  else if(e.key==='PageUp'||e.key==='PageDown'){const m=addMonths(monthOf(from).year,monthOf(from).month,e.key==='PageUp'?-1:1),last=new Date(Date.UTC(m.year,m.month,0)).getUTCDate();next=`${m.year}-${String(m.month).padStart(2,'0')}-${String(Math.min(Number(from.slice(8)),last)).padStart(2,'0')}`;}
  if(!next)return;e.preventDefault();moved.current=true;onSelect(next,false);
 }
 const rows=Array.from({length:6},(_,r)=>grid.slice(r*7,r*7+7));
 return <div className="rec-calendar">
  <div className="rec-cal-head">
   <h2 id="rec-month-heading" aria-live="polite">{formatMonth(year,month)}</h2>
   <div className="rec-cal-nav">
    <button type="button" className="icon-button" onClick={()=>onMonth(-1)} aria-label="이전 달"><ChevronLeft size={18}/></button>
    <button type="button" className="button button-light button-sm" onClick={onToday}><CalendarCheck size={14}/>오늘</button>
    <button type="button" className="icon-button" onClick={()=>onMonth(1)} aria-label="다음 달"><ChevronRight size={18}/></button>
   </div>
  </div>
  <div className="rec-grid" role="grid" aria-labelledby="rec-month-heading" aria-busy={busy} aria-describedby="rec-grid-help" onKeyDown={keyDown}>
   <div className="rec-row rec-weekdays" role="row">{WEEKDAYS.map((w,i)=><span key={w} role="columnheader" className={i===6?'sun':i===5?'sat':''}>{w}</span>)}</div>
   {rows.map((row,r)=><div className="rec-row" role="row" key={r}>{row.map(d=>{
    const list=byDate[d.date]??[],s=summarizeDay(list),isSel=d.date===selected,isToday=d.date===today;
    return <div role="gridcell" key={d.date} aria-selected={isSel}>
     <button type="button" ref={el=>{if(el)refs.current.set(d.date,el);else refs.current.delete(d.date);}} tabIndex={d.date===focusDate?0:-1}
      className={`rec-day${d.inMonth?'':' out'}${isSel?' selected':''}${isToday?' today':''}${s.entries?' has':''}${s.onlyDemo?' demo-only':s.hasDemo?' demo-mixed':''}`}
      aria-label={dayAriaLabel(d.date,s,today)} aria-current={isToday?'date':undefined} onClick={()=>onSelect(d.date)}>
      <span className="rec-day-top"><span className="rec-day-num">{d.day}</span>{s.onlyDemo?<span className="rec-demo-mark" aria-hidden="true">더미</span>:s.hasDemo&&<span className="rec-demo-mark mixed" aria-hidden="true">+더미</span>}</span>
      {s.entries>0&&<span className="rec-dots" aria-hidden="true">{s.exercises.map(x=><i key={x} className={`rec-dot ${x}`} title={exerciseName(x)}/>)}</span>}
      {s.entries>0&&<span className="rec-day-sum" aria-hidden="true">{s.volume?formatVolume(s.volume,true):`${s.reps}회`}</span>}
     </button>
    </div>;})}</div>)}
  </div>
  <p id="rec-grid-help" className="sr-only">방향키로 날짜를 이동하고, Page Up·Page Down으로 달을 바꿀 수 있어요.</p>
  <div className="rec-legend" aria-label="달력 범례"><span><i className="rec-dot squat"/>스쿼트</span><span><i className="rec-dot bench_press"/>벤치프레스</span><span><i className="rec-dot deadlift"/>데드리프트</span><span><span className="rec-demo-mark">더미</span>더미 기록만 있는 날</span><span><span className="rec-demo-mark mixed">+더미</span>실제 기록에 더미가 섞인 날 (합계에 더미 포함)</span></div>
 </div>;
}
