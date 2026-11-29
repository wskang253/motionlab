import test from 'node:test';
import assert from 'node:assert/strict';
import {videoFileError,willConvert,MAX_RAW_BYTES,VIDEO_ACCEPT} from '../src/lib/uploadLimits.ts';

test('phone videos (MOV, over 90MB) are accepted and marked for server conversion',()=>{
 assert.equal(videoFileError({name:'IMG_0001.MOV',size:120*1024*1024}),'');
 assert.ok(willConvert({name:'IMG_0001.MOV',size:10}));
 assert.ok(willConvert({name:'set.mp4',size:91*1024*1024}));
 assert.ok(!willConvert({name:'set.mp4',size:40*1024*1024}));
 assert.ok(VIDEO_ACCEPT.includes('.mov')&&VIDEO_ACCEPT.includes('video/quicktime'));
});

test('other formats, empty and oversized files get a message',()=>{
 assert.match(videoFileError({name:'a.avi',size:10}),/MOV/);
 assert.match(videoFileError({name:'a.mp4',size:0}),/빈 파일/);
 assert.match(videoFileError({name:'a.mp4',size:MAX_RAW_BYTES+1}),/300MB/);
});
