/** Landing-page feature tour data (web build only).
 * Hand-authored example numbers that never reach analysis/storage APIs. A clip becomes "real" only when
 * public/demo/<exercise>.json exists — written by scripts/make_landing_demo.py from an offline-app result export —
 * and then its reps/keypoints come from that file instead of the examples below. */
export type DemoExercise='squat'|'bench_press'|'deadlift';
export type DemoPhase='down'|'pause'|'up'|'rest';
/** One repetition, times in seconds on the clip. bottom = far_in (start of the turn), turn = far_out. */
export type DemoRep={n:number;start:number;bottom:number;turn:number;end:number;rom:number;down:number;pause:number;up:number;speed:number;knots?:[number[],number[]]};
export type DemoOverlay={source:string;width:number;height:number;duration:number;
 /** [time, 17×[x,y,score] normalized COCO17] */
 frames:[number,number[][]][];
 /** [time, x, y] normalized plate centre */
 plate:[number,number,number][];
 reps:DemoRep[];plate_mm:number;load_kg:number|null;exercise:DemoExercise;
 frames3d?:[number,number[][]][];angles?:[number,Record<string,number>][]};

type ExerciseInfo={name:string;load:number;plate:number;height:number;firstDown:boolean;
 /** Shown under the processing step and in the tour as "what to look at". */
 focus:string;positions:[string,string,string,string,string]};
export const DEMO_EXERCISES:Record<DemoExercise,ExerciseInfo>={
 squat:{name:'스쿼트',load:100,plate:450,height:175,firstDown:true,focus:'원판이 내려갔다 올라오는 높이와 속도',positions:['시작','하강 중간','바닥','상승 중간','일어섬']},
 bench_press:{name:'벤치프레스',load:60,plate:450,height:175,firstDown:true,focus:'바가 가슴까지 내려왔다 밀려 올라가는 거리',positions:['시작','하강 중간','가슴 근처','상승 중간','팔 폄']},
 deadlift:{name:'데드리프트',load:120,plate:450,height:175,firstDown:false,focus:'바닥에서 들어 올려 몸을 펴기까지의 속도',positions:['바닥','상승 중간','몸 폄','하강 중간','내려놓음']},
};
export const EXERCISE_IDS=Object.keys(DEMO_EXERCISES) as DemoExercise[];

/** Example sets. Speeds slow down rep by rep so the tour has something to find (velocity loss), like a real hard set. */
const EXAMPLE:{[K in DemoExercise]:{lead:number;rest:number;rom:number[];down:number[];pause:number[];up:number[]}}={
 squat:{lead:1.6,rest:.8,rom:[54,53,54,52,51],down:[1.6,1.6,1.7,1.7,1.8],pause:[.2,.2,.2,.3,.3],up:[1,1.05,1.1,1.25,1.4]},
 bench_press:{lead:1.4,rest:.7,rom:[41,40,41,39,38],down:[1.3,1.3,1.4,1.4,1.4],pause:[.4,.4,.4,.5,.5],up:[.9,.95,1.05,1.2,1.35]},
 deadlift:{lead:1.2,rest:1.4,rom:[58,58,57,57,56],down:[1.1,1.1,1.2,1.2,1.3],pause:[.1,.1,.1,.1,.2],up:[1.2,1.25,1.3,1.45,1.6]},
};
const round=(v:number,d=2)=>Math.round(v*10**d)/10**d;
export function exampleReps(exercise:DemoExercise):DemoRep[]{
 const e=EXAMPLE[exercise],first=DEMO_EXERCISES[exercise].firstDown;let t=e.lead;
 return e.rom.map((rom,i)=>{
  // Deadlift goes up first; "bottom/turn" then mark the top (lockout) turn.
  const a=first?e.down[i]:e.up[i],b=first?e.up[i]:e.down[i];
  const rep={n:i+1,start:round(t),bottom:round(t+a),turn:round(t+a+e.pause[i]),end:round(t+a+e.pause[i]+b),rom,down:e.down[i],pause:e.pause[i],up:e.up[i],speed:round(rom/100/e.up[i])};
  t=rep.end+e.rest;return rep;
 });
}
export function clipDuration(reps:DemoRep[]){return round((reps.at(-1)?.end??10)+1.2,1);}

/** Which rep and phase a clip time falls in; progress 0..100 across the rep (50 = turn), used by the diagram. */
export function locate(reps:DemoRep[],time:number){
 const i=reps.findIndex(r=>time>=r.start&&time<r.end+.001);
 if(i<0){const next=reps.findIndex(r=>time<r.start);return {index:next<0?reps.length-1:Math.max(0,next-1),phase:'rest' as DemoPhase,progress:0};}
 const r=reps[i];
 if(r.knots){const progress=100*interpolate(r.knots[0],r.knots[1],time);return {index:i,phase:(time<r.bottom?'down':time<r.turn?'pause':'up') as DemoPhase,progress};}
 if(time<r.bottom)return {index:i,phase:'down' as DemoPhase,progress:50*(time-r.start)/Math.max(.01,r.bottom-r.start)};
 if(time<r.turn)return {index:i,phase:'pause' as DemoPhase,progress:50};
 return {index:i,phase:'up' as DemoPhase,progress:50+50*(time-r.turn)/Math.max(.01,r.end-r.turn)};
}
/** Inverse of locate(): clip time at a rep progress (0..100, 50 = turn). Used to line two reps up by position. */
export function progressTime(rep:DemoRep,progress:number){
 const p=Math.min(100,Math.max(0,progress));
 if(rep.knots)return interpolate(rep.knots[1],rep.knots[0],p/100);
 return p<=50?rep.start+(rep.bottom-rep.start)*p/50:rep.turn+(rep.end-rep.turn)*(p-50)/50;
}
/** Phase names follow the movement direction, so deadlift's first half reads "올리는 중". */
export function phaseName(exercise:DemoExercise,phase:DemoPhase){
 if(phase==='rest')return '쉬는 중';if(phase==='pause')return '방향 전환';
 const down=DEMO_EXERCISES[exercise].firstDown?phase==='down':phase==='up';return down?'내려가는 중':'올라오는 중';
}
/** Five positions of a rep (1 시작 · 2 첫 구간 중간 · 3 전환 · 4 둘째 구간 중간 · 5 끝), like the app's 1–5 keys. */
export function positionTime(rep:DemoRep,position:number){
 const i=Math.min(4,Math.max(0,position));
 return rep.knots?progressTime(rep,[0,24.5,50,75.5,100][i]):[rep.start,(rep.start+rep.bottom)/2,(rep.bottom+rep.turn)/2,(rep.turn+rep.end)/2,rep.end][i];
}
export function summary(reps:DemoRep[]){
 const avg=(k:'rom'|'down'|'pause'|'up'|'speed')=>reps.length?reps.reduce((s,r)=>s+r[k],0)/reps.length:0;
 const first=reps[0]?.speed??0,last=reps.at(-1)?.speed??0;
 return {count:reps.length,rom:Math.round(avg('rom')),speed:round(avg('speed')),down:round(avg('down'),1),pause:round(avg('pause'),1),up:round(avg('up'),1),loss:first?Math.round((1-last/first)*100):0};
}
/** Simple power from bar mass × mean concentric speed (the app labels it 간이 파워, too). */
export const simplePower=(load:number,speed:number)=>Math.round(load*9.81*speed);
/** Distance scales with the entered plate diameter: the tour shows what a wrong diameter does to every number. */
export const scaledRom=(rom:number,actualMm:number,enteredMm:number)=>Math.round(rom*enteredMm/actualMm);

/** Reference (기준 영상) for the compare tour: slightly deeper, steadier, more upright. Values per position 1–5. */
export type CompareRow={label:string;unit:string;me:number[];ref:number[]};
export const COMPARE_ROWS:Record<DemoExercise,CompareRow[]>={
 squat:[{label:'무릎 각도',unit:'°',me:[172,128,84,121,171],ref:[173,124,78,118,172]},{label:'몸통 기울기',unit:'°',me:[6,24,41,31,7],ref:[5,20,32,25,5]},{label:'원판 높이',unit:'cm',me:[0,-27,-52,-26,0],ref:[0,-29,-56,-28,0]}],
 bench_press:[{label:'팔꿈치 각도',unit:'°',me:[168,118,76,114,167],ref:[170,112,72,110,170]},{label:'손목 앞뒤 위치',unit:'cm',me:[0,3,6,4,1],ref:[0,2,3,2,0]},{label:'원판 높이',unit:'cm',me:[0,-20,-40,-19,0],ref:[0,-21,-42,-21,0]}],
 deadlift:[{label:'엉덩이 각도',unit:'°',me:[64,118,172,120,66],ref:[70,124,174,122,70]},{label:'몸통 기울기',unit:'°',me:[52,34,4,33,50],ref:[46,30,3,29,46]},{label:'원판 높이',unit:'cm',me:[0,29,57,28,0],ref:[0,30,58,29,0]}],
};
export const REFERENCE_CHOICES=[
 {id:'saved',title:'내 이전 기록',detail:'11월 18일 · 같은 무게 · 5회',badge:'저장한 영상'},
 {id:'coach',title:'기준 동작 영상',detail:'코치가 찍어 준 시범 영상 · 3회',badge:'기준 영상'},
 {id:'file',title:'새 파일 올리기',detail:'MP4 · 90MB · Full HD 이하',badge:'새 파일'},
] as const;

/** Processing steps shown after 분석 시작 (the offline app reports these stages while it works). */
export const PIPELINE=[
 {title:'영상 확인',detail:'길이·해상도·프레임 수를 읽어요',ms:500},
 {title:'운동하는 사람 찾기',detail:'YOLOX로 사람 위치를 찾아요',ms:800},
 {title:'관절 추정',detail:'RTMPose로 17개 관절을 찾아요',ms:1100},
 {title:'원판 추적',detail:'원판을 따라가며 높이를 기록해요',ms:1000},
 {title:'반복 나누기',detail:'내림·멈춤·올림 구간으로 나눠요',ms:600},
 {title:'3D 골격 만들기',detail:'VideoPose3D로 입체 자세를 추정해요',ms:900},
] as const;

/** Findings like the app's numbered cards; `rep`/`position` say which scene the "이 장면 보기" button opens. */
export function findings(exercise:DemoExercise,reps:DemoRep[]){
 if(!reps.length)return [];
 const s=summary(reps),first=reps[0],last=reps.at(-1)!,slow=[...reps].sort((a,b)=>b.up-a.up)[0];
 const word=exercise==='deadlift'?'들어 올리는':'올라오는',position=exercise==='deadlift'?1:3;
 const change=s.loss>0?`${s.loss}% 느려요`:s.loss<0?`${Math.abs(s.loss)}% 빨라요`:'같아요';
 return [
  {no:1,title:'첫 반복과 마지막 반복의 속도',text:`1회 ${first.speed}m/s → ${last.n}회 ${last.speed}m/s. 마지막 반복이 첫 반복보다 ${change}.`,rep:reps.length-1,position},
  {no:2,title:`${slow.n}회의 ${word} 시간이 가장 길어요`,text:`${slow.up}초로, 세트 평균은 ${s.up}초예요.`,rep:slow.n-1,position},
  {no:3,title:'반복별 이동 거리를 확인해 보세요',text:`반복마다 ${Math.min(...reps.map(r=>r.rom))}~${Math.max(...reps.map(r=>r.rom))}cm 사이예요. 입력한 원판 지름으로 환산한 추정값이에요.`,rep:0,position:2},
 ];
}

/** Records/stats tour: November 2026, today = 25th. Volume = kg × reps × sets. */
export const DEMO_TODAY=25;
export const DEMO_LOG:{day:number;exercise:DemoExercise;kg:number;reps:number;sets:number}[]=[
 {day:3,exercise:'squat',kg:90,reps:5,sets:3},{day:5,exercise:'bench_press',kg:55,reps:6,sets:3},{day:7,exercise:'deadlift',kg:110,reps:5,sets:2},
 {day:10,exercise:'squat',kg:92.5,reps:5,sets:3},{day:12,exercise:'bench_press',kg:57.5,reps:5,sets:3},{day:14,exercise:'deadlift',kg:115,reps:5,sets:2},
 {day:17,exercise:'squat',kg:95,reps:5,sets:3},{day:18,exercise:'squat',kg:100,reps:5,sets:1},{day:19,exercise:'bench_press',kg:60,reps:5,sets:3},
 {day:21,exercise:'deadlift',kg:120,reps:5,sets:2},{day:24,exercise:'squat',kg:97.5,reps:5,sets:3},
];
export const volumeOf=(e:{kg:number;reps:number;sets:number})=>Math.round(e.kg*e.reps*e.sets);
/** Epley estimate, as labelled 추정 1RM in the app. */
export const estimate1rm=(kg:number,reps:number)=>Math.round(kg*(1+reps/30)*10)/10;
/** 12 weeks, oldest first. The first 8 are examples; the last 4 are the Sunday-based weeks of DEMO_LOG
 * (November 2026 starts on a Sunday), so the stats tour agrees with the records calendar. */
const EARLIER={volume:[3150,3300,2800,3600,3750,3400,3900,3300],rm:[98,99,100,100,102,103,104,104],days:[3,3,2,3,3,3,3,3]};
export function weeklySeries(){
 const weeks=[0,1,2,3].map(w=>DEMO_LOG.filter(e=>Math.floor((e.day-1)/7)===w));
 return {
  volume:[...EARLIER.volume,...weeks.map(w=>w.reduce((a,e)=>a+volumeOf(e),0))],
  rm:[...EARLIER.rm,...weeks.map(w=>Math.max(0,...w.filter(e=>e.exercise==='squat').map(e=>estimate1rm(e.kg,e.reps))))],
  days:[...EARLIER.days,...weeks.map(w=>new Set(w.map(e=>e.day)).size)],
 };
}
export function weekLabel(index:number,total:number){const w=total-1-index;return w===0?'이번 주':`${w}주 전`;}

/** Stylized 9-point figure for the fallback diagram (no video yet). Not RTMPose/VideoPose3D output. */
type Point=[number,number,number];
export function demoPose(exercise:DemoExercise,progress:number,variant=0):Point[]{
 const bend=Math.sin(Math.PI*Math.min(100,Math.max(0,progress))/100);
 if(exercise==='bench_press')return [[90,156,0],[116,166,0],[177,169,0],[205,188,0],[219,219,0],[139,133+bend*(23+variant*.4),0],[151,90+bend*(55+variant),0],[139,133+bend*23,22],[151,90+bend*55,22]];
 // Deadlift starts at the bottom: progress 0 = 바닥, 50 = 몸 폄.
 const lift=exercise==='deadlift'?1-bend:bend;
 const hip:Point=exercise==='squat'?[159-lift*(24+variant),148+lift*40,0]:[155-lift*(30+variant*.5),151+lift*20,0];
 const shoulder:Point=exercise==='squat'?[150+lift*(9+variant),99+lift*43,0]:[146+lift*(35+variant),102+lift*62,0];
 const elbow:Point=exercise==='deadlift'?[shoulder[0]+3,shoulder[1]+34,0]:[shoulder[0]+24,shoulder[1]+21,0];
 const wrist:Point=exercise==='deadlift'?[shoulder[0]+5,shoulder[1]+68,0]:[shoulder[0]+19,shoulder[1]+3,0];
 return [[shoulder[0]-4,shoulder[1]-26,0],shoulder,hip,[173+lift*15,197,0],[161,242,0],elbow,wrist,[169+lift*14,197,22],[158,242,22]];
}
export const DEMO_BONES=[[0,1],[1,2],[2,3],[3,4],[1,5],[5,6],[2,7],[7,8]] as const;
/** COCO17 limbs for real overlays (offline-app export). */
export const COCO_BONES=[[5,7],[7,9],[6,8],[8,10],[5,6],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16],[0,5],[0,6]] as const;

/** Clip files (public/demo). Missing files are fine: the tour falls back to the diagram and example numbers. */
export const demoVideo=(exercise:DemoExercise,kind:'main'|'reference'='main')=>`/demo/${exercise}${kind==='reference'?'-reference':''}.mp4`;
export const demoOverlay=(exercise:DemoExercise,kind:'main'|'reference'='main')=>`/demo/${exercise}${kind==='reference'?'-reference':''}.json`;

/** Accept only a well-formed overlay; anything else is ignored (tour keeps the examples). */
export function parseOverlay(value:unknown):DemoOverlay|null{
 if(!value||typeof value!=='object')return null;
 const o=value as Partial<DemoOverlay>;
 const num=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
 if(o.source!=='motionlab-offline-export'||!num(o.width)||!num(o.height)||o.width<=0||o.height<=0||o.width>16384||o.height>16384||!num(o.duration)||o.duration<=0||o.duration>180)return null;
 if(!o.exercise||!Object.hasOwn(DEMO_EXERCISES,o.exercise)||!num(o.plate_mm)||o.plate_mm<=0||!(o.load_kg===null||num(o.load_kg)&&o.load_kg>0))return null;
 if(!Array.isArray(o.frames)||!Array.isArray(o.reps)||!Array.isArray(o.plate)||!o.reps.length)return null;
 const timeline=(rows:unknown,valid:(v:unknown)=>boolean):boolean=>{
  if(!Array.isArray(rows))return false;let last=-1;
  return rows.every(row=>{if(!Array.isArray(row)||row.length!==2||!num(row[0])||row[0]<last||row[0]<0||row[0]>o.duration!+.05||!valid(row[1]))return false;last=row[0];return true;});
 };
 const points=(v:unknown,conf:boolean)=>Array.isArray(v)&&(v.length===0||v.length===17&&v.every(p=>Array.isArray(p)&&p.length===3&&p.every(num)&&(!conf||p[2]>=0&&p[2]<=1)));
 if(!timeline(o.frames,p=>points(p,true)))return null;
 let last=-1;
 if(!o.plate.every(p=>Array.isArray(p)&&p.length===3&&p.every(num)&&p[0]>=last&&p[0]>=0&&p[0]<=o.duration!+.05&&(last=p[0])>=0))return null;
 let end=0;
 for(let i=0;i<o.reps.length;i++){
  const r=o.reps[i];
  if(!r||r.n!==i+1||!['start','bottom','turn','end','rom','down','pause','up','speed'].every(k=>num((r as Record<string,unknown>)[k])))return null;
  if(r.start<end-.15||r.start<0||r.start>=r.bottom||r.bottom>r.turn||r.turn>=r.end||r.end>o.duration+.05||r.rom<=0||r.down<=0||r.up<=0||r.pause<0||r.speed<=0)return null;
  end=r.end;
  if(r.knots){
   if(!Array.isArray(r.knots)||r.knots.length!==2)return null;
   const [t,p]=r.knots;
   if(!Array.isArray(t)||!Array.isArray(p)||t.length!==p.length||t.length<2||!t.every(num)||!p.every(num))return null;
   if(t.some((v,j)=>v<r.start-.15||v>r.end+.15||j>0&&v<t[j-1])||p.some((v,j)=>v<0||v>1||j>0&&v<p[j-1]))return null;
   if(p[0]>.05||p.at(-1)!<.95)return null;
  }
 }
 if(o.frames3d!==undefined&&!timeline(o.frames3d,p=>points(p,false)))return null;
 if(o.angles!==undefined&&!timeline(o.angles,v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.values(v).every(num)))return null;
 return o as DemoOverlay;
}
/** Fresh nearest observation only. Never bridge a long tracking gap. */
export function frameAt<T>(frames:[number,T][],time:number,maxGap=.4):[number,T]|null{
 if(!frames.length)return null;let lo=0,hi=frames.length-1;
 while(lo<hi){const mid=(lo+hi)>>1;if(frames[mid][0]<time)lo=mid+1;else hi=mid;}
 const prev=frames[Math.max(0,lo-1)],frame=Math.abs(prev[0]-time)<Math.abs(frames[lo][0]-time)?prev:frames[lo];
 return Math.abs(frame[0]-time)<=maxGap?frame:null;
}
function interpolate(xs:number[],ys:number[],value:number){
 if(value<=xs[0])return ys[0];
 for(let i=1;i<xs.length;i++)if(xs[i]>=value){const d=xs[i]-xs[i-1];return d>0?ys[i-1]+(ys[i]-ys[i-1])*(value-xs[i-1])/d:ys[i];}
 return ys.at(-1)!;
}
export type ObservedCompareRow={label:string;unit:string;me:(number|null)[];ref:(number|null)[]};
/** Pixel-space inner angles from the published RTMPose points; no unavailable joint is filled. */
export function realCompareRows(left:DemoOverlay,right:DemoOverlay,a:DemoRep,b:DemoRep):ObservedCompareRow[]{
 const triples=left.exercise==='bench_press'?[[5,7,9],[6,8,10]]:left.exercise==='deadlift'?[[5,11,13],[6,12,14]]:[[11,13,15],[12,14,16]];
 const angles=(o:DemoOverlay,r:DemoRep)=>{
  const frames=[0,1,2,3,4].map(p=>frameAt(o.frames,positionTime(r,p))?.[1]);
  const side=triples.map(ids=>frames.reduce((s,kp)=>s+Math.min(...ids.map(i=>kp?.[i]?.[2]??0)),0));
  const ids=triples[side[1]>side[0]?1:0];
  return frames.map(kp=>{
   if(!kp||ids.some(i=>!kp[i]||kp[i][2]<.5))return null;
   const [a,b,c]=ids.map(i=>[kp[i][0]*o.width,kp[i][1]*o.height]);
   const u=[a[0]-b[0],a[1]-b[1]],v=[c[0]-b[0],c[1]-b[1]],den=Math.hypot(...u)*Math.hypot(...v);
   return den>0?Math.round(Math.acos(Math.max(-1,Math.min(1,(u[0]*v[0]+u[1]*v[1])/den)))*180/Math.PI):null;
  });
 };
 const label=left.exercise==='bench_press'?'팔꿈치 각도 (2D)':left.exercise==='deadlift'?'엉덩이 각도 (2D)':'무릎 각도 (2D)';
 return [{label,unit:'°',me:angles(left,a),ref:angles(right,b)},
  {label:'반복 시작 후 시간',unit:'초',me:[0,1,2,3,4].map(p=>round(positionTime(a,p)-a.start,1)),ref:[0,1,2,3,4].map(p=>round(positionTime(b,p)-b.start,1))}];
}

/** GitHub button target: NEXT_PUBLIC_GITHUB_URL, else SITE_GITHUB below. Only plain https://github.com/<owner>/<repo>. */
export const SITE_GITHUB='https://github.com/wskang253/motionlab';  // public team repository (2026-11-29)
export function githubProjectUrl(value:string|undefined):string|null{
 if(!value)return null;
 try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='github.com'&&/^\/[\w.-]+\/[\w.-]+\/?$/.test(u.pathname)&&!u.username&&!u.password&&!u.search&&!u.hash?u.href:null;}catch{return null;}
}
