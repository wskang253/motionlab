'use client';
/* Server data for the plate report: linked reference (polled while it is still analysing), choices, team report. */
import {useEffect,useRef,useState} from 'react';
import {api,holdMediaUrl,type HeldUrl} from '../../lib/client';
import type {Analysis,Exercise,PersonSelection,Reference,Session} from '../../lib/types';
import type {PlateReportData} from '../../lib/plate';

export type Linked={record:Session|Reference;analysis:Analysis|null;video_url:string;kind:'session'|'reference';selection?:PersonSelection|null};
const WORKING=['queued','processing','needs_selection'];

export function useLinkedReference(sessionId:string,referenceId:string|null,refresh:number,onError:(m:string)=>void){
 const [state,setLinked]=useState<{key:string;value:Linked}|null>(null);
 const key=`${sessionId}:${referenceId}:${refresh}`;
 const held=useRef<HeldUrl|null>(null),report=useRef(onError);report.current=onError;
 useEffect(()=>{setLinked(null);held.current=null;if(!referenceId)return;let alive=true,timer:ReturnType<typeof setTimeout>;
  const load=async()=>{try{const data=await api<Linked>(`/sessions/${sessionId}/reference-detail`);if(!alive)return;
    if(data.record.id!==referenceId)throw new Error('기준 영상이 변경됐어요. 다시 선택해 주세요.');
    held.current=holdMediaUrl(held.current,data.record.id,data.video_url);setLinked({key,value:{...data,video_url:held.current.url}});
    timer=setTimeout(load,WORKING.includes(data.record.status)?1800:8*60*1000);}
   catch(e){if(alive){report.current((e as Error).message);timer=setTimeout(load,5000);}}};
  void load();return()=>{alive=false;clearTimeout(timer);};},[sessionId,referenceId,refresh]);
 return state?.key===key?state.value:null;
}

export function useReferenceChoices(sessionId:string,exercise:Exercise,refresh:number,onError:(m:string)=>void){
 const [choices,setChoices]=useState<(Session|Reference)[]>([]);const report=useRef(onError);report.current=onError;
 useEffect(()=>{let alive=true;Promise.all([api<{sessions:Session[]}>('/sessions'),api<{references:Reference[]}>('/references')])
  .then(([s,r])=>{if(alive)setChoices([...s.sessions,...r.references].filter(x=>x.id!==sessionId&&x.exercise===exercise));})
  .catch(e=>{if(alive)report.current((e as Error).message);});return()=>{alive=false;};},[sessionId,exercise,refresh]);
 return choices;
}

/** The team report is recomputed on the server whenever the pairing (refKey) changes. */
export function usePlateReport(sessionId:string,refKey:string,referenceId:string|null){
 const [state,setState]=useState<{key:string;report:PlateReportData|null;error:string}|null>(null);
 const [retry,setRetry]=useState(0),key=`${sessionId}:${referenceId}:${refKey}:${retry}`;
 useEffect(()=>{let alive=true;setState(null);api<{report:PlateReportData;reference_id:string|null}>(`/sessions/${sessionId}/plate-report`)
  .then(r=>{if(r.reference_id!==referenceId)throw new Error('비교 대상이 바뀌었어요. 다시 불러와 주세요.');if(alive)setState({key,report:r.report,error:''});})
  .catch(e=>{if(alive)setState({key,report:null,error:(e as Error).message});});return()=>{alive=false;};},[sessionId,refKey,referenceId,retry,key]);
 return {report:state?.key===key?state.report:null,error:state?.key===key?state.error:'',reload:()=>setRetry(n=>n+1)};
}
