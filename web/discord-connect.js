// Server-owned Discord playback. No audio URLs or Discord tokens are sent from the client.
const dc={enabled:false,configured:false,statusChecked:false,statusUnavailable:false,authenticated:false,linkUrl:'',account:null,settings:{},library:[],libraryChoice:null,libraryLoaded:false,libraryLoading:false,guilds:[],loaded:false,loading:false,session:null,
 transition:false,mutating:false,unknown:false,unknownUntil:0,rollbackLocal:null,signedOut:false,problem:'',checking:null,serial:Promise.resolve(),generation:0,opened:new Set(),positionClock:0,receivedAt:0,lastVolume:.7}
const dcStatusLabels={connecting:'Подключение',buffering:'Буферизация',playing:'Воспроизведение',paused:'Пауза',reconnecting:'Переподключение',error:'Ошибка воспроизведения',idle:'Ожидание',ended:'Трек завершён',disconnected:'Отключено'}
const dcRequestId=()=>deviceKey()
function discordRemoteActive(){return !!dc.session||dc.transition||dc.unknown}
function discordVisible(){return dc.enabled||dc.configured||dc.unknown||!!dc.session}
function discordRemotePlaying(){return !!dc.session?.playing&&!dc.transition}
function discordPosition(){const s=dc.session;return s?Math.max(0,Math.min(s.duration||86400,dc.positionClock+(s.playing&&!dc.transition?(performance.now()-dc.receivedAt)/1000:0))):0}
function discordCanControl(){return dc.session?.jam?dc.session.jam.canControl===true:dc.session?.permissions?.canControl!==false&&dc.session?.permissions?.control!==false}
function discordRemember(active){try{if(active)localStorage[libraryKey('discordRemote')]='1';else localStorage.removeItem(libraryKey('discordRemote'))}catch{}}
function discordSeen(){try{return localStorage[libraryKey('discordRemote')]==='1'}catch{return false}}
dc.unknown=discordSeen()
async function discordApi(path,body,method=body===undefined?'GET':'POST',signal){
 const deadline=AbortSignal.timeout(path==='status'?15000:method==='GET'?6000:30000)
 const requestSignal=signal&&typeof AbortSignal.any==='function'?AbortSignal.any([signal,deadline]):deadline
 signal?.throwIfAborted()
 const r=await fetch('/api/discord/'+path,{method,credentials:'same-origin',cache:'no-store',signal:requestSignal,
  ...(method==='GET'?{}:{headers:{'Content-Type':'application/json','X-ESLL-Discord':'1'},body:JSON.stringify(body??{})})})
 const data=await r.json().catch(()=>({}))
 if(!r.ok||data.error){const e=new Error(data.message||data.error||('Ошибка Discord ('+r.status+')'));e.status=r.status;e.configured=data.configured===true;throw e}
 return data
}
// Eligibility is metadata-only: an exact authorized library entry or a native Audius candidate.
// This does not start playback, fetch audio, or claim a voice connection will succeed.
async function discordFilterTrackIds(ids,{signal}={}){
 signal?.throwIfAborted()
 const keyed=[]
 for(const i of ids){
  const t=tracks[i]
  if(t?.source&&!t.removed&&typeof t.key==='string'&&/^[A-Za-z0-9_-]{1,24}:[^\s<>"\\\x00-\x1f]{1,160}$/u.test(t.key))keyed.push([i,t.key])
 }
 const keys=[...new Set(keyed.map(([,key])=>key))],accepted=new Set()
 let batch=new URLSearchParams(),count=0
 async function verify(){
  if(!count)return
  const requested=batch.getAll('key'),data=await discordApi('eligibility?'+batch.toString(),undefined,'GET',signal)
  signal?.throwIfAborted()
  if(!Array.isArray(data.tracks)||data.tracks.length!==requested.length)throw Error('Не удалось проверить доступность треков в Discord')
  const expected=new Set(requested)
  for(const entry of data.tracks){
   if(!expected.delete(entry?.key)||!['manifest','candidate','unavailable'].includes(entry.status))throw Error('Не удалось проверить доступность треков в Discord')
   if(entry.status==='manifest'||entry.status==='candidate')accepted.add(entry.key)
  }
  batch=new URLSearchParams();count=0
 }
 for(const key of keys){
  const size=new URLSearchParams([['key',key]]).toString().length
  if(count&&(count>=25||batch.toString().length+size>5500))await verify()
  batch.append('key',key);count++
 }
 await verify()
 signal?.throwIfAborted()
 return keyed.filter(([i,key])=>tracks[i]?.key===key&&!tracks[i].removed&&accepted.has(key)).map(([i])=>i)
}
function discordRefreshFilterViews(reload=true){
 // Eligibility belongs to the current linked account. Recheck a saved Wave
 // preference after initial login rather than leaving the startup 401 cached.
 if(typeof searchDiscordOnly!=='undefined'&&searchDiscordOnly&&typeof clearSearchEligibility==='function'){
  clearSearchEligibility();renderResults()
 }
 if(typeof waveDiscordOnly==='function'&&waveDiscordOnly()&&typeof waveInvalidateDiscordFilter==='function'){
  waveInvalidateDiscordFilter()
  if(reload&&dc.enabled&&dc.account&&!discordRemoteActive())void loadWave(true).catch(()=>{})
 }
}
const discordAmbiguous=e=>!Number.isInteger(e.status)||e.status>=500||e.status===429
async function discordHandoffApi(path,payload){
 try{return await discordApi(path,payload)}catch(e){if(!discordAmbiguous(e))throw e;return discordApi(path,payload)}
}
const discordLocalSources=['sc','yt','ya','sp','au','dz','ap']
function discordTrackMetadata(item){
 if(typeof item?.key!=='string'||!(/^[A-Za-z0-9_-]{1,24}:[^\s<>"\\\x00-\x1f]{1,160}$/u.test(item.key))||typeof item.name!=='string'||!item.name.trim())return null
 return {key:item.key,name:item.name.slice(0,120),artist:String(item.artist||'').slice(0,120),d:Math.max(0,Math.min(86400,Number(item.d)||0))}
}
function discordCanTransfer(s){
 if(!s)return true
 return !!s.queue.length&&s.queue.every(t=>{
  const ix=tracks.findIndex(x=>x.key===t.key&&!x.removed)
  return ix>=0?!tracks[ix].discordOnly:discordLocalSources.includes(String(t.key).split(':')[0])
 })
}
function discordMetadata(i){
 const t=tracks[i];if(!t||t.removed||!t.source||typeof t.key!=='string')return null
 if(t.discordOnly)return discordTrackMetadata(t)
 const item=toPublicTrack(t);if(!item)return null
 const {key,name,artist,d,cover}=item
 return {key,name,artist,d,...(cover?{cover}:{})}
}
function discordQueue(i,ids){
 const list=[...new Set(ids.includes(i)?ids:[i,...ids])]
 const items=list.map(discordMetadata)
 if(items.some(t=>!t))throw Error('Локальные записи нельзя передать в Discord. Уберите их из очереди.')
 if(!items.length)throw Error('Выберите трек для воспроизведения')
 return {queue:items,currentIndex:list.indexOf(i)}
}
function discordRestoreTrack(item){
 const meta=discordTrackMetadata(item);if(!meta)return -1
 const old=tracks.findIndex(t=>t.key===item.key&&!t.removed)
 if(old>=0)return old
 const [source,...parts]=item.key.split(':')
 // Existing local source metadata is retained; no stream URL accepted from server.
 if(!discordLocalSources.includes(source))return remember({...meta,source:'discord',discordOnly:true})
 const ref=parts.join(':')
 if(!ref||/\s|["<>]/.test(ref)||ref.length>160)return -1
 return remember({key:item.key,source,ref,name:item.name.slice(0,120),artist:String(item.artist||'').slice(0,120),
  d:Math.max(0,Math.min(86400,Number(item.d)||0)),cover:typeof item.cover==='string'&&/^https:\/\//.test(item.cover)?item.cover.slice(0,512):''})
}
function discordStopLocal(){
 // Invalidate pending resolvers and widget callbacks before changing the player state.
 resolveJob++;starting=false;waitingWave=false;clearTimeout(stalledTimer)
 if(typeof resetTrackWave==='function')resetTrackWave()
 if(typeof stopOverlap==='function')stopOverlap();if(typeof endJournal==='function')endJournal()
 closeOnline();audio.pause();audio.removeAttribute('src');audio.load();activeFile=null;loadedAudio=-1
}
function discordApply(s){
 if(s?.status==='disconnected')s=null
 if(s&&(!s.sessionId||!Array.isArray(s.queue)))return
 const before=dc.session
 if(!s){
  if(dc.unknown&&dc.unknownUntil>Date.now())return
  const rollback=dc.rollbackLocal;dc.rollbackLocal=null;dc.unknownUntil=0
  if(before||dc.unknown){if(tracks[id]?.discordOnly){id=-1;queue=[];pendingResumeTime=0}else queue=queue.filter(i=>!tracks[i]?.discordOnly);dc.session=null;dc.unknown=false;dcNowPlaying=null;dcNowChannels=[];discordRemember(false);starting=false;draw()}
  if(rollback)discordRestoreLocal(rollback)
  return
 }
 if(before&&before.sessionId===s.sessionId&&Number(s.revision)<Number(before.revision))return
 if(!before){dc.session=s;discordRemember(true);discordStopLocal();dcNowPlaying=null;dcNowChannels=[]}else dc.session=s
 dc.unknown=false;dc.unknownUntil=0;dc.rollbackLocal=null;dc.problem=''
 dc.positionClock=Math.max(0,Number(s.position)||0)
 // The sampled position is server-owned; interpolate with monotonic client time to avoid clock skew.
 const sent=Number(s.sampledAt),now=Date.now()
 if(s.playing&&Number.isFinite(sent)&&Math.abs(now-sent)<5000)dc.positionClock+=Math.max(0,now-sent)/1000
 dc.receivedAt=performance.now()
 const mapped=s.queue.map(discordRestoreTrack)
 const next=Number.isInteger(s.currentIndex)?mapped[s.currentIndex]:discordRestoreTrack(s.track)
 queue=mapped.filter(x=>x>=0)
 if(next>=0)id=next
 else if(s.track){const ix=discordRestoreTrack(s.track);if(ix>=0)id=ix}
 if(id>=0&&!queue.includes(id))queue.unshift(id)
 if(page==='words'&&tracks[id]?.discordOnly)page='home'
 shuffle=!!s.shuffle;repeat=['off','all','one'].includes(s.repeat)?s.repeat:'off';mix=false;starting=false
 if(typeof s.volume==='number'&&document.activeElement!==vol)vol.value=Math.round(s.volume*100)
 if(!before||before.sessionId!==s.sessionId||before.revision!==s.revision||before.status!==s.status||before.playing!==s.playing||before.currentIndex!==s.currentIndex){
  draw();saveResume(true);if(pop.open&&mode==='discordConnect'&&!pop.querySelector('input:focus,select:focus'))discordRenderMenu()
 }
 discordPaint()
}
function discordAudioStatus(s){
 if(s?.buffering)return 'Буферизация текущего трека…'
 const items=Array.isArray(s?.preload)?s.preload:[]
 const source=s?.audioSource?' · '+s.audioSource:''
 const failed=items.find(x=>x.state==='error')
 if(failed)return 'Предзагрузка: '+(failed.error||'ошибка источника')+source
 const active=items.find(x=>x.state==='buffering')
 if(active){const pct=active.total?Math.min(100,Math.round(100*active.bytes/active.total)):null;return 'Предзагрузка'+(pct===null?'…':': '+pct+'%')+source}
 const ready=items.filter(x=>x.state==='ready').length
 return ready?'Предзагружено: '+ready+source:(s?.audioSource?'Источник: '+s.audioSource:'')
}
function discordPaint(){
 const s=dc.session,b=document.getElementById('discordDeviceBtn'),m=document.getElementById('discordMobileBtn')
 const label=s?'Discord · '+(s.guildName||'Сервер')+' · '+(s.channelName||'Канал'):dc.statusUnavailable&&discordVisible()?'Discord Connect · сервер недоступен':'Устройство воспроизведения'
 for(const el of [b,m])if(el){el.hidden=!discordVisible();el.classList.toggle('discord-active',!!s);el.title=label;el.setAttribute('aria-label',label);el.setAttribute('aria-pressed',String(!!s))}
 const tag=document.getElementById('discordDeviceTag')
 if(tag){tag.hidden=!s;tag.textContent=s?label:''}
 if(!s){if(mute.dataset.discordMuted!==undefined){vol.value=audio.volume*100;vol.style.setProperty('--v',audio.muted?'0%':vol.value+'%');delete mute.dataset.discordMuted;mute.innerHTML=ic(audio.muted||!audio.volume?'volume-x':'volume-2');icons()}return}
 const p=discordPosition(),d=Number(s.duration)||Number(s.track?.d)||0
 if(d>0&&id>=0&&document.activeElement!==seek){pos.textContent=time(p);end.textContent=time(d);seek.value=Math.min(1000,Math.max(0,1000*p/d));seek.style.setProperty('--v',seek.value/10+'%');syncWords(p)}
 const v=Number(s.volume)||0
 vol.style.setProperty('--v',Math.round(v*100)+'%')
 if(mute.dataset.discordMuted!==String(!v)){mute.dataset.discordMuted=String(!v);mute.innerHTML=ic(v?'volume-2':'volume-x');icons()}
 const stateNode=document.getElementById('discordSessionStatus')
 if(stateNode)stateNode.textContent=dc.problem||s.error||discordAudioStatus(s)||dcStatusLabels[s.status]||(s.playing?'Воспроизведение':'Пауза')
}
let discordSettingsVersion=0,discordSettingsSaving=false,discordAccountVersion=0
let discordStatusFlight=null,discordStatusTick=Date.now()
function discordRefreshStatus(){
 const settingsVersion=discordSettingsVersion,accountVersion=discordAccountVersion
 if(discordStatusFlight?.version===accountVersion)return discordStatusFlight.promise
 const before=discordVisible(),wasUnavailable=dc.statusUnavailable,previousAccount=dc.account?.id,wasAuthenticated=dc.authenticated
 const flight={version:accountVersion,promise:null}
 discordStatusTick=Date.now()
 const current=()=>accountVersion===discordAccountVersion
 const refreshUI=()=>{
  discordPaint()
  if(before!==discordVisible()||wasUnavailable!==dc.statusUnavailable||previousAccount!==dc.account?.id||wasAuthenticated!==dc.authenticated){
   if(page==='settings')draw()
   if(pop.open&&mode==='discordConnect'&&!pop.querySelector?.('input:focus,select:focus'))discordRenderMenu()
  }
 }
 flight.promise=(async()=>{
  try{
   const data=await discordApi('status')
   if(!current())return false
   if(typeof data.enabled!=='boolean')throw Error('Неизвестный ответ Discord Connect')
   dc.statusChecked=true;dc.statusUnavailable=false;dc.enabled=data.enabled;dc.configured=data.enabled
   dc.authenticated=!!data.authenticated;dc.account=data.account||null
   if(settingsVersion===discordSettingsVersion&&!discordSettingsSaving)dc.settings=data.settings||{}
   dc.linkUrl=typeof data.linkUrl==='string'?data.linkUrl:''
   if(dc.authenticated)dc.signedOut=false
   if((data.enabled===false||data.authenticated===true&&!dc.account)&&!dc.transition&&!dc.mutating)discordApply(null)
   if(previousAccount!==dc.account?.id||(!wasAuthenticated&&dc.authenticated&&dc.account))discordRefreshFilterViews()
   refreshUI();return true
  }catch(e){
   if(!current())return false
   // The old server has no Discord route. A transient failure is not proof
   // of a disabled feature or of the end of a remote playback session.
   if(e.status===404&&!dc.session&&!dc.unknown&&!discordSeen()){
    dc.statusChecked=true;dc.statusUnavailable=false;dc.enabled=false;dc.configured=false;dc.account=null
   }else{
    dc.statusChecked=false;dc.statusUnavailable=true;dc.configured=dc.configured||dc.enabled||e.configured===true
   }
   refreshUI();return false
  }
 })().finally(()=>{if(discordStatusFlight===flight)discordStatusFlight=null})
 discordStatusFlight=flight
 return flight.promise
}
async function discordRefresh(){
 if(dc.transition||dc.mutating||dc.checking)return dc.checking
 const gen=dc.generation
 dc.checking=(async()=>{
  if(dc.signedOut||!dc.account&&!dc.unknown&&!discordSeen()||!dc.enabled&&!dc.unknown&&!discordSeen())return true
  try{
   const data=await discordApi('session')
   if(dc.generation===gen&&!dc.transition)discordApply(data.session||null)
   return true
  }catch(e){
   if(dc.generation===gen&&e.status===403&&dc.session?.permissions?.owner===false){
    dc.rollbackLocal=null;dc.unknownUntil=0;discordApply(null);dc.problem='Доступ к Discord Jam изменился. Воспроизведение остановлено на этом устройстве.';notice(dc.problem);discordRenderMenu();return true
   }
   if(dc.generation===gen&&(dc.session||dc.unknown||discordSeen())){dc.unknown=!dc.session;dc.problem='Связь с Discord потеряна · переподключение';discordPaint()}
   return false
  }
 })().finally(()=>{dc.checking=null})
 return dc.checking
}
let discordBootstrap=null
async function discordBeforeAutoResume(){
 if(discordBootstrap)return discordBootstrap
 discordBootstrap=(async()=>{if(!dc.session&&!dc.signedOut)dc.unknown=discordSeen()
 await discordRefreshStatus()
 await discordRefresh()
 return !discordRemoteActive()})().finally(()=>{discordBootstrap=null})
 return discordBootstrap
}
function discordInit(){
 discordBeforeAutoResume().finally(()=>{if(page==='settings')draw()})
}
function discordAfterLogout(){
 discordAccountVersion++;discordAuthReset()
 // Closing or logging out of an ESLL client is not a request to stop the server.
 dc.generation++;dc.signedOut=true;dc.account=null;dc.library=[];dc.libraryChoice=null;dc.libraryLoaded=false;dc.session=null;dc.unknown=false;dc.unknownUntil=0;dc.rollbackLocal=null;dc.problem='';dc.guilds=[];dc.loaded=false;dc.enabled=false;dc.configured=false;dc.statusChecked=false;dc.statusUnavailable=false;discordPaint();discordRefreshFilterViews(false)
}
async function discordPoll(now=Date.now()){
 if(dc.signedOut||dc.statusChecked&&!discordVisible()&&!discordSeen())return
 const retry=dc.statusChecked?30000:12000
 if(now-discordStatusTick>=retry)await discordRefreshStatus()
 await discordRefresh()
}
setInterval(()=>{discordPoll().catch(()=>{})},1700)
setInterval(()=>{if(dc.session)discordPaint()},300)
window.addEventListener('focus',()=>{discordRefreshStatus().then(()=>discordRefresh()).catch(()=>{});discordAuthPoll().catch(()=>{})})
function discordLocalCapture(){
 return {i:id,queue:queue.slice(),mix,shuffle,repeat,position:currentPosition(),playing:isPlaying(),volume:audio.volume}
}
function discordRestoreLocal(snapshot){
 if(!snapshot||snapshot.i<0||!tracks[snapshot.i])return
 id=snapshot.i;queue=snapshot.queue;mix=snapshot.mix;shuffle=!!snapshot.shuffle;repeat=snapshot.repeat||'off'
 pendingResumeTime=Math.max(0,Number(snapshot.position)||0);audio.volume=Math.max(0,Math.min(1,Number(snapshot.volume)||0));vol.value=audio.volume*100
 if(snapshot.playing)start(id,queue,mix)
 else {pos.textContent=time(pendingResumeTime);if(tracks[id].d)seek.value=Math.round(1000*pendingResumeTime/tracks[id].d);seek.style.setProperty('--v',seek.value/10+'%');draw()}
 saveResume(true)
}
function discordSwitchChannel(guildId,channelId){
 if(!dc.session?.permissions?.owner)return notice('Канал может сменить только владелец сессии')
 if(guildId!==dc.session.guildId)return notice('Перенесите музыку на это устройство перед выбором другого сервера')
 return discordCommand('move-channel',{channelId})
}
async function discordConnectChannel(guildId,channelId){
 if(dc.transition)return
 if(dc.session&&dc.session.guildId===guildId&&dc.session.channelId===channelId)return
 if(dc.unknown)return notice('Сначала дождитесь восстановления связи с Discord')
 if(dc.session)return discordSwitchChannel(guildId,channelId)
 const choice=dc.libraryChoice
 if(!choice&&(id<0||!tracks[id]))return notice('Сначала выберите трек')
 if(!choice&&starting)return notice('Дождитесь загрузки текущего трека')
 let payload
 try{payload=choice?{queue:[choice],currentIndex:0}:discordQueue(id,queue)}catch(e){return notice(e.message+' Можно выбрать запись из серверной медиатеки.')}
 const local=discordLocalCapture()
 dc.generation++;dc.transition=true;dc.problem='Подключение…'
 discordStopLocal();discordRenderMenu()
 try{
  const {session}=await discordHandoffApi('connect',{guildId,channelId,...payload,position:choice?0:local.position,playing:choice?true:local.playing,
   volume:choice?(Number.isFinite(dc.settings.defaultVolume)?dc.settings.defaultVolume:local.volume):local.volume,repeat:repeatMode(),shuffle:local.shuffle,requestId:dcRequestId(),
   ...(partyState?.isHost?{jamCode:partyState.code}:{})})
  if(!session)throw Error('Сервер не подтвердил подключение')
  dc.transition=false;dc.libraryChoice=null;discordApply(session);notice(choice?'Серверная запись воспроизводится в Discord':'Воспроизведение перенесено в Discord')
 }catch(e){
  dc.transition=false;dc.problem=e.message
  // A lost response can mean a successful handoff. Confirm server state before unmuting.
  if(dc.checking)await dc.checking
  if(discordAmbiguous(e)){dc.unknown=true;dc.unknownUntil=Date.now()+45000;dc.rollbackLocal=local;discordRemember(true)}
  const recovered=await discordRefresh()
  if(!dc.session&&recovered&&!dc.unknown)discordRestoreLocal(local)
  else if(!dc.session){dc.unknown=true;dc.rollbackLocal=local;discordRemember(true);notice('Не удалось подтвердить остановку бота. Локальный звук приостановлен.')}
  notice(e.message)
 }finally{discordRenderMenu()}
}
function discordCommand(op,value){
 if(!dc.session){notice('Ожидаем подключения к Discord');return Promise.resolve(false)}
 if(dc.transition)return Promise.resolve(false)
 if(!discordCanControl()&&!op.startsWith('jam:')){notice('У вас нет прав управления сессией');return Promise.resolve(false)}
 const sid=dc.session.sessionId
 // Absolute commands use the latest acknowledged revision, never parallel optimistic writes.
 const task=dc.serial.then(async()=>{
  if(dc.session?.sessionId!==sid||dc.transition)return false
  const revision=dc.session.revision
  try{
   dc.generation++;dc.mutating=true
   const {session}=await discordApi('command',{sessionId:sid,expectedRevision:revision,requestId:dcRequestId(),op,value})
   discordApply(op==='disconnect'||op==='jam:leave'&&!dc.session?.permissions?.owner?null:session||null);discordRenderMenu();return true
  }catch(e){dc.mutating=false;notice(e.message);if(dc.checking)await dc.checking;await discordRefresh();return false}finally{dc.mutating=false}
 })
 dc.serial=task.catch(()=>false);return task
}
async function discordTransferLocal(){
 if(!dc.session||dc.transition)return
 if(dc.session.permissions?.owner===false)return discordCommand('jam:leave',{})
 if(!discordCanTransfer(dc.session))return notice('Серверная запись недоступна на этом устройстве. Отключите бота или выберите обычный трек.')
 dc.transition=true;dc.generation++;await dc.serial
 const old=dc.session
 if(!old){dc.transition=false;return}
 try{
  const {session}=await discordHandoffApi('transfer',{sessionId:old.sessionId,expectedRevision:old.revision,requestId:dcRequestId()})
  if(!session)throw Error('Сервер не подтвердил перенос')
  const ids=session.queue.map(discordRestoreTrack)
  const ix=ids[session.currentIndex]
  dc.transition=false;discordApply(null)
  if(ix<0||ix===undefined||tracks[ix]?.discordOnly){notice('Этот источник недоступен для локального воспроизведения');return}
  discordRestoreLocal({i:ix,queue:ids.filter(i=>i>=0),mix:false,shuffle:session.shuffle,repeat:session.repeat,
   position:session.position,playing:session.wasPlaying??session.playing,volume:session.volume})
  if(pop.open&&mode==='discordConnect')pop.close()
  notice('Воспроизведение перенесено на это устройство')
 }catch(e){dc.transition=false;notice(e.message);await discordRefresh();discordRenderMenu()}
}
function discordPlayTrack(i,ids,w){
 try{const selection=discordQueue(i,ids);discordCommand('play',{...selection,position:0,shuffle,repeat:repeatMode()});if(w)notice('В Discord воспроизводится текущая подборка; автоматическое пополнение зависит от сервера')}catch(e){notice(e.message)}
}
function discordToggle(){return discordCommand(dc.session?.playing?'pause':'resume')}
let discordSeekTimer
function discordSeek(seconds){clearTimeout(discordSeekTimer);const n=Math.max(0,Math.min((dc.session?.duration||86400)-.02,Number(seconds)||0));discordSeekTimer=setTimeout(()=>discordCommand('seek',n),180)}
let discordVolumeTimer
function discordSetVolume(v){
 clearTimeout(discordVolumeTimer);const n=Math.min(1,Math.max(0,Number(v)||0))
 if(n)dc.lastVolume=n
 discordVolumeTimer=setTimeout(()=>discordCommand('volume',n),140)
}
function discordMute(){if(discordRemoteActive()){discordSetVolume(dc.session?.volume?0:dc.lastVolume||.7);return}audio.muted=!audio.muted}
function discordEnqueue(i,next){
 const track=discordMetadata(i)
 if(!track)return notice('Этот источник недоступен в Discord')
 if(dc.session?.queue.some(t=>t.key===track.key))return notice('Трек уже есть в очереди')
 discordCommand('enqueue',{track,next:!!next});if(pop.open)pop.close()
}
function discordQueueIndex(i){return dc.session?.queue.findIndex((t,k)=>k>dc.session.currentIndex&&t.key===tracks[i]?.key)??-1}
function discordMoveQueue(i,dir){
 const from=discordQueueIndex(i);if(from<0)return
 if(!dir)return discordCommand('remove',{index:from})
 const to=from+dir;if(to<=dc.session.currentIndex||to>=dc.session.queue.length)return
 discordCommand('move',{from,to})
}
function discordReorderQueue(from,to){
 const a=discordQueueIndex(from),b=discordQueueIndex(to)
 if(a>=0&&b>=0&&a!==b&&a!==dc.session?.currentIndex&&b>dc.session?.currentIndex)discordCommand('move',{from:a,to:b})
}
function discordClearQueue(){
 if(!dc.session)return
 const at=dc.session.currentIndex
 // Server owns mutations and revisions; remove tail entries in reverse order.
 ;(async()=>{for(let k=dc.session.queue.length-1;k>at;k--){if(!await discordCommand('remove',{index:k}))break}})()
}
function discordExternal(url){
 try{const u=new URL(url);if(u.protocol!=='https:'||!['discord.com','discordapp.com'].includes(u.hostname))throw Error()
  if(typeof isTelegramApp==='function'&&isTelegramApp()&&window.Telegram?.WebApp?.openLink)window.Telegram.WebApp.openLink(u.href)
  else if(typeof isWebMode==='function'&&isWebMode())location.assign(u.href)
  else window.open(u.href,'_blank','noopener')
 }catch{notice('Некорректная ссылка Discord')}
}
// Desktop OAuth links the account in two steps. The browser only authorizes Discord;
// the native app explicitly confirms the candidate returned by its authenticated server.
const discordAuthTtl=10*60*1000
let dcAuthFlow=null,dcAuthTimer=null
function discordAuthValidFlow(id){return typeof id==='string'&&/^[A-Za-z0-9_-]{32,128}$/.test(id)}
function discordAuthCandidate(account){
 if(!account||typeof account.id!=='string'||!/^\d{17,20}$/.test(account.id)||typeof account.username!=='string'||!account.username.trim())return null
 const avatar=typeof account.avatarUrl==='string'&&/^https:\/\/cdn\.discordapp\.com\/avatars\//.test(account.avatarUrl)?account.avatarUrl:''
 return {id:account.id,username:account.username.slice(0,80),globalName:typeof account.globalName==='string'?account.globalName.slice(0,80):'',avatarUrl:avatar}
}
// Server returns only a fixed failure reason, never provider response text.
const dcAuthFailureText=Object.freeze({
 declined:'Вы отменили разрешение доступа в Discord.',
 token_timeout:'Discord не ответил вовремя при завершении авторизации. Попробуйте ещё раз.',
 token_network:'Сервер ESLL не смог подключиться к Discord для завершения авторизации.',
 token_client_rejected:'Discord отклонил настройки авторизации приложения. Сообщите администратору ESLL.',
 token_grant_rejected:'Discord не принял код авторизации. Начните привязку заново.',
 token_rejected:'Discord отклонил запрос авторизации. Попробуйте ещё раз.',
 token_invalid:'Discord вернул некорректный результат авторизации.',
 profile_timeout:'Discord не успел вернуть профиль аккаунта.',
 profile_network:'Сервер ESLL не смог получить профиль Discord из-за ошибки сети.',
 profile_rejected:'Discord отказал в доступе к профилю аккаунта.',
 profile_invalid:'Полученный профиль Discord не удалось подтвердить.',
 account_conflict:'Этот аккаунт Discord уже связан с другим ESLL ID.',
 busy:'Привязка Discord уже выполняется. Дождитесь её завершения или повторите попытку.',
 server_error:'Сервер ESLL не смог завершить привязку Discord.'
})
function discordAuthFailureMessage(reason){
 return typeof reason==='string'&&Object.hasOwn(dcAuthFailureText,reason)?dcAuthFailureText[reason]:'Не удалось завершить привязку Discord.'
}
function discordAuthRefreshUI(){
 discordRenderMenu()
 if(page==='settings')draw()
}
function discordAuthReset(){
 clearTimeout(dcAuthTimer);dcAuthTimer=null;if(dcAuthFlow)dcAuthFlow.authUrl='';dcAuthFlow=null
}
function discordAuthSchedule(flow){
 clearTimeout(dcAuthTimer)
 if(dcAuthFlow!==flow)return
 if(flow.status==='authorizing')dcAuthTimer=setTimeout(()=>discordAuthPoll(),1800)
 if(flow.status==='ready')dcAuthTimer=setTimeout(()=>{if(dcAuthFlow===flow&&flow.status==='ready'){flow.status='expired';flow.authUrl='';discordAuthRefreshUI()}},Math.max(0,flow.expiresAt-Date.now()))
}
async function discordAuthPoll(){
 const flow=dcAuthFlow
 if(!flow||flow.status!=='authorizing'||flow.polling)return
 clearTimeout(dcAuthTimer);dcAuthTimer=null
 if(Date.now()>=flow.expiresAt){flow.status='expired';flow.authUrl='';discordAuthRefreshUI();return}
 flow.polling=true
 try{
  const result=await discordApi('auth/pending?flowId='+encodeURIComponent(flow.flowId))
  if(dcAuthFlow!==flow||flow.status!=='authorizing')return
  if(result.status==='ready'){
   const account=discordAuthCandidate(result.account)
   if(!account)throw Error('Сервер не подтвердил аккаунт Discord')
   flow.status='ready';flow.authUrl='';flow.account=account;flow.error='';discordAuthRefreshUI()
  }else if(result.status==='failed'){
   flow.status='failed';flow.authUrl='';flow.account=null;flow.error=discordAuthFailureMessage(result.reason);discordAuthRefreshUI()
  }else if(result.status==='expired'){
   flow.status='expired';flow.authUrl='';discordAuthRefreshUI()
  }else if(!['authorizing','pending'].includes(result.status))throw Error('Неизвестный ответ авторизации')
  else if(flow.error){flow.error='';discordAuthRefreshUI()}
 }catch(e){
  if(dcAuthFlow!==flow||flow.status!=='authorizing')return
  if([401,403,404,410].includes(e.status)){flow.status='expired';flow.authUrl='';flow.error='Срок действия привязки истёк или доступ изменился.'}
  else {flow.error='Не удалось проверить авторизацию. Повторяем…'}
  discordAuthRefreshUI()
 }finally{flow.polling=false;discordAuthSchedule(flow)}
}
async function discordAuthCancel(){
 const old=dcAuthFlow
 if(!old||old.status==='confirming'||old.status==='cancelling')return
 if(!old.flowId){discordAuthReset();discordAuthRefreshUI();return}
 old.authUrl=''
 const cancelling={...old,status:'cancelling'}
 clearTimeout(dcAuthTimer);dcAuthTimer=null;dcAuthFlow=cancelling;discordAuthRefreshUI()
 try{
  const result=await discordApi('auth/cancel',{flowId:old.flowId})
  if(dcAuthFlow!==cancelling)return
  if(result.revoked===false)notice('Привязка отменена. При необходимости удалите ESLL в авторизованных приложениях Discord.')
 }catch(e){if(dcAuthFlow===cancelling)notice('Не удалось подтвердить отмену: '+e.message)}
 finally{if(dcAuthFlow===cancelling){discordAuthReset();discordAuthRefreshUI()}}
}
async function discordAuthConfirm(){
 const flow=dcAuthFlow
 if(!flow||flow.status!=='ready'||!flow.account)return
 if(Date.now()>=flow.expiresAt){flow.status='expired';flow.authUrl='';discordAuthRefreshUI();return}
 const candidate=flow.account
 clearTimeout(dcAuthTimer);dcAuthTimer=null
 flow.status='confirming';flow.error='';discordAuthRefreshUI()
 try{
  const {account:raw}=await discordApi('auth/confirm',{flowId:flow.flowId,discordId:candidate.id})
  if(dcAuthFlow!==flow)return
  const account=discordAuthCandidate(raw)
  if(!account||account.id!==candidate.id)throw Error('Сервер не подтвердил выбранный аккаунт')
  discordAccountVersion++;dc.account=account;dc.authenticated=true;dc.enabled=true;dc.configured=true;dc.statusUnavailable=false;dc.statusChecked=true;dc.loaded=false;dc.libraryLoaded=false;dcJamsLoaded=false
  discordAuthReset();discordAuthRefreshUI();notice('Discord привязан');discordRefreshFilterViews()
  if(pop.open&&mode==='discordConnect'){discordLoadGuilds();discordLoadJams();discordLoadLibrary()}
 }catch(e){
  if(dcAuthFlow!==flow)return
  // The confirmation may have reached the server despite a lost response.
  if(!Number.isInteger(e.status)||e.status>=500){
   await discordRefreshStatus()
   if(dcAuthFlow!==flow)return
   if(dc.account?.id===candidate.id){discordAuthReset();discordAuthRefreshUI();notice('Discord привязан');return}
  }
  flow.status=[401,403,404,410].includes(e.status)?'expired':'ready'
  flow.error=e.message;discordAuthRefreshUI();discordAuthSchedule(flow);notice(e.message)
 }
}
function discordAuthHtml(){
 const flow=dcAuthFlow
 const primary=(handler,icon,label,disabled=false)=>'<button class="dcConnectCta" type="button" onclick="'+handler+'()" '+(disabled?'disabled ':'')+'>'+ic(icon)+label+'</button>'
 const actions=buttons=>'<div class="dcAuthActions">'+buttons+'</div>'
 const link=primary('discordLink','link','Привязать Discord')
 if(!flow)return actions(link)
 const cancel='<button class="dcAuthSecondary" type="button" onclick="discordAuthCancel()">Отменить</button>'
 const message=flow.error?'<small role="alert" class="dcError">'+esc(flow.error)+'</small>':''
 if(flow.status==='failed')return '<section class="dcAuth"><p role="status">Привязка Discord не завершена.</p>'+message+actions(primary('discordLink','refresh-cw','Повторить попытку'))+'</section>'
 if(flow.status==='expired')return '<section class="dcAuth"><p role="status">Срок действия привязки истёк. Начните заново.</p>'+message+actions(link)+'</section>'
 if(flow.status==='ready'||flow.status==='confirming'){
  const a=flow.account
  const avatar=a.avatarUrl?'<img alt="" width="44" height="44" src="'+esc(a.avatarUrl)+'">':''
  return '<section class="dcAuth"><h3>Подтвердите аккаунт Discord</h3><div class="dcAccount">'+avatar+'<div><b>'+esc(a.globalName||a.username)+'</b><small>@'+esc(a.username)+' · '+esc(a.id)+'</small></div></div>'+
   '<p>Этот профиль будет связан с текущим ESLL ID.</p>'+message+
   actions(primary('discordAuthConfirm','check',flow.status==='confirming'?'Подтверждение…':'Подтвердить привязку',flow.status==='confirming')+(flow.status==='confirming'?'':cancel))+'</section>'
 }
 return '<section class="dcAuth"><p role="status">'+(flow.status==='starting'?'Подготовка авторизации…':flow.status==='cancelling'?'Отмена…':'Завершите авторизацию Discord в открывшемся браузере, затем вернитесь в ESLL Music.')+'</p>'+message+actions((flow.status==='authorizing'&&flow.authUrl?primary('discordAuthReopen','external-link','Открыть Discord ещё раз'):'')+(flow.status==='cancelling'?'':cancel))+'</section>'
}
function discordDetachedAuthUrl(authUrl){
 const u=new URL(authUrl)
 if(u.origin!=='https://discord.com'||u.pathname!=='/oauth2/authorize'||u.username||u.password||u.hash)throw Error('Некорректная ссылка авторизации Discord')
 return u.href
}
async function discordAuthReopen(){
 const flow=dcAuthFlow
 if(!flow||flow.status!=='authorizing'||!flow.authUrl||flow.reopening)return
 if(Date.now()>=flow.expiresAt){flow.status='expired';flow.authUrl='';discordAuthRefreshUI();return}
 flow.reopening=true
 try{await discordOpenDesktopAuth(flow.authUrl,true)}
 catch(e){if(dcAuthFlow===flow)notice(e.message)}
 finally{flow.reopening=false}
}
async function discordOpenDesktopAuth(authUrl,detached){
 const u=new URL(detached?discordDetachedAuthUrl(authUrl):authUrl)
 if(!detached){
  const loopback=['http://127.0.0.1:8080/','http://127.0.0.1:5195/'].includes(u.href)
  if(!loopback&&u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Некорректная ссылка веб-плеера')
 }
 const response=await fetch('/api/open-url',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:u.href})})
 const result=await response.json().catch(()=>({}))
 if(!response.ok||!result.ok)throw Error('Не удалось открыть браузер')
}
async function discordLink(){
 if(!dc.authenticated&&typeof isEsllIdReady==='function'&&!isEsllIdReady())return startEsllLogin()
 const desktop=typeof desktopMode!=='undefined'&&desktopMode
 if(desktop&&dcAuthFlow&&!['expired','failed'].includes(dcAuthFlow.status)){discordAuthRefreshUI();return}
 const flow=desktop?{status:'starting',flowId:null,account:null,error:'',expiresAt:Date.now()+discordAuthTtl}:null
 if(flow){discordAuthReset();dcAuthFlow=flow;discordAuthRefreshUI()}
 try{
  const {authUrl,flowId,opened}=await discordApi('auth/start',{})
  if(desktop&&dcAuthFlow!==flow){
   if(discordAuthValidFlow(flowId))await discordApi('auth/cancel',{flowId}).catch(()=>{})
   return
  }
  if(desktop&&flowId!==undefined){
   if(!discordAuthValidFlow(flowId))throw Error('Некорректная сессия авторизации Discord')
   flow.flowId=flowId;flow.authUrl=discordDetachedAuthUrl(authUrl);flow.status='authorizing'
   if(!opened)await discordOpenDesktopAuth(flow.authUrl,true)
   if(dcAuthFlow!==flow)return
   discordAuthRefreshUI();discordAuthSchedule(flow);return
  }
  // Existing browser flow and older desktop server responses remain compatible.
  if(desktop){discordAuthReset();discordAuthRefreshUI()}
  if(opened){notice('Откройте настройки Discord в браузере');return}
  if(desktop){await discordOpenDesktopAuth(authUrl,false);return}
  discordExternal(authUrl)
 }catch(e){
  if(desktop&&dcAuthFlow===flow){
   if(flow.flowId)await discordApi('auth/cancel',{flowId:flow.flowId}).catch(()=>{})
   if(dcAuthFlow===flow){discordAuthReset();discordAuthRefreshUI()}
  }
  notice(e.message)
 }
}
async function discordUnlink(){
 if(!confirm('Отвязать Discord? Активная сессия может быть остановлена.'))return
 try{const result=await discordApi('account',undefined,'DELETE');if(result.revoked===false)notice('Связь с ESLL удалена. Отзовите ESLL в Discord → Авторизованные приложения.');discordApply(null);discordAccountVersion++;dc.account=null;dc.loaded=false;dc.libraryLoaded=false;dc.library=[];dc.libraryChoice=null;dc.guilds=[];discordRefreshFilterViews(false);await discordRefreshStatus();discordRenderMenu();draw()}catch(e){notice(e.message)}
}
function discordInviteUrl(value){
 const invalid=()=>Error('Некорректная ссылка приглашения Discord')
 if(typeof value!=='string'||value.length>2000)throw invalid()
 let u
 try{u=new URL(value)}catch{throw invalid()}
 if(u.origin!=='https://discord.com'||u.pathname!=='/oauth2/authorize'||u.username||u.password||u.hash)throw invalid()
 const fields=new Set(['client_id','scope','permissions','integration_type'])
 for(const field of u.searchParams.keys())if(!fields.has(field)||u.searchParams.getAll(field).length!==1)throw invalid()
 const permissions=u.searchParams.get('permissions')||''
 if(!/^\d{17,20}$/.test(u.searchParams.get('client_id')||'')||u.searchParams.get('scope')!=='bot'||
    !/^\d{1,20}$/.test(permissions)||(BigInt(permissions)&8n)!==0n||u.searchParams.get('integration_type')!=='0')throw invalid()
 return u.href
}
async function discordInvite(){
 try{
  const {url}=await discordApi('invite'),target=discordInviteUrl(url)
  if(typeof desktopMode!=='undefined'&&desktopMode)await discordOpenDesktopAuth(target,true)
  else discordExternal(target)
 }catch(e){notice(e.message)}
}
async function discordLoadGuilds(){
 if(dc.loading)return;dc.loading=true;dc.problem='';discordRenderMenu()
 try{const {guilds}=await discordApi('guilds');dc.guilds=Array.isArray(guilds)?guilds:[];for(const g of dc.guilds)if(g.id===dc.session?.guildId||dc.settings.autoCurrent!==false&&g.currentChannelId)dc.opened.add(g.id);dc.loaded=true}catch(e){dc.problem=e.message}
 finally{dc.loading=false;discordRenderMenu()}
}
function discordPick(g,c){
 const guild=dc.guilds[g],channel=guild?.channels?.[c]
 if(channel?.available!==false&&guild?.id&&channel?.id)discordConnectChannel(guild.id,channel.id)
}
function discordToggleGuild(g){const guild=dc.guilds[g];if(!guild)return;dc.opened.has(guild.id)?dc.opened.delete(guild.id):dc.opened.add(guild.id);discordRenderMenu()}
function discordGuildHtml(){
 if(dc.loading)return '<p role="status">Загружаем серверы…</p>'
 if(!dc.guilds.length)return '<p>Нет доступных серверов. Пригласите бота или проверьте права.</p>'
 let quick=''
 const servers=dc.guilds.map((g,gi)=>{
  const channels=Array.isArray(g.channels)?g.channels:[]
  const current=channels.findIndex(c=>c.id===g.currentChannelId&&c.available!==false)
  if(dc.settings.autoCurrent!==false&&current>=0&&!quick)quick='<button class="deviceAction" onclick="discordPick('+gi+','+current+')">'+ic('radio')+'Подключиться к моему каналу</button>'
  const open=dc.opened.has(g.id)
  const img=typeof g.icon==='string'&&/^\d{17,22}$/.test(g.id)&&/^[a-zA-Z0-9_]+$/.test(g.icon)?'<img alt="" src="https://cdn.discordapp.com/icons/'+g.id+'/'+g.icon+'.png?size=64">':'<span class="dcGuildIcon">'+ic('server')+'</span>'
  return '<div class="dcGuild"><button class="dcGuildRow" aria-expanded="'+open+'" onclick="discordToggleGuild('+gi+')">'+img+'<span>'+esc(g.name||'Сервер')+'</span>'+ic(open?'chevron-up':'chevron-down')+'</button>'+
   (open?(channels.length?channels.map((c,ci)=>'<button class="dcChannel" '+(c.available===false?'disabled ':'')+'onclick="discordPick('+gi+','+ci+')">'+ic('volume-2')+'<span>'+esc(c.name||'Канал')+(c.reason?'<small>'+esc(c.reason)+'</small>':'')+'</span><small>'+Math.max(0,Number(c.memberCount)||0)+' чел.</small>'+(dc.session?.channelId===c.id?ic('check'):'')+'</button>').join(''):g.botPresent===false?'<p>Бот не добавлен на сервер.</p>':'<p>Нет доступных голосовых каналов.</p>'):'')+'</div>'
 }).join('')
 return quick+servers
}
function discordRecoveryHtml(){
 return '<p class="dcError" role="status">Не удалось подключиться к Discord Connect. Повторяем подключение…</p><button class="nav" onclick="discordRetryStatus()">Повторить подключение</button>'
}
async function discordRetryStatus(){
 await discordRefreshStatus();await discordRefresh();discordRenderMenu()
 if(!dc.statusUnavailable&&dc.account){
  if(!dc.loaded&&!dc.loading)discordLoadGuilds()
  if(!dcJamsLoaded)discordLoadJams()
  if(!dc.libraryLoaded&&!dc.libraryLoading)discordLoadLibrary()
 }
}
function discordMenuHtml(){
 const s=dc.session
 const cannotTransfer=!!s&&s.permissions?.owner!==false&&!discordCanTransfer(s)
 const local='<button class="dcDevice" '+(dc.transition||dc.unknown||cannotTransfer?'disabled ':'')+'onclick="'+(s?'discordTransferLocal()':'pop.close()')+'">'+ic('monitor')+'<span>'+(s?.permissions?.owner===false?'Покинуть Discord Jam':'Это устройство')+'</span>'+(!s&&!dc.unknown?ic('check'):'')+'</button>'+(cannotTransfer?'<p>Серверная медиатека доступна только в Discord. Чтобы вернуться к локальному плееру, отключите бота.</p>':'')
 const trusted=typeof deviceList==='function'?deviceList():''
 if(!discordVisible())return '<div class="deviceSetup dcMenu">'+local+trusted+'<button class="nav" onclick="openConnect()">ESLL Connect</button><p>'+(dc.statusChecked?'Discord Connect не настроен на сервере.':'Проверяем доступность Discord Connect…')+'</p></div>'
 const heading=s?'<section class="dcSession"><b>'+esc(s.guildName||'Discord')+' · '+esc(s.channelName||'Канал')+'</b><small id="discordSessionStatus" role="status">'+esc(dc.problem||s.error||discordAudioStatus(s)||dcStatusLabels[s.status]||'Подключено')+'</small>'+
  ((s.memberCount??s.listenerCount)!==undefined?'<small>Слушателей: '+Math.max(0,Number(s.memberCount??s.listenerCount)||0)+'</small>':'')+(s.djName?'<small>DJ: '+esc(s.djName)+'</small>':'')+
  (s.permissions?.owner===false?'':'<button class="deviceAction disconnect" onclick="discordCommand(&quot;disconnect&quot;)">Отключить бота</button>')+'</section>':''
 const content=dc.statusUnavailable?discordRecoveryHtml():!dc.account?'<p>Привяжите Discord через ESLL ID, чтобы выбрать голосовой канал.</p>'+discordAuthHtml():discordLibraryHtml()+discordGuildHtml()+
 '<button class="nav dcInvite" onclick="discordInvite()">'+ic('plus')+'Добавить бота на сервер</button><button class="nav" onclick="discordLoadGuilds()">'+ic('refresh-cw')+'Обновить серверы</button>'
 return '<div class="deviceSetup dcMenu">'+local+trusted+'<button class="nav" onclick="openConnect()">Другие устройства · ESLL Connect</button><h3>Discord</h3>'+heading+(dc.account?discordJamHtml()+discordNowHtml():'')+
  (dc.transition?'<p role="status">Подключение…</p>':'')+(dc.problem?'<p class="dcError" role="alert">'+esc(dc.problem)+'</p>':'')+content+'</div>'
}
function discordRenderMenu(){if(pop.open&&mode==='discordConnect')modal('Где воспроизводить?',discordMenuHtml(),'discordConnect')}
async function openDiscordConnect(){
 modal('Где воспроизводить?',discordMenuHtml(),'discordConnect')
 await discordRefreshStatus();await discordRefresh();discordRenderMenu()
 if(!dc.statusUnavailable&&dc.account&&!dc.loaded&&!dc.loading)discordLoadGuilds();if(!dc.statusUnavailable&&dc.account&&!dcJamsLoaded)discordLoadJams();if(!dc.statusUnavailable&&dc.account&&!dc.libraryLoaded&&!dc.libraryLoading)discordLoadLibrary()
}
function discordSettingsForm(){
 if(!dc.account)return ''
 const volume=Number.isFinite(dc.settings.defaultVolume)?Math.round(Math.max(0,Math.min(1,dc.settings.defaultVolume))*100):50
 const timeout=Math.floor(Math.max(10,Math.min(3600,Number(dc.settings.idleTimeout)||60)))
 const autoLeave=dc.settings.autoLeave!==false,autoCurrent=dc.settings.autoCurrent!==false
 return '<form class="dcPrefs" onsubmit="event.preventDefault();discordSaveSettings(this)">'+
  '<h3>Настройки воспроизведения</h3>'+
  '<label class="dcPrefRange" for="dcPrefVolume"><span>Громкость по умолчанию</span><output id="dcPrefVolumeValue" for="dcPrefVolume">'+volume+'%</output></label>'+
  '<input type="range" id="dcPrefVolume" name="defaultVolume" min="0" max="100" step="1" value="'+volume+'" aria-label="Громкость бота по умолчанию" oninput="document.getElementById(&quot;dcPrefVolumeValue&quot;).textContent=this.value+&quot;%&quot;">'+
  '<small>Для новых серверных записей. При переносе текущего трека сохраняется громкость плеера.</small>'+
  '<label class="dcPrefCheck"><input name="autoLeave" type="checkbox" '+(autoLeave?'checked ':'')+'>Выходить из пустого голосового канала</label>'+
  '<label class="dcPrefNumber"><span>Время ожидания (сек.)</span><input name="idleTimeout" type="number" min="10" max="3600" step="1" value="'+timeout+'" required></label>'+
  '<label class="dcPrefCheck"><input name="autoCurrent" type="checkbox" '+(autoCurrent?'checked ':'')+'>Предлагать текущий голосовой канал</label>'+
  '<small>Если выключено, голосовой канал всегда можно выбрать вручную.</small>'+
  '<div class="dcPrefActions"><button class="cta" type="submit" '+(discordSettingsSaving?'disabled ':'')+'>Сохранить</button><span class="dcPrefStatus" role="status" aria-live="polite"></span></div></form>'
}
async function discordSaveSettings(form){
 if(!dc.account||discordSettingsSaving)return
 const elements=form?.elements
 const rawVolume=elements?.defaultVolume?.value,rawTimeout=elements?.idleTimeout?.value
 const volume=Number(rawVolume),timeout=Number(rawTimeout)
 if(rawVolume===''||rawTimeout===''||!Number.isInteger(volume)||volume<0||volume>100||!Number.isInteger(timeout)||timeout<10||timeout>3600||typeof elements?.autoLeave?.checked!=='boolean'||typeof elements?.autoCurrent?.checked!=='boolean'){
  notice('Проверьте громкость и время ожидания: от 10 до 3600 секунд');return
 }
 const patch={defaultVolume:volume/100,idleTimeout:timeout,autoLeave:elements.autoLeave.checked,autoCurrent:elements.autoCurrent.checked}
 const button=form.querySelector?.('button[type="submit"]'),status=form.querySelector?.('.dcPrefStatus')
 if(button)button.disabled=true
 if(status)status.textContent='Сохранение…'
 discordSettingsSaving=true;discordSettingsVersion++
 try{
  const {settings}=await discordApi('settings',patch)
  if(!settings||typeof settings!=='object')throw Error('Сервер не подтвердил настройки')
  dc.settings=settings
  if(status)status.textContent='Сохранено'
  notice('Настройки Discord сохранены')
  discordRenderMenu()
 }catch(e){if(status)status.textContent=e.message;notice(e.message)}
 finally{discordSettingsSaving=false;if(button)button.disabled=false;const visible=document.querySelector?.('.dcPrefs button[type=submit]');if(visible)visible.disabled=false}
}
function discordSettingsPane(){
 if(dc.statusUnavailable&&discordVisible())return '<section class="discord dcSettings"><h3>Discord Connect</h3>'+discordRecoveryHtml()+'</section>'
 if(!dc.enabled)return dc.statusChecked?'<p>Discord Connect не настроен на сервере ESLL Music.</p>':'<p>Проверяем доступность Discord Connect…</p>'
 const a=dc.account
 return '<section class="discord dcSettings"><h3>Discord Connect</h3><p>Воспроизведение в голосовых каналах, управляемое через ESLL Music.</p>'+
 (a?'<div class="dcAccount">'+(typeof a.avatarUrl==='string'&&/^https:\/\/cdn\.discordapp\.com\/avatars\//.test(a.avatarUrl)?'<img alt="" width="36" height="36" style="border-radius:50%" src="'+esc(a.avatarUrl)+'">':'')+'<b>'+esc(a.globalName||a.username||a.name||a.id||'Discord')+'</b><button onclick="discordUnlink()">Отвязать</button></div>':discordAuthHtml())+
 '<div class="chips"><button onclick="openDiscordConnect()">Устройства и сессии</button><button onclick="discordInvite()">Пригласить бота</button></div>'+
 discordSettingsForm()+'</section>'
}

// Discord Jam is an authenticated server session, never a command channel
// attached to the legacy (display-name/capability-based) Jam relay.
const dcJamModes=[['owner','Только создатель'],['djs','Создатель и DJ'],['members','Участники канала'],['vote','Через голосование']]
let dcJams=[],dcJamsLoaded=false,dcNowPlaying=null,dcNowChannels=[]
function discordJamHtml(){
 const s=dc.session,j=s?.jam
 if(!s)return '<h3>Discord Jam</h3>'+(dcJams.length?dcJams.map((x,k)=>'<button class="dcDevice" onclick="discordJoinJam('+k+')">'+ic('radio')+'<span>'+esc(x.guildName||'Discord')+' · '+esc(x.channelName||'Канал')+'</span></button>').join(''):'<p>Нет доступных совместных сессий в вашем голосовом канале.</p>')+'<button class="nav" onclick="discordLoadJams()">Обновить Jam</button>'
 if(!j)return s.permissions?.owner?'<button class="deviceAction" onclick="discordCommand(&quot;jam:bind&quot;,{code:partyState?.isHost?partyState.code:&quot;&quot;})">Создать Discord Jam</button>':''
 const owner=s.permissions?.owner===true
 return '<section class="dcSession"><h3>Discord Jam'+(j.code?' · '+esc(j.code):'')+'</h3><div class="chips">'+dcJamModes.map(([key,label])=>'<button class="'+(j.mode===key?'selected':'')+'" '+(!owner?'disabled ':'')+'onclick="discordJamMode(\''+key+'\')">'+label+'</button>').join('')+'</div>'+
 '<small>Участники и DJ</small>'+j.members.map((m,k)=>'<div class="dcJamMember"><span>'+esc(m.name)+' · '+esc(m.role==='owner'?'Создатель':m.role==='dj'?'DJ':'Участник')+'</span>'+(owner&&m.role!=='owner'?'<button onclick="discordJamDj('+k+')">'+(m.role==='dj'?'Снять DJ':'Назначить DJ')+'</button>':'')+'</div>').join('')+
 '<small>Предложения</small>'+(j.suggestions.length?j.suggestions.map((v,k)=>'<div class="dcJamMember"><span>'+esc(v.track.name)+' · '+esc(v.name||'Участник')+' · '+Math.max(0,Number(v.votes)||0)+' голосов</span><button onclick="discordJamSuggestion('+k+',&quot;vote&quot;)">Голос</button>'+(owner?'<button onclick="discordJamSuggestion('+k+',&quot;accept&quot;)">Добавить</button><button onclick="discordJamSuggestion('+k+',&quot;reject&quot;)">Отклонить</button>':'')+'</div>').join(''):'<p>Предложите трек через меню трека.</p>')+
 (j.mode==='vote'?'<button class="nav" onclick="discordCommand(&quot;jam:skip&quot;,{generation:dc.session.trackGeneration})">Голос за пропуск · '+Math.max(0,Number(j.skipVotes)||0)+'</button>':'')+
 (j.history?.length?'<details><summary>История</summary>'+j.history.map(t=>'<p>'+esc(t.name)+' · '+esc(t.artist||'')+(t.name&&t.by?' · '+esc(t.by):'')+'</p>').join('')+'</details>':'')+
 '<button class="nav" onclick="discordCommand(&quot;jam:leave&quot;,{})">Выйти из Discord Jam</button></section>'
}
async function discordLoadJams(){
 if(!dc.account)return
 try{const data=await discordApi('jams');dcJams=Array.isArray(data.jams)?data.jams:[];dcJamsLoaded=true;discordRenderMenu()}catch(e){if(e.status!==404)notice(e.message)}
}
async function discordJoinJam(k){
 const j=dcJams[k];if(!j||dc.transition||dc.session)return
 const local=discordLocalCapture()
 dc.transition=true;dc.generation++;discordStopLocal()
 try{
  const {session}=await discordHandoffApi('command',{sessionId:j.sessionId,expectedRevision:j.revision,requestId:dcRequestId(),op:'jam:join',value:{}})
  if(!session)throw Error('Сессия Jam не подтверждена')
  dc.transition=false;discordApply(session)
 }catch(e){dc.transition=false;if(dc.checking)await dc.checking;if(discordAmbiguous(e)){dc.unknown=true;dc.unknownUntil=Date.now()+45000;dc.rollbackLocal=local;discordRemember(true)}const known=await discordRefresh();if(known&&!dc.session&&!dc.unknown)discordRestoreLocal(local);else if(!dc.session){dc.unknown=true;dc.rollbackLocal=local;discordRemember(true)}notice(e.message)}
 finally{discordRenderMenu()}
}
function discordJamMode(mode){return discordCommand('jam:mode',{mode})}
function discordJamDj(k){const m=dc.session?.jam?.members[k];if(m)discordCommand('jam:dj',{userId:m.userId,enabled:m.role!=='dj'})}
function discordJamSuggestion(k,action){const s=dc.session?.jam?.suggestions[k];if(s&&['vote','accept','reject'].includes(action))discordCommand('jam:'+action,{key:s.track.key})}
function discordSuggest(i){
 const track=discordMetadata(i)
 if(!track)return notice('Этот источник недоступен в Discord')
 discordCommand('jam:suggest',{track})
 if(pop.open&&mode!=='discordConnect')pop.close()
}
function discordNowHtml(){
 if(!dc.session?.permissions?.owner)return ''
 return '<section class="dcSession"><h3>Now Playing в Discord</h3>'+
 (!dcNowPlaying?'<button class="nav" onclick="discordLoadNow()">Выбрать текстовый канал</button>':
 '<small>'+(dcNowPlaying.enabled?'Карточка включена':'Карточка выключена')+'</small><select id="dcNowChannel" aria-label="Текстовый канал Discord">'+dcNowChannels.map((c,k)=>'<option value="'+k+'" '+(c.id===dcNowPlaying.channelId?'selected ':'')+(c.available===false?'disabled ':'')+'>'+esc(c.name||'Канал')+'</option>').join('')+'</select>'+
 '<button class="nav" onclick="discordConfigureNow()">Сохранить канал</button>'+(dcNowPlaying.enabled?'<button class="nav" onclick="discordConfigureNow(true)">Выключить карточку</button>':''))+'</section>'
}
async function discordLoadNow(){
 try{const {channels,config}=await discordApi('now-playing/channels');dcNowChannels=Array.isArray(channels)?channels:[];dcNowPlaying=config||{enabled:false};discordRenderMenu()}catch(e){notice(e.message)}
}
async function discordConfigureNow(off=false){
 const el=document.getElementById('dcNowChannel'),channel=dcNowChannels[Number(el?.value)]
 if(!off&&!channel?.id)return notice('Выберите текстовый канал')
 try{await discordApi('now-playing',off?{enabled:false}:{channelId:channel.id});await discordLoadNow()}catch(e){notice(e.message)}
}

// Operator-approved server media: metadata only. The server independently authorizes identifiers.
async function discordLoadLibrary(){
 if(dc.libraryLoading)return
 dc.libraryLoading=true;discordRenderMenu()
 try{
  const {tracks:items}=await discordApi('library')
  dc.library=(Array.isArray(items)?items:[]).slice(0,200).map(discordTrackMetadata).filter(Boolean)
  dc.libraryLoaded=true
  if(dc.libraryChoice&&!dc.library.some(t=>t.key===dc.libraryChoice.key))dc.libraryChoice=null
 }catch(e){dc.library=[];dc.libraryChoice=null;if(e.status===404)dc.libraryLoaded=true;else notice(e.message)}
 finally{dc.libraryLoading=false;discordRenderMenu()}
}
function discordLibraryPick(k){
 const track=dc.library[k]
 if(!track||dc.transition||dc.unknown)return
 if(dc.session)return discordCommand('play',{queue:[track],currentIndex:0,position:0,playing:true})
 dc.libraryChoice=track;discordRenderMenu();notice('Теперь выберите голосовой канал')
}
function discordLibraryHtml(){
 if(dc.libraryLoading)return '<p role="status">Загружаем серверную медиатеку…</p>'
 return '<h3>Серверная медиатека</h3><p>Разрешённые сервером записи. Воспроизведение только в Discord.</p>'+
 (dc.library.length?dc.library.map((t,k)=>'<button class="dcDevice" '+(dc.transition||dc.unknown?'disabled ':'')+'onclick="discordLibraryPick('+k+')">'+ic('music-2')+'<span>'+esc(t.name)+(t.artist?' · '+esc(t.artist):'')+(/^sc:\/[\w-]+\/[\w-]+$/u.test(t.key)?' · SoundCloud (серверная запись)':'')+'</span>'+(dc.libraryChoice?.key===t.key?ic('check'):'')+'</button>').join(''):'<p>Нет доступных серверных записей.</p>')+
 (dc.libraryChoice?'<p role="status">Выбрано: '+esc(dc.libraryChoice.name)+'. Укажите голосовой канал.</p><button class="nav" onclick="dc.libraryChoice=null;discordRenderMenu()">Отменить выбор</button>':'')+'<button class="nav" onclick="discordLoadLibrary()">Обновить серверную медиатеку</button>'
}
