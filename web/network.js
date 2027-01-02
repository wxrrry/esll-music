// Pair keys are capabilities. Remember a device only on explicit request.
const deviceKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const clientKey=deviceKey(),readers=new Map()
let connect=null,sharedList=null,jamChannel=null,jamEvents=[],jamVotes=new Set(),inbox=[],handOff=null
function netTrack(i){
 const item=toPublicTrack(tracks[i])
 if(!item)return null
 return {key:item.key,name:item.name,artist:item.artist,d:item.d}
}
function safeTrack(t){
 if(typeof t?.name!=='string'||typeof t.key!=='string'||!/^(sc|yt|ya|sp|au|dz|ap):[^\s<>"]{1,160}$/.test(t.key))return null
 return {key:t.key,name:t.name.slice(0,120),artist:String(t.artist||'').slice(0,120),d:Math.max(0,Math.min(86400,Number(t.d)||0))}
}
async function channel(key,body){
 const res=await fetch('/api/channel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,...body}),signal:AbortSignal.timeout(9000)})
 const r=await res.json()
 if(!res.ok)throw Error(r.error||'Нет подключения к сервису')
 return r
}
async function emitEvent(key,kind,data={}){
 try{
  await channel(key,{send:{kind,data,sender:clientKey,name:key===jamChannel&&typeof memberLabel==='function'?memberLabel():state.user,at:Date.now(),uid:deviceKey()}})
  return true
 }catch(e){notice(e.message||'Ошибка отправки');return false}
}
function cancelRead(key){
 const item=readers.get(key)
 if(item)clearTimeout(item.timer)
 readers.delete(key)
}
function watchChannel(key,accept,ms=1300){
 cancelRead(key)
 const item={cursor:'',seen:new Set()}
 readers.set(key,item)
 async function poll(){
  try{
   const r=await channel(key,{cursor:item.cursor})
   if(readers.get(key)!==item)return
   if(!r.ready&&item.online===true)notice('Связь прервалась. Переподключаемся…')
   item.online=r.ready
   item.cursor=r.cursor
   for(const event of r.events){
    if(!event?.data||typeof event.uid!=='string'||typeof event.sender!=='string'||!Number.isFinite(event.at)||item.seen.has(event.uid))continue
    item.seen.add(event.uid)
    if(item.seen.size>300)item.seen.delete(item.seen.values().next().value)
    accept(event)
   }
  }catch{if(item.online!==false)notice('Нет соединения с сервисом');item.online=false}
  if(readers.get(key)===item)item.timer=setTimeout(poll,item.online?ms:3300)
 }
 poll()
}
function qrImage(text){
 const qr=qrcode(0,'M');qr.addData(text);qr.make()
 return '<div class="studioQR">'+qr.createSvgTag({cellSize:4,margin:16,scalable:true})+'</div>'
}
function networkTrackTools(i){
 return (typeof feedbackHtml==='function'?feedbackHtml(i):'')+(netTrack(i)?'<button class="nav" onclick="pinTrack('+i+')">'+ic('bookmark')+'Закрепить в профиле</button>':'')+'<button class="nav" onclick="whyTrack('+i+')">'+ic('sparkles')+'Почему этот трек?</button>'+
 '<button class="nav" onclick="sendToFriend('+i+')">'+ic('send')+'Отправить другу</button>'+
 (typeof dc!=='undefined'&&dc.session?.jam?'<button class="nav" onclick="discordSuggest('+i+')">'+ic('list-plus')+'Предложить в Discord Jam</button>':partyState?'<button class="nav" onclick="jamAdd('+i+')">'+ic('list-plus')+'В очередь Jam</button>':'')+
 (sharedList?'<button class="nav" onclick="listAdd('+i+')">'+ic('users')+'В совместный плейлист</button>':'')
}
function currentPosition(){
 if(typeof discordRemoteActive==='function'&&dc.session)return discordPosition()
 return usingAudio()?Number(audio.currentTime)||0:Number(seek.value)*(tracks[id]?.d||0)/1000
}
const pairSize=8
function pairIds(){return upcomingQueue().filter(i=>tracks[i]?.source&&netTrack(i))}
function pairRevision(ids){
 const order=[id,...ids].join(',')
 if(connect&&connect.order!==order){connect.order=order;connect.rev=deviceKey()}
 return connect?.rev||''
}
function pairState(page=0){
 const current=netTrack(id)
 const all=pairIds(),rev=pairRevision(all)
 page=Math.max(0,Math.min(Math.floor(+page||0),Math.ceil(all.length/pairSize)-1))
 const ids=all.slice(page*pairSize,(page+1)*pairSize)
 const items=ids.map(netTrack).filter(Boolean)
 const presets={}
 for(const t of [current,...items])if(t){
  const k='track:'+t.key,s=state.trackPresets?.[k]
  if(s?.items[s.active])presets[k]=s.items[s.active]
 }
 return {device:deviceName(),current,items,presets,page,total:all.length,rev,sound:typeof soundSnapshot==='function'?soundSnapshot():null,playing:!!current&&isPlaying(),position:currentPosition(),volume:audio.volume,rate:audio.playbackRate}
}
function openConnect(){
 if(!connect){
  modal('ESLL Connect',studioBack()+'<div class="deviceSetup">'+(typeof dc!=='undefined'&&dc.enabled?'<button class="deviceAction dcConnectCta" type="button" onclick="openDiscordConnect()">'+ic('monitor')+'Discord Connect</button>':'')+deviceList()+'<h3>Управлять этим устройством</h3><p>Создайте ключ и введите его на втором устройстве.</p><button class="deviceAction dcConnectCta" type="button" onclick="beginConnect()">'+ic('key-round')+'Создать ключ</button><h3>Подключиться к другому устройству</h3><form class="pairForm" onsubmit="event.preventDefault();beginConnect(this.pair.value)"><input required name="pair" aria-label="Ключ устройства" placeholder="Ключ устройства" maxlength="32" autocomplete="off"><button type="submit" class="deviceAction">Подключить</button></form><p>Ключ даёт доступ к управлению, текущему треку, сетевой очереди и настройкам звука. Пару можно запомнить на доверенных устройствах. Локальные файлы остаются на устройстве.</p></div>','connectSetup')
  return
 }
 const code=connect.key.slice(5)
 modal('ESLL Connect',studioBack()+'<div class="deviceSetup dcPairSession">'+(connect.host?'<p>Источник · скопируйте ключ на второе устройство</p><button class="secretKey" onclick="navigator.clipboard.writeText(this.textContent).then(()=>notice(&quot;Ключ скопирован&quot;))">'+code+'</button>'+qrImage(code):'<div id="remoteNow"></div><p id="remoteClock"></p><div class="remoteKeys">'+btn('skip-back','Предыдущий','remoteCommand(&quot;prev&quot;)')+btn('play','Пауза или воспроизведение','remoteCommand(&quot;toggle&quot;)')+btn('skip-forward','Далее','remoteCommand(&quot;next&quot;)')+'</div><label>Громкость<input type="range" min="0" max="100" value="70" id="pairVolume" onchange="remoteCommand(&quot;volume&quot;,+this.value)"></label><label>Позиция<input type="range" id="pairSeek" min="0" max="1000" onchange="remoteCommand(&quot;seek&quot;,+this.value)"></label><label>Скорость <output id="pairRateLabel"></output><input type="range" min="0.8" max="2" step="0.05" id="pairRate" onchange="remoteCommand(&quot;speed&quot;,+this.value)"></label><button class="deviceAction" onclick="takePlayback()">Перенести сюда</button><button class="nav" onclick="copyPairSound()">Применить звук источника</button><div id="pairQueue"></div>')+
 '<p id="pairStatus">Ожидаем подключения…</p>'+deviceList()+'<button class="nav" onclick="rememberPair()">'+(connect.saved?'Забыть пару':'Запомнить пару здесь')+'</button><button class="deviceAction disconnect" onclick="endConnect()">Отключить</button></div>','connect')
 renderPair()
}
function rememberPair(){
 if(!connect)return
 try{
  if(connect.saved){localStorage.removeItem(libraryKey('esllPair'));localStorage[libraryKey('esllDevices')]=JSON.stringify(savedDevices().filter(x=>'pair-'+x.key!==connect.key))}
  else rememberDevice()
  connect.saved=!connect.saved
  openConnect()
  if(connect.saved)notice('Для автоподключения запомните пару на обоих устройствах')
 }catch{notice('Не удалось сохранить пару')}
}
function endConnect(unload=false){
 if(!unload&&connect){
  if(connect.saved)try{revokeDevice(connect.key)}catch{}
  if(connect.peer)emitEvent(connect.key,'bye')
 }
 handOff=null
 if(connect){cancelRead(connect.key);clearInterval(connect.timer);connect=null}
 if(mode==='connect')pop.close()
}
function beginConnect(code,restoreHost=false,saved=false){
 if(code&&!/^[a-f0-9]{32}$/.test(code.trim()))return notice('Проверьте ключ')
 endConnect()
 const key='pair-'+(code?.trim()||deviceKey())
 connect={host:!code||restoreHost,key,since:Date.now(),peer:'',snapshot:null,last:0,saved,page:0,lastSeen:Date.now()}
 watchChannel(key,receivePair,900)
 if(!connect.host)emitEvent(key,'hello',{device:deviceName()})
 connect.timer=setInterval(pairTick,5000)
 if(!saved)openConnect()
}
function pairTick(){
 const c=connect
 if(!c)return
 if(c.peer&&Date.now()-c.lastSeen>45000){healthEvent('pair');c.peer='';c.snapshot=null}
 if(c.host&&c.peer&&Date.now()-c.last>14000)broadcastPair()
 if(!c.host&&(!c.peer||Date.now()-c.lastSeen>18000)&&Date.now()-(c.hello||0)>5000){c.hello=Date.now();emitEvent(c.key,'hello',{device:deviceName()})}
 if(!c.host&&c.peer&&Date.now()-(c.ping||0)>15000){c.ping=Date.now();emitEvent(c.key,'ping')}
 renderPair()
}
function pairPosition(s){
 return Math.max(0,(+s.position||0)+(s.playing?Math.max(0,Date.now()-s.at)/1000*(+s.rate||1):0))
}
function broadcastPair(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 if(!connect?.host||!connect.peer)return
 connect.last=Date.now()
 emitEvent(connect.key,'snapshot',pairState(connect.page))
}
function renderPair(){
 const status=document.getElementById('pairStatus')
 if(!status||!connect)return
 const c=connect,s=c.snapshot
 status.textContent=readers.get(c.key)?.online===false?'Переподключение…':c.peer?'Подключено · '+(c.label||'Устройство'):'Ожидаем подключения…'
 if(!s||c.host)return
 document.getElementById('remoteNow').textContent=s.current?s.current.artist+' — '+s.current.name:'Выберите сетевой трек на источнике'
 const panel=document.getElementById('pairQueue')
 const signature=s.rev+'|'+s.page
 if(panel.dataset.rev!==signature){
  panel.dataset.rev=signature
  panel.innerHTML='<div class="qTools">'+(s.page?btn('chevron-left','Назад','remoteCommand(&quot;page&quot;,'+(s.page-1)+')'):'')+'<b>Очередь · '+s.total+'</b>'+((s.page+1)*pairSize<s.total?btn('chevron-right','Далее','remoteCommand(&quot;page&quot;,'+(s.page+1)+')'):'')+'</div>'+
   s.items.map((t,k)=>'<div class="pairRow"><button class="cut" onclick="pairEdit('+k+',&quot;play&quot;)">'+esc(t.name)+'<small>'+esc(t.artist)+'</small></button>'+[['arrow-up','Выше','up'],['arrow-down','Ниже','down'],['x','Убрать','remove']].map(([icon,title,op])=>btn(icon,title,'pairEdit('+k+',&quot;'+op+'&quot;)')).join('')+'</div>').join('')
  icons()
 }
 const position=pairPosition(s)
 document.getElementById('remoteClock').textContent=(s.playing?'Играет':'Пауза')+' · '+time(Math.min(position,s.current?.d||position))+' / '+time(s.current?.d||0)
 const volume=document.getElementById('pairVolume'),pos=document.getElementById('pairSeek')
 const rate=document.getElementById('pairRate')
 if(rate&&document.activeElement!==rate){rate.value=s.rate||1;document.getElementById('pairRateLabel').textContent=rate.value+'×'}
 if(document.activeElement!==volume)volume.value=100*s.volume
 if(document.activeElement!==pos)pos.value=1000*position/(s.current?.d||1)
}
function pairEdit(k,op){
 const s=connect?.snapshot
 if(s?.items[k])remoteCommand(op,{key:s.items[k].key,rev:s.rev})
}
function remoteCommand(op,value){
 if(!connect?.snapshot){notice('Сначала подключите источник');return Promise.resolve(false)}
 return emitEvent(connect.key,'command',{op,value,current:connect.snapshot.current?.key,rev:connect.snapshot.rev})
}
function receivePair(e){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 const c=connect,d=e.data
 if(!c||e.sender===clientKey||e.at<c.since-15000||Date.now()-e.at>90000||c.peer&&c.peer!==e.sender)return
 if(e.at>Date.now()+15000)return
 if(e.at<c.since&&c.saved&&!c.peer)return
 if(['hello','snapshot'].includes(e.kind)&&typeof d?.device==='string')c.label=d.device.slice(0,45)
 c.lastSeen=Date.now()
 if(c.peer&&e.kind==='bye'){if(c.saved)try{revokeDevice(c.key)}catch{};endConnect(true);notice('Устройство отключилось');return}
 if(c.host&&e.kind==='ping')return
 if(!c.host&&e.kind==='taken'&&c.peer&&d.key===c.taking){
  c.taking=null;changeSource(true);return
 }
 if(!c.host&&e.kind==='batch'&&c.peer&&c.pull?.rev===d.rev&&c.pull.page===d.page){
  c.pull.resolve(d);return
 }
 if(c.host&&e.kind==='hello'){c.peer=e.sender;broadcastPair()}
 else if(!c.host&&e.kind==='snapshot'){
  if(c.snapshot?.at>e.at)return
  c.peer=e.sender
  c.snapshot={...d,page:Math.max(0,Math.floor(+d.page||0)),total:Math.max(0,Math.floor(+d.total||0)),current:safeTrack(d.current),items:(Array.isArray(d.items)?d.items:[]).slice(0,12).map(safeTrack).filter(Boolean),at:e.at}
 }else if(c.host&&c.peer===e.sender&&e.kind==='command'&&Date.now()-e.at<15000){
  if(partyState&&!partyState.isHost)return
  if(d.op==='page'){c.page=Number(d.value)||0;broadcastPair();return}
  if(d.op==='batch'){
   const page=pairState(d.value?.page)
   if(d.value?.rev===page.rev)emitEvent(c.key,'batch',page)
   return
  }
  if(['play','remove','up','down'].includes(d.op)){
   const ids=pairIds(),k=ids.findIndex(i=>tracks[i].key===d.value?.key)
   if(k<0||pairRevision(ids)!==d.value.rev)return broadcastPair()
   if(d.op==='play')start(ids[k],queue,mix)
   else if(d.op==='remove')moveQueueTrack(ids[k],0)
   else{
    const to=ids[k+(d.op==='up'?-1:1)]
    if(to!==undefined)reorderQueueTrack(ids[k],to)
   }
  }
  if(['seek','toggle','next','prev','speed'].includes(d.op)&&d.current&&d.current!==tracks[id]?.key)return broadcastPair()
  if(d.op==='speed'&&Number.isFinite(d.value))setSpeed(Math.max(.8,Math.min(2,d.value)))
  if(d.op==='prev')step(-1)
  if(d.op==='next')step(1)
  if(d.op==='toggle')toggle()
  if(d.op==='take'&&tracks[id]?.key===d.value&&!partyState&&(!d.rev||pairRevision(pairIds())===d.rev)){
   if(isPlaying())toggle()
   emitEvent(c.key,'taken',{key:d.value});changeSource(false)
   return
  }
  if(d.op==='volume'&&Number.isFinite(d.value)){vol.value=Math.max(0,Math.min(100,d.value));vol.oninput()}
  if(d.op==='seek'&&Number.isFinite(d.value))jump(Math.max(0,Math.min(1000,d.value))*(tracks[id]?.d||0)/1000)
  setTimeout(broadcastPair,700)
 }
 renderPair()
}
function pairSound(a){
 if(!a||!Array.isArray(a.eqGains)||a.eqGains.length!==10)return null
 return {speed:clampSpeed(a.speed),preservesPitch:!!a.preservesPitch,reverb:clampReverb(a.reverb),pan:clampPan(a.pan),mode8d:!!a.mode8d,normalize:!!a.normalize,eqEnabled:!!a.eqEnabled,eqGains:a.eqGains.map(n=>Math.max(-12,Math.min(12,+n||0))),eqPreset:'custom',fxMode:Object.hasOwn(FX_MODES,a.fxMode)?a.fxMode:''}
}
function copyPairSound(){
 const sound=pairSound(connect?.snapshot?.sound)
 if(!sound)return notice('Настройки пока недоступны')
 Object.assign(state,sound);applySpeed();applyEq();save();notice('Звук синхронизирован')
}
async function takePlayback(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return notice('Сначала завершите перенос через Discord Connect')
 const s=connect?.snapshot
 if(!s?.current)return notice('Нет сетевого трека для переноса')
 if(Date.now()-s.at>65000)return notice('Данные устарели. Переподключите устройство.')
 if(partyState)return notice('Сначала выйдите из Jam')
 const c=connect
 if(c.busy)return
 c.busy=true
 const items=[],presets={}
 try{
  for(let page=0;page<Math.max(1,Math.ceil(s.total/pairSize));page++){
   const batch=page===s.page?s:await new Promise((resolve,reject)=>{
    const timer=setTimeout(reject,9000)
    c.pull={rev:s.rev,page,resolve:r=>{clearTimeout(timer);resolve(r)}}
    remoteCommand('batch',{page,rev:s.rev}).then(ok=>{if(!ok)reject()})
   })
   if(c!==connect||c.snapshot?.rev!==s.rev)throw Error()
   items.push(...batch.items.slice(0,pairSize).map(safeTrack).filter(Boolean))
   for(const [key,value] of Object.entries(batch.presets||{}))if(key.startsWith('track:'))presets[key]=value
  }
 }catch{return notice('Очередь изменилась или устройство недоступно. Повторите перенос.')}
 finally{c.pull=null;c.busy=false}
 const ids=friendTrackIds([s.current,...items])
 if(tracks[ids[0]]?.key!==s.current.key)return notice('Не удалось загрузить запись')
 for(const i of ids){
  const key='track:'+tracks[i].key,item=presets[key],a=item?.sound
  if(!a||!Array.isArray(a.eqGains)||a.eqGains.length!==10)continue
  const sound=pairSound(a)
  state.trackPresets??={}
  const items=state.trackPresets[key]?.items?.filter(p=>p.name!=='Connect')||[]
  items.push({name:'Connect',sound});state.trackPresets[key]={items,active:items.length-1}
 }
 const latest=c.snapshot
 pop.close()
 handOff={key:s.current.key,snapshot:latest,until:Date.now()+30000}
 if(id===ids[0]){Object.assign(state,fxDefaults||{});fxTrack=''}
 start(ids[0],ids);save()
}
function changeSource(host){
 if(!connect)return
 connect.host=host;connect.snapshot=null;connect.page=0
 if(connect.saved)try{rememberDevice()}catch{}
 if(host){
  broadcastPair()
 }
 if(pop.open&&mode==='connect')openConnect()
}
function networkPlaying(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 if(handOff){
  const h=handOff;handOff=null
  if(tracks[id]?.key===h.key&&Date.now()<h.until){
   jump(Math.min(pairPosition(h.snapshot),Math.max(0,(tracks[id].d||86400)-1)))
   const paired=connect
   if(!h.snapshot.playing&&isPlaying())toggle()
   if(paired){
    paired.taking=h.key
    remoteCommand('take',h.key)
    setTimeout(()=>{
     if(connect===paired&&paired.taking===h.key){
      paired.taking=null
      if(tracks[id]?.key===h.key&&isPlaying())toggle()
      notice('Источник не подтвердил перенос')
     }
    },10000)
   }
  }
 }
 if(connect?.host)broadcastPair()
}

function friendExtras(f){
 if(!f.accepted)return ''
 const mine=new Set(state.fav.map(i=>artistOf(tracks[i])).filter(Boolean))
 const theirs=new Set((f.favTracks||[]).map(artistOf).filter(Boolean))
 const common=[...mine].filter(a=>theirs.has(a)).length
 const match=mine.size&&theirs.size?Math.round(200*common/(mine.size+theirs.size))+'% совпадения по любимым артистам':'Для сравнения нужны любимые артисты'
 const active=Number(f.onlineUntil)>Date.now()
 return '<div class="compat"><span>'+(active?'● В сети':'Статус скрыт или не в сети')+'</span><b>'+match+'</b><button onclick="friendBlend()">Blend</button><button onclick="sendJamInvite()">Пригласить в Jam</button><button onclick="socialHub()">Сообщения</button></div>'
}
function linkedFriends(){return (accountData?.links||[]).filter(f=>f.accepted&&/^[a-f0-9]{12}$/i.test(f.code))}
async function sendToFriend(i){
 if(!accountData)await getAccount()
 const friends=linkedFriends()
 modal('Отправить трек','<p>'+esc(tracks[i].name)+'</p>'+(friends.length?friends.map(f=>'<button class="nav" data-to="'+esc(f.code)+'" onclick="deliverFriend(this.dataset.to,'+i+')">'+ic('send')+esc(f.name)+'</button>').join(''):'<p>Сначала добавьте друга в профиле.</p>'))
}
async function deliverFriend(to,i){
 const from=accountData?.profile?.code
 if(!from||!linkedFriends().some(f=>f.code===to))return
 const item=i>=0?netTrack(i):null
 if(i>=0&&!item)return notice('Можно отправить только сетевую запись')
 if(await emitEvent('mail-'+to.toLowerCase(),item?'track':'invite',{from,item,list:item?null:sharedList?.key})){
  pop.close();notice('Отправлено')
 }
}
function socialHub(){
 modal('Друзья','<div class="chips"><button onclick="profile();switchProfile(&quot;friends&quot;)">Все друзья</button><button onclick="collabSetup()">Совместные плейлисты</button></div><h3>Входящие</h3><div id="mailItems"></div><small>За последние 12 часов. Сверяйте отправителя, если сомневаетесь в приглашении.</small><h3>Активность</h3><div id="socialFeed">Обновляем…</div>','social')
 loadSocial()
}
async function loadSocial(){
 if(!accountData)await getAccount()
 const friends=linkedFriends(),code=accountData?.profile?.code
 if(mode!=='social'||!pop.open)return
 const feed=document.getElementById('socialFeed')
 feed.textContent=friends.length?'Загружаем карточки…':'Добавьте друзей, чтобы увидеть их музыку.'
 if(code){
  inbox=[]
  const key='mail-'+code.toLowerCase()
  watchChannel(key,e=>{
   const f=friends.find(x=>x.code===e.data.from)
   if(!f||Date.now()-e.at>43200000)return
   const item=safeTrack(e.data.item)
   const room=/^[A-Z0-9]{6}$/.test(e.data.room)?e.data.room:''
   if(!item&&!room&&!/^list-[a-f0-9]{32}$/.test(e.data.list))return
   inbox.unshift({item,room,list:e.data.list,name:f.name})
   renderMail()
  },4000)
  pop.addEventListener('close',()=>cancelRead(key),{once:true})
 }
 renderMail()
 const entries=[]
 for(let k=0;k<friends.length&&feed.isConnected;k+=4){
  await Promise.allSettled(friends.slice(k,k+4).map(async f=>{
   const res=await fetch('/api/friend/card?code='+encodeURIComponent(f.code),{signal:AbortSignal.timeout(9000)})
   const card=(await res.json()).card||{}
   entries.push({...f,onlineUntil:card.onlineUntil,at:Number(card.updatedAt)||0,track:safeTrack(card.nowPlaying),last:safeTrack(card.recentTracks?.[0])})
  }))
  feed.innerHTML=entries.sort((a,b)=>b.at-a.at).map(f=>{
   const active=Number(f.onlineUntil)>Date.now()
   const line=Date.now()-f.at<240000&&f.track?'Слушает '+f.track.name:f.last?'Недавно · '+f.last.name:active?'● В сети':'Нет свежих данных'
   return '<button class="nav" data-code="'+esc(f.code)+'" onclick="pop.close();openFriendProfile(this.dataset.code)">'+esc(f.name)+' · '+esc(line)+'</button>'
  }).join('')||'Не удалось загрузить активность'
 }
}
function renderMail(){
 const el=document.getElementById('mailItems')
 if(!el)return
 el.innerHTML=inbox.map((m,k)=>'<button class="nav" onclick="openMail('+k+')">'+esc(m.name)+' · '+(m.room?'Войти в Jam · '+m.room:m.item?esc(m.item.artist+' — '+m.item.name):'Совместный плейлист')+'</button>').join('')||'<p>Новых сообщений пока нет</p>'
}
function openMail(k){
 const m=inbox[k]
 if(!m)return
 if(m.room){if(partyState)return notice('Сначала выйдите из текущей комнаты');return joinParty(m.room)}
 if(m.item)options(registerFriendTrack(m.item))
 else joinShared(m.list)
}
function collabSetup(index){
 const history=studioRead('lists',[])
 modal('Совместные плейлисты','<p>Участники с ключом могут добавлять и удалять треки. Список хранится на устройстве. Сервер передаёт изменения за последние 12 часов.</p>'+
 '<button class="cta" onclick="newShared('+(Number.isInteger(index)?index:-1)+')">'+(Number.isInteger(index)?'Открыть доступ к копии':'Создать плейлист')+'</button>'+
 '<form class="accountForm" onsubmit="event.preventDefault();joinShared(this.code.value)"><input required name="code" placeholder="Ключ или код копии"><button>Открыть</button></form>'+
 history.map(l=>'<button class="nav" data-key="'+esc(l.key)+'" onclick="joinShared(this.dataset.key)">'+ic('list-music')+esc(l.name)+'</button>').join(''))
}
async function newShared(index){
 const key='list-'+deviceKey(),[name,...ids]=state.lists[index]||['Вместе']
 const items=(index>=0&&listMetaOf(name).rule?smartTracks(listMetaOf(name).rule):ids).map(netTrack).filter(Boolean)
 if(items.length>30)return notice('Для первого обмена выберите плейлист до 30 сетевых треков')
 if(await emitEvent(key,'create',{name,items}))joinShared(key)
}
function joinShared(key){
 if(key.includes('#playlist='))return openListCopy(key)
 if(!/^list-[a-f0-9]{32}$/.test(key))return notice('Проверьте ключ плейлиста')
 if(sharedList)cancelRead(sharedList.key)
 sharedList=studioRead(key,{name:'Вместе',key,items:[],seen:[]})
 watchChannel(key,applyListEvent,2600)
 showShared()
}
function applyListEvent(e){
 const s=sharedList
 if(!s||s.seen.includes(e.uid))return
 s.seen.push(e.uid);s.seen=s.seen.slice(-240)
 const d=e.data
 if(e.kind==='create'||e.kind==='snapshot'&&s.items.length===0){
  s.name=String(d.name||'Вместе').slice(0,60)
  s.items=(Array.isArray(d.items)?d.items:[]).slice(0,30).map(safeTrack).filter(Boolean)
 }else if(e.kind==='add'){
  const t=safeTrack(d.item)
  if(t&&!s.items.some(x=>x.key===t.key))s.items.push(t)
 }else if(e.kind==='remove')s.items=s.items.filter(x=>x.key!==d.key)
 studioStore(s.key,s)
 const saved=studioRead('lists',[]).filter(x=>x.key!==s.key)
 studioStore('lists',[{key:s.key,name:s.name},...saved].slice(0,30))
 if(pop.open&&mode==='shared')showShared()
}
function listAdd(i){
 const item=netTrack(i)
 if(sharedList&&item)emitEvent(sharedList.key,'add',{item}).then(ok=>{if(ok){notice('Отправлено в общий плейлист');pop.close()}})
}
async function inviteShared(to){
 const s=sharedList
 if(s.items.length>30)return notice('Слишком много записей для передачи одним сообщением')
 if(await emitEvent(s.key,'snapshot',{name:s.name,items:s.items}))deliverFriend(to,-1)
}
function showShared(){
 const s=sharedList,ids=friendTrackIds(s.items)
 modal(esc(s.name),'<button class="secretKey" onclick="navigator.clipboard.writeText(this.textContent).then(()=>notice(&quot;Ключ скопирован&quot;))">'+s.key+'</button><p>Добавляйте песни через меню трека. Здесь можно сохранить свою копию.</p><div class="chips">'+
 (ids.length?'<button onclick="pop.close();start('+ids[0]+',['+ids.join(',')+'])">Слушать</button><button onclick="state.lists.push([sharedList.name,'+ids.join(',')+']);save();pop.close();draw()">Сохранить</button>':'')+
 '<button onclick="cancelRead(sharedList.key);sharedList=null;pop.close()">Отключиться</button></div>'+
 ids.map(i=>'<div class="topEntry">'+art(i)+info(i)+btn('x','Удалить у всех','emitEvent(sharedList.key,&quot;remove&quot;,{key:tracks['+i+'].key})')+'</div>').join('')+
 '<h3>Пригласить друга</h3>'+linkedFriends().map(f=>'<button class="nav" data-code="'+esc(f.code)+'" onclick="inviteShared(this.dataset.code)">'+esc(f.name)+'</button>').join(''),'shared')
}

let hostPollBusy=false,lastMemberPoll=0
async function updateMembers(){
 if(hostPollBusy||!partyState?.isHost||Date.now()-lastMemberPoll<4000)return
 lastMemberPoll=Date.now();hostPollBusy=true
 const code=partyState.code
 try{
  const res=await fetch('/api/party?code='+encodeURIComponent(code),{cache:'no-store',signal:AbortSignal.timeout(6000)})
  const {room}=await res.json()
  if(!partyState?.isHost||code!==partyState.code||!room||JSON.stringify(room.members)===JSON.stringify(partyState.members))return
  partyState.members=room.members;partyState.size=room.size
  if(pop.open&&mode==='party'&&!pop.querySelector('input:focus'))openParty()
 }catch{}finally{hostPollBusy=false}
}
let jamSince=0,jamQueue=[],jamSearchResults=[],jamSearchBusy=false,jamSearchError='',lastVoteKey='',lastPairKey=''
let jamControlSince=0,lastJamCommand=0
function allowJamControl(){
 if(!partyState?.isHost)return
 jamControlSince=jamControlSince?0:Date.now()
 openParty()
}
function jamReaction(text){
 if(!['🔥','❤️','👏'].includes(text)||document.hidden||state.still||matchMedia('(prefers-reduced-motion: reduce)').matches)return
 const surface=pop.open?pop:document.querySelector('.sleeve')||document.getElementById('song')
 if(!surface||surface.querySelectorAll('.jamSpark').length>=4)return
 const emoji=document.createElement('span')
 emoji.className='jamSpark';emoji.textContent=text;emoji.setAttribute('aria-hidden','true')
 surface.append(emoji);setTimeout(()=>emoji.remove(),1600)
}
let jamHistory=[],jamDj='',jamChoices=new Map(),jamReady=new Map()
function watchJam(){
 const key=partyState?'jam-'+partyState.code:null
 if(!partyState?.isHost){jamControlSince=0;jamDj=''}
 if(key===jamChannel)return
 if(jamChannel)cancelRead(jamChannel)
 jamHistory=[];jamDj='';jamChoices.clear();jamReady.clear()
 jamControlSince=0;lastJamCommand=0;jamChannel=key;jamEvents=[];jamVotes.clear();jamQueue=[];jamSearchResults=[];jamSearchError='';jamSince=Date.now()-4000
 if(key)watchChannel(key,onJamEvent,1050)
}
function onJamEvent(e){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 if(!partyState||Date.now()-e.at>7200000||e.at>Date.now()+60000)return
 const d=e.data,name=String(e.name||'Участник').slice(0,32)
 const current=partyState.track?.key||tracks[id]?.key
 if(e.kind==='ready'&&d.key===current&&partyState.members?.includes(name)&&Date.now()-e.at<8000){jamReady.set(name,d.key);return}
 if(e.kind==='choose'&&e.at>=jamSince&&partyState.members?.includes(name)&&jamQueue.some(x=>x.item.key===d.key)){
  jamChoices.set(name,d.key)
  const votes=k=>[...jamChoices.values()].filter(key=>key===k).length
  jamQueue.sort((a,b)=>votes(b.item.key)-votes(a.item.key))
  if(partyState.isHost){
   const next=jamQueue.map(x=>registerFriendTrack(x.item)).filter(i=>i>=0&&i!==id)
   queue=queue.filter(n=>!next.includes(n))
   queue.splice(queue.indexOf(id)+1,0,...next);syncQueueState()
  }
  renderJamPanel();return
 }
 if(e.kind==='control'){
  if(!partyState.isHost||!partyState.members?.includes(name)||(!jamControlSince&&name!==jamDj)||e.at<jamControlSince||Date.now()-e.at>5000||e.at>Date.now()+500||e.at-lastJamCommand<900||d.key!==current||!current)return
  lastJamCommand=e.at
  if(d.action==='toggle')toggle()
  else if(d.action==='next')step(1)
  else if(d.action==='prev')step(-1)
  return
 }
 if(e.kind==='message'||e.kind==='reaction'){
  if(e.kind==='reaction'&&Date.now()-e.at<3500)jamReaction(d.text)
  jamEvents.push({name,text:String(d.text||'').slice(0,240)})
  jamEvents=jamEvents.slice(-35)
 }else if(e.kind==='queue'){
  const item=safeTrack(d.item)
  if(item&&!jamQueue.some(x=>x.item.key===item.key)){
   jamQueue.push({item,name})
   if(e.at>=jamSince&&partyState.isHost){
    const i=registerFriendTrack(item)
    if(i!==id){
     const upcoming=jamQueue.map(x=>registerFriendTrack(x.item)).filter(n=>n!==id)
     queue=queue.filter(n=>!upcoming.includes(n))
     if(id<0)start(i,upcoming)
     else{queue.splice(queue.indexOf(id)+1,0,...upcoming);syncQueueState()}
    }
   }
  }
 }else if(e.kind==='played'){
  jamQueue=jamQueue.filter(x=>x.item.key!==d.key)
  for(const [member,v] of jamChoices)if(v===d.key)jamChoices.delete(member)
 }else if(e.kind==='vote'&&d.key===current&&e.at>=jamSince&&d.round===partyState.seekId){
  jamVotes.add(e.sender)
  if(partyState.isHost&&jamVotes.size>Math.max(partyState.size||1,partyState.members?.length||1)/2){
   jamVotes.clear();step(1)
  }
 }
 renderJamPanel()
}
function renderJamPanel(){
 const box=document.getElementById('jamActivity')
 if(!box||!partyState)return
 const qHtml=jamQueue.length
  ?'<div class="jamQueueHead"><b>Общая очередь Jam</b><small>'+jamQueue.length+'</small></div>'+
   jamQueue.map(({item,name})=>'<div class="topEntry jamQueueItem"><button title="Голос за следующий трек" data-key="'+esc(item.key)+'" onclick="emitEvent(jamChannel,&quot;choose&quot;,{key:this.dataset.key})">'+esc(name.slice(0,1))+' ↑ '+[...jamChoices.values()].filter(k=>k===item.key).length+'</button>'+'<div class="cut"><b>'+esc(item.name)+'</b><small>'+esc(item.artist||'')+(item.artist?' · ':'')+'от '+esc(name)+'</small></div>'+(partyState.isHost?'<button class="jamRemoveBtn" type="button" title="Убрать из очереди Jam" data-key="'+esc(item.key)+'" onclick="jamRemove(this.dataset.key)">×</button>':'')+'</div>').join('')
  :'<div class="jamQueueHead"><b>Общая очередь Jam</b><small>0</small></div><small class="jamQueueEmpty">Очередь пуста — найдите трек ниже или добавьте из меню трека.</small>'
 box.innerHTML='<small>За пропуск · '+jamVotes.size+' / '+(Math.floor((partyState.size||1)/2)+1)+'</small>'+qHtml+
 '<div class="jamChat">'+jamEvents.map(e=>'<p><b>'+esc(e.name)+'</b> '+esc(e.text)+'</p>').join('')+'</div>'
 const log=box.querySelector('.jamChat');if(log)log.scrollTop=log.scrollHeight
 icons()
}
function renderJamSearchResults(){
 const box=document.getElementById('jamSearchResults')
 if(!box)return
 if(jamSearchBusy){box.innerHTML='<small class="jamQueueEmpty">Ищем треки…</small>';return}
 if(jamSearchError){box.innerHTML='<small class="jamQueueEmpty">'+esc(jamSearchError)+'</small>';return}
 if(!jamSearchResults.length){box.innerHTML='';return}
 box.innerHTML=jamSearchResults.map((t,idx)=>'<div class="topEntry jamSearchRow">'+ic('music')+'<div class="cut"><b>'+esc(t.name)+'</b><small>'+esc(t.artist||'')+(t.d?' · '+time(t.d):'')+'</small></div><button type="button" onclick="jamAddSearch('+idx+')">+ В Jam</button></div>').join('')
 icons()
}
async function jamQuickSearch(raw){
 const q=String(raw||'').trim()
 if(q.length<2||!jamChannel)return
 jamSearchBusy=true;jamSearchError='';jamSearchResults=[]
 renderJamSearchResults()
 try{
  const res=await fetch('/api/search?q='+encodeURIComponent(q),{cache:'no-store',signal:AbortSignal.timeout(10000)})
  const data=await res.json()
  if(!res.ok)throw Error(data?.error||'Поиск недоступен')
  jamSearchResults=(Array.isArray(data?.items)?data.items:[]).map(safeTrack).filter(Boolean).slice(0,6)
  if(!jamSearchResults.length)jamSearchError='Ничего не найдено'
 }catch(e){jamSearchError=e.message||'Ошибка поиска'}
 finally{jamSearchBusy=false;renderJamSearchResults()}
}
async function jamAddItem(item,closePop=false){
 if(typeof dc!=='undefined'&&dc.session?.jam){const track=safeTrack(item);return track?discordCommand('jam:suggest',{track}):false}
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return false
 const clean=safeTrack(item)
 if(!clean||!jamChannel)return false
 if(jamQueue.some(x=>x.item.key===clean.key)){notice('Трек уже в очереди Jam');return false}
 const ok=await emitEvent(jamChannel,'queue',{item:clean})
 if(ok){
  if(!jamQueue.some(x=>x.item.key===clean.key)){
   jamQueue.push({item:clean,name:String(state.user||'Вы').slice(0,32)})
   if(partyState?.isHost){
    const i=registerFriendTrack(clean)
    if(i!==id){
     const upcoming=jamQueue.map(x=>registerFriendTrack(x.item)).filter(n=>n!==id)
     queue=queue.filter(n=>!upcoming.includes(n))
     if(id<0)start(i,upcoming)
     else{queue.splice(queue.indexOf(id)+1,0,...upcoming);syncQueueState()}
    }
   }
  }
  renderJamPanel()
  if(closePop)pop.close()
  notice('Добавлено в очередь Jam')
 }
 return ok
}
function jamAddSearch(idx){
 const item=jamSearchResults[idx]
 if(item)jamAddItem(item,false)
}
function jamAddCurrent(){
 const item=netTrack(id)
 if(!item)return notice('Сначала включите онлайн-трек')
 jamAddItem(item,false)
}
function jamAdd(i){
 const item=netTrack(i)
 if(!item||!jamChannel)return
 jamAddItem(item,mode!=='party')
}
function jamRemove(key){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 if(!partyState?.isHost||!jamChannel||!key)return
 if(!jamQueue.some(x=>x.item.key===key))return
 jamQueue=jamQueue.filter(x=>x.item.key!==key)
 const pos=queue.findIndex((i,k)=>k>queue.indexOf(id)&&tracks[i]?.key===key)
 if(pos>=0){queue.splice(pos,1);originalOrder=originalOrder.filter(i=>tracks[i]?.key!==key);syncQueueState()}
 renderJamPanel()
 emitEvent(jamChannel,'played',{key})
}
function jamPanel(){
 const members=partyState.members||[]
 const canAddCurrent=!!netTrack(id)
 const controls=partyState.isHost?'<button class="deviceAction" onclick="allowJamControl()">'+(jamControlSince?'Отключить управление для гостей':'Разрешить гостям паузу и переключение')+'</button>':
 '<details><summary>Управление с разрешения ведущего</summary><div class="chips">'+[['prev','Назад'],['toggle','Пауза / играть'],['next','Далее']].map(([op,title])=>'<button data-op="'+op+'" onclick="emitEvent(jamChannel,&quot;control&quot;,{action:this.dataset.op,key:partyState.track?.key})">'+title+'</button>').join('')+'</div></details>'
 const roles=partyState.isHost?'<label>Диджей <select class="jamRoles" onchange="jamDj=this.value"><option value="">Только ведущий</option>'+members.filter(m=>m!==partyState.host).map(m=>'<option value="'+esc(m)+'" '+(m===jamDj?'selected':'')+'>'+esc(m)+'</option>').join('')+'</select></label>':''
 return roles+'<div class="chips"><button onclick="jamReplay()">История Jam</button>'+(partyState.isHost?'<button onclick="jamStation()">Общая Волна</button>':'')+'</div><small id="jamTiming">'+jamTimingLabel()+'</small>'+controls+'<div class="chips"><button onclick="showJamQR()">QR-код</button><button onclick="emitEvent(jamChannel,&quot;vote&quot;,{key:partyState.track?.key||tracks[id]?.key,round:partyState.seekId})">Пропустить</button>'+
 (canAddCurrent?'<button onclick="jamAddCurrent()">+ Текущий трек</button>':'')+
 ['🔥','❤️','👏'].map(v=>'<button onclick="emitEvent(jamChannel,&quot;reaction&quot;,{text:this.textContent})">'+v+'</button>').join('')+'</div>'+
 '<div id="jamActivity"></div>'+
 '<form class="accountForm jamSearchForm" onsubmit="event.preventDefault();jamQuickSearch(this.q.value)"><input autocomplete="off" name="q" maxlength="120" placeholder="Найти и добавить трек в Jam"><button>Найти</button></form>'+
 '<div id="jamSearchResults"></div>'+
 '<form class="accountForm" onsubmit="event.preventDefault();emitEvent(jamChannel,&quot;message&quot;,{text:this.msg.value});this.reset()"><input autocomplete="off" name="msg" required maxlength="240" placeholder="Написать в Jam"><button>Отправить</button></form><small>Общая очередь синхронизируется между всеми участниками комнаты через music.esllstudio.ru.</small>'+
 (partyState.isHost?'<div class="chips">'+members.filter(m=>m!==partyState.host).map(m=>'<button data-user="'+esc(m)+'" onclick="transferJam(this.dataset.user)">Передать · '+esc(m)+'</button>').join('')+'</div>':'')
}
function showJamQR(){
 modal('Присоединиться к Jam',qrImage(buildPartyShareLink(partyState.code))+'<h3>'+esc(partyState.code)+'</h3><button class="nav" onclick="openParty()">Вернуться</button>')
}
async function transferJam(name){
 if(!partyState?.isHost||partySyncBusy)return notice('Дождитесь синхронизации')
 if(!partyState.members.includes(name)||name===partyState.host)return
 await syncPartyHost(name)
 if(partyState&&!partyState.isHost){startPartyLoop();openParty();notice('Управление передано')}
}
function restoreDevice(){
 if(connect)return
 try{
  const saved=JSON.parse(localStorage[libraryKey('esllPair')]||'null')
  if(saved&&/^[a-f0-9]{32}$/.test(saved.key))beginConnect(saved.key,!!saved.host,true)
 }catch{}
}
function installNetwork(){
 setInterval(()=>{
  if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
  watchJam()
  const timing=document.getElementById('jamTiming')
  if(timing&&partyState)timing.textContent=jamTimingLabel()
  updateMembers()
  if(partyState){
   const key=tracks[id]?.key
   const current=partyState.track?.key===key?netTrack(id):safeTrack(partyState.track)
   if(current&&partyState.playing&&jamHistory.at(-1)?.key!==current.key){jamHistory.push(current);jamHistory=jamHistory.slice(-150)}
   const round=key+':'+partyState.seekId
   if(lastVoteKey!==round){
    lastVoteKey=round;jamVotes.clear()
    if(partyState.isHost&&jamQueue.some(x=>x.item.key===key)){
     jamQueue=jamQueue.filter(x=>x.item.key!==key)
     emitEvent(jamChannel,'played',{key})
    }
    renderJamPanel()
   }
  }
  if(connect?.host&&connect.peer){
   const next=[id,isPlaying(),queue.join(','),JSON.stringify(soundSnapshot()),audio.volume.toFixed(2),state.speed].join(':')
   if(lastPairKey!==next&&!isCrossfading()&&Date.now()-connect.last>1000){lastPairKey=next;broadcastPair()}
  }
  if(state.onlineStatus&&!document.hidden&&Date.now()-lastCardPublishAt>115000&&accountData?.profile)publishMyProfileCard()
 },1000)
 window.addEventListener('pagehide',()=>{for(const key of readers.keys())cancelRead(key);endConnect(true)})
}

async function sendJamInvite(){
 const to=activeFriend?.code,from=accountData?.profile?.code
 if(!from||!linkedFriends().some(f=>f.code===to))return
 if(!partyState)await createParty()
 if(partyState&&await emitEvent('mail-'+to.toLowerCase(),'room',{from,room:partyState.code}))notice('Приглашение отправлено')
}
function jamReplay(){
 showCollection('Jam · '+partyState.code,friendTrackIds(jamHistory),'История текущей комнаты. Повторы объединены.')
}
function jamStation(){
 if(!partyState?.isHost)return
 const seeds=friendTrackIds([...jamQueue.map(x=>x.item),...jamHistory.slice(-10).reverse()])
 if(seeds.length){pop.close();station(seeds)}
 else notice('Сначала предложите песни в общую очередь')
}
function deviceName(){
 if(typeof navigator==='undefined')return 'Плеер'
 return (typeof isTelegramApp==='function'&&isTelegramApp()?'Telegram · ':'')+(/Android/.test(navigator.userAgent)?'Android':/iPhone|iPad/.test(navigator.userAgent)?'iOS':/Windows/.test(navigator.userAgent)?'Windows':'Браузер')
}
function savedDevices(){
 try{return JSON.parse(localStorage[libraryKey('esllDevices')]||'[]').filter(x=>/^[a-f0-9]{32}$/.test(x.key))}catch{return []}
}
function deviceList(){
 const entries=savedDevices()
 return entries.length?'<h3>Доверенные устройства</h3>'+entries.map((x,k)=>'<div class="chips"><button onclick="selectDevice('+k+')">'+esc(x.label)+' · '+(x.host?'Источник':'Пульт')+'</button><button onclick="forgetDevice('+k+')">Забыть</button></div>').join(''):''
}
function selectDevice(k){
 const d=savedDevices()[k]
 if(!d)return
 endConnect(true)
 localStorage[libraryKey('esllPair')]=JSON.stringify(d)
 beginConnect(d.key,d.host,true);openConnect()
}
function revokeDevice(key){
 localStorage.removeItem(libraryKey('esllPair'))
 localStorage[libraryKey('esllDevices')]=JSON.stringify(savedDevices().filter(x=>'pair-'+x.key!==key))
}
function forgetDevice(k){
 const devices=savedDevices(),d=devices[k]
 if(!d)return
 if(connect?.key==='pair-'+d.key)endConnect()
 else emitEvent('pair-'+d.key,'bye')
 if(JSON.parse(localStorage[libraryKey('esllPair')]||'null')?.key===d.key)localStorage.removeItem(libraryKey('esllPair'))
 localStorage[libraryKey('esllDevices')]=JSON.stringify(devices.filter(v=>v.key!==d.key))
 openConnect()
}
function rememberDevice(){
 const key=connect.key.slice(5)
 const entry={key,host:connect.host,label:connect.label||'Устройство '+(savedDevices().length+1)}
 localStorage[libraryKey('esllDevices')]=JSON.stringify([entry,...savedDevices().filter(x=>x.key!==key)].slice(0,12))
 localStorage[libraryKey('esllPair')]=JSON.stringify(entry)
}
