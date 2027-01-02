import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createDiscordAuth, publicDiscordAuthFailure } from './auth.mjs'

const CLIENT_ID = '123456789012345678'
const DISCORD_ID = '111111111111111111'
const GUILD_ID = '222222222222222222'
const USER = 'esll-user-one'
const SID = 'web-session-one'
const REDIRECT = 'https://test.example/api/discord/callback'
const KEY = Buffer.alloc(32, 7)
const TOKEN = 'fake-access-secret-not-a-real-credential'
const REFRESH = 'fake-refresh-secret-not-a-real-credential'
const account = { id: DISCORD_ID, username: 'test-listener', global_name: 'Listener', avatar: 'a'.repeat(32) }
const token = { access_token: TOKEN, refresh_token: REFRESH, expires_in: 3600, token_type: 'Bearer', scope: 'identify guilds' }
const json = (body, status = 200) => Response.json(body, { status })

function setup(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'esll-discord-auth-test-'))
  let time = 1700000000000
  let calls = []
  let current = null
  let config = {
    dataDir: dir, clientId: CLIENT_ID, clientSecret: 'fake-client-secret',
    redirectUri: REDIRECT, tokenKey: KEY, now: () => time, defaults: opts.defaults,
    fetchImpl: async (url, init) => {
      calls.push({url, init})
      if (opts.fetchImpl) {
        const supplied = await opts.fetchImpl(url, init)
        if (supplied) return supplied
      }
      if (url.endsWith('/oauth2/token')) return json(token)
      if (url.endsWith('/users/@me')) return json(account)
      if (url.includes('/users/@me/guilds?')) return json([{id:GUILD_ID, name:'Test server', icon:'b'.repeat(32), permissions:'32', owner:false}])
      if (url.endsWith('/oauth2/token/revoke')) return new Response(null, {status:200})
      throw new Error('Unexpected mocked route')
    }
  }
  const restart = (key, defaults=config.defaults) => {
    current?.close()
    current = createDiscordAuth({...config, tokenKey: key ?? KEY,defaults})
    return current
  }
  current = createDiscordAuth(config)
  t.after(() => { current?.close(); rmSync(dir, {recursive:true, force:true}) })
  return { get auth(){ return current }, dir, calls, advance: ms => { time += ms }, restart }
}
function authStart(auth, userId = USER, sid = SID) {
  return new URL(auth.start({userId,sid}).authUrl)
}
function finish(auth, u, userId = USER, sid = SID) {
  return auth.callback({code:'fake-code', state:u.searchParams.get('state'), userId, sid})
}

test('OAuth state and S256 PKCE are one-time, session- and user-bound, encrypted at rest', async t => {
  const a = setup(t)
  const u = authStart(a.auth)
  assert.equal(u.origin, 'https://discord.com')
  assert.equal(u.searchParams.get('scope'), 'identify guilds')
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(u.searchParams.get('redirect_uri'), REDIRECT)
  assert.equal(u.searchParams.get('client_secret'), null)
  const rawFlow = readFileSync(join(a.dir,'discord-auth.sqlite'))
  assert.ok(!rawFlow.includes(Buffer.from(u.searchParams.get('state'))))
  await assert.rejects(() => finish(a.auth,u,'other-user',SID), {status:400})
  await assert.rejects(() => finish(a.auth,u,USER,'other-session'), {status:400})
  assert.equal(a.calls.length, 0)
  assert.equal((await finish(a.auth,u)).id, DISCORD_ID)
  const request = a.calls[0].init
  const verifier = request.body.get('code_verifier')
  assert.equal(createHash('sha256').update(verifier).digest('base64url'),u.searchParams.get('code_challenge'))
  assert.equal(request.body.get('grant_type'),'authorization_code')
  assert.match(request.headers.Authorization,/^Basic /)
  await assert.rejects(() => finish(a.auth,u), {status:400})
  const bytes = readFileSync(join(a.dir,'discord-auth.sqlite'))
  assert.ok(!bytes.includes(Buffer.from(TOKEN)))
  assert.ok(!bytes.includes(Buffer.from(REFRESH)))
  assert.ok(!bytes.includes(Buffer.from(verifier)))
  assert.equal(a.auth.me(USER).username, account.username)
  assert.ok(!JSON.stringify(a.auth.me(USER)).includes(TOKEN))
  assert.equal(a.auth.me('other-user'),null)
})

test('old, expired and superseded flow states fail without contacting Discord', async t => {
  const a = setup(t)
  const old = authStart(a.auth)
  const newest = authStart(a.auth)
  assert.notEqual(old.searchParams.get('state'),newest.searchParams.get('state'))
  await assert.rejects(() => finish(a.auth,old), {status:400})
  a.advance(10*60*1000)
  await assert.rejects(() => finish(a.auth,newest), {status:400})
  assert.equal(a.calls.length,0)
})

test('one-to-one account link does not overwrite another ESLL ID', async t => {
  const a = setup(t)
  await finish(a.auth,authStart(a.auth))
  await assert.rejects(() => finish(a.auth,authStart(a.auth,'other','sid-2'),'other','sid-2'), {status:409})
  assert.equal(a.auth.me('other'),null)
  assert.equal(a.auth.me(USER).id,DISCORD_ID)
  assert.equal(a.auth.ownerForDiscordId(DISCORD_ID),USER)
  assert.equal(a.auth.ownerForDiscordId('555555555555555555'),null)
  assert.equal(a.auth.ownerForDiscordId(null),null)
})

test('Discord guilds are scoped to linked account; tokens refresh and persist across restart', async t => {
  let refreshes = 0
  const a = setup(t,{fetchImpl:async(url,init)=>{
    if(url.endsWith('/oauth2/token')&&init.body.get('grant_type')==='refresh_token'){
      refreshes++
      assert.equal(init.body.get('refresh_token'),REFRESH)
      return json({...token,access_token:'refreshed-fake-token'})
    }
    return null
  }})
  await finish(a.auth,authStart(a.auth))
  await assert.rejects(()=>a.auth.guilds('other'),{status:401})
  a.advance(3600*1000)
  a.restart()
  const guilds=await Promise.all([a.auth.guilds(USER),a.auth.guilds(USER)])
  assert.equal(refreshes,1)
  assert.equal(guilds[0][0].id,GUILD_ID)
  assert.ok(guilds[0][0].iconUrl.startsWith('https://cdn.discordapp.com/'))
  const last=a.calls.at(-1)
  assert.equal(last.init.headers.Authorization,'Bearer refreshed-fake-token')
  assert.ok(!JSON.stringify(guilds).includes('refreshed-fake-token'))
  a.restart()
  assert.equal((await a.auth.guilds(USER))[0].id,GUILD_ID)
  assert.equal(refreshes,1)
})

test('401 guild response triggers a fresh token and retries without logging provider details', async t => {
  let attempt=0
  const a=setup(t,{fetchImpl:async(url,init)=>{
    if(url.includes('/users/@me/guilds?')&&++attempt===1)return json({error:TOKEN},401)
    return null
  }})
  await finish(a.auth,authStart(a.auth))
  assert.equal((await a.auth.guilds(USER))[0].id,GUILD_ID)
  assert.equal(attempt,2)
  assert.equal(a.calls.filter(c=>c.init.body?.get('grant_type')==='refresh_token').length,1)
})

test('unlink revokes token and removes link; failed remote revocation is explicit', async t => {
  const a=setup(t)
  await finish(a.auth,authStart(a.auth))
  const pending=authStart(a.auth)
  assert.deepEqual(await a.auth.unlink(USER),{ok:true,revoked:true})
  const revoke=a.calls.find(c=>c.url.endsWith('/oauth2/token/revoke'))
  assert.equal(revoke.init.body.get('token'),REFRESH)
  assert.equal(a.auth.me(USER),null)
  assert.equal(a.auth.ownerForDiscordId(DISCORD_ID),null)
  await assert.rejects(()=>finish(a.auth,pending),{status:400})
  const b=setup(t,{fetchImpl:async(url)=>url.endsWith('/oauth2/token/revoke')?json({},503):null})
  await finish(b.auth,authStart(b.auth))
  assert.deepEqual(await b.auth.unlink(USER),{ok:true,revoked:false})
  assert.equal(b.auth.me(USER),null)
})

test('wrong encryption key and tampered encrypted token fail closed', async t => {
  const a=setup(t)
  await finish(a.auth,authStart(a.auth))
  a.restart(Buffer.alloc(32,8))
  await assert.rejects(()=>a.auth.guilds(USER),{status:503})
  a.restart()
  const db=new DatabaseSync(join(a.dir,'discord-auth.sqlite'))
  db.prepare('UPDATE discord_links SET encrypted_tokens=? WHERE user_id=?').run('forged',USER)
  db.close()
  await assert.rejects(()=>a.auth.guilds(USER),{status:503})
})

test('missing OAuth scope and rate limiting fail safely', async t => {
  const a=setup(t,{fetchImpl:async(url)=>url.endsWith('/oauth2/token')?json({...token,scope:'identify'}):null})
  await assert.rejects(()=>finish(a.auth,authStart(a.auth)),{status:502})
  assert.equal(a.auth.me(USER),null)
  const b=setup(t,{fetchImpl:async(url)=>url.endsWith('/oauth2/token')?json({message:TOKEN},429):null})
  await assert.rejects(()=>finish(b.auth,authStart(b.auth)),e=>e.status===429&&!e.message.includes(TOKEN))
  assert.equal(b.auth.me(USER),null)
})

test('bot invite permissions omit Administrator', t => {
  const a = setup(t)
  const url = new URL(a.auth.invite())
  assert.equal(url.searchParams.get('scope'),'bot')
  assert.equal(url.searchParams.get('client_id'),CLIENT_ID)
  assert.equal(BigInt(url.searchParams.get('permissions')) & 8n,0n)
  assert.equal(BigInt(url.searchParams.get('permissions')) & (1n<<20n),1n<<20n)
})

test('invalid key and unsafe redirect fail before creating storage', () => {
  assert.throws(()=>createDiscordAuth({clientId:CLIENT_ID, clientSecret:'dummy',redirectUri:REDIRECT,tokenKey:'insecure'}),/DISCORD_TOKEN_KEY/)
  assert.throws(()=>createDiscordAuth({clientId:CLIENT_ID, clientSecret:'dummy',redirectUri:'http://evil.example/api/discord/callback',tokenKey:KEY}),/DISCORD_REDIRECT_URI/)
})


test('Discord preferences use validated configured defaults and return independent copies', t=>{
  const a=setup(t,{defaults:{defaultVolume:.4,idleTimeout:120,autoCurrent:false}})
  const expected={defaultVolume:.4,idleTimeout:120,autoLeave:true,autoCurrent:false}
  assert.deepEqual(a.auth.getSettings(USER),expected)
  const copy=a.auth.getSettings(USER)
  copy.defaultVolume=1
  assert.deepEqual(a.auth.getSettings(USER),expected)
  assert.deepEqual(a.auth.getSettings('other'),expected)
  assert.deepEqual(a.auth.setSettings(USER,{}),expected)
  assert.equal(a.calls.length,0)
})

test('partial per-user preferences persist across auth restarts; unset values inherit new defaults', t=>{
  const a=setup(t)
  assert.deepEqual(a.auth.getSettings(USER),{defaultVolume:.5,idleTimeout:60,autoLeave:true,autoCurrent:true})
  assert.deepEqual(a.auth.setSettings(USER,{defaultVolume:0,idleTimeout:10,autoLeave:false}),{defaultVolume:0,idleTimeout:10,autoLeave:false,autoCurrent:true})
  assert.deepEqual(a.auth.setSettings('other',{defaultVolume:1,idleTimeout:3600,autoCurrent:false}),{defaultVolume:1,idleTimeout:3600,autoLeave:true,autoCurrent:false})
  a.restart(undefined,{defaultVolume:.7,idleTimeout:80,autoLeave:false,autoCurrent:false})
  assert.deepEqual(a.auth.getSettings(USER),{defaultVolume:0,idleTimeout:10,autoLeave:false,autoCurrent:false})
  assert.deepEqual(a.auth.getSettings('other'),{defaultVolume:1,idleTimeout:3600,autoLeave:false,autoCurrent:false})
  assert.deepEqual(a.auth.setSettings(USER,{autoLeave:true}),{defaultVolume:0,idleTimeout:10,autoLeave:true,autoCurrent:false})
  assert.deepEqual(a.auth.getSettings('new'),{defaultVolume:.7,idleTimeout:80,autoLeave:false,autoCurrent:false})
  const db=new DatabaseSync(join(a.dir,'discord-auth.sqlite'))
  const row=db.prepare('SELECT * FROM discord_preferences WHERE user_id=?').get(USER)
  assert.deepEqual(Object.keys(row).sort(),['auto_current','auto_leave','default_volume','idle_timeout','user_id'])
  assert.equal(row.auto_current,null)
  db.close()
})

test('preferences reject unknown fields, wrong types and out-of-range values atomically', t=>{
  const a=setup(t)
  const expected=a.auth.setSettings(USER,{defaultVolume:.3,autoLeave:false})
  for(const invalid of [
    null,[],new Date(),{defaultVolume:'0.3'},{defaultVolume:-1},{defaultVolume:1.01},
    {defaultVolume:NaN},{defaultVolume:Infinity},{defaultVolume:null},{idleTimeout:9},
    {idleTimeout:3601},{idleTimeout:60.5},{idleTimeout:'60'},{idleTimeout:null},
    {autoLeave:'true'},{autoCurrent:1},{autoCurrent:null},{defaultVolume:.7,autoLeave:1},
    {userId:'other'},{accessToken:'fixture-secret'},{path:'/private'},
    JSON.parse('{"__proto__":{"autoLeave":false}}'),{constructor:true},
  ])assert.throws(()=>a.auth.setSettings(USER,invalid),{status:400})
  const getter={get defaultVolume(){throw Error('must not evaluate getters')}}
  assert.throws(()=>a.auth.setSettings(USER,getter),{status:400})
  assert.throws(()=>a.auth.getSettings(''),{status:400})
  assert.throws(()=>a.auth.setSettings(null,{autoLeave:true}),{status:400})
  assert.deepEqual(a.auth.getSettings(USER),expected)
  assert.deepEqual(a.auth.getSettings('other'),{defaultVolume:.5,idleTimeout:60,autoLeave:true,autoCurrent:true})
  assert.equal(a.calls.length,0)
})

test('preferences survive explicit unlink and do not contain or expose OAuth credentials',async t=>{
  const a=setup(t)
  const expected=a.auth.setSettings(USER,{autoCurrent:false,idleTimeout:25})
  await finish(a.auth,authStart(a.auth))
  assert.equal(a.auth.me(USER).id,DISCORD_ID)
  assert.deepEqual(await a.auth.unlink(USER),{ok:true,revoked:true})
  assert.equal(a.auth.me(USER),null)
  assert.deepEqual(a.auth.getSettings(USER),expected)
  assert.ok(!JSON.stringify(expected).includes(TOKEN))
  await finish(a.auth,authStart(a.auth))
  assert.deepEqual(a.auth.getSettings(USER),expected)
})

test('invalid configured preference defaults fail before data storage creation',()=>{
  const opts={clientId:CLIENT_ID,clientSecret:'fixture-client-secret',redirectUri:REDIRECT,tokenKey:KEY}
  assert.throws(()=>createDiscordAuth({...opts,defaults:{idleTimeout:5}}),{status:400})
  assert.throws(()=>createDiscordAuth({...opts,defaults:{defaultVolume:.8,unexpected:true}}),{status:400})
})

function detachedStart(auth,userId=USER){
  const flow=auth.start({userId,sid:'',mode:'detached'})
  return {...flow,state:new URL(flow.authUrl).searchParams.get('state')}
}
function detachedFinish(auth,flow){
  return auth.callback({code:'fake-detached-code',state:flow.state,mode:'detached'})
}

test('detached OAuth callback stages encrypted grant only; native owner explicitly confirms exact displayed identity',async t=>{
  const a=setup(t)
  const flow=detachedStart(a.auth)
  assert.match(flow.flowId,/^[a-zA-Z0-9_-]{43}$/)
  assert.notEqual(flow.flowId,flow.state)
  assert.ok(!flow.authUrl.includes(flow.flowId))
  assert.equal(a.auth.callbackMode(flow.state),'detached')
  assert.deepEqual(a.auth.pending(USER,flow.flowId),{status:'authorizing'})
  assert.deepEqual(a.auth.pending('other',flow.flowId),{status:'expired'})
  assert.throws(()=>detachedStart(a.auth),{status:409})
  const bytes=readFileSync(join(a.dir,'discord-auth.sqlite'))
  assert.ok(!bytes.includes(Buffer.from(flow.flowId)))
  assert.ok(!bytes.includes(Buffer.from(flow.state)))
  const result=await detachedFinish(a.auth,flow)
  assert.deepEqual(result,{status:'ready'})
  assert.equal(a.auth.callbackMode(flow.state),null)
  assert.equal(a.auth.me(USER),null)
  assert.equal(a.auth.ownerForDiscordId(DISCORD_ID),null)
  const tokenReq=a.calls[0].init
  const verifier=tokenReq.body.get('code_verifier')
  assert.equal(createHash('sha256').update(verifier).digest('base64url'),new URL(flow.authUrl).searchParams.get('code_challenge'))
  const stagedDb=readFileSync(join(a.dir,'discord-auth.sqlite'))
  assert.ok(!stagedDb.includes(Buffer.from(TOKEN)))
  assert.ok(!stagedDb.includes(Buffer.from(REFRESH)))
  assert.ok(!stagedDb.includes(Buffer.from(verifier)))
  assert.ok(!stagedDb.includes(Buffer.from(account.username)))
  const ready=a.auth.pending(USER,flow.flowId)
  assert.equal(ready.status,'ready')
  assert.equal(ready.account.id,DISCORD_ID)
  assert.equal(ready.account.username,account.username)
  assert.ok(!JSON.stringify(ready).includes(TOKEN))
  assert.deepEqual(a.auth.pending('other',flow.flowId),{status:'expired'})
  await assert.rejects(()=>a.auth.confirm('other',flow.flowId,DISCORD_ID),{status:409})
  await assert.rejects(()=>a.auth.confirm(USER,flow.flowId,'555555555555555555'),{status:400})
  assert.equal(a.auth.me(USER),null)
  const linked=await a.auth.confirm(USER,flow.flowId,ready.account.id)
  assert.deepEqual(linked,ready.account)
  assert.deepEqual(a.auth.me(USER),ready.account)
  assert.equal(a.auth.ownerForDiscordId(DISCORD_ID),USER)
  assert.deepEqual(a.auth.pending(USER,flow.flowId),{status:'expired'})
  await assert.rejects(()=>a.auth.confirm(USER,flow.flowId,DISCORD_ID),{status:409})
  await assert.rejects(()=>detachedFinish(a.auth,flow),{status:400})
  assert.throws(()=>detachedStart(a.auth),{status:409})
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token')).length,1)
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,0)
})

test('web and detached callback modes cannot consume each other or accept caller identity',async t=>{
  const a=setup(t)
  assert.throws(()=>a.auth.start({userId:USER,sid:SID,mode:'detached'}),{status:400})
  assert.throws(()=>a.auth.start({userId:USER,sid:SID,mode:'bogus'}),{status:400})
  const web=authStart(a.auth)
  const f=detachedStart(a.auth)
  assert.equal(a.auth.callbackMode(web.searchParams.get('state')),'web')
  assert.equal(a.auth.callbackMode(f.state),'detached')
  await assert.rejects(()=>a.auth.callback({mode:'detached',state:web.searchParams.get('state'),code:'fake-code'}),{status:400})
  await assert.rejects(()=>a.auth.callback({mode:'detached',state:f.state,code:'fake-code',userId:USER,sid:SID}),{status:400})
  await assert.rejects(()=>a.auth.callback({state:f.state,code:'fake-code',userId:USER,sid:SID}),{status:400})
  assert.equal(a.calls.length,0)
  assert.equal(a.auth.callbackMode(web.searchParams.get('state')),'web')
  assert.equal(a.auth.callbackMode(f.state),'detached')
  await finish(a.auth,web)
  assert.equal(a.auth.me(USER).id,DISCORD_ID)
  await assert.rejects(()=>detachedFinish(a.auth,f),{status:409})
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,0)
})

test('detached cancel is owner-scoped, removes staged grant and attempts remote revocation only once',async t=>{
  const a=setup(t)
  const f=detachedStart(a.auth)
  await detachedFinish(a.auth,f)
  await a.auth.cancel('other',f.flowId)
  assert.equal(a.auth.pending(USER,f.flowId).status,'ready')
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,0)
  assert.deepEqual(await a.auth.cancel(USER,f.flowId),{ok:true,revoked:true})
  const revoke=a.calls.find(c=>c.url.endsWith('/oauth2/token/revoke'))
  assert.equal(revoke.init.body.get('token'),REFRESH)
  assert.equal(a.auth.pending(USER,f.flowId).status,'expired')
  assert.equal(a.auth.me(USER),null)
  await assert.rejects(()=>a.auth.confirm(USER,f.flowId,DISCORD_ID),{status:409})
  assert.deepEqual(await a.auth.cancel(USER,f.flowId),{ok:true,revoked:true})
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,1)
  const g=detachedStart(a.auth)
  assert.deepEqual(await a.auth.cancel(USER,g.flowId),{ok:true,revoked:true})
  await assert.rejects(()=>detachedFinish(a.auth,g),{status:400})
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token')).length,1)
})

test('detached expiry invalidates authorizing and ready flows, with best-effort revoke for staged grant',async t=>{
  const a=setup(t)
  const stale=detachedStart(a.auth)
  a.advance(10*60*1000)
  assert.equal(a.auth.pending(USER,stale.flowId).status,'expired')
  assert.equal(a.auth.callbackMode(stale.state),null)
  await assert.rejects(()=>detachedFinish(a.auth,stale),{status:400})
  assert.equal(a.calls.length,0)
  const staged=detachedStart(a.auth)
  await detachedFinish(a.auth,staged)
  a.advance(10*60*1000)
  assert.equal(a.auth.pending(USER,staged.flowId).status,'expired')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,1)
  await assert.rejects(()=>a.auth.confirm(USER,staged.flowId,DISCORD_ID),{status:409})
  assert.equal(a.auth.me(USER),null)
  assert.deepEqual(a.auth.pending(USER,staged.flowId),{status:'expired'})
})

test('detached grant can be staged before restart and confirmed by authenticated initiating ESLL subject after restart',async t=>{
  const a=setup(t)
  const f=detachedStart(a.auth)
  a.restart()
  assert.equal(a.auth.callbackMode(f.state),'detached')
  await detachedFinish(a.auth,f)
  a.restart()
  const ready=a.auth.pending(USER,f.flowId)
  assert.equal(ready.status,'ready')
  assert.equal(a.auth.me(USER),null)
  assert.deepEqual(await a.auth.confirm(USER,f.flowId,ready.account.id),ready.account)
})

test('cancel during exchange never links and revokes late candidate grant',async t=>{
  let enter,release
  const entered=new Promise(r=>{enter=r}), waiting=new Promise(r=>{release=r})
  const a=setup(t,{fetchImpl:async(url)=>{
    if(url.endsWith('/oauth2/token')){enter();await waiting}
    return null
  }})
  const f=detachedStart(a.auth)
  const completing=detachedFinish(a.auth,f)
  await entered
  assert.equal(a.auth.pending(USER,f.flowId).status,'authorizing')
  assert.equal(a.auth.callbackMode(f.state),null)
  assert.deepEqual(await a.auth.cancel(USER,f.flowId),{ok:true,revoked:true})
  release()
  await assert.rejects(()=>completing,{status:400})
  assert.equal(a.auth.pending(USER,f.flowId).status,'expired')
  assert.equal(a.auth.me(USER),null)
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,1)
})

test('SQL confirmation is one-time even under simultaneous native confirmations; Discord identity reserves across users',async t=>{
  const a=setup(t)
  const f=detachedStart(a.auth)
  const g=detachedStart(a.auth,'other')
  await detachedFinish(a.auth,f)
  await assert.rejects(()=>detachedFinish(a.auth,g),{status:409})
  assert.deepEqual(a.auth.pending('other',g.flowId),{status:'failed',reason:'account_conflict'})
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,0)
  const outcomes=await Promise.allSettled([
    a.auth.confirm(USER,f.flowId,DISCORD_ID),a.auth.confirm(USER,f.flowId,DISCORD_ID)
  ])
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1)
  const denied=outcomes.find(x=>x.status==='rejected')
  assert.equal(denied.reason.status,409)
  assert.equal(a.auth.ownerForDiscordId(DISCORD_ID),USER)
  assert.equal(a.auth.me('other'),null)
})

test('new existing web link prevents pending detached confirmation; cancel does not revoke existing linked grant',async t=>{
  const a=setup(t)
  const f=detachedStart(a.auth)
  await detachedFinish(a.auth,f)
  await finish(a.auth,authStart(a.auth))
  await assert.rejects(()=>a.auth.confirm(USER,f.flowId,DISCORD_ID),{status:409})
  assert.deepEqual(await a.auth.cancel(USER,f.flowId),{ok:true,revoked:false})
  assert.equal(a.auth.me(USER).id,DISCORD_ID)
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,0)
})

test('detached browser denial consumes state without exchanging code or linking account',async t=>{
  const a=setup(t)
  const f=detachedStart(a.auth)
  assert.deepEqual(await a.auth.callback({mode:'detached',state:f.state,error:'access_denied'}),{status:'failed',reason:'declined'})
  assert.deepEqual(a.auth.pending(USER,f.flowId),{status:'failed',reason:'declined'})
  await assert.rejects(()=>detachedFinish(a.auth,f),{status:400})
  assert.equal(a.calls.length,0)
})

test('wrong encryption key on staged detached flow fails closed and never creates link',async t=>{
  const a=setup(t)
  const f=detachedStart(a.auth)
  await detachedFinish(a.auth,f)
  a.restart(Buffer.alloc(32,8))
  assert.throws(()=>a.auth.pending(USER,f.flowId),{status:503})
  await assert.rejects(()=>a.auth.confirm(USER,f.flowId,DISCORD_ID),{status:503})
  assert.equal(a.auth.me(USER),null)
  a.restart()
  assert.equal(a.auth.pending(USER,f.flowId).account.id,DISCORD_ID)
})

test('explicit native retry after lost handle supersedes only same subject and revokes old staged grant before new flow',async t=>{
  const a=setup(t)
  const old=detachedStart(a.auth)
  const other=detachedStart(a.auth,'other')
  await detachedFinish(a.auth,old)
  const fresh=await a.auth.start({userId:USER,sid:'',mode:'detached',restart:true})
  const state=new URL(fresh.authUrl).searchParams.get('state')
  assert.notEqual(fresh.flowId,old.flowId)
  assert.notEqual(state,old.state)
  assert.deepEqual(a.auth.pending(USER,old.flowId),{status:'expired'})
  assert.deepEqual(a.auth.pending(USER,fresh.flowId),{status:'authorizing'})
  assert.deepEqual(a.auth.pending('other',other.flowId),{status:'authorizing'})
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,1)
  await assert.rejects(()=>a.auth.confirm(USER,old.flowId,DISCORD_ID),{status:409})
  await detachedFinish(a.auth,{...fresh,state})
  await a.auth.confirm(USER,fresh.flowId,DISCORD_ID)
  await assert.rejects(()=>a.auth.start({userId:USER,sid:'',mode:'detached',restart:true}),{status:409})
  assert.equal(a.auth.me(USER).id,DISCORD_ID)
})

test('explicit native retry invalidates an old exchanging callback; late grant cannot attach to new flow',async t=>{
  let enter,release,exchanges=0
  const entered=new Promise(r=>{enter=r}), waiting=new Promise(r=>{release=r})
  const a=setup(t,{fetchImpl:async(url)=>{
    if(url.endsWith('/oauth2/token')&&++exchanges===1){enter();await waiting}
    return null
  }})
  const old=detachedStart(a.auth)
  const completing=detachedFinish(a.auth,old)
  await entered
  const fresh=await a.auth.start({userId:USER,sid:'',mode:'detached',restart:true})
  release()
  await assert.rejects(()=>completing,{status:400})
  assert.equal(a.auth.me(USER),null)
  assert.deepEqual(a.auth.pending(USER,old.flowId),{status:'expired'})
  assert.deepEqual(a.auth.pending(USER,fresh.flowId),{status:'authorizing'})
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,0)
  await detachedFinish(a.auth,{...fresh,state:new URL(fresh.authUrl).searchParams.get('state')})
  assert.equal((await a.auth.confirm(USER,fresh.flowId,DISCORD_ID)).id,DISCORD_ID)
})

test('staged grant revocation and another ESLL user code exchange cannot overlap or revoke newly linked grant',async t=>{
  let enter,release,exchanges=0
  const entered=new Promise(r=>{enter=r}), waiting=new Promise(r=>{release=r})
  const a=setup(t,{fetchImpl:async(url)=>{
    if(url.endsWith('/oauth2/token'))exchanges++
    if(url.endsWith('/oauth2/token/revoke')){enter();await waiting}
    return null
  }})
  const old=detachedStart(a.auth)
  await detachedFinish(a.auth,old)
  const cancelling=a.auth.cancel(USER,old.flowId)
  await entered
  const newFlow=detachedStart(a.auth,'other')
  const finishing=detachedFinish(a.auth,newFlow)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(exchanges,1)
  assert.equal(a.auth.pending('other',newFlow.flowId).status,'authorizing')
  assert.equal(a.auth.me('other'),null)
  release()
  assert.deepEqual(await cancelling,{ok:true,revoked:true})
  await finishing
  assert.equal(exchanges,2)
  assert.equal((await a.auth.confirm('other',newFlow.flowId,DISCORD_ID)).id,DISCORD_ID)
  assert.equal(a.auth.ownerForDiscordId(DISCORD_ID),'other')
  assert.equal(a.calls.filter(c=>c.url.endsWith('/oauth2/token/revoke')).length,1)
})

test('expiry sweeper cannot race newer same-user detached grant issuance',async t=>{
  let enter,release,exchanges=0
  const entered=new Promise(r=>{enter=r}), waiting=new Promise(r=>{release=r})
  const a=setup(t,{fetchImpl:async(url)=>{
    if(url.endsWith('/oauth2/token'))exchanges++
    if(url.endsWith('/oauth2/token/revoke')){enter();await waiting}
    return null
  }})
  const old=detachedStart(a.auth)
  await detachedFinish(a.auth,old)
  a.advance(10*60*1000)
  assert.equal(a.auth.pending(USER,old.flowId).status,'expired')
  await entered
  const fresh=await a.auth.start({userId:USER,mode:'detached',sid:'',restart:true})
  const finishing=detachedFinish(a.auth,{...fresh,state:new URL(fresh.authUrl).searchParams.get('state')})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(exchanges,1)
  assert.equal(a.auth.pending(USER,fresh.flowId).status,'authorizing')
  release()
  await finishing
  assert.equal(exchanges,2)
  assert.equal((await a.auth.confirm(USER,fresh.flowId,DISCORD_ID)).id,DISCORD_ID)
})

test('grant operation queue is bounded and overloaded callbacks never stage or authenticate',async t=>{
  let enter,release,exchanges=0
  const entered=new Promise(r=>{enter=r}), waiting=new Promise(r=>{release=r})
  const a=setup(t,{fetchImpl:async(url)=>{
    if(url.endsWith('/oauth2/token')&&++exchanges===1){enter();await waiting}
    return null
  }})
  const flows=Array.from({length:33},(_,i)=>detachedStart(a.auth,'queue-user-'+i))
  const work=flows.slice(0,32).map(f=>detachedFinish(a.auth,f))
  const settled=Promise.allSettled(work)
  await entered
  await assert.rejects(()=>detachedFinish(a.auth,flows[32]),{status:429})
  assert.deepEqual(a.auth.pending('queue-user-32',flows[32].flowId),{status:'failed',reason:'busy'})
  assert.equal(exchanges,1)
  release()
  const results=await settled
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(exchanges,32)
  assert.equal(a.auth.me('queue-user-32'),null)
})


const INTERNAL_FIXTURE='fixture-do-not-disclose-token-url-state-user'
function networkFixture(timeout=false){
  return Object.assign(new TypeError(INTERNAL_FIXTURE),{
    cause:{code:timeout?'UND_ERR_CONNECT_TIMEOUT':'ECONNRESET',message:INTERNAL_FIXTURE}
  })
}
const failureCases=[
  ['token_timeout','token',()=>{throw networkFixture(true)}],
  ['token_network','token',()=>{throw networkFixture(false)}],
  ['token_client_rejected','token',()=>json({error:'invalid_client',error_description:INTERNAL_FIXTURE},401)],
  ['token_grant_rejected','token',()=>json({error:'invalid_grant',error_description:INTERNAL_FIXTURE},400)],
  ['token_rejected','token',()=>json({error:INTERNAL_FIXTURE,error_description:INTERNAL_FIXTURE},400)],
  ['token_invalid','token',()=>json({...token,scope:'identify',unexpected:INTERNAL_FIXTURE})],
  ['token_invalid','token',()=>new Response(INTERNAL_FIXTURE,{status:200})],
  ['profile_timeout','profile',()=>{throw networkFixture(true)}],
  ['profile_network','profile',()=>{throw networkFixture(false)}],
  ['profile_rejected','profile',()=>json({error:INTERNAL_FIXTURE},403)],
  ['profile_invalid','profile',()=>json({id:INTERNAL_FIXTURE,username:INTERNAL_FIXTURE})],
  ['profile_invalid','profile',()=>json({id:DISCORD_ID,username:''})],
  ['profile_invalid','profile',()=>new Response(INTERNAL_FIXTURE,{status:200})],
  ['busy','token',()=>json({message:INTERNAL_FIXTURE},429)],
]
for (const [reason,stage,fail] of failureCases) test('detached callback exposes safe '+reason+' instead of false expiry at '+stage,async t=>{
  const a=setup(t,{fetchImpl:async(url)=>{
    if(stage==='token'&&url.endsWith('/oauth2/token'))return fail()
    if(stage==='profile'&&url.endsWith('/users/@me'))return fail()
    return null
  }})
  const f=detachedStart(a.auth)
  assert.deepEqual(a.auth.pending(USER,f.flowId),{status:'authorizing'})
  await assert.rejects(()=>detachedFinish(a.auth,f),err=>{
    const diagnostic=publicDiscordAuthFailure(err)
    assert.equal(diagnostic.reason,reason)
    assert.ok(!JSON.stringify(diagnostic).includes(INTERNAL_FIXTURE))
    assert.ok(!err.message.includes(INTERNAL_FIXTURE))
    assert.deepEqual(Object.keys(diagnostic).sort(),['message','reason'])
    return true
  })
  assert.deepEqual(a.auth.pending(USER,f.flowId),{status:'failed',reason})
  assert.deepEqual(a.auth.pending('other',f.flowId),{status:'expired'})
  assert.equal(a.auth.callbackMode(f.state),null)
  assert.equal(a.auth.me(USER),null)
  const db=new DatabaseSync(join(a.dir,'discord-auth.sqlite'))
  const row=db.prepare('SELECT * FROM discord_detached_failures WHERE user_id = ?').get(USER)
  assert.deepEqual(Object.keys(row).sort(),['expires_at','flow_hash','reason','user_id'])
  assert.equal(row.reason,reason)
  assert.notEqual(row.flow_hash,f.flowId)
  assert.equal(db.prepare('SELECT count(*) AS n FROM discord_detached_flows').get().n,0)
  db.close()
  const bytes=readFileSync(join(a.dir,'discord-auth.sqlite'))
  assert.ok(!bytes.includes(Buffer.from(INTERNAL_FIXTURE)))
  assert.ok(!bytes.includes(Buffer.from(TOKEN)))
  assert.ok(!bytes.includes(Buffer.from(REFRESH)))
})

test('failure tombstone survives restart only through original expiry; cancel/retry clears it',async t=>{
  const a=setup(t,{fetchImpl:async(url)=>url.endsWith('/oauth2/token')?json({error:'invalid_grant'},400):null})
  const old=detachedStart(a.auth)
  a.advance(30000)
  await assert.rejects(()=>detachedFinish(a.auth,old),{status:400})
  a.restart()
  assert.deepEqual(a.auth.pending(USER,old.flowId),{status:'failed',reason:'token_grant_rejected'})
  const fresh=await a.auth.start({userId:USER,mode:'detached',sid:'',restart:true})
  assert.deepEqual(a.auth.pending(USER,old.flowId),{status:'expired'})
  await assert.rejects(()=>detachedFinish(a.auth,{...fresh,state:new URL(fresh.authUrl).searchParams.get('state')}),{status:400})
  assert.deepEqual(a.auth.pending(USER,fresh.flowId),{status:'failed',reason:'token_grant_rejected'})
  await a.auth.cancel(USER,fresh.flowId)
  assert.deepEqual(a.auth.pending(USER,fresh.flowId),{status:'expired'})
  const final=detachedStart(a.auth)
  a.advance(9*60*1000)
  await assert.rejects(()=>detachedFinish(a.auth,final),{status:400})
  assert.equal(a.auth.pending(USER,final.flowId).status,'failed')
  a.advance(60*1000)
  assert.deepEqual(a.auth.pending(USER,final.flowId),{status:'expired'})
})

test('a late failed callback never erases newer native flow or adds an obsolete failure',async t=>{
  let enter,release,attempts=0
  const entered=new Promise(r=>{enter=r}), waiting=new Promise(r=>{release=r})
  const a=setup(t,{fetchImpl:async(url)=>{
    if(url.endsWith('/oauth2/token')&&++attempts===1){enter();await waiting;return json({error:'invalid_grant'},400)}
    return null
  }})
  const old=detachedStart(a.auth)
  const completing=detachedFinish(a.auth,old)
  await entered
  const fresh=await a.auth.start({userId:USER,mode:'detached',sid:'',restart:true})
  release()
  await assert.rejects(()=>completing,{status:400})
  assert.deepEqual(a.auth.pending(USER,old.flowId),{status:'expired'})
  assert.deepEqual(a.auth.pending(USER,fresh.flowId),{status:'authorizing'})
  await detachedFinish(a.auth,{...fresh,state:new URL(fresh.authUrl).searchParams.get('state')})
  assert.equal(a.auth.pending(USER,fresh.flowId).status,'ready')
})

test('public browser diagnostic uses strictly fixed text for unknown or injected reason',()=>{
  const expected=publicDiscordAuthFailure('server_error')
  assert.deepEqual(publicDiscordAuthFailure(new Error(INTERNAL_FIXTURE)),expected)
  assert.deepEqual(publicDiscordAuthFailure({authFailure:INTERNAL_FIXTURE,message:'declined'}),expected)
  assert.deepEqual(publicDiscordAuthFailure('__proto__'),expected)
  assert.deepEqual(publicDiscordAuthFailure({authFailure:'declined',message:INTERNAL_FIXTURE}),publicDiscordAuthFailure('declined'))
  assert.ok(!JSON.stringify(expected).includes(INTERNAL_FIXTURE))
})
