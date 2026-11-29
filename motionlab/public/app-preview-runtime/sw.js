/* MotionLab's actual offline UI, backed only by approved public examples in browser memory.
 * This worker controls /app-preview/ documents. It never forwards an /api request. */
'use strict';
const DATA_ROOT='/app-preview-data/';
const CLIENT_ROOT='/app-preview/';
const EXERCISES=['squat','bench_press','deadlift'];
const states=new Map(),fixtures=new Map();
let manifestPromise;
const copy=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
const result=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-motionlab-preview':'browser-memory',...headers}});
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const now=()=>new Date().toISOString();
const uid=()=>crypto.randomUUID();
const day=stamp=>new Date(new Date(stamp).getTime()+9*3600000).toISOString().slice(0,10);
const isoDay=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const date=new Date(value+'T00:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;};
const addDay=(value,offset)=>new Date(Date.parse(value+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const monday=value=>addDay(value,-((new Date(value+'T00:00:00Z').getUTCDay()+6)%7));
const round=(value,digits=1)=>Math.round(value*10**digits)/10**digits;
const number=(value,min,max,integer=false)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max&&(!integer||Number.isInteger(value));

async function file(name){
 if(typeof name!=='string'||!/^[\w.-]+\.json$/.test(name)||name.includes('..'))fail('체험 데이터 경로를 확인할 수 없어요.',503);
 if(!fixtures.has(name))fixtures.set(name,fetch(DATA_ROOT+name,{cache:'no-cache',credentials:'omit'}).then(async response=>{if(!response.ok)fail('공개 체험 데이터를 불러오지 못했어요.',503);return response.json();}).catch(error=>{fixtures.delete(name);throw error;}));
 return fixtures.get(name);
}
async function manifest(){
 if(!manifestPromise)manifestPromise=file('manifest.json').then(data=>{if(data.schemaVersion!==1||!data.routes||!Array.isArray(data.sessions)||!data.uploads)fail('체험 데이터 버전이 맞지 않아요.',503);return data;}).catch(error=>{manifestPromise=undefined;throw error;});
 return manifestPromise;
}
async function fixture(path,optional=false){
 const m=await manifest(),name=m.routes[path];
 if(!name){if(optional)return null;fail('이 기능은 오프라인판에서 사용할 수 있어요.',501);}
 return copy(typeof name==='string'?await file(name):name);
}
async function makeState(){
 const m=await manifest(),workouts=await fixture('/workouts',true),training=await fixture('/training',true);
 return {sessions:copy(m.sessions),references:copy(m.references||[]),details:new Map(),links:new Map(),deleted:new Set(),entries:copy(workouts?.entries||[]),seedEntries:copy(workouts?.entries||[]),training:training||{routines:[],drafts:[],history:[],notifications:[]},finished:new Map()};
}
async function stateFor(clientId){
 if(!states.has(clientId))states.set(clientId,makeState().catch(error=>{states.delete(clientId);throw error;}));
 return states.get(clientId);
}
async function detail(state,id){
 if(state.deleted.has(id))fail('이 체험 기록은 삭제됐어요. 체험을 새로 시작하면 복원돼요.',404);
 if(!state.details.has(id)){
  const isSession=state.sessions.some(row=>row.id===id),isReference=state.references.some(row=>row.id===id);
  if(!isSession&&!isReference)fail('체험 기록을 찾을 수 없어요.',404);
  const data=await fixture((isSession?'/sessions/':'/references/')+id);
  state.details.set(id,data);
  if(isSession&&!state.links.has(id))state.links.set(id,data.reference_id||null);
 }
 const data=copy(state.details.get(id));
 if(data.session)data.reference_id=state.links.get(id)||null;
 return data;
}
function rowOf(data){return data.session||data.reference||data.record;}
function recordOf(state,id){return state.sessions.find(row=>row.id===id)||state.references.find(row=>row.id===id);}
async function plateReport(state,id){
 const data=await detail(state,id),referenceId=state.links.get(id)||null,m=await manifest();
 let payload;
 const names=m.reports?.[data.session.exercise];
 if(names)payload=copy(await file(referenceId?names.linked:names.unlinked));
 else payload=await fixture('/sessions/'+id+'/plate-report');
 payload.reference_id=referenceId;
 return payload;
}
function entry(state,body,old){
 const value={...(old||{}),...body};
 if(!isoDay(value.date)||!EXERCISES.includes(value.exercise)||!number(value.sets,1,50,true)||!number(value.reps,0,500,true))fail('날짜·종목·세트·횟수를 확인해 주세요.');
 for(const [key,min,max] of [['weight_kg',0,1000],['duration_minutes',0,600],['rpe',1,10]])if(value[key]!=null&&!number(value[key],min,max))fail('입력한 숫자 범위를 확인해 주세요.');
 if(typeof (value.memo||'')!=='string'||(value.memo||'').length>500)fail('메모는 500자 이하로 입력해 주세요.');
 const linked=value.session_id?state.sessions.find(row=>row.id===value.session_id):null;
 if(value.session_id&&(!linked||linked.exercise!==value.exercise))fail('같은 종목의 체험 영상을 골라 주세요.');
 return {id:old?.id||uid(),date:value.date,exercise:value.exercise,sets:value.sets,reps:value.reps,weight_kg:value.weight_kg??null,duration_minutes:value.duration_minutes??null,rpe:value.rpe??null,memo:value.memo||'',session_id:linked?.id||null,session:linked?{id:linked.id,title:linked.title,status:linked.status,rep_count:linked.rep_count}:null,source:old?.source||'manual',metrics:old?.metrics||null,created_at:old?.created_at||now(),updated_at:now()};
}
function selectedEntries(state,url){const first=url.searchParams.get('from')||'0000-01-01',last=url.searchParams.get('to')||'9999-12-31';return state.entries.filter(row=>row.date>=first&&row.date<=last).sort((a,b)=>b.date.localeCompare(a.date));}
function streaks(days,today){let longest=0,current=0,previous='';for(const date of [...new Set(days)].sort()){current=previous&&addDay(previous,1)===date?current+1:1;longest=Math.max(longest,current);previous=date;}return {longest,current:previous>=addDay(today,-1)&&previous<=today?current:0};}
function stats(state,url){
 const today=day(now()),first=url.searchParams.get('from')||addDay(today,-27),last=url.searchParams.get('to')||today;
 if(!isoDay(first)||!isoDay(last)||first>last||Date.parse(last)-Date.parse(first)>400*86400000)fail('조회 기간은 400일 이내로 골라 주세요.');
 const entries=selectedEntries(state,url),daily=[],weekly=[],by_exercise=[],trends=[];
 for(let date=first;date<=last;date=addDay(date,1))daily.push({date,sets:0,reps:0,volume_kg:0,exercises:[],entries:0});
 for(let date=monday(first);date<=last;date=addDay(date,7))weekly.push({week_start:date,days:0,sets:0,reps:0,volume_kg:0});
 const map=new Map(daily.map(row=>[row.date,row]));
 for(const row of entries){const d=map.get(row.date);if(!d)continue;d.sets+=row.sets;d.reps+=row.sets*row.reps;d.volume_kg+=row.sets*row.reps*(row.weight_kg||0);d.entries++;if(!d.exercises.includes(row.exercise))d.exercises.push(row.exercise);if(row.metrics)trends.push({date:row.date,exercise:row.exercise,avg_rep_seconds:row.metrics.avg_rep_seconds??null,min_angle:row.metrics.min_angle??null,tracking:row.metrics.tracking??null,source:row.source});}
 for(const d of daily){d.volume_kg=round(d.volume_kg);d.exercises.sort((a,b)=>EXERCISES.indexOf(a)-EXERCISES.indexOf(b));if(d.entries){const w=weekly.find(w=>w.week_start===monday(d.date));w.days++;w.sets+=d.sets;w.reps+=d.reps;w.volume_kg=round(w.volume_kg+d.volume_kg);}}
 for(const exercise of EXERCISES){const rows=entries.filter(row=>row.exercise===exercise);if(!rows.length)continue;const lifts=rows.filter(row=>row.weight_kg>0&&row.reps>0),real=lifts.filter(row=>row.source!=='demo'),use=real.length?real:lifts;by_exercise.push({exercise,days:new Set(rows.map(row=>row.date)).size,sets:rows.reduce((a,row)=>a+row.sets,0),reps:rows.reduce((a,row)=>a+row.sets*row.reps,0),volume_kg:round(rows.reduce((a,row)=>a+row.sets*row.reps*(row.weight_kg||0),0)),best_weight_kg:use.length?Math.max(...use.map(row=>row.weight_kg)):null,est_1rm_kg:use.length?round(Math.max(...use.map(row=>row.weight_kg*(1+row.reps/30)))):null,strength_demo:!!lifts.length&&!real.length});}
 const active=daily.filter(row=>row.entries),period=streaks(active.map(row=>row.date),today),all=streaks(state.entries.filter(row=>row.date<=today).map(row=>row.date),today);
 return {range:{from:first,to:last},summary:{workout_days:active.length,total_sets:active.reduce((a,row)=>a+row.sets,0),total_reps:active.reduce((a,row)=>a+row.reps,0),total_volume_kg:round(active.reduce((a,row)=>a+row.volume_kg,0)),current_streak:all.current,longest_streak:period.longest,analyzed_sessions:new Set(entries.map(row=>row.session_id).filter(Boolean)).size,demo_entries:entries.filter(row=>row.source==='demo').length},daily,weekly,by_exercise,trends:trends.sort((a,b)=>a.date.localeCompare(b.date))};
}
function plan(value){if(!value||!EXERCISES.includes(value.exercise)||!number(value.weight,0,1000)||!number(value.reps,0,500,true)||!number(value.sets,1,50,true))fail('운동·무게·횟수·세트를 확인해 주세요.');return {exercise:value.exercise,weight:value.weight,reps:value.reps,sets:value.sets};}
function draft(value,id){
 if(!value||!number(value.started,0,Date.now()+60000)||!Array.isArray(value.sets)||value.sets.length>100)fail('임시 운동 형식을 확인해 주세요.');
 if(value.ended!==null&&!number(value.ended,value.started,value.started+86400000))fail('운동 종료 시간을 확인해 주세요.');
 let previous=value.started;const ids=new Set();
 const sets=value.sets.map(row=>{const p=plan(row);if(typeof row.id!=='string'||ids.has(row.id)||!number(row.started,previous,value.started+86400000)||!number(row.ended,row.started,value.ended??Date.now()+60000))fail('세트 시간을 확인해 주세요.');ids.add(row.id);const rest=Math.max(0,row.started-previous);previous=row.ended;return {...p,id:row.id,started:row.started,ended:row.ended,rest,video:row.video||null};});
 if(value.active!==null&&!number(value.active,previous,value.started+86400000))fail('현재 세트 시간을 확인해 주세요.');
 return {id,started:value.started,ended:value.ended,active:value.active,plan:plan(value.plan),sets};
}
async function upload(state,request,reference){
 const m=await manifest(),form=await request.formData(),video=form.get('file'),exercise=form.get('exercise'),sample=m.uploads[exercise];
 if(!sample||!video||typeof video.arrayBuffer!=='function'||video.size!==sample.bytes||video.size>20*1024*1024)fail('체험에서는 제공된 실제 예시 영상만 선택할 수 있어요. 내 영상 분석은 오프라인판에서 실행해 주세요.',422);
 if(!sample.sha256)fail('공개 영상 검증 정보가 준비되지 않았어요.',503);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await video.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
 if(digest!==sample.sha256)fail('제공된 공개 예시 영상과 다른 파일이에요. 예시 선택 버튼으로 다시 골라 주세요.',422);
 const original=await detail(state,sample.id),source=rowOf(original);
 const options=form.has('plate_options')?JSON.parse(String(form.get('plate_options'))):source.plate_options;
 if(options&&JSON.stringify({plate_mm:options.plate_mm,load_kg:options.load_kg??null,height_cm:options.height_cm??null})!==JSON.stringify({plate_mm:source.plate_options?.plate_mm??450,load_kg:source.plate_options?.load_kg??null,height_cm:source.plate_options?.height_cm??null}))fail('체험 영상은 표시된 원판 입력값으로 미리 분석했어요. 다른 입력값의 재분석은 오프라인판에서 실행해 주세요.',422);
 const id=uid(),created={...copy(source),id,title:String(form.get('title')||source.title).slice(0,160),created_at:now(),filename:exercise+'.mp4',status:'completed',stage:'미리 분석한 공개 예시 결과를 열었어요.',input_type:form.get('input_type')==='webcam'?'webcam':'upload'};
 const data=copy(original);if(reference){data.reference=created;delete data.session;state.references.unshift(created);}else{data.session=created;delete data.reference;data.reference_id=null;state.sessions.unshift(created);state.links.set(id,null);}
 data.video_url=sample.videoUrl;state.details.set(id,data);
 if(!reference){state.entries.unshift({id:uid(),date:day(created.created_at),exercise,sets:1,reps:created.rep_count||0,weight_kg:null,duration_minutes:round(created.duration_seconds/60,2),rpe:null,memo:'공개 예시 영상의 실제 분석 결과 · 브라우저 체험 기록',session_id:id,source:'auto',metrics:null,session:{id,title:created.title,status:'completed',rep_count:created.rep_count},created_at:now(),updated_at:now()});}
 return result(reference?{reference:created}:{session:created},201);
}

async function handleApi(request,clientId){
 const client=clientId&&await self.clients.get(clientId);
 if(!client) return result({detail:'체험 화면에서 다시 열어 주세요.'},403);
 const clientUrl=new URL(client.url);
 if(clientUrl.origin!==self.location.origin||!clientUrl.pathname.startsWith(CLIENT_ROOT))return result({detail:'체험 화면에서만 사용할 수 있어요.'},403);
 const url=new URL(request.url);if(url.origin!==self.location.origin||!url.pathname.startsWith('/api/'))return result({detail:'지원하지 않는 체험 요청이에요.'},403);
 const path=url.pathname.slice(4),method=request.method.toUpperCase();
 if(method==='POST'&&path==='/preview/reset'){states.delete(clientId);return result({ok:true});}
 const state=await stateFor(clientId);
 let match;
 if(method==='GET'){
  if(path==='/health'){const health=await fixture('/health',true);return result({...health,status:'ok',model_ready:true,model_status:'미리 분석된 공개 예시 준비',storage_mode:'browser-preview'});}
  if(path==='/sessions')return result({sessions:state.sessions});
  if(path==='/references')return result({references:state.references});
  if(path==='/workouts')return result({entries:selectedEntries(state,url)});
  if(path==='/workouts/stats')return result(stats(state,url));
  if(path==='/training')return result(state.training);
  if((match=path.match(/^\/(sessions|references)\/([^/]+)$/)))return result(await detail(state,match[2]));
  if((match=path.match(/^\/sessions\/([^/]+)\/reference-detail$/))){const id=state.links.get(match[1])??(await detail(state,match[1])).reference_id;if(!id)fail('비교할 영상을 먼저 골라 주세요.',404);const other=await detail(state,id);return result({record:rowOf(other),analysis:other.analysis,video_url:other.video_url,kind:state.sessions.some(row=>row.id===id)?'session':'reference'});}
  if((match=path.match(/^\/sessions\/([^/]+)\/plate-report$/)))return result(await plateReport(state,match[1]));
  if((match=path.match(/^\/sessions\/([^/]+)\/plate-feedback$/))){const data=await detail(state,match[1]),m=await manifest(),goal=['comparison','consistency','tempo'].includes(url.searchParams.get('goal'))?url.searchParams.get('goal'):'consistency',original=m.uploads[data.session.exercise].id;const cached=await fixture('/sessions/'+original+'/plate-feedback?goal='+goal,true);return result(cached?{...cached,configured:false,can_generate:false,retry_after_s:0}:{status:'ready',model:'',message:'AI 설명 생성은 오프라인판에서 API 키를 연결한 뒤 사용할 수 있어요.',code:'PREVIEW_NO_AI',configured:false,can_generate:false,retry_after_s:0,attempts:0,cached:false,goal,report:{goal_label:'미리 분석된 실제 예시',comparison_context:'',summary:{observations:[],text:''},findings:[],next_checks:[]},cards:[],limitations:['브라우저 체험에서는 API 키나 유료 AI 호출을 사용하지 않아요.']});}
  if((match=path.match(/^\/export\/([^/]+)$/))){const data=await detail(state,match[1]);return result({session:data.session,analysis:data.analysis},200,{'content-disposition':`attachment; filename="motionlab-preview-${match[1]}.json"`});}
  if((match=path.match(/^\/(sessions|references)\/([^/]+)\/video$/))){const data=await detail(state,match[2]);return Response.redirect(new URL(data.video_url,self.location.origin).href,302);}
  if(path==='/feedback/key-status')return result({configured:false,source:'none',message:'브라우저 체험에서는 API 키를 사용하지 않아요.'});
  const sorted=new URLSearchParams(url.searchParams);sorted.sort();const key=path+(sorted.size?'?'+sorted:'');
  return result(await fixture((await manifest()).routes[key]?key:path));
 }
 if(method==='POST'&&(path==='/sessions/upload'||path==='/references'))return upload(state,request,path==='/references');
 const body=method==='DELETE'?{}:await request.json().catch(()=>({}));
 if(method==='POST'&&(match=path.match(/^\/sessions\/([^/]+)\/reference$/))){const current=await detail(state,match[1]),referenceId=body.reference_id||null,other=referenceId?recordOf(state,referenceId):null;if(referenceId&&(!other||referenceId===match[1]||other.exercise!==current.session.exercise))fail('같은 종목의 다른 공개 예시 기록을 골라 주세요.');state.links.set(match[1],referenceId);return result({reference_id:referenceId});}
 if(method==='DELETE'&&(match=path.match(/^\/(sessions|references)\/([^/]+)$/))){await detail(state,match[2]);state.deleted.add(match[2]);state.sessions=state.sessions.filter(row=>row.id!==match[2]);state.references=state.references.filter(row=>row.id!==match[2]);state.entries=state.entries.filter(row=>row.session_id!==match[2]);for(const [id,ref]of state.links)if(ref===match[2])state.links.set(id,null);return result({ok:true});}
 if(method==='POST'&&(match=path.match(/^\/(sessions|references)\/([^/]+)\/(retry|cancel)$/))){const data=await detail(state,match[2]);return result(match[1]==='sessions'?{session:data.session}:{reference:rowOf(data)});}
 if(method==='POST'&&path==='/workouts')return result({entry:(()=>{const item=entry(state,body);state.entries.unshift(item);return item;})()},201);
 if(method==='POST'&&path==='/workouts/demo'){const existing=new Set(state.entries.map(row=>row.id)),rows=state.seedEntries.filter(row=>row.source==='demo'&&!existing.has(row.id));state.entries.push(...copy(rows));return result({created:rows.length},201);}
 if(method==='DELETE'&&path==='/workouts/demo'){const count=state.entries.length;state.entries=state.entries.filter(row=>row.source!=='demo');return result({deleted:count-state.entries.length});}
 if((match=path.match(/^\/workouts\/([^/]+)$/))){const index=state.entries.findIndex(row=>row.id===match[1]);if(index<0)fail('체험 운동 기록을 찾을 수 없어요.',404);if(method==='DELETE'){state.entries.splice(index,1);return result({ok:true});}if(method==='PATCH'){state.entries[index]=entry(state,body,state.entries[index]);return result({entry:state.entries[index]});}}
 if(method==='PUT'&&(match=path.match(/^\/training\/routines\/([^/]+)$/))){if(typeof body.name!=='string'||!body.name.trim()||body.name.length>60||!Array.isArray(body.exercises)||body.exercises.length<1||body.exercises.length>12)fail('루틴 이름과 운동을 확인해 주세요.');const row={id:match[1],name:body.name.trim(),exercises:body.exercises.map(plan)};state.training.routines=state.training.routines.filter(row=>row.id!==match[1]);state.training.routines.unshift(row);return result(row);}
 if(method==='PUT'&&(match=path.match(/^\/training\/drafts\/([^/]+)$/))){if(state.finished.has(match[1]))fail('이미 저장한 체험 운동이에요.',409);const row=draft(body,match[1]);state.training.drafts=state.training.drafts.filter(row=>row.id!==match[1]);state.training.drafts.unshift(row);return result(row);}
 if(method==='DELETE'&&(match=path.match(/^\/training\/(routine|draft)\/([^/]+)$/))){const key=match[1]==='routine'?'routines':'drafts';state.training[key]=state.training[key].filter(row=>row.id!==match[2]);return result({ok:true});}
 if(method==='POST'&&(match=path.match(/^\/training\/finish\/([^/]+)$/))){if(state.finished.has(match[1]))return result(state.finished.get(match[1]));const row=draft(body,match[1]);if(!row.sets.length||row.ended===null||row.active!==null)fail('세트를 종료한 뒤 체험 기록을 저장해 주세요.');const created=[],videos=new Set();for(const set of row.sets){if(set.video&&(!recordOf(state,set.video)||videos.has(set.video)||state.entries.some(item=>item.session_id===set.video&&item.source!=='auto')))fail('이미 다른 세트에 연결됐거나 찾을 수 없는 체험 영상이에요.',409);if(set.video)videos.add(set.video);created.push(entry(state,{date:day(set.started),exercise:set.exercise,sets:1,reps:set.reps,weight_kg:set.weight,duration_minutes:round((set.ended-set.started)/60000,3),memo:'세트 타이머 체험 기록 · 브라우저 안에서만 저장',session_id:set.video||null}));}state.entries=state.entries.filter(item=>!videos.has(item.session_id)||item.source!=='auto');state.entries.push(...created);row.sets.forEach((set,index)=>{set.entry_id=created[index].id;});state.training.drafts=state.training.drafts.filter(item=>item.id!==row.id);state.training.history.unshift(copy(row));state.finished.set(row.id,copy(row));return result(row);}
 fail('이 기능은 오프라인판에서 사용할 수 있어요. 브라우저 체험에서는 새 영상을 분석하거나 API 키를 저장하지 않아요.',501);
}
async function respond(request,clientId){try{return await handleApi(request,clientId);}catch(error){return result({detail:error.status?error.message:'체험 데이터를 불러오지 못했어요. 다시 열어 주세요.'},error.status||503);}}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(url.pathname==='/api'||url.pathname.startsWith('/api/'))event.respondWith(respond(event.request,event.clientId));});
