'use client';
import {PageHeader} from '../ui/PageHeader';
import {useEffect,useId,useRef,useState,type FormEvent,type KeyboardEvent,type MouseEvent} from 'react';
import {CalendarDays,ChartColumn,Eye,EyeOff,Info,LoaderCircle,LogIn,LogOut,ShieldCheck,UserPlus,UserRound,Video} from 'lucide-react';
import {AccountSecurity,RecoveryForm} from './AccountSecurity';
import {useAuth} from '../../lib/auth';
import {OFFLINE} from '../../lib/build.ts';
import {LIMITS,initial,normalizeUsername,validateAuth,type AuthField,type AuthMode} from './rules';
const MODES:{id:AuthMode;name:string}[]=[{id:'login',name:'로그인'},{id:'signup',name:'회원가입'}];
const FIELD_ORDER:AuthField[]=['username','display_name','password','confirm'];
const accountLink='?view=account';
/** Login / signup form. Rules mirror the backend (rules.ts); the server message is shown verbatim on failure. */
export function AuthPanel({mode:startMode='login',onDone}:{mode?:AuthMode;onDone?:()=>void}){
 const {login,signup}=useAuth(),uid=useId(),formRef=useRef<HTMLFormElement>(null);
 const [mode,setMode]=useState<AuthMode>(startMode),[form,setForm]=useState({username:'',password:'',confirm:'',display_name:''}),[errors,setErrors]=useState<Partial<Record<AuthField,string>>>({}),[serverError,setServerError]=useState(''),[busy,setBusy]=useState(false),[show,setShow]=useState(false);
 useEffect(()=>{setMode(startMode);},[startMode]);
 const signingUp=mode==='signup',fid=(f:string)=>`${uid}-${f}`;
 const pick=(next:AuthMode)=>{if(next===mode||busy)return;setMode(next);setErrors({});setServerError('');setForm(f=>({...f,password:'',confirm:''}));};
 const tabKeys=(e:KeyboardEvent<HTMLButtonElement>)=>{if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight'&&e.key!=='Home'&&e.key!=='End')return;e.preventDefault();const next:AuthMode=e.key==='Home'?'login':e.key==='End'?'signup':mode==='login'?'signup':'login';pick(next);document.getElementById(fid(`tab-${next}`))?.focus();};
 const set=(field:AuthField,value:string)=>{setForm(f=>({...f,[field]:value}));if(errors[field])setErrors(e=>({...e,[field]:undefined}));if(serverError)setServerError('');};
 async function submit(e:FormEvent){
  e.preventDefault();if(busy)return;
  const found=validateAuth(mode,form);setErrors(found);setServerError('');
  const first=FIELD_ORDER.find(f=>found[f]);if(first){formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();return;}
  setBusy(true);
  try{const username=normalizeUsername(form.username);if(signingUp)await signup({username,password:form.password,...(form.display_name.trim()?{display_name:form.display_name.trim()}:{})});else await login({username,password:form.password});setForm({username:'',password:'',confirm:'',display_name:''});onDone?.();}
  catch(err){setServerError((err as Error).message||'요청을 처리하지 못했어요.');setForm(f=>({...f,password:'',confirm:''}));}
  finally{setBusy(false);}
 }
 const field=(name:AuthField,label:string,props:{type?:string;autoComplete:string;hint?:string;maxLength?:number;placeholder?:string;password?:boolean})=>{
  const err=errors[name],hintId=props.hint?fid(`${name}-hint`):'',errId=err?fid(`${name}-err`):'';
  return <div className="auth-field"><label htmlFor={fid(name)}>{label}</label>
   <div className={`auth-input ${props.password&&name==='password'?'with-toggle':''}`}><input id={fid(name)} name={name} type={props.password?(show?'text':'password'):props.type??'text'} value={form[name]} onChange={e=>set(name,e.target.value)} autoComplete={props.autoComplete} maxLength={props.maxLength} placeholder={props.placeholder} aria-invalid={err?true:undefined} aria-describedby={[errId,hintId].filter(Boolean).join(' ')||undefined} disabled={busy} {...(name==='username'?{autoCapitalize:'none',autoCorrect:'off',spellCheck:false}:{})}/>
    {props.password&&name==='password'&&<button type="button" className="auth-toggle" onClick={()=>setShow(s=>!s)} aria-pressed={show} aria-label={show?'비밀번호 숨기기':'비밀번호 보기'} title={show?'비밀번호 숨기기':'비밀번호 보기'}>{show?<EyeOff size={16} aria-hidden="true"/>:<Eye size={16} aria-hidden="true"/>}</button>}</div>
   {err&&<p className="auth-error" id={errId}>{err}</p>}{props.hint&&!err&&<p className="auth-hint" id={hintId}>{props.hint}</p>}</div>;
 };
 return <section className="auth-panel" aria-label="계정">
  <div className="auth-tabs" role="tablist" aria-label="계정 작업">{MODES.map(m=><button key={m.id} type="button" role="tab" id={fid(`tab-${m.id}`)} aria-selected={mode===m.id} aria-controls={fid('form')} tabIndex={mode===m.id?0:-1} className={mode===m.id?'active':''} onClick={()=>pick(m.id)} onKeyDown={tabKeys}>{m.id==='login'?<LogIn size={15} aria-hidden="true"/>:<UserPlus size={15} aria-hidden="true"/>}{m.name}</button>)}</div>
  <form ref={formRef} id={fid('form')} role="tabpanel" aria-labelledby={fid(`tab-${mode}`)} onSubmit={submit} noValidate aria-busy={busy}>
   <p className="auth-lead">{signingUp?'가입 전 이 브라우저에서 분석한 기록은 계정으로 옮겨집니다.':'로그인하면 이 브라우저에서 로그인 없이 분석한 기록도 계정으로 옮겨져요.'}</p>
   {field('username','아이디',{autoComplete:'username',maxLength:LIMITS.usernameMax+8,placeholder:'예: motion_kim',hint:signingUp?`${LIMITS.usernameMin}~${LIMITS.usernameMax}자 · 영문 소문자, 숫자, _ . - (대문자는 소문자로 저장돼요)`:undefined})}
   {signingUp&&field('display_name','표시 이름 (선택)',{autoComplete:'nickname',maxLength:LIMITS.displayNameMax,placeholder:'비워 두면 아이디로 표시돼요',hint:`${LIMITS.displayNameMax}자 이하 · 화면 인사말에 쓰여요`})}
   {field('password','비밀번호',{password:true,autoComplete:signingUp?'new-password':'current-password',maxLength:LIMITS.passwordMax,hint:signingUp?`${LIMITS.passwordMin}~${LIMITS.passwordMax}자`:undefined})}
   {signingUp&&field('confirm','비밀번호 확인',{password:true,autoComplete:'new-password',maxLength:LIMITS.passwordMax})}
   {serverError&&<div className="notice error" role="alert">{serverError}</div>}
   <button type="submit" className="button button-dark auth-submit" disabled={busy}>{busy?<><LoaderCircle size={16} className="spin" aria-hidden="true"/>{signingUp?'계정 만드는 중…':'로그인 중…'}</>:signingUp?<><UserPlus size={16} aria-hidden="true"/>계정 만들기</>:<><LogIn size={16} aria-hidden="true"/>로그인</>}</button>
   <p className="auth-foot"><Info size={13} aria-hidden="true"/>{signingUp?'가입 후 계정 화면에서 일회용 복구 코드를 발급해 보관해 주세요.':<>아직 계정이 없나요? <button type="button" className="text-button" onClick={()=>pick('signup')}>회원가입</button></>}</p>
  </form>
  {!signingUp&&<RecoveryForm/>}
 </section>;
}
const go=(onNavigate:(v:string)=>void)=>(e:MouseEvent<HTMLAnchorElement>)=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();onNavigate('account');};
/** Sidebar bottom (default) or mobile top bar (compact: avatar button only). Opens the account view. */
export function AccountMenu(props:{onNavigate:(view:string)=>void;compact?:boolean}){
 return OFFLINE?null:<OnlineAccountMenu {...props}/>; // 오프라인판: no accounts
}
function OnlineAccountMenu({onNavigate,compact=false}:{onNavigate:(view:string)=>void;compact?:boolean}){
 const {user,loading,logout}=useAuth(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const out=async()=>{setBusy(true);setError('');try{await logout();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 if(compact)return <a href={accountLink} className={`account-chip ${user?'signed-in':''}`} onClick={go(onNavigate)} aria-label={loading?'계정 확인 중':user?`${user.display_name||user.username} 계정`:'로그인 또는 회원가입'} title={user?`${user.display_name||user.username} 계정`:'로그인'}>{user?<span aria-hidden="true">{initial(user.display_name,initial(user.username))}</span>:<UserRound size={17} aria-hidden="true"/>}</a>;
 if(loading)return <div className="account-menu" aria-busy="true" aria-label="계정 확인 중"><div className="avatar" aria-hidden="true"/><div><strong>계정 확인 중</strong><span>잠시만 기다려 주세요</span></div></div>;
 if(!user)return <div className="account-menu"><a href={accountLink} className="account-link" onClick={go(onNavigate)}><span className="avatar" aria-hidden="true"><UserRound size={15}/></span><span><strong>로그인 · 회원가입</strong><span>지금은 이 브라우저에만 기록돼요</span></span></a></div>;
 const name=user.display_name||user.username;
 return <div className="account-menu"><a href={accountLink} className="account-link" onClick={go(onNavigate)} aria-label={`${name} 계정 정보`}><span className="avatar signed-in" aria-hidden="true">{initial(name,initial(user.username))}</span><span><strong>{name}</strong><span>@{user.username}</span></span></a><button type="button" className="icon-button account-logout" onClick={out} disabled={busy} aria-label="로그아웃" title="로그아웃">{busy?<LoaderCircle size={16} className="spin" aria-hidden="true"/>:<LogOut size={16} aria-hidden="true"/>}</button>{error&&<p className="auth-error" role="alert">{error}</p>}</div>;
}
const PERKS=[{icon:CalendarDays,text:'달력에 날짜별 운동(세트·횟수·무게)을 기록해요'},{icon:Video,text:'영상·웹캠 분석이 끝나면 그날 기록에 자동으로 추가돼요'},{icon:ChartColumn,text:'쌓인 기록으로 주간 볼륨·연속 운동일 같은 통계를 봐요'}];
/** Shown instead of records/stats data while anonymous. */
export function AuthPrompt({title,text,offline=false}:{title:string;text:string;offline?:boolean}){
 return <section className="panel auth-prompt" aria-labelledby="auth-prompt-title"><div className="auth-prompt-copy"><span className="auth-prompt-icon" aria-hidden="true"><ShieldCheck size={22}/></span><h2 id="auth-prompt-title">{title}</h2><p>{text}</p><ul>{PERKS.map(p=><li key={p.text}><p.icon size={15} aria-hidden="true"/>{p.text}</li>)}</ul><p className="auth-prompt-note">계정 없이 분석한 기록은 지워지지 않아요. 가입하거나 로그인하면 이 브라우저의 기록이 계정으로 옮겨져요.</p>{offline&&<div className="notice" role="status">분석 서버가 꺼져 있어 지금은 로그인·가입을 할 수 없어요. 서버가 켜지면 다시 시도해 주세요.</div>}</div><AuthPanel mode="signup"/></section>;
}
/** ?view=account: account summary when signed in, otherwise the login/signup form. */
export function AccountView({onNavigate}:{onNavigate:(view:string)=>void}){
 return OFFLINE?<OfflineAccount onNavigate={onNavigate}/>:<OnlineAccountView onNavigate={onNavigate}/>;
}
/** 오프라인판: ?view=account (old link or bookmark) explains that there is no sign-up or login. */
function OfflineAccount({onNavigate}:{onNavigate:(view:string)=>void}){
 return <div className="page-intro"><div><span className="eyebrow">데이터 보관</span><h1>오프라인판은 계정 없이 써요.</h1><p>회원가입·로그인이 없어요. 분석 영상과 운동 기록은 이 PC에 바로 저장되고, 온라인 사이트의 계정과는 따로예요.</p><button type="button" className="button button-dark" onClick={()=>onNavigate('home')}>홈으로</button></div></div>;
}
function OnlineAccountView({onNavigate}:{onNavigate:(view:string)=>void}){
 const {user,loading,logout}=useAuth(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const out=async()=>{setBusy(true);setError('');try{await logout();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 if(loading)return <div className="skeleton-lines" aria-label="계정 확인 중"><i/><i/><i/></div>;
 if(!user)return <><PageHeader eyebrow="계정" title={<>기록을 계정에 모아 두세요.</>} description={<>계정이 있으면 날짜별 운동 기록과 통계를 볼 수 있고, 다른 기기에서도 같은 기록을 이어서 볼 수 있어요.</>}/><div className="auth-page"><AuthPanel mode="login" onDone={()=>onNavigate('records')}/></div></>;
 const name=user.display_name||user.username,joined=new Date(user.created_at);
 return <><PageHeader eyebrow="계정" title={<>{name}님의 계정</>} description={<>영상 분석과 웹캠 녹화가 끝나면 그날의 운동 기록에 자동으로 저장돼요.</>}/>
  <section className="panel account-summary" aria-labelledby="account-name"><div className="account-summary-head"><span className="avatar signed-in large" aria-hidden="true">{initial(name,initial(user.username))}</span><div><h2 id="account-name">{name}</h2><p>@{user.username}{!Number.isNaN(joined.getTime())&&<> · {joined.toLocaleDateString('ko-KR',{year:'numeric',month:'long',day:'numeric',timeZone:'Asia/Seoul'})} 가입</>}</p></div></div>
   <ul className="account-facts"><li>같은 아이디로 로그인하면 다른 기기에서도 기록을 볼 수 있어요.</li><li>로그아웃하면 이 브라우저는 새 익명 상태가 되고, 계정의 기록은 그대로 남아요.</li><li>분석 수치는 RTMPose 관절 추정값이며 자세 점수가 아니에요.</li></ul>
   {error&&<div className="notice error" role="alert">{error}</div>}
   <div className="account-actions"><button type="button" className="button button-dark" onClick={()=>onNavigate('records')}><CalendarDays size={16}/>운동 기록</button><button type="button" className="button button-light" onClick={()=>onNavigate('stats')}><ChartColumn size={16}/>통계</button><button type="button" className="button button-light account-signout" onClick={out} disabled={busy}>{busy?<LoaderCircle size={16} className="spin"/>:<LogOut size={16}/>}로그아웃</button></div>
  </section><AccountSecurity key={user.id}/></>;
}
