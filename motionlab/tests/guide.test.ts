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
