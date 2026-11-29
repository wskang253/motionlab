'use client';
import {useState,type ReactNode} from 'react';
import {ArrowUpRight,type LucideIcon} from 'lucide-react';
import {DetailDialog} from '../ui/DetailDialog';
export type StatTile={id:string;title:string;value:string;meta:string;icon:LucideIcon;detail:ReactNode;series?:number[]};
export function StatsDashboard({cards}:{cards:StatTile[]}){
 const [active,setActive]=useState<string|null>(null),card=cards.find(c=>c.id===active);
 return <><div className="stats-dashboard">{cards.map(c=><button type="button" className="stat-tile" key={c.id} aria-haspopup="dialog" onClick={()=>setActive(c.id)}><span className="stat-tile-title"><c.icon size={17}/>{c.title}<ArrowUpRight size={14}/></span><strong>{c.value}</strong><span className="stat-tile-meta">{c.meta}</span>{c.series&&c.series.length>1&&<svg className="tile-spark" viewBox="0 0 200 28" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" points={c.series.map((v,i)=>`${i/(c.series!.length-1)*200},${26-v/Math.max(1,...c.series!)*24}`).join(' ')}/></svg>}</button>)}</div>{card&&<DetailDialog title={card.title} onClose={()=>setActive(null)}>{card.detail}</DetailDialog>}</>;
}
