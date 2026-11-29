'use client';
import {useLayoutEffect,useMemo,useRef,useState,type MouseEvent} from 'react';
import {CalendarDays} from 'lucide-react';
import {exName,formatNumber,heatmap,heatmapSummary,heatmapWeeks,longDate,type HeatCell,type StatDaily} from '../../lib/stats';
import {ChartCard,DataTable} from './ChartCard';

const ROWS=['월','화','수','목','금','토','일'];
const describe=(c:HeatCell)=>c.future?`${longDate(c.date)} · 아직 오지 않은 날`:c.outside?`${longDate(c.date)} · 선택한 기간 밖`:c.sets?`${longDate(c.date)} · ${c.exercises.map(exName).join(', ')} · ${c.sets}세트 · ${formatNumber(c.reps)}회${c.volume_kg?` · ${formatNumber(c.volume_kg)}kg`:''}`:`${longDate(c.date)} · 운동 기록 없음`;
/** GitHub-style workout-day grid (CSS only, sequential --olive steps). The grid is decorative for screen readers; the caption and table carry the data.
 * Hover (mouse) or tap/click (touch) a cell to read that day; a picked workout day can be opened in the records screen. */
export function WorkoutHeatmap({daily,from,today,onOpenDate}:{daily:StatDaily[];from:string;today:string;onOpenDate?:(date:string)=>void}){
 const weeks=heatmapWeeks(from,today);
 const h=useMemo(()=>heatmap(daily,today,weeks,from),[daily,today,weeks,from]);
 // Dates, not cell objects: after a filter or range change the readout is looked up again in the current grid (or disappears).
 // The newest week is on the right; on a narrow screen the grid scrolls, so it opens scrolled to today.
 const scroller=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{const el=scroller.current;if(el)el.scrollLeft=el.scrollWidth;},[weeks,from,today]);
 const [hoverDate,setHoverDate]=useState<string|null>(null),[pickedDate,setPickedDate]=useState<string|null>(null);
 const cells=h.weeks.flatMap(w=>w.days),find=(date:string|null)=>date?cells.find(d=>d.date===date)??null:null;
 const hover=find(hoverDate),picked=find(pickedDate),shown=hover??picked,openable=!!onOpenDate&&!!picked&&picked.sets>0&&!picked.outside;
 const pick=(e:MouseEvent<HTMLDivElement>)=>{const date=(e.target as HTMLElement).dataset?.date;if(date&&find(date))setPickedDate(date);};
 const active=h.weeks.flatMap(w=>w.days).filter(d=>d.sets>0);
 const [t1,t2,t3]=h.thresholds;
 const levels=[`없음`,`~${t1}세트`,`~${t2}세트`,`~${t3}세트`,`${t3}세트 초과`];
 return <ChartCard wide eyebrow="꾸준함" title={`운동한 날 · 최근 ${weeks}주`} unit="세트 수" summary={heatmapSummary(h)} empty={!h.active} emptyText={`최근 ${weeks}주에 운동 기록이 없어요.`}
  table={<DataTable caption={`최근 ${weeks}주 운동한 날`} head={['날짜','종목','세트','반복(회)','볼륨(kg)',...(onOpenDate?['운동 기록']:[])]} rows={[...active].reverse().map(d=>[longDate(d.date),d.exercises.map(exName).join(', '),d.sets,formatNumber(d.reps),formatNumber(d.volume_kg),...(onOpenDate?[<button key="open" type="button" className="button button-light button-sm" onClick={()=>onOpenDate(d.date)} aria-label={`${longDate(d.date)} 운동 기록 열기`}>기록 보기</button>]:[])])}/>}
  footer={<div className="heat-foot"><div className="heat-readout"><p>{shown?describe(shown):'칸을 누르거나 마우스를 올리면 그날 기록을 보여 줘요. 키보드로는 아래 표로 보기에서 날짜를 열 수 있어요.'}</p>
    {openable&&<button type="button" className="button button-light button-sm" onClick={()=>onOpenDate!(picked!.date)}><CalendarDays size={14} aria-hidden="true"/>{longDate(picked!.date)} 기록 보기</button>}</div>
   <div className="heat-scale" aria-hidden="true"><span>적음</span>{levels.map((l,i)=><i key={i} className={`heat-cell l${i}`} title={l}/>)}<span>많음</span></div></div>}>
  <div className="heat-scroll" ref={scroller}>
   <div className="heat" style={{gridTemplateColumns:`auto repeat(${h.weeks.length},var(--heat-cell))`}} onMouseLeave={()=>setHoverDate(null)} onClick={pick}>
    <span className="heat-corner"/>
    {h.weeks.map((w,c)=><span key={w.start} className="heat-month" style={{gridColumn:c+2}}>{h.months.find(m=>m.col===c)?.label??''}</span>)}
    {ROWS.map((r,i)=><span key={r} className="heat-day" style={{gridRow:i+2}}>{i%2===0?r:''}</span>)}
    {h.weeks.map((w,c)=>w.days.map((d,i)=><span key={d.date} className={`heat-cell l${d.level}${d.outside?' outside':''}${hover?.date===d.date?' hover':''}${picked?.date===d.date?' picked':''}`} style={{gridColumn:c+2,gridRow:i+2}} title={describe(d)} data-date={d.date} onPointerEnter={e=>{if(e.pointerType==='mouse')setHoverDate(d.date);}}/>))}
   </div>
  </div>

 </ChartCard>;
}
