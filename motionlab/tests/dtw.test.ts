import {test} from 'node:test';
import assert from 'node:assert/strict';
import {alignRepetitions,bandRadius,bestExpertRep,commonFeatures,dtw,mapTimeDtw,mergePhases,PRIMARY,segmentAt} from '../src/lib/dtw.ts';
import type {DtwAlignment} from '../src/lib/dtw.ts';
import {comparisonTime,phaseTitle,syncTime} from '../src/lib/comparison.ts';
import type {Analysis,Exercise,Repetition} from '../src/lib/types.ts';

type Angles=Record<string,number>|null;
type RepSpec={start:number; end:number; phases:{name:string; start:number; end:number}[]};
const round=(v:number)=>Math.round(v*1e4)/1e4;
function make(exercise:Exercise,duration:number,curve:(t:number)=>Angles,reps:RepSpec[],fps=10):Analysis{
 const frames=[];
 for(let i=0;i<=Math.round(duration*fps);i++){const time=round(i/fps),angles=curve(time);frames.push({time,keypoints:[],phase:'',rep_count:0,angles:angles??{},quality:angles?1:0});}
 return {schema_version:1,engine:'test',model_version:'t',rules_version:'t',exercise,rep_count:reps.length,duration_seconds:duration,valid_frame_ratio:1,fps,frames,
  repetitions:reps.map((r,i)=>({index:i+1,duration:r.end-r.start,quality:1,metrics:{},...r})),feedback:[],pose3d_status:'unavailable',pose3d_message:null} as Analysis;
}
/** Phases at fractions of the repetition: lowering [0,a], bottom [a,b], rising [b,1]. */
const phases=(start:number,end:number,a=.4,b=.6)=>{const at=(f:number)=>round(start+(end-start)*f);
 return [{name:'lowering',start,end:at(a)},{name:'bottom',start:at(a),end:at(b)},{name:'rising',start:at(b),end}];};
const rep=(start:number,end:number,ph=phases(start,end)):RepSpec=>({start,end,phases:ph});
/** Smooth dip 160 -> 160-depth -> 160 over [start,end]. */
const dip=(start:number,end:number,depth=70)=>(t:number)=>t<start||t>end?160:160-depth*(1-Math.cos(2*Math.PI*(t-start)/(end-start)))/2;
const knee=(f:(t:number)=>number)=>(t:number):Angles=>({knee:f(t),hip:f(t)*.6+60});
const near=(actual:number|null,expected:number,tol:number,msg='')=>{assert.ok(actual!==null,`${msg} got null`);assert.ok(Math.abs((actual as number)-expected)<=tol,`${msg} expected ${expected}±${tol}, got ${actual}`);};
const isMonotonePath=(al:DtwAlignment)=>al.segments.flatMap(s=>s.path).every((p,i,all)=>i===0||(p.mine>=all[i-1].mine-1e-9&&p.expert>=all[i-1].expert-1e-9));

test('dtw: identical sequences give the diagonal path and zero cost',()=>{
 const a=Array.from({length:20},(_,i)=>[Math.sin(i/3),Math.cos(i/4)]);
 const r=dtw(a,a.map(v=>[...v]));
 assert.deepEqual(r.path,a.map((_,i)=>[i,i]));
 assert.ok(r.cost<1e-12);
});

test('dtw: endpoints, unit steps and monotonicity for unequal lengths',()=>{
 const a=Array.from({length:17},(_,i)=>[Math.sin(i/2)]),b=Array.from({length:53},(_,i)=>[Math.sin(i/6)+.1*Math.cos(i)]);
 for(const band of [.05,.25,1]){
  const {path,cost}=dtw(a,b,{band});
  assert.deepEqual(path[0],[0,0]);assert.deepEqual(path[path.length-1],[16,52]);
  assert.ok(Number.isFinite(cost));
  for(let k=1;k<path.length;k++){const di=path[k][0]-path[k-1][0],dj=path[k][1]-path[k-1][1];assert.ok(di>=0&&dj>=0&&di<=1&&dj<=1&&di+dj>0,`bad step ${di},${dj}`);}
 }
});

test('dtw: Sakoe-Chiba band is respected and actually constrains the path',()=>{
 const bump=(c:number)=>Array.from({length:40},(_,i)=>[Math.exp(-((i-c)**2)/8)]);
 const a=bump(8),b=bump(30),r=bandRadius(40,40,.1);
 assert.equal(r,4);
 const banded=dtw(a,b,{band:.1}).path,free=dtw(a,b,{band:1}).path;
 assert.ok(banded.every(([i,j])=>Math.abs(j-i)<=r));
 assert.ok(free.some(([i,j])=>Math.abs(j-i)>r),'unconstrained DTW should warp further than the band');
 const n=10,m=60,rr=bandRadius(n,m,.1);
 assert.ok(dtw(Array.from({length:n},(_,i)=>[i]),Array.from({length:m},(_,j)=>[j*n/m]),{band:.1}).path.every(([i,j])=>Math.abs(j-i*(m-1)/(n-1))<=rr+1e-9));
});

test('dtw: tiny and empty inputs and weights',()=>{
 assert.deepEqual(dtw([],[[1]]),{path:[],cost:Infinity});
 assert.deepEqual(dtw([[1]],[]),{path:[],cost:Infinity});
 assert.deepEqual(dtw([[1]],[[1],[2],[3]]).path,[[0,0],[0,1],[0,2]]);
 const heavy=dtw([[0,0]],[[1,0]],{weights:[2,1]}),light=dtw([[0,0]],[[0,1]],{weights:[2,1]});
 assert.ok(heavy.cost>light.cost);
});

test('mergePhases: oscillating bottom/rising collapses to lowering -> bottom -> rising',()=>{
 const r={index:1,start:0,end:10,duration:10,quality:1,metrics:{},phases:[{name:'lowering',start:0,end:3},{name:'bottom',start:3,end:4},{name:'rising',start:4,end:5},{name:'bottom',start:5,end:6},{name:'rising',start:6,end:10}]} as Repetition;
 assert.deepEqual(mergePhases(r),[{name:'lowering',start:0,end:3},{name:'bottom',start:3,end:6},{name:'rising',start:6,end:10}]);
 assert.deepEqual(mergePhases({...r,phases:[{name:'lowering',start:0,end:3},{name:'bottom',start:3,end:3},{name:'rising',start:3,end:10}]}),[{name:'lowering',start:0,end:3},{name:'rising',start:3,end:10}]);
 assert.deepEqual(mergePhases({...r,phases:[]}),[]);
});

test('identical analyses align phase by phase with zero cost and identity mapping',()=>{
 const a=make('squat',6,knee(dip(1,4)),[rep(1,4)]),al=alignRepetitions(a,a,0,0)!;
 assert.equal(al.method,'phase-dtw');
 assert.deepEqual(al.segments.map(s=>s.phase),['lowering','bottom','rising']);
 assert.ok(al.cost<1e-9);
 assert.deepEqual(al.features,['knee','hip']);
 assert.ok(al.segments.every(s=>s.path.every(p=>Math.abs(p.mine-p.expert)<1e-9)));
 assert.equal(al.segments[0].jointDiff.knee,0);assert.equal(al.segments[0].jointDiff.elbow,null);
 for(const t of [1,1.37,2.5,3.99,4])near(mapTimeDtw(al,t),t,1e-9);
 assert.equal(al.band,.25);assert.equal(alignRepetitions(a,a,0,0,{band:.1})!.band,.1);
});

test('expert 2x slower: phase midpoints map to expert phase midpoints with exact pinned endpoints',()=>{
 const mine=make('squat',6,knee(dip(1,4)),[rep(1,4)]),expert=make('squat',10,knee(dip(2,8)),[rep(2,8)]);
 const al=alignRepetitions(mine,expert,0,0)!;
 assert.equal(al.method,'phase-dtw');
 const pm=mergePhases(mine.repetitions[0]),pe=mergePhases(expert.repetitions[0]);
 pm.forEach((p,i)=>near(mapTimeDtw(al,(p.start+p.end)/2),(pe[i].start+pe[i].end)/2,.15,p.name));
 al.segments.forEach((s,i)=>{
  assert.deepEqual(s.path[0],{mine:s.mine.start,expert:s.expert.start});
  assert.deepEqual(s.path[s.path.length-1],{mine:s.mine.end,expert:s.expert.end});
  near(s.tempoRatio,2,1e-6,`tempo ${i}`);
 });
 assert.equal(mapTimeDtw(al,1),2);assert.equal(mapTimeDtw(al,4),8);
 assert.ok(isMonotonePath(al));
});

test('mapTimeDtw is monotone, clamped to the expert repetition and null outside the mine repetition',()=>{
 const wobble=(t:number)=>dip(1,4)(t)+4*Math.sin(t*9);
 const mine=make('squat',6,knee(wobble),[rep(1,4)]),expert=make('squat',12,knee(dip(3,9,60)),[rep(3,9,phases(3,9,.3,.7))]);
 const al=alignRepetitions(mine,expert,0,0)!;
 let previous=-Infinity;
 for(let t=1;t<=4+1e-9;t+=.01){const v=mapTimeDtw(al,t)!;assert.ok(v!==null&&v>=previous-1e-9,`not monotone at ${t}`);assert.ok(v>=3-1e-9&&v<=9+1e-9);previous=v;}
 assert.equal(mapTimeDtw(al,.5),null);assert.equal(mapTimeDtw(al,4.5),null);assert.equal(mapTimeDtw(al,Number.NaN),null);
 assert.equal(segmentAt(al,2.5)?.phase,'bottom');assert.equal(segmentAt(al,5),null);
});

test('different phase sequences fall back to whole-repetition DTW',()=>{
 const mine=make('squat',6,knee(dip(1,4)),[rep(1,4)]);
 const expert=make('squat',6,knee(dip(1,4)),[rep(1,4,[{name:'lowering',start:1,end:2.5},{name:'rising',start:2.5,end:4}])]);
 const al=alignRepetitions(mine,expert,0,0)!;
 assert.equal(al.method,'rep-dtw');
 assert.equal(al.segments.length,1);assert.equal(al.segments[0].phase,'repetition');
 assert.deepEqual(al.segments[0].mine,{start:1,end:4});assert.deepEqual(al.segments[0].expert,{start:1,end:4});
 assert.ok(al.cost<1e-9);
});

test('DTW beats linear repetition mapping when the expert lingers at the bottom',()=>{
 const mineCurve=dip(0.5,4.5);
 const expertCurve=(t:number)=>{ // fast down (1s), hold near 90 (2s), fast up (1s)
  if(t<.5||t>4.5)return 160;
  if(t<1.5)return 160-70*(1-Math.cos(Math.PI*(t-.5)))/2;
  if(t<=3.5)return 90+1.5*Math.sin((t-1.5)*Math.PI);
  return 90+70*(1-Math.cos(Math.PI*(t-3.5)))/2;
 };
 const mine=make('squat',5,knee(mineCurve),[rep(.5,4.5)]),expert=make('squat',5,knee(expertCurve),[{start:.5,end:4.5,phases:[]}]);
 const al=alignRepetitions(mine,expert,0,0)!;
 assert.equal(al.method,'rep-dtw');
 let dtwErr=0,linErr=0,count=0;
 for(let t=.5;t<=4.5;t+=.05){
  const d=comparisonTime(t,mine,expert,0,true,0,al),l=comparisonTime(t,mine,expert,0,true,0);
  assert.equal(d.method,'dtw');assert.equal(l.method,'repetition');
  dtwErr+=Math.abs(expertCurve(d.time)-mineCurve(t));linErr+=Math.abs(expertCurve(l.time)-mineCurve(t));count++;
 }
 assert.ok(dtwErr/count<linErr/count*.4,`dtw ${dtwErr/count} vs linear ${linErr/count}`);
});

test('missing secondary angles are interpolated; frames without the primary angle are skipped',()=>{
 const full=make('squat',6,t=>({knee:dip(1,4)(t),hip:100+10*t}),[rep(1,4)]);
 const holes=make('squat',6,(t:number):Angles=>{const i=Math.round(t*10);if(i%5===3)return null;return i%2?{knee:dip(1,4)(t)}:{knee:dip(1,4)(t),hip:100+10*t};},[rep(1,4)]);
 const al=alignRepetitions(holes,full,0,0)!;
 assert.ok(al);assert.deepEqual(al.features,['knee','hip']);
 assert.ok(al.cost<.05,`cost ${al.cost}`);
 assert.ok(al.segments.every(s=>s.jointDiff.hip!==null&&s.jointDiff.hip<1&&s.jointDiff.knee!==null&&s.jointDiff.knee<2),'gaps only cost one-frame offsets');
 for(const t of [1.5,2.5,3.5])near(mapTimeDtw(al,t),t,.11);
 const sparseHip=make('squat',6,(t:number):Angles=>Math.round(t*10)%4?{knee:dip(1,4)(t)}:{knee:dip(1,4)(t),hip:120},[rep(1,4)]);
 assert.deepEqual(alignRepetitions(sparseHip,full,0,0)!.features,['knee'],'low coverage features are dropped');
});

test('primary feature follows the exercise',()=>{
 assert.deepEqual(PRIMARY,{squat:'knee',bench_press:'elbow',deadlift:'hip'});
 const bench=make('bench_press',6,t=>({elbow:dip(1,4)(t)}),[rep(1,4)]);
 assert.deepEqual(alignRepetitions(bench,bench,0,0)!.features,['elbow']);
 const kneeOnly=make('bench_press',6,knee(dip(1,4)),[rep(1,4)]);
 assert.equal(alignRepetitions(kneeOnly,kneeOnly,0,0),null);
});

test('bestExpertRep picks the repetition with the closest shape',()=>{
 const expertCurve=(t:number)=>t<6?dip(1,5,30)(t):t<12?dip(7,11,90)(t):dip(13,17,70)(t);
 const expert=make('squat',18,knee(expertCurve),[rep(1,5),rep(7,11),rep(13,17)]);
 const mine=make('squat',6,knee(dip(1,4,70)),[rep(1,4)]);
 const best=bestExpertRep(mine,expert,0)!;
 assert.equal(best.index,2);
 const costs=[0,1,2].map(i=>alignRepetitions(mine,expert,0,i)!.cost);
 assert.equal(best.cost,Math.min(...costs));
});

test('null cases and heatmap matrix bounds',()=>{
 const a=make('squat',6,knee(dip(1,4)),[rep(1,4)]),none=make('squat',6,()=>null,[rep(1,4)]),empty=make('squat',6,knee(dip(1,4)),[]);
 assert.equal(alignRepetitions(a,a,1,0),null);assert.equal(alignRepetitions(a,a,0,-1),null);
 assert.equal(alignRepetitions(a,none,0,0),null);assert.equal(alignRepetitions(none,a,0,0),null);
 assert.equal(alignRepetitions(a,make('squat',6,knee(dip(1,4)),[rep(1,1.05)]),0,0),null,'one usable sample');
 assert.equal(bestExpertRep(a,empty,0),null);assert.equal(bestExpertRep(empty,a,0),null);
 const long=make('squat',30,knee(dip(2,28)),[rep(2,28)],20),al=alignRepetitions(long,a,0,0)!;
 assert.ok(al.matrix.mine.length<=48&&al.matrix.expert.length<=48);
 assert.equal(al.matrix.values.length,al.matrix.mine.length);
 assert.ok(al.matrix.values.every(row=>row.length===al.matrix.expert.length&&row.every(Number.isFinite)));
 assert.equal(al.matrix.mine[0],2);assert.equal(al.matrix.mine[al.matrix.mine.length-1],28);
});

test('comparisonTime uses the DTW alignment only for the matching expert repetition in sync mode',()=>{
 const mine=make('squat',6,knee(dip(1,4)),[rep(1,4)]),expert=make('squat',20,knee(t=>t<10?dip(2,8)(t):dip(12,18)(t)),[rep(2,8),rep(12,18)]);
 const al=alignRepetitions(mine,expert,0,0)!;
 const d=comparisonTime(2.5,mine,expert,0,true,0,al);
 assert.equal(d.method,'dtw');near(d.time,5,.15);
 assert.equal(comparisonTime(2.5,mine,expert,1,true,0,al).method,'phase');
 assert.deepEqual(comparisonTime(2.5,mine,expert,0,false,1,al),{time:3.5,method:'time'});
 assert.deepEqual(comparisonTime(.5,mine,expert,0,true,1,al),{time:1.5,method:'time'});
 assert.deepEqual(comparisonTime(2.5,mine,null,0,true,0,al),{time:0,method:'waiting'});
 assert.equal(comparisonTime(2.5,mine,expert,0,true,0,null).method,'phase');
});

test('phase boundaries are pinned: every segment start maps exactly to the expert segment start',()=>{
 let seed=11;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647;};
 const q=(x:number)=>Math.round(x*10)/10;
 const spec=()=>{const start=1,a=q(start+1+rnd()*1.5),b=q(a+.2+rnd()*1.5),end=q(b+1+rnd()*1.5),hold=90+rnd()*15;
  const f=(t:number)=>t<start?160:t<a?160-(160-hold)*(t-start)/(a-start):t<b?hold-(hold-90)*Math.sin(Math.PI*(t-a)/(b-a)):t<end?hold+(160-hold)*(t-b)/(end-b):160;
  return {f,r:{start,end,phases:[{name:'lowering',start,end:a},{name:'bottom',start:a,end:b},{name:'rising',start:b,end}]},dur:end+1};};
 let checked=0;
 for(let k=0;k<200;k++){
  const s1=spec(),s2=spec(),mine=make('squat',s1.dur,t=>({knee:s1.f(t)}),[s1.r]),expert=make('squat',s2.dur,t=>({knee:s2.f(t)}),[s2.r]);
  const al=alignRepetitions(mine,expert,0,0);if(!al||al.method!=='phase-dtw')continue;
  for(const s of al.segments){assert.equal(mapTimeDtw(al,s.mine.start),s.expert.start,`${s.phase} start`);checked++;}
  const last=al.segments[al.segments.length-1];assert.equal(mapTimeDtw(al,last.mine.end),last.expert.end);
  assert.equal(segmentAt(al,al.segments[1].mine.start),al.segments[1],'boundary belongs to the later segment');
  let previous=-Infinity;for(let t=s1.r.start;t<=s1.r.end;t+=.013){const v=mapTimeDtw(al,t)!;assert.ok(v>=previous-1e-9,'monotone');previous=v;}
 }
 assert.ok(checked>=300,`checked ${checked}`);
});

test('a constant angle offset between recordings keeps the identity mapping; jointDiff still reports the raw offset',()=>{
 for(const phased of [true,false])for(const off of [5,15,30]){
  const ph=(s:number,e:number)=>phased?phases(s,e):[];
  const expert=make('squat',6,knee(dip(1,4)),[rep(1,4,ph(1,4))]),mine=make('squat',6,t=>({knee:dip(1,4)(t)+off,hip:dip(1,4)(t)*.6+60-off}),[rep(1,4,ph(1,4))]);
  const al=alignRepetitions(mine,expert,0,0)!;
  assert.equal(al.method,phased?'phase-dtw':'rep-dtw');
  assert.ok(al.cost<1e-6,`offset ${off}: cost ${al.cost}`);
  for(let t=1;t<=4;t+=.01)near(mapTimeDtw(al,t),t,1e-6,`offset ${off} t=${t.toFixed(2)}`);
  assert.ok(al.segments.every(s=>Math.abs(s.jointDiff.knee!-off)<1e-6&&Math.abs(s.jointDiff.hip!-off)<1e-6));
 }
});

test('a secondary angle missing over a long stretch at the rep edge is dropped instead of being held flat',()=>{
 const full=make('squat',6,t=>({knee:dip(1,4)(t),hip:dip(1,4)(t)*.9+20}),[rep(1,4,[])]);
 for(const cut of [2.5,3.2]){
  const cutoff=make('squat',6,(t:number):Angles=>t>cut?{knee:dip(1,4)(t)}:{knee:dip(1,4)(t),hip:dip(1,4)(t)*.9+20},[rep(1,4,[])]);
  const al=alignRepetitions(cutoff,full,0,0)!;
  assert.deepEqual(al.features,['knee'],`cut ${cut}`);assert.ok(al.cost<1e-9);
 }
 const interior=make('squat',6,(t:number):Angles=>t>2.2&&t<2.6?{knee:dip(1,4)(t)}:{knee:dip(1,4)(t),hip:dip(1,4)(t)*.9+20},[rep(1,4,[])]);
 assert.deepEqual(alignRepetitions(interior,full,0,0)!.features,['knee','hip'],'short interior gaps are interpolated');
});

test('bestExpertRep ranks on one feature set and prefers phase-by-phase candidates',()=>{
 const mine=make('squat',6,t=>({knee:dip(1,4)(t),hip:dip(1,4)(t)*.6+60}),[rep(1,4)]);
 // rep 1 has the hip untracked: it must not look closer just because the hip was dropped for that pair only.
 const untracked=make('squat',12,(t:number):Angles=>t<=5.5?{knee:dip(1,4)(t)+3*Math.sin(t*7),hip:dip(1,4)(t)*.6+60}:{knee:dip(7,10)(t)+3*Math.sin(t*7)},[rep(1,4),rep(7,10)]);
 assert.deepEqual(commonFeatures(mine,untracked,0),['knee']);
 const best=bestExpertRep(mine,untracked,0)!,costs=[0,1].map(i=>alignRepetitions(mine,untracked,0,i,{features:['knee']})!.cost);
 assert.equal(best.cost,Math.min(...costs));
 assert.ok(Math.abs(costs[0]-costs[1])<.05,`same knee motion should cost about the same: ${costs}`);
 // rep 1 is labelled without a bottom phase (whole-rep fallback, cost 0); rep 0 matches the phases with shifted boundaries.
 const labels=make('squat',12,knee(t=>t<5.5?dip(1,4)(t):dip(7,10)(t)),[rep(1,4,phases(1,4,.3,.7)),rep(7,10,[{name:'lowering',start:7,end:8.5},{name:'rising',start:8.5,end:10}])]);
 assert.equal(alignRepetitions(mine,labels,0,1)!.method,'rep-dtw');
 assert.equal(bestExpertRep(mine,labels,0)!.index,0);
});

test('syncTime holds the expert at the matched rep edge between reps instead of jumping to media time',()=>{
 const expert=make('squat',10,knee(dip(1,5)),[rep(1,5)]),mine=make('squat',9,knee(t=>t<4?dip(1,3)(t):dip(5,7)(t)),[rep(1,3),rep(5,7)]);
 const al=alignRepetitions(mine,expert,0,0)!;
 assert.deepEqual(syncTime(3,mine,expert,0,true,0,al),{time:5,method:'dtw'});
 assert.deepEqual(syncTime(3.01,mine,expert,0,true,0,al),{time:5,method:'hold'});
 assert.deepEqual(syncTime(4.5,mine,expert,0,true,0,al,0),{time:5,method:'hold'});
 assert.deepEqual(syncTime(.5,mine,expert,0,true,2,al),{time:1,method:'hold'});
 assert.deepEqual(syncTime(4.5,mine,expert,0,true,0,null,1),{time:1,method:'hold'},'before the selected rep holds at the expert rep start');
 assert.deepEqual(syncTime(8,mine,expert,0,true,0,null,1),{time:5,method:'hold'});
 assert.deepEqual(syncTime(4.5,mine,expert,0,false,1,al),{time:5.5,method:'time'});
 assert.deepEqual(syncTime(4.5,mine,make('squat',10,knee(dip(1,5)),[]),0,true,1),{time:5.5,method:'time'},'no expert rep keeps the offset fallback');
 assert.deepEqual(comparisonTime(3.01,mine,expert,0,true,0,al),{time:3.01,method:'time'},'comparisonTime itself is unchanged');
});

test('phaseTitle names phases per exercise in Korean',()=>{
 assert.equal(phaseTitle('squat','bottom'),'최저점');
 assert.equal(phaseTitle('bench_press','lowering'),'바 내리기');
 assert.equal(phaseTitle('deadlift','rising'),'들어 올리기');
 assert.equal(phaseTitle('deadlift','repetition'),'반복 전체');
 assert.equal(phaseTitle('squat','unknown'),'unknown');
});

test('floor-start deadlift phases keep rising, lockout, lowering order in DTW',()=>{
 const rep={start:0,end:6,phases:[{name:'rising',start:0,end:2},{name:'lockout',start:2,end:3},{name:'lowering',start:3,end:6}]};
 const other={start:0,end:9,phases:[{name:'rising',start:0,end:3},{name:'lockout',start:3,end:4},{name:'lowering',start:4,end:9}]};
 const a=make('deadlift',6,t=>({hip:t<2?90+40*t:t<3?170:170-(t-3)*80/3}),[rep]);
 const b=make('deadlift',9,t=>({hip:t<3?90+80*t/3:t<4?170:170-(t-4)*16}),[other]);
 assert.deepEqual(mergePhases(a.repetitions[0]).map(p=>p.name),['rising','lockout','lowering']);
 const alignment=alignRepetitions(a,b,0,0);
 assert.ok(alignment);assert.equal(alignment.method,'phase-dtw');
 assert.deepEqual(alignment.segments.map(s=>s.phase),['rising','lockout','lowering']);
 assert.equal(mapTimeDtw(alignment,2),3);assert.equal(mapTimeDtw(alignment,3),4);
 assert.equal(phaseTitle('deadlift','lockout'),'몸통 펴기');
});
