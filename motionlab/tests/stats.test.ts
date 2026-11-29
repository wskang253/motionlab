import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addDays,bestE1rm,bestWeight,dailyFromEntries,dailySeries,defaultPeriod,entrySummary,epley,filterEntries,recentEntries,strengthByPeriod,weekVolume,exerciseShare,heatmap,heatmapWeeks,rangeFor,strengthSeries,strengthSummary,trendSeries,trendSummary,weekStart,weeklySummary,weeklyVolumeByExercise,type StatEntry} from '../src/lib/stats.ts';
const e=(date:string,exercise:string,sets:number,reps:number,weight_kg:number|null,source='manual'):StatEntry=>({date,exercise,sets,reps,weight_kg,source});
test('date helpers are Monday-first and cross month/year boundaries',()=>{
 assert.equal(weekStart('2026-10-27'),'2026-10-26');
 assert.equal(weekStart('2026-11-01'),'2026-10-26');
 assert.equal(weekStart('2026-10-26'),'2026-10-26');
 assert.equal(addDays('2026-12-31',1),'2027-01-01');
 assert.equal(addDays('2024-03-01',-1),'2024-02-29');
});
test('ranges are inclusive and capped at 400 days',()=>{
 assert.deepEqual(rangeFor('4w','2026-10-27'),{from:'2026-09-30',to:'2026-10-27',days:28});
 assert.equal(rangeFor('12w','2026-10-27').days,84);
 assert.deepEqual(rangeFor('year','2026-10-27'),{from:'2026-01-01',to:'2026-10-27',days:300});
 assert.equal(rangeFor('all','2026-10-27').days,400);
 assert.equal(rangeFor('year','2026-01-01').days,1);
});
test('weekly volume stacks per exercise, keeps empty weeks and treats missing weight as 0',()=>{
 const rows=weeklyVolumeByExercise([e('2026-10-05','squat',3,5,100),e('2026-10-07','bench_press',3,8,60),e('2026-10-08','squat',2,10,null),e('2026-10-21','deadlift',1,5,140),e('2026-09-01','squat',5,5,100)],'2026-10-01','2026-10-27');
 assert.deepEqual(rows.map(r=>r.week_start),['2026-09-28','2026-10-05','2026-10-12','2026-10-19','2026-10-26']);
 assert.equal(rows[1].squat,1500);assert.equal(rows[1].bench_press,1440);assert.equal(rows[1].total,2940);
 assert.equal(rows[2].total,0);assert.equal(rows[3].deadlift,700);
 assert.match(weeklySummary(rows),/5주 중 2주/);
});
test('daily series fills rest days with zero',()=>{
 const rows=dailySeries([{date:'2026-10-02',sets:3,reps:15,volume_kg:1500,exercises:['squat'],entries:1}],'2026-10-01','2026-10-03');
 assert.deepEqual(rows.map(r=>r.reps),[0,15,0]);assert.equal(rows[1].label,'10.2');
});
test('strength series takes the heaviest set and the best Epley estimate per day',()=>{
 assert.equal(epley(100,5),100*(1+5/30));
 const rows=strengthSeries([e('2026-10-01','squat',3,5,100),e('2026-10-01','squat',1,1,110),e('2026-10-03','squat',3,5,105,'demo'),e('2026-10-03','bench_press',3,5,80),e('2026-10-04','squat',3,5,null)],'squat');
 assert.equal(rows.length,2);
 assert.equal(rows[0].best,110);assert.equal(rows[0].e1rm,116.7);assert.equal(rows[0].demo,false);
 assert.equal(rows[1].demo,true);
 assert.match(strengthSummary(rows,'squat'),/116\.7kg에서 122\.5kg으로 5\.8kg 올랐어요/);
 // A day with both: the heavier dummy set does not become the real best, and the point stays real.
 const mixed=strengthSeries([e('2026-10-05','squat',3,5,100,'auto'),e('2026-10-05','squat',3,5,140,'demo')],'squat');
 assert.deepEqual(mixed.map(r=>[r.best,r.demo,r.demoExcluded]),[[100,false,1]]);
 assert.match(strengthSummary([],'deadlift'),/데드리프트에 무게가 기록된 날이 없어요/);
});
test('trend series averages per day and only flags all-dummy days',()=>{
 const rows=trendSeries([
  {date:'2026-10-02',exercise:'squat',avg_rep_seconds:2,min_angle:90,tracking:.9,source:'auto'},
  {date:'2026-10-02',exercise:'squat',avg_rep_seconds:3,min_angle:100,tracking:.8,source:'demo'},
  {date:'2026-10-01',exercise:'squat',avg_rep_seconds:2.4,min_angle:null,tracking:null,source:'demo'},
  {date:'2026-10-03',exercise:'squat',avg_rep_seconds:null,min_angle:null,tracking:.5,source:'auto'},
  {date:'2026-10-02',exercise:'deadlift',avg_rep_seconds:4,min_angle:80,tracking:.9,source:'auto'}],'squat');
 assert.deepEqual(rows.map(r=>r.date),['2026-10-01','2026-10-02']);
 // Mixed day: only the real analysis is averaged; the dummy value is left out (never shown as a real analysis).
 assert.equal(rows[1].tempo,2);assert.equal(rows[1].angle,90);assert.equal(rows[1].tracking,.9);assert.equal(rows[1].demo,false);
 assert.equal(rows[1].count,1);assert.equal(rows[1].demoExcluded,1);
 assert.equal(rows[0].demo,true);assert.equal(rows[0].angle,null);
 assert.match(trendSummary(rows,'tempo','squat'),/2일 기록.*1일은 더미/);
 assert.match(trendSummary(rows,'angle','squat'),/1일 기록/);
});
test('heatmap ends with the current week, marks future and out-of-range days and quartile levels',()=>{
 const daily=[1,2,3,4,8].map((sets,i)=>({date:addDays('2026-10-19',i),sets,reps:sets*5,volume_kg:0,exercises:['squat'],entries:1}));
 const h=heatmap(daily,'2026-10-27',2);
 assert.equal(h.weeks.length,2);assert.equal(h.weeks[0].start,'2026-10-19');assert.equal(h.weeks[1].start,'2026-10-26');
 assert.deepEqual(h.weeks[0].days.slice(0,5).map(d=>d.level),[1,1,2,3,4]);
 assert.equal(h.weeks[1].days[1].outside,false);assert.equal(h.weeks[1].days[2].outside,true);assert.equal(heatmap(daily,'2026-10-27',2,'2026-10-21').weeks[0].days[0].outside,true);
 assert.equal(h.active,5);assert.deepEqual(h.months,[{col:1,label:'11월'}]);assert.deepEqual(heatmap(daily,'2026-10-27',8).months.map(m=>m.label),['9월','10월','11월']);
 assert.equal(heatmapWeeks('2026-09-30','2026-10-27'),5);assert.equal(heatmapWeeks('2025-09-23','2026-10-27'),53);
});
test('exercise share keeps fixed exercise order and drops empty exercises',()=>{
 const rows=exerciseShare([{exercise:'deadlift',days:2,sets:6,reps:30,volume_kg:0,best_weight_kg:null,est_1rm_kg:null},{exercise:'squat',days:4,sets:12,reps:60,volume_kg:0,best_weight_kg:null,est_1rm_kg:null},{exercise:'bench_press',days:0,sets:0,reps:0,volume_kg:0,best_weight_kg:null,est_1rm_kg:null}]);
 assert.deepEqual(rows.map(r=>[r.exercise,r.share]),[['squat',66.7],['deadlift',33.3]]);
});

test('0-rep entries never become a 1RM point, and the summary names the highest estimate from the plotted rows',()=>{
 const rows=strengthSeries([e('2026-10-01','squat',1,0,150),e('2026-10-02','squat',3,5,100)],'squat');
 assert.deepEqual(rows.map(r=>r.date),['2026-10-02']);
 assert.match(strengthSummary(rows,'squat'),/가장 높은 추정 1RM은 116\.7kg이에요/);
 const demoOnly=strengthSeries([e('2026-10-03','squat',3,5,150,'demo')],'squat');
 assert.match(strengthSummary(demoOnly,'squat'),/175kg\(더미\)이에요\. 1개 점 중 1개는 더미 데이터예요/);
});
test('strength by week/month keeps the best real value per period; dummy-only periods stay dummy',()=>{
 const daily=strengthSeries([e('2026-10-05','squat',3,5,100),e('2026-10-07','squat',3,5,110,'demo'),e('2026-10-08','squat',1,3,105),e('2026-10-13','squat',3,5,120,'demo'),e('2026-11-02','squat',3,5,115)],'squat');
 const weeks=strengthByPeriod(daily,'week');
 assert.deepEqual(weeks.map(w=>[w.date,w.best,w.demo]),[['2026-10-05',105,false],['2026-10-12',120,true],['2026-11-02',115,false]]);
 assert.equal(weeks[0].demoExcluded,1);
 const months=strengthByPeriod(daily,'month');
 assert.deepEqual(months.map(m=>[m.date,m.label,m.best]),[['2026-10-01','10월',105],['2026-11-01','11월',115]]);
 assert.equal(strengthByPeriod(daily,'day'),daily);
 assert.equal(defaultPeriod('12w'),'day');assert.equal(defaultPeriod('year'),'week');
});
test('best estimated 1RM uses real entries when present, else marks a dummy value; none without weight and reps',()=>{
 assert.deepEqual(bestE1rm([e('2026-10-01','bench_press',3,5,80),e('2026-10-02','bench_press',1,1,120,'demo'),e('2026-10-03','bench_press',3,0,90)],'bench_press'),{value:93.3,date:'2026-10-01',weight:80,reps:5,demo:false});
 assert.equal(bestE1rm([e('2026-10-02','bench_press',1,1,120,'demo')],'bench_press')!.demo,true);
 assert.equal(bestE1rm([e('2026-10-02','squat',3,5,null)],'squat'),null);
});
test('this week volume runs Monday to today; last week only when it is inside the fetched range',()=>{
 const list=[e('2026-10-26','squat',3,5,100),e('2026-10-29','squat',1,5,100),e('2026-10-30','squat',1,5,100),e('2026-10-20','squat',2,5,100),e('2026-10-23','squat',2,5,100)];
 assert.deepEqual(weekVolume(list,'2026-10-29','2026-10-01'),{start:'2026-10-26',clipped:false,thisWeek:2000,lastWeek:1000});
 assert.equal(weekVolume(list,'2026-10-29','2026-10-25').lastWeek,null);
 // 'year' range in early January: the week began before the range, so the sum starts at the range start and says so
 assert.deepEqual(weekVolume([e('2026-12-29','squat',1,5,100),e('2027-01-02','squat',1,5,100)],'2027-01-02','2027-01-01'),{start:'2027-01-01',clipped:true,thisWeek:500,lastWeek:null});
});
test('one-exercise filter recomputes daily rows and summary from entries',()=>{
 const list=[e('2026-10-01','squat',3,5,100),e('2026-10-01','bench_press',3,8,60),{...e('2026-10-02','squat',2,5,null,'auto'),session_id:'s1'},{...e('2026-10-03','squat',1,5,null),session_id:'s1'}];
 const squat=filterEntries(list,'squat');
 assert.equal(filterEntries(list,'all'),list);
 assert.deepEqual(dailyFromEntries(squat).slice(0,2),[{date:'2026-10-01',sets:3,reps:15,volume_kg:1500,exercises:['squat'],entries:1},{date:'2026-10-02',sets:2,reps:10,volume_kg:0,exercises:['squat'],entries:1}]);
 // analysed videos = distinct linked sessions of any source, like the server's compute_stats
 assert.deepEqual(entrySummary(squat),{days:3,sets:6,reps:30,volume_kg:1500,analyzed:1});
});
test('recent entries are newest first by date then last update',()=>{
 const r=recentEntries([{date:'2026-10-01',updated_at:'b'},{date:'2026-10-03',updated_at:'a'},{date:'2026-10-03',updated_at:'c'}],2);
 assert.deepEqual(r,[{date:'2026-10-03',updated_at:'c'},{date:'2026-10-03',updated_at:'a'}]);
});

test('heaviest weight follows the 1RM rule (weight and reps, real first) and month labels carry the year across years',()=>{
 assert.deepEqual(bestWeight([e('2026-10-01','squat',1,0,200),e('2026-10-02','squat',3,5,100),e('2026-10-03','squat',1,3,180,'demo')],'squat'),{value:100,demo:false});
 assert.deepEqual(bestWeight([e('2026-10-03','squat',1,3,180,'demo')],'squat'),{value:180,demo:true});
 const rows=strengthSeries([e('2025-12-10','squat',3,5,100),e('2026-01-05','squat',3,5,105)],'squat');
 assert.deepEqual(strengthByPeriod(rows,'month').map(r=>r.label),['25.12월','26.1월']);
 assert.deepEqual(strengthByPeriod(rows,'week').map(r=>r.label),['12.8','1.5']);
 // A heavier dummy-only day stays a plotted point; the caption marks it instead of passing it off as a real lift.
 const mixed=strengthSeries([e('2026-10-10','squat',3,5,97.5,'demo'),e('2026-10-20','squat',3,5,70)],'squat');
 assert.match(strengthSummary(mixed,'squat'),/최고 무게는 97\.5kg\(2026년 10월 10일, 더미\)/);
 assert.match(strengthSummary(strengthByPeriod(rows,'month'),'squat',r=>`${r.date.slice(0,7)}`),/105kg\(2026-01\)/);
});
test('heatmap marks days after today as future',()=>{
 const h=heatmap([],'2026-10-28',1);
 assert.deepEqual(h.weeks[0].days.map(d=>!!d.future),[false,false,false,true,true,true,true]);
});
