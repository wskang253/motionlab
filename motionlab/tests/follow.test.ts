import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EMPTY_STATS,addSample,diffHint,followCue,followDiffs,followHint,gauge,laggedTime,mirrorFrame,primaryDiff,summarize} from '../src/lib/follow.ts';
import type {PoseFrame} from '../src/lib/types.ts';

function frame(points:Record<number,[number,number]>):PoseFrame{
 return {time:0,phase:'down',rep_count:1,angles:{},quality:1,keypoints:Array.from({length:17},(_,i)=>points[i]?[points[i][0],points[i][1],.9]:[0,0,0])};
}
// Side view: knee 90° (thigh horizontal, shin vertical) vs knee 180° (standing).
const bent=frame({5:[.6,.3],11:[.4,.5],13:[.5,.5],15:[.5,.6]});
const straight=frame({5:[.45,.2],11:[.45,.4],13:[.45,.6],15:[.45,.8]});

test('lagged reference time never goes below zero', ()=>{
 assert.equal(laggedTime(5,.3),4.7);
 assert.equal(laggedTime(.1,.3),0);
 assert.equal(laggedTime(2,-1),2);
 assert.equal(laggedTime(Number.NaN,.3),0);
});

test('mirrorFrame flips x only and keeps null', ()=>{
 const m=mirrorFrame(bent)!;
 assert.ok(Math.abs(m.keypoints[11][0]-.6)<1e-9);
 assert.equal(m.keypoints[11][1],.5);
 assert.equal(m.keypoints[11][2],.9);
 assert.equal(mirrorFrame(null),null);
});

test('mirrorFrame also flips the foot points; missing or empty foot arrays stay as they are', ()=>{
 const withFoot:PoseFrame={...bent,foot_keypoints:[[.6,.65,.9],[0,0,0],[0,0,0],[0,0,0],[.47,.65,.8],[0,0,0]]};
 const m=mirrorFrame(withFoot)!;
 assert.ok(Math.abs(m.foot_keypoints![0][0]-.4)<1e-9);
 assert.equal(m.foot_keypoints![0][1],.65);
 assert.equal(m.foot_keypoints![0][2],.9);
 assert.ok(Math.abs(m.foot_keypoints![4][0]-.53)<1e-9);
 assert.ok(Math.abs(m.keypoints[11][0]-.6)<1e-9,'body points flipped too');
 assert.equal(withFoot.foot_keypoints![0][0],.6,'input untouched');
 assert.deepEqual(mirrorFrame({...bent,foot_keypoints:[]})!.foot_keypoints,[]);
 assert.ok(!('foot_keypoints' in mirrorFrame(bent)!),'older analyses stay without the field');
 // Foot points leave the primary joint comparison unchanged.
 assert.ok(Math.abs(primaryDiff(withFoot,1,straight,1,'squat')!.mine-90)<.5);
});

test('primary joint difference uses the exercise primary joint', ()=>{
 const d=primaryDiff(bent,1,straight,1,'squat')!;
 assert.equal(d.joint,'knee');
 assert.ok(Math.abs(d.mine-90)<.5&&Math.abs(d.ref-180)<.5);
 assert.ok(d.diff<-80);
 assert.equal(d.state,'different');
 assert.equal(diffHint(d),'기준보다 무릎을 더 굽혔어요');
 assert.equal(primaryDiff(null,1,straight,1,'squat'),null);
 const same=primaryDiff(bent,1,bent,1,'squat')!;
 assert.equal(same.state,'similar');
 assert.equal(diffHint(same),'기준 영상과 비슷해요');
});

test('hint particle follows the last syllable', ()=>{
 assert.equal(diffHint({joint:'elbow',label:'팔꿈치 각도',mine:150,ref:100,diff:50,state:'different'}),'기준보다 팔꿈치를 덜 굽혔어요');
 assert.equal(diffHint({joint:'hip',label:'고관절 각도',mine:150,ref:100,diff:50,state:'different'}),'기준보다 고관절을 덜 굽혔어요');
});

test('session stats accumulate absolute differences and similar share', ()=>{
 let s=EMPTY_STATS;
 s=addSample(s,{joint:'knee',label:'',mine:100,ref:95,diff:5,state:'similar'});
 s=addSample(s,{joint:'knee',label:'',mine:80,ref:100,diff:-20,state:'different'});
 s=addSample(s,null);
 const sum=summarize(s)!;
 assert.equal(sum.count,2);assert.equal(sum.meanAbs,12.5);assert.equal(sum.similarRatio,.5);assert.equal(sum.maxAbs,20);
 assert.equal(summarize(EMPTY_STATS),null);
});

test('gauge is centred and saturates', ()=>{
 assert.equal(gauge(0),.5);assert.equal(gauge(40),1);assert.equal(gauge(-100),0);assert.equal(gauge(Number.NaN),.5);
});

test('lag is wall-clock reaction time: slower playback covers less media time; loops wrap to the previous cycle', ()=>{
 assert.equal(laggedTime(5,.4,.5),4.8);
 assert.equal(laggedTime(5,.4,.75),4.7);
 assert.equal(laggedTime(.1,.3,1,10),9.8);
 assert.equal(laggedTime(.1,.3,1,null),0);
 assert.equal(laggedTime(.1,.3,0,10),9.8,'invalid rate falls back to 1');
});

test('follow differences cover several body parts, largest difference first', ()=>{
 const diffs=followDiffs(bent,1,straight,1,'squat');
 const keys=diffs.map(d=>d.key);
 assert.ok(keys.includes('knee')&&keys.includes('hip')&&keys.includes('torso_lean'),keys.join());
 assert.ok(diffs.every(d=>d.state==='different'));
 for(let i=1;i<diffs.length;i++)assert.ok(Math.abs(diffs[i-1].diff)>=Math.abs(diffs[i].diff));
 const knee=diffs.find(d=>d.key==='knee')!;
 assert.equal(knee.hint,'무릎을 더 펴 보세요');
 const torso=diffs.find(d=>d.key==='torso_lean')!;
 assert.ok(torso.diff>0);
 assert.equal(torso.hint,'상체를 조금 더 세워 보세요');
 // The other way round: I stand, the reference is bent.
 assert.equal(followDiffs(straight,1,bent,1,'squat').find(d=>d.key==='knee')!.hint,'무릎을 더 굽혀 보세요');
 assert.deepEqual(followDiffs(null,1,bent,1,'squat'),[]);
 // Bench compares elbow and shoulder only.
 assert.ok(followDiffs(bent,1,straight,1,'bench_press').every(d=>d.key==='elbow'||d.key==='shoulder'));
});

test('follow cue names the top difference with its direction, and none when everything is similar', ()=>{
 const cue=followCue(followDiffs(bent,1,straight,1,'squat'))!;
 assert.match(cue.key,/^(knee|hip|torso_lean):[+-]$/);
 assert.ok(cue.text.endsWith('보세요'));
 const same=followDiffs(bent,1,bent,1,'squat');
 assert.ok(same.length>0&&same.every(d=>d.state==='similar'));
 assert.equal(followCue(same),null);
 assert.equal(followHint('elbow',20,'different'),'팔꿈치를 더 굽혀 보세요');
 assert.equal(followHint('hip',-20,'different'),'고관절을 더 펴 보세요');
 assert.equal(followHint('knee',3,'similar'),'무릎 각도가 기준과 비슷해요');
});
