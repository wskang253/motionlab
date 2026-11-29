import type {PoseFrame,Repetition} from './types';
import {angleAt,pointsOf,tilt,fromVertical,withFeet,type Point} from './posemetrics.ts';
export type CaptureView='front'|'side'|'back'|'unknown';
export type Observation={label:string;value:number|null;unit:string;note:string};
const distance=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const midpoint=(a:Point,b:Point):Point=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
const triples={knee:[[11,13,15],[12,14,16]],hip:[[5,11,13],[6,12,14]],elbow:[[5,7,9],[6,8,10]]};
const angle=(p:(Point|null)[],ids:number[])=>{const [a,b,c]=ids.map(i=>p[i]);return a&&b&&c?angleAt(a,b,c):null;};
/** Only image geometry. No thresholds that claim valgus, spine pathology, force balance or foot pronation. */
export function viewObservations(frame:PoseFrame|null,frames:PoseFrame[],reps:Repetition[],aspect:number,view:CaptureView):Observation[]{
 if(view==='unknown')return [];
 const p=pointsOf(withFeet(frame),aspect),out:Observation[]=[];
 const add=(label:string,value:number|null,unit:string,note:string)=>out.push({label,value:value!==null&&Number.isFinite(value)?value:null,unit,note});
 const pair=(a:number,b:number):[Point,Point]|null=>p[a]&&p[b]?[p[a]!,p[b]!]:null;
 const shoulders=pair(5,6),hips=pair(11,12),ankles=pair(15,16);
 const center=hips?midpoint(...hips):null,top=shoulders?midpoint(...shoulders):null;
 const rep=frame&&reps.find(r=>frame.time>=r.start&&frame.time<=r.end);
 const window=rep?frames.filter(f=>f.time>=rep.start&&f.time<=rep.end):[];
 if(view==='side'){
  const scores=(ids:number[])=>Math.min(...ids.map(i=>frame?.keypoints[i]?.[2]??0));
  const side=scores([5,11,13,15])>=scores([6,12,14,16])?0:1;
  for(const [key,label] of [['knee','무릎'],['hip','고관절'],['elbow','팔꿈치']] as const){
   const ids=triples[key][side],current=angle(p,ids),values=window.map(f=>angle(pointsOf(f.keypoints,aspect),ids)).filter((v):v is number=>v!==null);
   add(`${label} 굽힘 각도`,current===null?null:180-current,'°','영상에 투영된 각도 · 0°는 펴짐');
   add(`${label} 반복 가동범위`,values.length>=3?Math.max(...values)-Math.min(...values):null,'°',rep?'선택된 반복의 최대–최소 각도 · 가려진 구간 제외':'반복 구간 안으로 이동하세요');
  }
  const [s,h,k,a]=[5+side,11+side,13+side,15+side].map(i=>p[i]);
  add('몸통 전후 기울기',s&&h?fromVertical(h,s):null,'°','골반→어깨와 수직선 · 척추 곡률/중립 판정 아님');
  add('무릎–발목 수평 거리',k&&a&&distance(k,a)>.001?Math.abs(k[0]-a[0])/distance(k,a)*100:null,'%','정강이 길이 대비 · 앞/뒤 부호는 촬영 방향에 따라 달라 생략');
  add('엉덩이–무릎 수평 이동각',h&&k?Math.atan2(Math.abs(h[0]-k[0]),Math.abs(h[1]-k[1]))*180/Math.PI:null,'°','허벅지와 수직선의 예각 · 엉덩이 후방 이동을 살피는 참고값');
  const wrist=side?10:9,path=window.map(f=>pointsOf(f.keypoints,aspect)[wrist]).filter((v):v is Point=>!!v);
  const torso=s&&h?distance(s,h):0;
  add('손목 경로 수평 폭',path.length>=3&&torso>.001?(Math.max(...path.map(v=>v[0]))-Math.min(...path.map(v=>v[0])))/torso*100:null,'%','반복 전체의 좌우 이동 폭 ÷ 현재 몸통 길이. 고정 카메라 필요; 바벨·덤벨 직접 추적 아님');
 }else{
  add('어깨 높이 비대칭',shoulders?tilt(...shoulders):null,'°','양 어깨선과 수평선 · 카메라 기울기의 영향 포함');
  add('골반 높이 비대칭',hips?tilt(...hips):null,'°','양 엉덩이선과 수평선 · 골반의 3D 틀어짐 판정 아님');
  add('몸통 좌우 기울기',center&&top?fromVertical(center,top):null,'°','어깨 중심→골반 중심 정렬 · 척추 측만 판정 아님');
  add('몸통 중심 치우침',center&&ankles&&shoulders&&distance(...shoulders)>.001?(center[0]-midpoint(...ankles)[0])/distance(...shoulders)*100:null,'%','발목 중심 대비 골반 위치 / 어깨 너비 · +는 화면 오른쪽');
  for(const [side,ids] of [['왼쪽',[11,13,15]],['오른쪽',[12,14,16]]] as const){
   const [h,k,a]=ids.map(i=>p[i]);let offset:number|null=null;
   if(h&&k&&a&&center&&Math.abs(a[1]-h[1])>.001&&distance(h,a)>.001){const x=h[0]+(a[0]-h[0])*(k[1]-h[1])/(a[1]-h[1]);const toward=Math.sign(center[0]-x);offset=toward?((k[0]-x)*toward/distance(h,a))*100:null;}
   add(`${side} 무릎 안쪽 편위`,offset,'%','엉덩이–발목 선 대비 · +는 안쪽. 2D 참고값; Valgus/내회전 확정 아님');
  }
  for(const [key,label] of [['elbow','팔꿈치'],['knee','무릎']] as const){
   const l=angle(p,triples[key][0]),r=angle(p,triples[key][1]);
   add(`좌우 ${label} 각도 차이`,l!==null&&r!==null?Math.abs(l-r):null,'°','좌우 투영 각도의 차이 · 힘/근육 사용량 차이 아님');
  }
 }
 return out;
}
