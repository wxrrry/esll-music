const desktopMode=location.hostname==='127.0.0.1'&&document.documentElement.hasAttribute('data-desktop')
const DEFAULT_DISCORD_ID='1586578585140068414'
let lastActivity='',discordStatus='',lastCommand=0,updateInfo=null,updateDismissedVersion='',updateBusy=false,lastUpdateCheck=0
function activeDiscordId(){
 return state.discordEnabled===false?'':(state.discordId||DEFAULT_DISCORD_ID)
}
function systemTransport(action){
 const now=Date.now()
 if((action==='nexttrack'||action==='previoustrack')&&now-lastCommand<220)return
 if(action==='nexttrack'||action==='previoustrack')lastCommand=now
 if(action==='play'&&!starting&&!isPlaying())toggle()
 if(action==='pause'&&isPlaying())toggle()
 if(action==='nexttrack')step(1)
 if(action==='previoustrack')step(-1)
}
function mediaPosition(player){
 const {duration,currentTime,playbackRate}=player
 if(!Number.isFinite(duration)||duration<=0||!Number.isFinite(currentTime)||!(playbackRate>0))return
 try{navigator.mediaSession?.setPositionState?.({
  duration,position:Math.max(0,Math.min(duration,currentTime)),playbackRate
 })}catch{}
}
function bindWebPlayback(player){
 let last=0
 const sync=()=>{
  if(id<0||!tracks[id]||(tracks[id].source&&!usingAudio()))return
  mediaPosition(player)
  last=Date.now()
 }
 player.addEventListener('play',()=>{
  try{if(navigator.audioSession)navigator.audioSession.type='playback'}catch{}
 })
 for(const name of ['playing','pause','durationchange','seeked','ratechange'])player.addEventListener(name,sync)
 player.addEventListener('emptied',()=>{try{navigator.mediaSession?.setPositionState?.()}catch{}})
 player.addEventListener('timeupdate',()=>{if(Date.now()-last>=5000)sync()})
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden)saveResume(true)
  else refreshIntegration(true)
  sync()
 })
 window.addEventListener('pageshow',sync)
}
function registerTransport(){
 if(desktopMode||!navigator.mediaSession)return
 for(const name of ['nexttrack','previoustrack','play','pause','seekto']){
  try{navigator.mediaSession.setActionHandler(name,name==='seekto'?e=>jump(e.seekTime):()=>systemTransport(name))}catch{}
 }
}
function winAction(action){
 if(!desktopMode)return
 fetch('/api/window',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})}).catch(()=>{})
}
function winDrag(e){
 if(!desktopMode||e.button!==0||e.defaultPrevented)return
 const area=e.currentTarget
 if(!area?.matches('header,.nowBar,.miniTools'))return
 if(e.target!==area&&!e.target.matches('.headerSpace'))return
 if(e.detail>1){
  if(e.detail===2&&!area.matches('.miniTools'))winAction('maximize')
  return
 }
 const startX=e.clientX,startY=e.clientY
 function cancel(){
  window.removeEventListener('mousemove',move)
  window.removeEventListener('mouseup',cancel)
  window.removeEventListener('blur',cancel)
 }
 function move(ev){
  if(!(ev.buttons&1))return cancel()
  if(Math.hypot(ev.clientX-startX,ev.clientY-startY)<5)return
  cancel()
  winAction('drag')
 }
 window.addEventListener('mousemove',move)
 window.addEventListener('mouseup',cancel)
 window.addEventListener('blur',cancel)
}
function refreshIntegration(force=false){
 const t=tracks[id],ver=t?resolved(id)||t:null,cover=artUrl(t),playing=!!t&&isPlaying()
 const app=activeDiscordId()
 const dur=(usingAudio()&&Number.isFinite(audio.duration)&&audio.duration>0)?audio.duration:(t?.d||0)
 const pos=(usingAudio()&&Number.isFinite(audio.currentTime))?audio.currentTime:(Number(seek.value)*dur/1000)
 const url=ver&&ver.source&&(ver.link||ver.ref)?original(ver):''
 const pInfo=typeof partyInfo==='function'?partyInfo():undefined
 const key=JSON.stringify([id,playing,cover,app,Math.round(dur),url,state.discordShowPaused!==false,pInfo?.code||'',pInfo?.size||0])
 if(!force&&key===lastActivity)return
 lastActivity=key
 if(!desktopMode&&t&&navigator.mediaSession){
  registerTransport()
  try{
   navigator.mediaSession.playbackState=playing?'playing':'paused'
   navigator.mediaSession.metadata=new MediaMetadata({title:t.name,artist:t.artist,album:t.album||sourceLabel(id),artwork:cover?[{src:cover}]:[]})
  }catch{}
 }
 if(!desktopMode)return
 const body={
  title:t?.name||'',
  artist:t?.artist||'',
  album:t?.album||'',
  source:t?sourceLabel(id):'',
  cover:cover.startsWith('https://')?cover:'',
  url:url.startsWith('https://')?url:'',
  playing,
  showPaused:state.discordShowPaused!==false,
  discordId:app,
  position:Number.isFinite(pos)?pos:0,
  duration:Number.isFinite(dur)?dur:0,
  party:pInfo
 }
 fetch('/api/activity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 .then(r=>r.json()).then(r=>{
  if(r.joinCode&&typeof joinParty==='function')joinParty(r.joinCode)
  if(r.trackToken&&typeof openSharedTrack==='function')openSharedTrack(r.trackToken)
  if(lastActivity!==key)return
  discordStatus=r.status
  const label=document.getElementById('discordStatus')
  if(label)label.textContent=discordStatus
 }).catch(()=>{})
}
function discordSettings(){
 const enabled=state.discordEnabled!==false
 const showPaused=state.discordShowPaused!==false
 const current=state.discordId||DEFAULT_DISCORD_ID
 return '<section class="discord"><div class="discordHead"><div><h3>Discord Rich Presence</h3><p>Показывать название, исполнителя и обложку в профиле Discord. Подключено приложение esll // music.</p></div><button class="switch '+(enabled?'checked':'')+'" role="switch" aria-label="Discord Rich Presence" aria-checked="'+enabled+'" onclick="toggleDiscord()"><i></i></button></div><form onsubmit="event.preventDefault();setDiscord(this.client.value)"><input name="client" aria-label="Discord Application ID" placeholder="'+DEFAULT_DISCORD_ID+'" pattern="[0-9]{17,20}" value="'+esc(current)+'"><button class="cta">Сохранить</button>'+(state.discordId?'<button type="button" onclick="resetDiscord()">По умолчанию</button>':'')+'</form><div class="fxToggle"><span>Показывать статус на паузе</span><button type="button" class="switch '+(showPaused?'checked':'')+'" role="switch" aria-checked="'+showPaused+'" onclick="toggleDiscordPaused()"><i></i></button></div><small id="discordStatus">'+esc(desktopMode?(enabled?discordStatus||'Ожидание подключения…':'Выключено'):'Для подключения нужен esll//music для Windows')+'</small><small>Кнопки «Слушать вместе» и «Скачать» Discord скрывает в вашем собственном профиле — другие пользователи видят их и могут нажимать.</small></section>'
}
function toggleDiscord(){
 state.discordEnabled=state.discordEnabled===false
 save();draw();refreshIntegration(true)
}
function toggleDiscordPaused(){
 state.discordShowPaused=state.discordShowPaused===false
 save();draw();refreshIntegration(true)
}
function setDiscord(value){
 value=String(value||'').trim()
 if(value&&!/^\d{17,20}$/.test(value))return
 state.discordId=value===DEFAULT_DISCORD_ID?'':value
 state.discordEnabled=true
 save();draw();refreshIntegration(true)
 notice('Discord Application ID сохранён')
}
function resetDiscord(){
 state.discordId='';state.discordEnabled=true;save();draw();refreshIntegration(true)
}
setInterval(()=>{if(desktopMode&&activeDiscordId())refreshIntegration(true)},4000)

function renderUpdateBanner(){
 let bar=document.getElementById('updateBanner')
 if(!updateInfo?.available||updateDismissedVersion===updateInfo.latest){if(bar)bar.hidden=true;return}
 if(!bar){
  bar=document.createElement('section')
  bar.id='updateBanner'
  bar.setAttribute('role','status')
  document.body.appendChild(bar)
 }
 bar.innerHTML='<div class="updateMeta"><b>Доступна новая версия v'+esc(updateInfo.latest)+'</b><small>Установлена v'+esc(updateInfo.current)+' · нажмите, чтобы обновиться</small></div><button class="cta updateBtn" '+(updateBusy?'disabled':'')+' onclick="installUpdate()">'+ic(updateBusy?'loader':'download')+(updateBusy?'Загрузка…':'Обновиться')+'</button>'+btn('x','Закрыть уведомление','dismissUpdate()')
 bar.hidden=false;icons()
}
function dismissUpdate(){
 updateDismissedVersion=updateInfo?.latest||''
 const bar=document.getElementById('updateBanner')
 if(bar)bar.hidden=true
}
async function checkUpdates(force=false){
 if(typeof isWebMode==='function'&&isWebMode())return null
 if(!force&&Date.now()-lastUpdateCheck<4*60*1000)return updateInfo
 lastUpdateCheck=Date.now()
 try{
  const r=await fetch('/api/update'+(force?'?force=1':''),{cache:'no-store'})
  if(!r.headers.get('content-type')?.includes('json'))return null
  const data=await r.json()
  updateInfo=data
  if(force&&!data.available)notice(data.error||'Установлена актуальная версия ('+data.current+')')
  if(force&&data.available)updateDismissedVersion=''
  renderUpdateBanner()
  if(page==='settings')draw()
  return data
 }catch{
  if(force)notice('Не удалось проверить обновления')
  return null
 }
}
async function installUpdate(){
 if(!updateInfo||updateBusy)return
 if(!updateInfo.digest||!updateInfo.downloadUrl)return window.open(updateInfo.releaseUrl,'_blank','noopener,noreferrer')
 updateBusy=true;renderUpdateBanner()
 try{
  const r=await fetch('/api/update/install',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:updateInfo.latest})})
  const data=await r.json()
  if(data.error){notice(data.error);return}
  if(data.started){
   notice('Запускаем установщик обновления…')
   const bar=document.getElementById('updateBanner')
   if(bar)bar.innerHTML='<div class="updateMeta"><b>Установщик запущен</b><small>Приложение закроется для завершения обновления.</small></div>'
   return
  }
  if(data.releaseUrl||updateInfo.releaseUrl)window.open(data.releaseUrl||updateInfo.releaseUrl,'_blank','noopener,noreferrer')
  else notice('Откройте страницу релизов на GitHub для обновления')
 }catch{
  if(updateInfo.releaseUrl)window.open(updateInfo.releaseUrl,'_blank','noopener,noreferrer')
  else notice('Ошибка загрузки обновления')
 }finally{
  updateBusy=false;renderUpdateBanner()
  if(page==='settings')draw()
 }
}
let catalogueStatus=null
function updateSettings(){
 const ver=updateInfo?.current||'3.1.10'
 const web=typeof isWebMode==='function'&&isWebMode()
 const desc=web?'Изменения применятся при следующем открытии страницы.':updateInfo?.available
  ?'Доступна новая версия '+updateInfo.latest
  :'Проверяет новые выпуски на github.com/wxrrry/esll-music'
 const action=web?'':updateInfo?.available
  ?'<div class="chips"><button class="cta" '+(updateBusy?'disabled':'')+' onclick="installUpdate()">'+(updateBusy?'Загрузка…':'Обновиться до '+esc(updateInfo.latest))+'</button><button onclick="checkUpdates(true)">Проверить</button></div>'
  :'<button onclick="checkUpdates(true)">Проверить обновления</button>'
 const bgRow=(typeof isWebMode==='function'&&isWebMode())?(
  typeof isTelegramApp==='function'&&isTelegramApp()
   ?settingRow('Фоновое воспроизведение','Откройте плеер в браузере и запустите трек там. После этого Telegram можно закрыть.','<button class="cta" onclick="openExternalPlayer()">Открыть в браузере</button>')
   :typeof isStandalonePwa==='function'&&isStandalonePwa()
    ?settingRow('Фоновое воспроизведение','При прослушивании сверните приложение. При полном закрытии звук остановится.','<span class="sourceTag">PWA активно</span>')
    :settingRow('Фоновое воспроизведение','Запустите музыку и сверните браузер или заблокируйте экран. Оставьте вкладку открытой. Поддержка зависит от источника и браузера.','<button class="cta" onclick="openExternalPlayer()">Установить на экран</button>')
 ):''
 const sources=catalogueStatus?settingRow('Поиск по каталогам','Spotify · '+(catalogueStatus.spotify?'API подключён':'по ссылке')+'   /   SoundCloud · '+(catalogueStatus.soundcloud?'API подключён':'открытые страницы'),''):''
 return bgRow+sources+settingRow('Диагностика','Последние сбои на этом устройстве без названий песен и адресов','<button onclick="openHealth()">Открыть журнал</button>')+settingRow('Обновления · v'+esc(ver),desc,'<div class="updateActions">'+action+'<button type="button" class="historyButton" onclick="openPatchNotes()">'+ic('history')+'История версий</button></div>')+(typeof desktopMode!=='undefined'&&desktopMode?settingRow('Предыдущая версия','Посмотреть доступный стабильный выпуск для Windows','<button onclick="previewRollback()">Откат</button>'):'')
}

async function diagnose(){
 callApi('sources',{}).then(info=>{catalogueStatus=info;if(page==='settings')draw()}).catch(()=>{})
 const bar=document.getElementById('connectivity')
 if(typeof navigator!=='undefined'&&navigator.onLine===false){
  bar.innerHTML='<div><b>Нет подключения к интернету</b><small>Проверьте Wi-Fi или сетевой кабель.</small></div><button onclick="diagnose()">Повторить</button>'+btn('x','Закрыть предупреждение','this.parentElement.hidden=true')
  bar.hidden=false;icons()
  return
 }
 let res
 try{res=await callApi('health',{})}catch{
  bar.innerHTML='<div><b>Нет связи с сервером esll // music</b><small>Локальный сервер приложения не ответил. Попробуйте повторить проверку или перезапустить приложение.</small></div><button onclick="diagnose()">Повторить</button>'+btn('x','Закрыть предупреждение','this.parentElement.hidden=true')
  bar.hidden=false;icons()
  return
 }
 const list=Array.isArray(res?.issues)&&res.issues.length?res.issues:(res?.failed||[]).map(name=>({name,reason:'нет ответа'}))
 if(!list.length){bar.hidden=true;return}
 const title=list.length===1?'Нет подключения к '+esc(list[0].name):'Нет подключения к '+list.length+' сервисам'
 const details=list.map(x=>esc(x.name)+' — '+esc(x.reason)).join(' · ')
 bar.innerHTML='<div><b>'+title+'</b><small>'+details+'</small></div><button onclick="diagnose()">Повторить</button>'+btn('x','Закрыть предупреждение','this.parentElement.hidden=true')
 bar.hidden=false;icons()
 clearTimeout(diagnose.timer)
 diagnose.timer=setTimeout(()=>bar.hidden=true,16000)
}
window.addEventListener('online',diagnose)
window.addEventListener('offline',diagnose)
window.addEventListener('focus',()=>checkUpdates(false))
window.addEventListener('load',()=>{diagnose();setTimeout(()=>checkUpdates(false),2000);setInterval(()=>checkUpdates(false),10*60*1000)})
document.addEventListener('click',e=>{
 if(!desktopMode)return
 const a=e.target.closest('a[target="_blank"][href]')
 if(!a||!/^https?:\/\//i.test(a.href))return
 e.preventDefault()
 fetch('/api/open-url',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:a.href})})
  .then(r=>r.json()).then(d=>{if(!d.ok)window.open(a.href,'_blank','noopener,noreferrer')})
  .catch(()=>window.open(a.href,'_blank','noopener,noreferrer'))
})

function healthEvent(kind){
 const labels={wave:'Подбор недоступен',stream:'Прерывание потока',resolve:'Не найдена аудиоверсия',network:'Соединение прервано',pair:'Переподключение устройств',storage:'Ошибка сохранения'}
 if(!labels[kind]||typeof studioRead!=='function')return
 const list=studioRead('health',[])
 const entry={at:Date.now(),label:labels[kind]}
 studioStore('health',[entry,...(Array.isArray(list)?list:[])].slice(0,40))
}
function openHealth(){
 const list=studioRead('health',[])
 const history=Array.isArray(list)?list.map(e=>'<p>'+esc(new Date(e.at).toLocaleString('ru'))+' · '+esc(e.label)+'</p>').join(''):''
 modal('Диагностика','<div class="chips"><button onclick="diagnose();pop.close()">Проверить сервисы</button><button onclick="studioStore(&quot;health&quot;,[]);openHealth()">Очистить журнал</button></div>'+(history||'<p>Сбоев пока нет.</p>'))
}

async function previewRollback(){
 try{
  const {version}=await (await fetch('/api/update/previous',{cache:'no-store'})).json()
  if(!/^\d+\.\d+\.\d+$/.test(version))return notice('Предыдущий проверенный выпуск недоступен')
  modal('Вернуться к версии '+esc(version)+'?','<p>Приложение закроется для установки. Некоторые настройки и плейлисты могут не поддерживаться старой версией. Перед откатом сохраните медиатеку.</p><div class="chips"><button onclick="archivePanel()">Резервные копии</button><button onclick="pop.close()">Отмена</button><button data-version="'+esc(version)+'" onclick="runRollback(this)">Установить '+esc(version)+'</button></div>')
 }catch{notice('Не удалось проверить предыдущую версию')}
}
async function runRollback(button){
 if(updateBusy)return
 updateBusy=true;button.disabled=true
 try{
  const r=await fetch('/api/update/install',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:button.dataset.version,rollback:true})})
  const result=await r.json()
  if(!result.started)throw Error()
  notice('Запускаем установщик…')
 }catch{notice('Не удалось подтвердить или установить предыдущую версию')}
 finally{button.disabled=false;updateBusy=false}
}
