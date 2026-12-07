import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyCueState,nextFollowCue,RESOLVED_TEXT,voiceComparison,type VoiceComparison} from '../src/lib/followVoice.ts';
import type {FollowDiff} from '../src/lib/follow.ts';

const different={state:'different',key:'hip:+',text:'고관절을 더 굽혀 보세요'} as const satisfies VoiceComparison;
const similar:VoiceComparison={state:'similar'},unavailable:VoiceComparison={state:'unavailable'};
function announced(){
 const held=nextFollowCue(emptyCueState(),different,10000,false);
 assert.equal(held.text,null);
 const spoken=nextFollowCue(held.state,different,11000,false);
 assert.equal(spoken.text,different.text);
 return spoken.state;
}

test('unavailable or empty comparison never means similar',()=>{
 const diff={state:'similar'} as FollowDiff;
 assert.deepEqual(voiceComparison([],true),unavailable);
 assert.deepEqual(voiceComparison([diff],false),unavailable);
 assert.deepEqual(voiceComparison([diff],true),similar);
});

test('only 1.5 seconds of observed similarity resolves an announced difference, once',()=>{
 const first=nextFollowCue(announced(),similar,12000,false);
 assert.equal(first.text,null);
 assert.equal(nextFollowCue(first.state,similar,13499,false).text,null);
 const resolved=nextFollowCue(first.state,similar,13500,false);
 assert.equal(resolved.text,RESOLVED_TEXT);
 assert.equal(nextFollowCue(resolved.state,similar,18000,false).text,null);
 assert.equal(nextFollowCue(emptyCueState(),similar,18000,false).text,null);
});

test('reference pause/end, missing joints or target reset cancels pending recovery',()=>{
 const missing=nextFollowCue(announced(),unavailable,12000,false);
 assert.equal(nextFollowCue(missing.state,unavailable,20000,false).text,null);
 const resumed=nextFollowCue(missing.state,similar,21000,false);
 assert.equal(nextFollowCue(resumed.state,similar,23000,false).text,null);
});

test('an unavailable gap restarts the difference hold and preserves the four-second speech gap',()=>{
 const missing=nextFollowCue(announced(),unavailable,11200,false);
 const resumed=nextFollowCue(missing.state,different,11500,false);
 assert.equal(nextFollowCue(resumed.state,different,12500,false).text,null);
 assert.equal(nextFollowCue(resumed.state,different,14999,false).text,null);
 assert.equal(nextFollowCue(resumed.state,different,15000,false).text,different.text);
});

test('priority speech defers the cue, and a changed direction must hold again',()=>{
 let held=nextFollowCue(emptyCueState(),different,10000,false);
 held=nextFollowCue(held.state,different,11000,true);
 assert.equal(held.text,null);
 const reversed={...different,key:'hip:-',text:'고관절을 더 펴 보세요'} as const;
 held=nextFollowCue(held.state,reversed,11500,false);
 assert.equal(held.text,null);
 assert.equal(nextFollowCue(held.state,reversed,12499,false).text,null);
 assert.equal(nextFollowCue(held.state,reversed,12500,false).text,reversed.text);
});
