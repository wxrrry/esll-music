import net from 'node:net'
import {randomUUID} from 'node:crypto'

export function packet(op,data){
 const body=Buffer.from(JSON.stringify(data))
 const header=Buffer.alloc(8)
 header.writeUInt32LE(op);header.writeUInt32LE(body.length,4)
 return Buffer.concat([header,body])
}
export function activity(meta){
 if(!meta.playing||!meta.title)return null
 const data={type:2,details:meta.title.slice(0,128),state:meta.artist.slice(0,128),timestamps:{start:Math.floor(Date.now()/1000)-Math.floor(meta.position||0)}}
 if(meta.cover)data.assets={large_image:meta.cover,large_text:data.details}
 return data
}
let pipe,client,ready=false,current,signature='',status='Выключено'
function send(){
 if(!ready||!pipe)return
 pipe.write(packet(1,{cmd:'SET_ACTIVITY',args:{pid:process.ppid,activity:current},nonce:randomUUID()}))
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
   if(msg.evt==='READY'){socket.setTimeout(0);ready=true;status='Подключено';send()}
   if(msg.cmd==='SET_ACTIVITY')status=current?'Активность обновлена':'Подключено'
  }
 })
}
export function presence(meta){
 const id=process.platform==='win32'&&/^\d{17,20}$/.test(meta.discordId)?meta.discordId:''
 if(id!==client){
  if(pipe){current=null;send();pipe.end();pipe=null}
  ready=false;client=id;signature='';status='Выключено'
 }
 if(!id)return status
 const key=JSON.stringify([meta.title,meta.artist,meta.cover,meta.playing])
 if(key!==signature){signature=key;current=activity(meta);send()}
 if(!pipe){status='Подключение…';connect()}
 return status
}
