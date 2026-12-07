import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boxPercent,boxSide,candidateLabel,holdRatio,isLocked,isSearching,leaderFrame,liveTargetCopy,mirrorBox,normBox} from '../src/lib/selection.ts';
import type {PoseFrame} from '../src/lib/types.ts';

const frame=(target?:PoseFrame['target'],keypoints:number[][]=[]):PoseFrame=>({time:1.5,keypoints,phase:'unknown',rep_count:0,angles:{},quality:0,...(target?{target}:{})});
test('normBox orders, clamps and rejects unusable boxes',()=>{
 assert.deepEqual(normBox([.6,.8,.2,.1]),[.2,.1,.6,.8]);
 assert.deepEqual(normBox([-.1,0,1.2,.5]),[0,0,1,.5]);
 assert.equal(normBox([.1,.1,.1,.5]),null);assert.equal(normBox([.1,.2,.3]),null);assert.equal(normBox([0,NaN,1,1]),null);assert.equal(normBox(null),null);
});
test('mirrorBox flips x for the mirrored webcam view',()=>{
 const m=mirrorBox([.1,.2,.4,.9])!;assert.ok(Math.abs(m[0]-.6)<1e-9&&Math.abs(m[2]-.9)<1e-9);assert.equal(m[1],.2);assert.equal(m[3],.9);
 assert.equal(mirrorBox([1,1,1,1]),null);
});
test('boxPercent maps a normalised box to CSS percentages',()=>{
 assert.deepEqual(boxPercent([.25,.1,.75,.9]),{left:25,top:10,width:50,height:80});
 assert.deepEqual(boxPercent([.123456,0,.5,1]),{left:12.35,top:0,width:37.65,height:100});
 assert.equal(boxPercent([0,0,0,0]),null);
});
test('candidate labels and horizontal position',()=>{
 assert.equal(candidateLabel(0),'1번 사람 (가장 크게 보임)');assert.equal(candidateLabel(2),'3번 사람');
 // the person at the plate comes first; the largest one keeps its note wherever it sits
 assert.equal(candidateLabel(0,{area:.74,plate_near:true}),'1번 사람 (원판과 가장 가까움)');
 assert.equal(candidateLabel(1,{area:1}),'2번 사람 (가장 크게 보임)');
 assert.equal(candidateLabel(0,{area:1,plate_near:true}),'1번 사람 (원판과 가장 가까움 · 가장 크게 보임)');
 assert.equal(candidateLabel(0,{area:1}),'1번 사람 (가장 크게 보임)');
 // review 12-07: the server marks exactly one `largest`; two areas rounded to 1 no longer both read "가장 크게 보임"
 assert.equal(candidateLabel(0,{area:1,largest:false,plate_near:true}),'1번 사람 (원판과 가장 가까움)');
 assert.equal(candidateLabel(1,{area:1,largest:true}),'2번 사람 (가장 크게 보임)');
 assert.equal(candidateLabel(1,{area:.5,largest:true}),'2번 사람 (가장 크게 보임)');
 assert.equal(boxSide([0,0,.2,1]),'화면 왼쪽');assert.equal(boxSide([.4,0,.6,1]),'화면 가운데');assert.equal(boxSide([.8,0,1,1]),'화면 오른쪽');assert.equal(boxSide([]),'');
});
test('liveTargetCopy: per-exercise start pose, lost wording, nobody in view',()=>{
 assert.equal(liveTargetCopy('squat',{candidates:[],lost:false}).title,'카메라에 전신이 보이게 서 주세요');
 assert.equal(liveTargetCopy('squat',{candidates:[],lost:true}).detail,'운동자를 놓쳤어요. 사람이 보이면 다시 정해요.');
 assert.equal(liveTargetCopy('squat',null).title,'똑바로 선 채로 2초간 가만히 있어 주세요');
 assert.equal(liveTargetCopy('bench_press',{lost:false}).title,'바를 든 채 팔을 펴고 2초간 유지해 주세요');
 assert.equal(liveTargetCopy('deadlift',{}).title,'바 앞에서 준비 자세로 2초간 유지해 주세요');
 assert.equal(liveTargetCopy('squat',{lost:false,candidates:[[.1,.1,.4,.9],[.5,.1,.8,.9]]}).detail,'여러 사람이 보여요. 시작 자세를 2초 동안 유지한 사람을 운동자로 정해요.');
 assert.equal(liveTargetCopy('squat',{lost:true}).detail,'운동자를 놓쳤어요. 시작 자세를 다시 2초간 유지해 주세요.');
});
test('holdRatio is the clamped share of the required hold',()=>{
 assert.equal(holdRatio({hold:1,required:2}),.5);assert.equal(holdRatio({hold:3,required:2}),1);assert.equal(holdRatio({hold:.5}),.25);
 assert.equal(holdRatio({hold:-1,required:2}),0);assert.equal(holdRatio({hold:1,required:0}),.5);assert.equal(holdRatio(null),0);assert.equal(holdRatio({hold:NaN}),0);
});
test('searching / locked frames; an old backend without target counts as locked',()=>{
 const searching=frame({state:'searching',hold:.4,required:2,leader:0,candidates:[[.1,.1,.4,.9]],lost:false});
 assert.equal(isSearching(searching),true);assert.equal(isLocked(searching),false);
 assert.equal(isSearching(frame({state:'locked'})),false);assert.equal(isLocked(frame({state:'locked'})),true);
 assert.equal(isLocked(frame()),true);assert.equal(isLocked(null),false);assert.equal(isSearching(null),false);
});
test('leaderFrame draws only server keypoints of the leader while searching',()=>{
 const kp=Array.from({length:17},(_,i)=>[i/20,i/20,.9]);
 const f=leaderFrame(frame({state:'searching',hold:1,required:2,leader:0,candidates:[],lost:false,leader_keypoints:kp}))!;
 assert.equal(f.keypoints,kp);assert.equal(f.rep_count,0);assert.deepEqual(f.angles,{});assert.equal(f.time,1.5);
 assert.equal(leaderFrame(frame({state:'searching',hold:0,required:2,leader:null,candidates:[],lost:false})),null);
 assert.equal(leaderFrame(frame({state:'locked',leader_keypoints:kp},kp)),null);assert.equal(leaderFrame(null),null);
});
