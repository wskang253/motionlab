import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream,existsSync,statSync} from 'node:fs';
import {OFFLINE_DOWNLOAD as d,OFFLINE_DOWNLOAD_CUDA as c,downloadSize} from '../src/lib/downloads.ts';

const sha256=(path:string)=>new Promise<string>((resolve,reject)=>{const h=createHash('sha256');createReadStream(path).on('data',b=>h.update(b)).on('end',()=>resolve(h.digest('hex'))).on('error',reject);});

for(const [label,x,prefix,suffix,max] of [['default',d,'MotionLabOffline','-offline',2e9],['CUDA',c,'MotionLabOffline-CUDA','-offline-cuda',2**31]] as const){
 test(`${label} offline download link is consistent (name, build, https, hash)`,async()=>{
  assert.match(x.url,/^https:\/\/github\.com\/wskang253\/motionlab\/releases\/download\/v\d+\.\d+\.\d+\//);  // GitHub release asset (< 2 GiB)
  assert.ok(x.url.endsWith('/'+x.file));
  assert.match(x.sha256,/^[0-9a-f]{64}$/);
  assert.ok(x.build.endsWith(suffix));
  const stamp=x.build.split('+')[1].slice(0,-suffix.length);
  assert.equal(x.file,`${prefix}-${x.build.split('+')[0]}-${stamp}.zip`);
  assert.ok(x.bytes>50e6&&x.bytes<max);
  // When the published zip is still in work/downloads, the size and hash shown on the page must be that file's.
  const local=`work/downloads/${x.file}`;
  if(existsSync(local)){assert.equal(statSync(local).size,x.bytes);assert.equal(await sha256(local),x.sha256);}
 });
}

test('download sizes read naturally',()=>{
 assert.equal(downloadSize(313_166_547),'313MB');
 assert.equal(downloadSize(2_982_792_522),'3.0GB');
 assert.equal(downloadSize(2_134_590_622),'2.1GB');
});
