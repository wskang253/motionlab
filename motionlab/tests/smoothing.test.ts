import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {KalmanPoints,displayFrames,setSmoothing,smoothPoseFrames} from '../src/lib/smoothing.ts';
import {nearestFrame,type PoseFrame} from '../src/lib/types.ts';

const frame=(t:number,pt:(j:number)=>number[]):PoseFrame=>({time:t,keypoints:Array.from({length:17},(_,j)=>pt(j)),phase:'',rep_count:0,angles:{},quality:1});
const series=(n:number,f:(i:number,j:number)=>number[])=>Array.from({length:n},(_,i)=>frame(i/10,j=>f(i,j)));
const noise=(i:number,j:number)=>((i*7919+j*104729)%13-6)/600;  // fixed ±0.01 pattern

test('Kalman display smoothing removes frame noise and keeps a squat bottom within a degree-sized step',()=>{
 // a squat-like dip: y = 0.5 + 0.2*(t-1)^2 sampled at 10 fps, plus noise
 const clean=(i:number)=>.5+.2*((i/10-1)**2);
 const noisy=series(21,(i,j)=>[.4,clean(i)+noise(i,j),.9]);
 const out=smoothPoseFrames(noisy);
 const shake=(fs:PoseFrame[])=>fs.slice(3).reduce((s,f,i)=>s+Math.abs(f.keypoints[3][1]-2*fs[i+2].keypoints[3][1]+fs[i+1].keypoints[3][1]),0);
 assert.ok(shake(out)<shake(noisy)*.8,`${shake(out)} vs ${shake(noisy)}`);
 const exact=smoothPoseFrames(series(21,i=>[.4,clean(i),.9]));
 assert.ok(Math.abs(exact[10].keypoints[0][1]-clean(10))<.01,String(exact[10].keypoints[0][1]));  // bottom moved < 1% of the height
});

test('short low-score gaps are filled between confident frames; long ones and low-score runs are left alone',()=>{
 const fs=series(10,(i,j)=>[i/10,.5,j===9&&(i===4||i===5)?.05:.9]);
 const out=smoothPoseFrames(fs);
 assert.ok(Math.abs(out[4].keypoints[9][0]-.4)<.01&&out[4].keypoints[9][2]===.3);  // straight line, drawn faded
 const long=smoothPoseFrames(series(10,(i,j)=>[i/10,.5,j===9&&i>=3&&i<=6?.05:.9]));
 assert.equal(long[4].keypoints[9][2],.05);
 assert.equal(out[4].keypoints[0][2],.9);  // scores of confident joints are kept
});

test('displayFrames follows the 흔들림 보정 switch and never changes the analysed frames',()=>{
 const fs=series(12,(i,j)=>[.4+noise(i,j),.5,.9]),before=JSON.stringify(fs);
 setSmoothing(true);
 assert.notEqual(displayFrames(fs),fs);
 assert.equal(displayFrames(fs),displayFrames(fs));  // cached per analysis
 assert.notEqual(nearestFrame(fs,.5)!.keypoints[0][0],fs[5].keypoints[0][0]);
 setSmoothing(false);
 assert.equal(displayFrames(fs),fs);
 assert.equal(nearestFrame(fs,.5),fs[5]);
 assert.equal(JSON.stringify(fs),before);
 setSmoothing(true);
});

test('Kalman: a still joint shakes less, a steady move is followed without lag, a hidden joint passes through',()=>{
 const f=new KalmanPoints();let shake=0,raw=0,prev:number[][]|null=null;
 for(let i=0;i<40;i++){const p=[[.5+noise(i,0),.5,.9]],o=f.update(p,i/15);if(prev&&i>5){shake+=Math.abs(o[0][0]-prev[0][0]);raw+=Math.abs(noise(i,0)-noise(i-1,0));}prev=o;}
 assert.ok(shake<raw*.75,`${shake} vs ${raw}`);
 const g=new KalmanPoints();let last=[[0,0,1]];
 for(let i=0;i<30;i++)last=g.update([[i*.02,0,.9]],i/15);
 assert.ok(Math.abs(last[0][0]-29*.02)<.01,String(last[0][0]));
 assert.deepEqual(g.update([[.9,.9,.1]],2.1),[[.9,.9,.1]]);
});

test('Kalman matches the server filter (backend/app/kalman.py) on the shared golden sequence',()=>{
 const golden=JSON.parse(readFileSync(new URL('./fixtures/kalman_golden.json',import.meta.url),'utf8')) as {input:{time:number;points:number[][]}[];output:number[][][]};
 const f=new KalmanPoints();
 golden.input.forEach((x,i)=>{const out=f.update(x.points,x.time);out.forEach((p,j)=>p.forEach((v,k)=>assert.ok(Math.abs(v-golden.output[i][j][k])<1e-12,`frame ${i} joint ${j}: ${v} vs ${golden.output[i][j][k]}`)));});
});
