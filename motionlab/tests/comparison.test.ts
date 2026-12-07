import {test} from 'node:test';
import assert from 'node:assert/strict';
import {comparisonTime,startOffset} from '../src/lib/comparison.ts';
import type {Analysis} from '../src/lib/types.ts';
const mine={duration_seconds:12,repetitions:[{start:2,end:8,phases:[{name:'lowering',start:2,end:4},{name:'rising',start:4,end:8}]}]} as Analysis;
const expert={duration_seconds:20,repetitions:[{start:5,end:11,phases:[{name:'lowering',start:5,end:9},{name:'rising',start:9,end:11}]},{start:12,end:18,phases:[{name:'lowering',start:12,end:16},{name:'rising',start:16,end:18}]}]} as Analysis;
test('different tempos align matching phases in media seconds',()=>{
 assert.deepEqual(comparisonTime(3,mine,expert,0,true,0),{time:7,method:'phase'});
 assert.deepEqual(comparisonTime(6,mine,expert,0,true,0),{time:10,method:'phase'});
});
test('selected expert repetition changes the target cycle',()=>{
 assert.deepEqual(comparisonTime(3,mine,expert,1,true,0),{time:14,method:'phase'});
});
test('missing phases use repetition progress, not a frozen reference',()=>{
 const target={...expert,repetitions:[{...expert.repetitions[0],phases:[]}]};
 assert.deepEqual(comparisonTime(5,mine,target,0,true,0),{time:8,method:'repetition'});
});
test('outside a repetition or manual mode uses bounded time offset',()=>{
 assert.deepEqual(comparisonTime(1,mine,expert,0,true,3),{time:4,method:'time'});
 assert.deepEqual(comparisonTime(3,mine,expert,0,false,-10),{time:0,method:'time'});
 assert.deepEqual(comparisonTime(3,mine,expert,0,false,30),{time:20,method:'time'});
 assert.deepEqual(comparisonTime(3,mine,null,0,true,0),{time:0,method:'waiting'});
});
import {crossedExercise,linkedLabels,normalizeLinked,ownSessionOptions,seoulDate,sessionOptionLabel} from '../src/components/compare/reference.ts';
import type {Session} from '../src/lib/types.ts';
const record=(id:string,patch:Partial<Session>={}):Session=>({id,title:`기록 ${id}`,exercise:'squat',input_type:'upload',status:'completed',progress:100,stage:'',created_at:'2026-10-20T03:00:00Z',duration_seconds:12,rep_count:5,error:null,quality:.9,filename:'a.mp4',...patch});
test('seoul date crosses midnight in Asia/Seoul',()=>{
 assert.equal(seoulDate('2026-10-26T15:30:00Z'),'2026-10-27');
 assert.equal(seoulDate('2026-10-26T14:59:00Z'),'2026-10-26');
 assert.equal(seoulDate('nope'),'');
});
test('own records: completed, same exercise, not the current one, newest first; linked one stays',()=>{
 const list=[record('a',{created_at:'2026-10-01T00:00:00Z'}),record('cur'),record('b',{created_at:'2026-10-21T00:00:00Z'}),record('bench',{exercise:'bench_press'}),record('fail',{status:'failed'}),record('run',{status:'processing'})];
 assert.deepEqual(ownSessionOptions(list,{id:'cur',exercise:'squat'}).map(s=>s.id),['b','a']);
 assert.deepEqual(ownSessionOptions(list,{id:'cur',exercise:'squat'},'run').map(s=>s.id),['b','run','a']);
 assert.equal(sessionOptionLabel(record('x',{created_at:'2026-10-26T15:30:00Z',rep_count:8})),'10월 27일 · 기록 x · 8회');
});
test('detail responses from all three routes normalise to one shape',()=>{
 const s=record('s1');
 assert.equal(normalizeLinked({kind:'session',record:s,analysis:null,video_url:'/v'})?.kind,'session');
 assert.equal(normalizeLinked({session:s,analysis:null,video_url:'/v'})?.id,'s1');
 const r=normalizeLinked({reference:{id:'r1',title:'',exercise:'squat',status:'completed',created_at:'2026-10-01T00:00:00Z'},analysis:null,video_url:'/r'});
 assert.equal(r?.kind,'reference');assert.equal(r?.title,'스쿼트');assert.equal(normalizeLinked({}),null);
 assert.equal(r?.exercise,'squat');
});
test('a linked record of another decided exercise is not compared (review 12-07)',()=>{
 assert.equal(crossedExercise({exercise:'deadlift'},'squat'),'deadlift');
 assert.equal(crossedExercise({exercise:'squat'},'squat'),null);
 assert.equal(crossedExercise({exercise:'auto'},'squat'),null);   // still being recognised
 assert.equal(crossedExercise({exercise:'deadlift'},'auto'),null);
 assert.equal(crossedExercise({},'squat'),null);assert.equal(crossedExercise(null,'squat'),null);
});
test('labels: own earlier record is PAST, later is MY RECORD, references stay 기준',()=>{
 const current={created_at:'2026-10-20T03:00:00Z'};
 assert.deepEqual(linkedLabels({kind:'session',title:'t',created_at:'2026-10-13T03:00:00Z'},current),{name:'이전 기록 · 10월 13일',role:'이전',short:'이전 기록'});
 assert.equal(linkedLabels({kind:'session',title:'t',created_at:'2026-10-25T03:00:00Z'},current).role,'내 기록');
 assert.equal(linkedLabels({kind:'reference',title:'코치',created_at:'2026-10-25T03:00:00Z'},current).role,'기준');
 assert.equal(linkedLabels(null,current,'session').role,'이전');
});
test('compare wording names the linked side instead of a fixed expert label',async()=>{
 const {tempoText,subject}=await import('../src/components/compare/shared.ts');
 assert.deepEqual(linkedLabels(null,{created_at:'2026-10-20T03:00:00Z'}),{name:'비교 대상',role:'비교',short:'비교 대상'});
 assert.equal(tempoText(1.5,'이전 기록'),'이전 기록이 1.5배 더 천천히');
 assert.equal(tempoText(1.5,'전문가'),'전문가가 1.5배 더 천천히');
 assert.equal(tempoText(1.5),'기준 동작이 1.5배 더 천천히');
 assert.equal(tempoText(.5,'이전 기록'),'내가 2.0배 더 천천히');
 assert.equal(subject('다른 기록'),'다른 기록이');
});

import {cellAspect} from '../src/components/compare/shared.ts';
test('manual start point: offset maps my moment onto the other video, bounded and rounded',()=>{
 assert.equal(startOffset(3,7.25,20,30),4.25);
 assert.equal(startOffset(10,2,20,30),-8);
 assert.equal(startOffset(1,40,20,30),20);
 // A long recording of mine against a short reference clip: my rep at 30 s, its rep at 1 s of 8 s.
 assert.equal(startOffset(30,1,8,45),-29);
 assert.deepEqual(comparisonTime(30,{duration_seconds:45,repetitions:[]} as unknown as Analysis,{duration_seconds:8,repetitions:[]} as unknown as Analysis,0,false,-29),{time:1,method:'time'});
 assert.equal(startOffset(30,0,20),-30);
 assert.equal(startOffset(50,0,20,45),-45);
 assert.equal(startOffset(1.004,2.016,20),1.01);
 assert.equal(startOffset(NaN,5,20),5);
});
test('both video cells share the aspect of the taller video, clamped between 9:16 and 16:9',()=>{
 assert.equal(cellAspect(16/9,9/16),9/16);
 assert.equal(cellAspect(4/3,null),4/3);
 assert.equal(cellAspect(null,undefined),4/3);
 assert.equal(cellAspect(.3),9/16);
 assert.equal(cellAspect(3,2.5),16/9);
 assert.equal(cellAspect(0,NaN,1),1);
});
