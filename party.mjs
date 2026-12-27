import {randomBytes} from 'node:crypto'

const ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_TTL=2*60*60*1000
const MAX_MEMBERS=10
const RELAY_BASE=String(process.env.ESLL_PARTY_RELAY||'https://ntfy.sh').replace(/\/+$/,'')
const TOPIC_PREFIX='esll-music-jam-v1-'
const rooms=new Map()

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
 const now=Date.now()
 for(const [code,room] of rooms){
  if(now-room.updatedAt>ROOM_TTL)rooms.delete(code)
 }
}

function serializeRoom(room){
 if(!room)return null
 const now=Date.now()
 const elapsed=room.playing?(now-room.updatedAt)/1000:0
 const pos=Math.max(0,room.duration>0?Math.min(room.duration,room.position+elapsed):room.position+elapsed)
 return {
  code:room.code,
  host:room.host,
  members:[...room.members],
  size:room.members.length,
  maxSize:MAX_MEMBERS,
  track:room.track,
  playing:room.playing,
  position:Math.round(pos*10)/10,
  duration:room.duration,
  updatedAt:room.updatedAt
 }
}

function topicUrl(code){return RELAY_BASE+'/'+TOPIC_PREFIX+code}

function offline(){return Object.assign(Error('Сервер Jam недоступен. Проверьте подключение и повторите попытку.'),{status:503})}

async function publishEvent(code,event){
 try{
  const r=await fetch(topicUrl(code),{
   method:'POST',
   headers:{'Content-Type':'application/json','Cache':'yes'},
   body:JSON.stringify(event),
   signal:AbortSignal.timeout(4000)
  })
  return r.ok
 }catch{return false}
}

export function parseRelayLines(ndjson,code=''){
 const lines=String(ndjson||'').split(/\r?\n/).filter(Boolean)
 const members=new Set()
 let room=null
 for(const line of lines){
  let envelope
  try{envelope=JSON.parse(line)}catch{continue}
  if(envelope.event&&envelope.event!=='message')continue
  let ev
  try{ev=typeof envelope.message==='string'?JSON.parse(envelope.message):envelope}catch{continue}
  if(!ev||typeof ev!=='object')continue
  const ts=Number(ev.updatedAt)||((Number(envelope.time)||0)*1000)||Date.now()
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
     track:ev.track&&typeof ev.track==='object'?ev.track:null,
     playing:!!ev.playing,
     position:Math.max(0,Number(ev.position)||0),
     duration:Math.max(0,Number(ev.duration)||0),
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
  const r=await fetch(topicUrl(key)+'/json?poll=1&since=2h',{signal:AbortSignal.timeout(4500)})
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
  updatedAt:Date.now()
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
 room.updatedAt=Date.now()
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
 return room
}
export async function joinRoomRelay(code,userName='Гость'){
 const key=normalizeCode(code)
 if(!key)throw Error('Неверный код комнаты')
 let room=rooms.get(key)
 if(!room)room=await fetchRemoteRoom(key)
 if(!room)throw Error('Комната не найдена')
 const before=[...room.members]
 const joined=joinRoom(key,userName)
 if(!await publishEvent(key,{type:'join',code:key,name:String(userName||'Гость').trim().slice(0,32),updatedAt:Date.now()})){room.members=before;throw offline()}
 return joined
}
export async function syncRoomRelay(code,patch={}){
 const shared=patch.track&&/^(sc|yt|ya|sp|au|dz|ap):/.test(patch.track.key)
 const room=syncRoom(code,shared?patch:{track:null,playing:false,position:0,duration:0})

 if(!await publishEvent(room.code,{type:'state',code:room.code,host:room.host,track:room.track,playing:room.playing,position:room.position,duration:room.duration,updatedAt:room.updatedAt}))throw offline()
 return room
}
export async function getRoomRelay(code){
 const key=normalizeCode(code)
 if(!key)return null
 const room=await fetchRemoteRoom(key)
 return room?serializeRoom(room):null
}
export async function leaveRoomRelay(code,userName){
 const key=normalizeCode(code)
 const ok=leaveRoom(key,userName)
 if(key)publishEvent(key,{type:'leave',code:key,name:String(userName||'').trim().slice(0,32),updatedAt:Date.now()})
 return ok
}
