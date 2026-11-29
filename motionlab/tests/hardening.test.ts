import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isNewerBuild,isChunkError} from '../src/lib/build.ts';
import {crossSiteWrite} from '../src/lib/proxyGuard.ts';

const headers=(h:Record<string,string>)=>({get:(n:string)=>h[n.toLowerCase()]??null});
const ORIGIN='https://motionlab-pearl.vercel.app';

test('an open tab is stale only when the server serves a different, well-formed build',()=>{
 assert.equal(isNewerBuild('0.1.0+abc','0.1.0+def'),true);
 assert.equal(isNewerBuild('0.1.0+abc','0.1.0+abc'),false);
 assert.equal(isNewerBuild('dev','0.1.0+def'),false);
 assert.equal(isNewerBuild('0.1.0+abc',undefined),false);
 assert.equal(isNewerBuild('0.1.0+abc','<html>'),false);
 assert.equal(isNewerBuild('0.1.0+abc',''),false);
});

test('chunk-load failures after a deploy are recognised',()=>{
 assert.equal(isChunkError('ChunkLoadError: Loading chunk 123 failed.'),true);
 assert.equal(isChunkError('TypeError: Failed to fetch dynamically imported module: /_next/x.js'),true);
 assert.equal(isChunkError('TypeError: x is undefined'),false);
});

test('state-changing proxy requests must come from this site',()=>{
 assert.equal(crossSiteWrite('GET',headers({'sec-fetch-site':'cross-site'}),ORIGIN),false); // reads are not blocked here
 assert.equal(crossSiteWrite('POST',headers({'sec-fetch-site':'same-origin'}),ORIGIN),false);
 assert.equal(crossSiteWrite('POST',headers({'sec-fetch-site':'cross-site'}),ORIGIN),true);
 assert.equal(crossSiteWrite('DELETE',headers({'sec-fetch-site':'same-site'}),ORIGIN),true);
 assert.equal(crossSiteWrite('POST',headers({origin:'https://evil.example'}),ORIGIN),true);
 assert.equal(crossSiteWrite('post',headers({origin:ORIGIN}),ORIGIN),false);
 assert.equal(crossSiteWrite('PATCH',headers({}),ORIGIN),false); // non-browser clients carry no ambient cookie risk
});
