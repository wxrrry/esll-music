import { test } from 'node:test'
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createEsllIdClient, discordServerOrigin, desktopDiscordTarget, isDiscordDesktopConfigured } from '../esll-id.mjs'

const ORIGIN = 'https://discord-connect.test.example'
const LOOPBACK = 'http://127.0.0.1:8080'
const ESLL_LOOPBACK = 'http://127.0.0.1:5195'
const ISSUER = 'https://id.test.example'
const ACCESS = 'fixture-only-not-a-real-access-token'
const REFRESH = 'fixture-only-not-a-real-refresh-token'
const FLOW = 'f'.repeat(43)
const STATE = 's'.repeat(43)
const CHALLENGE = 'c'.repeat(43)
const DISCORD_ID = '123456789012345678'
const CANDIDATE={id:DISCORD_ID,username:'candidate',globalName:'Candidate',avatarUrl:'https://cdn.discordapp.com/avatars/'+DISCORD_ID+'/'+'a'.repeat(32)+'.png?size=128'}
function oauthUrl(origin=ORIGIN){
  const u=new URL('https://discord.com/oauth2/authorize')
  u.search=new URLSearchParams({response_type:'code',client_id:DISCORD_ID,redirect_uri:origin+'/api/discord/callback',code_challenge_method:'S256',code_challenge:CHALLENGE,scope:'identify guilds',state:STATE,prompt:'consent'})
  return u.href
}
const FIXTURE = {accessToken:ACCESS,refreshToken:REFRESH,expiresAt:Date.now()+3600000,user:{id:'fixture-esll'}}
const root = fileURLToPath(new URL('../',import.meta.url))
function useServer(t,url) {
  const prior=process.env.DISCORD_SERVER_URL
  if(url===undefined)delete process.env.DISCORD_SERVER_URL
  else process.env.DISCORD_SERVER_URL=url
  t.after(()=>{if(prior===undefined)delete process.env.DISCORD_SERVER_URL;else process.env.DISCORD_SERVER_URL=prior})
}
function client(t,session=true,localMarker=null){
  const dir=mkdtempSync(join(tmpdir(),'esll-desktop-proxy-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  if(session)writeFileSync(join(dir,'esll-id-session.json'),JSON.stringify(FIXTURE),{mode:0o600})
  if(localMarker)writeFileSync(join(dir,'discord-desktop.json'),JSON.stringify(localMarker),{mode:0o600})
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
    '/api/esll-id/sync','/api/discord/callback','/api/discord/auth/unknown',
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

async function startLocal(t,configured,{maliciousStart=false,buildOrigin,localMarker,statusCode=200}={}){
  const dir=mkdtempSync(join(tmpdir(),'esll-discord-local-entry-test-'))
  // Explicit project code files only: never copy real private-data or account files.
  const files=['local.mjs','catalog.mjs','presence.mjs','friends.mjs','esll-id.mjs','social.mjs','db.mjs','update.mjs','offline.mjs','party.mjs','ytstream.mjs','package.json','drizzle/0000_library.sql','web/matching.js']
  for(const name of files){
    const target=join(dir,name)
    mkdirSync(join(target,'..'),{recursive:true})
    copyFileSync(join(root,name),target)
  }
  mkdirSync(join(dir,'private-data'),{recursive:true})
  if(configured||buildOrigin||localMarker)writeFileSync(join(dir,'private-data','esll-id-session.json'),JSON.stringify(FIXTURE),{mode:0o600})
  if(localMarker)writeFileSync(join(dir,'private-data','discord-desktop.json'),JSON.stringify(localMarker),{mode:0o600})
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
        return Response.json(${statusCode}===200?{enabled:true,authenticated:true,account:null}:{error:'Legacy backend failure'},{status:${statusCode}})
      }
      const target=new URL(String(url))
      if(target.origin===${JSON.stringify(ORIGIN)}&&target.pathname==='/api/discord/eligibility'){
        appendFileSync('effects.log',JSON.stringify({route:target.pathname,query:target.search,method:init.method,bearer:init.headers.Authorization===${JSON.stringify('Bearer '+ACCESS)},redirect:init.redirect})+'\\n')
        return Response.json({tracks:target.searchParams.getAll('key').map(key=>({key,status:'manifest'}))})
      }
      if(target.origin===${JSON.stringify(ORIGIN)}&&target.pathname.startsWith('/api/discord/auth/')){
        appendFileSync('effects.log',JSON.stringify({route:target.pathname,query:target.search,method:init.method,body:init.body?JSON.parse(init.body):null,bearer:init.headers.Authorization===${JSON.stringify('Bearer '+ACCESS)},redirect:init.redirect})+'\\n')
        if(target.pathname.endsWith('/start'))return Response.json({authUrl:${JSON.stringify(maliciousStart?'https://evil.test.example/authorize':oauthUrl())},flowId:${JSON.stringify(FLOW)},accessToken:'do-not-return'})
        if(target.pathname.endsWith('/pending'))return Response.json({status:'ready',account:{... ${JSON.stringify(CANDIDATE)},token:'do-not-return'},refreshToken:'do-not-return'})
        if(target.pathname.endsWith('/confirm'))return Response.json({account:${JSON.stringify(CANDIDATE)},token:'do-not-return'})
        if(target.pathname.endsWith('/cancel'))return Response.json({ok:true,revoked:true,token:'do-not-return'})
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
  delete env.ESLL_DESKTOP_DISCORD_ORIGIN
  delete env.ESLL_LOCAL_HOST_PROOF_KEY
  if(buildOrigin)env.ESLL_DESKTOP_DISCORD_ORIGIN=buildOrigin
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
  assert.deepEqual(await allowed.json(),{authUrl:oauthUrl(),flowId:FLOW,opened:true})
  assert.ok(o.effects().includes('launch\n'))
  assert.ok(o.effects().includes('https://discord.com/oauth2/authorize'))
  assert.ok(!o.effects().includes('evil.example'))
  const startRecord=o.effects().split('\n').filter(line=>line.startsWith('{')).map(JSON.parse).find(x=>x.route==='/api/discord/auth/start')
  assert.deepEqual(startRecord.body,{mode:'detached'})
  assert.equal(startRecord.bearer,true)
  assert.equal(startRecord.redirect,'error')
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
      : req.url==='/api/discord/auth/start'
        ? {authUrl:oauthUrl(origin),flowId:FLOW}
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
  assert.deepEqual(await opened.json(),{authUrl:oauthUrl(origin),flowId:FLOW,opened:true})
  assert.ok(o.effects().includes('https://discord.com/oauth2/authorize'))
  assert.equal(requests.at(-1).path,'/api/discord/auth/start')
  assert.deepEqual(requests.at(-1).body,{mode:'detached'})
  assert.equal(requests.at(-1).bearer,true)
  assert.equal(outbound.length,0)
})

test('detached proxy forces the mode, preserves only verified OAuth URL and opaque flow; no bearer in JS',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  const calls=remoteMock(t,(url,init)=>{
    assert.equal(url,ORIGIN+'/api/discord/auth/start')
    assert.equal(init.redirect,'error')
    assert.equal(init.headers.Authorization,'Bearer '+ACCESS)
    assert.deepEqual(JSON.parse(init.body),{mode:'detached'})
    return Response.json({authUrl:oauthUrl(),flowId:FLOW,accessToken:ACCESS,refreshToken:REFRESH})
  })
  const r=await c.discordCall('/api/discord/auth/start',{method:'POST',body:{mode:'web',redirect_uri:'https://evil.test.example'}})
  assert.deepEqual(r,{status:200,data:{authUrl:oauthUrl(),flowId:FLOW}})
  assert.equal(calls.length,1)
  await assert.rejects(()=>c.discordCall('/api/discord/auth/start'),{status:405})
  assert.equal(calls.length,1)
})

test('detached proxy constructs pending query and projects candidate metadata; validates confirm and cancel',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  const calls=remoteMock(t,(url,init)=>{
    assert.equal(init.headers.Authorization,'Bearer '+ACCESS)
    assert.equal(init.redirect,'error')
    if(url.endsWith('/auth/pending?flowId='+FLOW)){
      assert.equal(init.method,'GET');assert.equal(init.body,undefined)
      return Response.json({status:'ready',account:{...CANDIDATE,token:ACCESS},refreshToken:REFRESH})
    }
    if(url.endsWith('/auth/confirm')){
      assert.deepEqual(JSON.parse(init.body),{flowId:FLOW,discordId:DISCORD_ID})
      return Response.json({account:{...CANDIDATE,token:ACCESS},accessToken:ACCESS})
    }
    if(url.endsWith('/auth/cancel')){
      assert.deepEqual(JSON.parse(init.body),{flowId:FLOW})
      return Response.json({ok:true,revoked:true,token:ACCESS})
    }
    throw Error('Unexpected mocked route')
  })
  assert.deepEqual((await c.discordCall('/api/discord/auth/pending',{flowId:FLOW})).data,{status:'ready',account:CANDIDATE})
  assert.deepEqual((await c.discordCall('/api/discord/auth/confirm',{method:'POST',body:{flowId:FLOW,discordId:DISCORD_ID,token:'evil'}})).data,{account:CANDIDATE})
  assert.deepEqual((await c.discordCall('/api/discord/auth/cancel',{method:'POST',body:{flowId:FLOW,mode:'web'}})).data,{ok:true,revoked:true})
  for(const flowId of ['', 'short', FLOW+'&next=https://evil.example', 'x'.repeat(129)]){
    await assert.rejects(()=>c.discordCall('/api/discord/auth/pending',{flowId}),{status:400})
    await assert.rejects(()=>c.discordCall('/api/discord/auth/cancel',{method:'POST',body:{flowId}}),{status:400})
  }
  await assert.rejects(()=>c.discordCall('/api/discord/auth/confirm',{method:'POST',body:{flowId:FLOW,discordId:'not-snowflake'}}),{status:400})
  await assert.rejects(()=>c.discordCall('/api/discord/auth/pending',{method:'POST',flowId:FLOW}),{status:405})
  await assert.rejects(()=>c.discordCall('/api/discord/auth/pending?flowId='+FLOW),{status:404})
  assert.equal(calls.length,3)
})

test('detached pending projects only allowlisted OAuth failure reasons and preserves legacy expiration',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  const allowed=['declined','token_timeout','token_network','token_client_rejected','token_grant_rejected','token_rejected','token_invalid','profile_timeout','profile_network','profile_rejected','profile_invalid','account_conflict','busy','server_error']
  const responses=[...allowed.map(reason=>({status:'failed',reason,error:ACCESS,account:CANDIDATE,token:REFRESH})),{status:'expired',reason:ACCESS,token:REFRESH},...['unknown',ACCESS,null,{},['declined'],undefined].map(reason=>({status:'failed',reason,token:REFRESH}))]
  remoteMock(t,()=>Response.json(responses.shift()))
  for(const reason of allowed){
    const result=await c.discordCall('/api/discord/auth/pending',{flowId:FLOW})
    assert.deepEqual(result,{status:200,data:{status:'failed',reason}})
  }
  assert.deepEqual((await c.discordCall('/api/discord/auth/pending',{flowId:FLOW})).data,{status:'expired'})
  while(responses.length)await assert.rejects(()=>c.discordCall('/api/discord/auth/pending',{flowId:FLOW}),e=>e.status===502&&!e.message.includes(ACCESS)&&!e.message.includes(REFRESH))
})

test('detached proxy rejects hostile authorize URL, redirect URI, duplicate parameters and unsafe scope',async t=>{
  useServer(t,ORIGIN)
  const c=client(t)
  const urls=[
    oauthUrl().replace('https://discord.com/','https://discord.com.evil.example/'),
    oauthUrl().replace('https://discord.com/','https://user@discord.com/'),
    oauthUrl().replace('/oauth2/authorize','/other'),
    oauthUrl().replace('https://','http://'),
    oauthUrl()+'&state='+STATE,
    oauthUrl()+'#fragment',
    oauthUrl().replace('identify+guilds','identify+email'),
    oauthUrl().replace('S256','plain'),
    oauthUrl().replace(encodeURIComponent(ORIGIN+'/api/discord/callback'),encodeURIComponent('https://evil.example/callback'))
  ]
  const calls=remoteMock(t,()=>Response.json({authUrl:urls.shift(),flowId:FLOW}))
  const attempts=urls.length
  for(let i=0;i<attempts;i++)await assert.rejects(()=>c.discordCall('/api/discord/auth/start',{method:'POST'}),{status:502})
  assert.equal(calls.length,attempts)
})

test('detached local HTTP flow forwards valid pending/confirm/cancel only to the authenticated origin',async t=>{
  const o=await startLocal(t,true)
  const headers={'Content-Type':'application/json','X-ESLL-Discord':'1',Origin:o.origin}
  const bad=[
    'auth/pending','auth/pending?flowId=short','auth/pending?flowId='+FLOW+'&flowId='+FLOW,
    'auth/pending?flowId='+FLOW+'&next=https://evil.example'
  ]
  for(const route of bad)assert.equal((await localFetch(o,route)).status,400)
  for(const route of ['auth/confirm','auth/cancel'])assert.equal((await localFetch(o,route)).status,405)
  assert.equal((await localFetch(o,'auth/confirm',{method:'POST',headers,body:JSON.stringify({flowId:FLOW,discordId:'bad'})})).status,400)
  assert.equal((await localFetch(o,'auth/cancel',{method:'POST',headers,body:'{'})).status,400)
  assert.equal((await localFetch(o,'auth/start?next=https://evil.example',{method:'POST',headers,body:'{}'})).status,400)
  assert.equal(o.effects(),'')
  const ready=await localFetch(o,'auth/pending?flowId='+FLOW)
  assert.equal(ready.status,200)
  assert.deepEqual(await ready.json(),{status:'ready',account:CANDIDATE})
  const confirmed=await localFetch(o,'auth/confirm',{method:'POST',headers,body:JSON.stringify({flowId:FLOW,discordId:DISCORD_ID})})
  assert.deepEqual(await confirmed.json(),{account:CANDIDATE})
  const cancelled=await localFetch(o,'auth/cancel',{method:'POST',headers,body:JSON.stringify({flowId:FLOW})})
  assert.deepEqual(await cancelled.json(),{ok:true,revoked:true})
  const effects=o.effects().trim().split('\n').map(JSON.parse)
  assert.equal(effects.length,3)
  assert.deepEqual(effects.map(x=>x.route),['/api/discord/auth/pending','/api/discord/auth/confirm','/api/discord/auth/cancel'])
  assert.ok(effects.every(x=>x.bearer&&x.redirect==='error'))
  assert.equal(effects[0].query,'?flowId='+FLOW)
  assert.ok(!o.effects().includes('launch'))
})

test('detached local HTTP never opens an untrusted upstream OAuth URL',async t=>{
  const o=await startLocal(t,true,{maliciousStart:true})
  const headers={'Content-Type':'application/json','X-ESLL-Discord':'1',Origin:o.origin}
  const r=await localFetch(o,'auth/start',{method:'POST',headers,body:'{}'})
  assert.equal(r.status,502)
  const result=await r.json()
  assert.ok(!JSON.stringify(result).includes('evil.test.example'))
  assert.ok(!o.effects().includes('launch'))
  assert.ok(o.effects().includes('/api/discord/auth/start'))
})

const MANAGED_LOCAL={mode:'local-test',origin:LOOPBACK}
const LOCAL_PROOF='a'.repeat(64)
function localDesktopEnv(t,{buildOrigin,proofKey}={}){
  useServer(t,undefined)
  const pairs=[['ESLL_DESKTOP_DISCORD_ORIGIN',buildOrigin],['ESLL_LOCAL_HOST_PROOF_KEY',proofKey]]
  for(const [name,value] of pairs){
    const previous=process.env[name]
    if(value===undefined)delete process.env[name]
    else process.env[name]=value
    t.after(()=>{if(previous===undefined)delete process.env[name];else process.env[name]=previous})
  }
}
function markerDir(t){
  const dir=mkdtempSync(join(tmpdir(),'esll-discord-marker-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
test('desktop installed build origin is explicit HTTPS; absent config stays disabled; env override keeps compatibility',t=>{
  const dir=markerDir(t)
  assert.equal(desktopDiscordTarget(dir,{}),null)
  assert.equal(isDiscordDesktopConfigured(dir,{}),false)
  assert.equal(desktopDiscordTarget(dir,{ESLL_DESKTOP_DISCORD_ORIGIN:ORIGIN}).base.origin,ORIGIN)
  assert.equal(isDiscordDesktopConfigured(dir,{ESLL_DESKTOP_DISCORD_ORIGIN:ORIGIN}),true)
  assert.equal(desktopDiscordTarget(dir,{ESLL_DESKTOP_DISCORD_ORIGIN:ORIGIN,DISCORD_SERVER_URL:''}),null)
  assert.equal(desktopDiscordTarget(dir,{ESLL_DESKTOP_DISCORD_ORIGIN:ORIGIN,DISCORD_SERVER_URL:ESLL_LOOPBACK}).base.origin,ESLL_LOOPBACK)
  for(const invalid of [LOOPBACK,ORIGIN+'/a',ORIGIN+'/a/..','https://user@discord-connect.test.example',ORIGIN+'?a=1',ORIGIN+'#anchor'])
    assert.throws(()=>desktopDiscordTarget(dir,{ESLL_DESKTOP_DISCORD_ORIGIN:invalid}),{status:503})
})
test('managed local marker is narrow, opt-in and fails closed before any network without ephemeral key',async t=>{
  localDesktopEnv(t,{buildOrigin:ORIGIN})
  const c=client(t,true,MANAGED_LOCAL)
  const calls=remoteMock(t,()=>{throw Error('Network forbidden')})
  assert.equal(c.discordConfigured(),true)
  await assert.rejects(()=>c.discordCall('/api/discord/status'),{status:503})
  assert.equal(calls.length,0)
  const dir=markerDir(t), file=join(dir,'discord-desktop.json')
  for(const marker of [{mode:'local-test',origin:ORIGIN},{mode:'local-test',origin:ESLL_LOOPBACK},{...MANAGED_LOCAL,command:'evil.exe'},{mode:'production',origin:LOOPBACK}]){
    writeFileSync(file,JSON.stringify(marker))
    assert.throws(()=>desktopDiscordTarget(dir,{ESLL_LOCAL_HOST_PROOF_KEY:LOCAL_PROOF,ESLL_DESKTOP_DISCORD_ORIGIN:ORIGIN}),{status:503})
  }
  writeFileSync(file,JSON.stringify(MANAGED_LOCAL))
  assert.equal(desktopDiscordTarget(dir,{ESLL_LOCAL_HOST_PROOF_KEY:LOCAL_PROOF}).proofKey,LOCAL_PROOF)
})
test('installed local HTTP entrypoint: configured build origin works without DISCORD_SERVER_URL',async t=>{
  const o=await startLocal(t,false,{buildOrigin:ORIGIN})
  const r=await localFetch(o,'status')
  assert.equal(r.status,200)
  assert.equal((await r.json()).enabled,true)
  const effects=o.effects().trim().split('\n').map(x=>JSON.parse(x))
  assert.equal(effects[0].bearer,true)
  assert.equal(effects[0].redirect,'error')
})
test('installed local HTTP entrypoint: unavailable managed host is configured, not disabled',async t=>{
  const o=await startLocal(t,false,{localMarker:MANAGED_LOCAL})
  const r=await localFetch(o,'status')
  assert.equal(r.status,503)
  assert.equal((await r.json()).configured,true)
  assert.equal(o.effects(),'')
})
for(const scenario of ['valid','foreign','closed'])test('managed local host proof: '+scenario,async t=>{
  localDesktopEnv(t,{proofKey:LOCAL_PROOF})
  const c=client(t,true,MANAGED_LOCAL)
  const requests=[]
  const host=createHttpServer((req,res)=>{
    const u=new URL(req.url,LOOPBACK)
    requests.push({path:u.pathname,auth:req.headers.authorization,socket:req.socket})
    res.setHeader('content-type','application/json')
    if(u.pathname==='/api/discord/local-proof'){
      const nonce=u.searchParams.get('nonce')
      assert.match(nonce,/^[a-f0-9]{64}$/)
      const proof=scenario==='foreign'?'0'.repeat(64):createHmac('sha256',Buffer.from(LOCAL_PROOF,'hex')).update(nonce).digest('hex')
      if(scenario==='closed')res.setHeader('connection','close')
      res.end(JSON.stringify({proof}))
      return
    }
    res.end(JSON.stringify({enabled:true,authenticated:true,account:null}))
  })
  await new Promise((resolve,reject)=>{host.once('error',reject);host.listen(8080,'127.0.0.1',resolve)})
  t.after(()=>new Promise(resolve=>{host.closeAllConnections();host.close(resolve)}))
  if(scenario==='valid'){
    const result=await c.discordCall('/api/discord/status')
    assert.equal(result.status,200)
    assert.equal(result.data.enabled,true)
    assert.equal(requests.length,2)
    assert.equal(requests[0].auth,undefined)
    assert.equal(requests[1].auth,'Bearer '+ACCESS)
    assert.equal(requests[0].socket,requests[1].socket)
    assert.equal((await c.discordCall('/api/discord/status')).status,200)
    assert.equal(requests.length,4)
  }else{
    await assert.rejects(()=>c.discordCall('/api/discord/status'),{status:502})
    assert.equal(requests.filter(r=>r.auth).length,0)
    assert.equal(requests[0].path,'/api/discord/local-proof')
  }
})

test('managed local host restart: an old desktop cannot authenticate a replacement listener, fresh proof is required',async t=>{
  localDesktopEnv(t,{proofKey:LOCAL_PROOF})
  const staleClient=client(t,true,MANAGED_LOCAL)
  const requests=[]
  let server
  async function start(proofKey){
    server=createHttpServer((req,res)=>{
      const u=new URL(req.url,LOOPBACK)
      requests.push({path:u.pathname,auth:req.headers.authorization})
      res.setHeader('content-type','application/json')
      if(u.pathname==='/api/discord/local-proof'){
        const proof=createHmac('sha256',Buffer.from(proofKey,'hex')).update(u.searchParams.get('nonce')).digest('hex')
        res.end(JSON.stringify({proof}))
      }else res.end(JSON.stringify({enabled:true,account:null}))
    })
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(8080,'127.0.0.1',resolve)})
  }
  async function stop(){
    if(!server)return
    const old=server
    server=null
    await new Promise(resolve=>{old.closeAllConnections();old.close(resolve)})
  }
  t.after(stop)
  await start(LOCAL_PROOF)
  assert.equal((await staleClient.discordCall('/api/discord/status')).status,200)
  await stop()
  const freshKey='b'.repeat(64)
  await start(freshKey)
  const previous=requests.length
  await assert.rejects(()=>staleClient.discordCall('/api/discord/status'),{status:502})
  assert.equal(requests.slice(previous).filter(r=>r.auth).length,0)
  process.env.ESLL_LOCAL_HOST_PROOF_KEY=freshKey
  const freshClient=client(t,true,MANAGED_LOCAL)
  assert.equal((await freshClient.discordCall('/api/discord/status')).status,200)
})

for(const status of [500,502,404])test('configured desktop status preserves legacy backend HTTP '+status+' semantics',async t=>{
  const o=await startLocal(t,false,{buildOrigin:ORIGIN,statusCode:status})
  const r=await localFetch(o,'status')
  assert.equal(r.status,status)
  const data=await r.json()
  assert.equal(data.configured,status>=500?true:undefined)
  assert.equal(data.error,'Legacy backend failure')
})


test('local HTTP eligibility proxies repeated keys only to trusted origin, no voice or network outside fixture',async t=>{
  const o=await startLocal(t,true)
  const keys=['sc:/artist/track','au:sample']
  const query=new URLSearchParams(keys.map(key=>['key',key])).toString()
  for(const route of ['eligibility','eligibility?key=','eligibility?key=ok&next=evil','eligibility?'+Array.from({length:101},(_,i)=>'key='+i).join('&')])assert.equal((await localFetch(o,route)).status,400)
  assert.equal(o.effects(),'')
  const r=await localFetch(o,'eligibility?'+query)
  assert.equal(r.status,200)
  assert.deepEqual(await r.json(),{tracks:keys.map(key=>({key,status:'manifest'}))})
  const effects=o.effects().trim().split('\n').map(JSON.parse)
  assert.deepEqual(effects,[{route:'/api/discord/eligibility',query:'?'+query,method:'GET',bearer:true,redirect:'error'}])
})
