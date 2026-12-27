import {randomBytes} from 'node:crypto'

const ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_TTL=2*60*60*1000
const MAX_MEMBERS=10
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
