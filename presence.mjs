import net from 'node:net'
import {randomUUID} from 'node:crypto'

export const APP_ICON_URL='https://raw.githubusercontent.com/wxrrry/esll-music/main/web/icon.png'
export const APP_DOWNLOAD_URL='https://esllstudio.ru/cases/esll-music'
export const APP_REPO_URL=APP_DOWNLOAD_URL
export const APP_RELEASE_URL='https://github.com/wxrrry/esll-music/releases/latest'

export function packet(op,data){
 const body=Buffer.from(JSON.stringify(data))
 const header=Buffer.alloc(8)
 header.writeUInt32LE(op);header.writeUInt32LE(body.length,4)
 return Buffer.concat([header,body])
}
export function activity(meta){
 if(!meta.title)return null
 if(!meta.playing&&!meta.showPaused)return null
 const details=String(meta.title).slice(0,128)
 const artist=String(meta.artist||'esll // music').slice(0,128)
 const url=typeof meta.url==='string'&&/^https:\/\/[\w.-]+\//.test(meta.url)?meta.url.slice(0,512):''
 const partyCode=typeof meta.party?.code==='string'?meta.party.code.replace(/[^A-Z0-9]/gi,'').toUpperCase().slice(0,6):''
 const partySize=Math.max(1,Math.min(10,Math.floor(Number(meta.party?.size)||1)))
 const inParty=partyCode.length===6
 // Discord forbids combining `buttons` and `secrets` in the same activity.
 // When in a Jam room, send native `party` + `secrets.join` so Discord shows its native Join button!
 const buttons=inParty?undefined:(url
  ?[{label:'Слушать вместе',url},{label:'Скачать',url:APP_REPO_URL}]
  :[{label:'Скачать',url:APP_REPO_URL}])
 const party=inParty?{id:'esll-'+partyCode,size:[partySize,10]}:undefined
 const secrets=inParty?{join:partyCode}:undefined
 if(!meta.playing){
  const paused={
   type:2,
   details,
   state:('На паузе · '+artist).slice(0,128),
   assets:{
    large_image:meta.cover||APP_ICON_URL,
    large_text:String(meta.album||meta.title||'esll // music').slice(0,128),
    small_image:APP_ICON_URL,
    small_text:inParty?'Jam · '+partyCode:'esll // music · На паузе'
   }
  }
  if(buttons)paused.buttons=buttons
  if(party){paused.party=party;paused.secrets=secrets;paused.instance=true}
  return paused
 }
 const now=Math.floor(Date.now()/1000)
 const pos=Math.max(0,Math.floor(Number(meta.position)||0))
 const dur=Math.max(0,Math.floor(Number(meta.duration)||0))
 const start=now-pos
 const timestamps=dur>0?{start,end:start+dur}:{start}
 const assets={
  large_image:meta.cover||APP_ICON_URL,
  large_text:String(meta.album||meta.title||'esll // music').slice(0,128),
  small_image:APP_ICON_URL,
  small_text:String(inParty?'Jam · '+partyCode:(meta.source?'esll // music · '+meta.source:'esll // music')).slice(0,128)
 }
 const result={type:2,details,state:artist,timestamps,assets}
 if(buttons)result.buttons=buttons
 if(party){result.party=party;result.secrets=secrets;result.instance=true}
 return result
}
let pipe,client,ready=false,current,signature='',lastPos=-1,lastSentAt=0,status='Выключено',pendingJoinCode=''
export function consumePendingJoin(){
 const code=pendingJoinCode
 pendingJoinCode=''
 return code
}
function send(){
 if(!ready||!pipe)return
 pipe.write(packet(1,{cmd:'SET_ACTIVITY',args:{pid:process.ppid,activity:current},nonce:randomUUID()}))
}
function subscribeJoin(){
 if(!ready||!pipe)return
 pipe.write(packet(1,{cmd:'SUBSCRIBE',evt:'ACTIVITY_JOIN',nonce:randomUUID()}))
}
function connect(index=0){
 if(!client)return
 if(index>=10){status='Запустите Discord на компьютере';pipe=null;return}
 const socket=net.createConnection('\\\\?\\pipe\\discord-ipc-'+index)
 pipe=socket
 let pending=Buffer.alloc(0),connected=false
 socket.setTimeout(4000,()=>socket.destroy())
 socket.on('error',()=>{})
 socket.on('close',()=>{
  if(socket!==pipe)return
  ready=false;pipe=null
  if(!connected)connect(index+1)
  else if(!status.startsWith('Ошибка'))status='Discord отключён'
 })
 socket.on('connect',()=>{connected=true;socket.write(packet(0,{v:1,client_id:client}))})
 socket.on('data',chunk=>{
  if(socket!==pipe)return
  pending=Buffer.concat([pending,chunk])
  while(pending.length>=8){
   const op=pending.readUInt32LE(),n=pending.readUInt32LE(4)
   if(n>1048576)return socket.destroy()
   if(pending.length<8+n)return
   let msg
   try{msg=JSON.parse(pending.subarray(8,8+n).toString())}catch{return socket.destroy()}
   pending=pending.subarray(8+n)
   if(op===3){socket.write(packet(4,msg));continue}
   if(op===2||msg.evt==='ERROR'){status='Ошибка Discord. Проверьте Application ID и настройки активности';socket.destroy();return}
   if(msg.evt==='READY'){socket.setTimeout(0);ready=true;status='Подключено';subscribeJoin();send()}
   if(msg.evt==='ACTIVITY_JOIN'){
    const sec=String(msg.data?.secret||'').toUpperCase().replace(/[^A-Z0-9]/g,'')
    if(sec.length===6)pendingJoinCode=sec
   }
   if(msg.cmd==='SET_ACTIVITY')status=current?'Активность обновлена':'Подключено'
  }
 })
}
export function presence(meta){
 const id=process.platform==='win32'&&/^\d{17,20}$/.test(meta.discordId)?meta.discordId:''
 if(id!==client){
  if(pipe){current=null;send();pipe.end();pipe=null}
  ready=false;client=id;signature='';lastPos=-1;lastSentAt=0;status='Выключено'
 }
 if(!id)return status
 const now=Date.now()/1000
 const pos=Number(meta.position)||0
 const expected=lastPos>=0?lastPos+(now-lastSentAt):pos
 const seeked=meta.playing&&lastPos>=0&&Math.abs(pos-expected)>3
 const key=JSON.stringify([meta.title,meta.artist,meta.album,meta.source,meta.cover,meta.url,Math.floor(Number(meta.duration)||0),meta.playing,!!meta.showPaused,meta.party?.code||'',meta.party?.size||0])
 if(key!==signature||seeked){
  signature=key;lastPos=pos;lastSentAt=now
  current=activity(meta);send()
 }
 if(!pipe){status='Подключение…';connect()}
 return status
}
