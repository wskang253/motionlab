import type {Exercise} from './types';
import type {FollowSource} from '../components/live/ReferencePicker';

export type RecordingDraft={id:string;blob:Blob;exercise:Exercise;source:FollowSource|null;savedAt:number};
const memory=new Map<string,RecordingDraft>();
let queue:Promise<unknown>=Promise.resolve();
let fallbackScope:string|undefined;
export function anonymousRecordingScope(){
 try{let key=sessionStorage.getItem('motionlab.recording-scope');if(!key){key=crypto.randomUUID();sessionStorage.setItem('motionlab.recording-scope',key);}return `anonymous:${key}`;}
 catch{return fallbackScope??=( `anonymous:${crypto.randomUUID()}`);}
}
async function database():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{const r=indexedDB.open('motionlab-recordings',1);r.onupgradeneeded=()=>r.result.createObjectStore('drafts');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
}
function serialized<T>(job:()=>Promise<T>):Promise<T>{const next=queue.then(job,job);queue=next.catch(()=>{});return next;}
export function saveRecordingDraft(scope:string,draft:RecordingDraft):Promise<void>{
 memory.set(scope,draft);
 return serialized(async()=>{const db=await database();try{await new Promise<void>((resolve,reject)=>{const tx=db.transaction('drafts','readwrite');tx.objectStore('drafts').put(draft,scope);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}finally{db.close();}});
}
export async function loadRecordingDraft(scope:string):Promise<RecordingDraft|null>{
 await queue;const cached=memory.get(scope);if(cached)return cached;
 try{const db=await database();try{return await new Promise<RecordingDraft|null>((resolve,reject)=>{const r=db.transaction('drafts').objectStore('drafts').get(scope);r.onsuccess=()=>{const d=r.result as RecordingDraft|undefined;if(d)memory.set(scope,d);resolve(d??null);};r.onerror=()=>reject(r.error);});}finally{db.close();}}catch{return null;}
}
export function clearRecordingDraft(scope:string):Promise<void>{
 return serialized(async()=>{
  if(typeof indexedDB!=='undefined'){const db=await database();try{await new Promise<void>((resolve,reject)=>{const tx=db.transaction('drafts','readwrite');tx.objectStore('drafts').delete(scope);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}finally{db.close();}}
  memory.delete(scope);
 });
}
