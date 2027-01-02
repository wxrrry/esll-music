import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, readFile, rm, symlink, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {registerSoundCloudMedia} from '../scripts/register-soundcloud-media.mjs'
import {createAuthorizedLibrary} from './library.mjs'

const exec=promisify(execFile)
const sample=(overrides={})=>({
  track:{permalink_url:'https://soundcloud.com/fixture-composer/fixture-recording',title:'Fixture recording',user:{username:'Fixture composer'},duration:1000},
  file:'one.wav',rightsReference:'Operator-authorized synthetic fixture',...overrides
})
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'esll-sc-admin-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const mediaRoot=join(dir,'media'),manifestPath=join(dir,'manifest.json'),inputPath=join(dir,'input.json')
  await mkdir(mediaRoot)
  // Metadata fixtures only: bytes are not asserted to be playable audio.
  await writeFile(join(mediaRoot,'one.wav'),'Synthetic test fixture')
  await writeFile(join(mediaRoot,'two.wav'),'Synthetic test fixture 2')
  await writeFile(manifestPath,JSON.stringify({version:1,tracks:{'au:existing':{file:'two.wav'}}}))
  const args={mediaRoot,manifestPath,inputPath}
  const input=items=>writeFile(inputPath,JSON.stringify(items))
  return {dir,args,input,read:async()=>JSON.parse(await readFile(manifestPath,'utf8'))}
}
test('batch preview writes nothing; apply preserves unrelated records, reports only counts, repeat idempotent',async t=>{
  const f=await fixture(t)
  const second=sample({track:{...sample().track,permalink_url:'https://soundcloud.com/fixture-composer/second'},file:'two.wav'})
  await f.input([sample(),second])
  assert.deepEqual(await registerSoundCloudMedia(f.args),{applied:false,added:2,unchanged:0})
  assert.deepEqual(await f.read(),{version:1,tracks:{'au:existing':{file:'two.wav'}}})
  assert.deepEqual(await registerSoundCloudMedia({...f.args,apply:true}),{applied:true,added:2,unchanged:0})
  const manifest=await f.read()
  assert.equal(manifest.version,1);assert.deepEqual(manifest.tracks['au:existing'],{file:'two.wav'})
  assert.equal(manifest.tracks['sc:/fixture-composer/fixture-recording'].rightsReference,'Operator-authorized synthetic fixture')
  const library=createAuthorizedLibrary({...f.args,enableAudius:false})
  assert.deepEqual(await library.eligibility(['sc:/fixture-composer/fixture-recording','sc:/random/unregistered']),[
    {key:'sc:/fixture-composer/fixture-recording',status:'manifest'},
    {key:'sc:/random/unregistered',status:'unavailable'}
  ])
  const visible=await library.list()
  assert.ok(visible.some(t=>t.key==='sc:/fixture-composer/fixture-recording'))
  assert.ok(!JSON.stringify(visible).includes('rightsReference'))
  assert.deepEqual(await registerSoundCloudMedia({...f.args,apply:true}),{applied:true,added:0,unchanged:2})
})
test('unverified metadata, rights, paths, duplicates and existing conflict do not change manifest',async t=>{
  const f=await fixture(t)
  const invalid=[
    sample({rightsReference:''}),sample({file:'../outside.wav'}),sample({file:'https://soundcloud.com/a/b'}),sample({file:'C:\\bad.wav'}),sample({file:'missing.wav'}),
    sample({track:{...sample().track,permalink_url:'https://soundcloud.com.evil.example/a/b'}}),
    sample({track:{...sample().track,permalink_url:'https://soundcloud.com/a/b?secret_token=invalid'}})
  ]
  const original=await readFile(f.args.manifestPath,'utf8')
  for(const entry of invalid){
    await f.input([sample(),entry])
    await assert.rejects(registerSoundCloudMedia({...f.args,apply:true}))
    assert.equal(await readFile(f.args.manifestPath,'utf8'),original)
  }
  await f.input([sample(),sample({file:'two.wav'})])
  await assert.rejects(registerSoundCloudMedia({...f.args,apply:true}),/Conflicting/)
  assert.equal(await readFile(f.args.manifestPath,'utf8'),original)
  await f.input([sample()]);await registerSoundCloudMedia({...f.args,apply:true})
  const applied=await readFile(f.args.manifestPath,'utf8')
  await f.input([sample({file:'two.wav'})])
  await assert.rejects(registerSoundCloudMedia({...f.args,apply:true}),/existing SoundCloud entry/)
  assert.equal(await readFile(f.args.manifestPath,'utf8'),applied)
})
test('symlink escape rejected without changes',async t=>{
  const f=await fixture(t),outside=join(f.dir,'outside.wav')
  await writeFile(outside,'outside')
  try{await symlink(outside,join(f.args.mediaRoot,'escape.wav'),'file')}
  catch(error){if(['EPERM','EACCES','ENOTSUP'].includes(error.code)){t.skip('symlinks unavailable');return}throw error}
  await f.input([sample({file:'escape.wav'})])
  await assert.rejects(registerSoundCloudMedia({...f.args,apply:true}),/outside the root/)
  assert.equal(Object.keys((await f.read()).tracks).length,1)
})
test('CLI only reports counts and rejects concurrent importer without removing lock',async t=>{
  const f=await fixture(t)
  await f.input([sample()])
  const flags=['scripts/register-soundcloud-media.mjs','--media-root',f.args.mediaRoot,'--manifest',f.args.manifestPath,'--input',f.args.inputPath,'--apply']
  const lock=f.args.manifestPath+'.lock'
  await writeFile(lock,'other importer')
  await assert.rejects(exec(process.execPath,flags),/Local operation failed/)
  assert.equal(await readFile(lock,'utf8'),'other importer')
  await rm(lock)
  const out=await exec(process.execPath,flags)
  assert.deepEqual(JSON.parse(out.stdout),{applied:true,added:1,unchanged:0})
  assert.equal(out.stderr,'')
  await assert.rejects(stat(lock),{code:'ENOENT'})
})
