import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAudioEngine } from './audio.mjs'
import { createPreloader } from './preload.mjs'
const wait = ms => new Promise(r => setTimeout(r,ms))
async function until(fn){ for(let i=0;i<200;i++){if(fn())return;await wait(10)} throw Error('timed out') }
function wave(){const b=Buffer.alloc(32044);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(32000,40);return b}
test('local allowed adapter copies three WAV tracks, reuses, retains current, evicts and cleans',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'preload-test-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 const mediaRoot=join(dir,'media');await mkdir(mediaRoot);await writeFile(join(mediaRoot,'tone.wav'),wave())
 const manifestPath=join(dir,'manifest.json');await writeFile(manifestPath,JSON.stringify({tracks:Object.fromEntries([1,2,3,4].map(n=>['test:'+n,{file:'tone.wav'}]))}))
 const audio=createAudioEngine({mediaRoot,manifestPath});const c=await createPreloader({audio});t.after(()=>c.close())
 const tracks=[1,2,3,4].map(n=>({key:'test:'+n,entryId:String(n)}))
 c.schedule(tracks);await until(()=>c.snapshot().filter(x=>x.state==='ready').length===3)
 assert.deepEqual(c.snapshot().map(x=>x.key),['test:1','test:2','test:3'])
 const cached=await c.get(tracks[0]);assert.equal(cached.duration,1)
 const cacheRoot=join(cached.path,'..');assert.equal((await readdir(cacheRoot)).length,3)
 c.schedule(tracks.slice(1),'1');await until(()=>c.snapshot().filter(x=>x.state==='ready').length===3)
 assert.ok(await c.get(tracks[0]),'currently playing cached file stays available for seeking')
 c.schedule(tracks.slice(2),'2');await until(()=>c.snapshot().length===2)
 await until(async()=>true);await c.close();await assert.rejects(readdir(cacheRoot))
})
test('size limit, cancellation and errors do not leak paths',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'preload-limit-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 const mediaRoot=join(dir,'media');await mkdir(mediaRoot);await writeFile(join(mediaRoot,'tone.wav'),wave())
 const manifestPath=join(dir,'manifest.json');await writeFile(manifestPath,JSON.stringify({tracks:{'test:1':{file:'tone.wav'}}}))
 const c=await createPreloader({audio:createAudioEngine({mediaRoot,manifestPath}),maxBytes:10});t.after(()=>c.close())
 c.schedule([{key:'test:1',entryId:'1'}]);await until(()=>c.snapshot()[0]?.state==='error')
 assert.equal(c.snapshot()[0].error,'Превышен лимит временного кеша.');assert.equal(await c.get({entryId:'1'}),null)
 c.schedule([]);assert.equal(c.snapshot().length,0)
})
test('obsolete work is cancelled on queue replacement',async t=>{
 let firstAborted=false
 const audio={copyToCache:async (track,{signal})=>{await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,80);signal.addEventListener('abort',()=>{clearTimeout(timer);firstAborted=true;reject(Error('cancelled'))},{once:true})});return {duration:1}}}
 const c=await createPreloader({audio});t.after(()=>c.close())
 c.schedule([{key:'test:1',entryId:'1'}]);await until(()=>c.snapshot()[0]?.state==='buffering')
 c.schedule([]);await until(()=>firstAborted);assert.equal(c.snapshot().length,0)
})
