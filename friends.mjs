import {createHash,randomBytes,createCipheriv,createDecipheriv,randomUUID} from 'node:crypto'
import {deflateRawSync,inflateRawSync} from 'node:zlib'

const base=String(process.env.ESLL_PARTY_RELAY||'https://music.esllstudio.ru/api/jam-relay').replace(/\/+$/,'')
const keyFor=(code,purpose)=>createHash('sha256').update('esll-friends-v1/'+purpose+'/'+code).digest()
const inbox=code=>base+'/esll-friends-'+keyFor(code,'topic').toString('hex')
const profileTopic=code=>base+'/esll-p-'+keyFor(code,'profile-topic').toString('hex').slice(0,32)
const valid=code=>typeof code==='string'&&/^[a-f0-9]{12}$/.test(code)
const failure=()=>Error('Сервер заявок недоступен. Проверьте сеть и обновите список.')
const lifetime=12*3600*1000
const profileCardCache=new Map()
const remoteKeyRe=/^(sc|yt|ya|sp|au|dz|ap):/

const safeUrl=(raw,max=512)=>{
 const s=String(raw||'').trim().slice(0,max)
 return /^(https?:\/\/|\/)/i.test(s)?s:''
}
const nonNegInt=v=>{
 const n=Number(v)
 return Number.isFinite(n)&&n>0?Math.floor(n):0
}
function sanitizeRemoteTrack(t){
 if(!t||typeof t!=='object')return null
 const key=String(t.key||'').trim().slice(0,160)
 const name=String(t.name||'').trim().slice(0,120)
 if(!remoteKeyRe.test(key)||!name)return null
 return {
  key,
  source:String(t.source||key.split(':')[0]||'').slice(0,16),
  name,
  artist:String(t.artist||'').trim().slice(0,120),
  cover:safeUrl(t.cover,512),
  d:nonNegInt(t.d)
 }
}
export function sanitizeProfileCard(raw){
 const c=raw&&typeof raw==='object'?raw:{}
 const nowPlaying=sanitizeRemoteTrack(c.nowPlaying)
 const st=c.stats&&typeof c.stats==='object'?c.stats:{}
 const topTracks=(Array.isArray(c.topTracks)?c.topTracks:[]).slice(0,8).map(t=>{
  if(!t||typeof t!=='object')return null
  const name=String(t.name||'').trim().slice(0,120)
  if(!name)return null
  const key=String(t.key||'').trim().slice(0,160)
  const validKey=remoteKeyRe.test(key)?key:''
  return {
   key:validKey,
   source:validKey?String(t.source||validKey.split(':')[0]||'').slice(0,16):'',
   name,
   artist:String(t.artist||'').trim().slice(0,120),
   cover:safeUrl(t.cover,512),
   d:nonNegInt(t.d),
   count:nonNegInt(t.count)
  }
 }).filter(Boolean)
 const topArtists=(Array.isArray(c.topArtists)?c.topArtists:[]).slice(0,5).map(a=>{
  if(!a||typeof a!=='object')return null
  const name=String(a.name||'').trim().slice(0,80)
  if(!name)return null
  return {name,count:nonNegInt(a.count),image:safeUrl(a.image,512)}
 }).filter(Boolean)
 const favTracks=(Array.isArray(c.favTracks)?c.favTracks:[]).map(sanitizeRemoteTrack).filter(Boolean).slice(0,10)
 const playlists=(Array.isArray(c.playlists)?c.playlists:[]).slice(0,6).map(p=>{
  if(!p||typeof p!=='object')return null
  const name=String(p.name||'').trim().slice(0,80)
  if(!name)return null
  const tracks=(Array.isArray(p.tracks)?p.tracks:[]).slice(0,10).map(sanitizeRemoteTrack).filter(Boolean)
  return {name,count:nonNegInt(p.count),cover:safeUrl(p.cover,512),...(tracks.length?{tracks}:{})}
 }).filter(Boolean)
 return {
  name:String(c.name||'').trim().slice(0,32),
  bio:String(c.bio||'').trim().slice(0,180),
  avatarUrl:safeUrl(c.avatarUrl,512),
  coverUrl:safeUrl(c.coverUrl,512),
  onlineUntil:Math.min(Date.now()+180000,nonNegInt(c.onlineUntil)),
  banner:/^#[0-9a-f]{6}$/i.test(c.banner)?c.banner:'',
  waveMood:String(c.waveMood||'').trim().slice(0,40),
  updatedAt:Number.isFinite(Number(c.updatedAt))&&Number(c.updatedAt)>0?Number(c.updatedAt):Date.now(),
  recentTracks:(Array.isArray(c.recentTracks)?c.recentTracks:[]).slice(0,8).map(sanitizeRemoteTrack).filter(Boolean),
  nowPlaying,
  stats:{
   seconds:nonNegInt(st.seconds),
   listens:nonNegInt(st.listens),
   favCount:nonNegInt(st.favCount),
   listsCount:nonNegInt(st.listsCount),
   artistsCount:nonNegInt(st.artistsCount)
  },
  topTracks,
  topArtists,
  favTracks,
  playlists
 }
}

// The invitation code is shared out of band. Keep names and codes out of relay logs.
function seal(code,event,purpose='message'){
 const iv=randomBytes(12)
 const cipher=createCipheriv('aes-256-gcm',keyFor(code,purpose),iv)
 const data=Buffer.concat([cipher.update(JSON.stringify(event),'utf8'),cipher.final()])
 return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64')
}
function open(code,message,purpose='message'){
 const bytes=Buffer.from(message,'base64')
 const cipher=createDecipheriv('aes-256-gcm',keyFor(code,purpose),bytes.subarray(0,12))
 cipher.setAuthTag(bytes.subarray(12,28))
 return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString())
}
function sealBytes(code,buf,purpose){
 const iv=randomBytes(12)
 const cipher=createCipheriv('aes-256-gcm',keyFor(code,purpose),iv)
 const data=Buffer.concat([cipher.update(buf),cipher.final()])
 return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64')
}
function openBytes(code,message,purpose){
 const bytes=Buffer.from(message,'base64')
 const cipher=createDecipheriv('aes-256-gcm',keyFor(code,purpose),bytes.subarray(0,12))
 cipher.setAuthTag(bytes.subarray(12,28))
 return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()])
}
function sealCard(code,card){
 const full=card
 card={...full,recentTracks:[],playlists:full.playlists.map(({tracks,...meta})=>meta)}
 const variants=[
  full,
  {...full,recentTracks:full.recentTracks.map(t=>({...t,cover:''})),playlists:full.playlists.map(p=>({...p,tracks:p.tracks?.slice(0,3)}))},
  card,
  {...card,favTracks:(card.favTracks||[]).slice(0,6),playlists:(card.playlists||[]).slice(0,4)},
  {...card,favTracks:(card.favTracks||[]).slice(0,4).map(t=>({...t,cover:''})),topTracks:(card.topTracks||[]).map(t=>({...t,cover:''})),playlists:(card.playlists||[]).slice(0,4).map(p=>({...p,cover:''}))},
  {...card,favTracks:[],topArtists:(card.topArtists||[]).map(a=>({...a,image:''})),topTracks:(card.topTracks||[]).slice(0,5).map(t=>({...t,cover:''})),playlists:(card.playlists||[]).slice(0,3).map(p=>({...p,cover:''}))}
 ]
 let msg=''
 for(const v of variants){
  const packed=Buffer.concat([Buffer.from([1]),deflateRawSync(Buffer.from(JSON.stringify(v),'utf8'))])
  msg=sealBytes(code,packed,'profile-card')
  if(msg.length<=3900)return msg
 }
 return msg
}
function openCard(code,message){
 const plain=openBytes(code,message,'profile-card')
 if(plain.length>0&&plain[0]===1){
  return JSON.parse(inflateRawSync(plain.subarray(1)).toString('utf8'))
 }
 return JSON.parse(plain.toString('utf8'))
}
export async function publishProfileCard(code,card){
 if(!valid(code))throw Error('Некорректный код профиля')
 const clean=sanitizeProfileCard(card)
 const message=sealCard(code,clean)
 const r=await fetch(profileTopic(code),{method:'POST',headers:{'Cache':'yes'},body:message,signal:AbortSignal.timeout(4500)}).catch(()=>null)
 if(!r?.ok)throw Error('Не удалось опубликовать карточку профиля')
 profileCardCache.set(code,{card:clean,at:Date.now()})
 return {ok:true,card:clean}
}
export async function fetchProfileCard(code,force=false){
 if(!valid(code))return null
 const cached=profileCardCache.get(code)
 if(!force&&cached&&cached.card&&Date.now()-cached.at<15000)return cached.card
 const r=await fetch(profileTopic(code)+'/json?poll=1&since=12h',{signal:AbortSignal.timeout(4500)}).catch(()=>null)
 if(!r?.ok)return cached?.card||null
 let best=null
 for(const line of (await r.text()).split('\n')){
  if(!line.trim())continue
  let parsed
  try{
   const msg=JSON.parse(line).message
   if(!msg)continue
   parsed=openCard(code,msg)
  }catch{continue}
  const clean=sanitizeProfileCard(parsed)
  if(!best||clean.updatedAt>=best.updatedAt)best=clean
 }
 if(best)profileCardCache.set(code,{card:best,at:Date.now()})
 else profileCardCache.delete(code)
 return best
}
export function friendStore(db){
 const sql=(q,...args)=>db.prepare(q).bind(...args)
 sql('CREATE TABLE IF NOT EXISTS remote_friends (owner TEXT, peer TEXT, data TEXT NOT NULL, PRIMARY KEY(owner,peer))').run()
 const read=(owner,peer)=>JSON.parse(sql('SELECT data FROM remote_friends WHERE owner=? AND peer=?',owner,peer).first()?.data||'null')
 const put=(owner,peer,row)=>sql('INSERT OR REPLACE INTO remote_friends VALUES(?,?,?)',owner,peer,JSON.stringify(row)).run()
 function apply(me,e){
  if(!valid(e.from)||e.from===me.code||typeof e.name!=='string'||typeof e.id!=='string'||!Number.isFinite(e.at)||e.at<Date.now()-lifetime||e.at>Date.now()+300000)return
  const old=read(me.code,e.from)
  if(old?.seen>=e.at||old?.status==='removed'&&old.id===e.id)return
  const row={name:e.name.slice(0,30),seen:e.at,id:e.id}
  if(e.type==='invite'){
   if(old?.status==='accepted'||old?.status==='sent'&&old.id<e.id&&Date.now()-old.at<lifetime)return
   row.status='received'
  }else if(e.type==='accept'&&old?.status==='sent'&&old.id===e.id)row.status='accepted'
  else if(e.type==='remove'&&old?.id===e.id)row.status='removed'
  else return
  put(me.code,e.from,row)
 }
 async function refresh(me){
  const r=await fetch(inbox(me.code)+'/json?poll=1&since=12h',{signal:AbortSignal.timeout(5500)})
  if(!r.ok)throw failure()
  for(const line of (await r.text()).split('\n')){
   let event
   try{event=open(me.code,JSON.parse(line).message)}catch{continue}
   if(event)apply(me,event)
  }
 }
 function list(me){
  return sql('SELECT peer,data FROM remote_friends WHERE owner=?',me.code).all().results.flatMap(({peer,data})=>{
   const row=JSON.parse(data)
   if(row.status==='removed')return []
   return [{name:row.name,code:peer,sender:row.status==='sent'?me.code:peer,accepted:row.status==='accepted'?1:0,remote:true,expired:row.status==='sent'&&Date.now()-row.at>lifetime}]
  })
 }
 async function send(me,peer,type){
  if(!valid(peer)||me.code===peer)throw Error('Введите код другого профиля из 12 символов')
  const old=read(me.code,peer)
  if(type==='invite'&&old?.status==='received')type='accept'
  if(type==='invite'&&old?.status==='accepted')throw Error('Вы уже друзья')
  if(type==='accept'&&old?.status!=='received')throw Error('Заявка не найдена')
  if(type==='remove'&&!old)return
  const id=type==='invite'?randomUUID():old.id
  const at=Date.now()
  const message=seal(peer,{type,id,at,from:me.code,name:me.name})
  const r=await fetch(inbox(peer),{method:'POST',body:message,signal:AbortSignal.timeout(5500)}).catch(()=>null)
  if(!r?.ok)throw failure()
  put(me.code,peer,{id,at,name:old?.name||peer,seen:old?.seen||0,status:type==='invite'?'sent':type==='accept'?'accepted':'removed'})
 }
 return {list,send,refresh}
}

export async function desktopAccount(req,db,owner,account,store){
 const me=owner&&db.prepare('SELECT code,name FROM profiles WHERE owner=?').bind(owner).first()
 if(!me)return account(req,db,owner)
 if(req.method==='GET'&&!new URL(req.url).searchParams.has('restore')){
  const data=await (await account(req,db,owner)).json()
  if(new URL(req.url).searchParams.has('friends')){
   try{await store.refresh(me)}catch{data.friendError=failure().message}
  }
  return Response.json({...data,links:[...data.links,...store.list(me)]})
 }
 if(req.method==='POST'&&req.headers.get('origin')===new URL(req.url).origin&&req.headers.get('content-type')?.startsWith('application/json')){
  const {action,code}=await req.clone().json()
  if(['invite','accept','remove'].includes(action)&&valid(code)&&!db.prepare('SELECT code FROM profiles WHERE code=?').bind(code).first()){
   try{await store.send(me,code,action);return Response.json({ok:true})}
   catch(e){return Response.json({error:e.message},{status:400})}
  }
 }
 return account(req,db,owner)
}

// Separate channels for paired devices, room discussion and shared lists.
// Only encrypted, short-lived messages leave the server.
const channels=new Map()
function listenChannel(topic){
 if(channels.has(topic)){
  const current=channels.get(topic)
  current.used=Date.now()
  return current
 }
 if(channels.size>=96)throw Error('Слишком много подключений')
 const c={used:Date.now(),messages:new Map(),abort:new AbortController(),ready:false}
 channels.set(topic,c)
 const timer=setInterval(()=>{
  if(Date.now()-c.used>35000){
   clearInterval(timer);c.abort.abort();channels.delete(topic)
  }
 },10000)
 timer.unref()
 const signal=c.abort.signal
 async function read(){
  try{
   const r=await fetch(base+'/'+topic+'/json?since=12h',{signal})
   if(!r.ok||!r.body)throw failure()
   c.ready=true
   const decoder=new TextDecoder()
   let pending=''
   for await(const buf of r.body){
    pending+=decoder.decode(buf,{stream:true})
    if(pending.length>1024*1024)throw failure()
    const lines=pending.split('\n');pending=lines.pop()
    for(const line of lines){
     let entry
     try{entry=JSON.parse(line)}catch{continue}
     if(entry?.event!=='message'||typeof entry.message!=='string'||entry.message.length>4096)continue
     c.messages.set(entry.id,entry.message)
     if(c.messages.size>120)c.messages.delete(c.messages.keys().next().value)
    }
   }
  }catch{}finally{
   c.ready=false
   if(!signal.aborted)setTimeout(()=>{if(!signal.aborted)read()},4500).unref()
  }
 }
 read()
 return c
}
export async function exchangeChannel({key,send,cursor}){
 if(typeof key!=='string'||!/^(?:pair-[a-f0-9]{32}|list-[a-f0-9]{32}|mail-[a-f0-9]{12}|jam-[A-Z0-9]{6})$/.test(key))throw Error('Некорректный ключ')
 const topic='esll-v2-'+keyFor(key,'channel').toString('hex').slice(0,40)
 if(send){
  const payload=Buffer.from(JSON.stringify(send))
  if(payload.length>40000)throw Error('Слишком много треков для одного сообщения')
  const msg=sealBytes(key,deflateRawSync(payload),'channel')
  if(msg.length>3900)throw Error('Сократите список для передачи')
  const r=await fetch(base+'/'+topic,{method:'POST',headers:{'Content-Type':'text/plain'},body:msg,signal:AbortSignal.timeout(6000)})
  await r.body?.cancel()
  if(!r.ok)throw failure()
  return {ok:true}
 }
 const c=listenChannel(topic),batch=[...c.messages]
 const start=batch.findIndex(([id])=>id===cursor)+1
 const events=[]
 for(const [,msg] of batch.slice(start)){
  try{
   const raw=openBytes(key,msg,'channel')
   events.push(JSON.parse(inflateRawSync(raw,{maxOutputLength:40000}).toString()))
  }catch{}
 }
 return {ready:c.ready,events,cursor:batch.at(-1)?.[0]||''}
}
