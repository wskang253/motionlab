import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initial,normalizeUsername,validateAuth} from '../src/components/auth/rules.ts';
const ok={username:'motion_kim',password:'secret-pass',confirm:'secret-pass',display_name:'김모션'};
test('valid signup passes and usernames are lowercased',()=>{
 assert.deepEqual(validateAuth('signup',ok),{});
 assert.equal(normalizeUsername('  Motion.Kim '),'motion.kim');
 assert.deepEqual(validateAuth('signup',{...ok,username:'Motion-Kim'}),{});
});
test('signup rules mirror the backend',()=>{
 assert.ok(validateAuth('signup',{...ok,username:'ab'}).username);
 assert.ok(validateAuth('signup',{...ok,username:'a'.repeat(33)}).username);
 assert.ok(validateAuth('signup',{...ok,username:'모션'}).username);
 assert.ok(validateAuth('signup',{...ok,username:'has space'}).username);
 assert.ok(validateAuth('signup',{...ok,password:'short',confirm:'short'}).password);
 assert.ok(validateAuth('signup',{...ok,password:'x'.repeat(129),confirm:'x'.repeat(129)}).password);
 assert.equal(validateAuth('signup',{...ok,password:'x'.repeat(128),confirm:'x'.repeat(128)}).password,undefined);
 assert.ok(validateAuth('signup',{...ok,confirm:'different'}).confirm);
 assert.ok(validateAuth('signup',{...ok,display_name:'가'.repeat(41)}).display_name);
 assert.equal(validateAuth('signup',{...ok,display_name:''}).display_name,undefined);
});
test('login only checks presence',()=>{
 assert.deepEqual(validateAuth('login',{username:'ab',password:'x'}),{});
 const e=validateAuth('login',{username:' ',password:''});assert.ok(e.username);assert.ok(e.password);assert.equal(e.confirm,undefined);
});
test('avatar initial',()=>{assert.equal(initial('김모션'),'김');assert.equal(initial('motion'),'M');assert.equal(initial('  '),'?');assert.equal(initial(null,'K'),'K');});
