'use client';
// Shared account state (CONTRACT.md · Auth). SSR-safe: nothing touches the network or window until mounted.
import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import * as client from './client';
import type {User} from './types';
export type AuthState={
 user:User|null;loading:boolean;
 /** Last /auth/me failure (server offline or not updated). The previous user is kept on a failed refresh. */
 error:string;
 /** Bumped on every login/signup/logout so data views can refetch (`useEffect(..,[version])`). */
 version:number;
 /** One-line outcome of the last account action, shown by the app shell. */
 notice:string|null;clearNotice:()=>void;
 refresh:()=>Promise<void>;
 signup:(input:client.SignupInput)=>Promise<User>;
 login:(input:client.LoginInput)=>Promise<{user:User;merged:number}>;
 logout:()=>Promise<void>;
};
/** Window event fired after the account changes, for code outside React (detail = user or null). */
export const AUTH_EVENT='motionlab:auth-change';
const unavailable=()=>Promise.reject(new Error('계정 기능을 불러오지 못했어요.'));
const Ctx=createContext<AuthState>({user:null,loading:false,error:'',version:0,notice:null,clearNotice:()=>{},refresh:async()=>{},signup:unavailable,login:unavailable,logout:unavailable});
export function AuthProvider({children,onChange}:{children:ReactNode;onChange?:(user:User|null)=>void}){
 const [user,setUser]=useState<User|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[version,setVersion]=useState(0),[notice,setNotice]=useState<string|null>(null);
 // A newer request (refresh or account action) wins over a slower /auth/me answer.
 const seq=useRef(0),changeRef=useRef(onChange);
 useEffect(()=>{changeRef.current=onChange;},[onChange]);
 const refresh=useCallback(async()=>{const n=++seq.current;try{const r=await client.me();if(n!==seq.current)return;setUser(r.user??null);setError('');}catch(e){if(n===seq.current)setError((e as Error).message||'계정 정보를 확인하지 못했어요.');}finally{if(n===seq.current)setLoading(false);}},[]);
 useEffect(()=>{refresh();},[refresh]);
 const changed=useCallback((next:User|null,message:string)=>{seq.current++;setUser(next);setError('');setLoading(false);setVersion(v=>v+1);setNotice(message);changeRef.current?.(next);try{window.dispatchEvent(new CustomEvent(AUTH_EVENT,{detail:next}));}catch{}},[]);
 const signup=useCallback(async(input:client.SignupInput)=>{const r=await client.signup(input);changed(r.user,`${r.user.display_name||r.user.username}님, 계정을 만들었어요. 이 브라우저에서 분석한 기록도 계정에 그대로 남아 있어요.`);return r.user;},[changed]);
 const login=useCallback(async(input:client.LoginInput)=>{const r=await client.login(input);const merged=Number(r.merged)||0;changed(r.user,`${r.user.display_name||r.user.username}님, 다시 만나 반가워요.${merged>0?` 이 브라우저의 기록 ${merged}개를 계정으로 옮겼어요.`:''}`);return {user:r.user,merged};},[changed]);
 const logout=useCallback(async()=>{await client.logout();changed(null,'로그아웃했어요. 지금부터 분석하는 영상은 다시 로그인하기 전까지 이 브라우저에만 연결돼요.');},[changed]);
 const clearNotice=useCallback(()=>setNotice(null),[]);
 const value=useMemo<AuthState>(()=>({user,loading,error,version,notice,clearNotice,refresh,signup,login,logout}),[user,loading,error,version,notice,clearNotice,refresh,signup,login,logout]);
 return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useAuth=()=>useContext(Ctx);
