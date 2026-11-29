import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {webcrypto,randomUUID,createHash} from 'node:crypto';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/app-preview-runtime/sw.js',import.meta.url),'utf8');
const ORIGIN='https://motionlab.test';
const approvedBytes=new TextEncoder().encode('test-only approved video bytes');
const session={id:'main',title:'실제 분석 예시',exercise:'squat',created_at:'2026-11-26T01:00:00Z',status:'completed',rep_count:5,duration_seconds:19,filename:'squat.mp4',plate_options:{plate_mm:450,load_kg:null,height_cm:null}};
const duplicate={...session,id:'pair',title:'동일 영상 · 반복 비교용'};
const entry={id:'seed-auto',date:'2026-11-26',exercise:'squat',sets:1,reps:5,weight_kg:null,duration_minutes:null,rpe:null,memo:'실제 공개 분석 예시',session_id:'main',source:'auto',metrics:null,session:{id:'main',title:session.title,status:'completed',rep_count:5},created_at:session.created_at,updated_at:session.created_at};
const demoEntry={...entry,id:'seed-demo',date:'2026-11-20',session_id:null,session:null,source:'demo',sets:3,reps:5,weight_kg:40,memo:'더미 데이터 (실제 분석 아님)'};

function harness(actualFiles?:Record<string,unknown>){
 const seedFiles:Record<string,unknown>={
  'manifest.json':{schemaVersion:1,routes:{'/health':'health.json','/config':'config.json','/auth/me':'auth.json','/workouts':'workouts.json','/training':'training.json','/sessions/main':'main.json','/sessions/pair':'pair.json'},sessions:[session,duplicate],references:[],uploads:{squat:{id:'main',filename:'squat.mp4',bytes:approvedBytes.length,sha256:createHash('sha256').update(approvedBytes).digest('hex'),videoUrl:'/demo/squat.mp4',detailPath:'/sessions/main'}},reports:{squat:{linked:'linked.json',unlinked:'unlinked.json'}}},
  'health.json':{status:'ok',model_ready:false,model_status:'not started'},'config.json':{direct_upload:false},'auth.json':{user:{id:'preview-user',username:'local',display_name:'체험'}},
  'workouts.json':{entries:[entry,demoEntry]},'training.json':{routines:[],drafts:[],history:[],notifications:[]},
  'main.json':{session,analysis:{exercise:'squat',rep_count:5},video_url:'/demo/squat.mp4',reference_id:'pair'},'pair.json':{session:duplicate,analysis:{exercise:'squat',rep_count:5},video_url:'/demo/squat.mp4',reference_id:null},
  'linked.json':{report:{has_reference:true},reference_id:'pair'},'unlinked.json':{report:{has_reference:false},reference_id:null},
 };
 const files=actualFiles??seedFiles;
 const listeners=new Map<string,(event:any)=>void>(),fetched:string[]=[],clients:Record<string,string>={a:ORIGIN+'/app-preview/index.html?view=upload',b:ORIGIN+'/app-preview/index.html?view=records',outside:ORIGIN+'/'};
 const context=vm.createContext({URL,URLSearchParams,Request,Response,FormData,Blob,Uint8Array,crypto:{subtle:webcrypto.subtle,randomUUID},Date,Map,Set,console,
  fetch:async(input:string)=>{fetched.push(String(input));assert.ok(String(input).startsWith('/app-preview-data/'),'only public fixture assets may reach the network');const name=String(input).split('/').at(-1)!;return files[name]?new Response(JSON.stringify(files[name]),{headers:{'content-type':'application/json'}}):new Response('',{status:404});},
  self:{location:{origin:ORIGIN},clients:{get:async(id:string)=>clients[id]?{url:clients[id]}:undefined,claim:async()=>{}},skipWaiting:async()=>{},addEventListener:(name:string,handler:(event:any)=>void)=>listeners.set(name,handler)},
 });
 vm.runInContext(source,context,{filename:'app-preview-sw.js'});
 async function dispatch(path:string,{client='a',method='GET',body,origin=ORIGIN}:{client?:string;method?:string;body?:unknown;origin?:string}={}){
  const init:RequestInit={method};if(body!==undefined){if(body instanceof FormData)init.body=body;else{init.body=JSON.stringify(body);init.headers={'content-type':'application/json'};}}
  const request=new Request(origin+path,init);let response:Promise<Response>|undefined;
  listeners.get('fetch')!({request,clientId:client,respondWith:(value:Promise<Response>)=>{response=value;}});
  return response?await response:null;
 }
 async function json(path:string,options?:Parameters<typeof dispatch>[1]){const response=await dispatch('/api'+path,options);assert.ok(response,'API request must be intercepted');return {response,data:await response.json()};}
 return {dispatch,json,fetched,clients};
}

test('worker controls preview API clients only and never sends API requests to a server',async()=>{
 const h=harness();
 assert.equal((await h.json('/health',{client:'outside'})).response.status,403);
 assert.equal((await h.json('/health',{client:'missing'})).response.status,403);
 assert.equal(h.fetched.length,0,'uncontrolled clients do not load fixtures');
 assert.equal((await h.json('/health',{origin:'https://outside.example'})).response.status,403);
 assert.equal(h.fetched.length,0,'foreign API destination never leaves the browser');
 const health=await h.json('/health');assert.equal(health.data.model_ready,true);assert.equal(health.data.storage_mode,'browser-preview');
 assert.equal((await h.json('/unimplemented-private-endpoint',{method:'POST',body:{secret:'must stay local'}})).response.status,501);
 assert.ok(h.fetched.every(path=>path.startsWith('/app-preview-data/')));
 assert.equal(await h.dispatch('/demo/squat.mp4'),null,'media assets keep the normal static fetch path');
});

test('workout create, edit, delete, statistics and reset stay isolated per preview client',async()=>{
 const h=harness(),input={date:'2026-11-26',exercise:'squat',sets:2,reps:4,weight_kg:50,memo:'직접 입력 체험'};
 const added=await h.json('/workouts',{method:'POST',body:input});assert.equal(added.response.status,201);
 const id=added.data.entry.id;
 assert.equal((await h.json('/workouts')).data.entries.length,3);
 assert.equal((await h.json('/workouts',{client:'b'})).data.entries.length,2);
 const stats=await h.json('/workouts/stats?from=2026-11-20&to=2026-11-26');
 assert.equal(stats.data.summary.total_sets,6);assert.equal(stats.data.summary.total_reps,28);assert.equal(stats.data.summary.total_volume_kg,1000);
 assert.equal(stats.data.by_exercise[0].best_weight_kg,50);assert.equal(stats.data.by_exercise[0].strength_demo,false);
 assert.equal(stats.data.daily.length,7);
 await h.json('/workouts/'+id,{method:'PATCH',body:{weight_kg:60}});
 assert.equal((await h.json('/workouts/stats?from=2026-11-20&to=2026-11-26')).data.summary.total_volume_kg,1080);
 await h.json('/workouts/'+id,{method:'DELETE'});assert.equal((await h.json('/workouts')).data.entries.length,2);
 assert.equal((await h.json('/workouts/demo',{method:'DELETE'})).data.deleted,1);
 assert.equal((await h.json('/workouts/demo',{method:'POST',body:{weeks:8}})).data.created,1);
 await h.json('/sessions/main',{method:'DELETE'});assert.equal((await h.json('/sessions')).data.sessions.length,1);
 assert.equal((await h.json('/sessions',{client:'b'})).data.sessions.length,2);
 await h.json('/preview/reset',{method:'POST'});assert.equal((await h.json('/sessions')).data.sessions.length,2);
 assert.equal((await h.json('/workouts',{method:'POST',body:{...input,date:'2026-13-01'}})).response.status,400);
});

test('upload imports only exact approved video bytes and keeps measured result metadata',async()=>{
 const h=harness();
 const form=(bytes:Uint8Array,options={plate_mm:450,load_kg:null,height_cm:null})=>{const data=new FormData();data.append('file',new Blob([new Uint8Array(bytes)],{type:'video/mp4'}),'squat.mp4');data.append('exercise','squat');data.append('plate_options',JSON.stringify(options));data.append('title','업로드 흐름 체험');return data;};
 const foreign=new Uint8Array(approvedBytes.length).fill(7);
 assert.equal((await h.json('/sessions/upload',{method:'POST',body:form(foreign)})).response.status,422,'matching filename and size cannot spoof an approved clip');
 assert.equal((await h.json('/sessions/upload',{method:'POST',body:form(approvedBytes,{plate_mm:400,load_kg:null,height_cm:null})})).response.status,422,'changed calibration cannot reuse measured values');
 const imported=await h.json('/sessions/upload',{method:'POST',body:form(approvedBytes)});assert.equal(imported.response.status,201);assert.equal(imported.data.session.status,'completed');
 assert.match(imported.data.session.stage,/미리 분석한/);
 const detail=await h.json('/sessions/'+imported.data.session.id);assert.equal(detail.data.analysis.rep_count,5);assert.equal(detail.data.video_url,'/demo/squat.mp4');assert.equal(detail.data.session.plate_options.load_kg,null);
 const workouts=(await h.json('/workouts')).data.entries;assert.equal(workouts.find((row:any)=>row.session_id===imported.data.session.id).weight_kg,null);
 assert.ok(h.fetched.every(path=>path.startsWith('/app-preview-data/')));
});

test('actual same-video pairing switches report/reference state without modifying real analyses',async()=>{
 const h=harness();
 assert.equal((await h.json('/sessions/main/plate-report')).data.reference_id,'pair');
 assert.equal((await h.json('/sessions/main/reference-detail')).data.record.id,'pair');
 await h.json('/sessions/main/reference',{method:'POST',body:{reference_id:null}});
 assert.equal((await h.json('/sessions/main/plate-report')).data.report.has_reference,false);
 assert.equal((await h.json('/sessions/main/reference-detail')).response.status,404);
 assert.equal((await h.json('/sessions/main/reference',{method:'POST',body:{reference_id:'main'}})).response.status,400);
 await h.json('/sessions/main/reference',{method:'POST',body:{reference_id:'pair'}});
 const linked=await h.json('/sessions/main/reference-detail');assert.equal(linked.data.kind,'session');assert.equal(linked.data.analysis.rep_count,5);
 const ai=await h.json('/sessions/main/plate-feedback?goal=tempo');assert.equal(ai.data.can_generate,false);assert.equal(ai.data.configured,false);
 assert.equal((await h.json('/sessions/main/plate-feedback',{method:'POST',body:{goal:'tempo'}})).response.status,501);
});

test('routine and training set flow saves once, updates calendar statistics and rejects partial commits',async()=>{
 const h=harness(),started=Date.now()-10000,plan={exercise:'squat',weight:60,reps:5,sets:3};
 await h.json('/training/routines/routine-1',{method:'PUT',body:{name:'체험 루틴',exercises:[plan]}});
 assert.equal((await h.json('/training')).data.routines.length,1);
 const draft={id:'training-1',started,ended:null,active:null,plan,sets:[{...plan,id:'set-1',started:started+1000,ended:started+3000,rest:1000,video:null}]};
 await h.json('/training/drafts/training-1',{method:'PUT',body:draft});assert.equal((await h.json('/training')).data.drafts.length,1);
 const saved=await h.json('/training/finish/training-1',{method:'POST',body:{...draft,ended:started+4000}});assert.equal(saved.response.status,200);assert.ok(saved.data.sets[0].entry_id);
 assert.equal((await h.json('/training')).data.drafts.length,0);assert.equal((await h.json('/training')).data.history.length,1);
 const count=(await h.json('/workouts')).data.entries.length;
 await h.json('/training/finish/training-1',{method:'POST',body:{...draft,ended:started+4000}});assert.equal((await h.json('/workouts')).data.entries.length,count,'finish is idempotent');
 const duplicateVideos={...draft,id:'training-2',ended:started+9000,sets:[{...draft.sets[0],video:'main'},{...draft.sets[0],id:'set-2',started:started+5000,ended:started+7000,video:'main'}]};
 assert.equal((await h.json('/training/finish/training-2',{method:'POST',body:duplicateVideos})).response.status,409);
 assert.equal((await h.json('/workouts')).data.entries.length,count,'failed finish has no partial records');
 assert.equal((await h.json('/training',{client:'b'})).data.history.length,0);
});


test('all published actual-app fixture routes and real report pairings load through the same browser API',async()=>{
 const directory=new URL('../public/app-preview-data/',import.meta.url),files=Object.fromEntries(readdirSync(directory).filter(name=>name.endsWith('.json')).map(name=>[name,JSON.parse(readFileSync(new URL(name,directory),'utf8'))]));
 const manifest=files['manifest.json'],h=harness(files);
 for(const path of Object.keys(manifest.routes)){
  const {response,data}=await h.json(path);assert.equal(response.status,200,`${path}: ${data?.detail??'unexpected response'}`);
  if(path.startsWith('/workouts/stats?')){const expected=files[manifest.routes[path]];/* current_streak counts back from the real today, the fixture was made on its own day: compare it only on that day. */const sameDay=new Date().toISOString().slice(0,10)===expected.range?.to,strip=(s:Record<string,unknown>)=>sameDay?s:{...s,current_streak:undefined};assert.deepEqual(strip(data.summary),strip(expected.summary),path+' summary matches actual backend');assert.deepEqual(data.by_exercise,expected.by_exercise,path+' exercise totals match actual backend');}
 }
 for(const exercise of ['squat','bench_press','deadlift']){
  const id=manifest.uploads[exercise].id,detail=await h.json('/sessions/'+id);assert.equal(detail.data.analysis.rep_count,exercise==='squat'?5:exercise==='bench_press'?6:3);
  const report=await h.json('/sessions/'+id+'/plate-report');assert.ok(report.data.report);
  await h.json('/sessions/'+id+'/reference',{method:'POST',body:{reference_id:null}});assert.equal((await h.json('/sessions/'+id+'/plate-report')).data.reference_id,null);
  await h.json('/sessions/'+id+'/reference',{method:'POST',body:{reference_id:manifest.uploads[exercise].comparisonId}});
  assert.equal((await h.json('/sessions/'+id+'/reference-detail')).data.kind,'session');
 }
 assert.ok(h.fetched.every(path=>path.startsWith('/app-preview-data/')));
});


test('loader waits for its scoped controller and opens the intended actual app screen',async()=>{
 const html=readFileSync(new URL('../public/app-preview-runtime/loader.html',import.meta.url),'utf8'),script=html.match(/<script>([\s\S]*?)<\/script>/)![1];
 async function load(search:string,delayed=false){
  let target='',registered:any=null,change:(()=>void)|null=null;
  const nodes:Record<string,any>={title:{},message:{},retry:{hidden:true}};
  const worker:any={controller:delayed?{scriptURL:ORIGIN+'/old-root-worker.js'}:{scriptURL:ORIGIN+'/app-preview/sw.js'},ready:Promise.resolve(),register:async(url:string,options:unknown)=>{registered={url,options};},
   addEventListener:(_name:string,callback:()=>void)=>{change=callback;},removeEventListener:()=>{change=null;}};
  const context=vm.createContext({URL,URLSearchParams,Date,Number,setTimeout,clearTimeout,location:{origin:ORIGIN,search,replace:(value:string)=>{target=value;},reload:()=>{}},document:{getElementById:(id:string)=>nodes[id]},navigator:{serviceWorker:worker},fetch:async()=>new Response(JSON.stringify({schemaVersion:1,sessions:[{id:'deadlift-first'},{id:'squat-main'}],uploads:{squat:{id:'squat-main'}}}))});
  const running=vm.runInContext(script,context);
  if(delayed){for(let tries=0;tries<10&&!change;tries++)await new Promise(resolve=>setTimeout(resolve,0));assert.equal(target,'','another root worker cannot unlock API calls');worker.controller={scriptURL:ORIGIN+'/app-preview/sw.js'};(change as unknown as ()=>void)();}
  await running;return {target,registered,nodes};
 }
 const opened=await load('?screen=compare',true);assert.equal(opened.target,'/app-preview/index.html?view=result&id=squat-main&focus=compare');assert.equal(opened.registered.url,'/app-preview/sw.js');assert.equal(opened.registered.options.scope,'/app-preview/');
 assert.equal((await load('?screen=stats')).target,'/app-preview/index.html?view=stats');
 assert.equal((await load('?screen=result&id=unknown')).target,'/app-preview/index.html?view=result&id=squat-main');
 assert.equal((await load('?screen=records&date=2026-13-01')).target,'/app-preview/index.html?view=records');
 assert.equal((await load('?screen=records&date=2026-11-26')).target,'/app-preview/index.html?view=records&date=2026-11-26');
});
