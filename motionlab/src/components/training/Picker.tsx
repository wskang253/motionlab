'use client';
import {useEffect,useRef,useState} from 'react';
import {Drawer} from '../ui/Drawer';
type Option={value:string;label:string};
function Wheel({options,value,onChange,label}:{options:Option[];value:string;onChange:(value:string)=>void;label:string}){
 const list=useRef<HTMLDivElement>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null),[index,setIndex]=useState(Math.max(0,options.findIndex(o=>o.value===value)));
 useEffect(()=>{if(list.current)list.current.scrollTop=index*44;return()=>{if(timer.current)clearTimeout(timer.current);};},[]);
 const choose=(i:number)=>{setIndex(i);onChange(options[i].value);list.current?.scrollTo({top:i*44,behavior:'smooth'});};
 return <div className="picker-frame"><div ref={list} className="picker-wheel" role="listbox" aria-label={label} tabIndex={0} aria-activedescendant={`wheel-${label}-${index}`} onKeyDown={e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();choose(Math.max(0,Math.min(options.length-1,index+(e.key==='ArrowDown'?1:-1))));}}} onScroll={e=>{const i=Math.max(0,Math.min(options.length-1,Math.round(e.currentTarget.scrollTop/44)));setIndex(i);onChange(options[i].value);}}>{options.map((o,i)=><div role="option" id={`wheel-${label}-${i}`} aria-selected={i===index} key={o.value} onClick={()=>choose(i)}>{o.label}</div>)}</div><div className="picker-selection" aria-hidden="true"/></div>;
}
export function Picker({label,value,options,onChange,disabled=false}:{label:string;value:string;options:Option[];onChange:(v:string)=>void;disabled?:boolean}){
 return <div className="picker-field"><label>{label}<select aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>{!disabled&&<Drawer title={`${label} 선택 · ${options.find(o=>o.value===value)?.label??value}`}><Wheel options={options} value={value} onChange={onChange} label={label}/><p className="picker-value" aria-live="polite">선택: {options.find(o=>o.value===value)?.label??value}</p></Drawer>}</div>;
}
export function NumberPicker({label,value,onChange,step=1,max,disabled=false}:{label:string;value:number;onChange:(n:number)=>void;step?:number;max:number;disabled?:boolean}){
 const options=Array.from({length:Math.floor(max/step)+1},(_,i)=>({value:String(i*step),label:String(i*step)}));
 return <div className="number-picker"><label>{label}<input aria-label={label} type="number" min={0} max={max} step={step} disabled={disabled} value={value} onChange={e=>onChange(Math.max(0,Math.min(max,Math.round(Number(e.target.value)/step)*step)))}/></label>{!disabled&&<Drawer title={`${label} 선택`} triggerLabel={`${value} · 휠 선택`} triggerAriaLabel={`${label} 선택 · ${value}`}><Wheel options={options} value={String(value)} onChange={v=>onChange(Number(v))} label={label}/><p className="picker-value" aria-live="polite">선택: {value}</p></Drawer>}</div>;
}
