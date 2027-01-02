import crypto from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {Agent as HttpAgent,request as httpRequest} from 'node:http'

export const DEFAULT_ESLL_ID_URL='https://id.esllstudio.ru'
export const ESLL_MUSIC_CLIENT_ID='esll-music'

// HTTP is a deliberate exception for two explicit, fixed same-machine test
// ports: 8080 for the original stand and 5195 for the registered ESLL ID callback.
// All non-loopback deployments still require the operator's HTTPS origin.
const DISCORD_LOCAL_PORTS=new Map([['http://127.0.0.1:8080',8080],['http://127.0.0.1:5195',5195]])
export function discordServerOrigin(configured=process.env.DISCORD_SERVER_URL){
 const raw=String(configured||'').trim()
 const invalid=()=>Object.assign(Error('DISCORD_SERVER_URL должен быть HTTPS origin или http://127.0.0.1:8080 / http://127.0.0.1:5195 для локальной проверки'),{status:503})
 let base
 try{base=new URL(raw)}catch{throw invalid()}
 if(base.username||base.password||base.pathname!=='/'||base.search||base.hash)throw invalid()
 if(base.protocol==='https:')return base
 if(DISCORD_LOCAL_PORTS.has(base.origin)&&(raw===base.origin||raw===base.origin+'/'))return base
 throw invalid()
}

// A packaged desktop may use a maintainer-selected HTTPS origin. No URL
// is invented by the client and no UI-controlled URL can receive ESLL tokens.
// The persisted local-test marker is deliberately limited to the owned sidecar.
const LOCAL_TEST_ORIGIN='http://127.0.0.1:8080'
const HEX_32=/^[a-f0-9]{64}$/
const desktopConfigError=()=>Object.assign(Error('Некорректная конфигурация Discord Connect'),{status:503})
function localDesktopMarker(dataDir){return join(dataDir,'discord-desktop.json')}
export function isDiscordDesktopConfigured(dataDir,env=process.env){
 if(env.DISCORD_SERVER_URL!==undefined)return Boolean(String(env.DISCORD_SERVER_URL).trim())
 return existsSync(localDesktopMarker(dataDir))||Boolean(String(env.ESLL_DESKTOP_DISCORD_ORIGIN||'').trim())
}
export function desktopDiscordTarget(dataDir,env=process.env){
 // An explicit operator environment override retains the development contract.
 if(env.DISCORD_SERVER_URL!==undefined){
  const raw=String(env.DISCORD_SERVER_URL).trim()
  return raw?{base:discordServerOrigin(raw),proofKey:null}:null
 }
 const marker=localDesktopMarker(dataDir)
 if(existsSync(marker)){
  let config
  try{config=JSON.parse(readFileSync(marker,'utf8'))}catch{throw desktopConfigError()}
  if(!config||config.mode!=='local-test'||config.origin!==LOCAL_TEST_ORIGIN||
     Object.keys(config).length!==2||!HEX_32.test(env.ESLL_LOCAL_HOST_PROOF_KEY||''))throw desktopConfigError()
  return {base:discordServerOrigin(LOCAL_TEST_ORIGIN),proofKey:env.ESLL_LOCAL_HOST_PROOF_KEY}
 }
 const raw=String(env.ESLL_DESKTOP_DISCORD_ORIGIN||'').trim()
 if(!raw)return null
 const base=discordServerOrigin(raw)
 if(base.protocol!=='https:'||(raw!==base.origin&&raw!==base.origin+'/'))throw desktopConfigError()
 return {base,proofKey:null}
}

// A dedicated direct HTTP agent avoids environment/system proxy dispatchers.
// The loopback bearer never crosses a configured proxy, follows redirects, or
// leaves the fixed 127.0.0.1:8080 or :5195 target. In managed local-test mode a
// fresh proof is required on the exact same TCP connection before adding the
// bearer header. A foreign listener or a closed/replaced socket fails closed.
function directLoopbackRequest(target,init,agent,expectedSocket=null){
 const port=DISCORD_LOCAL_PORTS.get(target.origin)
 if(!port)throw desktopConfigError()
 return new Promise((resolve,reject)=>{
  const fail=()=>Object.assign(Error('Локальный Discord Connect недоступен'),{status:502})
  let socket
  const req=httpRequest({
   hostname:'127.0.0.1',port,path:target.pathname+target.search,
   method:init.method,agent,signal:init.signal,
  },res=>{
   const status=res.statusCode||502
   if(status>=300&&status<400){res.destroy();reject(fail());return}
   const chunks=[];let size=0
   res.on('data',chunk=>{
    size+=chunk.length
    if(size>8*1024*1024){res.destroy();reject(fail());return}
    chunks.push(chunk)
   })
   res.on('error',()=>reject(fail()))
   res.on('aborted',()=>reject(fail()))
   res.on('end',()=>resolve({status,socket,json:async()=>JSON.parse(Buffer.concat(chunks).toString('utf8'))}))
  })
  req.on('error',()=>reject(fail()))
  req.once('socket',current=>{
   socket=current
   if(expectedSocket&&current!==expectedSocket){req.destroy();reject(fail());return}
   try{
    for(const [key,value] of Object.entries(init.headers||{}))req.setHeader(key,value)
    req.end(init.body)
   }catch{req.destroy();reject(fail())}
  })
 })
}
async function requestDiscordLoopback(target,init,proofKey=null){
 const agent=new HttpAgent({keepAlive:Boolean(proofKey),maxSockets:1})
 try{
  let verifiedSocket=null
  if(proofKey){
   const nonce=crypto.randomBytes(32).toString('hex')
   const proofUrl=new URL('/api/discord/local-proof',target.origin)
   proofUrl.searchParams.set('nonce',nonce)
   const result=await directLoopbackRequest(proofUrl,{method:'GET',signal:AbortSignal.timeout(3000)},agent)
   const data=await result.json().catch(()=>null)
   const expected=crypto.createHmac('sha256',Buffer.from(proofKey,'hex')).update(nonce).digest()
   if(result.status!==200||!HEX_32.test(data?.proof||'')||
      !crypto.timingSafeEqual(Buffer.from(data.proof,'hex'),expected)||!result.socket)
    throw Object.assign(Error('Локальный Discord Connect не подтверждён'),{status:502})
   verifiedSocket=result.socket
  }
  return await directLoopbackRequest(target,init,agent,verifiedSocket)
 }finally{agent.destroy()}
}

export async function resilientFetch(url,init={},retries=2){
 let lastErr=null
 for(let attempt=0;attempt<=retries;attempt++){
  const headers={...(init.headers||{})}
  if(attempt>0)headers.Connection='close'
  try{
   const timeoutMs=init.timeoutMs||12000
   const opts={...init,headers,signal:AbortSignal.timeout(timeoutMs)}
   delete opts.timeoutMs
   return await fetch(url,opts)
  }catch(e){
   lastErr=e
   if(attempt<retries){
    await new Promise(r=>setTimeout(r,250*(attempt+1)))
   }
  }
 }
 const code=lastErr?.cause?.code||lastErr?.name||''
 throw Object.assign(Error('Нет связи с сервером ESLL ID'+(code?' ('+code+')':'')+'. Повторите попытку.'),{status:502,cause:lastErr})
}

function baseUrl(){
 return String(process.env.ESLL_ID_URL||DEFAULT_ESLL_ID_URL).replace(/\/+$/,'')
}

export function pkcePair(){
 const verifier=crypto.randomBytes(32).toString('base64url')
 const challenge=crypto.createHash('sha256').update(verifier).digest('base64url')
 return {verifier,challenge}
}

export function buildAuthorizeUrl({port,state,nonce,challenge,issuer=baseUrl()}){
 const redirectUri=`http://127.0.0.1:${port}/auth/callback`
 const params=new URLSearchParams({
  client_id:ESLL_MUSIC_CLIENT_ID,
  redirect_uri:redirectUri,
  response_type:'code',
  scope:'openid profile email offline_access',
  code_challenge:challenge,
  code_challenge_method:'S256',
  state,
  nonce,
 })
 return `${issuer}/oauth/authorize?${params.toString()}`
}

export function openExternalUrl(url){
 if(!/^https?:\/\//i.test(String(url||'')))return false
 try{
  let child
  if(process.platform==='darwin'){
   child=spawn('open',[url],{detached:true,stdio:'ignore'})
  }else if(process.platform==='win32'){
   child=spawn('rundll32',['url.dll,FileProtocolHandler',url],{detached:true,stdio:'ignore',windowsHide:true})
  }else{
   child=spawn('xdg-open',[url],{detached:true,stdio:'ignore'})
  }
  // Missing OS browser launchers can emit an asynchronous error (e.g. ENOENT).
  // Do not crash the local ESLL server or log an OAuth URL through that error.
  child.on?.('error',()=>{})
  child.unref()
  return true
 }catch{
  return false
 }
}

// Detached Discord OAuth: a desktop browser never receives an ESLL bearer.
// Only the single-use provider authorization URL and a separate, opaque flow
// identifier are returned; candidate metadata is explicitly projected.
const DISCORD_FLOW_RE=/^[A-Za-z0-9_-]{32,128}$/
const DISCORD_ID_RE=/^\d{17,20}$/
const DISCORD_AUTH_FAILURES=new Set(['declined','token_timeout','token_network','token_client_rejected','token_grant_rejected','token_rejected','token_invalid','profile_timeout','profile_network','profile_rejected','profile_invalid','account_conflict','busy','server_error'])
const DISCORD_AUTH_ROUTES=new Map([
 ['/api/discord/auth/start','POST'],['/api/discord/auth/pending','GET'],
 ['/api/discord/auth/confirm','POST'],['/api/discord/auth/cancel','POST'],
])
const discordAuthError=(status,message)=>Object.assign(Error(message),{status})
function detachedFlowId(value){
 if(typeof value!=='string'||!DISCORD_FLOW_RE.test(value))throw discordAuthError(400,'Некорректная попытка привязки Discord')
 return value
}
function discordAuthorizationUrl(value,base){
 const invalid=()=>discordAuthError(502,'Сервер вернул некорректную ссылку авторизации Discord')
 if(typeof value!=='string'||value.length>4096||!value.startsWith('https://discord.com/oauth2/authorize?'))throw invalid()
 let url
 try{url=new URL(value)}catch{throw invalid()}
 if(url.origin!=='https://discord.com'||url.pathname!=='/oauth2/authorize'||url.username||url.password||url.hash)throw invalid()
 const params=url.searchParams
 const fields=new Set(['response_type','client_id','redirect_uri','code_challenge_method','code_challenge','scope','state','prompt'])
 for(const key of params.keys())if(!fields.has(key)||params.getAll(key).length!==1)throw invalid()
 if(params.get('response_type')!=='code'||!DISCORD_ID_RE.test(params.get('client_id')||'')||
    params.get('redirect_uri')!==base.origin+'/api/discord/callback'||
    params.get('code_challenge_method')!=='S256'||!DISCORD_FLOW_RE.test(params.get('code_challenge')||'')||
    !DISCORD_FLOW_RE.test(params.get('state')||''))throw invalid()
 const scope=(params.get('scope')||'').split(/\s+/)
 if(scope.length!==2||!scope.includes('identify')||!scope.includes('guilds'))throw invalid()
 return url.href
}
function discordPublicCandidate(account){
 if(!account||typeof account.id!=='string'||!DISCORD_ID_RE.test(account.id)||typeof account.username!=='string'||!account.username.trim())
  throw discordAuthError(502,'Сервер не подтвердил профиль Discord')
 let avatarUrl=null
 if(typeof account.avatarUrl==='string'&&account.avatarUrl.length<=512){
  try{
   const a=new URL(account.avatarUrl)
   const prefix='/avatars/'+account.id+'/'
   if(a.origin==='https://cdn.discordapp.com'&&!a.username&&!a.password&&!a.hash&&a.pathname.startsWith(prefix)&&
      /^(?:a_)?[0-9a-f]{32}\.png$/i.test(a.pathname.slice(prefix.length))&&(!a.search||a.search==='?size=128'))avatarUrl=a.href
  }catch{}
 }
 return {id:account.id,username:account.username.slice(0,80),globalName:typeof account.globalName==='string'?account.globalName.slice(0,80):null,avatarUrl}
}
function detachedDiscordPayload(path,data,status,base,body){
 if(status<200||status>=300){
  // Never relay server/OAuth error details which may contain a code, URL or token.
  const messages={400:'Некорректная попытка привязки Discord',401:'Войдите через ESLL ID',403:'Нет доступа к этой попытке привязки Discord',404:'Попытка привязки Discord не найдена',409:'Попытка привязки Discord изменилась или аккаунт уже привязан',410:'Срок действия привязки Discord истёк',429:'Слишком много попыток привязки Discord'}
  return {error:messages[status]||'Не удалось выполнить привязку Discord'}
 }
 if(path==='/api/discord/auth/start'){
  if(!data||typeof data.flowId!=='string'||!DISCORD_FLOW_RE.test(data.flowId))throw discordAuthError(502,'Сервер не подтвердил попытку привязки Discord')
  return {authUrl:discordAuthorizationUrl(data.authUrl,base),flowId:data.flowId}
 }
 if(path==='/api/discord/auth/pending'){
  if(data?.status==='failed'){
   if(!DISCORD_AUTH_FAILURES.has(data.reason))throw discordAuthError(502,'Неизвестный ответ привязки Discord')
   return {status:'failed',reason:data.reason}
  }
  if(!['authorizing','pending','ready','expired'].includes(data?.status))throw discordAuthError(502,'Неизвестный ответ привязки Discord')
  return data.status==='ready'?{status:'ready',account:discordPublicCandidate(data.account)}:{status:data.status}
 }
 if(path==='/api/discord/auth/confirm'){
  const account=discordPublicCandidate(data?.account)
  if(account.id!==body.discordId)throw discordAuthError(502,'Сервер не подтвердил выбранный аккаунт Discord')
  return {account}
 }
 if(path==='/api/discord/auth/cancel'){
  if(data?.ok!==true||typeof data.revoked!=='boolean')throw discordAuthError(502,'Сервер не подтвердил отмену привязки Discord')
  return {ok:true,revoked:data.revoked}
 }
 throw discordAuthError(404,'Недопустимый Discord маршрут')
}

function callbackHtml({ok,title,message}){
 return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — ESLL ID</title>
<style>body{margin:0;min-height:100svh;display:grid;place-items:center;background:#050505;color:#fafafa;font:16px/1.5 Arial,sans-serif;padding:24px}
.card{max-width:440px;width:100%;background:#101010;border:1px solid #2b2b2b;border-radius:24px;padding:34px;text-align:center}
h1{font-size:26px;letter-spacing:-.04em;margin:0 0 12px}p{color:#aaa;margin:0 0 20px}
.badge{display:inline-block;padding:6px 12px;border-radius:999px;font:12px monospace;letter-spacing:1px;margin-bottom:18px;background:${ok?'#17301d':'#301717'};color:${ok?'#b7ecc2':'#ffb8b8'}}
small{color:#666;font-size:13px}</style>
<div class="card"><div class="badge">${ok?'УСПЕШНО':'ОШИБКА'}</div><h1>${title}</h1><p>${message}</p><small>Можете закрыть эту вкладку и вернуться в esll // music.</small></div></html>`
}

export function createEsllIdClient({dataDir='private-data',issuer=null,openBrowser=openExternalUrl,desktopProofKey=process.env.ESLL_LOCAL_HOST_PROOF_KEY}={}){
 const sessionFile=join(dataDir,'esll-id-session.json')
 let pending=null
 let lastError=''
 let refreshPromise=null

 const getIssuer=()=>(issuer||baseUrl()).replace(/\/+$/,'')

 function readSession(){
  try{
   if(!existsSync(sessionFile))return null
   const raw=JSON.parse(readFileSync(sessionFile,'utf8'))
   if(!raw?.accessToken&&!raw?.refreshToken)return null
   return raw
  }catch{
   return null
  }
 }

 function writeSession(data){
  mkdirSync(dataDir,{recursive:true})
  writeFileSync(sessionFile,JSON.stringify(data,null,2),{mode:0o600})
 }

 function clearSession(){
  try{if(existsSync(sessionFile))unlinkSync(sessionFile)}catch{}
 }

 function getStatus(){
  const s=readSession()
  const base=getIssuer()
  if(!s)return {authenticated:false,pending:Boolean(pending&&Date.now()<pending.expiresAt),issuer:base,registerUrl:`${base}/?mode=new`,error:lastError||''}
  return {
   authenticated:true,
   pending:false,
   issuer:base,
   registerUrl:`${base}/?mode=new`,
   user:s.user||null,
   savedAt:s.savedAt||null,
   error:'',
  }
 }

 function startAuth(port){
  const {verifier,challenge}=pkcePair()
  const state=crypto.randomBytes(18).toString('base64url')
  const nonce=crypto.randomBytes(16).toString('base64url')
  const redirectUri=`http://127.0.0.1:${port}/auth/callback`
  pending={verifier,state,nonce,redirectUri,expiresAt:Date.now()+10*60*1000}
  lastError=''
  const authUrl=buildAuthorizeUrl({port,state,nonce,challenge,issuer:getIssuer()})
  const opened=openBrowser(authUrl)
  return {authUrl,opened}
 }

 function openRegister(){
  const url=`${getIssuer()}/?mode=new`
  const opened=openBrowser(url)
  return {url,opened}
 }

 function openAccount(){
  const url=getIssuer()
  const opened=openBrowser(url)
  return {url,opened}
 }

 async function exchangeToken(body){
  const form=new URLSearchParams(body)
  const r=await resilientFetch(`${getIssuer()}/oauth/token`,{
   method:'POST',
   headers:{'Content-Type':'application/x-www-form-urlencoded'},
   body:form.toString(),
   timeoutMs:12000,
  })
  const data=await r.json().catch(()=>({}))
  if(!r.ok)throw Object.assign(Error(data.error_description||data.error||'Ошибка обмена токена'),{status:r.status})
  return data
 }

 async function handleCallback(url,port){
  const errParam=url.searchParams.get('error')
  if(errParam){
   pending=null
   lastError=errParam==='access_denied'?'Вход отменён пользователем.':'Ошибка авторизации: '+errParam
   return callbackHtml({ok:false,title:'Вход отменён',message:lastError})
  }
  const code=url.searchParams.get('code')||''
  const state=url.searchParams.get('state')||''
  if(!pending||Date.now()>pending.expiresAt||!code||!state||state!==pending.state){
   lastError='Сессия входа устарела или не совпала. Нажмите «Войти через ESLL ID» снова.'
   return callbackHtml({ok:false,title:'Сессия устарела',message:lastError})
  }
  const flow=pending
  pending=null
  try{
   const tokens=await exchangeToken({
    grant_type:'authorization_code',
    client_id:ESLL_MUSIC_CLIENT_ID,
    code,
    redirect_uri:flow.redirectUri||`http://127.0.0.1:${port}/auth/callback`,
    code_verifier:flow.verifier,
   })
   let user=null
   try{
    const uiRes=await resilientFetch(`${getIssuer()}/oauth/userinfo`,{
     headers:{Authorization:`Bearer ${tokens.access_token}`},
     timeoutMs:8000,
    },1)
    if(uiRes.ok)user=await uiRes.json()
   }catch{}
   writeSession({
    accessToken:tokens.access_token,
    refreshToken:tokens.refresh_token||'',
    expiresAt:Date.now()+Math.max(60,(Number(tokens.expires_in)||900)-30)*1000,
    user:user?{
     id:user.sub,
     email:user.email||'',
     displayName:user.given_name||user.name||'Слушатель',
     surname:user.family_name||'',
     avatarUrl:user.picture||null,
     coverUrl:user.cover_url||user.coverUrl||null,
    }:null,
    savedAt:Date.now(),
   })
   lastError=''
   return callbackHtml({ok:true,title:'Вход выполнен',message:'Аккаунт ESLL ID подключён к esll // music. Ваши треки, друзья и волна синхронизируются автоматически.'})
  }catch(e){
   lastError=e.message||'Не удалось завершить вход через ESLL ID.'
   return callbackHtml({ok:false,title:'Ошибка входа',message:lastError})
  }
 }

 async function ensureAccessToken(forceRefresh=false){
  const s=readSession()
  if(!s)throw Object.assign(Error('Требуется вход через ESLL ID'),{status:401})
  if(!forceRefresh&&s.accessToken&&s.expiresAt&&Date.now()<s.expiresAt)return s.accessToken
  if(!s.refreshToken){
   clearSession()
   throw Object.assign(Error('Сессия ESLL ID истекла'),{status:401})
  }
  if(refreshPromise)return refreshPromise
  refreshPromise=(async()=>{
   try{
    const tokens=await exchangeToken({
     grant_type:'refresh_token',
     client_id:ESLL_MUSIC_CLIENT_ID,
     refresh_token:s.refreshToken,
    })
    const next={
     ...s,
     accessToken:tokens.access_token,
     refreshToken:tokens.refresh_token||s.refreshToken,
     expiresAt:Date.now()+Math.max(60,(Number(tokens.expires_in)||900)-30)*1000,
    }
    writeSession(next)
    return next.accessToken
   }catch(e){
    if(e.status===400||e.status===401){
     clearSession()
     throw Object.assign(Error('Сессия ESLL ID завершена. Войдите снова.'),{status:401})
    }
    throw Object.assign(Error(e.message||'Нет связи с сервером ESLL ID'),{status:e.status||502})
   }finally{
    refreshPromise=null
   }
  })()
  return refreshPromise
 }

 async function apiCall(path,opts={}){
  let token=await ensureAccessToken(false)
  let r=await resilientFetch(`${getIssuer()}${path}`,{
   method:opts.method||'GET',
   headers:{
    Authorization:`Bearer ${token}`,
    ...(opts.body?{'Content-Type':'application/json'}:{}),
   },
   body:opts.body?JSON.stringify(opts.body):undefined,
   timeoutMs:12000,
  })
  if(r.status===401){
   token=await ensureAccessToken(true)
   r=await resilientFetch(`${getIssuer()}${path}`,{
    method:opts.method||'GET',
    headers:{
     Authorization:`Bearer ${token}`,
     ...(opts.body?{'Content-Type':'application/json'}:{}),
    },
    body:opts.body?JSON.stringify(opts.body):undefined,
    timeoutMs:12000,
   })
  }
  const data=await r.json().catch(()=>({}))
  if(!r.ok){
   if(r.status===401&&(data.error==='connection_revoked'||data.error==='invalid_token'))clearSession()
   throw Object.assign(Error(data.message||data.error||'Ошибка синхронизации с ESLL ID'),{status:r.status,data})
  }
  return data
 }

 async function pullSync(){
  const bundle=await apiCall('/api/apps/esll-music/sync')
  const s=readSession()
  if(s&&bundle?.user){
   writeSession({...s,user:bundle.user,savedAt:Date.now()})
  }
  return bundle
 }

 async function pushSync(state,opts={}){
  const body={state}
  if(Number.isInteger(opts.baseVersion))body.baseVersion=opts.baseVersion
  if(opts.allowShrink===true)body.allowShrink=true
  return apiCall('/api/apps/esll-music/sync',{method:'PUT',body})
 }

 async function friendAction(payload){
  return apiCall('/api/apps/esll-music/friends',{method:'POST',body:payload})
 }

 async function getFriendProfile(code){
  const clean=String(code||'').trim().toLowerCase()
  if(!/^[a-f0-9]{12}$/.test(clean))throw Object.assign(Error('Invalid friend code'),{status:400})
  return apiCall('/api/apps/esll-music/friends/'+encodeURIComponent(clean))
 }

 async function updateProfile(payload){
  const res=await apiCall('/api/apps/esll-music/profile',{method:'PATCH',body:payload})
  const s=readSession()
  if(s&&res?.user)writeSession({...s,user:res.user,savedAt:Date.now()})
  return res
 }

 async function logout(){
  const s=readSession()
  if(s?.refreshToken){
   await resilientFetch(`${getIssuer()}/oauth/revoke`,{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({token:s.refreshToken}),
    timeoutMs:4000,
   },1).catch(()=>{})
  }
  clearSession()
  pending=null
  lastError=''
  return {ok:true}
 }

 // The desktop server keeps the ESLL bearer private and sends it only to
 // an explicitly configured HTTPS Discord Connect host (or exact development
 // loopback); never to browser JS.
 async function discordCall(path,opts={}){
  const configured=desktopDiscordTarget(dataDir,{...process.env,ESLL_LOCAL_HOST_PROOF_KEY:desktopProofKey})
  if(!configured)return {data:{enabled:false,account:null},status:path==='/api/discord/status'?200:503}
  const {base,proofKey}=configured
  const authMethod=DISCORD_AUTH_ROUTES.get(path)
  if(!authMethod&&!/^\/api\/discord\/(?:status|me|guilds(?:\/\d{17,20}\/channels)?|current-channel|invite|connect|session|command|transfer|account|jams|library|eligibility|settings|now-playing(?:\/channels)?)$/.test(path))throw Object.assign(Error('Недопустимый Discord маршрут'),{status:404})
  const method=opts.method||'GET'
  let body=opts.body, flowId
  if(authMethod){
   if(method!==authMethod)throw discordAuthError(405,'Метод не поддерживается')
   if(path==='/api/discord/auth/start')body={mode:'detached'}
   else if(path==='/api/discord/auth/pending'){flowId=detachedFlowId(opts.flowId);body=undefined}
   else{
    flowId=detachedFlowId(body?.flowId)
    if(path==='/api/discord/auth/confirm'){
     if(typeof body?.discordId!=='string'||!DISCORD_ID_RE.test(body.discordId))throw discordAuthError(400,'Некорректный Discord аккаунт')
     body={flowId,discordId:body.discordId}
    }else body={flowId}
   }
  }
  let token
  try{token=await ensureAccessToken()}catch(e){
   if(path==='/api/discord/status'&&e.status===401)return {data:{enabled:true,account:null,authenticated:false,linkUrl:base.origin+'/'},status:200}
   throw e
  }
  const target=new URL(path,base.origin)
  if(path==='/api/discord/session'&&opts.sessionId){if(!/^[a-f0-9-]{36}$/i.test(opts.sessionId))throw Object.assign(Error('Некорректная сессия'),{status:400});target.searchParams.set('sessionId',opts.sessionId)}
  if(path==='/api/discord/auth/pending')target.searchParams.set('flowId',flowId)
  if(path==='/api/discord/eligibility'){
   if(method!=='GET'||body!==undefined)throw Object.assign(Error('Метод не поддерживается'),{status:405})
   if(!Array.isArray(opts.keys)||!opts.keys.length||opts.keys.length>100||opts.keys.some(k=>typeof k!=='string'||!k.length||k.length>300))throw Object.assign(Error('Некорректный список треков'),{status:400})
   for(const key of opts.keys)target.searchParams.append('key',key)
   if(target.search.length>8192)throw Object.assign(Error('Некорректный список треков'),{status:400})
  }
  const request=async(access)=>{
   const init={method,redirect:'error',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json','X-ESLL-Discord':'1'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(path==='/api/discord/status'?10000:45000)}
   return DISCORD_LOCAL_PORTS.has(base.origin)?requestDiscordLoopback(target,init,proofKey):fetch(target.href,init)
  }
  let r=await request(token)
  if(r.status===401){token=await ensureAccessToken(true);r=await request(token)}
  const data=await r.json().catch(()=>({error:'Некорректный ответ Discord Connect'}))
  if(authMethod)return {data:detachedDiscordPayload(path,data,r.status,base,body),status:r.status}
  if(path==='/api/discord/status')data.linkUrl=base.origin+'/'
  return {data,status:r.status}
 }
 async function fetchAvatar(rawUrl){
  const issuerUrl=new URL(getIssuer())
  const raw=String(rawUrl||'').trim()
  if(!raw)throw Object.assign(Error('Empty avatar URL'),{status:400})
  let target
  try{target=new URL(raw,issuerUrl.origin+'/')}catch{throw Object.assign(Error('Invalid avatar URL'),{status:400})}
  if(target.origin!==issuerUrl.origin)throw Object.assign(Error('Disallowed avatar origin'),{status:403})
  const headers={}
  try{
   const tok=await ensureAccessToken(false)
   if(tok)headers.Authorization=`Bearer ${tok}`
  }catch{}
  const r=await resilientFetch(target.toString(),{headers,timeoutMs:8000},1)
  const contentType=String(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()
  if(!r.ok||!contentType.startsWith('image/'))throw Object.assign(Error('Avatar unavailable'),{status:404})
  const buf=Buffer.from(await r.arrayBuffer())
  if(!buf.length||buf.length>5*1024*1024)throw Object.assign(Error('Invalid avatar size'),{status:413})
  return {buf,contentType}
 }

 return {getStatus,startAuth,openRegister,openAccount,handleCallback,pullSync,pushSync,friendAction,getFriendProfile,updateProfile,fetchAvatar,logout,discordCall,discordConfigured:()=>isDiscordDesktopConfigured(dataDir)}
}
