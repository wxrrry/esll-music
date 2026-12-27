import {createHash,randomBytes,createCipheriv,createDecipheriv,randomUUID} from 'node:crypto'

const base=String(process.env.ESLL_PARTY_RELAY||'https://ntfy.sh').replace(/\/+$/,'')
const keyFor=(code,purpose)=>createHash('sha256').update('esll-friends-v1/'+purpose+'/'+code).digest()
const inbox=code=>base+'/esll-friends-'+keyFor(code,'topic').toString('hex')
const profileTopic=code=>base+'/esll-profile-'+keyFor(code,'profile-topic').toString('hex')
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
  return {name,count:nonNegInt(p.count),cover:safeUrl(p.cover,512)}
 }).filter(Boolean)
 return {
  name:String(c.name||'').trim().slice(0,32),
  bio:String(c.bio||'').trim().slice(0,180),
  avatarUrl:safeUrl(c.avatarUrl,512),
  waveMood:String(c.waveMood||'').trim().slice(0,40),
  updatedAt:Number.isFinite(Number(c.updatedAt))&&Number(c.updatedAt)>0?Number(c.updatedAt):Date.now(),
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
export async function publishProfileCard(code,card){
 if(!valid(code))throw Error('Некорректный код профиля')
 const clean=sanitizeProfileCard(card)
 const message=seal(code,clean,'profile-card')
 const r=await fetch(profileTopic(code),{method:'POST',headers:{'Cache':'yes'},body:message,signal:AbortSignal.timeout(4500)}).catch(()=>null)
 if(!r?.ok)throw Error('Не удалось опубликовать карточку профиля')
 profileCardCache.set(code,{card:clean,at:Date.now()})
 return {ok:true,card:clean}
}
export async function fetchProfileCard(code){
 if(!valid(code))return null
 const cached=profileCardCache.get(code)
 if(cached&&Date.now()-cached.at<30000)return cached.card
 const r=await fetch(profileTopic(code)+'/json?poll=1&since=12h',{signal:AbortSignal.timeout(4500)}).catch(()=>null)
 if(!r?.ok)return cached?.card||null
 let best=null
 for(const line of (await r.text()).split('\n')){
  if(!line.trim())continue
  let parsed
  try{
   const msg=JSON.parse(line).message
   if(!msg)continue
   parsed=open(code,msg,'profile-card')
  }catch{continue}
  const clean=sanitizeProfileCard(parsed)
  if(!best||clean.updatedAt>=best.updatedAt)best=clean
 }
 profileCardCache.set(code,{card:best,at:Date.now()})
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
