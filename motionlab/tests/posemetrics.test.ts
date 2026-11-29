import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FOOT_EDGES,FOOT_INDEX,UNSUPPORTED,angleAt,angleMarks,bestSide,closeness,formatMetric,frameMetrics,fromVertical,hasFeet,lineMarks,missingFootMetrics,pointsOf,tilt,viewOf,withFeet} from '../src/lib/posemetrics.ts';

const near=(a:number|null|undefined,b:number,eps=.5)=>{assert.ok(a!==null&&a!==undefined,'value missing');assert.ok(Math.abs(a-b)<=eps,`${a} ≉ ${b}`);};
/** COCO17 keypoints from a name→[x,y] map (normalised), everything else invisible. */
function pose(points:Record<number,[number,number]>,conf=.9){
 return Array.from({length:17},(_,i)=>points[i]?[points[i][0],points[i][1],conf]:[0,0,0]);
}
// Side view, facing right, squat bottom: thigh horizontal, shin vertical → knee 90°, torso 45° forward.
const sideSquat=pose({3:[.62,.22],5:[.6,.3],7:[.65,.4],9:[.7,.45],11:[.4,.5],13:[.5,.5],15:[.5,.6]});
// Front view standing: shoulders .2 wide, ankles .3 wide, wrists .4 wide.
const front=pose({0:[.5,.15],3:[.47,.17],4:[.53,.17],5:[.4,.25],6:[.6,.25],7:[.35,.35],8:[.65,.35],9:[.3,.45],10:[.7,.45],11:[.45,.5],12:[.55,.5],13:[.42,.65],14:[.58,.65],15:[.35,.8],16:[.65,.8]});
const D=180/Math.PI;
/** The six foot points (foot_keypoints order) from a combined-index (17–22) → [x,y] or [x,y,conf] map, the rest invisible. */
function feet(points:Record<number,number[]>,conf=.9){
 return Array.from({length:6},(_,i)=>{const p=points[17+i];return p?[p[0],p[1],p[2]??conf]:[0,0,0];});
}
// Left foot flat under the side squat (facing right, ankle at .5,.6): heel behind the ankle, big toe .1 ahead and .05 below it.
const flatFoot:Record<number,number[]>={17:[.6,.65],19:[.59,.66],21:[.47,.65]};
const sideSquatFeet=withFeet({keypoints:sideSquat,foot_keypoints:feet(flatFoot)})!;
// Front view: toes point at the camera, heels just above them.
const frontFeet=withFeet({keypoints:front,foot_keypoints:feet({17:[.34,.86],18:[.66,.86],19:[.31,.85],20:[.69,.85],21:[.36,.82],22:[.64,.82]})})!;

test('basic geometry', ()=>{
 near(angleAt([1,0],[0,0],[0,1]),90);
 near(angleAt([1,0],[0,0],[-1,0]),180);
 assert.equal(angleAt([0,0],[0,0],[1,1]),null);
 near(fromVertical([0,1],[0,0]),0);
 near(fromVertical([0,1],[1,0]),45);
 near(fromVertical([0,1],[-1,0]),45);
 near(tilt([0,0],[1,1]),45);near(tilt([1,1],[0,0]),45);
});

test('aspect ratio scales x so angles match the screen', ()=>{
 // Normalised 45° in a square becomes atan(1/2) from vertical when the frame is half as wide as tall.
 const pts=pointsOf([[0,1,.9],[.1,.9,.9]],.5);
 near(fromVertical(pts[0]!,pts[1]!),Math.atan(.5)*180/Math.PI);
 assert.deepEqual(pointsOf([[.5,.5,.1]],1),[null]);
});

test('side squat: knee, hip and torso lean', ()=>{
 assert.equal(viewOf(pointsOf(sideSquat,1)),'side');
 assert.equal(bestSide(sideSquat,'knee'),'left');
 const {view,metrics}=frameMetrics(sideSquat,1,'squat');
 assert.equal(view,'side');
 assert.equal(metrics[0].key,'knee','primary joint first');
 near(metrics.find(m=>m.key==='knee')?.value,90);
 near(metrics.find(m=>m.key==='hip')?.value,45); // shoulder–hip–knee: torso 45° up-right, thigh horizontal
 near(metrics.find(m=>m.key==='torso_lean')?.value,45);
 near(metrics.find(m=>m.key==='knee_align')?.value,0);
 assert.ok(!metrics.some(m=>m.key==='foot_width'),'front-only metrics hidden in side view');
});

test('front view widths and left–right differences', ()=>{
 const {view,metrics}=frameMetrics(front,1,'squat'),get=(k:string)=>metrics.find(m=>m.key===k)?.value;
 assert.equal(view,'front');
 near(get('foot_width'),1.5,.01);
 near(get('hand_width'),2,.01);
 near(get('shoulder_height_diff'),0);
 near(get('hand_height_diff'),0);
 near(get('foot_x_asymmetry'),0);
 near(get('knee_align'),.16/.3,.01);
 near(get('elbow_angle_avg'),180,.5);
 assert.ok((get('wrist_shoulder_y_diff')??0)>0,'wrists below shoulders');
});

test('overlay marks: one side in side view, both in front view, primary flagged', ()=>{
 const side=angleMarks(sideSquat,1,'squat');
 assert.deepEqual(side.map(m=>`${m.joint}:${m.side}:${m.primary}`),['knee:left:true','hip:left:false']);
 const both=angleMarks(front,1,'squat');
 assert.equal(both.filter(m=>m.joint==='knee').length,2);
 assert.deepEqual(angleMarks(front,1,'bench_press').map(m=>m.joint).filter((v,i,a)=>a.indexOf(v)===i),['elbow','shoulder']);
 assert.deepEqual(angleMarks([],1,'squat'),[]);
 near(lineMarks(sideSquat,1).find(l=>l.key==='torso_lean')?.value,45);
});

test('missing joints produce no values instead of guesses', ()=>{
 const sparse=pose({5:[.5,.3],11:[.4,.5]});
 const {metrics}=frameMetrics(sparse,1,'squat');
 assert.ok(!metrics.some(m=>m.key==='knee'));
 assert.equal(frameMetrics(undefined,1,'squat').metrics.length,0);
 const low=pose({11:[.4,.5],13:[.5,.5],15:[.5,.6]},.2);
 assert.equal(angleMarks(low,1,'squat').length,0);
});

test('comparison hint and formatting', ()=>{
 assert.equal(closeness('°',90,99),'similar');
 assert.equal(closeness('°',90,101),'different');
 assert.equal(closeness('×',1,1.2),'different');
 assert.equal(formatMetric({value:1.234,unit:'×'}),'1.23×');
 assert.equal(formatMetric({value:89.6,unit:'°'}),'90°');
});

test('lean lines are side-view only; front view reports left–right torso tilt instead', ()=>{
 assert.deepEqual(lineMarks(front,1),[]);
 const {metrics}=frameMetrics(front,1,'squat'),keys=metrics.map(m=>m.key);
 for(const k of ['torso_lean','neck_lean','head_hip_line'])assert.ok(!keys.includes(k as never),`${k} hidden in front view`);
 near(metrics.find(m=>m.key==='torso_side_tilt')?.value,0);
 const side=frameMetrics(sideSquat,1,'squat').metrics.map(m=>m.key);
 assert.ok(side.includes('torso_lean')&&side.includes('neck_lean')&&side.includes('head_hip_line'));
 assert.ok(!side.includes('torso_side_tilt'));
});

test('withFeet appends the six foot points only to a complete COCO17 pose', ()=>{
 const foot=feet(flatFoot),combined=withFeet({keypoints:sideSquat,foot_keypoints:foot})!;
 assert.equal(combined.length,23);
 assert.deepEqual(combined.slice(0,17),sideSquat);
 assert.deepEqual(combined[FOOT_INDEX.lBigToe],[.6,.65,.9]);
 assert.deepEqual(combined[FOOT_INDEX.lHeel],[.47,.65,.9]);
 assert.equal(withFeet({keypoints:sideSquat,foot_keypoints:[]}),sideSquat,'foot model, no pose found');
 assert.equal(withFeet({keypoints:sideSquat}),sideSquat,'older COCO17-only analysis');
 assert.deepEqual(withFeet({keypoints:[],foot_keypoints:foot}),[]);
 assert.equal(withFeet(null),undefined);
 assert.ok(hasFeet(combined)&&!hasFeet(sideSquat)&&!hasFeet(undefined));
 assert.ok(FOOT_EDGES.every(e=>e.every(i=>i>=15&&i<23)),'foot bones join ankles and foot points only');
});

test('missing foot points are listed, not guessed', ()=>{
 assert.deepEqual(missingFootMetrics(sideSquat),['발목 각도','발 앞뒤 차이','발바닥 기울기']);
 assert.deepEqual(missingFootMetrics(undefined),UNSUPPORTED);
 assert.deepEqual(missingFootMetrics(sideSquatFeet),[]);
 // Foot points present but not confidently tracked: no ankle or foot values either.
 const faint=frameMetrics(withFeet({keypoints:sideSquat,foot_keypoints:feet(flatFoot,.2)}),1,'squat').metrics.map(m=>m.key);
 for(const k of ['ankle','foot_flatness','foot_foreaft_asymmetry'])assert.ok(!faint.includes(k as never),`${k} hidden for low-confidence feet`);
 assert.ok(!angleMarks(withFeet({keypoints:sideSquat,foot_keypoints:feet(flatFoot,.2)}),1,'squat').some(m=>m.joint==='ankle'));
});

test('ankle angle: knee–ankle–big toe, side view with foot points only', ()=>{
 const {view,metrics}=frameMetrics(sideSquatFeet,1,'squat'),ankle=metrics.find(m=>m.key==='ankle');
 assert.equal(view,'side');
 // Shin vertical (knee straight above the ankle), big toe .1 ahead and .05 below the ankle: 90° + atan(.05/.1) ≈ 116.57°.
 near(ankle?.value,90+Math.atan(.5)*D,1e-6);
 assert.equal(ankle?.label,'발목 각도');
 assert.equal(ankle?.hint,'왼쪽 · 무릎-발목-엄지발가락 안쪽 각도');
 assert.deepEqual(metrics.filter(m=>m.group==='joint').map(m=>m.key),['knee','hip','elbow','shoulder','ankle','torso_lean'],'after the body joints, primary first');
 near(metrics.find(m=>m.key==='knee')?.value,90);
 assert.ok(!frameMetrics(sideSquat,1,'squat').metrics.some(m=>m.key==='ankle'),'no foot points');
 const fr=frameMetrics(frontFeet,1,'squat');
 assert.equal(fr.view,'front');
 for(const k of ['ankle','foot_flatness','foot_foreaft_asymmetry'])assert.ok(!fr.metrics.some(m=>m.key===k),`${k} hidden in front view`);
});

test('ankle arcs: squat side view with feet, never from the front', ()=>{
 const marks=angleMarks(sideSquatFeet,1,'squat');
 assert.deepEqual(marks.map(m=>`${m.joint}:${m.side}:${m.primary}`),['knee:left:true','hip:left:false','ankle:left:false']);
 near(marks.find(m=>m.joint==='ankle')?.value,90+Math.atan(.5)*D,1e-6);
 const fr=angleMarks(frontFeet,1,'squat');
 assert.ok(!fr.some(m=>m.joint==='ankle'),'front view');
 assert.equal(fr.filter(m=>m.joint==='knee').length,2);
 assert.ok(!angleMarks(sideSquat,1,'squat').some(m=>m.joint==='ankle'),'17 points only');
});

test('sole tilt: flat foot ≈ 0°, raised heel positive, measured on the better-tracked foot', ()=>{
 const get=(k:number[][]|undefined,aspect=1)=>frameMetrics(k,aspect,'squat').metrics.find(m=>m.key==='foot_flatness');
 near(get(sideSquatFeet)?.value,0,1e-9);
 const raised=withFeet({keypoints:sideSquat,foot_keypoints:feet({17:[.6,.65],21:[.47,.62]})});
 near(get(raised)?.value,Math.atan(3/13)*D,1e-6); // heel .03 above the toe over .13: +12.99°
 near(get(raised,2)?.value,Math.atan(3/26)*D,1e-6); // frame twice as wide: the same lift over a longer sole, +6.58°
 assert.equal(get(raised)?.label,'발바닥 기울기');assert.equal(get(raised)?.unit,'°');assert.equal(get(raised)?.group,'foot');
 // Left foot flat but less confident; right heel .02 up over .12: the right foot is measured (+9.46°).
 const both=withFeet({keypoints:sideSquat,foot_keypoints:feet({17:[.6,.65,.5],21:[.48,.65,.5],18:[.66,.64],22:[.54,.62]})});
 near(get(both)?.value,Math.atan(1/6)*D,1e-6);
});

test('fore–aft foot offset: foot centres apart ÷ mean foot length, both feet needed', ()=>{
 const get=(f:Record<number,number[]>)=>frameMetrics(withFeet({keypoints:sideSquat,foot_keypoints:feet(f)}),1,'squat').metrics.find(m=>m.key==='foot_foreaft_asymmetry');
 // Left foot .10 long centred at x .55, right foot .12 long centred at x .60: .05 ÷ .11 ≈ 45%.
 const staggered={17:[.6,.65],21:[.5,.65],18:[.66,.64],22:[.54,.64]};
 near(get(staggered)?.value,.05/.11*100,1e-6);
 assert.equal(get(staggered)?.unit,'%');
 near(get({17:[.6,.65],21:[.5,.65],18:[.6,.64],22:[.5,.64]})?.value,0,1e-9);
 assert.equal(get(flatFoot),undefined,'one foot only');
 const keys=frameMetrics(withFeet({keypoints:sideSquat,foot_keypoints:feet(staggered)}),1,'squat').metrics.filter(m=>m.group==='foot').map(m=>m.key);
 assert.deepEqual(keys,['knee_align','foot_flatness','foot_foreaft_asymmetry']);
});
