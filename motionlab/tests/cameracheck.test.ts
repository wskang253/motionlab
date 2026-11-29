import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isCameraChecking,isCounting,liveCameraCopy,stableIssue} from '../src/lib/cameracheck.ts';
import type {PoseFrame} from '../src/lib/types.ts';

const frame=(extra:Partial<PoseFrame>={}):PoseFrame=>({time:1,keypoints:[],phase:'ready',rep_count:0,angles:{},quality:0,...extra});
test('liveCameraCopy explains each reason per exercise',()=>{
 assert.equal(liveCameraCopy('bench_press',{issue:'front_view'}).title,'벤치 바로 옆에서 찍어 주세요');
 assert.match(liveCameraCopy('bench_press',{issue:'front_view'}).detail,/머리 쪽·발 쪽.*팔꿈치 각도/);
 assert.equal(liveCameraCopy('deadlift',{issue:'front_view'}).title,'몸의 옆면이 보이게 카메라를 옮겨 주세요');
 assert.doesNotMatch(liveCameraCopy('deadlift',{issue:'front_view'}).detail,/머리 쪽/);
 assert.equal(liveCameraCopy('bench_press',{issue:'bent_arms'}).title,'팔을 끝까지 펴 주세요');
 assert.equal(liveCameraCopy('bench_press',{issue:'joints_hidden'}).title,'어깨·팔꿈치·손목·엉덩이가 화면에 보이게 해 주세요');
 assert.equal(liveCameraCopy('squat',{issue:'joints_hidden'}).title,'머리부터 발목까지 화면에 보이게 해 주세요');
 assert.equal(liveCameraCopy('squat',{issue:'not_start_pose'}).title,'똑바로 서 주세요');
 assert.equal(liveCameraCopy('squat',{issue:'no_person'}).title,'운동자가 잘 보이지 않아요');
});
test('liveCameraCopy encourages holding while the pose reads well, and survives odd input',()=>{
 assert.equal(liveCameraCopy('squat',{issue:null}).title,'좋아요, 그대로 유지해 주세요');
 assert.match(liveCameraCopy('deadlift',null).detail,/엉덩이 각도/);
 assert.equal(liveCameraCopy('nope' as never,{issue:'not_start_pose'}).title,'똑바로 서 주세요');
});
test('stableIssue switches the shown reason only after it repeats for 0.5 s; a running hold reads as good',()=>{
 let s=stableIssue(null,{issue:'front_view',hold:0},1);assert.equal(s.shown,'front_view');
 s=stableIssue(s,{issue:'bent_arms',hold:0},1.1);assert.equal(s.shown,'front_view');
 s=stableIssue(s,{issue:'front_view',hold:0},1.2);assert.equal(s.shown,'front_view');  // flicker back: nothing changed
 s=stableIssue(s,{issue:'bent_arms',hold:0},1.3);s=stableIssue(s,{issue:'bent_arms',hold:0},1.7);assert.equal(s.shown,'front_view');
 s=stableIssue(s,{issue:'bent_arms',hold:0},1.8);assert.equal(s.shown,'bent_arms');
 s=stableIssue(s,{issue:'not_start_pose',hold:.4},1.9);assert.equal(s.pending,null);  // inside a hold: counts as good
 s=stableIssue(s,{issue:null,hold:.6},2.3);assert.equal(s.shown,'bent_arms');s=stableIssue(s,{issue:null,hold:.8},2.4);assert.equal(s.shown,null);
});
test('isCameraChecking and isCounting follow the server state; old backends count as before',()=>{
 assert.equal(isCameraChecking(frame({camera:{state:'checking',hold:.2,required:1,issue:null}})),true);
 assert.equal(isCameraChecking(frame({camera:{state:'ok'}})),false);
 assert.equal(isCameraChecking(null),false);
 assert.equal(isCounting(frame({target:{state:'locked'},camera:{state:'checking'}})),false);
 assert.equal(isCounting(frame({target:{state:'searching'}})),false);
 assert.equal(isCounting(frame({target:{state:'locked'},camera:{state:'ok'}})),true);
 assert.equal(isCounting(frame()),true);
 assert.equal(isCounting(null),false);
});
