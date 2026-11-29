import {test} from 'node:test';
import assert from 'node:assert/strict';
import {availableChoice,deviceLabel,mirrorFor,readCameraDevice,shouldFallBack,videoConstraints,videoInputs,writeCameraDevice,CAMERA_DEVICE_KEY} from '../src/lib/cameraDevices.ts';

test('video inputs keep browser order, skip other kinds, hidden ids and duplicates, and name unlabeled cameras',()=>{
 const list=videoInputs([
  {kind:'audioinput',deviceId:'mic',label:'Microphone'},
  {kind:'videoinput',deviceId:'',label:''},                      // before permission: no id
  {kind:'videoinput',deviceId:'cam-a',label:'Integrated Camera'},
  {kind:'videoinput',deviceId:'cam-b',label:'  '},
  {kind:'videoinput',deviceId:'cam-a',label:'Integrated Camera'},
  {kind:'videoinput',deviceId:'cam-c',label:'DroidCam Source 3'},
 ]);
 assert.deepEqual(list,[{id:'cam-a',label:'Integrated Camera'},{id:'cam-b',label:'카메라 2'},{id:'cam-c',label:'DroidCam Source 3'}]);
 assert.deepEqual(videoInputs([{kind:'videoinput',deviceId:'',label:''}]),[]);
});

test('phone webcam apps are marked in the option text',()=>{
 assert.equal(deviceLabel({id:'1',label:'DroidCam Source 3'}),'DroidCam Source 3 · 휴대폰');
 assert.equal(deviceLabel({id:'2',label:'Iriun Webcam'}),'Iriun Webcam · 휴대폰');
 assert.equal(deviceLabel({id:'3',label:'Integrated Camera'}),'Integrated Camera');
});

test('constraints use the exact device when chosen, the facing direction otherwise',()=>{
 assert.deepEqual(videoConstraints('cam-c','user'),{deviceId:{exact:'cam-c'},width:{ideal:1280},height:{ideal:720}});
 assert.deepEqual(videoConstraints('','environment'),{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}});
});

test('a chosen device is mirrored only when it reports a front camera',()=>{
 assert.equal(mirrorFor('cam-c',undefined,'user'),false);       // phone app filming from the side
 assert.equal(mirrorFor('cam-c','user','environment'),true);
 assert.equal(mirrorFor('',undefined,'user'),true);             // automatic: as before
 assert.equal(mirrorFor('','environment','user'),false);
});

test('a remembered device that is not connected falls back to automatic, and only a missing device retries',()=>{
 const devices=[{id:'cam-a',label:'A'},{id:'cam-c',label:'C'}];
 assert.equal(availableChoice('cam-c',devices),'cam-c');
 assert.equal(availableChoice('gone',devices),'');
 assert.equal(availableChoice('',devices),'');
 assert.equal(shouldFallBack('cam-c','OverconstrainedError'),true);
 assert.equal(shouldFallBack('cam-c','NotFoundError'),true);
 assert.equal(shouldFallBack('cam-c','NotAllowedError'),false);  // permission problems are shown, not hidden
 assert.equal(shouldFallBack('','NotFoundError'),false);
});

test('the choice is remembered per browser and storage failures are harmless',()=>{
 const data=new Map<string,string>();
 const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
 writeCameraDevice(storage,'cam-c');
 assert.equal(data.get(CAMERA_DEVICE_KEY),'cam-c');
 assert.equal(readCameraDevice(storage),'cam-c');
 writeCameraDevice(storage,'');
 assert.equal(readCameraDevice(storage),'');
 const broken={getItem:()=>{throw new Error('blocked');},setItem:()=>{throw new Error('blocked');},removeItem:()=>{throw new Error('blocked');}};
 assert.equal(readCameraDevice(broken),'');
 assert.doesNotThrow(()=>writeCameraDevice(broken,'cam-c'));
 assert.equal(readCameraDevice(null),'');
});
