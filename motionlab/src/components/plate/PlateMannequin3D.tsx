'use client';
/* Team template3 3D panel in MotionLab: shaded mannequins with a barbell in one dark scene, with the team's in-panel
 * controls (title top-left, 측면/정면/위/뒤 top-right, legend bottom-left, 겹쳐 보기/나란히 bottom-right).
 * 겹쳐 보기 overlays both people on the same floor spot; 나란히 shifts them perpendicular to the view. On-demand rendering. */
import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import type {Exercise} from '../../lib/types';
import type {PoseGuides} from '../../lib/pose3dview';
import {MANNEQUIN_BALLS,MANNEQUIN_SEGMENTS,VIEW_LABELS,VIEW_PITCH,VIEW_YAW,barPose,orbit,orientPose,pairOffset,torsoEnds,type PlatePoseFrame,type PlateView,type Vec3} from '../../lib/plate3d';

export type MannequinPerson={points?:number[][]|null;frame?:PlatePoseFrame|null;scale?:number;plateMm?:number;trail?:{left:(Vec3|null)[];right:(Vec3|null)[]}};
type Props={exercise:Exercise;mine:MannequinPerson;other?:MannequinPerson|null;mode:'overlay'|'side';onMode:(m:'overlay'|'side')=>void;view:PlateView;viewNonce:number;onView:(v:PlateView)=>void;rotation:number;onRotate:(yaw:number)=>void;guides:PoseGuides;subtitle:string};
const LINE_CAP=32400;

export function PlateMannequin3D(props:Props){
 const host=useRef<HTMLDivElement>(null),latest=useRef(props),invalidate=useRef(()=>{});latest.current=props;
 const [error,setError]=useState(false);
 useEffect(()=>{
  const el=host.current;if(!el)return;
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});}catch{setError(true);return;}
  renderer.setClearColor(0x000000,0);renderer.setPixelRatio(Math.min(devicePixelRatio,2));el.appendChild(renderer.domElement);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(32,1,.05,50);
  scene.add(new THREE.HemisphereLight(0xdfe8ff,0x161b22,.9),new THREE.AmbientLight(0xffffff,.45));
  const fill=new THREE.DirectionalLight(0xffffff,.55);fill.position.set(-3,2,-2);scene.add(fill);
  const sun=new THREE.DirectionalLight(0xffffff,.8);sun.position.set(2,4,3);scene.add(sun);
  const floor=new THREE.GridHelper(4,16,0x3a4554,0x252d39);scene.add(floor);
  const disposables:{dispose:()=>void}[]=[floor.geometry,...(Array.isArray(floor.material)?floor.material:[floor.material])];
  const keep=<T extends {dispose:()=>void}>(x:T)=>{disposables.push(x);return x;};
  const unitTube=keep(new THREE.CylinderGeometry(1,1,1,16)),torsoGeo=keep(new THREE.CylinderGeometry(.11,.09,1,18)),neckGeo=keep(new THREE.CylinderGeometry(.04,.04,1,12));
  const ballGeo=keep(new THREE.SphereGeometry(.05,18,12)),headGeo=keep(new THREE.SphereGeometry(.105,20,14)),barGeo=keep(new THREE.CylinderGeometry(.016,.016,2.2,14)),plateGeo=keep(new THREE.CylinderGeometry(1,1,.055,40));
  const mat=(hex:number,clear:boolean)=>keep(new THREE.MeshStandardMaterial({color:hex,roughness:.55,metalness:.05,transparent:clear,opacity:clear?.38:1,depthWrite:!clear}));
  const lineMat=(hex:number)=>keep(new THREE.LineBasicMaterial({color:hex,transparent:true}));
  function line(hex:number,group:THREE.Group){const g=keep(new THREE.BufferGeometry());g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(LINE_CAP),3).setUsage(THREE.DynamicDrawUsage));g.setDrawRange(0,0);const l=new THREE.LineSegments(g,lineMat(hex));l.frustumCulled=false;group.add(l);return l;}
  function mannequin(bodyHex:number,accentHex:number,clear:boolean){
   const g=new THREE.Group(),body=mat(bodyHex,clear),accent=mat(accentHex,clear),plate=mat(0x3a4250,true),steel=mat(0xb8c0cc,clear);
   const segs=MANNEQUIN_SEGMENTS.map(([,,r])=>{const m=new THREE.Mesh(unitTube,body);m.userData.r=r;g.add(m);return m;});
   const torso=new THREE.Mesh(torsoGeo,body),neck=new THREE.Mesh(neckGeo,body),head=new THREE.Mesh(headGeo,body);g.add(torso,neck,head);
   const balls=MANNEQUIN_BALLS.map(()=>{const m=new THREE.Mesh(ballGeo,accent);g.add(m);return m;});
   const bar=new THREE.Mesh(barGeo,steel);g.add(bar);
   const plates=[-.8,.8].map(y=>{const p=new THREE.Mesh(plateGeo,plate);p.position.set(0,y,0);bar.add(p);return p;});
   scene.add(g);
   return {g,segs,torso,neck,head,balls,bar,plates,mats:[body,accent,steel],plateMat:plate,guide:line(0xffde59,g),left:line(0x65dcff,g),right:line(0xffae68,g)};
  }
  const people=[mannequin(0xe8edf3,0xc6f432,false),mannequin(0x4f8cff,0x4f8cff,true)];
  const up=new THREE.Vector3(0,1,0),tmp=new THREE.Vector3(),va=new THREE.Vector3(),vb=new THREE.Vector3();
  const place=(m:THREE.Mesh,a:Vec3,b:Vec3,r?:number)=>{va.set(...a);vb.set(...b);const d=tmp.subVectors(vb,va),L=Math.max(d.length(),1e-3);m.position.copy(va).add(vb).multiplyScalar(.5);m.scale.set(r??1,L,r??1);m.quaternion.setFromUnitVectors(up,d.normalize());};
  const setLine=(l:THREE.LineSegments,v:number[])=>{const at=l.geometry.getAttribute('position') as THREE.BufferAttribute,n=Math.min(v.length,LINE_CAP);(at.array as Float32Array).set(v.slice(0,n));at.needsUpdate=true;l.geometry.setDrawRange(0,n/3);};
  let frame=0,visible=true,disposed=false,pitch=.12,localYaw=0,lastView='';
  function schedule(){if(!frame&&visible&&!disposed)frame=requestAnimationFrame(render);}invalidate.current=schedule;
  function apply(i:number,person:MannequinPerson|null|undefined,offset:[number,number],opacity:number){
   const M=people[i],p=person?orientPose(person.points,person.frame,person.scale):null;M.g.visible=!!p;if(!p)return;
   M.g.position.set(offset[0],0,offset[1]);
   if(opacity<1)M.mats.forEach(m=>{m.opacity=opacity;});M.plateMat.opacity=Math.min(opacity,.9);
   MANNEQUIN_SEGMENTS.forEach(([a,b],k)=>place(M.segs[k],p[a],p[b],M.segs[k].userData.r));
   const t=torsoEnds(p);place(M.torso,t.hips,t.shoulders);place(M.neck,t.shoulders,t.neck);M.head.position.set(...t.head);
   MANNEQUIN_BALLS.forEach((j,k)=>M.balls[k].position.set(...p[j]));
   const bar=barPose(p),r=Math.max(.05,Math.min(.3,(person?.plateMm??450)/2000));
   M.bar.position.set(...bar.center);M.bar.quaternion.setFromUnitVectors(up,tmp.set(...bar.dir));M.plates.forEach(pl=>pl.scale.set(r,1,r));
   const g=latest.current.guides,lines:number[]=[],bench=latest.current.exercise==='bench_press';
   const ext=(a:Vec3,b:Vec3)=>{const d=[0,1,2].map(k=>(b[k]-a[k])*.35);lines.push(a[0]-d[0],a[1]-d[1],a[2]-d[2],b[0]+d[0],b[1]+d[1],b[2]+d[2]);};
   if(g.shoulders)ext(p[11],p[14]);if(g.hips)ext(p[1],p[4]);if(g.knees)ext(p[2],p[5]);
   let axis:Vec3=[0,1,0];if(bench){const x=p[8][0]-p[0][0],z=p[8][2]-p[0][2],n=Math.hypot(x,z);axis=n>1e-6?[x/n,0,z/n]:[1,0,0];}
   const vert=(c:Vec3,lo:number,hi:number)=>lines.push(c[0]+axis[0]*lo,c[1]+axis[1]*lo,c[2]+axis[2]*lo,c[0]+axis[0]*hi,c[1]+axis[1]*hi,c[2]+axis[2]*hi);
   if(g.pelvis)vert(p[0],-1,1);if(g.chest)vert(p[8],-.8,.5);
   setLine(M.guide,lines);(M.guide.material as THREE.LineBasicMaterial).opacity=opacity;
   for(const side of ['left','right'] as const){const path=person?.trail?.[side]??[],v:number[]=[];let prev:Vec3|null=null;for(const q of path){if(q&&prev)v.push(...prev,...q);prev=q;}setLine(M[side],v);(M[side].material as THREE.LineBasicMaterial).opacity=opacity;}
  }
  function render(){
   frame=0;if(disposed)return;const P=latest.current;
   const viewKey=`${P.view}:${P.viewNonce}`;if(viewKey!==lastView){lastView=viewKey;pitch=VIEW_PITCH[P.view];}
   const yaw=VIEW_YAW[P.view]+(P.rotation??localYaw),side=P.mode==='side'&&!!P.other;
   const [ox,oz]=pairOffset(yaw,side);
   apply(0,P.mine,[-ox,-oz],1);
   if(P.other)apply(1,P.other,[ox,oz],side?.62:.38);else people[1].g.visible=false;
   // People are scaled to one body length (bodyScale → BODY_CHAIN, about a standing 1.7 m person): frame that with some headroom.
   const target:Vec3=[0,.8,0],cam=orbit(yaw,pitch,side?4.1:3.7,target);camera.position.set(...cam);camera.lookAt(...target);
   renderer.render(scene,camera);
  }
  let drag:[number,number,number,number]|null=null;
  const down=(e:PointerEvent)=>{drag=[e.clientX,e.clientY,latest.current.rotation??localYaw,pitch];el.setPointerCapture(e.pointerId);el.style.cursor='grabbing';};
  const move=(e:PointerEvent)=>{if(!drag)return;localYaw=drag[2]+(e.clientX-drag[0])*.008;pitch=Math.max(-.1,Math.min(1.35,drag[3]+(e.clientY-drag[1])*.006));latest.current.onRotate(localYaw);schedule();};
  const stop=()=>{drag=null;el.style.cursor='';};
  el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',stop);el.addEventListener('pointercancel',stop);
  const resize=()=>{const w=Math.max(1,el.clientWidth),h=Math.max(1,el.clientHeight);renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();schedule();};
  const observer=new ResizeObserver(resize);observer.observe(el);resize();
  const seen=new IntersectionObserver(entries=>{visible=entries.some(e=>e.isIntersecting);if(visible)schedule();});seen.observe(el);
  const lost=(e:Event)=>{e.preventDefault();setError(true);},restored=()=>{setError(false);schedule();};
  renderer.domElement.addEventListener('webglcontextlost',lost);renderer.domElement.addEventListener('webglcontextrestored',restored);
  return()=>{disposed=true;invalidate.current=()=>{};cancelAnimationFrame(frame);observer.disconnect();seen.disconnect();
   el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',stop);el.removeEventListener('pointercancel',stop);
   renderer.domElement.removeEventListener('webglcontextlost',lost);renderer.domElement.removeEventListener('webglcontextrestored',restored);
   disposables.forEach(d=>d.dispose());scene.clear();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();};
 },[]);
 useEffect(()=>invalidate.current(),[props]);
 const {view,rotation,mode,onView,onMode,subtitle}=props,pair=!!props.other,preset=Math.abs(rotation)<1e-9;
 return <div className="plate-mannequin-box">
  <div className="pose-3d plate-mannequin" ref={host} role="img" aria-label={`3D 추정 자세 모형${pair?(mode==='side'?', 내 자세와 기준 자세 나란히':', 내 자세와 기준 자세 겹쳐 보기'):''}. 드래그하여 회전·기울이기`}/>
  <div className="pm-title"><strong>3D 자세</strong><small>{subtitle}</small></div>
  <div className="pm-views" role="group" aria-label="3D 시점">{VIEW_LABELS.map(([v,label])=><button type="button" key={v} aria-pressed={preset&&view===v} className={preset&&view===v?'on':''} onClick={()=>onView(v)}>{label}</button>)}</div>
  {pair&&<div className="pm-legend" aria-hidden="true"><span><i/>내 자세</span><span><i className="dash"/>기준 자세</span></div>}
  {pair&&<div className="pm-mode" role="group" aria-label="두 자세 보기 방식"><button type="button" aria-pressed={mode==='overlay'} className={mode==='overlay'?'on':''} onClick={()=>onMode('overlay')}>겹쳐 보기</button><button type="button" aria-pressed={mode==='side'} className={mode==='side'?'on':''} onClick={()=>onMode('side')}>나란히</button></div>}
  {error&&<p className="pm-error" role="status">3D를 표시할 수 없어요 · 위 영상의 2D 골격을 사용하세요</p>}
 </div>;
}
