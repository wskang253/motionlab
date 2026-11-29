'use client';
import {Camera,ImagePlus,Download} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {EXERCISES} from '../../lib/types';
import {duration,trainingTimes,type Training} from '../../lib/training';
export function ShareCard({workout}:{workout:Training}){
 const canvas=useRef<HTMLCanvasElement>(null),[photo,setPhoto]=useState<File|null>(null),[error,setError]=useState('');
 useEffect(()=>{let cancelled=false;const c=canvas.current;if(!c)return;const ctx=c.getContext('2d');if(!ctx)return;
  (async()=>{c.width=1080;c.height=1350;ctx.fillStyle='#101116';ctx.fillRect(0,0,1080,1350);
   if(photo){try{const bitmap=await createImageBitmap(photo);if(cancelled){bitmap.close();return;}const scale=Math.max(1080/bitmap.width,1350/bitmap.height);ctx.drawImage(bitmap,(1080-bitmap.width*scale)/2,(1350-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale);bitmap.close();}catch{setError('사진을 읽을 수 없습니다. JPG 또는 PNG를 선택해 주세요.');}}
   const g=ctx.createLinearGradient(0,350,0,1350);g.addColorStop(0,'#00000022');g.addColorStop(1,'#000000ee');ctx.fillStyle=g;ctx.fillRect(0,0,1080,1350);ctx.fillStyle='#d5fca5';ctx.font='bold 32px sans-serif';ctx.fillText('MotionLab · 운동 완료',64,100);ctx.fillStyle='white';ctx.font='bold 92px sans-serif';ctx.fillText('오늘 운동 완료.',64,770);ctx.font='32px sans-serif';ctx.fillText(new Date(workout.started).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'}),64,830);
   const t=trainingTimes(workout,Date.now());ctx.font='bold 43px sans-serif';ctx.fillText(`${workout.sets.length} 세트   ·   ${duration(t.total)}`,64,915);ctx.font='30px sans-serif';let y=990;
   for(const ex of EXERCISES){const rows=workout.sets.filter(s=>s.exercise===ex.id);if(rows.length){ctx.fillText(`${ex.name}  ${rows.length}세트 / 최대 ${Math.max(...rows.map(s=>s.weight))}kg / 총 ${rows.reduce((n,s)=>n+s.reps,0)}회`,64,y);y+=60;}}
   ctx.fillStyle='#d8d8de';ctx.font='24px sans-serif';ctx.fillText('나의 기록, 나의 꾸준함.   #오운완',64,1260);
  })();return()=>{cancelled=true;};
 },[photo,workout]);
 function choose(f?:File){if(!f)return;if(f.size>20*1024*1024){setError('사진은 20MB 이하로 선택해 주세요.');return;}setError('');setPhoto(f);}
 async function download(){const c=canvas.current;if(!c)return;const blob=await new Promise<Blob|null>(resolve=>c.toBlob(resolve,'image/png'));if(!blob)return;const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='MotionLab-오운완.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section className="tr-share"><h3>공유</h3><p>사진과 운동 기록을 합성해 이미지로 저장해요. 사진은 이 기기에서만 처리합니다.</p><div className="share-photo-actions"><label className="button button-light"><Camera size={20} aria-hidden="true"/>카메라로 촬영<input aria-label="카메라로 사진 촬영" type="file" accept="image/*" capture="user" onChange={e=>{choose(e.target.files?.[0]);e.target.value='';}}/></label><label className="button button-light"><ImagePlus size={20} aria-hidden="true"/>사진 선택<input aria-label="공유 사진 선택" type="file" accept="image/*" onChange={e=>{choose(e.target.files?.[0]);e.target.value='';}}/></label></div>{error&&<p role="alert">{error}</p>}<canvas ref={canvas} aria-label="사진과 운동 기록을 합성한 공유 카드"/><button className="button button-dark" onClick={download}><Download size={18}/>공유 이미지 저장</button></section>;
}
