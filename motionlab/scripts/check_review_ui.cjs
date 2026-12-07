/** RV-02/RV-05/RV-10 browser regression against real React components (plus the 12-07 plate-nearest person choice). Isolated fixture; no API/model/user data.
 * node scripts/check_review_ui.cjs [--playwright-dir <installed Playwright package directory>]
 * Saves the bundle, result JSON and screenshots under work/review-ui-<timestamp>.
 */
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..'),output=path.join(root,'work',`review-ui-${Date.now()}`);
fs.mkdirSync(output,{recursive:true});
const webpack=require('next/dist/compiled/webpack/webpack').webpack;
const arg=process.argv.indexOf('--playwright-dir'),playwrightDir=arg<0?path.join(root,'..','work','browser-qa'):path.resolve(process.argv[arg+1]);
const {chromium}=createRequire(path.join(playwrightDir,'package.json'))('playwright');
const results=[];
function check(name,actual,expected){assert.deepEqual(actual,expected,name);results.push({name,passed:true});}
async function main(){
 await new Promise((resolve,reject)=>{
  const compiler=webpack({mode:'development',devtool:false,context:root,entry:path.join(root,'tests/browser/review-stage1.tsx'),
   output:{path:output,filename:'fixture.js'},resolve:{extensions:['.tsx','.ts','.js'],extensionAlias:{'.ts':['.ts'],'.js':['.js','.ts','.tsx']}},
   module:{rules:[{test:/\.tsx?$/,exclude:/node_modules/,use:path.join(__dirname,'tsx-review-loader.cjs')}]},
   plugins:[new webpack.DefinePlugin({'process.env.NEXT_PUBLIC_OFFLINE':JSON.stringify('1'),'process.env.NEXT_PUBLIC_APP_PREVIEW':JSON.stringify('0'),'process.env.NEXT_PUBLIC_BUILD_ID':JSON.stringify('review-stage1')})]});
  compiler.run((error,stats)=>compiler.close(()=>error||stats.hasErrors()?reject(error||new Error(stats.toString({all:false,errors:true}))):resolve()));
 });
 const server=http.createServer((req,res)=>{
  if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');fs.createReadStream(path.join(output,'fixture.js')).pipe(res);return;}
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><title>MotionLab regression</title><body><div id="voice"></div><div id="header"></div><script src="/fixture.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   window.__spoken=[];speechSynthesis.speak=u=>window.__spoken.push(u.text);speechSynthesis.cancel=()=>{};
   Object.defineProperty(speechSynthesis,'speaking',{get:()=>false});
  });
  await page.clock.install({time:new Date('2026-12-07T04:00:00Z')});
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>!!window.review);
  await page.getByRole('checkbox',{name:'음성 피드백'}).check();
  await page.clock.pauseAt(new Date('2026-12-07T04:01:00Z'));
  const advance=async ms=>{await page.clock.runFor(ms);};
  const render=async state=>{await page.evaluate(s=>window.review.renderVoice(s),state);};
  const spoken=()=>page.evaluate(()=>window.__spoken.filter(t=>!t.startsWith('음성 안내를')));
  for(const unavailable of ['paused','ended','missing','searching']){
   await render('off');await page.evaluate(()=>window.__spoken=[]);await advance(8000);
   await render('different');await advance(1100);await render('different');
   check(`${unavailable}: difference spoken`,(await spoken()).includes('고관절을 더 굽혀 보세요'),true);
   await render(unavailable);await advance(8000);await render(unavailable);
   check(`${unavailable}: no false recovery`,(await spoken()).includes('좋아요, 기준과 비슷해요'),false);
   await render('similar');await advance(2000);await render('similar');
   check(`${unavailable}: resuming similarity does not revive a cleared cue`,(await spoken()).includes('좋아요, 기준과 비슷해요'),false);
  }
  await render('off');await advance(8000);await page.evaluate(()=>window.__spoken=[]);
  await render('different');await advance(1100);await render('different');
  await advance(1600);await render('similar');await advance(1499);await render('similar');
  check('recovery waits for observed 1.5 seconds',(await spoken()).filter(t=>t==='좋아요, 기준과 비슷해요').length,0);
  await advance(1);await render('similar');await advance(2000);await render('similar');
  check('valid recovery spoken exactly once',(await spoken()).filter(t=>t==='좋아요, 기준과 비슷해요').length,1);
  for(const [label,joints,refJoints] of [['mine',1,0],['reference',0,2],['both',1,2],['plate only',0,0]]){
   await page.evaluate(([j,r])=>window.review.renderHeader(5,4,j,r),[joints,refJoints]);
   check(`${label}: heading totals`,await page.locator('#header .eyebrow').innerText(),`내 세트 ${5+joints}회 · 기준 영상 ${4+refJoints}회`);
   check(`${label}: KPI total`,await page.locator('.plate-hero strong').innerText(),`${5+joints}회`);
   check(`${label}: scope note`,await page.locator('#header > .plate-note').count(),joints||refJoints?1:0);
   if(joints||refJoints)check(`${label}: plate metric counts`,(await page.locator('#header > .plate-note').innerText()).includes('내 영상 5회 · 기준 영상 4회'),true);
  }
  await page.evaluate(()=>window.review.renderHeader(5,-1,1,0));
  check('solo mixed total',await page.locator('#header .eyebrow').innerText(),'내 세트 6회');
  await page.screenshot({path:path.join(output,'mixed-solo.png')});
  await page.evaluate(()=>window.review.renderKeyPanel());
  await page.getByRole('button',{name:'API 키 입력',exact:true}).click();
  check('unreadable protected key can be replaced',await page.getByLabel('OpenAI API 키',{exact:true}).getAttribute('type'),'password');
  check('unreadable protected key warning',await page.locator('#key-panel > section > .notice').innerText(),'저장된 API 키를 이 Windows 사용자에서 읽을 수 없어요. 키를 다시 입력해 주세요.');
  check('unreadable protected key can be deleted',await page.getByRole('button',{name:'저장한 키 삭제'}).count(),1);
  // review 12-07: with an unreadable saved file the key set before start is in use; it is not shown as the saved key
  await page.evaluate(()=>window.review.renderKeyPanel(true));
  await page.getByRole('button',{name:'API 키 …abcd',exact:true}).click();
  check('env key with an unreadable file: not called the saved key',[await page.getByLabel('OpenAI API 키',{exact:true}).getAttribute('placeholder'),(await page.locator('#key-panel .plate-ai-key .plate-note').innerText()).startsWith('지금은 실행 전에 설정한 키(…abcd)를 쓰고 있어요.'),await page.getByRole('button',{name:'저장한 키 삭제'}).count()],['sk-로 시작하는 키 붙여 넣기',true,1]);
  // 2026-12-07: upload person choice preselects the person at the plate; exercise check of a compared auto record (RV-10)
  const radios=()=>page.locator('#header').getByRole('radio');
  await page.evaluate(()=>window.review.renderPicker(true));
  check('plate: person at the plate is preselected',await radios().first().getAttribute('aria-checked'),'true');
  check('plate: labels',await radios().locator('strong').allInnerTexts(),['1번 사람 (원판과 가장 가까움)','2번 사람 (가장 크게 보임)']);
  check('plate: dashed plate outline',await page.locator('#header .pp-plate').count(),1);
  check('plate: preselection note',(await page.locator('#header .pp-note').allInnerTexts()).some(t=>t.includes('원판과 가장 가까운 사람을 먼저 골라 두었어요')),true);
  await page.screenshot({path:path.join(output,'person-at-plate.png')});
  await page.evaluate(()=>window.review.renderPicker(false));
  check('no plate: largest first, no outline',[await radios().locator('strong').allInnerTexts(),await page.locator('#header .pp-plate').count()],[['1번 사람 (가장 크게 보임)','2번 사람'],0]);
  const chip=async detection=>{await page.evaluate(d=>window.review.renderHeader(5,-1,0,0,d),detection);return page.locator('#header .plate-badges > span').allInnerTexts();};
  const probs={squat:.97,bench_press:.02,deadlift:.01};
  check('auto chip: same exercise as the compared record',(await chip({exercise:'squat',source:'model',probabilities:probs,confident:true,linked:'squat'}))[0],'자동 인식 · 스쿼트 97%');
  check('auto chip: sure and different, not compared',(await chip({exercise:'squat',source:'model',probabilities:probs,confident:true,linked:'deadlift',linked_mismatch:true})).slice(0,2),['자동 인식 · 스쿼트 97%','비교 영상은 데드리프트 · 종목이 달라 비교하지 않아요']);
  check('auto chip: squat below 0.75 is unsure',(await chip({exercise:'squat',source:'model',probabilities:{squat:.7,bench_press:.2,deadlift:.1},confident:false}))[0],'자동 인식 · 스쿼트 70% · 확실하지 않음');
  check('auto chip: unsure, followed the compared record',(await chip({exercise:'squat',source:'linked',linked:'squat',model_exercise:'deadlift',probabilities:{squat:.3,bench_press:.1,deadlift:.6}}))[0],'자동 인식 · 스쿼트 (비교 영상 종목을 따름 · 이 영상만으로는 데드리프트로 확실하지 않음)');
  check('auto chip: recognition failed, followed the compared record',(await chip({exercise:'squat',source:'linked',linked:'squat',recognition:'failed'}))[0],'자동 인식 · 스쿼트 (비교 영상 종목을 따름 · 이 영상만으로는 알아보지 못함)');
  check('auto chip: no recognition model, followed the compared record',(await chip({exercise:'squat',source:'linked',linked:'squat',recognition:'unavailable'}))[0],'자동 인식 · 스쿼트 (비교 영상 종목을 따름 · 인식 모델이 없어 확인하지 못함)');
  await page.evaluate(()=>window.review.renderCrossed());
  check('crossed exercises: reference panel explains, nothing compared',(await page.locator('#header .plate-reference-picker > .notice').innerText()).startsWith('연결한 영상은 데드리프트, 내 영상은 스쿼트(으)로 분석돼 종목이 달라 비교하지 않아요.'),true);
  check('no browser exceptions',errors,[]);
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
 fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks:results.length,results},null,2));
 console.log(`PASS ${results.length} browser checks; evidence ${path.relative(root,output)}`);
}
main().catch(error=>{fs.writeFileSync(path.join(output,'failure.txt'),String(error.stack||error));console.error(error);process.exitCode=1;});
