import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS} from '../src/app/api/[...path]/route.ts';
import {COMPARE_ROWS,DEMO_BONES,DEMO_EXERCISES,DEMO_LOG,EXERCISE_IDS,clipDuration,demoPose,exampleReps,findings,frameAt,githubProjectUrl,locate,parseOverlay,positionTime,progressTime,realCompareRows,scaledRom,summary,volumeOf,weeklySeries} from '../src/lib/demo.ts';

test('retired public API returns 410 for every method without contacting an analysis server',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async()=>{throw new Error('Public API must not forward requests');};
 try{for(const handler of [GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS]){
  const response=handler();assert.equal(response.status,410);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal((await response.json()).code,'OFFLINE_APP_REQUIRED');
 }}finally{globalThis.fetch=original;}
});

test('example reps are ordered, fit in the clip and slow down toward the end of the set',()=>{
 for(const exercise of EXERCISE_IDS){
  const reps=exampleReps(exercise),duration=clipDuration(reps);
  assert.equal(reps.length,5);
  let previous=0;
  for(const r of reps){
   assert.ok(previous<=r.start&&r.start<r.bottom&&r.bottom<=r.turn&&r.turn<r.end,`${exercise} rep ${r.n} times`);
   assert.ok(r.end<duration);previous=r.end;
   assert.equal(r.speed,Math.round(r.rom/100/r.up*100)/100);
  }
  const s=summary(reps);
  assert.equal(s.count,5);assert.ok(s.loss>0,'last rep slower than the first');
  for(const t of [0,25,50,75,100])assert.ok(demoPose(exercise,t).flat().every(Number.isFinite));
  for(const [a,b] of DEMO_BONES){assert.ok(demoPose(exercise,50)[a]);assert.ok(demoPose(exercise,50)[b]);}
 }
});

test('locate, positions and progressTime agree on one rep',()=>{
 const reps=exampleReps('squat'),r=reps[2];
 assert.deepEqual(locate(reps,r.start+.01).index,2);
 assert.equal(locate(reps,r.start+.01).phase,'down');
 assert.equal(locate(reps,(r.bottom+r.turn)/2).phase,'pause');
 assert.equal(locate(reps,r.end-.01).phase,'up');
 assert.equal(locate(reps,reps[0].start-.5).phase,'rest');
 assert.equal(positionTime(r,0),r.start);assert.equal(positionTime(r,4),r.end);
 for(const p of [0,10,50,90,100]){const t=progressTime(r,p);assert.ok(Math.abs(locate(reps,Math.min(t,r.end-.001)).progress-p)<1.5,`progress ${p}`);}
});

test('a wrong plate diameter scales distance by the same ratio',()=>{
 assert.equal(scaledRom(54,450,450),54);
 assert.equal(scaledRom(54,450,400),48);
 assert.equal(scaledRom(54,450,500),60);
});

test('stats weeks match the records log and compare rows cover 5 positions',()=>{
 const w=weeklySeries();
 assert.equal(w.volume.length,12);assert.equal(w.rm.length,12);assert.equal(w.days.length,12);
 assert.equal(w.volume.slice(-4).reduce((a,b)=>a+b,0),DEMO_LOG.reduce((a,e)=>a+volumeOf(e),0));
 assert.equal(w.days.slice(-4).reduce((a,b)=>a+b,0),new Set(DEMO_LOG.map(e=>e.day)).size);
 for(const exercise of EXERCISE_IDS){
  for(const row of COMPARE_ROWS[exercise]){assert.equal(row.me.length,5);assert.equal(row.ref.length,5);}
  assert.equal(DEMO_EXERCISES[exercise].positions.length,5);
  const cards=findings(exercise,exampleReps(exercise));
  for(const c of cards){assert.ok(c.rep>=0&&c.rep<5);assert.ok(c.position>=0&&c.position<5);}
 }
});

test('overlay files are accepted only when well formed',()=>{
 const good={source:'motionlab-offline-export',exercise:'squat',width:1920,height:1080,duration:12,plate_mm:450,load_kg:100,
  frames:[[0,[]],[0.5,[]],[1,[]]],plate:[[0,.5,.5]],reps:[{n:1,start:1,bottom:2,turn:2.2,end:3.2,rom:50,down:1,pause:.2,up:1,speed:.5}]};
 assert.ok(parseOverlay(good));
 assert.equal(parseOverlay({...good,exercise:'curl'}),null);
 assert.equal(parseOverlay({...good,reps:[]}),null);
 assert.equal(parseOverlay({...good,reps:[{n:1}]}),null);
 assert.equal(parseOverlay(null),null);
 assert.equal(parseOverlay('x'),null);
 assert.equal(frameAt(good.frames as [number,number[][]][],.7)?.[0],.5);
 assert.equal(frameAt(good.frames as [number,number[][]][],.8)?.[0],1);
 assert.equal(frameAt([],.8),null);
});

test('GitHub destination accepts only explicit HTTPS project URLs',()=>{
 assert.equal(githubProjectUrl(undefined),null);
 assert.equal(githubProjectUrl('https://github.com/team/motionlab'),'https://github.com/team/motionlab');
 for(const value of ['javascript:alert(1)','https://github.com.evil.test/a/b','https://github.com/a','https://github.com/a/b?token=x','https://user:pass@github.com/a/b'])assert.equal(githubProjectUrl(value),null);
});


test('actual observations keep faster endpoints and changing ROM honest',()=>{
 const reps=exampleReps('squat').slice(0,2).map((r,i)=>({...r,speed:i?.6:.4,rom:i?75:30}));
 const cards=findings('squat',reps);
 assert.match(cards[0].text,/50% 빨라요/);
 assert.doesNotMatch(cards.map(c=>c.title+c.text).join(' '),/점점 느려|고르게 유지|-50% 느려/);
 assert.match(cards[2].text,/30~75cm/);
});
test('real height knots map both playback and selected positions',()=>{
 const rep={...exampleReps('squat')[0],start:1,bottom:4,turn:4.2,end:6,knots:[[1,2,3,4,4.2,5,6],[0,.1,.4,.49,.51,.85,1]] as [number[],number[]]};
 assert.equal(progressTime(rep,10),2);
 assert.equal(locate([rep],3).progress,40);
 assert.equal(positionTime(rep,1),progressTime(rep,24.5));
 assert.equal(frameAt([[0,[]],[2,[]]],1),null,'long tracking gaps stay unavailable');
});
test('invalid actual artifacts cannot claim real data or break overlay rendering',()=>{
 const good={source:'motionlab-offline-export',exercise:'squat',width:1280,height:720,duration:12,plate_mm:450,load_kg:null,
  frames:[[0,[]]],plate:[],reps:[{n:1,start:1,bottom:2,turn:2.2,end:3.2,rom:50,down:1,pause:.2,up:1,speed:.5}]};
 for(const bad of [{...good,source:'example'},{...good,width:0},{...good,duration:-3},{...good,frames:[null]},{...good,plate:[null]},
  {...good,reps:[{...good.reps[0],bottom:4}]},{...good,reps:[{...good.reps[0],knots:[[1,2],[.5,.2]]}]}])assert.equal(parseOverlay(bad),null);
 assert.ok(parseOverlay(good));
 const parsed=parseOverlay(good)!;
 const rows=realCompareRows(parsed,parsed,parsed.reps[0],parsed.reps[0]);
 assert.ok(rows[0].me.every(v=>v===null),'missing poses never become angles');
});
