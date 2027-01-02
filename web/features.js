let previousPage='home',wordId=-1,lines=[],wordJob=0,activeLine=-1,menuQueue=[],artistTracks=[],artistName='',artistStatus='',artistJob=0,resolveJob=0,sleepTimer,sleepChoice=0,sleepAt=0,lastTrack=-1
function initFeatures(){
 applyAppearance()
 document.body.classList.toggle('compact',!!state.compact)
 registerTransport()
}
function refreshMedia(){
 if(id>=0&&page==='words'&&wordId!==id)lyrics(id)
}
function shortcuts(e){
 if(pop.open)return
 if(e.key==='Escape'){if(queueDrawerOpen)toggleQueueDrawer(false);else if(!results.hidden)hideFinder();else if(page==='words')go(previousPage);return}
 if(e.target.matches('input,textarea,select')||e.metaKey||e.ctrlKey||e.altKey)return
 if(e.key==='/'){e.preventDefault();findTracks()}
 if(e.code==='Space'&&!e.target.closest('button,a')){e.preventDefault();toggle()}
 if(e.key==='ArrowRight')step(1)
 if(e.key==='ArrowLeft')step(-1)
 if(id>=0&&e.code==='KeyL')like(id)
 if(e.code==='KeyM'){if(typeof discordMute==='function')discordMute();else audio.muted=!audio.muted}
 if(e.code==='KeyQ')toggleQueueDrawer()
}
let pendingQueue=[]
function extraTools(i){
 const t=tracks[i],target=t.source==='ya'||t.ref?t:resolved(i)
 const disliked=typeof isDisliked==='function'&&isDisliked(i)
 let html='<button class="nav" onclick="like('+i+');pop.close()">'+ic('heart')+(state.fav.includes(i)?'Убрать из избранного':'В избранное')+'</button>'
 html+='<button class="nav" onclick="dislike('+i+');pop.close()">'+ic('heart-off')+(disliked?'Вернуть в рекомендации':'Не предлагать трек')+'</button>'
 if(t.source&&typeof networkTrackTools==='function')html+=networkTrackTools(i)
 if(t.artist!=='Локальный файл')html+='<button class="nav" onclick="artistPage('+i+')">'+ic('user-round')+'Исполнитель</button>'
 html+='<button class="nav" onclick="pop.close();trackWave('+i+')">'+ic('radio')+'Волна по треку</button>'
 if(t.artist)html+='<button class="nav" onclick="lessLike('+i+')">'+ic('minus-circle')+((state.lessArtists||[]).includes(artistIdentity(t))?'Вернуть артиста в Волну':'Меньше похожего')+'</button>'
 if(target)html+='<a class="nav" target="_blank" rel="noopener noreferrer" href="'+esc(original(target))+'">'+ic('external-link')+'Открыть в '+esc(target.video?'YouTube':services[target.source])+'</a>'
 html+='<button class="nav" onclick="shareTrack('+i+')">'+ic('share-2')+'Поделиться карточкой</button>'
 if(typeof isTelegramApp==='function'&&isTelegramApp()){
  html+='<button class="nav" onclick="sendTrackToTelegram('+i+');pop.close()">'+ic('send')+'Отправить в чат Telegram</button>'
  html+='<button class="nav" onclick="openExternalPlayer();pop.close()">'+ic('external-link')+'Открыть в браузере (фон)</button>'
 }
 if(t.key&&typeof offlineEntry==='function'){
  const off=offlineEntry(t)
  if(off)html+='<button class="nav" onclick="removeOfflineTrack(&quot;'+esc(off.id)+'&quot;,&quot;'+esc(off.key)+'&quot;)">'+ic('trash-2')+'Удалить из офлайна</button>'
  else if(target&&(target.source==='au'||target.clip))html+='<button class="nav" onclick="saveOfflineTrack('+i+')">'+ic('download')+'Скачать офлайн</button>'
 }
 return html
}
function encodeSharedTrack(t){
 if(!t)return ''
 const ver=(typeof resolved==='function'&&tracks.indexOf(t)>=0)?resolved(tracks.indexOf(t)):null
 const payload={
  k:t.key||'',
  s:t.source||ver?.source||'sc',
  n:String(t.name||'').slice(0,140),
  a:String(t.artist||'').slice(0,140),
  d:Math.round(Number(t.d)||0),
  c:(typeof artUrl==='function'?artUrl(t):t.cover)||'',
  l:t.link||ver?.link||''
 }
 const bytes=new TextEncoder().encode(JSON.stringify(payload))
 let bin=''
 for(const b of bytes)bin+=String.fromCharCode(b)
 return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
}
function decodeSharedTrack(token){
 const clean=String(token||'').replace(/[^A-Za-z0-9_-]/g,'')
 if(!clean)return null
 const pad=clean.length%4?'='.repeat(4-clean.length%4):''
 const bin=atob(clean.replace(/-/g,'+').replace(/_/g,'/')+pad)
 const bytes=new Uint8Array(bin.length)
 for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i)
 const data=JSON.parse(new TextDecoder().decode(bytes))
 if(!data?.n)return null
 return {
  key:String(data.k||(data.s+':'+data.a+':'+data.n)),
  source:String(data.s||'sc'),
  name:String(data.n),
  artist:String(data.a||'Неизвестный исполнитель'),
  d:Math.max(0,Math.round(Number(data.d)||0)),
  cover:typeof data.c==='string'&&/^https:\/\//.test(data.c)?data.c:'',
  link:typeof data.l==='string'&&/^https:\/\//.test(data.l)?data.l:''
 }
}
function buildTrackShareLink(i){
 const t=tracks[i]
 if(!t)return ''
 const token=encodeSharedTrack(t)
 const isWeb=(typeof isWebMode==='function'&&isWebMode())||location.hostname!=='127.0.0.1'
 return isWeb?(location.origin+'/?track='+token):('esllmusic://track/'+token)
}
async function shareTrack(i){
 const t=tracks[i]
 if(!t)return
 const url=buildTrackShareLink(i)
 if(!url)return
 try{await navigator.clipboard.writeText(url);pop.close();notice('Ссылка на карточку трека скопирована')}
 catch{modal('Поделиться треком','<p>Отправьте эту ссылку — трек откроется карточкой прямо в esll // music:</p><input class="shareLinkBox" readonly value="'+esc(url)+'" onclick="this.select()">')}
}
function renderSharedTrackModal(idx,token){
 const t=tracks[idx]
 if(!t)return
 const liked=state.fav.includes(idx)
 const url=buildTrackShareLink(idx)
 const cover=typeof artUrl==='function'?artUrl(t):t.cover||''
 const html='<div class="shareCard">'
  +'<div class="shareCardHead">'
  +'<div class="shareCardArt">'+(cover?'<img class="art" referrerpolicy="no-referrer" alt="" src="'+esc(cover)+'">':'<span class="art badge neutral">'+ic('disc-3')+'</span>')+'</div>'
  +'<div class="shareCardInfo"><h3>'+esc(t.name)+'</h3><button class="shareCardArtist" data-artist="'+esc(t.artist)+'" onclick="pop.close();openArtistCard({name:this.dataset.artist,source:&quot;dz&quot;})">'+esc(t.artist)+'</button>'+(t.d?'<small>'+time(t.d)+'</small>':'')+'</div>'
  +'</div>'
  +'<div class="shareCardActions">'
  +'<button class="cta" onclick="pop.close();start('+idx+',['+idx+'])">'+ic('play')+'Слушать</button>'
  +'<button class="'+(liked?'on':'')+'" onclick="like('+idx+');renderSharedTrackModal('+idx+',&quot;'+esc(token)+'&quot;)">'+ic('heart')+(liked?'В избранном':'В избранное')+'</button>'
  +'<button onclick="options('+idx+')">'+ic('list-plus')+'В плейлист</button>'
  +'<button onclick="shareTrack('+idx+')">'+ic('share-2')+'Копировать ссылку</button>'
  +'</div>'
  +'<input class="shareLinkBox" readonly value="'+esc(url)+'" onclick="this.select()">'
  +'</div>'
 modal('Карточка трека',html,'shareTrack')
}
function openSharedTrack(token){
 try{
  const parsed=decodeSharedTrack(token)
  if(!parsed)return notice('Не удалось открыть карточку трека')
  const idx=remember(parsed)
  renderSharedTrackModal(idx,token)
 }catch{notice('Неверная ссылка на трек')}
}
if(typeof window!=='undefined'&&window.addEventListener){
 window.addEventListener('load',()=>{
  try{
   const u=new URL(location.href)
   if(u.hash.startsWith('#playlist=')){
    setTimeout(()=>openListCopy(u.hash),500)
    history.replaceState(null,'',u.pathname+u.search)
    return
   }
   const tok=u.searchParams.get('track')
   if(tok){
    setTimeout(()=>openSharedTrack(tok),500)
    u.searchParams.delete('track')
    if(typeof history!=='undefined'&&history.replaceState)history.replaceState(null,'',u.pathname+u.search+u.hash)
   }
  }catch{}
 })
}
function orderTools(i){
 if(page!=='queue'&&typeof page!=='number')return ''
 if(typeof page==='number'&&(listTerm||listSort||listMetaOf(state.lists[page][0]).rule))return ''
 const arr=page==='queue'?queue:state.lists[page].slice(1),k=arr.indexOf(i)
 return '<div class="order">'+(k>0?btn('chevron-up','Выше','moveTrack('+i+',-1)'):'')+(k<arr.length-1?btn('chevron-down','Ниже','moveTrack('+i+',1)'):'')+(page==='queue'&&i!==id?btn('x','Убрать из очереди','moveTrack('+i+',0)'):'')+'</div>'
}
function moveTrack(i,dir){
 const arr=page==='queue'?queue:state.lists[page],k=arr.indexOf(i)
 if(k<0||dir&&(k+dir<(page==='queue'?0:1)||k+dir>=arr.length))return
 if(typeof page==='number')recordList(arr)
 if(!dir)arr.splice(k,1)
 else [arr[k],arr[k+dir]]=[arr[k+dir],arr[k]]
 save();draw()
}
let queueDrawerOpen=false,qDragIdx=-1
let queueUndo=null,originalOrder=[]
function randomizeTail(items,start){
 for(let j=items.length-1;j>start;j--){
  const r=start+Math.floor(Math.random()*(j-start+1))
  ;[items[j],items[r]]=[items[r],items[j]]
 }
 return items
}
function buildQueue(i,ids,continuation){
 const list=[...new Set(ids.includes(i)?ids:[i,...ids])].filter(n=>tracks[n]&&!tracks[n].removed)
 if(ids===queue||continuation)return list
 originalOrder=list.slice()
 queueUndo=null
 return shuffle?[i,...randomizeTail(list.filter(n=>n!==i),0)]:list
}
function toggleQueueShuffle(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordCommand('shuffle',!shuffle)
 shuffle=!shuffle
 const pos=queue.indexOf(id)+1
 if(shuffle){
  originalOrder=queue.slice()
  randomizeTail(queue,pos)
 }else{
  const tail=queue.slice(pos),remaining=new Set(tail)
  queue=[...queue.slice(0,pos),...originalOrder.filter(i=>remaining.delete(i)),...remaining]
 }
 if(typeof waveAnchor!=='undefined')waveAnchor=queueUndo.anchor
 queueUndo=null
 syncQueueState();draw()
}
function checkpointQueue(){queueUndo={id,queue:queue.slice(),wave:typeof mix!=='undefined'&&mix,anchor:typeof waveAnchor==='undefined'?-1:waveAnchor}}
function undoQueue(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return notice('Удалённая очередь управляется сервером')
 if(queueUndo?.id!==id)return
 queue=queueUndo.queue
 if(typeof mix!=='undefined')mix=queueUndo.wave
 queueUndo=null
 syncQueueState()
}
function upcomingQueue(){
 const curIdx=id>=0?queue.indexOf(id):-1
 const slice=curIdx>=0?queue.slice(curIdx+1):queue
 return slice.filter(i=>Number.isInteger(i)&&i>=0&&tracks[i])
}
function syncQueueState(){
 if(typeof overlap!=='undefined'&&overlap&&overlap.next!==queue[queue.indexOf(id)+1])stopOverlap()
 if(id<0&&queue.length){id=queue[0];if(typeof draw==='function')draw()}
 if(typeof saveResume==='function')saveResume(true)
 renderQueueDrawer()
 if(typeof draw==='function'&&page==='queue')draw()
}
function enqueueNext(i){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordEnqueue(i,true)
 if(!tracks[i])return
 if(i===id)return notice('Этот трек уже играет')
 checkpointQueue()
 if(i!==id){
  queue=queue.filter(x=>x!==i)
  const at=id>=0?queue.indexOf(id):-1
  if(at>=0)queue.splice(at+1,0,i)
  else if(id>=0)queue.unshift(id,i)
  else queue.unshift(i)
 }
 if(typeof pop!=='undefined'&&pop?.close&&pop.open)pop.close()
 syncQueueState()
 if(typeof notice==='function')notice('Играет следующим: '+tracks[i].name)
}
function enqueueLast(i){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordEnqueue(i,false)
 if(!tracks[i])return
 if(i===id)return notice('Этот трек уже играет')
 checkpointQueue()
 if(i!==id){
  const curIdx=id>=0?queue.indexOf(id):-1
  queue=queue.filter(x=>x!==i)
  if(id>=0&&curIdx<0)queue.unshift(id)
  queue.push(i)
 }
 if(typeof pop!=='undefined'&&pop?.close&&pop.open)pop.close()
 syncQueueState()
 if(typeof notice==='function')notice('Добавлено в очередь: '+tracks[i].name)
}
function moveQueueTrack(i,dir){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordMoveQueue(i,dir)
 const curIdx=id>=0?queue.indexOf(id):-1
 const minPos=curIdx>=0?curIdx+1:0
 const k=queue.indexOf(i,minPos)
 if(k<0)return
 checkpointQueue()
 if(!dir){
  if(i!==id)queue.splice(k,1)
 }else{
  const target=k+dir
  if(target<minPos||target>=queue.length)return
  ;[queue[k],queue[target]]=[queue[target],queue[k]]
 }
 syncQueueState()
}
function reorderQueueTrack(from,to){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordReorderQueue(from,to)
 if(from===to||from===id||to===id)return
 const curIdx=id>=0?queue.indexOf(id):-1
 const minPos=curIdx>=0?curIdx+1:0
 const fromPos=queue.indexOf(from,minPos)
 const toPos=queue.indexOf(to,minPos)
 if(fromPos<minPos||toPos<minPos)return
 checkpointQueue()
 const [moved]=queue.splice(fromPos,1)
 queue.splice(toPos,0,moved)
 syncQueueState()
}
function shuffleQueue(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordCommand('shuffle',true)
 const curIdx=id>=0?queue.indexOf(id):-1
 const startAt=curIdx>=0?curIdx+1:0
 const rest=queue.slice(startAt)
 if(rest.length<2)return
 checkpointQueue()
 randomizeTail(queue,startAt)
 syncQueueState()
 if(typeof notice==='function')notice('Очередь перемешана')
}
function clearQueue(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordClearQueue()
 checkpointQueue()
 if(typeof resetTrackWave==='function')resetTrackWave()
 if(typeof waitingWave!=='undefined')waitingWave=false
 if(typeof mix!=='undefined')mix=false
 queue=id>=0&&tracks[id]?queue.includes(id)?queue.slice(0,queue.indexOf(id)+1):[id]:[]
 syncQueueState()
 if(typeof notice==='function')notice('Очередь очищена')
}
function saveQueueAsPlaylist(){
 if(queue.some(i=>tracks[i]?.discordOnly))return notice('Серверные записи нельзя сохранять в локальный плейлист')
 const items=[...(tracks[id]?[id]:[]),...upcomingQueue()]
 if(!items.length)return
 const now=new Date()
 const label='Очередь · '+now.toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'})
 state.lists.push([label,...items])
 if(typeof save==='function')save()
 if(typeof draw==='function')draw()
 if(typeof notice==='function')notice('Очередь сохранена в плейлист')
}
function onQDragStart(e,i){qDragIdx=i;if(e.dataTransfer)e.dataTransfer.effectAllowed='move';e.currentTarget?.classList?.add('dragging')}
function onQDragOver(e){if(qDragIdx<0)return;e.preventDefault();e.currentTarget?.classList?.add('dragOver')}
function onQDragLeave(e){e.currentTarget?.classList?.remove('dragOver')}
function onQDrop(e,target){e.preventDefault();e.currentTarget?.classList?.remove('dragOver');const from=qDragIdx;qDragIdx=-1;if(from>=0)reorderQueueTrack(from,target)}
function onQDragEnd(){qDragIdx=-1;document.querySelectorAll?.('.qItem.dragging,.qItem.dragOver').forEach(el=>el.classList.remove('dragging','dragOver'))}
function ensureQueueDrawer(){
 let el=document.getElementById('queueDrawer')
 if(!el){
  el=document.createElement('section')
  el.id='queueDrawer'
  el.className='queueDrawer'
  el.setAttribute('aria-label','Очередь треков')
  el.hidden=true
  document.body.appendChild(el)
 }
 return el
}
function toggleQueueDrawer(force){
 queueDrawerOpen=typeof force==='boolean'?force:!queueDrawerOpen
 if(queueDrawerOpen&&typeof hideFinder==='function')hideFinder()
 renderQueueDrawer()
 if(typeof syncTelegramBackButton==='function')syncTelegramBackButton()
}
function renderQueueDrawer(){
 const up=upcomingQueue()
 const mobileQueue=document.getElementById('mobileQueue')
 mobileQueue?.classList.toggle('active',queueDrawerOpen)
 const qBtn=document.getElementById('queueBtn')
 if(qBtn){
  qBtn.classList.toggle('on',queueDrawerOpen)
  qBtn.title=up.length?'Очередь · '+up.length+' (Q)':'Очередь (Q)'
  qBtn.dataset.count=up.length>0?String(Math.min(up.length,99)):''
 }
 const existing=document.getElementById('queueDrawer')
 if(!queueDrawerOpen){if(existing)existing.hidden=true;return}
 const el=existing||ensureQueueDrawer()
 const artHtml=i=>typeof art==='function'?art(i):'<span class="art neutral">'+ic('music-2')+'</span>'
 const nowTrack=id>=0&&tracks[id]?tracks[id]:null
 const nowHtml=nowTrack?'<div class="qSection"><small class="qLabel">СЕЙЧАС ИГРАЕТ</small><div class="qNow">'+artHtml(id)+'<span class="cut"><b>'+esc(nowTrack.name)+'</b><small>'+esc(nowTrack.artist||'')+'</small></span></div></div>':''
 const seed=typeof waveAnchor!=='undefined'?tracks[waveAnchor]:null
 const pending=typeof waitingWave!=='undefined'&&waitingWave
 const auto=nowTrack&&typeof singleTrackRadio==='function'&&singleTrackRadio()
 const listHtml=up.length?'<div class="qSection"><div class="qSectionHead"><small class="qLabel">'+(seed?'Волна по треку «'+esc(seed.name)+'»':'ДАЛЕЕ В ОЧЕРЕДИ')+'</small><small>'+up.length+'</small></div><div class="qList">'
  +up.map((i,pos)=>{
   const t=tracks[i]
   return '<div data-track="'+i+'" class="qItem" draggable="true" ondragstart="onQDragStart(event,'+i+')" ondragover="onQDragOver(event)" ondragleave="onQDragLeave(event)" ondrop="onQDrop(event,'+i+')" ondragend="onQDragEnd()">'
    +'<button class="qItemMain" onclick="start('+i+',queue,mix)">'+artHtml(i)+'<span class="cut"><b>'+esc(t.name)+'</b><small>'+esc(t.artist||'')+'</small></span></button>'
    +'<div class="qItemActions">'
    +(pos>0?btn('chevron-up','Выше','moveQueueTrack('+i+',-1)'):'')
    +(pos<up.length-1?btn('chevron-down','Ниже','moveQueueTrack('+i+',1)'):'')
    +btn('x','Убрать из очереди','moveQueueTrack('+i+',0)')
    +'</div></div>'
  }).join('')+'</div></div>'
  :pending?'<div class="qEmpty">'+ic('radio')+'<b>Подбираем похожие треки…</b><button class="glass" onclick="resetTrackWave();draw()">Отменить</button></div>'
  :auto?'<div class="qEmpty">'+ic('radio')+'<b>Дальше — Волна по треку</b><small>Когда песня закончится, включим похожую.</small><button class="cta" onclick="trackWave(id)">Включить сейчас</button></div>'
  :'<div class="qEmpty">'+ic('list-music')+'<b>Очередь пуста</b><small>Добавляйте треки через меню «⋯» или запустите Мою волну.</small><button class="cta" onclick="toggleQueueDrawer(false);wave()">Включить Мою волну</button></div>'
 const seconds=up.reduce((sum,n)=>sum+(Number(tracks[n].d)||0),0)
 const duration=seconds?' · '+Math.ceil(seconds/60)+' мин':''
 const history=queue.slice(0,Math.max(0,queue.indexOf(id))).reverse().filter(n=>tracks[n])
 const past=history.length?'<details class="qPast"><summary>Уже сыграло · '+history.length+'</summary>'+history.map(n=>'<button class="qItemMain" onclick="start('+n+',queue,mix)">'+artHtml(n)+'<span class="cut"><b>'+esc(tracks[n].name)+'</b><small>'+esc(tracks[n].artist||'')+'</small></span></button>').join('')+'</details>':''
 const toolsHtml='<div class="qTools">'
  +(queueUndo?.id===id?btn('undo-2','Отменить изменение','undoQueue()'):'')
  +(up.length>1?btn('shuffle','Перемешать очередь','shuffleQueue()'):'')
  +(tracks[id]||up.length?btn('list-plus','Сохранить в плейлист','saveQueueAsPlaylist()'):'')
  +(up.length?btn('trash-2','Очистить очередь','clearQueue()'):'')
  +btn('x','Закрыть','toggleQueueDrawer(false)')
  +'</div>'
 const offset=el.scrollTop,expanded=el.querySelector?.('.qPast')?.open
 el.innerHTML='<div class="qHead"><div><b>Очередь</b><small>'+(up.length?'Далее: '+up.length+duration:'Нет следующих треков')+'</small></div>'+toolsHtml+'</div>'+nowHtml+listHtml+past
 el.hidden=false
 const details=el.querySelector?.('.qPast')
 if(details&&expanded)details.open=true
 el.scrollTop=offset||0
 if(typeof icons==='function')icons()
}
function manageList(){return '<div class="chips"><button onclick="collabSetup(page)">Слушать с другом</button><button onclick="editName()">Оформить</button><button onclick="shareListCopy()">Поделиться копией</button><button onclick="exportList()">Скачать список</button><button onclick="removeList()">Удалить</button></div>'}
let newPlCover=''
function editName(){
 const oldName=state.lists[page][0]
 const meta=listMetaOf(oldName)
 newPlCover=meta.cover||''
 modal('Оформление плейлиста','<form class="editor" onsubmit="event.preventDefault();savePlaylistMeta(this)"><div class="choosePhoto"><div class="plCoverPreview" id="plCoverPrev">'+(newPlCover?'<img alt="" src="'+esc(newPlCover)+'">':ic('list-music'))+'</div><button type="button" onclick="document.getElementById(&quot;plCoverFile&quot;).click()">Выбрать обложку</button><button type="button" onclick="newPlCover=&quot;&quot;;document.getElementById(&quot;plCoverPrev&quot;).innerHTML=ic(&quot;list-music&quot;);icons()">Убрать</button></div><input hidden type="file" id="plCoverFile" accept="image/png,image/jpeg,image/webp" onchange="pickPlaylistCover(this)"><small>Название</small><input name="nick" required maxlength="70" value="'+esc(oldName)+'"><small>Описание</small><textarea name="desc" maxlength="200" placeholder="О чём этот плейлист?">'+esc(meta.desc||'')+'</textarea><button class="cta">Сохранить</button></form>')
}
function pickPlaylistCover(el){
 const f=el.files[0];if(!f)return
 const reader=new FileReader()
 reader.onload=()=>{
  const img=new Image()
  img.onload=()=>{
   const c=document.createElement('canvas');c.width=c.height=300
   const g=c.getContext('2d')
   const side=Math.min(img.width,img.height)
   g.drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,300,300)
   newPlCover=c.toDataURL('image/jpeg',0.82)
   const prev=document.getElementById('plCoverPrev')
   if(prev)prev.innerHTML='<img alt="" src="'+esc(newPlCover)+'">'
  }
  img.src=reader.result
 }
 reader.readAsDataURL(f)
}
function savePlaylistMeta(form){
 const oldName=state.lists[page][0]
 const name=form.nick.value.trim()||oldName
 const desc=form.desc.value.trim()
 state.listMeta??={}
 if(Object.hasOwn(Object.prototype,name)||name!==oldName&&state.lists.some(l=>l[0]===name))return notice('Название уже занято')
 const meta=listMetaOf(oldName)
 if(name!==oldName)delete state.listMeta[oldName]
 state.listMeta[name]={...meta,desc,cover:newPlCover}
 state.lists[page][0]=name
 save();pop.close();draw()
}
function removeList(){modal('Удалить плейлист?','<p>'+esc(state.lists[page][0])+'</p><div class="actions"><button onclick="pop.close()">Отмена</button><button class="cta" onclick="trashList()">Удалить</button></div>')}
function exportList(){
 const [title,...manual]=state.lists[page],ids=listMetaOf(title).rule?smartTracks(listMetaOf(title).rule):manual
 const text=ids.map(i=>tracks[i].artist+' — '+tracks[i].name+(resolved(i)?' '+original(resolved(i)):'')).join('\n')
 const a=document.createElement('a');a.download=title+'.txt';a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
let artistProfile=null,artistAlbums=[],albumData=null,albumTracks=[],albumStatus='',albumJob=0
function openReleaseAlbum(k){
 const a=releasesData?.albums?.[k]
 if(!a)return
 if(a.id)return openAppleAlbum({id:a.id,title:a.name,artist:a.artist,cover:a.cover,releaseDate:a.releaseDate,url:a.url})
 if(a.url)return preview(a.url)
}
async function openAppleAlbum(meta){
 const token=++albumJob
 albumData={...meta}
 albumTracks=[]
 albumStatus='Загружаем треклист альбома…'
 go('album')
 try{
  const data=await callApi('album',{id:meta.id,country:'ru',src:meta.source||'ap'})
  if(token!==albumJob||page!=='album')return
  albumData={...albumData,title:data.title||meta.title,artist:data.artist||meta.artist,cover:data.cover||meta.cover,releaseDate:data.releaseDate||meta.releaseDate,url:data.url||meta.url}
  albumTracks=(data.items||[]).map(remember)
  albumStatus=data.partial?'Получено '+albumTracks.length+' из '+(data.total||'неизвестного числа')+' треков. Часть записей недоступна.':albumTracks.length?'':'Треки альбома не найдены'
  if(albumTracks.length)prepare(albumTracks.slice(0,4),true)
 }catch{
  if(token!==albumJob)return
  albumStatus='Не удалось загрузить альбом'
 }
 if(page==='album')draw()
}
function saveAlbumAsPlaylist(){
 if(!albumTracks.length||!albumData)return
 const name=(albumData.artist?albumData.artist+' — ':'')+(albumData.title||'Альбом')
 state.lists.push([name,...albumTracks])
 if(albumData.cover){state.listMeta??={};state.listMeta[name]={desc:'Альбом · '+(albumData.releaseDate||''),cover:''}}
 save();go(state.lists.length-1);notice('Альбом добавлен в плейлисты')
}
function renderAlbum(){
 const a=albumData||{title:'Альбом',artist:'',cover:'',releaseDate:'',url:''}
 const hero='<div class="artistHero">'
  +(a.cover?'<div class="artistHeroBg" style="background-image:url('+esc(JSON.stringify(a.cover))+')"></div>':'')
  +'<div class="plHeader" style="margin:0;position:relative;z-index:1;width:100%">'+(a.cover?'<img class="art" referrerpolicy="no-referrer" src="'+esc(a.cover)+'" alt="">':'<span class="art badge neutral">'+ic('disc-3')+'</span>')
  +'<div class="plHeadInfo"><small>АЛЬБОМ'+(a.releaseDate?' · '+esc(a.releaseDate):'')+'</small><h2>'+esc(a.title)+'</h2>'
  +(a.artist?'<button style="color:#d6d4de;font-size:15px;padding:0;margin-top:4px" onclick="openArtistCard({name:albumData.artist,source:&quot;dz&quot;})">'+esc(a.artist)+'</button>':'')
  +'<div class="actions" style="margin-top:14px">'
  +(albumTracks.length?'<button class="cta" onclick="selectTrack(shown[0])">'+ic('play')+'Слушать</button><button class="glass artistRadioBtn" onclick="station(albumTracks)">'+ic('radio')+'Волна по альбому</button><button class="glass artistRadioBtn" onclick="saveAlbumAsPlaylist()">'+ic('list-plus')+'В плейлисты</button><button class="glass artistRadioBtn" onclick="pinAlbum()">Закрепить в профиле</button>':'')
  +(albumTracks.length?'<button class="glass" onclick="toggleAlbum()">'+(state.albums?.some(x=>x.name===a.artist+' — '+a.title)?'Убрать из любимых':'В любимые альбомы')+'</button>':'')
  +(a.url?'<a class="nav artistSpLink" target="_blank" rel="noopener noreferrer" href="'+esc(a.url)+'">'+(a.source==='dz'?'Deezer':'Apple Music')+' ↗</a>':'')
  +'</div></div></div></div>'
 view.innerHTML=hero+'<div class="title"><h2>Треки <em>альбома</em></h2></div>'+(albumStatus?'<p style="color:var(--sub)">'+esc(albumStatus)+'</p>':'')+rows(albumTracks)
}
function artistLibrary(name,ids=[]){
 const key=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim()
 const artist=key(name),seen=new Set(ids.map(i=>key(tracks[i].name)))
 const result=[...ids]
 if(!artist||result.length>=20)return result
 for(const i of [...state.fav,...state.recent,...state.lists.flatMap(list=>list.slice(1))]){
  const t=tracks[i]
  if(!t||t.removed||key(t.artist)!==artist||seen.has(key(t.name)))continue
  if(t.video&&/\s[-–—]\s/.test(t.name)&&key(t.name.split(/\s[-–—]\s/)[0])!==artist)continue
  result.push(i);seen.add(key(t.name))
  if(result.length>=20)break
 }
 return result
}
async function openArtistCard(artistObj,radio=false){
 const token=++artistJob
 artistProfile={
  id:artistObj.id||'',
  source:artistObj.source||'dz',
  name:artistObj.name||'Исполнитель',
  image:artistObj.image||'',
  fans:Number(artistObj.fans)||0,
  spotifyUrl:artistObj.spotifyUrl||('https://open.spotify.com/search/'+encodeURIComponent(artistObj.name||''))
 }
 artistName=artistProfile.name
 artistStatus='Загружаем карточку исполнителя…'
 artistTracks=artistLibrary(artistName);artistAlbums=[]
 go('artist')
 try{
  const data=await callApi('artist',{id:artistProfile.id,source:artistProfile.source,name:artistProfile.name})
  if(token!==artistJob||page!=='artist')return
  if(data.artist)artistProfile={...artistProfile,...data.artist}
  artistName=artistProfile.name
  artistTracks=artistLibrary(artistName,(data.tracks||[]).map(remember))
  artistAlbums=data.albums||[]
  artistStatus=artistTracks.length?'':'Треки исполнителя не найдены'
  if(radio&&artistTracks.length){
   const pool=[...artistTracks].sort(()=>Math.random()-.5)
   start(pool[0],pool,true)
  }
 }catch{
  if(token!==artistJob)return
  artistStatus=artistTracks.length?'Каталог недоступен. Показываем треки из вашей медиатеки.':'Не удалось загрузить профиль исполнителя'
 }
 if(page==='artist')draw()
}
function playArtistAlbum(index){
 const a=artistAlbums[index]
 if(a?.id)return openAppleAlbum({...a,source:'dz',artist:artistName,url:a.link,releaseDate:a.year})
}
async function artistPage(i,radio=false){
 const t=tracks[i]
 if(!t)return
 return openArtistCard({id:'',source:'dz',name:String(t.artist||'').split(/\s*(?:,|;|\/|\bfeat\.?|\bft\.?|&|×)\s*/i)[0].trim(),image:artUrl(t)},radio)
}
function renderArtist(){
 const p=artistProfile||{name:artistName,image:'',fans:0,source:'dz',spotifyUrl:''}
 const fansLabel=p.fans?(p.fans>=1000000?(p.fans/1000000).toFixed(1)+'M слушателей':p.fans>=1000?Math.round(p.fans/1000)+'K слушателей':p.fans+' слушателей'):''
 const hero='<div class="artistHero">'
  +(p.image?'<div class="artistHeroBg" style="background-image:url('+esc(JSON.stringify(p.image))+')"></div>':'')
  +'<div class="artistPortrait">'+(p.image?'<img referrerpolicy="no-referrer" src="'+esc(p.image)+'" alt="">':ic('user-round'))+'</div>'
  +'<div class="artistMeta">'
  +'<span class="artistBadge">'+(p.source==='sp'?'SPOTIFY ARTIST':'ИСПОЛНИТЕЛЬ')+'</span>'
  +'<h1>'+esc(p.name||artistName)+'</h1>'
  +'<button class="glass" onclick="toggleFollow()">'+(state.follows?.includes(p.name||artistName)?'Отписаться':'Подписаться')+'</button>'
  +(fansLabel?'<small>'+esc(fansLabel)+'</small>':'')
  +'<div class="actions">'
  +(artistTracks.length?'<button class="cta" onclick="selectTrack(shown[0])">'+ic('play')+'Слушать</button><button class="glass artistRadioBtn" onclick="station(artistTracks)">'+ic('radio')+'Волна по артисту</button>':'')
  +(p.spotifyUrl?'<a class="nav artistSpLink" target="_blank" rel="noopener noreferrer" href="'+esc(p.spotifyUrl)+'">Spotify ↗</a>':'')
  +'</div></div></div>'
 const albHtml=artistAlbums.length?'<div class="title"><h2>Альбомы <em>и релизы</em></h2></div><div class="cards artistAlbums">'+artistAlbums.map((a,index)=>'<button class="card real" onclick="playArtistAlbum('+index+')">'+(a.cover?'<img loading="lazy" referrerpolicy="no-referrer" class="art" src="'+esc(a.cover)+'" alt="">':'<span class="art badge neutral">'+ic('disc-3')+'</span>')+'<b>'+esc(a.title)+'</b><small>'+esc(a.year||(a.type==='single'?'Сингл':'Альбом'))+'</small></button>').join('')+'</div>':''
 view.innerHTML=hero+'<div class="title"><h2>Популярные <em>треки</em></h2></div>'+(artistStatus?'<p style="color:var(--sub)">'+esc(artistStatus)+'</p>':'')+rows(artistTracks)+albHtml
}
let wordsHtml='',wordSource='',geniusUrl='',directGenius=false,lastWordTime=0,lastWordStamp=0,wordRaf=0
function parseSyncedLines(raw,duration=0){
 const parsed=Array.from(String(raw||'').matchAll(/\[(\d+):(\d+(?:\.\d+)?)\][ \t]*([^\r\n[]+)/g),m=>{
  const at=Number(m[1])*60+Number(m[2])
  const body=m[3].trim()
  const enhanced=[...body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>\s*([^<]+)/g)]
  if(enhanced.length){
   const words=enhanced.flatMap((em,idx)=>{
    const s=Number(em[1])*60+Number(em[2])
    const next=enhanced[idx+1]
    const e=next?Number(next[1])*60+Number(next[2]):s+0.6
    return em[3].trim().split(/\s+/).filter(Boolean).map((w,wi,arr)=>{
     const step=(Math.max(0.18,e-s))/arr.length
     return {text:w,s:s+wi*step,e:s+(wi+1)*step}
    })
   })
   return {at,text:words.map(w=>w.text).join(' '),words}
  }
  return {at,text:body,words:[]}
 }).filter(l=>l.text)
 return parsed.map((line,k)=>{
  if(line.words.length)return line
  const tokens=line.text.split(/\s+/).filter(Boolean)
  const nextAt=parsed[k+1]?.at
  const fallbackSpan=Math.max(2.0,Math.min(6.0,tokens.length*0.56))
  const endAt=nextAt?Math.min(nextAt-0.08,line.at+Math.max(fallbackSpan,Math.min(nextAt-line.at,fallbackSpan*1.35))):(duration&&duration>line.at?Math.min(duration,line.at+fallbackSpan):line.at+fallbackSpan)
  const span=Math.max(0.6,endAt-line.at)
  const weights=tokens.map(w=>Math.max(2,w.replace(/[^\p{L}\p{N}]/gu,'').length)+( /[,;:—–]$/.test(w)?1.8:/[.!?…]$/.test(w)?2.4:0 ))
  const total=weights.reduce((a,b)=>a+b,0)||1
  let cur=line.at
  const words=tokens.map((w,idx)=>{
   const dur=span*(weights[idx]/total)
   const obj={text:w,s:cur,e:cur+dur}
   cur+=dur
   return obj
  })
  return {at:line.at,text:line.text,words}
 })
}
function renderSyncedHtml(list){
 return list.map((l,k)=>'<button data-line="'+k+'" onclick="if(!window.getSelection()?.toString()&&event.detail<2)jumpToLine('+l.at+')">'+l.words.map(w=>'<span class="w" data-s="'+w.s.toFixed(3)+'" data-e="'+w.e.toFixed(3)+'">'+esc(w.text)+'</span>').join(' ')+'</button>').join('')
}
function stopWordLoop(){if(wordRaf){cancelAnimationFrame(wordRaf);wordRaf=0}}
function paintWordProgress(seconds){
 const box=document.getElementById('words')
 if(!box||activeLine<0)return
 const lineEl=box.children[activeLine]
 if(!lineEl)return
 lineEl.querySelectorAll('.w').forEach(el=>{
  const s=Number(el.dataset.s),e=Number(el.dataset.e)
  const p=e>s?Math.max(0,Math.min(1,(seconds-s)/(e-s))):(seconds>=s?1:0)
  el.style.setProperty('--p',(p*100).toFixed(1)+'%')
  el.classList.toggle('activeWord',p>0&&p<1)
  el.classList.toggle('sung',p>=1)
 })
}
function tickWordLoop(){
 wordRaf=0
 if(page!=='words'||!lines.length||!isPlaying()||state.still||matchMedia('(prefers-reduced-motion: reduce)').matches)return
 const rate=(typeof audio!=='undefined'&&usingAudio())?(Number(audio.playbackRate)||1):(Number(state.speed)||1)
 const est=(typeof audio!=='undefined'&&usingAudio()&&Number.isFinite(audio.currentTime))
  ?audio.currentTime
  :lastWordTime+((performance.now()-lastWordStamp)/1000)*rate
 syncWords(est,true)
 wordRaf=requestAnimationFrame(tickWordLoop)
}
function applyLyricsAurora(url,root=document){
 const bg=root.querySelector('.atmosphere')
 if(!bg)return
 if(url){
  bg.classList.remove('noCover')
  bg.style.setProperty('--cover-url','url('+JSON.stringify(url)+')')
 }else{
  bg.classList.add('noCover')
  bg.style.removeProperty('--cover-url')
 }
}
// Positive values bring the lyrics forward. Keep the system seek action unadjusted.
const lyricOffsets=new Map()
function lyricShift(){return (lyricOffsets.get(id)||0)/10}
function jumpToLine(at){jump(Math.max(0,at-lyricShift()))}
function offsetLabel(){
 const shift=lyricShift()
 return (shift>0?'+':'')+shift.toFixed(1)+' с'
}
function adjustLyrics(delta){
 lyricOffsets.set(id,delta?Math.max(-100,Math.min(100,(lyricOffsets.get(id)||0)+delta)):0)
 document.getElementById('offsetLabel').textContent=offsetLabel()
 syncWords(lyricClock())
}
function lyricClock(){
 if(typeof discordRemoteActive==='function'&&dc.session)return discordPosition()
 return usingAudio()&&Number.isFinite(audio.currentTime)?audio.currentTime:(Number(seek.value)||0)*(tracks[id]?.d||0)/1000
}
function lyricToolbar(){
 const t=tracks[id]
 const fallbackUrl=t?'https://genius.com/search?'+new URLSearchParams({q:(t.artist||'')+' '+(t.name||'')}):'https://genius.com/'
 const href=geniusUrl||fallbackUrl
 const offset=lines.length?'<div class="lyricOffset">'+btn('minus','Показать текст позже','adjustLyrics(-1)')+'<button id="offsetLabel" title="Сбросить смещение" onclick="adjustLyrics(0)">'+offsetLabel()+'</button>'+btn('plus','Показать текст раньше','adjustLyrics(1)')+'</div>':''
 return '<div class="credits"><span id="audioOrigin"></span><span>'+ic('file-text')+esc(wordSource)+'</span>'+offset+
  '<a id="geniusLink" target="_blank" rel="noopener noreferrer" href="'+esc(href)+'">'+(directGenius?'Genius ↗':'Поиск Genius ↗')+'</a></div>'
}
function renderWords(){
 const t=tracks[id]
 if(!t)return
 const ver=resolved(id)
 const audioSource=typeof dc!=='undefined'&&dc.session?'Discord':activeFile?.ytDirect?'YouTube':activeFile?.offline?'Офлайн':activeFile||!t.source?'Мои файлы':ver?provider(ver):sourceLabel(id)
 const empty=!lines.length&&(!wordsHtml.includes('class="lyrics"')||/Текст не найден|Инструментальная композиция/.test(wordsHtml))
 const visual=state.playerView||'lyrics'
 const stamp=wordJob+'-'+visual+'-'+id+'-'+(empty?'empty':lines.length?'synced':'plain')
 let stage=view.querySelector('.listening')
 // Keep scroll position, artwork animation and focused controls across pause/like redraws.
 if(stage?.dataset.stamp!==stamp){
  view.innerHTML='<div class="atmosphere"><i class="orb o1"></i><i class="orb o2"></i><i class="orb o3"></i><i class="orb o4"></i></div>'+
   '<div class="nowBar" onmousedown="winDrag(event)"><div class="lyricTools">'+btn('chevron-down','Вернуться','go(previousPage)')+btn('file-text','Открыть текст','loadWordsFile()')+btn('languages','Показать или скрыть перевод','lyricLanguage()')+btn('settings','Вид текста','textSettings()')+btn('monitor','Режим плеера','choosePlayerView()')+'</div>'+lyricToolbar()+'</div>'+
   '<div class="listening '+(empty||['cover','cinema'].includes(visual)?'instrumental ':'')+(['cover','cinema','karaoke'].includes(visual)?'screen-'+visual:'')+'" data-stamp="'+stamp+'"><div class="sleeve">'+trackArt(t,id,true)+
   '<div class="trackDeck"><div class="trackCaption"></div></div></div><div id="words">'+wordsHtml+'</div></div>'
  stage=view.querySelector('.listening')
  stage.querySelector('.trackDeck').append(playerFooter)
  applyLyricsAurora(artUrl(t),view)
  activeLine=-1
 }else if(empty){
  view.querySelector('.credits').outerHTML=lyricToolbar()
 }
 const fileInfo=activeFile?.offline?offlineEntry(t):activeFile||(!t.source?t:null)
 const kbps=fileInfo?.size&&audio.duration>0?Math.round(fileInfo.size*8/audio.duration/1000):Number(ver?.bitrateKbps)
 const format=String(fileInfo?.mime||'').replace(/^audio\//,'').split(';')[0].toUpperCase()
 const quality=[format,kbps>0&&Number.isFinite(kbps)?'≈ '+kbps+' кбит/с':''].filter(Boolean).join(' · ')
 view.querySelector('#audioOrigin').innerHTML=ic('music-2')+esc(audioSource+(quality?' · '+quality:''))
 const liked=state.fav.includes(id)
 stage.querySelector('.trackCaption').innerHTML=info(id)+btn(liked?'check':'plus',liked?'Убрать из избранного':'В избранное','like('+id+')',liked?'saved':'')+dislikeBtn(id)+btn('share-2','Поделиться треком','shareTrack('+id+')')+btn('ellipsis','Управление треком','options('+id+')')
 if(lines.length){
  syncWords(lyricClock())
  if(!wordRaf&&isPlaying())wordRaf=requestAnimationFrame(tickWordLoop)
 }
}
function jump(t){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordSeek(t)
 if(!tracks[id])return;if(!tracks[id].source||usingAudio())audio.currentTime=t
 else if(remote&&tracks[id].d){remote.seekTo(t*1000,true);updateTime(t,tracks[id].d)}
 if(typeof partyChanged==='function')partyChanged(true)
 lastWordTime=t;lastWordStamp=performance.now()
 if(typeof refreshIntegration==='function')refreshIntegration(true)
}
function syncWords(seconds,fromRaf=false){
 if(!fromRaf){lastWordTime=seconds;lastWordStamp=performance.now()}
 if(page!=='words'||!lines.length||!Number.isFinite(seconds))return
 seconds+=lyricShift()
 const k=lines.findLastIndex(l=>l.at<=seconds)
 const box=document.getElementById('words')
 if(!box)return
 if(typeof window!=='undefined'&&window.getSelection?.()?.toString()&&box.contains(window.getSelection().anchorNode))return
 if(k!==activeLine){
  const first=activeLine<0
  activeLine=k
  for(let idx=0;idx<box.children.length;idx++){
   const el=box.children[idx]
   el.classList.toggle('currentLine',idx===k)
   el.classList.toggle('pastLine',k>=0&&idx<k)
   if(idx!==k){
    el.querySelectorAll('.w').forEach(w=>{w.style.setProperty('--p',idx<k?'100%':'0%');w.classList.remove('activeWord');w.classList.toggle('sung',idx<k)})
   }
  }
  const line=box.children[k]
  if(!state.manualScroll){
   const instant=first||state.still||matchMedia('(prefers-reduced-motion: reduce)').matches
   box.scrollTo({top:line?line.offsetTop+line.offsetHeight/2-box.clientHeight*.38:0,behavior:instant?'instant':'smooth'})
  }
 }
 paintWordProgress(seconds)
 if(!fromRaf&&!wordRaf&&isPlaying())wordRaf=requestAnimationFrame(tickWordLoop)
}
async function lyrics(i){
 if(tracks[i]?.discordOnly)return notice('У серверной записи нет локального текста')
 if(i!==id){pop.close();await start(i,menuQueue.length?menuQueue:[i]);if(id!==i)return}
 const token=++wordJob,t=tracks[id];wordId=id;lines=[];wordSource='Ищем текст';directGenius=false
 const params={artist:t.artist,q:t.name,video:+!!t.video,d:t.d||0}
 geniusUrl='https://genius.com/search?'+new URLSearchParams({q:t.artist+' '+t.name})
 wordsHtml='<p>Ищем текст песни…</p>'
 if(page!=='words')previousPage=page
 go('words')
 if(!state.still&&typeof view!=='undefined'&&view.animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
  view.animate([{opacity:.55,transform:'translateY(12vh) scale(.93)'},{opacity:1,transform:'none'}],{duration:320,easing:'cubic-bezier(.16,1,.3,1)'})
 if(!t.source&&state.disableFileCovers){wordSource='Локальный текст';wordsHtml='<p>Выберите файл .lrc или .txt с текстом песни.</p>';draw();return}
 const off=typeof offlineEntry==='function'?offlineEntry(t):null
 if(off?.hasLyrics){
  try{
   const lr=await fetch('/api/offline/lyrics/'+off.id).then(r=>r.json())
   if(token===wordJob&&page==='words'&&id===wordId&&(lr.synced||lr.text)){
    lines=parseSyncedLines(lr.synced||'',t.d||0)
    wordsHtml=lines.length?renderSyncedHtml(lines):'<p class="lyrics">'+esc(lr.text)+'</p>'
    wordSource=lr.source||'Офлайн-текст'
    draw();return
   }
  }catch{}
 }
 try{
 callApi('genius',params).then(g=>{
  if(token!==wordJob||id!==i||!g.direct)return
  geniusUrl=g.url;directGenius=true
  const a=document.getElementById('geniusLink');if(a){a.href=g.url;a.textContent='Genius ↗'}
 }).catch(()=>{})
 const r=await callApi('lyrics',params)
 if(token!==wordJob||page!=='words'||id!==wordId)return
 lines=parseSyncedLines(r.synced||'',t.d||0)
 wordsHtml=lines.length?renderSyncedHtml(lines):'<p class="lyrics">'+esc(r.text||(r.instrumental?'Инструментальная композиция':'Текст не найден'))+'</p>'
 wordSource=r.source||'Текст не найден'
 }catch{if(token!==wordJob)return;wordSource='Текст недоступен';wordsHtml='<p>Текст недоступен</p>'}
 if(page==='words')draw()
}
function setAccent(value){state.accent=value;save();applyAppearance();draw()}
function setSleep(minutes){
 clearTimeout(sleepTimer);sleepChoice=minutes;sleepAt=0
 if(minutes){sleepAt=Date.now()+minutes*60000;sleepTimer=setTimeout(()=>{if(isPlaying())toggle();sleepAt=0;if(pop.open&&mode==='studio')studioPanel();notice('Таймер сна завершён')},minutes*60000)}
 draw()
}

function encodeListCopy(name,items){
 const bytes=new TextEncoder().encode(JSON.stringify([String(name).slice(0,50),...items]))
 return '#playlist='+btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
function shareListCopy(){
 const [name,...saved]=state.lists[page],ids=listMetaOf(name).rule?smartTracks(listMetaOf(name).rule):saved
 const items=ids.map(netTrack).map(safeTrack).filter(Boolean)
 if(!items.length||items.length>30)return notice('Выберите плейлист с 1–30 сетевыми треками')
 const token=encodeListCopy(name,items)
 const value=location.protocol==='https:'?location.origin+location.pathname+token:token
 modal('Поделиться копией','<p>В копии '+items.length+' из '+ids.length+' треков. Личные файлы не передаются. Любой, у кого есть код, сможет сохранить копию. Вставьте его в разделе «Совместные плейлисты».</p><input class="shareLinkBox" readonly value="'+esc(value)+'" onclick="this.select()"><button class="cta" onclick="copyListCode(this.previousElementSibling)">Скопировать</button>')
}
async function copyListCode(input){
 try{await navigator.clipboard.writeText(input.value);notice('Скопировано')}
 catch{input.select();notice('Скопируйте выделенный код')}
}
function openListCopy(value){
 try{
  const token=value.trim().match(/#playlist=([a-zA-Z0-9_-]{1,65536})$/)?.[1]
  if(!token)throw Error()
  const bytes=Uint8Array.from(atob(token.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
  const list=JSON.parse(new TextDecoder().decode(bytes))
  if(!Array.isArray(list)||typeof list[0]!=='string'||list.length<2||list.length>31)throw Error()
  const items=list.slice(1).map(safeTrack)
  if(items.some(t=>!t))throw Error()
  showCollection(list[0].trim().slice(0,50)||'Плейлист',friendTrackIds(items),'Копия плейлиста. Ваши изменения останутся у вас.')
 }catch{notice('Не удалось прочитать копию плейлиста')}
}

let listTerm='',listSort='',lastPick=-1,selectedRows=new Set()
function resetListView(){listTerm='';listSort='';lastPick=-1;selectedRows.clear()}
function filteredTracks(ids){
 const words=listTerm.toLowerCase().trim().split(/\s+/)
 const out=ids.filter(i=>tracks[i]&&!tracks[i].removed&&words.every(w=>(tracks[i].artist+' '+tracks[i].name).toLowerCase().includes(w)))
 if(listSort==='artist'||listSort==='name')out.sort((a,b)=>String(tracks[a][listSort]).localeCompare(String(tracks[b][listSort]),'ru'))
 if(listSort==='reverse')out.reverse()
 return out
}
function listBar(list){
 const meta=list?listMetaOf(list[0]):{}
 return '<div class="chips libFilters"><input id="insideSearch" placeholder="Поиск в списке" aria-label="Поиск в списке" value="'+esc(listTerm)+'" oninput="filterList(this)"><select aria-label="Сортировка" onchange="listSort=this.value;draw()">'+[['','По умолчанию'],['reverse','Обратный порядок'],['artist','Исполнитель'],['name','Название']].map(([k,t])=>'<option value="'+k+'" '+(listSort===k?'selected':'')+'>'+t+'</option>').join('')+'</select><button onclick="batchActions()">Выбрать · '+selectedRows.size+'</button>'+(list?'<button onclick="organizeList()">Папка и история</button>'+(meta.rule?'<button onclick="smartEditor(page)">Правила</button>':''):'')+'</div>'
}
function filterList(el){
 listTerm=el.value
 const list=state.lists[page],rule=list&&listMetaOf(list[0]).rule
 const ids=filteredTracks(rule?smartTracks(rule):list?list.slice(1):state.fav)
 const count=document.getElementById('listCount')
 if(count)count.textContent=ids.length
 document.getElementById('trackResults').innerHTML=rows(ids)
 icons()
}
function pickRow(e,i){
 if((typeof page==='number'||page==='fav')&&(e.shiftKey||e.ctrlKey||e.metaKey||selectedRows.size)){
  const a=shown.indexOf(lastPick),b=shown.indexOf(i)
  if(e.shiftKey&&a>=0)for(const n of shown.slice(Math.min(a,b),Math.max(a,b)+1))selectedRows.add(n)
  else if(selectedRows.has(i))selectedRows.delete(i);else selectedRows.add(i)
  lastPick=i
  for(const el of view.querySelectorAll('.row[data-track]'))el.classList.toggle('picked',selectedRows.has(+el.dataset.track))
  const button=view.querySelector('.libFilters button')
  if(button)button.textContent='Выбрать · '+selectedRows.size
  return
 }
 selectTrack(i)
}
function batchActions(){
 modal('Выбор треков','<p>Ctrl добавляет трек, Shift выделяет диапазон. Выбрано '+selectedRows.size+'.</p><div class="chips"><button onclick="selectedRows=new Set(shown);pop.close();draw()">Все видимые</button><button onclick="selectedRows.clear();pop.close();draw()">Снять выбор</button>'+(selectedRows.size?'<button onclick="applyBatch(-1)">В очередь</button>':'')+'</div>'+ (selectedRows.size?state.lists.map(([name],k)=>listMetaOf(name).rule?'':'<button class="nav" onclick="applyBatch('+k+')">'+ic('plus')+esc(name)+'</button>').join(''):''))
}
function applyBatch(k){
 if(k<0){queue=[...new Set([...queue,...selectedRows])];syncQueueState()}
 else{const l=state.lists[k];recordList(l);l.push(...[...selectedRows].filter(i=>!l.includes(i)));save()}
 selectedRows.clear();pop.close();draw()
}
function smartTracks(rule){
 const plays=new Map(),skip=new Set(),since=Date.now()-Number(rule.days)*86400000
 for(const e of journal){
  if(rule.days&&e.at<since)continue
  const key=songFingerprint(e)
  if(e.skip)skip.add(key);else if(e.seconds>0)plays.set(key,(plays.get(key)||0)+1)
 }
 const seen=new Set()
 return [...new Set([...state.fav,...state.recent,...state.lists.flatMap(l=>l.slice(1))])].filter(i=>{
  const t=tracks[i];if(!t||t.removed||isDisliked(i))return false
  const key=waveKey(i)
  if(seen.has(key)||rule.clean&&skip.has(key)||(plays.get(key)||0)<rule.plays||rule.days&&!plays.has(key))return false
  if(rule.genre&&!String(t.genre||songStyle(i)).toLowerCase().includes(rule.genre.toLowerCase()))return false
  if(rule.artist&&!String(t.artist).toLowerCase().includes(rule.artist.toLowerCase()))return false
  seen.add(key);return true
 })
}
function smartEditor(k=-1){
 const name=state.lists[k]?.[0]||'',r=listMetaOf(name).rule||{}
 modal('Умный плейлист','<form class="editor" onsubmit="event.preventDefault();saveRule(this,'+k+')"><label>Название<input name="nick" required maxlength="60" value="'+esc(name)+'" '+(k>=0?'readonly':'')+'></label><label>Жанр<input name="genre" maxlength="60" value="'+esc(r.genre||'')+'"></label><label>Исполнитель<input name="artist" value="'+esc(r.artist||'')+'"></label><label>Прослушиваний от<input name="plays" type="number" min="0" max="6500" value="'+(Number(r.plays)||0)+'"></label><label>Период прослушиваний в днях · 0 за всё время<input name="days" type="number" min="0" max="3650" value="'+(Number(r.days)||0)+'"></label><label><input type="checkbox" name="clean" '+(r.clean?'checked':'')+'> Без пропусков</label><button class="cta">Сохранить</button></form>')
}
function saveRule(form,k){
 const name=form.nick.value.trim()
 if(!name||Object.hasOwn(Object.prototype,name)||k<0&&state.lists.some(l=>l[0]===name))return notice('Выберите другое название')
 const rule={genre:form.genre.value.trim(),artist:form.artist.value.trim(),plays:+form.plays.value,days:+form.days.value,clean:form.clean.checked}
 state.listMeta??={}
 state.listMeta[name]={...listMetaOf(name),rule}
 if(k<0)k=state.lists.push([name])-1
 save();go(k)
}
function recordList(l){
 const key=privateStudioKey('revisions')
 const entry={name:l[0],at:Date.now(),items:l.slice(1).map(i=>({key:tracks[i]?.key,track:netTrack(i)}))}
 studioStore(key,[entry,...studioRead(key,[])].slice(0,15))
}
function organizeList(){
 const [name,...ids]=state.lists[page],meta=listMetaOf(name)
 const dup=ids.length-new Set(ids.map(waveKey)).size
 modal('Папка и история','<form class="editor" onsubmit="event.preventDefault();organizeSave(this)"><label>Папка<input name="folder" value="'+esc(meta.folder||'')+'" maxlength="50"></label><label><input name="pin" type="checkbox" '+(meta.pin?'checked':'')+'> Закрепить</label><button class="cta">Применить</button></form>'+(dup?'<button class="nav" onclick="dedupList()">Убрать дубли · '+dup+'</button>':'')+'<h3>Сохранить прошлую версию как копию</h3>'+studioRead(privateStudioKey('revisions'),[]).filter(x=>x.name===name).map(x=>'<button class="nav" onclick="revisionCopy('+x.at+')">'+new Date(x.at).toLocaleString('ru')+' · '+x.items.length+'</button>').join(''))
}
function revisionCopy(at){
 const rev=studioRead(privateStudioKey('revisions'),[]).find(x=>x.at===at)
 if(!rev)return
 const ids=rev.items.map(x=>tracks.findIndex(t=>t.key===x.key)>=0?tracks.findIndex(t=>t.key===x.key):registerFriendTrack(x.track))
 showCollection(rev.name+' · копия',ids,'Предыдущая версия списка')
}
function dedupList(){
 const l=state.lists[page];recordList(l)
 const seen=new Set()
 state.lists[page]=[l[0],...l.slice(1).filter(i=>{const key=waveKey(i);if(seen.has(key))return false;seen.add(key);return true})]
 save();pop.close();draw()
}
function organizeSave(form){
 const name=state.lists[page][0]
 ;(state.listMeta??={})[name]={...listMetaOf(name),folder:form.folder.value.trim(),pin:form.pin.checked}
 save();pop.close();shelf()
}
function shelf(){
 const groups=new Map()
 state.lists.forEach(([n],k)=>{
  const meta=listMetaOf(n),folder=meta.pin?'★ Закреплено':meta.folder||'Плейлисты'
  if(!groups.has(folder))groups.set(folder,[])
  groups.get(folder).push('<button class="nav" onclick="go('+k+')">'+ic('list-music')+esc(n)+'</button>')
 })
 modal('Папки и подписки',[...groups].sort(([a],[b])=>Number(b.startsWith('★'))-Number(a.startsWith('★'))||a.localeCompare(b)).map(([folder,items])=>'<h3>'+esc(folder)+'</h3>'+items.join('')).join('')+'<h3>Исполнители</h3>'+(state.follows||[]).map((a,k)=>'<button class="nav" onclick="pop.close();openArtistCard({name:state.follows['+k+'],source:&quot;dz&quot;})">'+esc(a)+'</button>').join('')+'<h3>Альбомы</h3>'+(state.albums||[]).map((a,k)=>'<button class="nav" onclick="openSavedAlbum('+k+')">'+esc(a.name)+'</button>').join(''))
}
function toggleFollow(){
 const name=artistProfile?.name||artistName
 const set=new Set(state.follows||[])
 if(set.has(name))set.delete(name);else set.add(name)
 state.follows=[...set];save();draw()
}
function toggleAlbum(){
 const name=albumData.artist+' — '+albumData.title
 state.albums??=[]
 if(state.albums.some(a=>a.name===name))state.albums=state.albums.filter(a=>a.name!==name)
 else state.albums.push({name,items:albumTracks.map(netTrack).filter(Boolean)})
 save();draw()
}
function openSavedAlbum(k){
 const a=state.albums[k];showCollection(a.name,friendTrackIds(a.items),'Сохранённый альбом')
}

function choosePlayerView(){
 modal('Режим плеера',[['lyrics','Текст'],['cover','Обложка'],['cinema','Кино'],['karaoke','Караоке']].map(([key,name])=>'<button class="nav" data-view="'+key+'" onclick="state.playerView=this.dataset.view;save();pop.close();draw()">'+ic((state.playerView||'lyrics')===key?'check':'circle')+name+'</button>').join('')+'<button class="nav" onclick="openAtmosphere()">'+ic('radio')+'Atmosphere</button>')
}
