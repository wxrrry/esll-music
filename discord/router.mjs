import {createHash} from 'node:crypto'
import {publicDiscordAuthFailure} from './auth.mjs'

const fail = (status, message) => Object.assign(new Error(message), {status, discordPublic:true})
const json = (res, data, status=200) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  res.end(JSON.stringify(data))
}
const validId = id => typeof id === 'string' && /^\d{17,20}$/.test(id)
const validFlow = id => typeof id === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(id)
const callbackStyle='*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#101012;color:#fafafa;font:16px/1.5 system-ui,sans-serif}.card{width:min(100%,460px);padding:30px;border:1px solid #ffffff19;border-radius:20px;background:#1a191e;box-shadow:0 12px 50px #0005}.brand{font-weight:750;color:#ff3649;margin-bottom:16px}.badge{display:inline-block;font-size:12px;padding:5px 10px;border-radius:8px;background:#ffffff10;color:#eee}h1{font-size:24px;line-height:1.2;margin:16px 0 12px}p{color:#c1c1c7;margin:10px 0}small{color:#a7a7b0;font-size:13px}'
const callbackCsp="default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'sha256-"+createHash('sha256').update(callbackStyle).digest('base64')+"'"
const htmlEscape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const detachedPage=(res,ok,failure)=>{
  const detail=ok?'Подтвердите выбранный аккаунт в приложении ESLL Music. Обновлять эту страницу не нужно.':publicDiscordAuthFailure(failure).message
  res.writeHead(ok?200:400,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':callbackCsp})
  res.end('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ESLL Discord Connect</title><style>'+callbackStyle+'</style><main class="card"><div class="brand">esll // music</div><span class="badge">'+(ok?'DISCORD CONNECT':'ОШИБКА ПРИВЯЗКИ')+'</span><h1>'+ (ok?'Discord: вернитесь в ESLL Music':'Не удалось завершить привязку Discord') + '</h1><p>'+htmlEscape(detail)+'</p><small>'+ (ok?'Можете закрыть эту вкладку.':'Вернитесь в приложение и начните привязку заново.')+'</small></main></html>')
}
const mutation = new Set(['POST','DELETE'])
const routes = new Set(['status','me','auth/start','auth/pending','auth/confirm','auth/cancel','callback','account','guilds','current-channel','invite','connect','session','command','transfer','events','jams','now-playing','now-playing/channels','library','eligibility','settings'])
const allowed = path => routes.has(path) || /^guilds\/\d{17,20}\/channels$/.test(path)

export function createDiscordRouter({enabled=false,config={},identity,initialize,initializeAuth,library,now=Date.now}={}) {
  let servicesPromise, authPromise, retryAfter=0, authRetryAfter=0
  const userLocks=new Map()
  const serial=(key,fn)=>{const run=(userLocks.get(key)||Promise.resolve()).then(fn);const tail=run.catch(()=>{});userLocks.set(key,tail);return run.finally(()=>{if(userLocks.get(key)===tail)userLocks.delete(key)})}
  const limits = new Map()
  function rate(key, write) {
    const current = now(), id = key + (write?':w':':r')
    let window = limits.get(id)
    if (!window || current-window.start>=60000) {
      if (limits.size>=4096) for (const [k,v] of limits) if (current-v.start>=60000) limits.delete(k)
      if (limits.size>=4096 && !limits.has(id)) throw fail(429,'Слишком много запросов')
      window = {start:current,count:0}; limits.set(id,window)
    }
    if (++window.count>(write?90:180)) throw fail(429,'Слишком много запросов')
  }
  async function authService() {
    if(!initializeAuth)return (await services()).auth
    if(!authPromise){if(now()<authRetryAfter)throw fail(503,'Discord Connect временно недоступен');authPromise=Promise.resolve().then(initializeAuth).catch(e=>{authRetryAfter=now()+30000;authPromise=undefined;throw e})}
    return authPromise
  }
  async function services() {
    if(!servicesPromise) {
      if(now()<retryAfter)throw fail(503,'Discord Connect временно недоступен')
      servicesPromise=Promise.resolve().then(async()=>initialize(initializeAuth?await authService():undefined)).catch(e=>{retryAfter=now()+30000;servicesPromise=undefined;throw e})
    }
    return servicesPromise
  }
  async function handle(req,res,url) {
    const path = url.pathname.slice('/api/discord/'.length)
    const method=req.method
    try {
      if (!allowed(path)) return json(res,{error:'Неизвестный маршрут Discord'},404)
      if (path==='status' && method==='GET' && !enabled) return json(res,{enabled:false,account:null})
      if (!enabled) return json(res,{error:'Discord Connect отключён'},503)
      if (!['GET','POST','DELETE'].includes(method)) throw fail(405,'Метод не поддерживается')
      const bearer = /^Bearer [^\s]+$/.test(req.headers.authorization||'')
      if(req.headers.authorization!==undefined&&!bearer)throw fail(401,'Некорректная авторизация')
      if (mutation.has(method)) {
        if (req.headers['x-esll-discord']!=='1' || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')) throw fail(403,'Недопустимый запрос')
        if (!bearer && (!config.origin || req.headers.origin!==config.origin)) throw fail(403,'Недопустимый источник запроса')
      }
      // Detached callback can be opened in an unauthenticated external browser.
      // Its only authority is the single-use OAuth state/PKCE: it STAGES an
      // encrypted grant for the authenticated desktop initiator, never links.
      if(path==='callback'&&method==='GET'&&!bearer){
        rate('discord-callback:'+String(req.socket?.remoteAddress||'unknown'),true)
        const state=url.searchParams.get('state')
        const auth=await authService()
        if(auth.callbackMode?.(state)==='detached'){
          try{
            const outcome=await auth.callback({mode:'detached',state,code:url.searchParams.get('code'),...(url.searchParams.has('error')?{error:url.searchParams.get('error')}:{})})
            return detachedPage(res,outcome?.status==='ready',outcome?.reason)
          }catch(error){return detachedPage(res,false,error)}
        }
      }
      const user = await identity(req)
      if (!user?.userId) {
        if (path==='status' && method==='GET') return json(res,{enabled:true,account:null,authenticated:false})
        throw fail(401,'Войдите через ESLL ID')
      }
      rate(user.userId, mutation.has(method))
      const dispatch=async()=>{
      const auth=await authService()
      const settingsFor=()=>auth.getSettings?.(user.userId)||{defaultVolume:config.defaultVolume,idleTimeout:config.idleTimeout,autoLeave:true,autoCurrent:true}
      if (path==='status' && method==='GET') return json(res,{enabled:true,authenticated:true,account:await auth.me(user.userId),settings:settingsFor()})
      if (path==='me' && method==='GET') return json(res,{enabled:true,account:await auth.me(user.userId)})
      if (path==='auth/start' && method==='POST') {
        if(!bearer&&!user.sid)throw fail(403,'Нет исходной веб-сессии')
        if(await auth.me(user.userId))throw fail(409,'Сначала отвяжите текущий Discord')
        return json(res,await auth.start(bearer?{userId:user.userId,sid:'',mode:'detached',restart:true}:user))
      }
      if (path==='callback' && method==='GET') {
        if (bearer || !user.sid) throw fail(403,'Нет исходной веб-сессии')
        if(await auth.me(user.userId))throw fail(409,'Discord уже привязан')
        await auth.callback({...user,code:url.searchParams.get('code'),state:url.searchParams.get('state')})
        res.writeHead(302,{Location:'/', 'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return res.end()
      }
      if(path==='auth/pending'&&method==='GET'){
        if(!bearer)throw fail(403,'Требуется исходное устройство')
        const flowId=url.searchParams.get('flowId')
        if(!validFlow(flowId))throw fail(400,'Некорректная попытка привязки')
        return json(res,await auth.pending(user.userId,flowId))
      }
      if((path==='auth/confirm'||path==='auth/cancel')&&method==='POST'){
        if(!bearer)throw fail(403,'Требуется исходное устройство')
        const body=await readBody(req)
        if(!validFlow(body.flowId))throw fail(400,'Некорректная попытка привязки')
        if(path==='auth/cancel')return json(res,await auth.cancel(user.userId,body.flowId))
        if(!validId(body.discordId))throw fail(400,'Некорректный Discord аккаунт')
        if(await auth.me(user.userId))throw fail(409,'Discord уже привязан')
        return json(res,{account:await auth.confirm(user.userId,body.flowId,body.discordId)})
      }
      const account = await auth.me(user.userId)
      if (!account) throw fail(409,'Сначала привяжите Discord')
      const discordUserId=account.id
      if(path==='settings'&&method==='POST'){
        const settings=await auth.setSettings(user.userId,await readBody(req))
        const active=await servicesPromise?.catch(()=>null)
        await active?.sessions.updateIdlePolicy?.(user.userId,discordUserId,settings)
        return json(res,{settings})
      }
      if(path==='eligibility'){
        if(method!=='GET')throw fail(405,'Метод не поддерживается')
        const keys=url.searchParams.getAll('key')
        if(url.search.length>8192||keys.length>100||!keys.length||keys.some(k=>!k.length||k.length>300)||[...url.searchParams.keys()].some(k=>k!=='key'))throw fail(400,'Некорректный список треков')
        if(!library?.eligibility)throw fail(503,'Discord Connect временно недоступен')
        return json(res,{tracks:await library.eligibility(keys)})
      }
      if(path==='library'&&method==='GET')return json(res,{tracks:await library?.list()||[]})
      if (path==='invite' && method==='GET') return json(res,{url:auth.invite()})
      if (path==='account' && method==='DELETE') {
        const active=initializeAuth ? await servicesPromise?.catch(()=>null) : await services()
        if(active){
          const session=await active.sessions.get(user.userId).catch(()=>null)
          if (session&&session.permissions?.owner!==false&&(!session.ownerDiscordId||session.ownerDiscordId===discordUserId)) {
            for(let attempt=0;attempt<3;attempt++){
              const latest=await active.sessions.get(user.userId)
              if(!latest)break
              try{await active.sessions.command(user.userId,discordUserId,{sessionId:latest.sessionId,expectedRevision:latest.revision,requestId:crypto.randomUUID(),op:'disconnect'});break}
              catch(e){if(e.code!=='STALE_REVISION'||attempt===2)throw e}
            }
          }
        }
        const result=await auth.unlink(user.userId)
        active?.jam?.leaveUser(user.userId,discordUserId)
        return json(res,result)
      }
      const {voice,sessions,nowPlaying}=await services()
      if (method==='GET' && (path==='guilds'||path==='current-channel'||path.startsWith('guilds/'))) {
        const guilds=await voice.listGuilds(discordUserId,await auth.guilds(user.userId))
        if (path==='guilds') return json(res,{guilds})
        if (path==='current-channel') {
          const g=guilds.find(g=>g.currentChannelId)
          return json(res,{channel:g?{guildId:g.id,channelId:g.currentChannelId}:null})
        }
        const guild=guilds.find(g=>g.id===path.split('/')[1])
        if (!guild) throw fail(404,'Сервер не найден')
        return json(res,{channels:guild.channels})
      }
      if(path==='jams'&&method==='GET')return json(res,{jams:await sessions.discover?.(user.userId,discordUserId)||[]})
      if(path==='now-playing'||path==='now-playing/channels'){
        if(!nowPlaying)throw fail(503,'Карточка Discord недоступна')
        const session=await sessions.getOwnerSession(user.userId,discordUserId)
        if(!session||session.permissions?.owner!==true)throw fail(403,'Только владелец сессии')
        if(path==='now-playing/channels'&&method==='GET')return json(res,{channels:await nowPlaying.listChannels({session,discordUserId}),config:nowPlaying.getConfig(session.guildId)})
        if(path==='now-playing'&&method==='POST'){
          const body=await readBody(req)
          if(body.enabled===false)return json(res,{config:await nowPlaying.disableFor({session,discordUserId})})
          if(!validId(body.channelId))throw fail(400,'Некорректный текстовый канал')
          return json(res,{config:await nowPlaying.setChannel({session,discordUserId,channelId:body.channelId})})
        }
        throw fail(405,'Метод не поддерживается')
      }
      if (path==='session' && method==='GET') return json(res,{session:await sessions.get(user.userId,discordUserId,url.searchParams.get('sessionId')||undefined)})
      if (path==='events' && method==='GET') {
        // Polling is the portable fallback, intentionally no unauthenticated relay.
        throw fail(405,'Используйте /api/discord/session')
      }
      if (method==='POST' && ['connect','command','transfer'].includes(path)) {
        const payload=await readBody(req)
        if (path==='connect') {
          if (!validId(payload.guildId)||!validId(payload.channelId)) throw fail(400,'Некорректный канал')
          const guilds=await auth.guilds(user.userId)
          if (!guilds.some(g=>g.id===payload.guildId)) throw fail(403,'Нет доступа к серверу')
          return json(res,{session:await sessions.connect(user.userId,discordUserId,payload,settingsFor())})
        }
        if (path==='command') return json(res,{session:await sessions.command(user.userId,discordUserId,payload)})
        return json(res,{session:await sessions.transfer(user.userId,discordUserId,payload)})
      }
      throw fail(405,'Метод не поддерживается')
      }
      return await (mutation.has(method)||path==='callback'?serial(user.userId,dispatch):dispatch())
    } catch(e) {
      const audioStatus={SOURCE_UNAVAILABLE:422,INVALID_POSITION:400,AUDIO_BUSY:429,AUDIO_FAILED:503,AUDIO_CANCELLED:409,INVALID_VOLUME:400}[e?.code]
      const status=audioStatus||(Number.isInteger(e?.status)&&e.status>=400&&e.status<=599?e.status:500)
      // Never echo library/internal errors that might contain tokens or local paths.
      return json(res,{
        error:e?.code==='ESLL_ID_UNAVAILABLE'?'Нет связи с ESLL ID':status>=500?'Не удалось выполнить операцию Discord':String(e.message).slice(0,240),
        ...(enabled&&path==='status'&&method==='GET'?{configured:true}:{}),
      },status)
    }
  }
  return {handle,async close(){if(servicesPromise){const s=await servicesPromise.catch(()=>null);if(s){await s.sessions.close();await s.nowPlaying?.close();await s.voice.close();if(!initializeAuth)s.auth.close()}}if(authPromise)(await authPromise.catch(()=>null))?.close()}}
}
async function readBody(req) {
  let size=0; const chunks=[]
  for await (const chunk of req) {
    size+=chunk.length
    if(size>128*1024)throw fail(413,'Запрос слишком большой')
    chunks.push(Buffer.from(chunk))
  }
  let value
  try {value=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')} catch {throw fail(400,'Некорректный JSON')}
  if (!value||typeof value!=='object'||Array.isArray(value))throw fail(400,'Некорректный запрос')
  return value
}
const identityUnavailable=()=>Object.assign(fail(502,'Нет связи с ESLL ID'),{code:'ESLL_ID_UNAVAILABLE'})
export function createIdentityResolver({getSid,ensureToken,issuer,fetchImpl=fetch,now=Date.now}) {
  const cache=new Map(),pending=new Map()
  return async req=>{
    const auth=req.headers.authorization
    const bearer=typeof auth==='string'&&/^Bearer [^\s]+$/.test(auth)
    if(auth!==undefined&&!bearer)return null
    const sid=bearer?'':getSid(req)
    if(!bearer&&!sid)return null
    let token
    try{token=bearer?auth.slice(7):await ensureToken(sid)}catch(e){if(e.status===401)return null;throw identityUnavailable()}
    if(!token||token.length>8192)return null
    const key=createHash('sha256').update(token).digest('hex')
    const old=cache.get(key)
    if(old&&old.until>now())return {userId:old.userId,sid}
    let lookup=pending.get(key)
    if(!lookup){
      if(pending.size>=32)throw fail(429,'Слишком много запросов авторизации')
      lookup=(async()=>{
        let r,info
        try{
          r=await fetchImpl(issuer+'/oauth/userinfo',{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(8000)})
          if(r.status===401||r.status===403)return null
          if(!r.ok)throw identityUnavailable()
          info=await r.json()
        }catch{throw identityUnavailable()}
        if(typeof info?.sub!=='string'||!info.sub||info.sub.length>200)return null
        if(cache.size>=1024)cache.delete(cache.keys().next().value)
        cache.set(key,{userId:info.sub,until:now()+15000})
        return info.sub
      })()
      pending.set(key,lookup)
      lookup.finally(()=>pending.delete(key)).catch(()=>{})
    }
    const userId=await lookup
    return userId?{userId,sid}:null
  }
}
