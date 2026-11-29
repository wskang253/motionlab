import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {angleAt} from '../src/components/compare/shared.ts';
import {saveRecordingDraft,loadRecordingDraft,clearRecordingDraft} from '../src/lib/recordingDraft.ts';

test('angle comparison leaves a long observation gap empty',()=>{
 const frames=[{time:0,angles:{knee:60}},{time:.95,angles:{}},{time:1.05,angles:{}},{time:2,angles:{knee:120}}] as any;
 assert.equal(angleAt(frames,1,'knee'),null);assert.equal(angleAt(frames,0,'knee'),60);
 assert.equal(angleAt([{time:0,angles:{knee:60}},{time:.2,angles:{knee:120}}] as any,.1,'knee'),90);
});

function hooks(){
 let cursor=0;const cells:any[]=[];let pending:(()=>void)[]=[];
 const requests:{resolve:(v:any)=>void;reject:(v:any)=>void}[]=[],timers:{fn:()=>void;delay:number}[]=[];
 const react={useState:(initial:any)=>{const i=cursor++;cells[i]??={value:initial};return [cells[i].value,(v:any)=>{cells[i].value=typeof v==='function'?v(cells[i].value):v;}];},
  useRef:(initial:any)=>{const i=cursor++;return cells[i]??=( {current:initial});},
  useEffect:(fn:()=>any,deps:any[])=>{const i=cursor++;const old=cells[i];if(!old||deps.some((v,n)=>v!==old.deps[n]))pending.push(()=>{old?.cleanup?.();cells[i]={deps,cleanup:fn()};});}};
 const module={exports:{} as any};const source=ts.transpileModule(fs.readFileSync('src/components/plate/usePlateData.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 new Function('require','module','exports','setTimeout','clearTimeout',source)((name:string)=>name==='react'?react:{api:()=>new Promise((resolve,reject)=>requests.push({resolve,reject})),holdMediaUrl:(_a:any,key:string,url:string)=>({key,url,at:0})},module,module.exports,(fn:()=>void,delay:number)=>{timers.push({fn,delay});return timers.length;},()=>{});
 return {exports:module.exports,requests,timers,render:(fn:()=>any)=>{cursor=0;const value=fn();const work=pending;pending=[];work.forEach(f=>f());return value;}};
}
const flush=()=>new Promise(r=>setImmediate(r));
test('changing reference hides previous report and never restores it after a failed request',async()=>{
 const h=hooks();const view=(ref:string)=>h.render(()=>h.exports.usePlateReport('mine',ref,ref));
 view('A');h.requests.shift()!.resolve({reference_id:'A',report:{has_ref:true,label:'A'}});await flush();
 assert.equal(view('A').report.label,'A');assert.equal(view('B').report,null);
 h.requests.shift()!.reject(new Error('network'));await flush();assert.equal(view('B').report,null);assert.equal(view('B').error,'network');
});
test('completed reference renews its signed URL before expiry',async()=>{
 const h=hooks();const view=()=>h.render(()=>h.exports.useLinkedReference('mine','A',0,()=>{}));
 view();h.requests.shift()!.resolve({record:{id:'A',status:'completed'},video_url:'signed'});await flush();
 assert.equal(view().video_url,'signed');assert.ok(h.timers.some(t=>t.delay===8*60*1000));
});

test('late report response for A cannot replace B',async()=>{
 const h=hooks();const view=(ref:string)=>h.render(()=>h.exports.usePlateReport('mine',ref,ref));
 view('A');const a=h.requests.shift()!;view('B');const b=h.requests.shift()!;
 b.resolve({reference_id:'B',report:{label:'B'}});await flush();a.resolve({reference_id:'A',report:{label:'A'}});await flush();
 assert.equal(view('B').report.label,'B');
});

test('unsaved recording survives a disabled IndexedDB in memory and is isolated by account',async()=>{
 const draft={id:'draft',blob:new Blob(['recording']),exercise:'squat' as const,source:null,savedAt:1};
 await assert.rejects(saveRecordingDraft('review-account',draft));
 assert.equal(await (await loadRecordingDraft('review-account'))?.blob.text(),'recording');
 assert.equal(await loadRecordingDraft('other-account'),null);
 await clearRecordingDraft('review-account');assert.equal(await loadRecordingDraft('review-account'),null);
});

test('failed persistent deletion keeps the unsaved recording available',async()=>{
 const draft={id:'draft-2',blob:new Blob(['kept']),exercise:'squat' as const,source:null,savedAt:2};
 await assert.rejects(saveRecordingDraft('delete-failure',draft));
 Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:{open:()=>{throw new Error('storage denied');}}});
 try{await assert.rejects(clearRecordingDraft('delete-failure'));assert.equal(await (await loadRecordingDraft('delete-failure'))?.blob.text(),'kept');}
 finally{Reflect.deleteProperty(globalThis,'indexedDB');await clearRecordingDraft('delete-failure');}
});
