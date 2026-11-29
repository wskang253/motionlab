'use client';
import {useId,useMemo,type ReactNode} from 'react';
import {useThemeTokens} from '../../lib/theme';
import {STAT_EXERCISES,exName,formatNumber,type StatsExercise} from '../../lib/stats';

const TOKENS=['--mine-ink','--expert-ink','--scene-guide','--scene-bone','--tint-expert','--olive','--chart-grid','--muted','--line-strong','--paper','--ink'];
export type ChartColors={ex:Record<StatsExercise,string>;accent:string;grid:string;axis:string;cursor:string;paper:string};
/** Recharts colours from globals.css tokens; re-renders on theme change. Exercise hues were checked with the dataviz palette validator
 * (light: mine-ink/expert-ink/scene-guide pass all checks; dark: scene-bone/tint-expert/scene-guide, the token set with the widest CVD separation on --paper). */
export function useChartColors():ChartColors{
 const t=useThemeTokens(TOKENS);
 return useMemo(()=>{const dark=typeof document!=='undefined'&&document.documentElement.dataset.theme==='dark';
  return {ex:{squat:t[dark?'--scene-bone':'--mine-ink'],bench_press:t[dark?'--tint-expert':'--expert-ink'],deadlift:t['--scene-guide']},accent:t['--olive'],grid:t['--chart-grid'],axis:t['--muted'],cursor:t['--line-strong'],paper:t['--paper']};},[t]);
}
export const axisTick=(c:ChartColors)=>({fill:c.axis,fontSize:11});
/** Compact Korean axis numbers: 12,500 → 1.3만. */
export const compact=(v:number)=>Math.abs(v)>=10000?`${formatNumber(v/10000,1)}만`:formatNumber(v);

/** `footer` is rendered after the plot and outside its aria-hidden wrapper (interactive or readable parts of a chart). */
export function ChartCard({title,eyebrow,unit,summary,empty,emptyText,actions,table,wide,note,footer,children}:{title:string;note?:ReactNode;footer?:ReactNode;eyebrow:string;unit?:string;summary:string;empty?:boolean;emptyText?:ReactNode;actions?:ReactNode;table?:ReactNode;wide?:boolean;children?:ReactNode}){
 const id=useId();
 return <section className={`panel stats-card${wide?' wide':''}`} aria-labelledby={`${id}-t`} aria-describedby={`${id}-s`}>
  <header className="stats-card-head"><div><span className="eyebrow">{eyebrow}</span><h2 id={`${id}-t`}>{title}{unit&&<small>단위 {unit}</small>}</h2></div>{actions}</header>
  {empty?<div className="stats-empty">{emptyText??'이 기간에는 표시할 기록이 없어요.'}</div>:<div className="stats-plot" aria-hidden="true">{children}</div>}
  {!empty&&footer}
  <p className="stats-caption" id={`${id}-s`}>{summary}</p>
  {note&&<p className="stats-hint">{note}</p>}
  {!empty&&table&&<details className="stats-table-toggle"><summary>표로 보기</summary><div className="stats-table-scroll">{table}</div></details>}
 </section>;
}
export function Segmented<T extends string>({label,value,options,onChange}:{label:string;value:T;options:{key:T;label:string}[];onChange:(v:T)=>void}){
 return <div className="stats-seg" role="group" aria-label={label}>{options.map(o=><button type="button" key={o.key} aria-pressed={value===o.key} className={value===o.key?'active':''} onClick={()=>onChange(o.key)}>{o.label}</button>)}</div>;
}
/** Exercise picker in fixed exercise order; only exercises with data are offered. */
export function ExercisePicker({value,available,onChange,colors}:{value:StatsExercise;available:StatsExercise[];onChange:(e:StatsExercise)=>void;colors:ChartColors}){
 if(available.length<2)return null;
 return <div className="stats-seg" role="group" aria-label="종목 선택">{STAT_EXERCISES.filter(e=>available.includes(e)).map(e=><button type="button" key={e} aria-pressed={value===e} className={value===e?'active':''} onClick={()=>onChange(e)}><i className="stats-swatch" style={{background:colors.ex[e]}} aria-hidden="true"/>{exName(e)}</button>)}</div>;
}
export type LegendItem={label:string;color:string;kind?:'box'|'line'|'dash'|'hollow'|'dot'};
export function ChartLegend({items}:{items:LegendItem[]}){
 return <ul className="stats-legend" aria-hidden="true">{items.map(i=><li key={i.label}><Key {...i}/>{i.label}</li>)}</ul>;
}
function Key({color,kind='box'}:LegendItem){
 if(kind==='box')return <i className="stats-swatch" style={{background:color}}/>;
 return <svg width="22" height="10" className="stats-key">{kind==='line'||kind==='dash'?<line x1="1" x2="21" y1="5" y2="5" stroke={color} strokeWidth="2" strokeDasharray={kind==='dash'?'4 3':undefined} strokeLinecap="round"/>:<circle cx="11" cy="5" r="3.5" fill={kind==='hollow'?'none':color} stroke={color} strokeWidth="1.6"/>}</svg>;
}
type TipRow={label:string;value:string;color?:string};
/** Korean tooltip body for recharts: renders from the hovered datum, text in ink tokens, colour only on the key. */
export function tooltip<T>(render:(d:T)=>{title:string;rows:TipRow[];note?:string}|null){
 return function Tip({active,payload}:{active?:boolean;payload?:ReadonlyArray<{payload?:unknown}>}){
  const d=active&&payload?.length?payload[0].payload as T|undefined:undefined;const r=d?render(d):null;if(!r)return null;
  return <div className="stats-tip"><strong>{r.title}</strong>{r.rows.length>0&&<dl>{r.rows.map(x=><div key={x.label}><dt>{x.color&&<i className="stats-swatch" style={{background:x.color}}/>}{x.label}</dt><dd>{x.value}</dd></div>)}</dl>}{r.note&&<small>{r.note}</small>}</div>;
 };
}
/** Plain accessible table (the "표로 보기" fallback under every chart). */
export function DataTable({caption,head,rows}:{caption:string;head:string[];rows:ReactNode[][]}){
 return <table className="stats-table"><caption>{caption}</caption><thead><tr>{head.map(h=><th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{r.map((c,j)=>j===0?<th key={j} scope="row">{c}</th>:<td key={j}>{c}</td>)}</tr>)}</tbody></table>;
}
