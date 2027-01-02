import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createDiscordAuth } from './auth.mjs'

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
