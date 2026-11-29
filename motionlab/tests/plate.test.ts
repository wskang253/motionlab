import {test} from 'node:test';
import assert from 'node:assert/strict';
import {interpolate,plateReferenceTime,plateMean,plateMedian} from '../src/lib/plate.ts';
import type {PlateRep} from '../src/lib/types.ts';
test('plate comparison matches height fractions despite different tempos',()=>{
 const a={knots:[[0,1,2,4],[0,.49,.51,1]]} as PlateRep;
 const b={knots:[[10,13,14,15],[0,.49,.51,1]]} as PlateRep;
 assert.equal(plateReferenceTime(a,b,1),13);
 assert.equal(plateReferenceTime(a,b,2),14);
 assert.equal(plateReferenceTime(a,b,4),15);
 assert.equal(plateReferenceTime(a,b,-1),10);
 assert.equal(plateReferenceTime(a,b,5),15);
});
import {plateTrackingNotice,jointFallbackNote,LOW_PLATE_TRACKING} from '../src/lib/plate.ts';
test('low plate tracking warns that repetitions may be missing, at the development-data threshold',()=>{
 assert.equal(LOW_PLATE_TRACKING,.8);
 assert.equal(plateTrackingNotice(.8),null);
 assert.equal(plateTrackingNotice(1),null);
 assert.equal(plateTrackingNotice(null),null);
 assert.equal(plateTrackingNotice(NaN),null);
 const note=plateTrackingNotice(.796);
 assert.ok(note?.includes('79%'),note??'');  // never rounds up to the threshold it is below
 assert.ok(note?.includes('적을 수 있어요'));
 assert.ok(plateTrackingNotice(0)?.includes('0%'));
});
import {fallbackCopy} from '../src/lib/plate.ts';
test('fallback banner copy: low plate tracking explains the recorded joint count, association text stays with person selection',()=>{
 const low=fallbackCopy({reason:'low_plate_tracking',tracking_ratio:.396,plate_count:2},'연결 조건을 충족했어요.');
 assert.ok(low.title.includes('영상의 39%')&&low.title.includes('관절'),low.title);
 assert.ok(low.text.includes('2회만')&&!low.text.includes('연결 조건'),low.text);
 assert.ok(fallbackCopy({reason:'low_plate_tracking',tracking_ratio:null}).title.includes('일부 구간'));
 const person=fallbackCopy({reason:'person_selection',tracking_ratio:.9},'연결하지 못했어요.');
 assert.ok(person.text.startsWith('연결하지 못했어요.'),person.text);
 const none=fallbackCopy({reason:'no_plate',tracking_ratio:0},'무시할 문구');
 assert.ok(none.title.includes('원판을 찾지 못해')&&none.text.startsWith('반복 구간을 재생해'),none.text);
 assert.ok(fallbackCopy({reason:'no_reps',tracking_ratio:.5}).title.includes('원판 반복을 찾지 못해'));
});
test('only bench press gets the extra joint-fallback warning',()=>{
 assert.ok(jointFallbackNote('bench_press')?.includes('적게 세는'));
 assert.equal(jointFallbackNote('squat'),null);
 assert.equal(jointFallbackNote('deadlift'),null);
});
test('missing speed remains missing rather than zero in statistics',()=>{
 assert.equal(plateMean([null,NaN,undefined]),null);
 assert.equal(plateMean([null,.3,.5]),.4);
 assert.equal(plateMedian([9,1,3,7]),5);
 assert.equal(interpolate([0,1,2],[0,20,30],.5),10);
});
import {mapReferenceTime,positionTime,phaseAt,velocityLoss,speedRange,findingOrder,quietLines,type PlateReportData,type PlateCard} from '../src/lib/plate.ts';
const rep=(n:number,start:number,dur=4)=>({n,start,far_in:start+1,far_out:start+2,back:start+dur,velocity_m_s:.5,knots:[[start,start+1,start+2,start+dur],[0,.49,.51,1]]}) as unknown as PlateRep;
test('team positions: midpoints come from height fractions, bottom is the pause middle',()=>{
 const r=rep(1,10);
 assert.equal(positionTime(r,'START'),10);assert.equal(positionTime(r,'FAR'),11.5);assert.equal(positionTime(r,'LOCKOUT'),14);
 assert.ok(Math.abs(positionTime(r,'MID_DOWN')-10.5)<1e-9);assert.ok(Math.abs(positionTime(r,'MID_UP')-13)<1e-9);
});
test('reference follows by height inside reps and by clock between reps',()=>{
 const mine=[rep(1,0),rep(2,10)],ref=rep(1,100,2);
 assert.equal(mapReferenceTime(mine,ref,1,true,200),101);   // my bottom-in -> reference bottom-in
 assert.equal(mapReferenceTime(mine,ref,14,true,200),102);  // lockout -> lockout
 assert.equal(mapReferenceTime(mine,ref,5,true,200),103);   // after rep 1, before midpoint: clock from reference lockout
 assert.equal(mapReferenceTime(mine,ref,9,true,200),99);    // close to rep 2: clock toward reference start
 assert.equal(mapReferenceTime(mine,ref,1,false,200,mine[0]),101);
 assert.equal(mapReferenceTime(mine,ref,-50,true,200),50);  // before rep 1: clock back from the reference start
 assert.equal(mapReferenceTime(mine,ref,-150,true,200),0); // clamped to the reference video
});
test('phase order flips for deadlift and the pause keeps a minimum width',()=>{
 const r=[rep(1,0)];
 assert.equal(phaseAt(r,.5,'squat'),'down');assert.equal(phaseAt(r,.5,'deadlift'),'up');
 assert.equal(phaseAt(r,2.03,'squat'),'pause');assert.equal(phaseAt(r,3,'squat'),'up');assert.equal(phaseAt(r,9,'squat'),'rest');
});
test('velocity loss vs fastest rep hides tiny values and keeps missing speed missing',()=>{
 const reps=[{velocity_m_s:.8},{velocity_m_s:.799},{velocity_m_s:null},{velocity_m_s:.6}] as unknown as PlateRep[];
 const loss=velocityLoss(reps);assert.equal(loss[0],null);assert.equal(loss[1],null);assert.equal(loss[2],null);assert.ok(Math.abs(loss[3]!-25)<1e-9);
 assert.deepEqual(speedRange(reps),[.6,.8]);assert.equal(speedRange([{velocity_m_s:null}] as unknown as PlateRep[]),null);
});
test('finding scene order starts at the strongest rep and quiet lines follow team order',()=>{
 assert.deepEqual(findingOrder({all:true,best:3,reps:[1,2,3]} as PlateCard),[3,1,2]);
 assert.deepEqual(findingOrder({all:false,best:3,reps:[2,3]} as PlateCard),[2,3]);
 const report={sentences:[{key:'none.vs_ref',text:'차이 없음',kind:'none',shown:true}],findings:{cards:[],extra:[{text:'A',val:'1'}],outliers:[{rep:2,t:1,text:'rep 2: X'}]}} as unknown as PlateReportData;
 assert.deepEqual(quietLines(report),['차이 없음','세트 평균으로만 보이는 차이: A (1).','다른 회차와 차이가 큰 회차 · rep 2: X.']);
 report.findings.cards=[{kind:'ref',pos:'MID_DOWN'} as PlateCard];assert.equal(quietLines(report)[0],'세트 평균으로만 보이는 차이: A (1).');
});
