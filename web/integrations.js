const desktopMode=location.hostname==='127.0.0.1'&&document.documentElement.hasAttribute('data-desktop')
let lastActivity='',discordStatus='',lastCommand=0
function systemTransport(action){
 const now=Date.now()
 if(now-lastCommand<220)return
 lastCommand=now
 if(action==='play'&&!starting&&!isPlaying())toggle()
 if(action==='pause'&&isPlaying())toggle()
 if(action==='nexttrack')step(1)
 if(action==='previoustrack')step(-1)
}
function registerTransport(){
 if(!navigator.mediaSession)return
 for(const name of ['nexttrack','previoustrack','play','pause','seekto']){
  try{navigator.mediaSession.setActionHandler(name,name==='seekto'?e=>jump(e.seekTime):()=>systemTransport(name))}catch{}
 }
}
function refreshIntegration(force=false){
 const t=tracks[id],cover=artUrl(t),playing=!!t&&isPlaying()
 const app=state.discordId||''
 const key=JSON.stringify([id,playing,cover,app])
 if(!force&&key===lastActivity)return
 lastActivity=key
 if(t&&navigator.mediaSession){
  registerTransport()
  try{
   navigator.mediaSession.playbackState=playing?'playing':'paused'
   navigator.mediaSession.metadata=new MediaMetadata({title:t.name,artist:t.artist,album:t.album||sourceLabel(id),artwork:cover?[{src:cover}]:[]})
  }catch{}
 }
 if(!desktopMode)return
 const body={title:t?.name||'',artist:t?.artist||'',cover:cover.startsWith('https://')?cover:'',playing,discordId:app,position:Number(seek.value)*(t?.d||0)/1000}
 fetch('/api/activity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 .then(r=>r.json()).then(r=>{
  if(lastActivity!==key)return
  discordStatus=r.status
  const label=document.getElementById('discordStatus')
  if(label)label.textContent=discordStatus
 }).catch(()=>{})
}
function discordSettings(){
 return '<section class="discord"><h3>Discord Rich Presence</h3><p>Показывать название, исполнителя и обложку в профиле Discord. Для подключения укажите публичный Application ID из Developer Portal.</p><form onsubmit="event.preventDefault();setDiscord(this.client.value)"><input name="client" aria-label="Discord Application ID" placeholder="Application ID" pattern="[0-9]{17,20}" required value="'+esc(state.discordId||'')+'"><button class="cta">Сохранить</button>'+(state.discordId?'<button type="button" onclick="setDiscord(&quot;&quot;)">Отключить</button>':'')+'</form><small id="discordStatus">'+esc(desktopMode?discordStatus||'Выключено':'Для подключения нужен esll//music для Windows')+'</small></section>'
}
function setDiscord(value){
 if(value&&!/^\d{17,20}$/.test(value))return
 state.discordId=value;save();draw();refreshIntegration(true)
}
setInterval(()=>{if(desktopMode&&state.discordId)refreshIntegration(true)},15000)
async function diagnose(){
 const bar=document.getElementById('connectivity')
 let failed
 try{failed=(await callApi('health',{})).failed}catch{failed=['Сервер esll//music']}
 if(!failed?.length){bar.hidden=true;return}
 bar.innerHTML='<div><b>Подключение установлено не ко всем сервисам</b><small>'+esc(failed.join(', '))+'. Проверьте сеть или включите VPN для полного доступа.</small></div>'+btn('x','Закрыть предупреждение','this.parentElement.hidden=true')
 bar.hidden=false;icons()
 clearTimeout(diagnose.timer)
 diagnose.timer=setTimeout(()=>bar.hidden=true,12000)
}
window.addEventListener('online',diagnose)
window.addEventListener('offline',diagnose)
window.addEventListener('load',diagnose)
