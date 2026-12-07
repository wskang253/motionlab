import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {FLOW,SECTIONS} from '../src/components/guide/content.ts';
import {VIEWS} from '../src/components/home/route.ts';

test('guide sections have unique ids, real target screens and no empty parts',()=>{
 assert.equal(new Set(SECTIONS.map(s=>s.id)).size,SECTIONS.length);
 assert.ok(FLOW.length>=3);
 for(const s of SECTIONS){
  assert.ok(s.pipeline.length&&s.usage.length&&s.limits.length&&s.needs.length,s.id);
  if(s.go){assert.ok(VIEWS.includes(s.go.view),s.go.view);assert.notEqual(s.go.view,'result');}
 }
});

// Every on-screen label the guide quotes must still exist in the app's source, so a renamed button fails here instead of
// leaving the guide pointing at something that is gone. Text that exists only as an aria-label or title (icon-only buttons) is not
// visible on screen, so it does not count. Labels built at run time (speeds, counts) are listed separately.
// (AnalysisPlayer speeds; UploadPanel `{label} 선택`; ComparisonWorkspace `전문가 영상 {추가|올리기}`)
const BUILT=new Set(['0.25×','0.5×','1×','1.5×','내 운동 영상 선택','전문가 영상 선택','기준 영상 선택','전문가 영상 올리기','전문가 영상 추가']);
const files=(dir:string):string[]=>readdirSync(dir).flatMap(n=>{const p=join(dir,n);return statSync(p).isDirectory()?files(p):/\.(tsx?|css)$/.test(n)?[p]:[];});
test('quoted screen labels exist in the app source',()=>{
 const src=files('src').filter(p=>!p.includes('guide')).map(p=>readFileSync(p,'utf8').replace(/(aria-label|title)=("[^"]*"|\{[^{}]*\})/g,'')).join('\n');
 const missing=SECTIONS.flatMap(s=>s.usage.flatMap(u=>u.labels??[]).filter(l=>!BUILT.has(l)&&!src.includes(l)).map(l=>`${s.id}: ${l}`));
 assert.deepEqual(missing,[]);
});

test('public /guide header fits a phone: the search box may shrink and the name gives way (12-06, 390px overflow)',()=>{
 const css=readFileSync('src/app/landing.css','utf8');
 const block=(w:number)=>css.split(`@media (max-width:${w}px){`)[1]?.split('\n}')[0]??'';
 assert.match(block(720),/\.ug-search \{[^}]*flex:1;[^}]*min-width:0;/);
 assert.match(block(420),/\.ug-top \.lp-logo \{[^}]*font-size:0;/);
});
test('explanation copy matches the app: upload limits, live count model, timeline keys (12-06 copy review)',()=>{
 const files=['src/components/ui/helpContent.ts','src/components/guide/content.ts','src/components/landing/usage.ts','src/components/landing/tour/steps.ts','src/components/landing/LandingPage.tsx','backend/scripts/build_offline.py'];
 const text=files.map(f=>readFileSync(f,'utf8')).join('\n');
 // The offline edition converts MOV, 4K and >90MB videos with PyAV (media.py) and takes up to 300MB (uploadLimits.ts).
 assert.doesNotMatch(text,/MP4 ?· ?90MB|MP4·90MB·Full HD 이하만/);
 assert.match(readFileSync('src/lib/uploadLimits.ts','utf8'),/MAX_RAW_MB=300;/);
 for(const f of files.slice(0,5))assert.match(readFileSync(f,'utf8'),/300MB/,f);
 // Live and joint counts come from the team ST-GCN/TCN model, not rules; timeline arrows step one frame.
 assert.doesNotMatch(text,/규칙으로 센|←\/→는 0\.1초/);
 // The public web has no accounts any more; FR-OFFLINE-02 only says nothing is sent to or synced with the website.
 assert.doesNotMatch(text,/온라인 사이트.{0,40}계정/);
 assert.match(text,/웹사이트로 보내거나 동기화하지 않/);
 // Processing steps named in /guide are the ones the processing card shows, in that order.
 const shown=['영상 준비','원판 검출·추적','이동폭·템포 계산','2D 관절 추적','3D 골격 추정','결과 저장'];
 const card=readFileSync('src/components/plate/PlateProcessing.tsx','utf8');
 assert.deepEqual(shown.map(s=>card.indexOf(`'${s}'`)).every((p,i,a)=>p>=0&&(i===0||p>a[i-1])),true);
 assert.ok(readFileSync('src/components/landing/usage.ts','utf8').includes(shown.join(' → ')));
 // User decisions 12-06: no pre-ST-GCN bench figure; the landing lists the team ST-GCN/TCN; the 1-year activity grid
 // (no dummies) and the month calendar (dummies marked) are named apart.
 assert.doesNotMatch(text,/60개 중 9개/);
 assert.match(readFileSync('src/components/landing/LandingPage.tsx','utf8'),/사용 모델 ·[^<]*팀 ST-GCN\/TCN/);
 assert.doesNotMatch(text,/활동 달력/);
 assert.match(readFileSync('src/components/training/ActivityCalendar.tsx','utf8'),/최근 1년 활동/);
});
