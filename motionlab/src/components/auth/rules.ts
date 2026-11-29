// Client-side mirror of the backend account rules (CONTRACT.md · Auth). Pure so node --test can run it; the server stays the authority.
export type AuthMode='login'|'signup';
export type AuthField='username'|'password'|'confirm'|'display_name';
export type AuthForm={username:string;password:string;confirm?:string;display_name?:string};
export const USERNAME_RULE=/^[a-z0-9_.-]{3,32}$/;
export const LIMITS={usernameMin:3,usernameMax:32,passwordMin:8,passwordMax:128,displayNameMax:40} as const;
/** The server lowercases usernames; do the same so what the user sees is what gets stored. */
export const normalizeUsername=(value:string)=>value.trim().toLowerCase();
/** Returns Korean messages per field; empty object = valid. Login only checks presence (no rule hints for existing accounts). */
export function validateAuth(mode:AuthMode,form:AuthForm):Partial<Record<AuthField,string>>{
 const errors:Partial<Record<AuthField,string>>={},username=normalizeUsername(form.username),password=form.password??'';
 if(!username)errors.username='아이디를 입력해 주세요.';
 else if(mode==='signup'&&!USERNAME_RULE.test(username))errors.username=`아이디는 ${LIMITS.usernameMin}~${LIMITS.usernameMax}자의 영문 소문자, 숫자, 밑줄(_), 점(.), 하이픈(-)만 쓸 수 있어요.`;
 if(!password)errors.password='비밀번호를 입력해 주세요.';
 else if(mode==='signup'&&(password.length<LIMITS.passwordMin||password.length>LIMITS.passwordMax))errors.password=`비밀번호는 ${LIMITS.passwordMin}~${LIMITS.passwordMax}자로 입력해 주세요.`;
 if(mode==='signup'){
  if(password&&form.confirm!==password)errors.confirm='비밀번호 확인이 일치하지 않아요.';
  if((form.display_name??'').trim().length>LIMITS.displayNameMax)errors.display_name=`표시 이름은 ${LIMITS.displayNameMax}자 이하로 입력해 주세요.`;
 }
 return errors;
}
/** Avatar initial: first visible character of the display name (Hangul stays whole), falling back to the username. */
export function initial(name:string|null|undefined,fallback='?'):string{const c=Array.from((name??'').trim())[0];return c?c.toUpperCase():fallback;}
