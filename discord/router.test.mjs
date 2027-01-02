import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createDiscordRouter, createIdentityResolver } from './router.mjs'

const ORIGIN = 'https://music.example'
const GUILD = '111111111111111111'
const OTHER_GUILD = '222222222222222222'
const CHANNEL = '333333333333333333'
const DISCORD_USER = '444444444444444444'
const USER = 'verified-esll-subject'
const SID = 'verified-session'
const CONTENT = { 'content-type': 'application/json', 'x-esll-discord': '1', origin: ORIGIN }
const ACCOUNT = { id: DISCORD_USER, username: 'test-listener' }

function harness(options = {}) {
  const calls = []
  const identity = options.identity || (async req => req.headers.cookie === 'auth=yes'
    ? {userId:USER,sid:SID}
    : req.headers.authorization === 'Bearer test-authorization'
      ? {userId:USER,sid:''}
      : null)
  const account = Object.hasOwn(options,'account') ? options.account : ACCOUNT
  const getSession = Object.hasOwn(options,'session') ? options.session : {sessionId:'session-1',revision:4}
  const service = {
    auth:{
      me:async uid=>{calls.push(['me',uid]);return account},
      start:async user=>{calls.push(['auth.start',user]);return {authUrl:'https://discord.com/oauth2/authorize?state=fake'}},
      callback:async input=>{calls.push(['callback',input]);return account},
      guilds:async uid=>{calls.push(['auth.guilds',uid]);return [{id:GUILD,name:'Test server'}]},
      unlink:async uid=>{calls.push(['unlink',uid]);return {ok:true,revoked:true}},
      invite:()=>'https://discord.com/oauth2/authorize?scope=bot', close:()=>{}
    },
    voice:{
      listGuilds:async (id,guilds)=>{calls.push(['voice.listGuilds',id,guilds]);return [{id:GUILD,name:'Test server',currentChannelId:CHANNEL,channels:[{id:CHANNEL}]}]},
      close:async()=>{},
    },
    sessions:{
      get:async uid=>{calls.push(['session.get',uid]);return getSession},
      connect:async (uid,did,payload)=>{calls.push(['connect',uid,did,payload]);return {sessionId:'session-2'}},
      command:async (uid,did,payload)=>{calls.push(['command',uid,did,payload]);return {sessionId:'session-2'}},
      transfer:async (uid,did,payload)=>{calls.push(['transfer',uid,did,payload]);return {sessionId:'session-2'}},
      close:async()=>{}
    }
  }
  let initialized = 0
  let authInitialized = 0
  let identityRequests = 0
  const router = createDiscordRouter({
    enabled: options.enabled ?? true,
    library:options.library,
    config:{origin:ORIGIN,defaultVolume:50,idleTimeout:60}, now: options.now,
    identity: async req => { identityRequests++; return identity(req) },
    initialize: async auth => { initialized++; if(options.separateAuth)assert.equal(auth,service.auth); return options.initialize ? options.initialize(service) : service },
    ...(options.separateAuth ? {initializeAuth:async()=>{authInitialized++;return options.initializeAuth?options.initializeAuth(service.auth):service.auth}} : {}),
  })
  return {
    calls,router,service,
    get initialized(){return initialized},
    get authInitialized(){return authInitialized},
    get identityRequests(){return identityRequests}
  }
}

async function request(h,path, { method='GET', headers={cookie:'auth=yes'}, body }={}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string'?body:JSON.stringify(body))])
  req.method=method
  req.headers=headers
  const res={
    status:undefined,headers:{},raw:'',
    writeHead(status,headers){this.status=status;this.headers=headers;return this},
    end(data=''){this.raw+=data;return this}
  }
  await h.router.handle(req,res,new URL(ORIGIN+'/api/discord/'+path))
  const data=res.raw?(String(res.headers['Content-Type']||'').includes('text/html')?res.raw:JSON.parse(res.raw)):null
  return {status:res.status,headers:res.headers,data}
}
const post = (h,path,body={},headers={cookie:'auth=yes',...CONTENT})=>request(h,path,{method:'POST',headers,body})
const del = (h,path,headers={cookie:'auth=yes',...CONTENT})=>request(h,path,{method:'DELETE',headers})

test('feature toggle hides status and never initializes auth or Discord clients', async () => {
  const h=harness({enabled:false})
  assert.deepEqual((await request(h,'status')).data,{enabled:false,account:null})
  assert.equal((await request(h,'guilds')).status,503)
  assert.equal((await post(h,'connect',{guildId:GUILD,channelId:CHANNEL})).status,503)
  assert.equal(h.initialized,0)
  assert.equal(h.identityRequests,0)
})

test('enabled status is safe for anonymous user, all account/session routes require authenticated identity', async () => {
  const h=harness()
  assert.deepEqual((await request(h,'status',{headers:{}})).data,{enabled:true,account:null,authenticated:false})
  assert.equal((await request(h,'session',{headers:{}})).status,401)
  assert.equal((await post(h,'connect',{guildId:GUILD,channelId:CHANNEL},CONTENT)).status,401)
  assert.equal(h.initialized,0)
})

test('authenticated but unlinked account gets status, OAuth start but no guilds/session', async () => {
  const h=harness({account:null})
  assert.equal((await request(h,'status')).data.account,null)
  assert.equal((await request(h,'session')).status,409)
  assert.equal((await request(h,'guilds')).status,409)
  assert.equal((await post(h,'auth/start')).status,200)
  assert.deepEqual(h.calls.at(-1),['auth.start',{userId:USER,sid:SID}])
  assert.equal(h.initialized,1)
})

test('status, auth start and callbacks never initialize voice transport while account is unlinked', async () => {
  const h=harness({account:null,separateAuth:true})
  for(let i=0;i<5;i++) assert.equal((await request(h,'status')).status,200)
  assert.equal((await request(h,'me')).status,200)
  assert.equal((await post(h,'auth/start')).status,200)
  assert.equal((await request(h,'callback?code=fake&state=fake')).status,302)
  assert.equal((await request(h,'guilds')).status,409)
  assert.equal(h.authInitialized,1)
  assert.equal(h.initialized,0)
})
test('voice initialization failure is rate-limited independently of available auth status', async () => {
  let n=1000
  const h=harness({separateAuth:true,now:()=>n,initialize:async()=>{throw Object.assign(Error('fake gateway failure'),{status:503})}})
  assert.equal((await request(h,'status')).status,200)
  assert.equal((await request(h,'guilds')).status,503)
  assert.equal(h.initialized,1)
  for(let i=0;i<5;i++){
    assert.equal((await request(h,'status')).status,200)
    assert.equal((await request(h,'guilds')).status,503)
  }
  assert.equal(h.initialized,1)
  assert.equal(h.authInitialized,1)
  n+=30001
  assert.equal((await request(h,'guilds')).status,503)
  assert.equal(h.initialized,2)
  assert.equal((await request(h,'status')).status,200)
})

test('invalid auth configuration has independent cooldown on repeated status calls', async()=>{
  let n=1000
  const h=harness({separateAuth:true,now:()=>n,initializeAuth:async()=>{throw Object.assign(Error('fake auth config failure'),{status:503})}})
  assert.equal((await request(h,'status')).status,503)
  for(let i=0;i<5;i++)assert.equal((await request(h,'status')).status,503)
  assert.equal(h.authInitialized,1)
  assert.equal(h.initialized,0)
  n+=30001
  assert.equal((await request(h,'status')).status,503)
  assert.equal(h.authInitialized,2)
})
test('linked account cannot initiate another OAuth link without explicit unlink', async()=>{
  const h=harness({separateAuth:true})
  assert.equal((await post(h,'auth/start')).status,409)
  assert.equal(h.calls.some(c=>c[0]==='auth.start'),false)
  assert.equal(h.initialized,0)
})
test('unlink works without initializing voice and after a failed voice startup', async()=>{
  for(const startAttempt of [false,true]){
    const h=harness({separateAuth:true,initialize:async()=>{throw Object.assign(Error('failed bot login'),{status:503})}})
    if(startAttempt)assert.equal((await request(h,'guilds')).status,503)
    assert.equal((await del(h,'account')).status,200)
    assert.equal(h.initialized,startAttempt?1:0)
    assert.deepEqual(h.calls.at(-1),['unlink',USER])
  }
})
test('connect and unlink for same user serialize, no session becomes active after link removal', async()=>{
  const h=harness({separateAuth:true,session:null})
  let linked=true
  let active=null
  let enter,release
  const entered=new Promise(r=>{enter=r})
  const waiting=new Promise(r=>{release=r})
  h.service.auth.me=async()=>linked?ACCOUNT:null
  h.service.auth.unlink=async()=>{linked=false;h.calls.push(['unlink']);return {ok:true,revoked:true}}
  h.service.sessions.get=async()=>active
  h.service.sessions.connect=async()=>{h.calls.push(['connect.start']);enter();await waiting;active={sessionId:'session-x',revision:1,ownerDiscordId:DISCORD_USER,permissions:{owner:true}};h.calls.push(['connect.end']);return active}
  h.service.sessions.command=async(uid,did,body)=>{assert.equal(body.op,'disconnect');h.calls.push(['disconnect']);active=null;return null}
  const connecting=post(h,'connect',{guildId:GUILD,channelId:CHANNEL})
  await entered
  const unlinking=del(h,'account')
  await new Promise(r=>setImmediate(r))
  assert.equal(linked,true)
  release()
  assert.equal((await connecting).status,200)
  assert.equal((await unlinking).status,200)
  assert.equal(active,null)
  assert.equal(linked,false)
  assert.deepEqual(h.calls.slice(-4).map(c=>c[0]),['connect.start','connect.end','disconnect','unlink'])
  assert.equal((await post(h,'connect',{guildId:GUILD,channelId:CHANNEL})).status,409)
})

test('cookie mutations require exact allowed origin, custom header and JSON content type', async () => {
  const h=harness()
  const payload={guildId:GUILD,channelId:CHANNEL}
  for(const headers of [
    {cookie:'auth=yes','content-type':'application/json'},
    {cookie:'auth=yes',...CONTENT,origin:'https://evil.example'},
    {cookie:'auth=yes',...CONTENT,origin:undefined},
    {cookie:'auth=yes',...CONTENT,'x-esll-discord':'0'},
    {cookie:'auth=yes',...CONTENT,'content-type':'text/plain'},
    {cookie:'auth=yes',...CONTENT,'content-type':'application/jsonp'}
  ]) assert.equal((await post(h,'connect',payload,headers)).status,403)
  assert.equal(h.identityRequests,0)
  assert.equal((await post(h,'connect',payload)).status,200)
  assert.deepEqual(h.calls.at(-1),['connect',USER,DISCORD_USER,payload])
})

test('trusted server-to-server bearer retains required header, identity is never read from JSON body', async () => {
  const h=harness()
  const payload={guildId:GUILD,channelId:CHANNEL,userId:'attacker-supplied',discordUserId:'attacker-supplied'}
  const headers={authorization:'Bearer test-authorization','content-type':'application/json','x-esll-discord':'1'}
  assert.equal((await post(h,'connect',payload,{...headers,'x-esll-discord':undefined})).status,403)
  assert.equal((await post(h,'connect',payload,{...headers,authorization:'Bearer test-authorization extra'})).status,401)
  assert.equal((await post(h,'connect',payload,headers)).status,200)
  assert.equal(h.calls.at(-1)[1],USER)
  assert.equal(h.calls.at(-1)[2],DISCORD_USER)
  assert.equal((await post(h,'auth/start',{},headers)).status,409)
})

test('OAuth callback uses verified web SID/user and not URL-supplied identity', async () => {
  const h=harness({account:null})
  const r=await request(h,'callback?code=example-code&state=state&userId=attacker&sid=fake')
  assert.equal(r.status,302)
  assert.equal(r.headers.Location,'/')
  assert.deepEqual(h.calls.at(-1),['callback',{userId:USER,sid:SID,code:'example-code',state:'state'}])
  assert.equal((await request(h,'callback?code=fake&state=fake',{headers:{authorization:'Bearer test-authorization'}})).status,403)
})

test('guild list and current channel use linked identity; unjoined or malformed guild denied', async () => {
  const h=harness()
  assert.equal((await request(h,'guilds')).data.guilds[0].id,GUILD)
  assert.deepEqual(h.calls.at(-1),['voice.listGuilds',DISCORD_USER,[{id:GUILD,name:'Test server'}]])
  assert.deepEqual((await request(h,'current-channel')).data.channel,{guildId:GUILD,channelId:CHANNEL})
  assert.equal((await request(h,`guilds/${OTHER_GUILD}/channels`)).status,404)
  assert.equal((await request(h,'guilds/non-id/channels')).status,404)
  assert.equal((await post(h,'connect',{guildId:OTHER_GUILD,channelId:CHANNEL})).status,403)
  assert.equal((await post(h,'connect',{guildId:'1234',channelId:CHANNEL})).status,400)
  assert.equal((await post(h,'connect',{guildId:GUILD,channelId:1234})).status,400)
  assert.equal(h.calls.filter(c=>c[0]==='connect').length,0)
})

test('unlink disconnects own remote session before local unlink, no user-controlled subject', async () => {
  const h=harness()
  const r=await del(h,'account')
  assert.equal(r.status,200)
  assert.deepEqual(h.calls.slice(-3).map(c=>c.slice(0,2)),[['session.get',USER],['command',USER],['unlink',USER]])
  const cmd=h.calls.find(c=>c[0]==='command')
  assert.equal(cmd[2],DISCORD_USER)
  assert.equal(cmd[3].sessionId,'session-1')
  assert.equal(cmd[3].expectedRevision,4)
  assert.equal(cmd[3].op,'disconnect')
})

test('malformed, oversized and unknown requests fail without session mutation', async () => {
  const h=harness()
  assert.equal((await post(h,'command','not JSON')).status,400)
  assert.equal((await post(h,'command','[]')).status,400)
  assert.equal((await post(h,'command',{huge:'x'.repeat(130*1024)})).status,413)
  assert.equal((await request(h,'xyz')).status,404)
  assert.equal(h.calls.filter(c=>c[0]==='command').length,0)
})

test('initialization and service errors never disclose internal secrets', async () => {
  const secret='INTERNAL_TOKEN_OR_LOCAL_PATH'
  const h=harness({initialize:async()=>{throw Object.assign(new Error(secret),{status:502})}})
  const r=await request(h,'status')
  assert.equal(r.status,502)
  assert.ok(!JSON.stringify(r.data).includes(secret))
  const h2=harness()
  h2.service.sessions.connect=async()=>{throw Error(secret)}
  const r2=await post(h2,'connect',{guildId:GUILD,channelId:CHANNEL})
  assert.equal(r2.status,500)
  assert.ok(!JSON.stringify(r2.data).includes(secret))
})

test('authenticated rate limit has independent read and write windows and recovers', async () => {
  let n=1000
  const h=harness({account:null,now:()=>n})
  for(let i=0;i<180;i++) assert.equal((await request(h,'status')).status,200)
  assert.equal((await request(h,'status')).status,429)
  assert.equal((await post(h,'auth/start')).status,200)
  for(let i=1;i<90;i++) assert.equal((await post(h,'auth/start')).status,200)
  assert.equal((await post(h,'auth/start')).status,429)
  n+=60001
  assert.equal((await post(h,'auth/start')).status,200)
  assert.equal((await request(h,'status')).status,200)
})

test('ESLL cookie identity awaits access token validation against fixed issuer userinfo', async () => {
  let calls=[]
  let now=1000
  const resolve=createIdentityResolver({
    getSid:req=>req.headers.cookie==='valid'?SID:'',
    ensureToken:async id=>{assert.equal(id,SID);return 'test-cookie-token'},
    issuer:'https://id.example',
    fetchImpl:async(url,init)=>{calls.push([url,init]);return Response.json({sub:USER})},
    now:()=>now,
  })
  assert.equal(await resolve({headers:{}}),null)
  assert.deepEqual(await resolve({headers:{cookie:'valid'}}),{userId:USER,sid:SID})
  assert.equal(calls[0][0],'https://id.example/oauth/userinfo')
  assert.equal(calls[0][1].headers.Authorization,'Bearer test-cookie-token')
  assert.equal(calls[0][1].redirect,'error')
  await resolve({headers:{cookie:'valid'}})
  assert.equal(calls.length,1)
  now+=16000
  await resolve({headers:{cookie:'valid'}})
  assert.equal(calls.length,2)
})

test('exact Bearer auth never falls back to cookie and refuses malformed HTTP header', async () => {
  const calls=[]
  const resolve=createIdentityResolver({
    issuer:'https://id.example',
    getSid:()=>SID,
    ensureToken:async()=>{throw Error('must not use cookie fallback')},
    fetchImpl:async(url,init)=>{calls.push(init.headers.Authorization);return Response.json({sub:USER})},
  })
  for(const bad of ['Bearer ', 'Bearer  token','Bearer token other','Basic token','bearer token','Bearer token\t']){
    const identity=await resolve({headers:{authorization:bad,cookie:'valid'}}).catch(e=>{assert.equal(e.status,401);return null})
    assert.equal(identity,null)
  }
  assert.equal(calls.length,0)
  assert.deepEqual(await resolve({headers:{authorization:'Bearer valid-token',cookie:'valid'}}),{userId:USER,sid:''})
  assert.deepEqual(calls,['Bearer valid-token'])
})

test('concurrent ESLL identity lookups deduplicate same bearer without mixing cookie session IDs', async()=>{
  let calls=0
  let release
  const deferred=new Promise(r=>{release=r})
  const resolver=createIdentityResolver({
    issuer:'https://id.example',
    getSid:req=>req.headers.cookie||'',
    ensureToken:async()=> 'shared-fixture-access',
    fetchImpl:async(_url,init)=>{
      calls++
      assert.equal(init.headers.Authorization,'Bearer shared-fixture-access')
      await deferred
      return Response.json({sub:USER})
    },
  })
  const pending=[
    resolver({headers:{cookie:'web-session-A'}}),
    resolver({headers:{cookie:'web-session-B'}}),
    resolver({headers:{authorization:'Bearer shared-fixture-access'}}),
  ]
  await new Promise(r=>setImmediate(r))
  assert.equal(calls,1)
  release()
  assert.deepEqual(await Promise.all(pending),[
    {userId:USER,sid:'web-session-A'},
    {userId:USER,sid:'web-session-B'},
    {userId:USER,sid:''}
  ])
  assert.deepEqual(await resolver({headers:{cookie:'web-session-C'}}),{userId:USER,sid:'web-session-C'})
  assert.equal(calls,1)
})

test('global identity validation cap bounds unknown-token traffic and releases capacity', async()=>{
  let calls=0
  let release
  const blocked=new Promise(r=>{release=r})
  const resolver=createIdentityResolver({
    issuer:'https://id.example',
    getSid:()=>null,
    ensureToken:async()=>{throw Error('must not use cookie fallback')},
    fetchImpl:async()=>{
      calls++
      await blocked
      return Response.json({sub:USER})
    },
  })
  const look = i => resolver({headers:{authorization:'Bearer fake-token-'+i}})
  const pending=Array.from({length:32},(_,i)=>look(i))
  assert.equal(calls,32)
  await assert.rejects(()=>look(32),{status:429})
  const duplicate=look(0) // Existing lookup still shares a slot, even at capacity.
  assert.equal(calls,32)
  release()
  assert.equal((await Promise.all(pending)).length,32)
  assert.deepEqual(await duplicate,{userId:USER,sid:''})
  assert.deepEqual(await look(32),{userId:USER,sid:''})
  assert.equal(calls,33)
})

test('failed or rejected validation clears pending lookup and does not fabricate cached identity', async()=>{
  let attempts=0
  const resolver=createIdentityResolver({
    issuer:'https://id.example',
    getSid:()=>null,
    ensureToken:async()=>{throw Error('must not use cookie fallback')},
    fetchImpl:async()=>{
      attempts++
      if(attempts===1)throw Error('fixture transient outage')
      if(attempts===2)return Response.json({}, {status:401})
      if(attempts===3)return Response.json({sub:'x'.repeat(201)})
      return Response.json({sub:USER})
    },
  })
  const req={headers:{authorization:'Bearer fake-token'}}
  await assert.rejects(()=>resolver(req),{status:502,code:'ESLL_ID_UNAVAILABLE',message:'Нет связи с ESLL ID'})
  assert.equal(await resolver(req),null)
  assert.equal(await resolver(req),null)
  assert.deepEqual(await resolver(req),{userId:USER,sid:''})
  assert.deepEqual(await resolver(req),{userId:USER,sid:''})
  assert.equal(await resolver({headers:{authorization:'Bearer '+'x'.repeat(8193)}}),null)
  assert.equal(attempts,4)
})

test('linked preferences stay scoped to the ESLL principal and update an active owner policy without bot login',async()=>{
  const h=harness({separateAuth:true})
  const defaults={defaultVolume:.4,idleTimeout:60,autoLeave:true,autoCurrent:true}
  let prefs={...defaults}
  h.service.auth.getSettings=uid=>{assert.equal(uid,USER);return {...prefs}}
  h.service.auth.setSettings=(uid,patch)=>{assert.equal(uid,USER);prefs={...prefs,...patch};return {...prefs}}
  h.service.sessions.updateIdlePolicy=async(uid,did,settings)=>{h.calls.push(['idle',uid,did,settings]);return true}
  h.service.sessions.connect=async(uid,did,payload,settings)=>{h.calls.push(['connect-settings',uid,did,payload,settings]);return {sessionId:'session-settings'}}
  assert.deepEqual((await request(h,'status')).data.settings,defaults)
  assert.equal((await post(h,'settings',{autoLeave:false,idleTimeout:90})).status,200)
  assert.equal(h.initialized,0,'preferences must not cause Discord bot login')
  assert.deepEqual((await request(h,'status')).data.settings,{...defaults,autoLeave:false,idleTimeout:90})
  const payload={guildId:GUILD,channelId:CHANNEL,idlePolicy:{autoLeave:true,idleTimeout:10}}
  assert.equal((await post(h,'connect',payload)).status,200)
  assert.deepEqual(h.calls.at(-1),['connect-settings',USER,DISCORD_USER,payload,{...defaults,autoLeave:false,idleTimeout:90}])
  assert.equal((await post(h,'settings',{autoLeave:true,idleTimeout:120})).status,200)
  assert.deepEqual(h.calls.at(-1),['idle',USER,DISCORD_USER,{...defaults,autoLeave:true,idleTimeout:120}])
  const hUnlinked=harness({account:null,separateAuth:true})
  assert.equal((await post(hUnlinked,'settings',{autoLeave:false})).status,409)
})

test('desktop OAuth dispatch confines unauthenticated callback to detached staging and requires bearer for confirmation',async()=>{
  const h=harness({account:null,separateAuth:true})
  const flowId='flow_123456789012345678901234567890123456'
  const headers={authorization:'Bearer test-authorization','content-type':'application/json','x-esll-discord':'1'}
  let staged=false,confirmed=false
  h.service.auth.start=async user=>{
    assert.deepEqual(user,{userId:USER,sid:'',mode:'detached',restart:true})
    return {authUrl:'https://discord.com/oauth2/authorize?state=detached-state',flowId}
  }
  h.service.auth.callbackMode=state=>state==='detached-state'?'detached':'web'
  h.service.auth.callback=async input=>{
    assert.deepEqual(input,{mode:'detached',state:'detached-state',code:'discord-authorization-code'})
    staged=true;return {status:'ready',accessToken:'must-not-expose'}
  }
  h.service.auth.pending=async(uid,id)=>{
    assert.equal(uid,USER);assert.equal(id,flowId)
    return staged?{status:'ready',account:ACCOUNT}:{status:'authorizing'}
  }
  h.service.auth.confirm=async(uid,id,discordId)=>{
    assert.equal(uid,USER);assert.equal(id,flowId);assert.equal(discordId,DISCORD_USER);confirmed=true
    return ACCOUNT
  }
  h.service.auth.cancel=async(uid,id)=>{assert.equal(uid,USER);assert.equal(id,flowId);return {ok:true,revoked:true}}
  const begin=await post(h,'auth/start',{userId:'attacker',mode:'detached'},headers)
  assert.equal(begin.status,200);assert.equal(begin.data.flowId,flowId)
  assert.equal((await request(h,'callback?state=wrong&code=x',{headers:{}})).status,401)
  const cb=await request(h,'callback?state=detached-state&code=discord-authorization-code&userId=attacker&sid=fake',{headers:{}})
  assert.equal(cb.status,200);assert.match(cb.headers['Content-Type'],/text\/html/)
  assert.match(cb.data,/вернитесь в ESLL Music/i);assert.doesNotMatch(cb.data,/must-not-expose|discord-authorization-code|attacker/)
  assert.equal(confirmed,false,'browser callback can only stage')
  assert.equal((await request(h,'auth/pending?flowId='+flowId,{headers:{cookie:'auth=yes'}})).status,403)
  assert.equal((await request(h,'auth/pending?flowId=short',{headers})).status,400)
  const pending=await request(h,'auth/pending?flowId='+flowId,{headers})
  assert.deepEqual(pending.data,{status:'ready',account:ACCOUNT})
  assert.equal((await post(h,'auth/confirm',{flowId,discordId:DISCORD_USER})).status,403)
  assert.equal((await post(h,'auth/confirm',{flowId,discordId:'invalid'},headers)).status,400)
  const confirm=await post(h,'auth/confirm',{flowId,discordId:DISCORD_USER,userId:'attacker'},headers)
  assert.deepEqual(confirm.data,{account:ACCOUNT});assert.equal(confirmed,true)
  assert.equal((await post(h,'auth/cancel',{flowId},headers)).status,200)
  assert.equal(h.initialized,0,'OAuth linking must not require bot gateway initialization')
})

test('detached callback page reports only fixed failure details, never raw provider input',async()=>{
  const h=harness({account:null,separateAuth:true})
  const flowId='flow_123456789012345678901234567890123456'
  h.service.auth.callbackMode=()=> 'detached'
  h.service.auth.callback=async()=>{throw Object.assign(new Error('secret-code-and-token <script>'),{authFailure:'token_timeout'})}
  h.service.auth.pending=async()=>({status:'failed',reason:'token_timeout'})
  const cb=await request(h,'callback?state=synthetic-state&code=secret-code-and-token',{headers:{}})
  assert.equal(cb.status,400)
  assert.match(cb.data,/Не удалось завершить привязку Discord/)
  assert.match(cb.data,/Discord/)
  assert.doesNotMatch(cb.data,/secret-code-and-token|synthetic-state|<script>/)
  assert.match(cb.headers['Content-Security-Policy'],/default-src 'none'.*style-src 'sha256-/)
  const headers={authorization:'Bearer test-authorization','content-type':'application/json','x-esll-discord':'1'}
  assert.deepEqual((await request(h,'auth/pending?flowId='+flowId,{headers})).data,{status:'failed',reason:'token_timeout'})
  h.service.auth.callback=async()=>({status:'failed',reason:'declined',secret:'must-not-expose'})
  const declined=await request(h,'callback?state=synthetic-state&error=access_denied',{headers:{}})
  assert.equal(declined.status,400);assert.doesNotMatch(declined.data,/must-not-expose|access_denied/)
})

test('configured status maps issuer network and invalid JSON to a safe 502, then recovers',async()=>{
  let attempts=0
  const identity=createIdentityResolver({
    issuer:'https://id.example',getSid:()=>null,ensureToken:async()=>null,
    fetchImpl:async()=>{
      attempts++
      if(attempts===1)throw Error('private upstream token')
      if(attempts===2)return new Response('private malformed issuer data',{status:200})
      return Response.json({sub:USER})
    },
  })
  const h=harness({identity,separateAuth:true})
  const headers={authorization:'Bearer synthetic-token'}
  for(let i=0;i<2;i++){
    const result=await request(h,'status',{headers})
    assert.equal(result.status,502)
    assert.deepEqual(result.data,{error:'Нет связи с ESLL ID',configured:true})
    assert.equal(h.authInitialized,0)
  }
  const recovered=await request(h,'status',{headers})
  assert.equal(recovered.status,200)
  assert.equal(recovered.data.enabled,true)
  assert.deepEqual(recovered.data.account,ACCOUNT)
})

test('cookie refresh outages use safe identity errors, never return credential material',async()=>{
  const identity=createIdentityResolver({
    issuer:'https://id.example',getSid:()=>SID,
    ensureToken:async()=>{throw Error('private refresh-token')},
    fetchImpl:async()=>{throw Error('must not fetch')},
  })
  const h=harness({identity,separateAuth:true})
  const result=await request(h,'status')
  assert.equal(result.status,502)
  assert.deepEqual(result.data,{error:'Нет связи с ESLL ID',configured:true})
  const disabled=harness({enabled:false,identity,separateAuth:true})
  assert.deepEqual((await request(disabled,'status')).data,{enabled:false,account:null})
})


test('authenticated eligibility checks bounded repeated keys without voice initialization',async()=>{
  let received
  const library={eligibility:async keys=>{received=keys;return [{key:keys[0],status:'manifest'}]}}
  const h=harness({separateAuth:true,library})
  const route='eligibility?key=sc%3A%2Fartist%2Ftrack&key=au%3Acandidate'
  assert.equal((await request(h,route,{headers:{}})).status,401)
  assert.equal((await request(harness({account:null,separateAuth:true,library}),route)).status,409)
  assert.equal((await request(harness({enabled:false,separateAuth:true,library}),route)).status,503)
  assert.equal((await post(h,route,{})).status,405)
  for(const path of ['eligibility','eligibility?key=','eligibility?key='+('x'.repeat(301)),'eligibility?key=ok&next=https%3A%2F%2Fexample.invalid','eligibility?'+Array.from({length:101},(_,i)=>'key='+i).join('&')])assert.equal((await request(h,path)).status,400)
  assert.equal(received,undefined)
  const response=await request(h,route)
  assert.equal(response.status,200)
  assert.deepEqual(received,['sc:/artist/track','au:candidate'])
  assert.deepEqual(response.data,{tracks:[{key:'sc:/artist/track',status:'manifest'}]})
  assert.equal(response.headers['Cache-Control'],'no-store')
  assert.equal(h.initialized,0)
})
