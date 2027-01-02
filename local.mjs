import {presence,consumePendingJoin} from './presence.mjs'
import {exchangeChannel,desktopAccount,friendStore,publishProfileCard,fetchProfileCard} from './friends.mjs'
import {account} from './social.mjs'
import {openDB} from './db.mjs'
import {checkUpdate,downloadAndInstall,rollbackCandidate} from './update.mjs'
import {listOffline,saveOffline,saveLocalUpload,updateOfflineCover,removeOffline,getOfflineFile,getOfflineCover,getOfflineLyrics} from './offline.mjs'
import {createRoomRelay,joinRoomRelay,syncRoomRelay,getRoomRelay,leaveRoomRelay} from './party.mjs'
import {resolveYoutubeAudio,streamYoutubeAudio} from './ytstream.mjs'
import {createEsllIdClient,openExternalUrl} from './esll-id.mjs'
// Keep the owned host's ephemeral proof out of unrelated spawned processes.
const desktopProofKey=process.env.ESLL_LOCAL_HOST_PROOF_KEY
delete process.env.ESLL_LOCAL_HOST_PROOF_KEY
const esllId=createEsllIdClient({desktopProofKey})
let externalJoinCode='',externalTrackToken=''
function consumeExternalJoin(){const c=externalJoinCode;externalJoinCode='';return c}
function consumeExternalTrack(){const t=externalTrackToken;externalTrackToken='';return t}
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {existsSync} from 'node:fs'
const database=openDB()
const friends=friendStore(database)
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {api,autoResolve} from './catalog.mjs'
const port=Number(process.env.PORT||5195),host='127.0.0.1:'+port
const types={html:'text/html; charset=utf-8',js:'application/javascript',css:'text/css',mp3:'audio/mpeg',png:'image/png',woff2:'font/woff2',txt:'text/plain'}
const RUN_KEY='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const RUN_NAME='esll-music'
function readAutostart(){
 if(process.platform!=='win32')return {supported:false,enabled:false}
 try{
  const out=execFileSync('reg',['query',RUN_KEY,'/v',RUN_NAME],{encoding:'utf8',stdio:['ignore','pipe','ignore']})
  return {supported:true,enabled:out.includes(RUN_NAME)}
 }catch{return {supported:true,enabled:false}}
}
function setAutostart(enabled){
 if(process.platform!=='win32')return {supported:false,enabled:false}
 if(enabled){
  const exe=join(process.cwd(),'esll-music.exe')
  const target=existsSync(exe)?`"${exe}"`:`"${process.execPath}" "${join(process.cwd(),'local.mjs')}"`
  execFileSync('reg',['add',RUN_KEY,'/v',RUN_NAME,'/t','REG_SZ','/d',target,'/f'],{stdio:'ignore'})
  return {supported:true,enabled:true}
 }
 try{execFileSync('reg',['delete',RUN_KEY,'/v',RUN_NAME,'/f'],{stdio:'ignore'})}catch{}
 return {supported:true,enabled:false}
}
async function readRaw(req,limit){
 const chunks=[];let total=0
 for await(const part of req){
  const b=Buffer.isBuffer(part)?part:Buffer.from(part)
  total+=b.length
  if(total>limit)throw Object.assign(Error('Too large'),{status:413})
  chunks.push(b)
 }
 return Buffer.concat(chunks)
}
async function readJson(req,limit=8000){
 let body=''
 for await(const part of req){body+=part;if(body.length>limit)throw Object.assign(Error('Too large'),{status:413})}
 return JSON.parse(body||'{}')
}
createServer(async(req,res)=>{
 try{
 if(req.headers.host!==host||(!['GET','POST'].includes(req.method)&&!(req.method==='DELETE'&&req.url.startsWith('/api/discord/')))||!req.url.startsWith('/')||req.url.startsWith('//')){res.writeHead(400);return res.end()}
 const url=new URL(req.url,'http://'+host)
 if(url.pathname==='/auth/callback'&&req.method==='GET'){
  const html=await esllId.handleCallback(url,port)
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
  return res.end(html)
 }
 if(url.pathname.startsWith('/api/')){
  let result
  if(url.pathname.startsWith('/api/discord/')){
   if(req.method!=='GET'&&(req.headers.origin!=='http://'+host||req.headers['x-esll-discord']!=='1'||!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))){res.writeHead(403);return res.end()}
   try{
    const authRoute=url.pathname.startsWith('/api/discord/auth/')
    const authMethod=url.pathname==='/api/discord/auth/pending'?'GET':
      ['/api/discord/auth/start','/api/discord/auth/confirm','/api/discord/auth/cancel'].includes(url.pathname)?'POST':''
    if(authRoute&&!authMethod)throw Object.assign(Error('Недопустимый Discord маршрут'),{status:404})
    if(authMethod&&req.method!==authMethod)throw Object.assign(Error('Метод не поддерживается'),{status:405})
    if(authRoute&&url.pathname!=='/api/discord/auth/pending'&&url.search)throw Object.assign(Error('Некорректный запрос Discord'),{status:400})
    if(url.pathname==='/api/discord/auth/pending'&&(url.searchParams.getAll('flowId').length!==1||[...url.searchParams.keys()].some(k=>k!=='flowId')))
     throw Object.assign(Error('Некорректная попытка привязки Discord'),{status:400})
    const eligibility=url.pathname==='/api/discord/eligibility'
    const keys=eligibility?url.searchParams.getAll('key'):undefined
    if(eligibility&&(req.method!=='GET'||url.search.length>8192||!keys.length||keys.length>100||keys.some(k=>!k.length||k.length>300)||[...url.searchParams.keys()].some(k=>k!=='key')))
     throw Object.assign(Error('Некорректный список треков'),{status:req.method!=='GET'?405:400})
    let body
    if(req.method!=='GET'){
     try{body=await readJson(req,128*1024)}catch(e){if(e instanceof SyntaxError)throw Object.assign(Error('Некорректный JSON'),{status:400});throw e}
    }
    const {data,status}=await esllId.discordCall(url.pathname,{method:req.method,body,sessionId:url.searchParams.get('sessionId')||undefined,flowId:url.searchParams.get('flowId')||undefined,keys})
    // discordCall has verified the exact Discord authorize origin, path, OAuth
    // arguments, registered callback and opaque flow before any OS browser open.
    const response=url.pathname==='/api/discord/auth/start'&&status>=200&&status<300
      ?{authUrl:data.authUrl,flowId:data.flowId,opened:openExternalUrl(data.authUrl)}:data
    // A configured legacy backend may answer 500 without the new status
    // hint. Keep Discord visible and retryable; an ordinary 404 stays legacy.
    const unavailable=url.pathname==='/api/discord/status'&&status>=500&&status<600&&esllId.discordConfigured()
    result=Response.json(unavailable?{...response,configured:true}:response,{status})
   }catch(e){result=Response.json({error:e.status>=400&&e.status<500?e.message:'Discord Connect недоступен',...(url.pathname==='/api/discord/status'&&esllId.discordConfigured()?{configured:true}:{})},{status:e.status||502})}
  }else if(url.pathname==='/api/channel'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   try{result=Response.json(await exchangeChannel(await readJson(req,45000)))}
   catch(e){result=Response.json({error:e.message},{status:400})}
  }else if(url.pathname==='/api/activity'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'||!process.env.ESLL_ENGINE){res.writeHead(403);return res.end()}
   const m=await readJson(req,6000)
   const meta={
    title:String(m.title||'').slice(0,128),
    artist:String(m.artist||'').slice(0,128),
    album:String(m.album||'').slice(0,128),
    source:String(m.source||'').slice(0,48),
    playing:!!m.playing,
    showPaused:!!m.showPaused,
    position:Math.max(0,Math.min(86400,Number(m.position)||0)),
    duration:Math.max(0,Math.min(86400,Number(m.duration)||0)),
    discordId:String(m.discordId||''),
    cover:/^https:\/\/[\w.-]+\//.test(m.cover)?m.cover.slice(0,512):'',
    url:/^https:\/\/[\w.-]+\//.test(m.url)?m.url.slice(0,512):'',
    party:m.party&&typeof m.party==='object'?{code:String(m.party.code||''),size:Number(m.party.size)||1}:undefined
   }
   const status=presence(meta)
   if(meta.title)await fetch('http://'+process.env.ESLL_ENGINE+'/media',{method:'POST',headers:{'X-Engine':process.env.ESLL_TOKEN},body:JSON.stringify(meta),signal:AbortSignal.timeout(2000)}).catch(()=>{})
   result=Response.json({status,joinCode:consumePendingJoin()||consumeExternalJoin()||'',trackToken:consumeExternalTrack()||''})
  }else if(url.pathname==='/api/track/open'){
   if(req.method!=='POST'){res.writeHead(405);return res.end()}
   const {token}=await readJson(req,2000)
   const clean=String(token||'').replace(/[^A-Za-z0-9_-]/g,'')
   if(clean&&clean.length<=1600)externalTrackToken=clean
   result=Response.json({ok:Boolean(clean)})
  }else if(url.pathname==='/api/window'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'||!process.env.ESLL_ENGINE){res.writeHead(403);return res.end()}
   const {action}=await readJson(req,500)
   if(['minimize','maximize','close','drag','mini','restore'].includes(action)){
    await fetch('http://'+process.env.ESLL_ENGINE+'/window',{method:'POST',headers:{'X-Engine':process.env.ESLL_TOKEN},body:JSON.stringify({action}),signal:AbortSignal.timeout(1500)}).catch(()=>{})
   }
   result=Response.json({ok:true})
  }else if(url.pathname==='/api/autostart'){
   if(req.method==='POST'){
    if(req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
    const {enabled}=await readJson(req,500)
    try{result=Response.json(setAutostart(!!enabled))}catch(e){result=Response.json({error:e.message},{status:500})}
   }else result=Response.json(readAutostart())
  }else if(url.pathname==='/api/update'){
   result=Response.json(await checkUpdate(url.searchParams.get('force')==='1'))
  }else if(url.pathname==='/api/update/previous'){
   const release=await rollbackCandidate()
   result=Response.json({version:release?.latest||''})
  }else if(url.pathname==='/api/update/install'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   const payload=await readJson(req,2000)
   result=Response.json(await downloadAndInstall(payload.version,payload.rollback===true))
  }else if(url.pathname==='/api/party/open'){
   if(req.method!=='POST'){res.writeHead(405);return res.end()}
   const {code}=await readJson(req,200)
   const clean=String(code||'').toUpperCase().replace(/[^A-Z0-9]/g,'')
   if(clean.length===6)externalJoinCode=clean
   result=Response.json({ok:clean.length===6})
  }else if(url.pathname==='/api/party/create'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   const {name}=await readJson(req,500)
   try{result=Response.json({room:await createRoomRelay(name)})}
   catch(e){result=Response.json({error:e.message},{status:e.status||503})}
  }else if(url.pathname==='/api/party/join'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   const {code,name}=await readJson(req,500)
   try{result=Response.json({room:await joinRoomRelay(code,name)})}
   catch(e){result=Response.json({error:e.message},{status:e.status||404})}
  }else if(url.pathname==='/api/party/sync'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   const payload=await readJson(req,4000)
   try{result=Response.json({room:await syncRoomRelay(payload.code,payload)})}
   catch(e){result=Response.json({error:e.message},{status:e.status||404})}
  }else if(url.pathname==='/api/party/leave'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   const {code,name}=await readJson(req,500)
   result=Response.json({ok:await leaveRoomRelay(code,name)})
  }else if(url.pathname==='/api/party'){
   const room=await getRoomRelay(url.searchParams.get('code'))
   result=room?Response.json({room}):Response.json({error:'Комната не найдена'},{status:404})
  }else if(url.pathname==='/api/yt-audio'){
   const vid=url.searchParams.get('id')||''
   const info=await resolveYoutubeAudio(vid)
   result=Response.json(info?{ok:true,url:'/api/yt-stream?id='+encodeURIComponent(vid)}:{ok:false})
  }else if(url.pathname==='/api/yt-stream'){
   return streamYoutubeAudio(req,res,url.searchParams.get('id')||'')
  }else if(url.pathname==='/api/offline'){
   result=Response.json({items:listOffline()})
  }else if(url.pathname==='/api/offline/upload'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host){res.writeHead(403);return res.end()}
   try{
    const buf=await readRaw(req,80*1024*1024)
    let meta={}
    try{meta=JSON.parse(decodeURIComponent(String(req.headers['x-track-meta']||'{}')))}catch{}
    result=Response.json({item:saveLocalUpload(meta,buf)})
   }catch(e){result=Response.json({error:e.message||'Ошибка сохранения'},{status:e.status||422})}
  }else if(url.pathname==='/api/offline/save'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   try{result=Response.json({item:await saveOffline(await readJson(req,300000))})}
   catch(e){result=Response.json({error:e.message||'Ошибка сохранения'},{status:422})}
  }else if(url.pathname==='/api/offline/remove'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   const {id}=await readJson(req,500)
   result=Response.json({removed:removeOffline(id)})
  }else if(url.pathname.startsWith('/api/offline/cover/')){
   const fileId=url.pathname.slice('/api/offline/cover/'.length)
   if(req.method==='POST'){
    if(req.headers.origin!=='http://'+host){res.writeHead(403);return res.end()}
    try{
     const buf=await readRaw(req,5*1024*1024)
     const ct=String(req.headers['content-type']||'image/jpeg').split(';')[0].trim().toLowerCase()
     result=Response.json({ok:updateOfflineCover(fileId,buf,ct)})
    }catch(e){result=Response.json({error:e.message},{status:e.status||422})}
   }else{
    const found=getOfflineCover(fileId)
    if(!found){res.writeHead(404);return res.end()}
    res.writeHead(200,{'Content-Type':found.mime,'Cache-Control':'private, max-age=86400'})
    return res.end(found.buf)
   }
  }else if(url.pathname.startsWith('/api/offline/lyrics/')){
   const fileId=url.pathname.slice('/api/offline/lyrics/'.length)
   const found=getOfflineLyrics(fileId)
   result=found?Response.json(found):Response.json({error:'Нет офлайн-текста'},{status:404})
  }else if(url.pathname.startsWith('/api/offline/file/')){
   const fileId=url.pathname.slice('/api/offline/file/'.length)
   const found=getOfflineFile(fileId)
   if(!found){res.writeHead(404);return res.end()}
   const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
   res.setHeader('Content-Type',found.mime)
   res.setHeader('Accept-Ranges','bytes')
   res.setHeader('Cache-Control','private, max-age=3600')
   if(range){
    const from=+range[1],to=Math.min(found.size-1,range[2]?+range[2]:found.size-1)
    if(from>to){res.writeHead(416);return res.end()}
    res.writeHead(206,{'Content-Range':'bytes '+from+'-'+to+'/'+found.size,'Content-Length':to-from+1})
    return found.stream({start:from,end:to}).pipe(res)
   }
   res.writeHead(200,{'Content-Length':found.size})
   return found.stream().pipe(res)
  }else if(url.pathname==='/api/resolve'&&process.env.ESLL_ENGINE){
   const engine=async data=>{
    try{
     const r=await fetch('http://'+process.env.ESLL_ENGINE+'/resolve',{method:'POST',headers:{'X-Engine':process.env.ESLL_TOKEN},body:JSON.stringify(data),signal:AbortSignal.timeout(1500)})
     return await r.json()
    }catch{return null}
   }
   result=Response.json(await autoResolve(url,engine))
  }else if(url.pathname==='/api/esll-id/status'){
   result=Response.json(esllId.getStatus())
  }else if(url.pathname==='/api/esll-id/start'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host){res.writeHead(403);return res.end()}
   result=Response.json(esllId.startAuth(port))
  }else if(url.pathname==='/api/esll-id/open-register'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host){res.writeHead(403);return res.end()}
   result=Response.json(esllId.openRegister())
  }else if(url.pathname==='/api/esll-id/open-account'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host){res.writeHead(403);return res.end()}
   result=Response.json(esllId.openAccount())
  }else if(url.pathname==='/api/open-url'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403);return res.end()}
   const {url:targetUrl}=await readJson(req,2000)
   const ok=/^https?:\/\//i.test(String(targetUrl||''))&&openExternalUrl(String(targetUrl))
   result=Response.json({ok})
  }else if(url.pathname==='/api/esll-id/avatar'&&req.method==='GET'){
   try{
    const img=await esllId.fetchAvatar(url.searchParams.get('url')||'')
    res.writeHead(200,{'Content-Type':img.contentType,'Cache-Control':'private, max-age=300'})
    return res.end(img.buf)
   }catch{res.writeHead(404);return res.end()}
  }else if(url.pathname==='/api/esll-id/sync'){
   if(req.method==='POST'){
    if(req.headers.origin!=='http://'+host||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403);return res.end()}
    const body=await readJson(req,2100000)
    try{result=Response.json(await esllId.pushSync(body.state||{},{baseVersion:body.baseVersion,allowShrink:body.allowShrink}))}
    catch(e){
     if(e.status===409&&e.data)result=Response.json(e.data,{status:409})
     else result=Response.json({error:e.message},{status:e.status||502})
    }
   }else{
    try{result=Response.json(await esllId.pullSync())}
    catch(e){result=Response.json({error:e.message},{status:e.status||502})}
   }
  }else if(url.pathname==='/api/friend/card'){
   if(req.method==='POST'){
    if(req.headers.origin!=='http://'+host||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403);return res.end()}
    const body=await readJson(req,64000)
    try{result=Response.json(await publishProfileCard(String(body.code||'').trim().toLowerCase(),body.card))}
    catch(e){result=Response.json({error:e.message},{status:e.status||400})}
   }else{
    const code=String(url.searchParams.get('code')||'').trim().toLowerCase()
    const force=url.searchParams.get('force')==='1'
    const [relayCard,esllCard]=await Promise.all([
     fetchProfileCard(code,force).catch(()=>null),
     esllId.getFriendProfile(code).catch(()=>null)
    ])
    const card=esllCard?{
     ...(relayCard||{}),
     ...(esllCard.profile||{}),
     name:esllCard.profile?.name||esllCard.name||relayCard?.name||'',
     bio:esllCard.profile?.bio??esllCard.bio??relayCard?.bio??'',
     avatarUrl:esllCard.profile?.avatarUrl||esllCard.avatarUrl||esllCard.avatar||relayCard?.avatarUrl||'',
     coverUrl:esllCard.profile?.coverUrl||esllCard.coverUrl||relayCard?.coverUrl||'',
     waveMood:esllCard.waveMood||relayCard?.waveMood||'',
     stats:relayCard?.stats||esllCard.stats||null,
     nowPlaying: relayCard ? relayCard.nowPlaying : esllCard.nowPlaying || esllCard.currentTrack || null,
     topTracks: relayCard?.topTracks?.length ? relayCard.topTracks : (Array.isArray(esllCard.topTracks) ? esllCard.topTracks : []),
     topArtists: relayCard?.topArtists?.length ? relayCard.topArtists : (Array.isArray(esllCard.topArtists) ? esllCard.topArtists : []),
     favTracks:relayCard?.favTracks?.length?relayCard.favTracks:(Array.isArray(esllCard.favTracks)?esllCard.favTracks:[]),
     playlists:relayCard?.playlists?.length?relayCard.playlists:(Array.isArray(esllCard.playlists)?esllCard.playlists:[])
    }:relayCard
    result=card?Response.json({card}):Response.json({error:'Карточка профиля не найдена'},{status:404})
   }
  }else if(url.pathname==='/api/esll-id/friend'&&req.method==='GET'){
   try{result=Response.json(await esllId.getFriendProfile(url.searchParams.get('code')||''))}
   catch(e){result=Response.json({error:e.message},{status:e.status||404})}
  }else if(url.pathname==='/api/esll-id/friends'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403);return res.end()}
   const body=await readJson(req,1000)
   try{result=Response.json(await esllId.friendAction(body))}
   catch(e){result=Response.json({error:e.message},{status:e.status||400})}
  }else if(url.pathname==='/api/esll-id/profile'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403);return res.end()}
   const body=await readJson(req,2000)
   try{result=Response.json(await esllId.updateProfile(body))}
   catch(e){result=Response.json({error:e.message},{status:e.status||400})}
  }else if(url.pathname==='/api/esll-id/logout'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host){res.writeHead(403);return res.end()}
   result=Response.json(await esllId.logout())
  }else if(url.pathname==='/api/account'){
   let body=''
   req.setEncoding('utf8')
   for await(const part of req){body+=part;if(body.length>900000){res.writeHead(413);return res.end()}}
   const key=req.headers['x-local-profile']
   result=await desktopAccount(new Request(url,{method:req.method,headers:req.headers,body:body||undefined}),database,/^[a-f0-9-]{36}$/.test(key)?key:null,account,friends)
  }else result=await api(new Request(url,{method:req.method}))
  res.writeHead(result.status,{'Content-Type':'application/json','Cache-Control':'no-store'})
  return res.end(await result.text())
 }
 const name=url.pathname==='/'?'index.html':url.pathname.slice(1)
 if(!/^[a-z0-9_-]+\.[a-z0-9]+$/i.test(name))throw Error()
 let buf=await readFile(new URL('./web/'+name,import.meta.url))
 if(name==='index.html'&&process.env.ESLL_ENGINE)buf=Buffer.from(buf.toString().replace('<html lang="ru">','<html lang="ru" data-desktop>'))
 res.setHeader('Content-Type',types[name.split('.').pop()]||'application/octet-stream')
 const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
 if(range){
 const from=+range[1],to=Math.min(buf.length-1,range[2]?+range[2]:buf.length-1)
 if(from>to){res.writeHead(416);return res.end()}
 res.writeHead(206,{'Content-Range':'bytes '+from+'-'+to+'/'+buf.length,'Content-Length':to-from+1})
 return res.end(buf.subarray(from,to+1))
 }
 res.setHeader('Accept-Ranges','bytes');res.end(buf)
 }catch(e){res.writeHead(e?.status||404);res.end()}
}).listen(port,'127.0.0.1',()=>console.log('http://'+host))

if(process.env.ESLL_ENGINE){process.stdin.resume();process.stdin.on('end',()=>process.exit())}
