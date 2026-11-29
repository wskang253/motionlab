import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addDays,addMonths,comparableSessions,dayAriaLabel,emptyForm,entryVolume,formatVolume,formatTracking,gridRange,groupByDate,isIsoDate,monthGrid,msUntilSeoulMidnight,seoulDate,seoulToday,summarizeDay,summarizePeriod,validateWorkoutForm,weekdayIndex,type WorkoutEntry} from '../src/lib/workouts.ts';
import type {Session} from '../src/lib/types.ts';
const entry=(o:Partial<WorkoutEntry>):WorkoutEntry=>({id:'e',date:'2026-10-27',exercise:'squat',sets:3,reps:5,weight_kg:100,duration_minutes:null,rpe:null,memo:'',session_id:null,source:'manual',metrics:null,created_at:'',updated_at:'',session:null,...o});
test('seoulToday uses Asia/Seoul (UTC+9) regardless of the machine zone',()=>{
 assert.equal(seoulToday(new Date('2026-10-26T15:30:00Z')),'2026-10-27');
 assert.equal(msUntilSeoulMidnight(new Date('2026-10-26T14:59:00Z')),60000); // 23:59 Seoul
 assert.equal(msUntilSeoulMidnight(new Date('2026-10-26T15:00:00Z')),86400000); // exactly midnight: the next one
 assert.equal(seoulToday(new Date('2026-10-26T14:59:59Z')),'2026-10-26');
 assert.equal(seoulDate('2026-12-31T16:00:00Z'),'2027-01-01');
 assert.equal(seoulDate('nope'),'');
});
test('monthGrid is a Monday-first 6x7 grid covering the month',()=>{
 const g=monthGrid(2026,10);
 assert.equal(g.length,42);
 assert.equal(g[0].date,'2026-09-28');assert.equal(weekdayIndex(g[0].date),0);
 assert.equal(g.find(d=>d.inMonth)?.date,'2026-10-01');
 assert.equal(g.filter(d=>d.inMonth).length,31);
 assert.deepEqual(gridRange(g),{from:'2026-09-28',to:'2026-11-08'});
 // A month starting on Monday starts the grid on the 1st.
 assert.equal(monthGrid(2026,6)[0].date,'2026-06-01');
 // February in a leap year.
 assert.equal(monthGrid(2028,2).filter(d=>d.inMonth).length,29);
});
test('date arithmetic crosses months and years',()=>{
 assert.equal(addDays('2026-12-31',1),'2027-01-01');
 assert.equal(addDays('2026-03-01',-1),'2026-02-28');
 assert.deepEqual(addMonths(2026,12,1),{year:2027,month:1});
 assert.deepEqual(addMonths(2026,1,-1),{year:2025,month:12});
 assert.ok(isIsoDate('2026-10-27'));assert.ok(!isIsoDate('2026-02-30'));assert.ok(!isIsoDate('20261027'));
});
test('groupByDate keeps order per day; volume treats missing weight as 0',()=>{
 const g=groupByDate([entry({id:'a'}),entry({id:'b',date:'2026-10-26'}),entry({id:'c'})]);
 assert.deepEqual(Object.keys(g).sort(),['2026-10-26','2026-10-27']);
 assert.deepEqual(g['2026-10-27'].map(e=>e.id),['a','c']);
 assert.equal(entryVolume(entry({})),1500);
 assert.equal(entryVolume(entry({weight_kg:null})),0);
});
test('day and period summaries count total reps and flag demo-only days',()=>{
 const day=summarizeDay([entry({source:'demo'}),entry({exercise:'deadlift',sets:1,reps:5,weight_kg:140,source:'demo'})]);
 assert.deepEqual(day,{entries:2,sets:4,reps:20,volume:2200,exercises:['squat','deadlift'],onlyDemo:true,hasDemo:true});
 assert.equal(summarizeDay([entry({source:'demo'}),entry({source:'auto'})]).onlyDemo,false);
 assert.equal(dayAriaLabel('2026-10-27',day,'2026-10-27'),'10월 27일 오늘, 운동 2건 (더미)');
 assert.equal(dayAriaLabel('2026-10-05',summarizeDay([])),'10월 5일, 기록 없음');
 assert.equal(dayAriaLabel('2026-10-06',summarizeDay([entry({source:'demo'}),entry({source:'auto'})])),'10월 6일, 운동 2건 (더미 포함)');
 const p=summarizePeriod([entry({}),entry({date:'2026-09-30'}),entry({id:'x',weight_kg:null})],d=>d.startsWith('2026-10'));
 assert.deepEqual(p,{days:1,sets:6,reps:30,volume:1500,demoEntries:0,entries:2});
});
test('form validation enforces API limits and blanks become null',()=>{
 const ok=validateWorkoutForm('2026-10-27',{...emptyForm('bench_press'),weight:'62.5',rpe:'8',memo:'  좋음 '});
 assert.ok(ok.ok);
 if(ok.ok)assert.deepEqual(ok.value,{date:'2026-10-27',exercise:'bench_press',sets:3,reps:5,weight_kg:62.5,rpe:8,duration_minutes:null,memo:'좋음',session_id:null});
 const bad=validateWorkoutForm('2026-13-01',{...emptyForm(),sets:'0',reps:'2.5',weight:'1001',rpe:'11',duration:'-1',memo:'x'.repeat(501)});
 assert.ok(!bad.ok);
 if(!bad.ok)assert.deepEqual(Object.keys(bad.errors).sort(),['date','duration','memo','reps','rpe','sets','weight']);
});
test('comparable sessions: completed, same exercise, not itself',()=>{
 const s=(id:string,exercise:Session['exercise'],status:Session['status'],created_at:string)=>({id,exercise,status,created_at} as Session);
 const list=[s('a','squat','completed','2026-10-01'),s('b','squat','completed','2026-10-03'),s('c','deadlift','completed','2026-10-02'),s('d','squat','failed','2026-10-04')];
 assert.deepEqual(comparableSessions(list,{id:'a',exercise:'squat'}).map(x=>x.id),['b']);
 assert.deepEqual(comparableSessions(list,null).map(x=>x.id),['b','c','a']);
});
test('formatters',()=>{
 assert.equal(formatVolume(12345),'12,345kg');
 assert.equal(formatVolume(12345,true),'12.3t');
 assert.equal(formatVolume(0),'0kg');
 assert.equal(formatTracking(.923),'92%');
 assert.equal(formatTracking(null),'—');
});
