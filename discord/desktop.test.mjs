import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createEsllIdClient, discordServerOrigin } from '../esll-id.mjs'

const ORIGIN = 'https://discord-connect.test.example'
const LOOPBACK = 'http://127.0.0.1:8080'
const ESLL_LOOPBACK = 'http://127.0.0.1:5195'
const ISSUER = 'https://id.test.example'
const ACCESS = 'fixture-only-not-a-real-access-token'
const REFRESH = 'fixture-only-not-a-real-refresh-token'
const FIXTURE = {accessToken:ACCESS,refreshToken:REFRESH,expiresAt:Date.now()+3600000,user:{id:'fixture-esll'}}
const root = fileURLToPath(new URL('../',import.meta.url))
function useServer(t,url) {
  const prior=process.env.DISCORD_SERVER_URL
  if(url===undefined)delete process.env.DISCORD_SERVER_URL
  else process.env.DISCORD_SERVER_URL=url
  t.after(()=>{if(prior===undefined)delete process.env.DISCORD_SERVER_URL;else process.env.DISCORD_SERVER_URL=prior})
}
function client(t,session=true){
  const dir=mkdtempSync(join(tmpdir(),'esll-desktop-proxy-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  if(session)writeFileSync(join(dir,'esll-id-session.json'),JSON.stringify(FIXTURE),{mode:0o600})
  return createEsllIdClient({dataDir:dir,issuer:ISSUER,openBrowser:()=>{throw Error('No external browser allowed in test')}})
}
function remoteMock(t, fn) {
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls.push({url:String(url),init})
    return fn(String(url),init)
  })
  return calls
}

test('desktop Discord disabled by default without reading credentials or fetching',async t=>{
  useServer(t,undefined)
  const c=client(t,false)
  const calls=remoteMock(t,()=>{throw Error('No network')})
  assert.deepEqual(await c.discordCall('/api/discord/status'),{status:200,data:{enabled:false,account:null}})
  assert.equal((await c.discordCall('/api/discord/connect',{method:'POST'})).status,503)
  assert.equal(calls.length,0)
})
test('unlinked ESLL desktop client receives safe status/link URL without request to remote',async t=>{
  useServer(t,ORIGIN)
  const c=client(t,false)
  const calls=remoteMock(t,()=>{throw Error('No network')})
  assert.deepEqual(await c.discordCall('/api/discord/status'),{status:200,data:{enabled:true,account:null,authenticated:false,linkUrl:ORIGIN+'/'}})
  await assert.rejects(()=>c.discordCall('/api/discord/guilds'),{status:401})
  assert.equal(calls.length,0)
})
test('desktop sends bearer only to exact trusted HTTPS Discord route, never in returned data',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  const calls=remoteMock(t,(url,init)=>{
    assert.equal(url,ORIGIN+'/api/discord/command')
    assert.equal(init.redirect,'error')
    assert.equal(init.headers.Authorization,'Bearer '+ACCESS)
    assert.equal(init.headers['X-ESLL-Discord'],'1')
    assert.equal(init.method,'POST')
    assert.deepEqual(JSON.parse(init.body),{op:'pause',requestId:'test-req'})
    return Response.json({session:{playing:false}})
  })
  const r=await c.discordCall('/api/discord/command',{method:'POST',body:{op:'pause',requestId:'test-req'}})
  assert.deepEqual(r,{status:200,data:{session:{playing:false}}})
  assert.ok(!JSON.stringify(r).includes(ACCESS))
  assert.ok(!JSON.stringify(r).includes(REFRESH))
  assert.equal(calls.length,1)
})
test('desktop refuses HTTP, origin with query, credentials, fragment or path',async t=>{
  const c=client(t)
  useServer(t,ORIGIN)
  const calls=remoteMock(t,()=>{throw Error('No network')})
  for(const url of [
    'http://discord-connect.test.example',
    'http://localhost:8080', 'http://127.0.0.1:8081',
    'http://127.0.0.2:8080', 'http://[::1]:8080',
    'http://2130706433:8080', 'http://0x7f000001:8080',
    LOOPBACK+'/other', LOOPBACK+'?next=fake',
    'https://user:password@discord-connect.test.example',
    ORIGIN+'/other',
    ORIGIN+'?next=https://evil.example',
    ORIGIN+'#anchor'
  ]) {
    process.env.DISCORD_SERVER_URL=url
    await assert.rejects(()=>c.discordCall('/api/discord/status'),{status:503})
  }
  assert.equal(calls.length,0)
})
test('desktop route allowlist rejects traversal, external paths, callback and unknown commands',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  const calls=remoteMock(t,()=>{throw Error('No network')})
  for(const path of [
    'https://evil.example/api/discord/status','//evil.example/api/discord/status',
    '/api/esll-id/sync','/api/discord/auth/start','/api/discord/callback',
    '/api/discord/../auth/callback','/api/discord/guilds/1234/channels',
    '/api/discord/session/extra','/api/discord/status?next=https://evil.example',
    '/api/discord/%2e%2e'
  ]) await assert.rejects(()=>c.discordCall(path),{status:404})
  assert.equal(calls.length,0)
})
test('desktop preserves only the validated session id query parameter',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  const sessionId='a1234567-1234-1234-1234-123456789abc'
  const calls=remoteMock(t,(url)=>{
    assert.equal(url,ORIGIN+'/api/discord/session?sessionId='+sessionId)
    return Response.json({session:{sessionId}})
  })
  const r=await c.discordCall('/api/discord/session',{sessionId})
  assert.equal(r.data.session.sessionId,sessionId)
  await assert.rejects(()=>c.discordCall('/api/discord/session',{sessionId:'foo&target=https://evil.example'}),{status:400})
  assert.equal(calls.length,1)
})
test('desktop request cannot follow redirect to different origin',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  // Native fetch rejects redirects with redirect:error. Mock models that explicit
  // contract, and records the sole attempted URL without any external request.
  const calls=remoteMock(t,(url,init)=>{
    assert.equal(init.redirect,'error')
    throw new TypeError('redirect blocked in fixture')
  })
  await assert.rejects(()=>c.discordCall('/api/discord/status'),/redirect blocked/)
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,ORIGIN+'/api/discord/status')
})
test('desktop refreshes expired ESLL bearer once on upstream 401, no refresh token to Discord host',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  let attempts=0
  const calls=remoteMock(t,(url,init)=>{
    if(url===ISSUER+'/oauth/token'){
      assert.ok(init.body.includes('grant_type=refresh_token'))
      assert.ok(init.body.includes(REFRESH))
      return Response.json({access_token:'fixture-fresh-access-only',expires_in:3600})
    }
    assert.equal(url,ORIGIN+'/api/discord/status')
    assert.ok(!JSON.stringify(init.headers).includes(REFRESH))
    assert.ok(!String(init.body).includes(REFRESH))
    attempts++
    if(attempts===1){assert.equal(init.headers.Authorization,'Bearer '+ACCESS);return Response.json({}, {status:401})}
    assert.equal(init.headers.Authorization,'Bearer fixture-fresh-access-only')
    return Response.json({enabled:true,account:{id:'discord-test'}})
  })
  const result=await c.discordCall('/api/discord/status')
  assert.equal(result.status,200)
  assert.equal(result.data.linkUrl,ORIGIN+'/')
  assert.ok(!JSON.stringify(result).includes('fixture-fresh-access-only'))
  assert.equal(calls.length,3)
})

async function freePort(){
  const s=createServer()
  await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve)})
  const port=s.address().port
  await new Promise(resolve=>s.close(resolve))
  return port
}

async function startLocal(t,configured){
  const dir=mkdtempSync(join(tmpdir(),'esll-discord-local-entry-test-'))
  // Explicit project code files only: never copy real private-data or account files.
  const files=['local.mjs','catalog.mjs','presence.mjs','friends.mjs','esll-id.mjs','social.mjs','db.mjs','update.mjs','offline.mjs','party.mjs','ytstream.mjs','package.json','drizzle/0000_library.sql','web/matching.js']
  for(const name of files){
    const target=join(dir,name)
    mkdirSync(join(target,'..'),{recursive:true})
    copyFileSync(join(root,name),target)
  }
  mkdirSync(join(dir,'private-data'),{recursive:true})
  if(configured)writeFileSync(join(dir,'private-data','esll-id-session.json'),JSON.stringify(FIXTURE),{mode:0o600})
  // Block every external process launch and all network fetches in the child.
  // Local HTTP itself is exercised using a genuine loopback listener.
  writeFileSync(join(dir,'bootstrap.mjs'),`
    import cp from 'node:child_process'
    import {syncBuiltinESMExports} from 'node:module'
    import {appendFileSync} from 'node:fs'
    cp.spawn=(...args)=>{appendFileSync('effects.log','launch\\n'+JSON.stringify(args)+'\\n');return {unref(){}}}
    syncBuiltinESMExports()
    globalThis.fetch=async (url, init)=>{
      if(String(url)===${JSON.stringify(ORIGIN+'/api/discord/status')}){
        appendFileSync('effects.log',JSON.stringify({route:'status',bearer:init.headers.Authorization===${JSON.stringify('Bearer '+ACCESS)},redirect:init.redirect})+'\\n')
        return Response.json({enabled:true,authenticated:true,account:null})
      }
      throw Error('External network blocked by test fixture')
    }
    await import('./local.mjs')
  `)
  const port=await freePort().catch(e=>{rmSync(dir,{recursive:true,force:true});throw e})
  const env={...process.env,PORT:String(port)}
  delete env.ESLL_ENGINE
  delete env.NODE_OPTIONS
  delete env.DISCORD_SERVER_URL
  if(configured)env.DISCORD_SERVER_URL=typeof configured==='string'?configured:ORIGIN
  const child=spawn(process.execPath,['bootstrap.mjs'],{cwd:dir,env,stdio:['ignore','pipe','pipe']})
  t.after(async()=>{
    if(child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'close').catch(()=>{})}
    rmSync(dir,{recursive:true,force:true})
  })
  let stderr=''
  child.stderr.on('data',x=>{stderr=(stderr+x).slice(-2000)})
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Local test startup timeout')),5000)
    child.on('error',e=>{clearTimeout(timer);reject(e)})
    child.on('exit',code=>{clearTimeout(timer);reject(new Error('Local test server exited '+code+' '+stderr))})
    child.stdout.on('data',chunk=>{
      if(String(chunk).includes('http://127.0.0.1:'+port)){clearTimeout(timer);resolve()}
    })
  })
  return {origin:'http://127.0.0.1:'+port,dir,effects:()=>existsSync(join(dir,'effects.log'))?readFileSync(join(dir,'effects.log'),'utf8'):''}
}
function localFetch(o,path,opts={},fetchImpl=globalThis.fetch){
  return fetchImpl(o.origin+'/api/discord/'+path,{...opts,redirect:'manual',signal:AbortSignal.timeout(5000)})
}

test('local HTTP entrypoint: disabled status is safe, GET auth/start never launches browser',async t=>{
  const o=await startLocal(t,false)
  const status=await localFetch(o,'status')
  assert.equal(status.status,200)
  assert.deepEqual(await status.json(),{enabled:false,account:null})
  const denied=await localFetch(o,'auth/start')
  assert.equal(denied.status,405)
  assert.equal(o.effects(),'')
})

test('local HTTP entrypoint: configured status uses mock server; exact Origin and custom header required before POST browser launch',async t=>{
  const o=await startLocal(t,true)
  const status=await localFetch(o,'status')
  assert.equal(status.status,200)
  const data=await status.json()
  assert.equal(data.linkUrl,ORIGIN+'/')
  assert.ok(!JSON.stringify(data).includes(ACCESS))
  assert.deepEqual(JSON.parse(o.effects().trim()),{route:'status',bearer:true,redirect:'error'})
  assert.equal((await localFetch(o,'auth/start')).status,405)
  for(const headers of [
    {'Content-Type':'application/json','X-ESLL-Discord':'1',Origin:'https://evil.example'},
    {'Content-Type':'application/json',Origin:o.origin},
    {'Content-Type':'application/jsonp','X-ESLL-Discord':'1',Origin:o.origin}
  ]) assert.equal((await localFetch(o,'auth/start',{method:'POST',headers,body:'{}'})).status,403)
  assert.ok(!o.effects().includes('launch'))
  const allowed=await localFetch(o,'auth/start',{method:'POST',headers:{'Content-Type':'application/json','X-ESLL-Discord':'1',Origin:o.origin},body:'{}'})
  assert.equal(allowed.status,200)
  assert.deepEqual(await allowed.json(),{authUrl:ORIGIN+'/',opened:true})
  assert.ok(o.effects().includes('launch\n'))
})

test('both exact explicit loopback development origins are accepted; public HTTP or other loopback not accepted',()=>{
  assert.equal(discordServerOrigin(LOOPBACK).origin,LOOPBACK)
  assert.equal(discordServerOrigin(LOOPBACK+'/').origin,LOOPBACK)
  assert.equal(discordServerOrigin(ESLL_LOOPBACK).origin,ESLL_LOOPBACK)
  assert.equal(discordServerOrigin(ESLL_LOOPBACK+'/').origin,ESLL_LOOPBACK)
  assert.equal(discordServerOrigin(ORIGIN).origin,ORIGIN)
  for(const raw of [
    '', 'not a URL', 'http://example.test:8080', 'http://localhost:8080',
    'http://127.0.0.2:8080', 'http://[::1]:8080', 'http://127.1:8080',
    'http://2130706433:8080', 'http://0x7f000001:8080',
    'http://127.0.0.1:80', 'http://127.0.0.1:8081', 'http://127.0.0.1:5197', 'http://localhost:5195',
    'http://user:pass@127.0.0.1:8080', LOOPBACK+'/path/..',
    LOOPBACK+'?q=x', LOOPBACK+'#hash', ESLL_LOOPBACK+'?q=x', ESLL_LOOPBACK+'/path/..',
  ])assert.throws(()=>discordServerOrigin(raw),{status:503})
})

for(const origin of [LOOPBACK, ESLL_LOOPBACK])test('development desktop bearer stays on exact direct '+origin+' endpoint; browser launch and redirects remain controlled',async t=>{
  const port=Number(new URL(origin).port)
  const requests=[]
  const localServer=createHttpServer(async(req,res)=>{
    const chunks=[]
    for await(const part of req)chunks.push(part)
    const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString('utf8')):null
    requests.push({
      method:req.method,path:req.url,host:req.headers.host,remote:req.socket.remoteAddress,
      bearer:req.headers.authorization==='Bearer '+ACCESS,
      custom:req.headers['x-esll-discord'],body,
    })
    if(req.url==='/api/discord/guilds'){
      res.writeHead(302,{Location:'https://redirect-target.test.example/never'})
      return res.end()
    }
    res.writeHead(200,{'Content-Type':'application/json'})
    return res.end(JSON.stringify(req.url==='/api/discord/status'
      ? {enabled:true,authenticated:true,account:null}
      : {session:{playing:false}}))
  })
  // Never connect to a pre-existing service on the fixed port: if the authorized
  // dev port is occupied, skip this socket test rather than sending any fixture.
  try{await new Promise((resolve,reject)=>{
    localServer.once('error',reject);localServer.listen(port,'127.0.0.1',resolve)
  })}catch(e){if(e.code==='EADDRINUSE'||e.code==='EACCES'){t.skip('Fixed local dev port unavailable: '+e.code);return}throw e}
  t.after(()=>new Promise(resolve=>{localServer.close(resolve);localServer.closeAllConnections()}))
  useServer(t,origin)
  const c=client(t)
  const originalFetch=globalThis.fetch
  const outbound=remoteMock(t,()=>{throw Error('fetch/proxy/external network forbidden in loopback test')})
  const status=await c.discordCall('/api/discord/status')
  assert.equal(status.status,200)
  assert.equal(status.data.linkUrl,origin+'/')
  assert.ok(!JSON.stringify(status).includes(ACCESS))
  assert.equal((await c.discordCall('/api/discord/command',{method:'POST',body:{op:'pause'}})).status,200)
  await assert.rejects(()=>c.discordCall('/api/discord/guilds'),{status:502})
  assert.equal(outbound.length,0)
  assert.deepEqual(requests.map(r=>r.path),['/api/discord/status','/api/discord/command','/api/discord/guilds'])
  Object.values(requests).forEach(r=>{
    assert.equal(r.host,'127.0.0.1:'+port)
    assert.equal(r.remote,'127.0.0.1')
    assert.ok(r.bearer)
    assert.equal(r.custom,'1')
  })
  assert.deepEqual(requests[1].body,{op:'pause'})
  const o=await startLocal(t,origin)
  const httpStatus=await localFetch(o,'status',{},originalFetch)
  assert.equal(httpStatus.status,200)
  assert.equal((await httpStatus.json()).linkUrl,origin+'/')
  assert.equal((await localFetch(o,'auth/start',{},originalFetch)).status,405)
  assert.equal(o.effects(),'')
  const opened=await localFetch(o,'auth/start',{method:'POST',headers:{'Content-Type':'application/json','X-ESLL-Discord':'1',Origin:o.origin},body:'{}'},originalFetch)
  assert.equal(opened.status,200)
  assert.deepEqual(await opened.json(),{authUrl:origin+'/',opened:true})
  assert.ok(o.effects().includes(origin+'/'))
  assert.equal(outbound.length,0)
})
