let partyState=null,partyTimer=null,partySyncBusy=false
let jamTiming={drift:null,rtt:null,retryAt:0,errors:0}
function jamTimingLabel(){
 if(partyState?.lost)return 'Связь потеряна · переподключение'
 if(partyState?.isHost)return 'Ведущий · синхронизация включена'+(typeof jamReady!=='undefined'&&partyState.track?.key?' · Готовы '+(partyState.members||[]).filter(n=>jamReady.get(n)===partyState.track.key).length+' из '+Math.max(0,(partyState.members?.length||1)-1):'')
 if(jamTiming.drift===null)return 'Ожидаем воспроизведения'
 const ms=Math.round(jamTiming.drift*1000)
 return (Math.abs(ms)<100?'Синхронно':ms<0?'Отставание '+(-ms)+' мс':'Опережение '+ms+' мс')+' · RTT '+jamTiming.rtt+' мс'
}
let listenerBusy=false,partyPending=false,partyEventTimer,partyStart=0,partySeekId=0
let partyCommand=0,partyCorrection=0,partyLoaded=false
function partyPosition(room,now=Date.now()){
 const elapsed=room.playing?Math.max(0,now-Math.max(room.sampledAt||now,room.startAt||0))/1000:0
 return Math.min(room.duration||Infinity,(room.position||0)+elapsed*(room.rate||1))
}
function partyChanged(seeked=false){
 if(!partyState?.isHost)return
 if(seeked)partySeekId++
 clearTimeout(partyEventTimer)
 partyEventTimer=setTimeout(syncPartyHost,seeked?95:30)
}
function partyPrepare(track){
 if(!partyState?.isHost)return
 if(typeof jamReady!=='undefined')jamReady.clear()
 partyStart=track.source?Date.now()+2400:0
 partySeekId++
 partyChanged()
}
function partyDeadline(){
 if(!partyState)return 0
 return partyState.isHost?partyStart:partyState.startAt||0
}
// Resolve media immediately on each device, but hold playback until the common deadline.
async function partyLaunch(play){
 if(!partyState)return play()
 const seq=playerSeq,track=id,code=partyState.code
 const wait=Math.max(0,Math.min(5000,partyDeadline()-Date.now()))
 if(wait){
  if(typeof audio!=='undefined'&&usingAudio())audio.preload='auto'
  if(!partyState.isHost&&typeof jamChannel!=='undefined'&&jamChannel){
   const key=partyState.track?.key
   const ready=()=>{if(partyState?.code===code&&key===partyState.track?.key)emitEvent(jamChannel,'ready',{key})}
   if(usingAudio()&&audio.readyState<3)audio.addEventListener('canplay',ready,{once:true})
   else ready()
  }
  starting=true;draw()
  // A single extension gives slow connections time to buffer without an indefinite wait.
  if(partyState.isHost&&wait>1100&&partyState.members?.length>1&&typeof jamReady!=='undefined'){
   await new Promise(resolve=>setTimeout(resolve,wait-1000))
   if(seq!==playerSeq||track!==id||partyState?.code!==code)return
   if(partyState.isHost&&partyStart&&partyState.members?.some(m=>m!==partyState.host&&jamReady.get(m)!==partyState.track?.key)){
    partyStart+=1800;partyChanged()
   }
  }
  await new Promise(resolve=>setTimeout(resolve,Math.min(5000,Math.max(0,partyDeadline()-Date.now()))))
  if(!partyState?.isHost&&partyState?.code===code&&partyDeadline()>Date.now()+25)await new Promise(resolve=>setTimeout(resolve,Math.min(2400,partyDeadline()-Date.now())))
 }
 if(seq!==playerSeq||track!==id)return
 if(!partyState||partyState.code!==code){starting=false;draw();return}
 if(!partyState.isHost){
  if(!partyState.playing||partyState.track?.key!==tracks[id]?.key){starting=false;draw();return}
  const at=partyPosition(partyState)
  if(at>.12)jump(at)
 }
 return play()
}
function partyStarted(){
 if(!partyState)return
 if(partyState.isHost){partyStart=0;partyChanged()}
 else{partyLoaded=true;partyCorrection=0}
}
function relayState(lost){
 if(!partyState||!!partyState.lost===lost)return
 partyState.lost=lost
 notice(lost?'Связь с Jam прервана. Переподключаемся…':'Связь с Jam восстановлена')
}
function partyInfo(){
 if(!partyState?.code)return undefined
 return {code:partyState.code,size:partyState.members?.length||1}
}
let jamMember=''
function memberLabel(){
 if(!jamMember)jamMember=String(state.user||'Слушатель').trim().slice(0,20)+' · '+Array.from(crypto.getRandomValues(new Uint8Array(4)),x=>x.toString(16).padStart(2,'0')).join('')
 return jamMember
}
function stopPartyLoop(){jamTiming={drift:null,rtt:null,retryAt:0,errors:0};clearTimeout(partyEventTimer);partyStart=0;partyLoaded=false;partyPending=false;partyCorrection=0;if(partyTimer){clearInterval(partyTimer);partyTimer=null}}
function startPartyLoop(){
 stopPartyLoop()
 if(!partyState?.code)return
 partyTimer=setInterval(()=>{
  if(partyState?.isHost)syncPartyHost()
  else pollPartyListener()
 },partyState.isHost?45000:180)
}
async function createParty(){
 jamMember=''
 try{
  const r=await fetch('/api/party/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:memberLabel()})})
  const data=await r.json()
  if(!r.ok||!data.room)throw Error(data.error||'Не удалось создать комнату')
  partyState={...data.room,isHost:true}
  startPartyLoop();syncPartyHost();refreshIntegration(true);draw();openParty()
  notice('Jam-комната создана: '+partyState.code)
 }catch(e){notice(e.message||'Ошибка комнаты')}
}
async function joinParty(code){
 jamMember=''
 const clean=String(code||'').trim().toUpperCase()
 if(clean.length!==6)return notice('Введите 6-значный код комнаты')
 try{
  const r=await fetch('/api/party/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:clean,name:memberLabel()})})
  const data=await r.json()
  if(!r.ok||!data.room)throw Error(data.error||'Комната не найдена')
  partyState={...data.room,isHost:false}
  startPartyLoop();pollPartyListener();refreshIntegration(true);draw();openParty()
  notice('Подключено к комнате '+clean)
 }catch(e){notice(e.message||'Не удалось войти')}
}
async function leaveParty(){
 if(!partyState?.code)return
 if(partyState.isHost&&partyState.members?.length>1){
  const next=partyState.members.find(m=>m!==partyState.host)
  if(next&&!partySyncBusy)await syncPartyHost(next)
  if(partyState?.isHost)return notice('Дождитесь передачи управления или выберите ведущего вручную')
 }
 const old=partyState
 stopPartyLoop();partyState=null;applySpeed()
 try{await fetch('/api/party/leave',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:old.code,name:memberLabel()})})}catch{}
 refreshIntegration(true);pop.close();draw()
 notice('Вы вышли из Jam-комнаты')
}
async function syncPartyHost(transfer){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive()){if(transfer)notice('Передайте управление Discord-сессией через её настройки');return}
 if(!partyState?.code||!partyState.isHost)return
 if(partySyncBusy){partyPending=true;return}
 partySyncBusy=true
 try{
  const t=id>=0?tracks[id]:null
  const version=t?.source&&(!activeFile||activeFile.ytDirect)?resolved(id):null
  const key=version?.key||t?.key||''
  const dur=(!partyStart&&usingAudio()&&Number.isFinite(audio.duration)&&audio.duration>0)?audio.duration:(t?.d||0)
  const pos=(usingAudio()&&Number.isFinite(audio.currentTime))?audio.currentTime:(Number(seek.value)*dur/1000)
  const payload={
   code:partyState.code,transfer:typeof transfer==='string'?transfer:undefined,
   playing:!!t&&(!!partyStart||isPlaying()),startAt:partyStart,startIn:partyStart?Math.max(0,partyStart-Date.now()):0,seekId:partySeekId,
   rate:usingAudio()?audio.playbackRate:remote?.setPlaybackRate?Number(state.speed)||1:1,
   position:!partyStart&&Number.isFinite(pos)?pos:0,
   duration:Number.isFinite(dur)?dur:0,
   track:t?.source?{key,source:version?.source||t.source,name:t.name||'',artist:t.artist||'',cover:artUrl(t),d:Math.round(dur)}:null
  }
  const r=await fetch('/api/party/sync',{signal:AbortSignal.timeout(8000),method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
  const data=await r.json()
  if(partyState?.code!==payload.code)return
  if(!data.room)throw Error()
  relayState(false)
  partyState={...data.room,isHost:!(typeof transfer==='string'&&data.room.host===transfer)}
  if(!partyState.isHost&&typeof watchJam==='function')watchJam()
 }catch{relayState(true);if(partyState?.isHost){clearTimeout(partyEventTimer);partyEventTimer=setTimeout(syncPartyHost,5000)}}finally{partySyncBusy=false;if(partyPending){partyPending=false;syncPartyHost()}}
}
async function pollPartyListener(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 if(!partyState?.code||partyState.isHost||listenerBusy||Date.now()<jamTiming.retryAt)return
 listenerBusy=true
 const code=partyState.code
 try{
  const sent=Date.now()
  const r=await fetch('/api/party?code='+encodeURIComponent(partyState.code),{cache:'no-store',signal:AbortSignal.timeout(6000)})
  if(code!==partyState?.code)return
  if(!r.ok&&r.status!==404)throw Error()
  if(!r.ok){stopPartyLoop();partyState=null;applySpeed();refreshIntegration(true);draw();notice('Комната закрыта');return}
  const {room}=await r.json()
  if(!room||partyState?.code!==code||partyState.isHost)return
  jamTiming.rtt=Date.now()-sent;jamTiming.errors=0;jamTiming.retryAt=0
  if(room&&room.sampledAt){
   const half=Math.min(750,(Date.now()-sent)/2)
   const shift=Date.now()-half-room.sampledAt
   if(room.startAt)room.startAt+=shift
   room.sampledAt+=shift
  }
  if(code!==partyState?.code||!room) return
  relayState(false)
  if(room.host!==partyState.host&&room.host===(jamMember||state.user)){
   partyState={...room,isHost:true};startPartyLoop();syncPartyHost();notice('Теперь вы ведущий Jam')
   if(pop.open&&mode==='party')openParty()
   return
  }
  const force=room.seekId!==partyState.seekId||room.track?.key!==partyState.track?.key||room.playing!==partyState.playing
  const changed=room.updatedAt!==partyState.updatedAt||room.size!==partyState.size
  partyState={...room,isHost:false}
  const rt=room.track
  if(rt?.key&&(!tracks[id]||tracks[id].key!==rt.key)){
   const [source,...parts]=String(rt.key).split(':')
   const ref=parts.join(':')
   if(!['sc','yt','ya','sp','au','dz','ap'].includes(source))return
   const playable=source==='yt'&&/^[\w-]{11}$/.test(ref)||source==='sc'&&/^\/[\w-]+\/[\w-]+$/.test(ref)||source==='au'&&/^\w+$/.test(ref)
   if(['yt','sc','au'].includes(source)&&!playable)return
   const idx=remember({key:rt.key,source,ref:playable?ref:undefined,name:rt.name,artist:rt.artist,cover:rt.cover,d:rt.d})
   if(playable)tracks[idx].ref=ref
   if(room.playing){
    partyLoaded=false;pendingResumeTime=0
    start(idx,[idx])
   }else if(isPlaying()&&!starting)toggle()
  }else if(!starting&&tracks[id]&&tracks[id].key===rt?.key){
   const now=Date.now()
   if(room.startAt>now&&isPlaying()&&force)toggle()
   if(now>=room.startAt&&!!room.playing!==isPlaying()&&now-partyCommand>800){
    partyCommand=now
    toggle()
   }
   const direct=usingAudio()
   if(!direct&&changed&&room.rate)remote?.setPlaybackRate?.(room.rate)
   if(direct&&room.rate&&!room.playing&&audio.playbackRate!==room.rate)audio.playbackRate=room.rate
   const target=partyPosition(room,now)
   const current=direct?audio.currentTime:Number(seek.value)*(tracks[id].d||room.duration)/1000
   jamTiming.drift=Number.isFinite(current-target)?current-target:null
   if(direct&&room.playing){
    const adjust=!force&&Math.abs(jamTiming.drift)>.06&&Math.abs(jamTiming.drift)<=.30?Math.sign(jamTiming.drift)*.035:0
    const rate=Math.max(.8,Math.min(2,(room.rate||1)-adjust))
    if(Math.abs(audio.playbackRate-rate)>.001)audio.playbackRate=rate
   }
   if((force||now-partyCorrection>1000)&&Math.abs(current-target)>(force?.025:direct?.30:.8)){
    jump(target)
    partyCorrection=now
   }
  }else if(!rt&&partyLoaded&&isPlaying()&&!starting)toggle()
  if(changed&&pop.open&&mode==='party'&&!pop.querySelector('input:focus'))openParty()
 }catch{
  if(code===partyState?.code){
   jamTiming.retryAt=Date.now()+Math.min(8000,400*2**Math.min(5,jamTiming.errors++))
   relayState(true)
  }
 }finally{listenerBusy=false}
}
async function copyPartyCode(){
 if(!partyState?.code)return
 try{await navigator.clipboard.writeText(partyState.code);notice('Код комнаты скопирован')}
 catch{notice(partyState.code)}
}
function buildPartyShareLink(code){
 const isWeb=(typeof isWebMode==='function'&&isWebMode())||location.hostname!=='127.0.0.1'
 return isWeb?(location.origin+'/?party='+code):('esllmusic://party/'+code)
}
async function copyPartyLink(){
 if(!partyState?.code)return
 const link=buildPartyShareLink(partyState.code)
 try{await navigator.clipboard.writeText(link);notice('Ссылка-приглашение скопирована')}
 catch{notice(link)}
}
async function copyPartyTgLink(){
 if(!partyState?.code)return
 const link='https://t.me/esllmusicbot?startapp=party_'+partyState.code
 try{await navigator.clipboard.writeText(link);notice('Telegram-ссылка скопирована')}
 catch{notice(link)}
}
function openParty(){
 if(typeof dc!=='undefined'&&dc.session?.jam)return openDiscordConnect()
 if(partyState?.code){
  const members=(partyState.members||[]).map(m=>'<span class="filterBadge">'+esc(m)+'</span>').join('')
  const html='<div class="partyBox">'
   +'<div class="partyCodeRow"><div><small>'+(partyState.isHost?'ВЫ ХОСТ КОМНАТЫ':'ВЫ СЛУШАЕТЕ ВМЕСТЕ')+'</small><strong class="partyCode">'+esc(partyState.code)+'</strong></div><div class="chips" style="margin:0;gap:6px"><button class="cta" onclick="copyPartyCode()">'+ic('copy')+'Код</button><button onclick="copyPartyLink()">Ссылка</button><button onclick="copyPartyTgLink()">'+ic('send')+'TG</button></div></div>'
   +'<p>Участники ('+(partyState.members?.length||1)+' / '+(partyState.maxSize||10)+'):</p>'
   +'<div class="partyMembers">'+members+'</div>'
   +'<small>Ведущий выбирает трек и управляет перемоткой. Перед запуском нового трека есть 2,4 секунды на загрузку. Для точной синхронизации включите автоматическую настройку времени Windows.</small>'
   +'<div class="fxFooter" style="margin-top:16px"><button onclick="leaveParty()">Выйти</button><button class="cta" onclick="pop.close()">Готово</button></div>'
   +'</div>'
  watchJam()
  modal('Jam-комната',html.replace('<div class="fxFooter"',(typeof dc!=='undefined'&&dc.enabled?'<button class="deviceAction" onclick="openDiscordConnect()">Discord Jam</button>':'')+jamPanel()+'<div class="fxFooter"'),'party')
  renderJamPanel()
  return
 }
 const html='<div class="partyBox">'
  +'<p>Слушайте вместе по коду из 6 символов. Сервер Jam (music.esllstudio.ru) получает имя, сведения о треке и позицию. Код открывает доступ к комнате.</p>'
  +'<button class="cta" style="width:100%;margin:10px 0 18px" onclick="createParty()">'+ic('radio')+'Создать Jam-комнату</button>'
  +'<form class="accountForm" onsubmit="event.preventDefault();joinParty(this.code.value)"><input name="code" placeholder="Код комнаты (6 символов)" maxlength="6" required style="text-transform:uppercase"><button class="cta">Войти</button></form>'
  +'</div>'
 modal('Jam-комната',html+(typeof dc!=='undefined'&&dc.enabled?'<button class="deviceAction" onclick="openDiscordConnect()">Discord Jam</button>':''),'party')
}
window.addEventListener('load',()=>{
 try{
  const sp=new URLSearchParams(location.search)
  const c=sp.get('party')||sp.get('jam')
  if(c&&c.length===6)setTimeout(()=>joinParty(c),1200)
 }catch{}
})
