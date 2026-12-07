import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {HOME,lastWeek,parseRoute,routeSearch,seoulDate,shiftDate,statusGroup,toView} from '../src/components/home/route.ts';
test('statusGroup: waiting for the exerciser choice is in progress, not failed',()=>{
 assert.equal(statusGroup('needs_selection'),'active');assert.equal(statusGroup('queued'),'active');assert.equal(statusGroup('processing'),'active');
 assert.equal(statusGroup('completed'),'completed');assert.equal(statusGroup('failed'),'failed');assert.equal(statusGroup('cancelled'),'failed');
});
test('records/stats/guide/account views round-trip through the URL',()=>{
 for(const view of ['records','stats','guide','account'] as const){const r=parseRoute(`?view=${view}`);assert.deepEqual(r,{view,id:null,focus:null});assert.equal(routeSearch(r),`?view=${view}`);}
});
test('legacy ?view=history opens records and is canonicalised',()=>{
 const r=parseRoute('?view=history');assert.equal(r.view,'records');assert.equal(routeSearch(r),'?view=records');
 assert.deepEqual(parseRoute('?view=overview'),HOME);
});
test('result keeps id and compare focus; unknown views go home',()=>{
 assert.deepEqual(parseRoute('?view=result&id=abc&focus=compare'),{view:'result',id:'abc',focus:'compare'});
 assert.equal(routeSearch({view:'result',id:'abc',focus:'compare'}),'?view=result&id=abc&focus=compare');
 assert.deepEqual(parseRoute('?session=s1'),{view:'result',id:'s1',focus:null});
 assert.deepEqual(parseRoute('?view=result'),HOME);assert.deepEqual(parseRoute('?view=nope'),HOME);
});
test('toView maps component view names, aliases and unknowns',()=>{
 assert.equal(toView('history'),'records');assert.equal(toView('stats'),'stats');assert.equal(toView('account'),'account');
 assert.equal(toView('result'),'home');assert.equal(toView('whatever'),'home');
});
test('Seoul calendar dates',()=>{
 assert.equal(seoulDate(new Date('2026-10-26T15:30:00Z')),'2026-10-27');// 00:30 KST
 assert.equal(seoulDate(new Date('2026-10-26T14:59:00Z')),'2026-10-26');
 assert.equal(shiftDate('2026-03-01',-1),'2026-02-28');assert.equal(shiftDate('2026-12-31',1),'2027-01-01');
 assert.deepEqual(lastWeek(new Date('2026-10-27T03:00:00Z')),{from:'2026-10-21',to:'2026-10-27'});
});
test('records keeps a valid ?date= day; invalid or misplaced dates are dropped',()=>{
 const r=parseRoute('?view=records&date=2026-10-13');assert.deepEqual(r,{view:'records',id:null,focus:null,date:'2026-10-13'});assert.equal(routeSearch(r),'?view=records&date=2026-10-13');
 assert.deepEqual(parseRoute('?view=history&date=2026-10-13').date,'2026-10-13');
 assert.deepEqual(parseRoute('?view=records&date=2026-02-30'),{view:'records',id:null,focus:null});
 assert.deepEqual(parseRoute('?view=stats&date=2026-10-13'),{view:'stats',id:null,focus:null});
});
test('a records link with ?date= opens the calendar tab, so that day is visible (12-06: stats "기록 보기" landed on 운동 진행)',()=>{
 const records=readFileSync('src/components/records/RecordsView.tsx','utf8'),hub=readFileSync('src/components/training/TrainingHub.tsx','utf8');
 assert.match(records,/<TrainingHub .*initialTab=\{initialDate\?'calendar':'workout'\}/);
 assert.match(hub,/\[tab,setTab\]=useState<string>\(initialTab\)/);
 assert.match(hub,/initialTab='workout'/); // a plain ?view=records still starts on 운동 진행
});
