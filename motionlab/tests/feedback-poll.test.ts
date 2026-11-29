import test from 'node:test';
import assert from 'node:assert/strict';
import {pollWhileRunning,POLL_RETRY,POLL_GAVE_UP} from '../src/lib/feedbackPoll.ts';

type V={status:string};
function harness(answers:(V|Error)[],maxFails?:number){
 const queue:(()=>void)[]=[];const views:V[]=[];const errors:string[]=[];let alive=true;
 pollWhileRunning<V>({load:async()=>{const a=answers.shift();if(!a||a instanceof Error)throw a??new Error('none');return a;},
  running:v=>v.status==='running',onView:v=>views.push(v),onError:m=>errors.push(m),current:()=>alive},fn=>queue.push(fn),maxFails);
 const run=async(n:number)=>{for(let i=0;i<n&&queue.length;i++){queue.shift()!();await new Promise(r=>setImmediate(r));}};
 return {run,views,errors,queue,stop:()=>{alive=false;}};
}

test('a network blip while generating retries and then shows the finished explanation',async()=>{
 const h=harness([{status:'running'},new Error('offline'),{status:'completed'}]);
 await h.run(10);
 assert.deepEqual(h.views.map(v=>v.status),['running','completed']);
 assert.ok(h.errors.includes(POLL_RETRY));
 assert.equal(h.errors.at(-1),'');  // the retry message is cleared once it works again
 assert.equal(h.queue.length,0);
});

test('persistent failures stop with a refresh hint instead of spinning forever',async()=>{
 const h=harness([new Error('a'),new Error('b'),new Error('c')],3);
 await h.run(10);
 assert.equal(h.errors.at(-1),POLL_GAVE_UP);
 assert.equal(h.queue.length,0);
});

test('a screen that moved on stops polling silently',async()=>{
 const h=harness([{status:'running'},{status:'running'}]);
 h.stop();await h.run(5);
 assert.equal(h.views.length,0);assert.equal(h.errors.length,0);
});
