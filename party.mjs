import {randomBytes} from 'node:crypto'

const ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_TTL=2*60*60*1000
const MAX_MEMBERS=10
const RELAY_BASE=String(process.env.ESLL_PARTY_RELAY||'https://music.esllstudio.ru/api/jam-relay').replace(/\/+$/,'')
const TOPIC_PREFIX='esll-music-jam-v1-'
const rooms=new Map()
let relayOffsetMs=0,relayClockSynced=false

function relayNow(){return Date.now()+relayOffsetMs}

function calibrateClock(res,t0,t1=Date.now()){
 const raw=res?.headers?.get?.('date')
 if(!raw)return
 const serverMs=Date.parse(raw)
 if(!Number.isFinite(serverMs))return
 const sample=(serverMs+500)-(t0+t1)/2
 const effective=Math.abs(sample)<1200?0:Math.round(sample)
 relayOffsetMs=relayClockSynced?Math.round(relayOffsetMs*0.6+effective*0.4):effective
 relayClockSynced=true
}

function generateCode(){
 const bytes=randomBytes(6)
 let code=''
 for(let i=0;i<6;i++)code+=ALPHABET[bytes[i]%ALPHABET.length]
 return code
}

function normalizeCode(code){
 const c=String(code||'').toUpperCase().replace(/[^A-Z0-9]/g,'')
 return c.length===6?c:''
}

function pruneRooms(){
 const now=relayNow()
 for(const [code,room] of rooms){
  if(now-room.updatedAt>ROOM_TTL){rooms.delete(code);hosted.delete(code)}
 }
}

function serializeRoom(room){
 if(!room)return null
 const rNow=relayNow(),lNow=Date.now()
 const elapsed=room.playing?Math.max(0,rNow-(room.startAt||room.updatedAt))/1000*(room.rate||1):0
 const pos=Math.max(0,room.duration>0?Math.min(room.duration,room.position+elapsed):room.position+elapsed)
 const localStartAt=room.startAt?Math.round(room.startAt-relayOffsetMs):0
 return {
  code:room.code,
  host:room.host,
  members:[...room.members],
  size:room.members.length,
  maxSize:MAX_MEMBERS,
  track:room.track,
  playing:room.playing,
  position:Math.round(pos*1000)/1000,
  sampledAt:lNow,startAt:localStartAt,rate:room.rate||1,seekId:room.seekId||0,
  duration:room.duration,
  updatedAt:room.updatedAt
 }
}

function topicUrl(code){return RELAY_BASE+'/'+TOPIC_PREFIX+code}

function offline(){return Object.assign(Error('Сервер Jam недоступен. Проверьте подключение и повторите попытку.'),{status:503})}

async function publishEvent(code,event){
 try{
  const t0=Date.now()
  const r=await fetch(topicUrl(code),{
   method:'POST',
   headers:{'Content-Type':'application/json','Cache':'yes'},
   body:JSON.stringify(event),
   signal:AbortSignal.timeout(4000)
  })
  calibrateClock(r,t0)
  return r.ok
 }catch{return false}
}

export function parseRelayLines(ndjson,code='',previous=null){
 const lines=String(ndjson||'').split(/\r?\n/).filter(Boolean)
 const members=new Set(previous?.members||[])
 let room=previous
 for(const line of lines){
  let envelope
  try{envelope=JSON.parse(line)}catch{continue}
  if(envelope.event&&envelope.event!=='message')continue
  let ev
  try{ev=typeof envelope.message==='string'?JSON.parse(envelope.message):envelope}catch{continue}
  if(!ev||typeof ev!=='object')continue
  if(code&&ev.code&&ev.code!==code)continue
  const ts=Number(ev.updatedAt)||((Number(envelope.time)||0)*1000)||Date.now()
  if(ev.type==='close'&&room&&ts>=room.updatedAt){room=null;members.clear();continue}
  if(ev.type==='join'&&ev.name){
   if(members.size<MAX_MEMBERS)members.add(String(ev.name).slice(0,32))
  }else if(ev.type==='leave'&&ev.name){
   members.delete(String(ev.name).slice(0,32))
  }else if(ev.type==='state'||ev.type==='create'){
   if(ev.host)members.add(String(ev.host).slice(0,32))
   if(!room||ts>=room.updatedAt){
    room={
     code:normalizeCode(ev.code||code)||code,
     host:String(ev.host||room?.host||'Слушатель').slice(0,32),
     members:[...members],
     track:typeof ev.track?.key==='string'?{
      key:ev.track.key.slice(0,256),source:String(ev.track.source||'').slice(0,16),
      name:String(ev.track.name||'').slice(0,160),artist:String(ev.track.artist||'').slice(0,160),
      cover:typeof ev.track.cover==='string'&&ev.track.cover.startsWith('https://')?ev.track.cover.slice(0,512):'',
      d:Math.max(0,Math.min(86400,Number(ev.track.d)||0))
     }:null,
     playing:!!ev.playing,
     position:Math.max(0,Number(ev.position)||0),
     duration:Math.max(0,Number(ev.duration)||0),
     startAt:Math.min(ts+5000,Math.max(ts,Number(ev.startAt)||ts)),
     rate:Math.min(2,Math.max(.8,Number(ev.rate)||1)),
     seekId:Number(ev.seekId)||0,
     updatedAt:ts
    }
   }
  }
 }
 if(room)room.members=[...members].slice(0,MAX_MEMBERS)
 return room
}

async function fetchRemoteRoom(code){
 const key=normalizeCode(code)
 if(!key)return null
 try{
  const t0=Date.now()
  const r=await fetch(topicUrl(key)+'/json?poll=1&since=2h',{signal:AbortSignal.timeout(4500)})
  calibrateClock(r,t0)
  if(!r.ok)throw offline()
  const text=await r.text()
  const remote=parseRelayLines(text,key)
  if(!remote)return null
  const local=rooms.get(key)
  if(!local||remote.updatedAt>=local.updatedAt){
   const mergedMembers=new Set([...(local?.members||[]),...(remote.members||[])])
   remote.members=[...mergedMembers].slice(0,MAX_MEMBERS)
   rooms.set(key,remote)
   return remote
  }
  return local
 }catch{throw offline()}
}

export function createRoom(hostName='Слушатель'){
 pruneRooms()
 let code=generateCode()
 while(rooms.has(code))code=generateCode()
 const host=String(hostName||'Слушатель').trim().slice(0,32)||'Слушатель'
 const room={
  code,
  host,
  members:[host],
  track:null,
  playing:false,
  position:0,
  duration:0,
  updatedAt:relayNow()
 }
 rooms.set(code,room)
 return serializeRoom(room)
}

export function joinRoom(code,userName='Гость'){
 pruneRooms()
 const key=normalizeCode(code)
 const room=rooms.get(key)
 if(!room)throw Error('Комната не найдена')
 const name=String(userName||'Гость').trim().slice(0,32)||'Гость'
 if(!room.members.includes(name)){
  if(room.members.length>=MAX_MEMBERS)throw Error('Комната заполнена')
  room.members.push(name)
 }
 return serializeRoom(room)
}

export function syncRoom(code,patch={}){
 pruneRooms()
 const key=normalizeCode(code)
 const room=rooms.get(key)
 if(!room)throw Error('Комната не найдена')
 if(patch.track===null)room.track=null
 if(patch.track&&typeof patch.track==='object'){
  room.track={
   key:String(patch.track.key||'').slice(0,256),
   source:String(patch.track.source||'').slice(0,16),
   name:String(patch.track.name||'').slice(0,160),
   artist:String(patch.track.artist||'').slice(0,160),
   cover:typeof patch.track.cover==='string'&&patch.track.cover.startsWith('https://')?patch.track.cover.slice(0,512):'',
   d:Math.max(0,Math.floor(Number(patch.track.d)||0))
  }
 }
 if(typeof patch.playing==='boolean')room.playing=patch.playing
 if(Number.isFinite(Number(patch.position)))room.position=Math.max(0,Math.min(86400,Number(patch.position)))
 if(Number.isFinite(Number(patch.duration)))room.duration=Math.max(0,Math.min(86400,Number(patch.duration)))
 room.updatedAt=Math.max(relayNow(),room.updatedAt+1)
 if(Number(patch.startIn)>0){
  room.startAt=room.updatedAt+Math.min(5000,Math.max(0,Number(patch.startIn)))
 }else if(Number(patch.startAt)>0){
  room.startAt=Math.min(room.updatedAt+5000,Math.max(room.updatedAt,Number(patch.startAt)+relayOffsetMs))
 }else{
  room.startAt=room.updatedAt
 }
 room.rate=Math.max(.8,Math.min(2,Number(patch.rate)||1))
 room.seekId=Number(patch.seekId)||0
 return serializeRoom(room)
}

export function getRoom(code){
 pruneRooms()
 const key=normalizeCode(code)
 const room=rooms.get(key)
 return room?serializeRoom(room):null
}

export function leaveRoom(code,userName){
 const key=normalizeCode(code)
 const room=rooms.get(key)
 if(!room)return false
 const name=String(userName||'').trim()
 room.members=room.members.filter(m=>m!==name)
 if(!room.members.length)rooms.delete(key)
 return true
}

// Cross-PC relay wrappers
export async function createRoomRelay(hostName='Слушатель'){
 const room=createRoom(hostName)
 if(!await publishEvent(room.code,{type:'create',code:room.code,host:room.host,track:null,playing:false,position:0,duration:0,updatedAt:room.updatedAt})){rooms.delete(room.code);throw offline()}
 hosted.add(room.code)
 return room
}
export async function joinRoomRelay(code,userName='Гость'){
 const key=normalizeCode(code)
 if(!key)throw Error('Неверный код комнаты')
 let room=rooms.get(key)
 if(room?.host===String(userName).trim())throw Error('Имя ведущего уже занято')
 if(!room)room=await fetchRemoteRoom(key)
 if(!room)throw Error('Комната не найдена')
 const before=[...room.members]
 const joined=joinRoom(key,userName)
 if(!await publishEvent(key,{type:'join',code:key,name:String(userName||'Гость').trim().slice(0,32),updatedAt:relayNow()})){room.members=before;throw offline()}
 watchRoom(key)
 return joined
}
export async function syncRoomRelay(code,patch={}){
 const current=rooms.get(normalizeCode(code))
 if(patch.transfer&&(!current||!hosted.has(current.code)||!current.members.includes(patch.transfer)))throw Error('Участник недоступен')
 const shared=patch.track&&/^(sc|yt|ya|sp|au|dz|ap):/.test(patch.track.key)
 const room=syncRoom(code,shared?patch:{track:null,playing:false,position:0,duration:0})

 if(hosted.has(room.code))watchRoom(room.code)
 if(patch.transfer)room.host=patch.transfer
 if(!await publishEvent(room.code,{type:'state',code:room.code,host:room.host,track:room.track,playing:room.playing,position:rooms.get(room.code).position,duration:room.duration,updatedAt:room.updatedAt,startAt:room.startAt,rate:room.rate,seekId:room.seekId}))throw offline()
 if(patch.transfer){current.host=patch.transfer;hosted.delete(room.code)}
 else hosted.add(room.code)
 return room
}
// One upstream subscription per listener. Local reads never download the history again.
const streams=new Map()
const hosted=new Set()
function watchRoom(key){
 const existing=streams.get(key)
 if(existing){existing.read=Date.now();return existing}
 const sub={read:Date.now(),lost:false,controller:new AbortController()}
 streams.set(key,sub)
 const {signal}=sub.controller
 const timer=setInterval(()=>{
  if(Date.now()-sub.read>100000||!rooms.has(key))sub.controller.abort()
 },10000)
 timer.unref()
 signal.addEventListener('abort',()=>{clearInterval(timer);streams.delete(key)},{once:true})
 async function connect(){
  if(signal.aborted)return
  try{
   const t0=Date.now()
   const r=await fetch(topicUrl(key)+'/json?since=2m',{signal})
   calibrateClock(r,t0)
   if(!r.ok||!r.body)throw offline()
   sub.lost=false
   const decoder=new TextDecoder()
   let pending=''
   for await(const chunk of r.body){
    if(signal.aborted)return
    pending+=decoder.decode(chunk,{stream:true})
    if(pending.length>1000000)throw offline()
    const lines=pending.split('\n')
    pending=lines.pop()
    if(!lines.length)continue
    const current=rooms.get(key)
    const next=parseRelayLines(lines.join('\n'),key,current)
    if(hosted.has(key)){if(next&&current)current.members=next.members;continue}
    if(!next){rooms.delete(key);sub.controller.abort();return}
    rooms.set(key,next)
   }
  }catch{}
  if(!signal.aborted){sub.lost=true;setTimeout(connect,2000).unref()}
 }
 connect()
 return sub
}
export async function getRoomRelay(code){
 const key=normalizeCode(code)
 if(!key)return null
 const room=getRoom(key)
 if(!room)return null
 if(watchRoom(key).lost)throw offline()
 return room
}
export async function leaveRoomRelay(code,userName){
 const key=normalizeCode(code)
 const shared=rooms.get(key)
 if(shared&&userName!==shared.host&&hosted.has(key)){
  const ok=leaveRoom(key,userName)
  await publishEvent(key,{type:'leave',code:key,name:String(userName||'').trim().slice(0,32),updatedAt:relayNow()})
  return ok
 }
 const hosting=hosted.delete(key)
 streams.get(key)?.controller.abort()
 const ok=leaveRoom(key,userName)
 rooms.delete(key)
 if(key)await publishEvent(key,{type:hosting?'close':'leave',code:key,name:String(userName||'').trim().slice(0,32),updatedAt:relayNow()})
 return ok
}
