/** Camera device choice for the live screen (2026-11-14, FR-LIVE-14).
 *
 * A phone used as a webcam through an app (DroidCam, Iriun, Camo, …) appears as one more camera on the PC, next to a
 * built-in webcam. facingMode cannot pick it, so the live screen lists the cameras once permission is granted and
 * remembers the choice in this browser. Browsers hide device ids and labels until camera permission is given. */
export type CameraDevice={id:string;label:string};
type DeviceInfo={kind:string;deviceId:string;label:string};
export const CAMERA_DEVICE_KEY='motionlab.camera-device';
const PHONE_APPS=/droidcam|iriun|camo|epoccam|ivcam|phone link|연결된 카메라/i;

/** Video inputs with usable ids, in the browser's order, without duplicates. */
export function videoInputs(devices:readonly DeviceInfo[]):CameraDevice[]{
 const seen=new Set<string>(),out:CameraDevice[]=[];
 for(const d of devices){
  if(d.kind!=='videoinput'||!d.deviceId||seen.has(d.deviceId))continue;
  seen.add(d.deviceId);
  out.push({id:d.deviceId,label:d.label.trim()||`카메라 ${out.length+1}`});
 }
 return out;
}

/** Option text: the browser's label, marked when it looks like a phone webcam app. */
export function deviceLabel(device:CameraDevice):string{
 return PHONE_APPS.test(device.label)?`${device.label} · 휴대폰`:device.label;
}

/** getUserMedia video constraints: the chosen device, otherwise the facing direction (phones). */
export function videoConstraints(deviceId:string,facing:'user'|'environment'):MediaTrackConstraints{
 const size={width:{ideal:1280},height:{ideal:720}};
 return deviceId?{deviceId:{exact:deviceId},...size}:{facingMode:{ideal:facing},...size};
}

/** Mirror only a front (selfie) camera. A chosen device (a phone app or an external webcam filming from the side) is
 * mirrored only when the browser reports it as front-facing. */
export function mirrorFor(deviceId:string,actual:string|undefined,requested:'user'|'environment'):boolean{
 return deviceId?actual==='user':(actual??requested)==='user';
}

/** A remembered device that is not connected now (phone app closed) falls back to automatic. */
export function availableChoice(id:string,devices:readonly CameraDevice[]):string{
 return id&&devices.some(d=>d.id===id)?id:'';
}

/** The chosen device vanished or cannot satisfy the request: retry with the automatic camera. */
export function shouldFallBack(deviceId:string,errorName:string):boolean{
 return Boolean(deviceId)&&(errorName==='OverconstrainedError'||errorName==='NotFoundError');
}

export function browserStorage():Storage|null{
 try{return typeof window!=='undefined'?window.localStorage:null;}catch{return null;}
}
export function readCameraDevice(storage:Pick<Storage,'getItem'>|null):string{
 try{return storage?.getItem(CAMERA_DEVICE_KEY)??'';}catch{return '';}
}
export function writeCameraDevice(storage:Pick<Storage,'setItem'|'removeItem'>|null,id:string):void{
 try{if(!storage)return;if(id)storage.setItem(CAMERA_DEVICE_KEY,id);else storage.removeItem(CAMERA_DEVICE_KEY);}
 catch{/* private browsing: the choice is simply not remembered */}
}
