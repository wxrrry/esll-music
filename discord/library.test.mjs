import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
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
