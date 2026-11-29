'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../../lib/client';
import {useAuth} from '../../lib/auth';

export function RecoveryForm(){
 const [username,setUsername]=useState(''),[code,setCode]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function submit(e:FormEvent){e.preventDefault();if(password!==confirm){setMessage('새 비밀번호가 서로 달라요.');return;}setBusy(true);setMessage('');try{
  await api('/auth/recover',{method:'POST',body:JSON.stringify({username,code,new_password:password})});setCode('');setPassword('');setConfirm('');setMessage('비밀번호를 바꿨어요. 위에서 새 비밀번호로 로그인해 주세요. 사용한 복구 코드는 폐기됐어요.');
 }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}}
 return <details className="auth-recovery"><summary>비밀번호를 잊었나요?</summary><p className="auth-hint">계정에서 미리 발급해 둔 복구 코드로 비밀번호를 바꿀 수 있어요. 코드가 없으면 다른 기기에 로그인된 계정을 확인해 주세요.</p>
 <form onSubmit={submit} className="auth-security-form"><label>아이디<input required autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} maxLength={32}/></label>
 <label>일회용 복구 코드<input required autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} maxLength={128}/></label>
 <label>새 비밀번호<input required type="password" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label>
 <label>새 비밀번호 확인<input required type="password" autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
 {message&&<p role="status">{message}</p>}<button className="button button-dark" disabled={busy}>{busy?'변경 중…':'복구 코드로 비밀번호 변경'}</button></form></details>;
}

export function AccountSecurity(){
 const auth=useAuth(),[current,setCurrent]=useState(''),[next,setNext]=useState(''),[confirm,setConfirm]=useState(''),[ready,setReady]=useState<boolean|null>(null),[code,setCode]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let alive=true;void api<{recovery_ready:boolean}>('/auth/security').then(r=>{if(alive)setReady(r.recovery_ready);}).catch(e=>{if(alive)setMessage((e as Error).message);});return()=>{alive=false;};},[]);
 async function act(action:'recovery-code'|'password'|'logout-all'){
  if(!current){setMessage('현재 비밀번호를 입력해 주세요.');return;}
  if(action==='password'&&(next.length<8||next.length>128||next!==confirm)){setMessage('새 비밀번호는 8~128자로 두 번 같게 입력해 주세요.');return;}
  if(action==='logout-all'&&!window.confirm('이 기기를 포함해 모든 기기에서 로그아웃할까요?'))return;
  setBusy(true);setMessage('');setCode('');try{const r=await api<{code?:string}>(`/auth/${action}`,{method:'POST',body:JSON.stringify({current_password:current,new_password:next})});
   if(action==='recovery-code'){setCode(r.code!);setReady(true);setMessage('새 코드가 발급됐어요. 이전 코드는 사용할 수 없어요.');}
   else if(action==='password'){setReady(false);setNext('');setConfirm('');setMessage('비밀번호를 바꿨어요. 다른 기기는 로그아웃됐고 이전 복구 코드는 폐기됐어요. 새 코드를 발급해 주세요.');}
   else await auth.refresh();
  }catch(e){setMessage((e as Error).message);}finally{setCurrent('');setBusy(false);}
 }
 function download(){const url=URL.createObjectURL(new Blob([`MotionLab 복구 코드\n아이디: ${auth.user?.username}\n${code}\n한 번 사용하면 폐기됩니다. 다른 사람에게 공유하지 마세요.\n`],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='motionlab-recovery.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section className="panel account-security"><h2>계정 보호·복구</h2><p>{ready===null?'복구 설정 확인 중…':ready?'일회용 복구 코드가 준비되어 있어요.':'비밀번호를 잊기 전에 복구 코드를 발급해 보관해 주세요.'}</p>
 <div className="auth-security-form"><label>현재 비밀번호<input type="password" autoComplete="current-password" value={current} maxLength={128} onChange={e=>setCurrent(e.target.value)} disabled={busy}/></label>
 <button className="button button-light" disabled={busy} onClick={()=>void act('recovery-code')}>복구 코드 {ready?'다시 발급':'발급'}</button>
 {code&&<div className="notice"><p>이 코드는 지금만 표시됩니다. 안전한 곳에 보관하세요.</p><code className="recovery-code">{code}</code><button className="text-button" onClick={download}>복구 코드 내려받기</button></div>}
 <details><summary>비밀번호 변경</summary><label>새 비밀번호<input type="password" autoComplete="new-password" value={next} maxLength={128} onChange={e=>setNext(e.target.value)}/></label><label>새 비밀번호 확인<input type="password" autoComplete="new-password" value={confirm} maxLength={128} onChange={e=>setConfirm(e.target.value)}/></label><button className="button button-light" disabled={busy} onClick={()=>void act('password')}>비밀번호 변경</button></details>
 <button className="text-button" disabled={busy} onClick={()=>void act('logout-all')}>모든 기기에서 로그아웃</button>{message&&<p role="status">{message}</p>}</div></section>;
}
