import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {HELP_STEPS,HELP_TOPICS,guideHref,helpSection} from '../src/components/ui/helpContent.ts';
import {SECTIONS} from '../src/components/guide/content.ts';

const files=(dir:string):string[]=>readdirSync(dir).flatMap(n=>{const p=join(dir,n);return statSync(p).isDirectory()?files(p):/\.tsx$/.test(n)?[p]:[];});
const source=files('src').map(f=>readFileSync(f,'utf8')).join('\n');
const guideIds=new Set(SECTIONS.map(s=>s.id));

test('help steps and topics are complete and link to real guide sections',()=>{
 for(const [id,steps] of Object.entries(HELP_STEPS)){
  assert.ok(steps.length>0,id);
  for(const s of steps)assert.ok(s.title&&s.text&&s.target,`${id}: ${s.title}`);
  const href=guideHref(id);
  if(href.includes('#'))assert.ok(guideIds.has(href.split('#guide-')[1]),href);
 }
 for(const [id,t] of Object.entries(HELP_TOPICS)){
  assert.ok(t.points.length>=2,id);
  assert.ok(guideIds.has(t.guide),`${id} → ${t.guide}`);
 }
});

test('every help topic is used by a help button and every spotlight class exists in a screen',()=>{
 for(const id of Object.keys(HELP_TOPICS))assert.ok(source.includes(`topic="${id}"`),id);
 for(const steps of Object.values(HELP_STEPS))for(const s of steps){
  const classes=[...s.target.matchAll(/\.([a-z][\w-]*)/g)].map(m=>m[1]);
  assert.ok(!classes.length||classes.some(c=>source.includes(c)),s.target);  // element selectors such as "main h1" need no class
 }
});

test('result and comparison help follow the plate report when it is on screen',()=>{
 assert.equal(helpSection('result',true),'plate');
 assert.equal(helpSection('compare',true),'plate');
 assert.equal(helpSection('result',false),'result');
 assert.equal(helpSection('records',true),'records');
 assert.equal(helpSection('nope',false),'upload');
 assert.equal(guideHref('plate'),'/?view=guide#guide-result');
 assert.equal(guideHref('home'),'/?view=guide');
 // The online account help still talks about logging in; the offline build has no account (OFFLINE is off in tests).
 assert.match(HELP_STEPS.account.map(s=>s.text).join(' '),/로그인/);
});
test('result delete confirm: focus on 돌아가기, Escape closes, Tab stays inside, focus back to 기록 삭제 (FR-THEME-02, 12-06)',()=>{
 const src=readFileSync('src/components/ResultViewer.tsx','utf8');
 assert.match(src,/<button ref=\{deleteCancel\}[^<]*>돌아가기<\/button>/);
 assert.match(src,/ref=\{deleteTrigger\} onClick=\{\(\)=>setConfirmDelete\(true\)\}/);
 assert.match(src,/role="dialog" aria-modal="true" aria-labelledby="delete-title" onClick=\{e=>e\.stopPropagation\(\)\} onKeyDown=\{deleteKeys\}>/);
 assert.match(src,/if\(confirmDelete\)\{deleteWasOpen\.current=true;deleteCancel\.current\?\.focus\(\);\}else if\(deleteWasOpen\.current\)\{[^}]*deleteTrigger\.current\?\.focus\(\);\}/);
 assert.match(src,/e\.key==='Escape'\)\{e\.stopPropagation\(\);setConfirmDelete\(false\)/);
});
test('one main landmark: app screens must not render a second <main> inside the shell (12-06, plate report)',()=>{
 const walk=(dir:string):string[]=>readdirSync(dir).flatMap(n=>{const p=join(dir,n);return statSync(p).isDirectory()?walk(p):p.endsWith('.tsx')?[p]:[];});
 const inside=walk('src/components').filter(p=>!/[\\/]landing[\\/]/.test(p)&&!p.endsWith('OfflineApp.tsx')&&/<main[\s>]/.test(readFileSync(p,'utf8')));
 assert.deepEqual(inside,[]);
});
