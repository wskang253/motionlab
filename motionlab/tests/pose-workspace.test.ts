import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wristPath} from '../src/lib/wristpath.ts';
import {repetitionTime} from '../src/lib/comparison.ts';
import {wristTrail3D,wristTrails3D,guideAxis,validPose,bodyYaw} from '../src/lib/pose3dview.ts';
import {viewObservations} from '../src/lib/viewmetrics.ts';
import {parseRoute,routeSearch} from '../src/components/home/route.ts';
import type {Analysis,PoseFrame,Repetition} from '../src/lib/types.ts';
import {setSmoothing} from '../src/lib/smoothing.ts';
setSmoothing(false);  // these tests pin the analysed points themselves; 흔들림 보정 is tested in smoothing.test.ts
const rep=(start:number,end:number):Repetition=>({index:0,start,end,duration:end-start,quality:1,metrics:{},phases:[{name:'bottom',start,end:start+.01}]});
const analysis=(repetitions:Repetition[])=>({repetitions,duration_seconds:30} as Analysis);
test('repetition mapping ignores incorrect phase labels, holds endpoints and supports unequal counts',()=>{
 const a=analysis([rep(2,6),rep(8,10)]),b=analysis([rep(10,18)]);
 assert.deepEqual(repetitionTime(4,a,b,0,0),{time:14,method:'repetition'});
 assert.deepEqual(repetitionTime(1,a,b,0,0),{time:10,method:'hold'});
 assert.deepEqual(repetitionTime(9,a,b,0,0),{time:18,method:'hold'});
 assert.equal(repetitionTime(9,a,b,1,0).time,14);
 assert.equal(repetitionTime(4,a,analysis([]),0,0).method,'time');
 assert.equal(repetitionTime(4,a,null,0,0).method,'waiting');
});
function frame(t=0):PoseFrame{
 const keypoints=Array.from({length:17},()=>[.5,.5,1]),keypoints3d=Array.from({length:17},()=>[0,0,0]);
 keypoints[9][2]=1;keypoints[10][2]=.1;keypoints3d[13]=[.2,-.4,.1];
 return {time:t,keypoints,keypoints3d,angles:{},quality:1,phase:'ready',rep_count:0};
}
test('3D wrist trail breaks at missing lift or hidden wrist, and keeps pelvis-relative coordinates',()=>{
 const frames=[frame(0),frame(.1),frame(.2),frame(.3),frame(.4)];
 frames[1].keypoints3d=[];frames[3].keypoints[9][2]=0;
 const trail=wristTrail3D(frames,[],.4);
 assert.deepEqual(trail,[[.2,.4,-.1],null,[.2,.4,-.1],null,[.2,.4,-.1]]);
 frames[4].keypoints3d![0]=[.1,0,0];assert.equal(wristTrail3D(frames,[],.4).at(-1)?.[0],.1);
 assert.equal(wristTrail3D(frames,[rep(.2,.4)],.4).length,3);
});
test('invalid 3D coordinates are rejected and reference yaw aligns shoulders',()=>{
 assert.equal(validPose(Array(17).fill([0,NaN,0])),false);
 const p=frame().keypoints3d!;p[11]=[0,0,-1];p[14]=[0,0,1];
 assert.equal(bodyYaw(p),Math.PI/2);
});
test('metrics do not manufacture values for missing joints, unknown views or absent repetitions',()=>{
 assert.deepEqual(viewObservations(null,[],[],1,'unknown'),[]);
 assert.ok(viewObservations(null,[],[],1,'back').every(r=>r.value===null));
 assert.ok(viewObservations(frame(),[frame()],[],1,'side').filter(r=>r.label.includes('가동범위')).every(r=>r.value===null));
});
test('asymmetry depends on visible geometry and confidence, not a diagnosis threshold',()=>{
 const f=frame();f.keypoints[5]=[.3,.2,1];f.keypoints[6]=[.7,.2,1];f.keypoints[11]=[.4,.5,1];f.keypoints[12]=[.6,.5,1];
 const a=viewObservations(f,[],[],1,'front');assert.equal(a.find(r=>r.label==='어깨 높이 비대칭')?.value,0);
 f.keypoints[6][1]=.3;assert.ok(viewObservations(f,[],[],1,'front').find(r=>r.label==='어깨 높이 비대칭')!.value!>0);
 f.keypoints[6][2]=.1;assert.equal(viewObservations(f,[],[],1,'front').find(r=>r.label==='어깨 높이 비대칭')?.value,null);
});
test('progress comparison route survives reload and history navigation',()=>{
 const route=parseRoute('?view=progress');assert.equal(route.view,'progress');assert.equal(routeSearch(route),'?view=progress');
});

test('both wrist trails retain their own hand and break independently',()=>{
 const a=frame(0),b=frame(.1),c=frame(.2);for(const f of [a,b,c]){f.keypoints[10]=[.8,.7,.9];f.keypoints3d![16]=[.7,-.2,.3];}
 b.keypoints[9][2]=0;const paths=wristTrails3D([a,b,c],[],.2);
 assert.ok(paths.left.includes(null));assert.equal(paths.right.length,3);assert.equal(paths.right[0]?.[0],.7);assert.equal(paths.left[0]?.[0],.2);
});
test('bench guide is ground parallel; standing guide is vertical',()=>{
 const p=frame().keypoints3d!;p[8]=[.4,-.2,.3];
 assert.deepEqual(guideAxis(p,false),[0,1,0]);assert.equal(guideAxis(p,true)[1],0);assert.ok(Math.abs(Math.hypot(...guideAxis(p,true))-1)<1e-9);
});

test('2D paths use the requested wrist even when the other wrist has higher confidence',()=>{
 const a=frame(0),b=frame(.1),c=frame(.2);for(const f of [a,b,c]){f.keypoints[9]=[.2,.3,.8];f.keypoints[10]=[.8,.7,1];}b.keypoints[9][2]=0;
 assert.deepEqual(wristPath([a,b,c],[],.2,null,2,.25,.25,'left'),[[.2,.3],null,[.2,.3]]);
 assert.deepEqual(wristPath([a,b,c],[],.2,null,2,.25,.25,'right'),[[.8,.7],[.8,.7],[.8,.7]]);
});
