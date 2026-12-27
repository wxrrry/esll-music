// Invitations are capabilities. Connect is opt-in and lasts only until reload.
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
  await channel(key,{send:{kind,data,sender:clientKey,name:state.user,at:Date.now(),uid:deviceKey()}})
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
 return '<button class="nav" onclick="whyTrack('+i+')">'+ic('sparkles')+'Почему этот трек?</button>'+
 '<button class="nav" onclick="sendToFriend('+i+')">'+ic('send')+'Отправить другу</button>'+
 (partyState?'<button class="nav" onclick="jamAdd('+i+')">'+ic('list-plus')+'В очередь Jam</button>':'')+
 (sharedList?'<button class="nav" onclick="listAdd('+i+')">'+ic('users')+'В совместный плейлист</button>':'')
}
function currentPosition(){
 return usingAudio()?Number(audio.currentTime)||0:Number(seek.value)*(tracks[id]?.d||0)/1000
}
function pairState(){
 const current=netTrack(id)
 const ids=upcomingQueue().slice(0,12)
 const items=ids.map(netTrack).filter(Boolean)
 const presets={}
 for(const t of [current,...items])if(t){
  const k='track:'+t.key,s=state.trackPresets?.[k]
  if(s?.items[s.active])presets[k]=s.items[s.active]
 }
 return {current,items,presets,playing:!!current&&isPlaying(),position:currentPosition(),volume:audio.volume,rate:audio.playbackRate}
}
function openConnect(){
 if(!connect){
  modal('ESLL Connect',studioBack()+'<div class="deviceSetup"><h3>Управлять этим устройством</h3><p>Создайте ключ и введите его на втором устройстве.</p><button class="deviceAction" type="button" onclick="beginConnect()">'+ic('key-round')+'Создать ключ</button><h3>Подключиться к другому устройству</h3><form class="pairForm" onsubmit="event.preventDefault();beginConnect(this.pair.value)"><input required name="pair" aria-label="Ключ устройства" placeholder="Ключ устройства" maxlength="32" autocomplete="off"><button type="submit" class="deviceAction">Подключить</button></form><p>Ключ даёт доступ к управлению, текущему треку, 12 следующим записям и активным пресетам до отключения или перезапуска. Локальные файлы остаются на устройстве.</p></div>','connectSetup')
  return
 }
 const code=connect.key.slice(5)
 modal('ESLL Connect',studioBack()+'<div class="deviceSetup">'+(connect.host?'<p>Источник · скопируйте ключ на второе устройство</p><button class="secretKey" onclick="navigator.clipboard.writeText(this.textContent).then(()=>notice(&quot;Ключ скопирован&quot;))">'+code+'</button>'+qrImage(code):'<div id="remoteNow"></div><div class="remoteKeys">'+btn('skip-back','Предыдущий','remoteCommand(&quot;prev&quot;)')+btn('play','Пауза или воспроизведение','remoteCommand(&quot;toggle&quot;)')+btn('skip-forward','Далее','remoteCommand(&quot;next&quot;)')+'</div><label>Громкость<input type="range" min="0" max="100" value="70" id="pairVolume" onchange="remoteCommand(&quot;volume&quot;,+this.value)"></label><label>Позиция<input type="range" id="pairSeek" min="0" max="1000" onchange="remoteCommand(&quot;seek&quot;,+this.value)"></label><button class="deviceAction" onclick="takePlayback()">Перенести сюда</button><div id="pairQueue"></div>')+
 '<p id="pairStatus">Ожидаем подключения…</p><button class="deviceAction disconnect" onclick="endConnect()">Отключить</button></div>','connect')
 renderPair()
}
function endConnect(){
 if(connect){cancelRead(connect.key);clearInterval(connect.timer);connect=null}
 if(mode==='connect')pop.close()
}
function beginConnect(code){
 if(code&&!/^[a-f0-9]{32}$/.test(code.trim()))return notice('Проверьте ключ')
 endConnect()
 const key='pair-'+(code?.trim()||deviceKey())
 connect={host:!code,key,since:Date.now(),peer:'',snapshot:null,last:0}
 watchChannel(key,receivePair,900)
 if(code)emitEvent(key,'hello')
 else connect.timer=setInterval(()=>{if(connect?.peer&&isPlaying()&&Date.now()-connect.last>29000)broadcastPair()},5000)
 openConnect()
}
function broadcastPair(){
 if(!connect?.host||!connect.peer)return
 connect.last=Date.now()
 emitEvent(connect.key,'snapshot',pairState())
}
function renderPair(){
 const status=document.getElementById('pairStatus')
 if(!status||!connect)return
 const c=connect,s=c.snapshot
 status.textContent=c.peer?'Подключено':readers.get(c.key)?.online===false?'Переподключение…':'Ожидаем подключения…'
 if(!s||c.host)return
 document.getElementById('remoteNow').textContent=s.current?s.current.artist+' — '+s.current.name:'Выберите сетевой трек на источнике'
 document.getElementById('pairQueue').innerHTML=s.items.map(t=>'<p>'+esc(t.artist)+' · '+esc(t.name)+'</p>').join('')
 const volume=document.getElementById('pairVolume'),pos=document.getElementById('pairSeek')
 if(document.activeElement!==volume)volume.value=100*s.volume
 if(document.activeElement!==pos)pos.value=1000*s.position/(s.current?.d||1)
}
function remoteCommand(op,value){
 if(!connect?.snapshot){notice('Сначала подключите источник');return Promise.resolve(false)}
 return emitEvent(connect.key,'command',{op,value})
}
function receivePair(e){
 const c=connect,d=e.data
 if(!c||e.sender===clientKey||e.at<c.since-15000||Date.now()-e.at>90000||c.peer&&c.peer!==e.sender)return
 if(c.host&&e.kind==='hello'){c.peer=e.sender;broadcastPair()}
 else if(!c.host&&e.kind==='snapshot'){
  c.peer=e.sender
  c.snapshot={...d,current:safeTrack(d.current),items:(Array.isArray(d.items)?d.items:[]).slice(0,12).map(safeTrack).filter(Boolean),at:e.at}
 }else if(c.host&&c.peer===e.sender&&e.kind==='command'&&Date.now()-e.at<15000){
  if(partyState&&!partyState.isHost)return
  if(d.op==='prev')step(-1)
  if(d.op==='next')step(1)
  if(d.op==='toggle')toggle()
  if(d.op==='take'&&tracks[id]?.key===d.value){
   if(isPlaying())toggle()
   changeSource(false)
   return
  }
  if(d.op==='volume'&&Number.isFinite(d.value)){vol.value=Math.max(0,Math.min(100,d.value));vol.oninput()}
  if(d.op==='seek'&&Number.isFinite(d.value))jump(Math.max(0,Math.min(1000,d.value))*(tracks[id]?.d||0)/1000)
  setTimeout(broadcastPair,700)
 }
 renderPair()
}
function takePlayback(){
 const s=connect?.snapshot
 if(!s?.current)return notice('Нет сетевого трека для переноса')
 if(Date.now()-s.at>65000)return notice('Данные устарели. Переподключите устройство.')
 if(partyState)return notice('Сначала выйдите из Jam')
 const ids=friendTrackIds([s.current,...s.items])
 for(const i of ids){
  const key='track:'+tracks[i].key,item=s.presets?.[key],a=item?.sound
  if(!a||!Array.isArray(a.eqGains)||a.eqGains.length!==10)continue
  const sound={speed:clampSpeed(a.speed),preservesPitch:!!a.preservesPitch,reverb:clampReverb(a.reverb),pan:clampPan(a.pan),mode8d:!!a.mode8d,normalize:!!a.normalize,eqEnabled:!!a.eqEnabled,eqGains:a.eqGains.map(n=>Math.max(-12,Math.min(12,+n||0))),eqPreset:'custom',fxMode:Object.hasOwn(FX_MODES,a.fxMode)?a.fxMode:''}
  state.trackPresets??={}
  const items=state.trackPresets[key]?.items?.filter(p=>p.name!=='Connect')||[]
  items.push({name:'Connect',sound});state.trackPresets[key]={items,active:items.length-1}
 }
 const at=(+s.position||0)+(s.playing?Math.max(0,Date.now()-s.at)/1000*(+s.rate||1):0)
 pop.close()
 handOff={key:s.current.key,at,until:Date.now()+30000}
 if(id===ids[0]){Object.assign(state,fxDefaults||{});fxTrack=''}
 start(ids[0],ids);save()
}
function changeSource(host){
 if(!connect)return
 clearInterval(connect.timer)
 connect.host=host;connect.snapshot=null
 if(host){
  broadcastPair()
  connect.timer=setInterval(()=>{if(connect?.peer&&isPlaying()&&Date.now()-connect.last>29000)broadcastPair()},5000)
 }
 if(pop.open&&mode==='connect')openConnect()
}
function networkPlaying(){
 if(handOff){
  const h=handOff;handOff=null
  if(tracks[id]?.key===h.key&&Date.now()<h.until){
   jump(Math.min(h.at,Math.max(0,(tracks[id].d||86400)-1)))
   const paired=connect
   if(paired)remoteCommand('take',h.key).then(ok=>{if(ok&&paired===connect)changeSource(true)})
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
 return '<div class="compat"><span>'+(active?'● В сети':'Статус скрыт или не в сети')+'</span><b>'+match+'</b><button onclick="socialHub()">Сообщения</button></div>'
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
   if(!item&&!/^list-[a-f0-9]{32}$/.test(e.data.list))return
   inbox.unshift({item,list:e.data.list,name:f.name})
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
 el.innerHTML=inbox.map((m,k)=>'<button class="nav" onclick="openMail('+k+')">'+esc(m.name)+' · '+(m.item?esc(m.item.artist+' — '+m.item.name):'Совместный плейлист')+'</button>').join('')||'<p>Новых сообщений пока нет</p>'
}
function openMail(k){
 const m=inbox[k]
 if(!m)return
 if(m.item)options(registerFriendTrack(m.item))
 else joinShared(m.list)
}
function collabSetup(index){
 const history=studioRead('lists',[])
 modal('Совместные плейлисты','<p>Участники с ключом могут добавлять и удалять треки. Список хранится на устройстве. Сервер передаёт изменения за последние 12 часов.</p>'+
 '<button class="cta" onclick="newShared('+(Number.isInteger(index)?index:-1)+')">'+(Number.isInteger(index)?'Открыть доступ к копии':'Создать плейлист')+'</button>'+
 '<form class="accountForm" onsubmit="event.preventDefault();joinShared(this.code.value)"><input required name="code" placeholder="Ключ плейлиста"><button>Открыть</button></form>'+
 history.map(l=>'<button class="nav" data-key="'+esc(l.key)+'" onclick="joinShared(this.dataset.key)">'+ic('list-music')+esc(l.name)+'</button>').join(''))
}
async function newShared(index){
 const key='list-'+deviceKey(),[name,...ids]=state.lists[index]||['Вместе']
 const items=ids.map(netTrack).filter(Boolean)
 if(items.length>30)return notice('Для первого обмена выберите плейлист до 30 сетевых треков')
 if(await emitEvent(key,'create',{name,items}))joinShared(key)
}
function joinShared(key){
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
  if(pop.open&&mode==='party'&&document.activeElement?.name!=='msg')openParty()
 }catch{}finally{hostPollBusy=false}
}
let jamSince=0,jamQueue=[],lastVoteKey='',lastPairKey=''
function watchJam(){
 const key=partyState?'jam-'+partyState.code:null
 if(key===jamChannel)return
 if(jamChannel)cancelRead(jamChannel)
 jamChannel=key;jamEvents=[];jamVotes.clear();jamQueue=[];jamSince=Date.now()-4000
 if(key)watchChannel(key,onJamEvent,1050)
}
function onJamEvent(e){
 if(!partyState||Date.now()-e.at>7200000||e.at>Date.now()+60000)return
 const d=e.data,name=String(e.name||'Участник').slice(0,32)
 const current=partyState.track?.key||tracks[id]?.key
 if(e.kind==='message'||e.kind==='reaction'){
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
 box.innerHTML='<small>За пропуск · '+jamVotes.size+' / '+(Math.floor((partyState.size||1)/2)+1)+'</small>'+
 jamQueue.map(({item,name})=>'<div class="topEntry">'+ic('music')+'<b>'+esc(item.name)+'</b><small>'+esc(name)+'</small></div>').join('')+
 '<div class="jamChat">'+jamEvents.map(e=>'<p><b>'+esc(e.name)+'</b> '+esc(e.text)+'</p>').join('')+'</div>'
 const log=box.querySelector('.jamChat');log.scrollTop=log.scrollHeight
 icons()
}
function jamAdd(i){
 const item=netTrack(i)
 if(!item||!jamChannel)return
 emitEvent(jamChannel,'queue',{item}).then(ok=>{if(ok){pop.close();notice('Добавлено в Jam')}})
}
function jamPanel(){
 const members=partyState.members||[]
 return '<div class="chips"><button onclick="showJamQR()">QR-код</button><button onclick="emitEvent(jamChannel,&quot;vote&quot;,{key:partyState.track?.key||tracks[id]?.key,round:partyState.seekId})">Пропустить</button>'+
 ['🔥','❤️','👏'].map(v=>'<button onclick="emitEvent(jamChannel,&quot;reaction&quot;,{text:this.textContent})">'+v+'</button>').join('')+'</div>'+
 '<div id="jamActivity"></div><form class="accountForm" onsubmit="event.preventDefault();emitEvent(jamChannel,&quot;message&quot;,{text:this.msg.value});this.reset()"><input autocomplete="off" name="msg" required maxlength="240" placeholder="Написать в Jam"><button>Отправить</button></form><small>Добавляйте песни в Jam из меню трека. Участники с кодом видят сообщения и предложения.</small>'+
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
function installNetwork(){
 setInterval(()=>{
  watchJam()
  updateMembers()
  if(partyState){
   const key=tracks[id]?.key
   const round=key+':'+partyState.seekId
   if(lastVoteKey!==round){
    lastVoteKey=round;jamVotes.clear()
    if(partyState.isHost&&jamQueue.some(x=>x.item.key===key))emitEvent(jamChannel,'played',{key})
    renderJamPanel()
   }
  }
  if(connect?.host&&connect.peer){
   const next=[id,isPlaying(),queue.length,queue[queue.indexOf(id)+1],audio.volume.toFixed(2),state.speed].join(':')
   if(lastPairKey!==next&&!isCrossfading()&&Date.now()-connect.last>1000){lastPairKey=next;broadcastPair()}
  }
  if(state.onlineStatus&&!document.hidden&&Date.now()-lastCardPublishAt>115000&&accountData?.profile)publishMyProfileCard()
 },1000)
 window.addEventListener('pagehide',()=>{for(const key of readers.keys())cancelRead(key);endConnect()})
}
