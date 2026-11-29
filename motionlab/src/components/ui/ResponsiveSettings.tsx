'use client';
import {useEffect,useState,type ReactNode} from 'react';
import {Drawer} from './Drawer';
export function ResponsiveSettings({title,children}:{title:string;children:ReactNode}){
 const [compact,setCompact]=useState(false);
 useEffect(()=>{const q=matchMedia('(max-width:760px)'),sync=()=>setCompact(q.matches);sync();q.addEventListener('change',sync);return()=>q.removeEventListener('change',sync);},[]);
 return compact?<div className="compact-settings"><Drawer title={title} triggerClass="compact-settings-trigger">{children}</Drawer></div>:<section className="inline-settings" aria-label={title}><h3>{title}</h3>{children}</section>;
}
