import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAuthorizedLibrary } from './library.mjs'

async function fixture(t, manifest) {
  const dir=await mkdtemp(join(tmpdir(),'esll-library-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const manifestPath=join(dir,'private-manifest.json')
  await writeFile(manifestPath,JSON.stringify(manifest))
  return {dir,manifestPath}
}
test('authorized manifest returns only approved track IDs and sanitized display metadata',async t=>{
  const {manifestPath}=await fixture(t,{tracks:{
    'test:tone':{file:'secret/internal-name.wav',name:'Test\u0000 tone',artist:'Original',d:20,url:'https://example.invalid/secret',token:'not-public'},
    'au:own-song':{file:'own.flac',title:'Own recording',duration:120,private:{account:'hidden'}},
    'sc:/artist/track':{file:'sc.wav'},
  }})
  const list=await createAuthorizedLibrary({manifestPath}).list()
  assert.deepEqual(list,[
    {key:'test:tone',name:'Test tone',artist:'Original',d:20},
    {key:'au:own-song',name:'Own recording',artist:'',d:120},
    {key:'sc:/artist/track',name:'sc:/artist/track',artist:'',d:0}
  ])
  const packed=JSON.stringify(list)
  for(const secret of ['internal-name','example.invalid','not-public','hidden','own.flac'])assert.equal(packed.includes(secret),false)
})
test('untrusted keys and entries never become playable catalog metadata; paths and URLs omitted',async t=>{
  const {manifestPath}=await fixture(t,{tracks:{
    'http://example.invalid/track':{file:'x.wav'},
    'file:/secret':{file:'x.wav'},
    'file:C:\\secret':{file:'x.wav'},
    'test:../../secret':{file:'x.wav'},
    'test:/etc/passwd':{file:'x.wav'},
    'test:x\nfoo':{file:'x.wav'},
    'test:x':{file:'/etc/passwd'},
    'test:y':{file:'C:\\private.wav'},
    'test:z':{file:'../outside.wav'},
    'test:u':{file:'https://example.invalid/remote.wav'},
    'test:v':{url:'https://example.invalid/remote.wav'},
    'test:w':null,
    'test:approved':{file:'inside.wav',name:'https://example.invalid/hidden',artist:'C:\\private',d:1e10},
  }})
  assert.deepEqual(await createAuthorizedLibrary({manifestPath}).list(),[{key:'test:approved',name:'test:approved',artist:'',d:0}])
})
test('catalog is bounded and ignores unrelated files; missing or oversized manifests cannot expose paths',async t=>{
  const {dir,manifestPath}=await fixture(t,{tracks:Object.fromEntries(Array.from({length:5},(_,i)=>['test:'+i,{file:i+'.wav'}]))})
  await writeFile(join(dir,'not-in-manifest.wav'),'private bytes')
  const listing=createAuthorizedLibrary({manifestPath,limit:2})
  assert.deepEqual((await listing.list()).map(t=>t.key),['test:0','test:1'])
  await writeFile(manifestPath,Buffer.alloc(2*1024*1024+1))
  await assert.rejects(listing.list(),e=>e.code==='LIBRARY_UNAVAILABLE'&&!e.message.includes(manifestPath))
  await assert.rejects(createAuthorizedLibrary({manifestPath:join(dir,'missing.json')}).list(),{status:503})
  await assert.rejects(createAuthorizedLibrary({manifestPath:dir}).list(),{status:503})
})
test('corrupt manifest and invalid shape fail closed; approved registry edits are reflected',async t=>{
  const {manifestPath}=await fixture(t,{tracks:{'test:one':{file:'1.wav'}}})
  const lib=createAuthorizedLibrary({manifestPath})
  assert.equal((await lib.list()).length,1)
  await writeFile(manifestPath,'{"tracks":[]}')
  await assert.rejects(lib.list(),{status:503})
  await writeFile(manifestPath,'{invalid')
  await assert.rejects(lib.list(),{status:503})
  await writeFile(manifestPath,'{"tracks":{}}')
  assert.deepEqual(await lib.list(),[])
})


test('eligibility is an exact metadata-only manifest lookup beyond listing cap, with explicit Audius candidates',async t=>{
  const {dir,manifestPath}=await fixture(t,{tracks:{
    'owned:first':{file:'missing-first.wav'},
    'sc:/artist/track':{file:'sc.wav'},
    'sc:/artist/path':{file:'../outside.wav'},
    'au:own':{file:'own.wav'},
    'sc:/other/track':{url:'https://example.invalid/track'},
    'sc:/artist/missing':{file:'missing.wav'},
    'sc:/artist/empty':{file:'empty.wav'},
    'sc:/artist/unsupported':{file:'track.txt'},
    'sc:/artist/directory':{file:'folder.wav'},
    'sc:/artist/symlink':{file:'alias.wav'}
  }})
  const mediaRoot=join(dir,'media')
  await mkdir(mediaRoot)
  for(const name of ['sc.wav','own.wav','track.txt'])await writeFile(join(mediaRoot,name),'fixture bytes, not playable audio')
  await writeFile(join(mediaRoot,'empty.wav'),'')
  await mkdir(join(mediaRoot,'folder.wav'))
  await writeFile(join(dir,'outside.wav'),'fixture outside media root')
  let symlinkTest=true
  try{await symlink(join(dir,'outside.wav'),join(mediaRoot,'alias.wav'),'file')}catch(e){if(!['EPERM','EACCES','ENOSYS'].includes(e.code))throw e;symlinkTest=false}
  const keys=['sc:/artist/track','sc:/artist/path','au:own','au:candidate','yt:missing','sc:/other/track','http://example.invalid','sc:/artist/missing','sc:/artist/empty','sc:/artist/unsupported','sc:/artist/directory',...(symlinkTest?['sc:/artist/symlink']:[]),'sc:/artist/track']
  const lib=createAuthorizedLibrary({manifestPath,mediaRoot,limit:1,enableAudius:true})
  assert.equal((await lib.list()).length,1)
  assert.deepEqual(await lib.eligibility(keys),[
    {key:keys[0],status:'manifest'}, {key:keys[1],status:'unavailable'},
    {key:keys[2],status:'manifest'}, {key:keys[3],status:'candidate'},
    ...keys.slice(4,-1).map(key=>({key,status:'unavailable'}))
  ])
  const disabled=createAuthorizedLibrary({manifestPath,mediaRoot,enableAudius:false})
  assert.deepEqual(await disabled.eligibility(['au:own','au:candidate']),[{key:'au:own',status:'manifest'},{key:'au:candidate',status:'unavailable'}])
  await writeFile(manifestPath,'{"tracks":{}}')
  assert.deepEqual(await lib.eligibility(['sc:/artist/track']),[{key:'sc:/artist/track',status:'unavailable'}])
  await writeFile(manifestPath,'{invalid')
  await assert.rejects(lib.eligibility(['au:candidate']),{status:503})
})
