import type {Analysis,Exercise,Repetition} from './types';

/**
 * Dynamic Time Warping between two recorded repetitions.
 * All times are media seconds. Features are joint angles only (explainable): each sequence is centred on its own
 * robust mid-range (so a constant camera/angle offset does not move the path) and scaled by my repetition's spread.
 * Pure functions: no React, no DOM.
 */
export type FeatureKey='knee'|'hip'|'elbow';
export type PhaseName='lowering'|'bottom'|'rising'|'lockout';
export const FEATURES:FeatureKey[]=['knee','hip','elbow'];
export const PRIMARY:Record<Exercise,FeatureKey>={squat:'knee',bench_press:'elbow',deadlift:'hip'};
export type DtwPair={mine:number; expert:number};
export type DtwSegment={
 phase:PhaseName|'repetition';
 mine:{start:number; end:number}; expert:{start:number; end:number};
 path:DtwPair[]; cost:number; jointDiff:Record<FeatureKey,number|null>; tempoRatio:number;
};
export type DtwAlignment={
 method:'phase-dtw'|'rep-dtw'; mineRep:number; expertRep:number;
 segments:DtwSegment[]; cost:number; features:FeatureKey[]; band:number;
 matrix:{mine:number[]; expert:number[]; values:number[][]};
};

export const DEFAULT_BAND=.25;
const STD_FLOOR=5, PRIMARY_WEIGHT=2, MATRIX_MAX=48, COVERAGE=.5, EDGE_GAP=.2, EPS=1e-6;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);

/** Sakoe-Chiba radius in columns (b indices) around the length-scaled diagonal; always wide enough to keep a connected path. */
export function bandRadius(n:number,m:number,band:number=DEFAULT_BAND){
 if(!Number.isFinite(band)||band>=1)return Math.max(n,m);
 const slope=(m-1)/Math.max(1,n-1);
 return Math.max(1,Math.ceil(Math.max(0,band)*m),Math.ceil(slope));
}

function distance(x:number[],y:number[],w:number[]){
 let sum=0,total=0;
 for(let k=0;k<w.length;k++){const a=x[k],b=y[k];if(finite(a)&&finite(b)){const d=a-b;sum+=w[k]*d*d;total+=w[k];}}
 return total>0?Math.sqrt(sum/total):0;
}

/** Classic DTW, steps (1,0),(0,1),(1,1), index path from (0,0) to (n-1,m-1); cost = mean local distance per path step. */
export function dtw(a:number[][],b:number[][],opts:{band?:number; weights?:number[]}={}):{path:[number,number][]; cost:number}{
 const n=a.length,m=b.length;
 if(!n||!m)return {path:[],cost:Infinity};
 const dims=Math.min(a[0]?.length??0,b[0]?.length??0);
 const w=Array.from({length:dims},(_,k)=>finite(opts.weights?.[k])&&opts.weights![k]>=0?opts.weights![k]:1);
 const r=bandRadius(n,m,opts.band??DEFAULT_BAND);
 const lo=new Int32Array(n),hi=new Int32Array(n);
 for(let i=0;i<n;i++){
  const c=n>1?i*(m-1)/(n-1):0;
  lo[i]=n>1?Math.max(0,Math.ceil(c-r-EPS)):0; hi[i]=n>1?Math.min(m-1,Math.floor(c+r+EPS)):m-1;
 }
 const D=new Float64Array(n*m).fill(Infinity),at=(i:number,j:number)=>i<0||j<0?Infinity:D[i*m+j];
 for(let i=0;i<n;i++)for(let j=lo[i];j<=hi[i];j++){
  const local=distance(a[i],b[j],w);
  D[i*m+j]=i===0&&j===0?local:local+Math.min(at(i-1,j-1),at(i-1,j),at(i,j-1));
 }
 if(!Number.isFinite(D[n*m-1])){ // cannot happen with bandRadius, but never return a broken path
  const steps=Math.max(n,m),path:[number,number][]=[];let sum=0;
  for(let s=0;s<steps;s++){const i=steps>1?Math.round(s*(n-1)/(steps-1)):0,j=steps>1?Math.round(s*(m-1)/(steps-1)):0;path.push([i,j]);sum+=distance(a[i],b[j],w);}
  return {path,cost:sum/path.length};
 }
 const path:[number,number][]=[[n-1,m-1]];
 let i=n-1,j=m-1;
 while(i>0||j>0){
  if(i===0)j--; else if(j===0)i--;
  else{const d=at(i-1,j-1),u=at(i-1,j),l=at(i,j-1); if(d<=u&&d<=l){i--;j--;} else if(u<=l)i--; else j--;}
  path.push([i,j]);
 }
 path.reverse();
 return {path,cost:D[n*m-1]/path.length};
}

/** Canonical lowering -> bottom -> rising view; bottom/rising oscillations before the final rise are merged into bottom. */
export function mergePhases(rep:Repetition):{name:PhaseName; start:number; end:number}[]{
 const ph=(rep?.phases??[]).filter(p=>finite(p.start)&&finite(p.end));
 const out:{name:PhaseName; start:number; end:number}[]=[];
 const add=(name:PhaseName,list:{start:number; end:number}[])=>{
  if(!list.length)return;
  const start=Math.min(...list.map(p=>p.start)),end=Math.max(...list.map(p=>p.end));
  if(end>start)out.push({name,start,end});
 };
 if(ph[0]?.name==='rising'&&ph.some(p=>p.name==='lockout')){
  const top=ph.findIndex(p=>p.name==='lockout');let down=-1;
  ph.forEach((p,i)=>{if(i>top&&p.name==='lowering')down=i;});
  add('rising',ph.slice(0,top));
  add('lockout',ph.slice(top,down>=0?down:ph.length));
  if(down>=0)add('lowering',ph.slice(down));
  return out;
 }
 const firstTurn=ph.findIndex(p=>p.name==='bottom'||p.name==='rising'),firstBottom=ph.findIndex(p=>p.name==='bottom');
 let lastRising=-1;ph.forEach((p,i)=>{if(p.name==='rising')lastRising=i;});
 add('lowering',(firstTurn<0?ph:ph.slice(0,firstTurn)).filter(p=>p.name==='lowering'));
 if(firstBottom>=0){
  add('bottom',ph.slice(firstBottom,lastRising>firstBottom?lastRising:ph.length));
  if(lastRising>firstBottom)add('rising',ph.slice(lastRising));
 }else if(firstTurn>=0)add('rising',ph.slice(firstTurn).filter(p=>p.name==='rising'));
 return out;
}

type Samples={times:number[]; raw:(number|undefined)[][]; filled:number[][]};
const emptyDiff=():Record<FeatureKey,number|null>=>({knee:null,hip:null,elbow:null});

/** Frames inside the repetition that carry the primary angle (the only hard requirement), sorted by media time. */
function repFrames(an:Analysis,rep:Repetition,primary:FeatureKey){
 return (an.frames??[]).filter(f=>finite(f?.time)&&f.time>=rep.start-EPS&&f.time<=rep.end+EPS&&finite(f.angles?.[primary])).sort((x,y)=>x.time-y.time);
}

function interpolate(times:number[],values:(number|undefined)[]){
 const known=values.map((v,i)=>finite(v)?i:-1).filter(i=>i>=0);
 return values.map((v,i)=>{
  if(finite(v))return v;
  let k=0;while(k<known.length&&known[k]<i)k++;
  const right=known[k],left=known[k-1];
  if(left===undefined)return values[right] as number;
  if(right===undefined)return values[left] as number;
  const span=times[right]-times[left],t=span>0?(times[i]-times[left])/span:.5;
  return (values[left] as number)+t*((values[right] as number)-(values[left] as number));
 });
}

function build(frames:Analysis['frames'],features:FeatureKey[]):Samples{
 const times=frames.map(f=>f.time),raw=frames.map(f=>FEATURES.map(k=>finite(f.angles?.[k])?f.angles[k]:undefined));
 const cols=features.map(k=>interpolate(times,raw.map(r=>r[FEATURES.indexOf(k)])));
 return {times,raw,filled:times.map((_,i)=>cols.map(c=>c[i]))};
}

function quantile(sorted:number[],q:number){
 const at=(sorted.length-1)*q,lo=Math.floor(at),hi=Math.ceil(at);
 return sorted[lo]+(sorted[hi]-sorted[lo])*(at-lo);
}
/** Centre of a sequence = mid-point of its 5th/95th percentiles: unlike the mean it does not move when one side lingers at the bottom. */
function centre(values:number[]){const s=[...values].sort((x,y)=>x-y);return (quantile(s,.05)+quantile(s,.95))/2;}
/**
 * Each sequence is centred on its own mid-range, so mine = expert + constant offset gives identical features.
 * The scale comes from my sequence only (std floor 5°), so costs of one mine rep against different expert reps share one basis.
 */
function normalize(a:number[][],b:number[][]){
 const dims=a[0]?.length??0,stats=Array.from({length:dims},(_,k)=>{
  const xa=a.map(v=>v[k]),xb=b.map(v=>v[k]),ca=centre(xa),cb=centre(xb),mean=xa.reduce((s,v)=>s+v,0)/xa.length;
  return {ca,cb,std:Math.max(STD_FLOOR,Math.sqrt(xa.reduce((s,v)=>s+(v-mean)**2,0)/xa.length))};
 });
 return [a.map(v=>v.map((x,k)=>(x-stats[k].ca)/stats[k].std)),b.map(v=>v.map((x,k)=>(x-stats[k].cb)/stats[k].std))] as const;
}

/** A secondary angle is used only when it is tracked in most frames and not missing over a long stretch at either end (edge gaps would be held flat). */
function covered(frames:Analysis['frames'],k:FeatureKey){
 const has=frames.map(f=>finite(f.angles?.[k])),n=has.length;if(!n)return false;
 const lead=has.indexOf(true),trail=n-1-has.lastIndexOf(true);
 return lead>=0&&has.filter(Boolean).length/n>=COVERAGE&&lead/n<=EDGE_GAP&&trail/n<=EDGE_GAP;
}

const indicesIn=(times:number[],start:number,end:number)=>times.map((t,i)=>t>=start-EPS&&t<=end+EPS?i:-1).filter(i=>i>=0);

function alignSegment(phase:DtwSegment['phase'],win:{mine:{start:number; end:number}; expert:{start:number; end:number}},
 a:Samples,b:Samples,na:number[][],nb:number[][],weights:number[],band:number):DtwSegment|null{
 const ia=indicesIn(a.times,win.mine.start,win.mine.end),ib=indicesIn(b.times,win.expert.start,win.expert.end);
 if(!ia.length||!ib.length)return null;
 const result=dtw(ia.map(i=>na[i]),ib.map(i=>nb[i]),{band,weights});
 const path:DtwPair[]=[];
 const push=(mine:number,expert:number)=>{const last=path[path.length-1];if(!last||Math.abs(last.mine-mine)>EPS||Math.abs(last.expert-expert)>EPS)path.push({mine,expert});};
 push(win.mine.start,win.expert.start);
 for(const [i,j] of result.path)push(a.times[ia[i]],b.times[ib[j]]);
 push(win.mine.end,win.expert.end);
 const jointDiff=emptyDiff();
 FEATURES.forEach((k,f)=>{
  let sum=0,count=0;
  for(const [i,j] of result.path){const x=a.raw[ia[i]][f],y=b.raw[ib[j]][f];if(finite(x)&&finite(y)){sum+=Math.abs(x-y);count++;}}
  jointDiff[k]=count?sum/count:null;
 });
 const mineDur=win.mine.end-win.mine.start,expertDur=win.expert.end-win.expert.start;
 return {phase,mine:{...win.mine},expert:{...win.expert},path,cost:result.cost,jointDiff,tempoRatio:mineDur>0?expertDur/mineDur:1};
}

/** Contiguous windows from merged phases: first starts at rep.start, last ends at rep.end. */
function phaseWindows(rep:Repetition,merged:{start:number}[]){
 const bounds=[rep.start,...merged.slice(1).map(p=>p.start),rep.end];
 for(let i=1;i<bounds.length;i++)if(!(bounds[i]>bounds[i-1]))return null;
 return bounds.slice(1).map((end,i)=>({start:bounds[i],end}));
}

function pick(length:number){
 const count=Math.min(length,MATRIX_MAX);
 return Array.from({length:count},(_,k)=>count>1?Math.round(k*(length-1)/(count-1)):0);
}

const primaryOf=(mine:Analysis,expert:Analysis):FeatureKey=>PRIMARY[mine?.exercise]??PRIMARY[expert?.exercise]??'knee';

/**
 * Feature set for one of my reps that every expert rep can also provide, so bestExpertRep ranks all candidates on the same angles
 * (a candidate with an untracked angle must not look closer just because that angle was dropped).
 */
export function commonFeatures(mine:Analysis,expert:Analysis,mineRep:number):FeatureKey[]{
 const primary=primaryOf(mine,expert),repA=mine?.repetitions?.[mineRep];if(!repA)return [primary];
 const fa=repFrames(mine,repA,primary),fbs=(expert?.repetitions??[]).map(r=>repFrames(expert,r,primary)).filter(f=>f.length>=2);
 return [primary,...FEATURES.filter(k=>k!==primary&&covered(fa,k)&&fbs.length>0&&fbs.every(f=>covered(f,k)))];
}

export function alignRepetitions(mine:Analysis,expert:Analysis,mineRep:number,expertRep:number,opts:{band?:number; features?:FeatureKey[]}={}):DtwAlignment|null{
 const repA=mine?.repetitions?.[mineRep],repB=expert?.repetitions?.[expertRep];
 if(!repA||!repB||!(repA.end>repA.start)||!(repB.end>repB.start))return null;
 const primary=primaryOf(mine,expert);
 const fa=repFrames(mine,repA,primary),fb=repFrames(expert,repB,primary);
 if(fa.length<2||fb.length<2)return null;
 const wanted=opts.features??FEATURES;
 const features=[primary,...FEATURES.filter(k=>k!==primary&&wanted.includes(k)&&covered(fa,k)&&covered(fb,k))];
 const weights=features.map(k=>k===primary?PRIMARY_WEIGHT:1);
 const band=finite(opts.band)?opts.band:DEFAULT_BAND;
 const a=build(fa,features),b=build(fb,features),[na,nb]=normalize(a.filled,b.filled);
 let method:DtwAlignment['method']='rep-dtw',segments:DtwSegment[]=[];
 const pa=mergePhases(repA),pb=mergePhases(repB);
 if(pa.length>=2&&pa.length===pb.length&&pa.every((p,i)=>p.name===pb[i].name)){
  const wa=phaseWindows(repA,pa),wb=phaseWindows(repB,pb);
  if(wa&&wb){
   const parts=wa.map((w,i)=>alignSegment(pa[i].name,{mine:w,expert:wb[i]},a,b,na,nb,weights,band));
   if(parts.every(Boolean)){segments=parts as DtwSegment[];method='phase-dtw';}
  }
 }
 if(method==='rep-dtw'){
  const whole=alignSegment('repetition',{mine:{start:repA.start,end:repA.end},expert:{start:repB.start,end:repB.end}},a,b,na,nb,weights,band);
  if(!whole)return null;
  segments=[whole];
 }
 const durations=segments.map(s=>s.mine.end-s.mine.start),total=durations.reduce((s,d)=>s+d,0);
 const cost=total>0?segments.reduce((s,seg,i)=>s+seg.cost*durations[i],0)/total:segments.reduce((s,seg)=>s+seg.cost,0)/segments.length;
 const ma=pick(na.length),mb=pick(nb.length);
 const matrix={mine:ma.map(i=>a.times[i]),expert:mb.map(j=>b.times[j]),values:ma.map(i=>mb.map(j=>distance(na[i],nb[j],weights)))};
 return {method,mineRep,expertRep,segments,cost,features,band,matrix};
}

/**
 * Expert rep whose movement is closest to my rep. All candidates use one feature set (commonFeatures) and my rep's scale;
 * candidates aligned phase by phase are preferred over whole-rep fallbacks, whose unpinned cost is not comparable.
 */
export function bestExpertRep(mine:Analysis,expert:Analysis,mineRep:number,opts:{band?:number}={}):{index:number; cost:number}|null{
 const features=commonFeatures(mine,expert,mineRep);
 let best:{index:number; cost:number; phased:boolean}|null=null;
 for(let index=0;index<(expert?.repetitions?.length??0);index++){
  const al=alignRepetitions(mine,expert,mineRep,index,{...opts,features});
  if(!al||!Number.isFinite(al.cost))continue;
  const phased=al.method==='phase-dtw';
  if(!best||(phased&&!best.phased)||(phased===best.phased&&al.cost<best.cost))best={index,cost:al.cost,phased};
 }
 return best&&{index:best.index,cost:best.cost};
}

type Knots={mine:number[]; expert:number[]};
const knotCache=new WeakMap<DtwSegment,Knots>();
/**
 * One knot per distinct mine time inside one segment (vertical runs averaged) so mapping is monotone.
 * The first knot takes the run minimum and the last the run maximum, so each segment maps exactly onto expert.start..expert.end.
 */
function knots(seg:DtwSegment):Knots{
 const cached=knotCache.get(seg);if(cached)return cached;
 const groups:number[][]=[],mineTimes:number[]=[];
 for(const p of seg.path){
  if(mineTimes.length&&Math.abs(mineTimes[mineTimes.length-1]-p.mine)<=EPS)groups[groups.length-1].push(p.expert);
  else{mineTimes.push(p.mine);groups.push([p.expert]);}
 }
 const expert=groups.map((g,i)=>i===0?Math.min(...g):i===groups.length-1?Math.max(...g):g.reduce((s,v)=>s+v,0)/g.length);
 for(let i=1;i<expert.length;i++)expert[i]=Math.max(expert[i],expert[i-1]);
 const out={mine:mineTimes,expert};knotCache.set(seg,out);return out;
}

/** Mine media time -> expert media time along the DTW path of the segment that contains it; a time on a phase boundary uses the later segment. */
export function mapTimeDtw(alignment:DtwAlignment,time:number):number|null{
 if(!finite(time))return null;
 const seg=segmentAt(alignment,time);if(!seg)return null;
 const {mine,expert}=knots(seg);
 if(!mine.length)return null;
 const clamp=(v:number)=>Math.min(Math.max(v,seg.expert.start),seg.expert.end);
 if(time<=mine[0])return clamp(expert[0]);
 if(time>=mine[mine.length-1])return clamp(expert[expert.length-1]);
 let low=0,high=mine.length-1;
 while(high-low>1){const mid=(low+high)>>1;if(mine[mid]<=time)low=mid;else high=mid;}
 const span=mine[high]-mine[low],t=span>0?(time-mine[low])/span:0;
 return clamp(expert[low]+t*(expert[high]-expert[low]));
}

/** Segment of the alignment that contains a mine media time (null outside the repetition); on an exact boundary the later segment wins. */
export function segmentAt(alignment:DtwAlignment|null,time:number):DtwSegment|null{
 const segs=alignment?.segments??[];
 for(let i=segs.length-1;i>=0;i--)if(time>=segs[i].mine.start-EPS&&time<=segs[i].mine.end+EPS)return segs[i];
 return null;
}
