'use client';
/* Team GPT feedback (Codex report-3) as a MotionLab panel. Numbers/directions/rep numbers come from the server
 * calculation; GPT only explains and orders them. Generation happens only on an explicit click and is cached per goal. */
import {useEffect,useRef,useState} from 'react';
import {Sparkles,Loader2,KeyRound} from 'lucide-react';
import {api} from '../../lib/client';
import {APP_PREVIEW} from '../../lib/build';
import {MAX_FAILS,POLL_GAVE_UP,POLL_MS,pollWhileRunning} from '../../lib/feedbackPoll';

type Target={rep:number;time_s:number;label?:string}|null;
type Finding={fact_id:string;no:number;title:string;observation:string;text:string;check:string;target:Target;evidence:{id:string;text:string}[];definition:string;reps:number[]};
type Check={id:string;fact_id:string;text:string;reason:string;evidence:string;finding_no:number|null;target:Target;targets?:Target[]};
export type FeedbackView={status:'ready'|'running'|'completed'|'fallback';model:string;message:string;code:string|null;configured:boolean;can_generate:boolean;retry_after_s:number;attempts:number;cached:boolean;goal:Goal;
 report:{goal_label:string;comparison_context:string;omitted_findings?:number;summary:{observations:string[];text:string};findings:Finding[];next_checks:Check[]};
 cards:{fact_id:string;title:string;observation:string;text:string}[];limitations:string[];usage?:{input_tokens?:number;output_tokens?:number}|null;estimated_cost_usd?:number|null;elapsed_s?:number|null};
type Goal='comparison'|'consistency'|'tempo';
/** GET/PUT/DELETE /api/ai-key: where the key comes from and its last four characters (the key itself never comes back).
 * `saved` means a key file exists, an unreadable one included (it offers 삭제); the saved key is in use only when source is 'app'. */
type KeyInfo={source:'app'|'file'|'env'|null;saved:boolean;hint:string|null;editable:boolean;warning?:string};
const GOALS:[Goal,string][]=[['comparison','기준 동작과 비교'],['consistency','반복 일관성 확인'],['tempo','템포 확인']];

export function PlateAiFeedback({sessionId,refKey,hasRef,onFinding,onSeek}:{sessionId:string;refKey:string;hasRef:boolean;onFinding:(no:number)=>void;onSeek:(t:number,rep:number)=>void}){
 const [goal,setGoal]=useState<Goal>(hasRef?'comparison':'consistency'),[stored,setStored]=useState<{key:string;view:FeedbackView}|null>(null),[error,setError]=useState(''),[sending,setSending]=useState(false);
 const key=`${sessionId}:${refKey}:${goal}`,view=stored?.key===key?stored.view:null;
 const setView=(value:FeedbackView)=>setStored({key,view:value});
 const seq=useRef(0);
 const [keyInfo,setKeyInfo]=useState<KeyInfo|null>(null),[keyOpen,setKeyOpen]=useState(false),[keyText,setKeyText]=useState(''),[keyBusy,setKeyBusy]=useState(false),[keyError,setKeyError]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{if(APP_PREVIEW)return;let alive=true;api<KeyInfo>('/ai-key').then(k=>{if(alive)setKeyInfo(k);}).catch(()=>{});return()=>{alive=false;};},[]);
 async function changeKey(remove:boolean){if(keyBusy||(!remove&&!keyText.trim()))return;setKeyBusy(true);setKeyError('');
  try{const k=await api<KeyInfo>('/ai-key',remove?{method:'DELETE'}:{method:'PUT',body:JSON.stringify({key:keyText.trim()})});setKeyInfo(k);setKeyText('');if(!remove)setKeyOpen(false);setReload(n=>n+1);}
  catch(e){setKeyError((e as Error).message);}finally{setKeyBusy(false);}}
 // Unmount invalidates every pending load/poll (they compare against seq before touching state).
 useEffect(()=>()=>{seq.current++;},[]);
 useEffect(()=>{setGoal(g=>!hasRef&&g==='comparison'?'consistency':g);},[hasRef]);
 // Latest request wins: a slow answer for an earlier goal never replaces the current one.
 useEffect(()=>{const id=++seq.current;setSending(false);setError('');let timer:ReturnType<typeof setTimeout>;
  let fails=0;  // a failed check retries (growing delay) instead of freezing a "running" view; stops after MAX_FAILS
  const load=async()=>{try{const v=await api<FeedbackView>(`/sessions/${sessionId}/plate-feedback?goal=${goal}`);if(id!==seq.current)return;fails=0;setView(v);setError('');if(v.status==='running')timer=setTimeout(load,POLL_MS);else if(v.retry_after_s>0)timer=setTimeout(load,v.retry_after_s*1000+300);}
   catch(e){if(id!==seq.current)return;fails++;setError(fails>=MAX_FAILS?POLL_GAVE_UP:(e as Error).message);if(fails<MAX_FAILS)timer=setTimeout(load,Math.min(8000,POLL_MS*2**fails));}};
  void load();return()=>{clearTimeout(timer);};},[sessionId,refKey,goal,reload]);
 async function generate(){if(!view?.can_generate||sending)return;setSending(true);setError('');const id=++seq.current;
  try{const v=await api<FeedbackView>(`/sessions/${sessionId}/plate-feedback`,{method:'POST',body:JSON.stringify({goal})});if(id!==seq.current)return;setView(v);
   if(v.status==='running')pollWhileRunning({load:()=>api<FeedbackView>(`/sessions/${sessionId}/plate-feedback?goal=${goal}`),running:n=>n.status==='running',
    onView:setView,onError:setError,current:()=>id===seq.current});}
  catch(e){if(id===seq.current)setError((e as Error).message);}finally{if(id===seq.current)setSending(false);}}
 const r=view?.report,ai=view?.status==='completed',running=view?.status==='running';
 const scene=(t:Target,label:string,key:string|number)=>t?<button type="button" key={key} className="plate-ai-scene" onClick={()=>onSeek(t.time_s,t.rep)}>{t.label??label}</button>:null;
 return <section className="panel plate-card plate-ai" aria-labelledby="plate-ai-title">
  <div className="plate-ai-head"><div><span className="eyebrow">{view?.model?.toUpperCase().replace(/-/g,' ')||'GPT'} · 운동 설명</span><h3 id="plate-ai-title">이번 세트를 이해하는 피드백</h3></div>
   <div className="plate-ai-actions">{keyInfo?.editable&&<button type="button" className="button button-light plate-ai-keybtn" aria-expanded={keyOpen} aria-controls="plate-ai-key" onClick={()=>{setKeyOpen(o=>!o);setKeyError('');}}><KeyRound size={16}/>{keyInfo.source?`API 키 ${keyInfo.hint??''}`:'API 키 입력'}</button>}
    <button type="button" className="button button-dark plate-ai-go" disabled={!view?.can_generate||sending||running} onClick={()=>void generate()}>{running||sending?<Loader2 size={16} className="spin"/>:<Sparkles size={16}/>}{ai?'저장된 AI 설명':running?'AI 설명 만드는 중':'AI 상세 설명 만들기'}</button></div></div>
  {keyInfo?.warning&&<p className="notice" role="status">{keyInfo.warning}</p>}
  {keyOpen&&keyInfo?.editable&&<form id="plate-ai-key" className="plate-ai-key" onSubmit={e=>{e.preventDefault();void changeKey(false);}}>
   <label>OpenAI API 키<input type="password" value={keyText} onChange={e=>setKeyText(e.target.value)} placeholder={keyInfo.source==='app'?`저장된 키 ${keyInfo.hint??''} · 바꾸려면 새 키 붙여 넣기`:'sk-로 시작하는 키 붙여 넣기'} autoComplete="off" spellCheck={false} maxLength={4096} disabled={keyBusy}/></label>
   <div className="plate-ai-key-buttons"><button type="submit" className="button button-dark button-sm" disabled={keyBusy||!keyText.trim()}>{keyBusy?<Loader2 size={14} className="spin"/>:null}저장</button>{keyInfo.saved&&<button type="button" className="button button-light button-sm" disabled={keyBusy} onClick={()=>void changeKey(true)}>저장한 키 삭제</button>}<button type="button" className="button button-light button-sm" disabled={keyBusy} onClick={()=>{setKeyOpen(false);setKeyText('');setKeyError('');}}>닫기</button></div>
   {keyError&&<p className="notice error" role="alert">{keyError}</p>}
   <p className="plate-note">{keyInfo.source&&keyInfo.source!=='app'?`지금은 실행 전에 설정한 키(${keyInfo.hint??''})를 쓰고 있어요. 여기서 저장하면 저장한 키를 먼저 써요. `:''}키는 이 Windows 사용자에서 읽을 수 있도록 보호해 이 PC에 저장해요. 기록 백업에는 포함하지 않으며 다른 PC에서는 다시 입력해요. AI 설명 요청에만 쓰고 화면에는 끝 4자리만 보여요. 사용 요금은 이 키의 OpenAI 계정에 청구돼요.</p>
  </form>}
  <div className="plate-ai-controls"><label>이번에 확인할 것<select value={goal} onChange={e=>setGoal(e.target.value as Goal)} aria-label="피드백 목적">{GOALS.filter(([g])=>hasRef||g!=='comparison').map(([g,n])=><option key={g} value={g}>{n}</option>)}</select></label>
   <p className="plate-note">목적을 바꾸면 기본 설명을 먼저 보여 줍니다. AI 생성은 버튼을 누를 때만 요청하며 목적별로 저장합니다.</p></div>
  <p className={`plate-ai-status ${ai?'ok':''}`} role="status" aria-live="polite">{error||(view?(ai?'AI 설명이 저장되었습니다. 같은 목적은 다시 요청하지 않습니다.':view.message):'기본 설명을 불러오는 중입니다.')}</p>
  {r&&<>
   <div className="plate-ai-summary"><h4>핵심 패턴과 확인 순서 <small>{ai?'AI 종합':'기본 설명'}</small></h4><ul>{r.summary.observations.map((o,i)=><li key={i}>{o}</li>)}</ul><p className="plate-ai-text">{r.summary.text}</p><p className="plate-note">{r.comparison_context}</p></div>
   {!!r.omitted_findings&&<p className="plate-note">템포 목적이라 자세(각도) 차이 카드 {r.omitted_findings}개는 이 설명에서 뺐어요. 진행 바의 번호 카드에서 볼 수 있어요.</p>}
   {r.findings.length>0&&<div className="plate-ai-findings"><h4>번호별 상세 설명 <small>진행 바·카드 번호와 같음</small></h4>{r.findings.map(f=><article key={f.fact_id} className="plate-ai-finding">
    <header><button type="button" className="no" aria-label={`${f.no}번 카드 장면으로 이동`} onClick={()=>onFinding(f.no)}>{f.no}</button><strong>{f.title}</strong></header>
    <p className="obs">{f.observation}</p><p className="plate-ai-text">{f.text}</p>
    <div className="plate-ai-scenes">{scene(f.target,`${f.target?.rep}회차 장면 보기`,'t')}</div>
    {/* Basis, how to check and the definition are reference text: one fold instead of three always-open blocks. */}
    <details><summary>근거·확인 방법·정의</summary>{f.evidence.length>0&&<ul className="ev">{f.evidence.map(e=><li key={e.id}>{e.text}</li>)}</ul>}
     <p className="plate-note">{f.check}</p><p className="plate-note">{f.definition}</p></details></article>)}</div>}
   <div className="plate-ai-next"><h4>다음에 확인할 항목</h4><ol>{r.next_checks.map(c=><li key={c.id}><p>{c.text}</p>{c.reason&&<p className="plate-ai-text">{c.reason}</p>}<div className="plate-ai-scenes">{(c.targets?.length?c.targets:[c.target]).map((t,i)=>scene(t,t?`${t.rep}회차 장면 보기`:'',i))}</div></li>)}</ol></div>
  </>}
  {view&&<details className="plate-ai-more"><summary>계산 지표 참고</summary>{view.cards.map(c=><div key={c.fact_id} className="plate-ai-fact"><strong>{c.title}</strong><p>{c.observation}</p><p className="plate-note">{c.text}</p></div>)}</details>}
  {view&&<details className="plate-ai-more"><summary>측정 한계와 전송 정보</summary><ul>{view.limitations.map((l,i)=><li key={i}>{l}</li>)}</ul><p className="plate-note">버튼을 누르면 운동 종목, 반복 지표, 기준 대비 차이와 번호 카드 문장, 원판 지름·바 무게가 OpenAI API로 전송됩니다. 입력한 키(cm)가 원판으로 추정한 키와 맞아 신체 길이 추정을 쓸 수 있으면 키(cm)와 신체 길이 추정도 함께 전송됩니다. 영상·파일명·기록 이름·계정 정보·원시 관절 좌표는 전송하지 않습니다. 생성은 이 PC에서 하루 5회로 제한합니다.</p></details>}
  {ai&&view?.usage&&<p className="plate-ai-meta">{view.model} · 입력 {view.usage.input_tokens??'—'} / 출력 {view.usage.output_tokens??'—'} 토큰{view.elapsed_s!=null?` · ${view.elapsed_s}초`:''}{view.estimated_cost_usd!=null?` · 보수 추정 $${view.estimated_cost_usd.toFixed(5)}`:''}</p>}
  <p className="plate-note">AI 설명은 계산된 관찰을 묶어 확인 순서를 안내하는 참고 문장입니다. 자세 점수·진단·교정 처방이 아니며, 서버 검사를 통과하지 못하면 기본 설명을 보여 줍니다.</p>
 </section>;
}
