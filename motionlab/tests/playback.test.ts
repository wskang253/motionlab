import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clampTime,leavesSegment,segmentStep,stepSeconds} from '../src/lib/playback.ts';
import {angleSeries,averageRepSeconds,keyNotes,poseAt} from '../src/components/result/timeline.ts';
import type {PoseFrame,Repetition} from '../src/lib/types.ts';
import {wristPath} from '../src/lib/wristpath.ts';
import {setSmoothing} from '../src/lib/smoothing.ts';
setSmoothing(false);  // these tests pin the analysed points themselves; 흔들림 보정 is tested in smoothing.test.ts

test('frame step is one analysed frame, 10 fps when unknown',()=>{
 assert.equal(stepSeconds(10),.1);
 assert.equal(stepSeconds(12.5),.08);
 for(const fps of [0,-3,NaN,null,undefined])assert.equal(stepSeconds(fps),.1);
});
test('seek stays inside the video; an unknown duration only clamps at 0',()=>{
 assert.equal(clampTime(-2,30),0);
 assert.equal(clampTime(31,30),30);
 assert.equal(clampTime(12,0),12);
 assert.equal(clampTime(NaN,30),0);
});
test('a playing repetition stops or loops at its end, and a seek outside it ends it',()=>{
 const once={index:0,start:2,end:4,loop:false},loop={...once,loop:true};
 assert.equal(segmentStep(3.9,once),'continue');
 assert.equal(segmentStep(4,once),'stop');
 assert.equal(segmentStep(4.2,loop),'restart');
 assert.equal(segmentStep(9,null),'continue');
 assert.equal(segmentStep(5,{index:0,start:4,end:4.02,loop:true}),'continue');
 assert.equal(leavesSegment(3,once),false);
 assert.equal(leavesSegment(1.5,once),true);
 assert.equal(leavesSegment(4.5,once),true);
 assert.equal(leavesSegment(4.5,null),false);
});

const reps=[{start:1,end:3,duration:2},{start:4,end:7,duration:3}] as Repetition[];
test('average repetition time, none without repetitions',()=>{
 assert.equal(averageRepSeconds(reps),2.5);
 assert.equal(averageRepSeconds([]),null);
 assert.equal(averageRepSeconds([{start:1,end:2.5,duration:NaN}] as Repetition[]),1.5);
});
test('summary notes drop the two standing disclaimers and keep this video\'s notes',()=>{
 const feedback=['선택한 종목의 관절 각도와 단계 전환으로 반복을 계산합니다. 종목 자동 분류나 자세 진단 결과가 아닙니다.',
  '관절 추적이 불안정한 구간이 있습니다. 한 사람의 전신이 보이는 측면 영상으로 다시 분석해 주세요.',
  '끝나지 않은 동작이나 추적이 끊긴 동작은 반복 횟수에 포함하지 않았습니다.',
  '품질 수치는 관절 추적 신뢰도이며 올바른 자세의 점수가 아닙니다.'];
 assert.deepEqual(keyNotes(feedback),feedback.slice(1,3));
 assert.deepEqual(keyNotes([feedback[0],feedback[3]]),[]);
 assert.deepEqual(keyNotes(null),[]);
});

const kp=(x:number,score=.9)=>Array.from({length:17},()=>[x,.5,score]);
const frame=(time:number,x:number|null,knee?:number):PoseFrame=>({time,phase:'ready',rep_count:0,quality:1,keypoints:x===null?[]:kp(x),angles:knee===undefined?{}:{knee}});
test('pose between two analysed frames is blended, but not across a tracking gap',()=>{
 const frames=[frame(0,.2),frame(.1,.4),frame(1,.8)];
 const mid=poseAt(frames,.05)!;
 assert.ok(Math.abs(mid.keypoints[0][0]-.3)<1e-9);
 assert.equal(poseAt(frames,.5),frames[1]);
 assert.equal(poseAt(frames,-1),frames[0]);
 assert.equal(poseAt([],1),null);
});
test('angle series breaks at untracked frames and long holes instead of bridging them',()=>{
 const [s]=angleSeries([frame(0,.5,170),frame(.1,.5,160),frame(.2,null),frame(.3,.5,150),frame(1.2,.5,140)],['knee']);
 assert.deepEqual(s.points,[[0,170],[.1,160],null,[.3,150],null,[1.2,140]]);
});

const wristFrame=(time:number,left:[number,number,number],right:[number,number,number]):PoseFrame=>{const k=Array.from({length:17},()=>[.5,.5,.9]);k[9]=left;k[10]=right;return {time,phase:'ready',rep_count:0,quality:1,keypoints:k,angles:{}};};
test('wrist path follows the steadier wrist from the rep start and breaks where it is hidden',()=>{
 const frames=[wristFrame(0,[.1,.1,.9],[.8,.8,.2]),wristFrame(.1,[.2,.2,.9],[.8,.8,.2]),wristFrame(.2,[.3,.3,.1],[.8,.8,.2]),wristFrame(.3,[.4,.4,.9],[.8,.8,.2]),wristFrame(1,[.5,.5,.9],[.8,.8,.2])];
 // inside a rep [0.1, 2]: from the rep start, left wrist (higher mean confidence), hidden frame and the 0.7 s hole break the line
 assert.deepEqual(wristPath(frames,[{start:.1,end:2}],1),[[.2,.2],null,[.4,.4],null,[.5,.5]]);
 // outside a rep: only the last 2 s up to the playback time
 assert.deepEqual(wristPath(frames,[],.3),[[.1,.1],[.2,.2],null,[.4,.4]]);
 assert.deepEqual(wristPath([],[],5),[]);
 // one wrist for the whole video, so the line does not switch hands as playback goes on or leaves a rep
 const close=[wristFrame(0,[.1,.1,.6],[.9,.9,.7]),wristFrame(.1,[.1,.2,.8],[.9,.9,.5]),wristFrame(.2,[.1,.3,.8],[.9,.9,.5])];
 assert.deepEqual(wristPath(close,[{start:0,end:1}],0),[[.1,.1]]);
 assert.deepEqual(wristPath(close,[{start:0,end:1}],.2),[[.1,.1],[.1,.2],[.1,.3]]);
 const after=[...close,wristFrame(1.1,[.1,.4,.3],[.9,.9,.95]),wristFrame(1.2,[.1,.5,.3],[.9,.9,.95])];
 // the right wrist is steadier over the whole video, so it is used inside the rep and after it alike
 for(const t of [.2,1.2]){const path=wristPath(after,[{start:0,end:1}],t);assert.ok(path.length>0&&path.every(p=>p===null||p[0]===.9));}
 // the blended pose being drawn ends the line; not after a long hole or when that wrist is hidden
 const now=wristFrame(.25,[.1,.35,.8],[.9,.9,.5]);
 assert.deepEqual(wristPath(close,[{start:0,end:1}],.25,now).at(-1),[.1,.35]);
 assert.deepEqual(wristPath(close,[{start:0,end:1}],.6,{...now,time:.6}).at(-1),[.1,.3]);
 assert.deepEqual(wristPath(close,[{start:0,end:1}],.25,wristFrame(.25,[.1,.35,.1],[.9,.9,.5])).at(-1),[.1,.3]);
});
