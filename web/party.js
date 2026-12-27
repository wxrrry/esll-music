let partyState=null,partyTimer=null,partySyncBusy=false
function partyInfo(){
 if(!partyState?.code)return undefined
 return {code:partyState.code,size:partyState.members?.length||1}
}
function stopPartyLoop(){if(partyTimer){clearInterval(partyTimer);partyTimer=null}}
function startPartyLoop(){
 stopPartyLoop()
 if(!partyState?.code)return
 partyTimer=setInterval(()=>{
  if(partyState?.isHost)syncPartyHost()
  else pollPartyListener()
 },2500)
}
async function createParty(){
 try{
  const r=await fetch('/api/party/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:state.user||'Слушатель'})})
  const data=await r.json()
  if(!r.ok||!data.room)throw Error(data.error||'Не удалось создать комнату')
  partyState={...data.room,isHost:true}
  startPartyLoop();syncPartyHost();refreshIntegration(true);draw();openParty()
  notice('Jam-комната создана: '+partyState.code)
 }catch(e){notice(e.message||'Ошибка комнаты')}
}
async function joinParty(code){
 const clean=String(code||'').trim().toUpperCase()
 if(clean.length!==6)return notice('Введите 6-значный код комнаты')
 try{
  const r=await fetch('/api/party/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:clean,name:state.user||'Гость'})})
  const data=await r.json()
  if(!r.ok||!data.room)throw Error(data.error||'Комната не найдена')
  partyState={...data.room,isHost:false}
  startPartyLoop();pollPartyListener();refreshIntegration(true);draw();openParty()
  notice('Подключено к комнате '+clean)
 }catch(e){notice(e.message||'Не удалось войти')}
}
async function leaveParty(){
 if(!partyState?.code)return
 const old=partyState
 stopPartyLoop();partyState=null
 try{await fetch('/api/party/leave',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:old.code,name:state.user||'Слушатель'})})}catch{}
 refreshIntegration(true);pop.close();draw()
 notice('Вы вышли из Jam-комнаты')
}
async function syncPartyHost(){
 if(!partyState?.code||!partyState.isHost||partySyncBusy)return
 partySyncBusy=true
 try{
  const t=id>=0?tracks[id]:null
  const dur=(usingAudio()&&Number.isFinite(audio.duration)&&audio.duration>0)?audio.duration:(t?.d||0)
  const pos=(usingAudio()&&Number.isFinite(audio.currentTime))?audio.currentTime:(Number(seek.value)*dur/1000)
  const payload={
   code:partyState.code,
   playing:!!t&&isPlaying(),
   position:Number.isFinite(pos)?pos:0,
   duration:Number.isFinite(dur)?dur:0,
   track:t?{key:t.key||'',source:t.source||'',name:t.name||'',artist:t.artist||'',cover:artUrl(t),d:Math.round(dur)}:null
  }
  const r=await fetch('/api/party/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
  const data=await r.json()
  if(data.room)partyState={...data.room,isHost:true}
 }catch{}finally{partySyncBusy=false}
}
async function pollPartyListener(){
 if(!partyState?.code||partyState.isHost)return
 try{
  const r=await fetch('/api/party?code='+encodeURIComponent(partyState.code),{cache:'no-store'})
  if(!r.ok){stopPartyLoop();partyState=null;refreshIntegration(true);draw();notice('Комната закрыта');return}
  const {room}=await r.json()
  partyState={...room,isHost:false}
  const rt=room.track
  if(rt?.key&&(!tracks[id]||tracks[id].key!==rt.key)){
   const idx=remember({key:rt.key,source:rt.source||'sc',name:rt.name,artist:rt.artist,cover:rt.cover,d:rt.d})
   if(typeof pendingResumeTime!=='undefined'&&room.position>2)pendingResumeTime=room.position
   if(room.playing)start(idx,[idx])
  }else if(tracks[id]&&tracks[id].key===rt?.key){
   if(room.playing&&!isPlaying())toggle()
   else if(!room.playing&&isPlaying())toggle()
   if(usingAudio()&&Number.isFinite(audio.currentTime)&&Math.abs(audio.currentTime-room.position)>4){
    try{audio.currentTime=room.position}catch{}
   }
  }
  if(pop.open&&mode==='party')openParty()
 }catch{}
}
async function copyPartyCode(){
 if(!partyState?.code)return
 try{await navigator.clipboard.writeText(partyState.code);notice('Код комнаты скопирован')}
 catch{notice(partyState.code)}
}
async function copyPartyLink(){
 if(!partyState?.code)return
 const link='esllmusic://party/'+partyState.code
 try{await navigator.clipboard.writeText(link);notice('Ссылка-приглашение скопирована')}
 catch{notice(link)}
}
function openParty(){
 if(partyState?.code){
  const members=(partyState.members||[]).map(m=>'<span class="filterBadge">'+esc(m)+'</span>').join('')
  const html='<div class="partyBox">'
   +'<div class="partyCodeRow"><div><small>'+(partyState.isHost?'ВЫ ХОСТ КОМНАТЫ':'ВЫ СЛУШАЕТЕ ВМЕСТЕ')+'</small><strong class="partyCode">'+esc(partyState.code)+'</strong></div><div class="chips" style="margin:0;gap:6px"><button class="cta" onclick="copyPartyCode()">'+ic('copy')+'Код</button><button onclick="copyPartyLink()">Ссылка</button></div></div>'
   +'<p>Участники ('+(partyState.members?.length||1)+' / '+(partyState.maxSize||10)+'):</p>'
   +'<div class="partyMembers">'+members+'</div>'
   +'<small>В Discord автоматически появляется нативная кнопка <b>«Присоединиться / Слушать вместе»</b> — друзья подключатся к вашему треку и таймкоду прямо через неё (или по ссылке <code>esllmusic://party/'+esc(partyState.code)+'</code>).</small>'
   +'<div class="fxFooter" style="margin-top:16px"><button onclick="leaveParty()">Выйти</button><button class="cta" onclick="pop.close()">Готово</button></div>'
   +'</div>'
  modal('Jam-комната',html,'party')
  return
 }
 const html='<div class="partyBox">'
  +'<p>Создайте комнату с 6-значным кодом, чтобы слушать треки синхронно с друзьями и показывать группу в Discord.</p>'
  +'<button class="cta" style="width:100%;margin:10px 0 18px" onclick="createParty()">'+ic('radio')+'Создать Jam-комнату</button>'
  +'<form class="accountForm" onsubmit="event.preventDefault();joinParty(this.code.value)"><input name="code" placeholder="Код комнаты (6 символов)" maxlength="6" required style="text-transform:uppercase"><button class="cta">Войти</button></form>'
  +'</div>'
 modal('Jam-комната',html,'party')
}
window.addEventListener('load',()=>{
 try{
  const c=new URLSearchParams(location.search).get('party')
  if(c&&c.length===6)setTimeout(()=>joinParty(c),1200)
 }catch{}
})
