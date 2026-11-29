'use client';
import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import type {Exercise} from '../lib/types';
import {bodyYaw,guideAxis,validPose,type PoseView,type PoseGuides,type Trail3D} from '../lib/pose3dview';
export type {PoseView} from '../lib/pose3dview';
const BONES=[[0,1],[1,2],[2,3],[0,4],[4,5],[5,6],[0,7],[7,8],[8,9],[9,10],[8,11],[11,12],[12,13],[8,14],[14,15],[15,16]];
type Props={exercise?:Exercise;points:number[][];style?:'stick'|'body';view?:PoseView;rotation?:number;onRotate?:(n:number)=>void;guides?:boolean|PoseGuides;color?:string;basis?:number[][];trail?:Trail3D|{left:Trail3D;right:Trail3D};secondary?:number[][];secondaryBasis?:number[][];secondaryTrail?:Trail3D|{left:Trail3D;right:Trail3D};opacity?:number;mirror?:boolean};
/** Transparent WebGL over a permanent black/bright-floor CSS gradient. On-demand rendering only. */
export function Pose3D(props:Props){
 const host=useRef<HTMLDivElement>(null),latest=useRef(props),invalidate=useRef(()=>{});latest.current=props;
 const [error,setError]=useState(false);
 useEffect(()=>{
  const el=host.current;if(!el)return;
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});}catch{setError(true);return;}
  renderer.setClearColor(0x000000,0);renderer.setPixelRatio(Math.min(devicePixelRatio,2));el.appendChild(renderer.domElement);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(40,1,.01,100);
  const sphere=new THREE.SphereGeometry(.029,12,10),tube=new THREE.CylinderGeometry(1,1,1,10);
  const resources:THREE.Material[]=[],geometries:THREE.BufferGeometry[]=[];
  const material=(color:number)=>{const m=new THREE.MeshBasicMaterial({color,transparent:true});resources.push(m);return m;};
  const make=()=>{
   const group=new THREE.Group();scene.add(group);
   const boneMat=material(0xffffff),jointMat=material(0xad64ff);
   const joints=Array.from({length:17},()=>{const m=new THREE.Mesh(sphere,jointMat);group.add(m);return m;});
   const bones=BONES.map(()=>{const m=new THREE.Mesh(tube,boneMat);group.add(m);return m;});
   const line=(color:number)=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(32400),3).setUsage(THREE.DynamicDrawUsage));g.setDrawRange(0,0);geometries.push(g);const m=new THREE.LineBasicMaterial({color,transparent:true});resources.push(m);const l=new THREE.LineSegments(g,m);l.frustumCulled=false;group.add(l);return l;};
   return {group,boneMat,jointMat,joints,bones,guide:line(0xffde59),trail:line(0x65dcff),rightTrail:line(0xffae68)};
  };
  const floor=new THREE.GridHelper(4,20,0x9f98b4,0x50505e);floor.position.y=-.9;scene.add(floor);
  geometries.push(floor.geometry);const floorMaterials=Array.isArray(floor.material)?floor.material:[floor.material];floorMaterials.forEach(m=>{m.transparent=true;m.opacity=.55;resources.push(m);});
  const skeletons=[make(),make()];let frame=0,visible=true,disposed=false,localRotation=0;
  function schedule(){if(!frame&&visible&&!disposed)frame=requestAnimationFrame(render);}invalidate.current=schedule;
  const lineData=(line:THREE.LineSegments,p:number[])=>{const attribute=line.geometry.getAttribute('position') as THREE.BufferAttribute;const count=Math.min(p.length,attribute.array.length);(attribute.array as Float32Array).set(p.slice(0,count));attribute.needsUpdate=true;line.geometry.setDrawRange(0,count/3);};
  function render(){
   frame=0;if(disposed)return;const p=latest.current,view=p.view??'front';
   camera.position.set(view==='side'?3.8:0,.1,view==='back'?-3.8:view==='side'?0:3.8);camera.position.y=.4;camera.lookAt(0,0,0);
   skeletons.forEach((s,index)=>{
    const points=index?p.secondary:p.points;s.group.visible=validPose(points);if(!validPose(points))return;
    const o=points[0],coords=points.map(v=>new THREE.Vector3(v[0]-o[0],-(v[1]-o[1]),-(v[2]-o[2])));
    const alpha=index?(p.opacity??.45):1;s.boneMat.opacity=alpha;s.jointMat.opacity=alpha;
    s.boneMat.depthWrite=!index;s.jointMat.depthWrite=!index;
    s.group.rotation.y=bodyYaw(index?p.secondaryBasis:p.basis)+(p.rotation??localRotation);
    s.group.scale.x=index&&p.mirror?-1:1;
    s.joints.forEach((j,i)=>j.position.copy(coords[i]));
    BONES.forEach(([a,b],i)=>{const d=coords[b].clone().sub(coords[a]),length=d.length(),m=s.bones[i];m.visible=length>1e-6;m.position.copy(coords[a]).add(coords[b]).multiplyScalar(.5);if(length)m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());const radius=p.style==='body'?(i===6||i===7?.065:.033):.012;m.scale.set(radius,length,radius);});
    const g=p.guides,all=g===true,enabled=(k:keyof PoseGuides)=>all||(typeof g==='object'&&g[k]);const lines:number[]=[];
    const add=(a:THREE.Vector3,b:THREE.Vector3)=>lines.push(...a.toArray(),...b.toArray());
    ([[11,14,'shoulders'],[1,4,'hips'],[2,5,'knees']] as const).forEach(([a,b,k])=>{if(enabled(k)){const d=coords[b].clone().sub(coords[a]).multiplyScalar(.35);add(coords[a].clone().sub(d),coords[b].clone().add(d));}});
    const axis=new THREE.Vector3(...guideAxis(points,p.exercise==='bench_press'));
    if(enabled('pelvis'))add(coords[0].clone().add(axis.clone().multiplyScalar(-1)),coords[0].clone().add(axis.clone()));
    if(enabled('chest'))add(coords[8].clone().add(axis.clone().multiplyScalar(-.8)),coords[8].clone().add(axis.clone().multiplyScalar(.5)));
    lineData(s.guide,lines);(s.guide.material as THREE.LineBasicMaterial).opacity=alpha;
    const paths=index?p.secondaryTrail:p.trail;
    for(const side of ['left','right'] as const){const path=Array.isArray(paths)?(side==='left'?paths:[]):paths?.[side],vertices:number[]=[];let previous:number[]|null=null;
    for(const point of path??[]){if(point&&previous)vertices.push(...previous,...point);previous=point;}
    const line=side==='left'?s.trail:s.rightTrail;lineData(line,vertices);(line.material as THREE.LineBasicMaterial).opacity=alpha;}
   });renderer.render(scene,camera);
  }
  let dragging=false,last=0;
  const down=(e:PointerEvent)=>{dragging=true;last=e.clientX;el.setPointerCapture(e.pointerId);};
  const move=(e:PointerEvent)=>{if(!dragging)return;localRotation=(latest.current.rotation??localRotation)+(e.clientX-last)*.01;latest.current.onRotate?.(localRotation);last=e.clientX;schedule();};
  const up=()=>{dragging=false;};el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up);
  const resize=()=>{const w=Math.max(1,el.clientWidth),h=Math.max(1,el.clientHeight);renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();schedule();};
  const observer=new ResizeObserver(resize);observer.observe(el);resize();
  const seen=new IntersectionObserver(entries=>{visible=entries.some(e=>e.isIntersecting);if(visible)schedule();});seen.observe(el);
  const lost=(e:Event)=>{e.preventDefault();setError(true);};const restored=()=>{setError(false);schedule();};renderer.domElement.addEventListener('webglcontextlost',lost);renderer.domElement.addEventListener('webglcontextrestored',restored);
  return()=>{disposed=true;invalidate.current=()=>{};cancelAnimationFrame(frame);observer.disconnect();seen.disconnect();el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up);renderer.domElement.removeEventListener('webglcontextlost',lost);renderer.domElement.removeEventListener('webglcontextrestored',restored);sphere.dispose();tube.dispose();geometries.forEach(g=>g.dispose());resources.forEach(m=>m.dispose());scene.clear();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();};
 },[]);
 useEffect(()=>invalidate.current(),[props]);
 return <div className="pose-3d" ref={host} aria-label="3D 추정 골격, 드래그하여 회전"><span>{error?'3D 표시 불가 · 2D 보기를 사용하세요':'드래그 회전 · 보라색 관절 · 노란색 기준선'}</span></div>;
}
