import {test} from 'node:test';
import assert from 'node:assert/strict';
import {orientPose,barPose,pairOffset,orbit,VIEW_YAW,orientedWristTrails,bodyScale,BODY_CHAIN,type PlatePoseFrame} from '../src/lib/plate3d.ts';
import type {PoseFrame} from '../src/lib/types.ts';

/** Standing H36M pose in VideoPose3D camera space (x right, y down, z away), pelvis at the origin. */
function standing(pitchDeg=0){
 const p:number[][]=Array.from({length:17},()=>[0,0,0]);
 p[1]=[.12,0,0];p[2]=[.12,.45,0];p[3]=[.12,.9,0];p[4]=[-.12,0,0];p[5]=[-.12,.45,0];p[6]=[-.12,.9,0];
 p[7]=[0,-.25,0];p[8]=[0,-.5,0];p[9]=[0,-.6,0];p[10]=[0,-.75,0];
 p[11]=[-.18,-.5,0];p[12]=[-.2,-.25,0];p[13]=[-.22,0,0];p[14]=[.18,-.5,0];p[15]=[.2,-.25,0];p[16]=[.22,0,0];
 const c=Math.cos(pitchDeg*Math.PI/180),s=Math.sin(pitchDeg*Math.PI/180);
 return p.map(([x,y,z])=>[x,y*c-z*s,y*s+z*c]);
}
const close=(a:number,b:number,e=1e-6)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);

test('without a server basis the camera axes are used: y up, feet on the floor',()=>{
 const p=orientPose(standing())!;
 close(Math.min(p[3][1],p[6][1]),0);
 assert.ok(p[10][1]>p[0][1]&&p[0][1]>p[3][1],'head above pelvis above ankles');
});

test('the team body basis levels a tilted camera (the server sends the same basis it uses for angles)',()=>{
 const deg=25,c=Math.cos(deg*Math.PI/180),s=Math.sin(deg*Math.PI/180);
 // body_basis rows: lateral, up (feet->nose, camera space), forward. Up of a pitched camera: (0,-c,-s).
 const frame:PlatePoseFrame={basis:[[1,0,0],[0,-c,-s],[0,s,-c]],anchor:[0,0],upright:true};
 const p=orientPose(standing(deg),frame)!,trunk=[0,1,2].map(k=>(p[11][k]+p[14][k])/2-(p[1][k]+p[4][k])/2);
 close(Math.atan2(Math.hypot(trunk[0],trunk[2]),trunk[1]),0,1e-6);
 const tilted=orientPose(standing(deg))!,t2=[0,1,2].map(k=>(tilted[11][k]+tilted[14][k])/2-(tilted[1][k]+tilted[4][k])/2);
 close(Math.atan2(Math.hypot(t2[0],t2[2]),t2[1])*180/Math.PI,deg,1e-6);
});

test('anchor puts the standing foot centre at the origin; invalid poses are rejected',()=>{
 const p=orientPose(standing(),{basis:[[1,0,0],[0,-1,0],[0,0,-1]],anchor:[.5,-.25],upright:true})!;
 close(p[0][0],-.5);close(p[0][2],.25);
 assert.equal(orientPose([[0,0,0]]),null);
 assert.equal(orientPose(standing().map((v,i)=>i===3?[NaN,0,0]:v)),null);
});

test('bar runs through the wrists, horizontal along the shoulder line',()=>{
 const p=orientPose(standing())!,bar=barPose(p);
 close(bar.center[0],0);close(bar.center[1],(p[13][1]+p[16][1])/2);
 close(bar.dir[1],0);close(Math.hypot(...bar.dir),1);close(Math.abs(bar.dir[0]),1);
});

test('side by side: the two people are shifted perpendicular to the camera direction',()=>{
 for(const view of ['front','side','back'] as const){
  const yaw=VIEW_YAW[view],[ox,oz]=pairOffset(yaw,true),cam=orbit(yaw,0,4,[0,0,0]);
  close(ox*cam[0]+oz*cam[2],0);close(Math.hypot(ox,oz),.5);
 }
 assert.deepEqual(pairOffset(1,false),[0,0]);
});

test('wrist trails follow the current rep and break on gaps or low confidence',()=>{
 const kp=Array.from({length:17},()=>[.5,.5,.9]);
 const frames=[0,.1,.2,.8,.9].map(time=>({time,keypoints:kp,keypoints3d:standing()} as unknown as PoseFrame));
 const {left,right}=orientedWristTrails(frames,[{start:0,end:1}],.9);
 assert.equal(left.filter(Boolean).length,5);assert.ok(left.includes(null),'0.2 -> 0.8 gap splits the path');
 assert.equal(right.filter(Boolean).length,5);
});

test('body scale brings a big (portrait-video) and a small pose to one body length; feet stay on the floor spot',()=>{
 const big=standing().map(v=>v.map(x=>x*1.36)),frames=(p:number[][])=>Array.from({length:9},()=>({keypoints3d:p}));
 const chain=(p:number[][])=>{const d=(i:number,j:number)=>Math.hypot(p[i][0]-p[j][0],p[i][1]-p[j][1],p[i][2]-p[j][2]);return (d(3,2)+d(2,1)+d(6,5)+d(5,4))/2+d(0,8)+d(8,10);};
 const a=orientPose(standing(),null,bodyScale(frames(standing())))!,b=orientPose(big,null,bodyScale(frames(big)))!;
 close(chain(a),BODY_CHAIN);close(chain(b),BODY_CHAIN);close(a[10][1],b[10][1]);
 close(Math.min(b[3][1],b[6][1]),0);close((b[3][0]+b[6][0])/2,0);
 assert.equal(bodyScale([]),1);assert.equal(bodyScale(frames([[0,0,0]])),1);
});
