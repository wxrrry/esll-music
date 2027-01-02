const tracks=[]
function readLibrary(){
 try{
  const s=JSON.parse(localStorage[libraryKey('esll1')]||'null')
  if(!s||typeof s!=='object'||Array.isArray(s))return null
  for(const field of ['fav','recent','remote','lists'])if(!Array.isArray(s[field]))s[field]=[]
  s.lists=s.lists.filter(Array.isArray)
  return s
 }catch{
  try{localStorage.esllRecovery=localStorage[libraryKey('esll1')]}catch{}
  return null
 }
}
let state=readLibrary()||{version:2,user:'Слушатель',fav:[],recent:[],lists:[],remote:[]}
state.noClips??=true
state.reactiveWave??=true
if(state.version!==2){
 const migrate=ids=>ids.filter(i=>i>=6).map(i=>i-6)
 state.fav=migrate(state.fav);state.recent=migrate(state.recent)
 state.lists=state.lists.map(([name,...ids])=>[name,...migrate(ids)]).filter(([name,...ids])=>ids.length||!['Ночной город','Фокус','В дороге'].includes(name))
 historyItems=historyItems.filter(h=>!h.t||h.t.source);storeHistory()
 state.version=2
}
let page='home',id=-1,offset=0,queue=[],shuffle=false,repeat='off',mode='',shown=[],mix=false,navHistory=['home'],navIndex=0,navigatingHistory=false,pendingResumeTime=0,lastResumeSave=0
function repeatMode(){return repeat===true?'one':repeat===false?'off':(repeat||'off')}
function cycleRepeat(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive()){const r=repeatMode();discordCommand('repeat',r==='off'?'all':r==='all'?'one':'off');return}
 const cur=repeatMode()
 repeat=cur==='off'?'all':cur==='all'?'one':'off'
 saveResume(true);draw()
 notice(repeat==='one'?'Повтор трека':repeat==='all'?'Повтор очереди':'Повтор выключен')
}
function listMetaOf(name){return state.listMeta&&Object.hasOwn(state.listMeta,name)?state.listMeta[name]||{}:{}}
function playlistArt(name,firstTrackIdx){
 const meta=listMetaOf(name)
 if(meta.cover?.startsWith('data:image/'))return '<img class="art" alt="" src="'+esc(meta.cover)+'">'
 return firstTrackIdx!==undefined&&tracks[firstTrackIdx]?art(firstTrackIdx):'<span class="art badge neutral">'+ic('list-music')+'</span>'
}
const offlineMap=new Map()
async function loadOfflineList(){
 if(typeof isWebMode==='function'&&isWebMode())return
 try{
  const r=await fetch('/api/offline',{cache:'no-store'})
  if(!r.headers.get('content-type')?.includes('json'))return
  const {items}=await r.json()
  offlineMap.clear()
  for(const it of (items||[])){
   offlineMap.set(it.key,it)
   if(it.local){
    const obj={
     key:it.key,
     offlineId:it.id,
     localSaved:true,
     fxKey:it.fxKey||it.key,
     name:it.name,
     artist:it.artist,
     album:it.album||'',
     cover:it.hasCover?'/api/offline/cover/'+it.id:'',
     d:it.d||0,
     url:'/api/offline/file/'+it.id
    }
    const existing=tracks.find(t=>t.key===it.key)
    if(existing){
     existing.url=obj.url
     existing.offlineId=obj.offlineId
     existing.localSaved=true
     existing.removed=false
     if(!existing.cover&&obj.cover)existing.cover=obj.cover
     if(!existing.d&&obj.d)existing.d=obj.d
    }else tracks.push(obj)
   }
  }
  if(page==='local'||page==='fav'||page==='recent'||typeof page==='number')draw()
 }catch{}
}
async function removeLocalTrack(i){
 const t=tracks[i]
 if(!t)return
 if(t.offlineId){
  try{await fetch('/api/offline/remove',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:t.offlineId})})}catch{}
  if(t.key)offlineMap.delete(t.key)
 }
 t.removed=true;t.localSaved=false;t.url=''
 state.fav=state.fav.filter(x=>x!==i)
 state.recent=state.recent.filter(x=>x!==i)
 state.lists=state.lists.map(([n,...ids])=>[n,...ids.filter(x=>x!==i)])
 save();pop.close();draw();notice('Файл удалён с устройства')
}
function offlineEntry(t){return t?.key?offlineMap.get(t.key)||null:null}
function saveResume(force=false){
 if(id<0||!tracks[id]||tracks[id].discordOnly)return
 const now=Date.now()
 if(!force&&now-lastResumeSave<3000)return
 lastResumeSave=now
 const t=tracks[id]
 const pos=typeof discordRemoteActive==='function'&&discordRemoteActive()&&dc.session?discordPosition():pendingResumeTime||((!t.source||usingAudio())&&Number.isFinite(audio.currentTime)?audio.currentTime:Number(seek.value)*(t.d||0)/1000)
 const data={
  track:(t.source||t.localSaved)?t:null,
  key:t.key||'',
  queueTracks:queue.map(i=>tracks[i]).filter(t=>t?.key&&!t.removed&&!t.discordOnly&&(t.source||t.localSaved)).map(t=>{
   const {key,source,ref,name,artist,d,genre,bpm,cover,album,link,access,localSaved,url}=t
   return {key,source,ref,name,artist,d,genre,bpm,cover:cover?.startsWith?.('data:')?'':cover,album,link,access,localSaved,url:localSaved?url:undefined}
  }),
  time:Math.max(0,Math.floor(pos||0)),
  anchor:mix&&typeof waveAnchor!=='undefined'&&tracks[waveAnchor]?.source?tracks[waveAnchor]:null,
  mix,shuffle,repeat,savedAt:now
 }
 try{localStorage[libraryKey('esllResume')]=JSON.stringify(data)}catch{}
}
function restoreResume(){
 try{
  const data=JSON.parse(localStorage[libraryKey('esllResume')]||'null')
  if(!data)return
  shuffle=!!data.shuffle;repeat=data.repeat===true?'one':['off','all','one'].includes(data.repeat)?data.repeat:'off'
  if(data.track?.key){
   const idx=remember(data.track)
   id=idx;mix=!!data.mix
   if(mix&&data.anchor?.key)waveAnchor=remember(data.anchor)
   const q=Array.isArray(data.queueTracks)?data.queueTracks.filter(t=>t?.key).map(remember):Array.isArray(data.queueKeys)?data.queueKeys.map(k=>tracks.findIndex(t=>t.key===k)).filter(i=>i>=0):[]
   queue=[...new Set(q.includes(idx)?q:[idx,...q])]
   if(data.time>3){
    pendingResumeTime=data.time
    pos.textContent=time(data.time)
    if(tracks[idx].d){
     seek.value=Math.min(1000,Math.round(1000*data.time/tracks[idx].d))
     seek.style.setProperty('--v',seek.value/10+'%')
    }
   }
   if(state.autoResume)setTimeout(async()=>{if(typeof discordBeforeAutoResume==='function'&&!await discordBeforeAutoResume())return;if(id===idx&&!isPlaying())start(idx,queue,mix)},800)
  }
 }catch{}
}
function offlineSectionHtml(){
 const items=[...offlineMap.values()].filter(it=>!it.local)
 if(!items.length)return ''
 const rowsHtml=items.map(it=>'<div class="row offlineRow"><button class="track" onclick="playOfflineItem(&quot;'+esc(it.key)+'&quot;)">'+(it.hasCover?'<img class="art" src="/api/offline/cover/'+esc(it.id)+'" alt="">':it.cover?'<img class="art" src="'+esc(it.cover)+'" alt="">':'<span class="art badge neutral">'+ic('download')+'</span>')+'<span class="cut"><b>'+esc(it.name)+'</b><small>'+esc(it.artist)+' · '+(it.size/(1024*1024)).toFixed(1)+' МБ'+(it.hasLyrics?' · текст':'')+'</small></span></button><span class="sourceTag">Офлайн</span><small>'+(it.d?time(it.d):'—')+'</small>'+btn('trash-2','Удалить из офлайна','removeOfflineTrack(&quot;'+esc(it.id)+'&quot;,&quot;'+esc(it.key)+'&quot;)')+'</div>').join('')
 return '<div class="title"><h2>Офлайн<em>-кэш</em></h2><small style="color:var(--sub)">'+items.length+' треков</small></div>'+rowsHtml+'<br>'
}
function playOfflineItem(key){
 const it=offlineMap.get(key);if(!it)return
 let i=tracks.findIndex(t=>t.key===key)
 if(i===-1)i=tracks.push({key:it.key,name:it.name,artist:it.artist,album:it.album,cover:it.cover,d:it.d,source:'au'})-1
 start(i,[i])
}
async function saveOfflineTrack(i){
 const t=tracks[i],ver=resolved(i)||t
 if(!t?.key)return notice('Локальный файл уже на устройстве')
 const url=audiusTrack(ver)?'https://api.audius.co/v1/tracks/'+ver.ref+'/stream?app_name=esll-music':''
 if(!url&&!ver.clip)return notice('Офлайн-сохранение доступно для Audius и прямых аудиопотоков')
 try{
  notice('Сохраняем трек офлайн…')
  let audioUrl=url
  if(!audioUrl&&ver.clip){
   const d=await loadClip(ver.clip)
   audioUrl=d?.url||''
  }
  let lyricsObj=null
  try{
   const lr=await callApi('lyrics',{artist:t.artist,q:t.name,video:+!!t.video,d:t.d||0})
   if(lr&&(lr.synced||lr.text))lyricsObj={synced:lr.synced||'',text:lr.text||'',source:lr.source||'Офлайн-текст'}
  }catch{}
  const r=await fetch('/api/offline/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:t.key,url:audioUrl,name:t.name,artist:t.artist,album:t.album||'',cover:artUrl(t),d:t.d||0,lyrics:lyricsObj})})
  const data=await r.json()
  if(!r.ok||data.error)throw Error(data.error||'Ошибка сохранения')
  offlineMap.set(data.item.key,data.item)
  pop.close();draw()
  notice('Сохранено офлайн · '+(data.item.size/(1024*1024)).toFixed(1)+' МБ')
 }catch(e){notice(e.message||'Не удалось сохранить офлайн')}
}
async function removeOfflineTrack(offId,key){
 try{
  await fetch('/api/offline/remove',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:offId})})
  offlineMap.delete(key);pop.close();draw();notice('Удалено из офлайн-кэша')
 }catch{notice('Не удалось удалить')}
}
const BRAND_MARK='<svg viewBox="0 0 36 36" fill="none" aria-hidden="true"><path d="M16.2 6.5L10.3 29.5" stroke="currentColor" stroke-width="5.2" stroke-linecap="round"/><path d="M25.7 6.5L19.8 29.5" stroke="currentColor" stroke-width="5.2" stroke-linecap="round"/></svg>'
function syncNavArrows(){
 const b=document.getElementById('navBackBtn'),f=document.getElementById('navFwdBtn')
 if(b)b.disabled=navIndex<=0
 if(f)f.disabled=navIndex>=navHistory.length-1
}
function navBack(){if(navIndex<=0)return;navigatingHistory=true;go(navHistory[--navIndex]);navigatingHistory=false}
function navForward(){if(navIndex>=navHistory.length-1)return;navigatingHistory=true;go(navHistory[++navIndex]);navigatingHistory=false}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
tracks.push(...(state.remote||[]))
if(state.noClips)for(const t of tracks)if(t.match&&isFragment(t.match))delete t.match
function persistLibrary(){
 const useful=new Set([...state.fav,...state.recent,...state.lists.flatMap(l=>l.slice(1))])
 const remote=[],map=new Map()
 tracks.forEach((t,i)=>{if((t.source||t.localSaved)&&!t.removed&&!t.discordOnly&&useful.has(i))map.set(i,remote.push(t)-1)})
 const pack=ids=>ids.filter(i=>map.has(i)).map(i=>map.get(i))
 try{localStorage[libraryKey('esll1')]=JSON.stringify({...state,...globalSound(),remote,fav:pack(state.fav),recent:pack(state.recent),lists:state.lists.map(([name,...ids])=>[name,...pack(ids)])});return true}catch{healthEvent('storage');notice('Недостаточно места в браузере для сохранения');return false}
}
const save=()=>{
 if(!persistLibrary())return false
 if(typeof scheduleEsllSync==='function')scheduleEsllSync()
 return true
}
const icons=()=>lucide.createIcons(),ic=(n,c='')=>'<i data-lucide="'+n+'" class="'+c+'"></i>',btn=(n,t,fn,c='')=>'<button title="'+t+'" aria-label="'+t+'" class="'+c+'" onclick="'+fn+'">'+ic(n)+'</button>',art=i=>trackArt(tracks[i],i),time=d=>!d&&d!==0?'—':Math.floor(d/60)+':'+String(Math.floor(d%60)).padStart(2,'0'),info=i=>'<span class="cut"><b>'+esc(tracks[i].name)+'</b><small>'+esc(tracks[i].artist)+'</small></span>'
const pages={home:['house','Главная'],all:['compass','Обзор'],fav:['heart','Избранное'],recent:['history','Недавние'],local:['folder','Мои файлы'],queue:['list-music','Очередь'],search:['search','Результаты поиска']}

function nav(p){return btn(pages[p][0],pages[p][1],"go('"+p+"')","nav "+p+(p===page?" active":""))}
function library(){
 modal('Медиатека',libraryContents(false),'library')
}
function openMobileLibrary(){
 if(page!=='library'&&navHistory[navIndex-1]==='library')return navBack()
 go('library')
}
function renderLibrary(){
 shown=[]
 view.innerHTML='<section class="libraryPage" aria-labelledby="libraryTitle"><h1 id="libraryTitle">Медиатека</h1>'+libraryContents(true)+'</section>'
}
function libraryContents(mobile){
 const favCount=state.fav.length
 const recentCount=state.recent.length
 const filesCount=tracks.filter(t=>!t.source&&!t.removed).length+offlineMap.size
 const showFiles=filesCount>0||!(typeof isWebMode==='function'&&isWebMode())
 const listsHtml=state.lists.length
  ?'<div class="libLists">'+state.lists.map(([n,i,...rest],k)=>'<button class="libRow" onclick="go('+k+')">'+playlistArt(n,i)+'<span class="cut"><b>'+esc(n)+'</b><small>'+(listMetaOf(n).rule?'Умный плейлист':'Треков · '+(i===undefined?0:rest.length+1))+'</small></span>'+ic('chevron-right','libArrow')+'</button>').join('')+'</div>'
  :'<div class="libEmpty">'+ic('list-music')+'<b>Плейлистов пока нет</b><small>Создайте подборку или импортируйте ссылку из Spotify, Apple Music или Яндекс Музыки.</small></div>'
 const actions='<div class="libActions">'
  +'<button class="cta" onclick="createList()">'+ic('plus')+(mobile?'Создать':'Создать плейлист')+'</button>'
  +'<button class="libSecBtn" onclick="importBox()">'+ic('list-plus')+(mobile?'Импорт':'Импорт по ссылке')+'</button></div>'
 const tools=mobile
  ?'<div class="libraryTools">'+[
   ['sparkles','Умный плейлист','smartEditor()'],['folder','Папки и подписки','shelf()'],
   ['trash-2','Корзина','openTrash()'],['database','Копии','archivePanel()']
  ].map(([icon,label,action])=>'<button onclick="'+action+'">'+ic(icon)+label+'</button>').join('')+'</div>'
  :'<div class="chips"><button onclick="smartEditor()">Умный плейлист</button><button onclick="shelf()">Папки и подписки</button><button onclick="openTrash()">Корзина</button><button onclick="archivePanel()">Копии</button></div>'
 return '<div class="libSheet">'
  +'<div class="libQuick">'
   +'<button class="libTile fav" onclick="go(&quot;fav&quot;)"><span class="libIcon">'+ic('heart')+'</span><span class="cut"><b>Любимые</b><small>Треков · '+favCount+'</small></span></button>'
   +'<button class="libTile" onclick="go(&quot;recent&quot;)"><span class="libIcon">'+ic('history')+'</span><span class="cut"><b>История</b><small>Треков · '+recentCount+'</small></span></button>'
   +(showFiles?'<button class="libTile wide" onclick="go(&quot;local&quot;)"><span class="libIcon">'+ic('folder')+'</span><span class="cut"><b>Мои файлы и офлайн</b><small>Сохранено · '+filesCount+'</small></span>'+ic('chevron-right','libArrow')+'</button>':'')
  +'</div>'
  +'<div class="libHead"><b>Плейлисты</b><span class="libCount">'+state.lists.length+'</span></div>'
  +(mobile?actions:tools)
  +listsHtml
  +(mobile?tools:actions)
 +'</div>'
}
function findTracks(){pop.close();showFinder();query.focus();query.select()}
let libraryScroll=0
function go(p){
 if(page==='library'&&p!==page)libraryScroll=view.scrollTop
 if(p!==page)resetListView()
 if(page!==p&&!state.still&&typeof view.animate==='function'&&!matchMedia('(prefers-reduced-motion: reduce)').matches)view.animate([{opacity:.55,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:210,easing:'ease-out'})
 if(p==='queue')return toggleQueueDrawer(true)
 if(queueDrawerOpen)toggleQueueDrawer(false)
 if(!navigatingHistory&&p!==page){
  navHistory=navHistory.slice(0,navIndex+1)
  navHistory.push(p)
  if(navHistory.length>40)navHistory.shift()
  navIndex=navHistory.length-1
 }
 if(typeof p==='number')prepare(state.lists[p].slice(1,6),true);hideFinder();found=[];searchStatus='';page=p;query.value='';side.classList.remove('open');pop.close();view.scrollTop=0;draw()
 if(p==='library'&&navigatingHistory)view.scrollTop=libraryScroll
}
function trackSig(t){
 if(!t)return ''
 return String(t.artist||'').trim().toLowerCase()+'|'+String(t.name||'').trim().toLowerCase()
}
function isDisliked(i){
 const t=tracks[i],list=state.disliked
 if(!t||!Array.isArray(list)||!list.length)return false
 const sig=trackSig(t)
 return Boolean((t.key&&list.includes(t.key))||(sig&&list.includes(sig)))
}
function dislikeBtn(i){
 const off=isDisliked(i)
 return btn('heart-off',off?'Вернуть в рекомендации':'Не предлагать трек','dislike('+i+')','dislikeBtn'+(off?' on':''))
}
function dislike(i){
 if(i<0||!tracks[i])return
 const t=tracks[i],sig=trackSig(t)
 state.disliked=Array.isArray(state.disliked)?state.disliked:[]
 const keys=[t.key,sig].filter(Boolean)
 const was=isDisliked(i)
 if(was){
  state.disliked=state.disliked.filter(k=>!keys.includes(k))
  save();draw()
  if(!results.hidden&&typeof renderResults==='function')renderResults()
  notice('Трек снова доступен в рекомендациях')
  return
 }
 for(const k of keys)if(!state.disliked.includes(k))state.disliked.push(k)
 state.fav=state.fav.filter(x=>x!==i)
 if(typeof waveIds!=='undefined'&&Array.isArray(waveIds))waveIds=waveIds.filter(x=>x!==i)
 if(i!==id)queue=queue.filter(x=>x!==i)
 save()
 if(typeof scheduleWave==='function')scheduleWave()
 notice('Трек скрыт из рекомендаций')
 if(!results.hidden&&typeof renderResults==='function')renderResults()
 if(i===id){
  if(queue.length>1)step(1)
  else{try{if(typeof usingAudio==='function'&&usingAudio())audio.pause();else if(typeof remote!=='undefined'&&remote)remote.pauseVideo?.()}catch{};draw()}
 }else draw()
}
function heart(i){return btn('heart',state.fav.includes(i)?'Убрать из избранного':'В избранное','like('+i+')',state.fav.includes(i)?'on':'')}
function like(i){
 if(tracks[i]?.discordOnly)return
 if(i<0)return
 const adding=!state.fav.includes(i)
 state.fav=adding?[i,...state.fav]:state.fav.filter(x=>x!==i)
 if(adding&&tracks[i]&&Array.isArray(state.disliked)){
  const t=tracks[i],sig=trackSig(t)
  state.disliked=state.disliked.filter(k=>k!==t.key&&k!==sig)
 }
 save();draw()
 if(!results.hidden&&typeof renderResults==='function')renderResults()
 scheduleWave()
}
let dragTrackIdx=-1
function onRowDragStart(e,i){dragTrackIdx=i;e.dataTransfer.effectAllowed='copyMove';e.dataTransfer.setData('application/x-esll-track',String(i));e.currentTarget.classList.add('dragging')}
function onRowDragOver(e){if(dragTrackIdx<0)return;e.preventDefault();e.currentTarget.classList.add('dragOver')}
function onRowDragLeave(e){e.currentTarget.classList.remove('dragOver')}
function onRowDrop(e,target){
 e.preventDefault();e.currentTarget.classList.remove('dragOver')
 if(dragTrackIdx<0||dragTrackIdx===target){dragTrackIdx=-1;return}
 const from=dragTrackIdx;dragTrackIdx=-1
 const isPl=typeof page==='number'
 const arr=page==='queue'?queue:isPl?state.lists[page]:null
 if(!arr)return
 if(isPl&&listMetaOf(arr[0]).rule)return
 if(isPl)recordList(arr)
 const offsetIdx=isPl?1:0
 const fromPos=arr.indexOf(from,offsetIdx)
 const toPos=arr.indexOf(target,offsetIdx)
 if(fromPos<offsetIdx||toPos<offsetIdx)return
 const [moved]=arr.splice(fromPos,1)
 arr.splice(toPos,0,moved)
 save();draw()
}
function onRowDragEnd(e){dragTrackIdx=-1;document.querySelectorAll('.dragging,.dragOver').forEach(el=>el.classList.remove('dragging','dragOver'))}
function rowSource(i){
 const t=tracks[i],version=i===id&&!activeFile&&isPlaying()?resolved(i):null
 const label=version?provider(version):t.source==='dz'?'':sourceLabel(i)
 return label?'<span class="sourceTag">'+esc(label)+'</span>':''
}
function rows(ids){
 shown=ids
 if(ids.length>160){
  requestAnimationFrame(refreshLongTracks)
  return '<div id="longTracks" data-from="0">'+rowBatch(ids.slice(0,80))+'</div>'
 }
 return rowBatch(ids)
}
function refreshLongTracks(){
 const root=document.getElementById('longTracks')
 if(!root||!root.firstElementChild)return
 const h=root.firstElementChild.getBoundingClientRect().height
 if(!h)return
 const delta=view.getBoundingClientRect().top-root.getBoundingClientRect().top
 const from=Math.min(Math.max(0,shown.length-80),Math.max(0,Math.floor(delta/h)-20))
 const to=Math.min(shown.length,from+Math.max(80,Math.ceil(view.clientHeight/h)+40))
 root.style.paddingTop=from*h+'px'
 root.style.paddingBottom=(shown.length-to)*h+'px'
 if(+root.dataset.from===from&&root.childElementCount===to-from)return
 root.dataset.from=from
 root.innerHTML=rowBatch(shown.slice(from,to))
 icons()
}
let scrollFrame=0
view.addEventListener('scroll',()=>{
 if(!scrollFrame)scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;refreshLongTracks()})
},{passive:true})
function rowBatch(ids){
 return ids.map(i=>'<div data-track="'+i+'" class="row '+(id===i?'current':'')+(selectedRows.has(i)?' picked':'')+'"'+' draggable="true" ondragstart="onRowDragStart(event,'+i+')" ondragover="onRowDragOver(event)" ondragleave="onRowDragLeave(event)" ondrop="onRowDrop(event,'+i+')" ondragend="onRowDragEnd(event)"><button class="track" onclick="pickRow(event,'+i+')">'+art(i)+info(i)+'</button>'+rowSource(i)+versionButton(i)+orderTools(i)+heart(i)+dislikeBtn(i)+'<small>'+(tracks[i].d?time(tracks[i].d):'—')+'</small>'+btn('ellipsis','Управление треком','options('+i+')')+'</div>').join('')||'<p>Здесь пока нет треков.</p>'
}
const playerFooter=document.querySelector('footer')
const playerHome=document.createComment('player')
playerFooter.before(playerHome)
const refreshRibbon=mountRibbon()
function draw(){
 if(typeof selectTrackSound==='function')selectTrackSound(tracks[id])
 if(page!=='words'&&playerFooter.parentElement!==playerHome.parentElement)playerHome.after(playerFooter)
 document.body.classList.toggle('expanded',page==='words')
 if(page!=='words'&&typeof stopWordLoop==='function')stopWordLoop()
renderAvatar()

side.innerHTML=[
 '<button class="brand" title="esll // music" aria-label="esll // music" onclick="go(&quot;home&quot;)">',BRAND_MARK,'</button>',
 '<div class="railGroup">',
 nav('home'),
 btn('user-round','Профиль','profile()','nav '+(page==='profile'?'active':'')+((typeof incomingFriendRequests==='function'&&incomingFriendRequests().length)?' hasBadge':'')),
 btn('search','Поиск','findTracks()','nav'),
 btn('library','Плейлисты','library()','nav'),
 typeof partyState==='object'?btn('radio','Jam-комната','openParty()','nav '+(partyState?.code?'active':'')):'',
 btn('sparkles','Студия и устройства','studioPanel()','nav'),
 btn('settings','Настройки','settings()','nav '+(page==='settings'?'active':'')),
 '</div>',
 '<div class="line"></div>',
 '<div class="railTiles">',
 nav('fav'),
 nav('recent'),
 nav('local'),
 ...state.lists.map(([n,i],k)=>'<button data-list="'+k+'" title="'+esc(n)+'" class="nav pl '+(page===k?'active':'')+'" onclick="go('+k+')">'+playlistArt(n,i)+'</button>'),
 btn('plus','Создать плейлист','createList()','nav addTile'),
 '</div>',
 '<div class="railSpacer"></div>',
 '<button class="avatar railAvatar'+((typeof incomingFriendRequests==='function'&&incomingFriendRequests().length)?' hasBadge':'')+'" onclick="profile()" title="'+esc((state.user||'Профиль')+(typeof isEsllIdReady==='function'&&isEsllIdReady()?' · ESLL ID':''))+'" aria-label="Профиль">А</button>'
].join('')
renderAvatar();syncNavArrows();if(typeof updateFxButton==='function')updateFxButton()
const mobileTabsEl=document.getElementById('mobileTabs')
if(mobileTabsEl){
 const inc=typeof incomingFriendRequests==='function'?incomingFriendRequests().length:0
 mobileTabsEl.innerHTML=[
  '<button class="'+(page==='home'?'active':'')+'" onclick="go(&quot;home&quot;)">'+ic('home')+'<span>Главная</span></button>',
  '<button onclick="showFinder()">'+ic('search')+'<span>Поиск</span></button>',
  '<button class="'+(page==='library'||page==='fav'||page==='recent'||page==='local'||typeof page==='number'?'active':'')+'" onclick="openMobileLibrary()">'+ic('library')+'<span>Медиатека</span></button>',
  '<button id="mobileQueue" onclick="toggleQueueDrawer()">'+ic('list-music')+'<span>Очередь</span></button>',
  '<button class="'+(page==='profile'||page==='friend'?'active':'')+(inc?' hasBadge':'')+'" onclick="profile()">'+ic('user-round')+'<span>Профиль</span></button>'
 ].join('')
}
if(typeof syncTelegramBackButton==='function')syncTelegramBackButton()
let all=tracks.map((_,i)=>i).filter(i=>!tracks[i].discordOnly),playing=isPlaying()
if(page==='words')renderWords();else if(page==='artist')renderArtist();else if(page==='album')renderAlbum()
else if(page==='home')renderHome()
else if(page==='library')renderLibrary()
else if(page==='profile')renderProfile()
else if(page==='friend')renderFriendProfile()
else if(page==='settings')renderSettings()
else if(page==='wave')view.innerHTML='<div class="title"><h2>Моя волна</h2>'+btn('refresh-cw','Обновить','loadWave(true)','dot')+'</div>'+rows(waveIds)

else{
let list=state.lists[page],ids=list?list.slice(1):({all,fav:state.fav,recent:state.recent,local:all.filter(i=>!tracks[i].source&&!tracks[i].removed),queue,search:all.filter(i=>!tracks[i].removed&&(tracks[i].name+' '+tracks[i].artist).toLowerCase().includes(query.value.toLowerCase().trim()))})[page]
if(list&&listMetaOf(list[0]).rule)ids=smartTracks(listMetaOf(list[0]).rule)
 if(list||page==='fav')ids=filteredTracks(ids)
const plMeta=list?listMetaOf(list[0]):null
const plHead=list?'<div class="plHeader">'+playlistArt(list[0],list[1])+'<div class="plHeadInfo"><small>ПЛЕЙЛИСТ · <span id="listCount">'+(ids.length)+'</span></small><h2>'+esc(list[0])+'</h2>'+(plMeta.desc?'<p>'+esc(plMeta.desc)+'</p>':'')+'</div>'+(ids.length?btn('play','Слушать','selectTrack(shown[0])','round'):'')+'</div>':'<div class="title"><h2>'+esc(pages[page][1])+'</h2>'+(ids.length?btn('play','Слушать','selectTrack(shown[0])','round'):'')+'</div>'
view.innerHTML=plHead+(list||page==='fav'?listBar(list):'')+(list?manageList()+listTools(ids):page==='recent'&&ids.length?'<button class="clearRecent" onclick="state.recent=[];save();draw();scheduleWave()">Очистить историю</button>':page==='queue'&&queue.length?'<div class="chips"><button onclick="shuffleQueue()">Перемешать</button><button onclick="saveQueueAsPlaylist()">Сохранить в плейлист</button><button onclick="clearQueue()">Очистить</button></div>':'')+(page==='local'?offlineSectionHtml()+'<p>Аудио остаётся на устройстве — также можно перетащить файлы прямо в окно. Для поиска обложек используются название и исполнитель.</p><br><button class="cta" onclick="files.click()">Выбрать файлы</button><br><br>':'')+'<div id="trackResults">'+(list&&!ids.length&&!listTerm&&!plMeta.rule?'<p>Найдите песню и нажмите на три точки рядом с ней, чтобы добавить её в плейлист.</p>':rows(ids))+'</div>'}
song.innerHTML=id<0?'<button class="pickSong" onclick="expand()">'+ic('music-2')+'Выбрать трек</button>':'<div class="songMeta"><button onclick="expand()">'+art(id)+info(id)+'</button>'+sourceCredit(id)+'<button id="discordDeviceTag" class="dcDeviceTag" hidden onclick="openDiscordConnect()"></button></div>'+(tracks[id].discordOnly?'':heart(id)+dislikeBtn(id)+(typeof isTelegramApp==='function'&&isTelegramApp()?btn('send','Отправить в чат Telegram','sendTrackToTelegram('+id+')'):'')+btn('share-2','Поделиться треком','shareTrack('+id+')'))
const rm=repeatMode()
buttons.innerHTML=btn('shuffle','Перемешать','toggleQueueShuffle()',shuffle?'on':'')+btn('skip-back','Предыдущий','step(-1)')+btn(starting?'loader':playing?'pause':'play',starting?'Отменить загрузку':playing?'Пауза':'Играть','toggle()',starting?'round starting':'round')+btn('skip-forward','Следующий','step(1)')+btn(rm==='one'?'repeat-1':'repeat',rm==='one'?'Повтор трека':rm==='all'?'Повтор очереди':'Повтор выключен','cycleRepeat()',rm!=='off'?'on':'')
end.textContent=isClip()&&audio.duration?time(audio.duration):tracks[id]?.d?time(tracks[id].d):'—'
refreshIntegration();refreshMedia();if(pop.open&&mode==='big')expand()
refreshRibbon();icons();if(typeof refreshStudio==='function')refreshStudio();if(typeof renderQueueDrawer==='function')renderQueueDrawer();if(typeof syncVideoSlot==='function')requestAnimationFrame(syncVideoSlot);if(typeof discordPaint==='function')discordPaint()}
function shiftCards(d){const n=dailyGroups().filter(g=>!waveDiscordOnly()||g.ids.some(i=>waveDiscordEligible.has(i))).length;if(!n)return;offset=(offset+d+n)%n;draw()}
let mobileAudioUnlocked=false
function unlockMobileAudio(){
 if(mobileAudioUnlocked||typeof audio==='undefined')return
 mobileAudioUnlocked=true
 try{
  audio.playsInline=true
  audio.setAttribute?.('playsinline','')
  if(audio.paused&&!audio.currentSrc){
   audio.src='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA='
   const p=audio.play()
   if(p&&p.then)p.then(()=>{if(audio.src.startsWith('data:audio/wav'))audio.pause()}).catch(()=>{mobileAudioUnlocked=false})
  }
 }catch{mobileAudioUnlocked=false}
}
function selectTrack(i){if(page==='queue')return start(i,queue,mix);start(i,shown)}
function start(i,ids,w=false,retry=false,automatic=false,fromSearch=false){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive()){if(!retry&&!automatic)discordPlayTrack(i,ids,w);return}
 if(tracks[i]?.discordOnly)return notice('Эта запись доступна только в Discord Connect')
 if(!retry&&typeof resetTrackWave==='function'&&(!w||ids!==queue||radioPending))resetTrackWave()
 if(i!==id){pendingResumeTime=0;lostPlayback=null}
 if(!retry)exactSelection=fromSearch?i:-1
 if(!retry&&!automatic)autoSkipped.clear()
 if(!tracks[i])return
 if(!retry&&!automatic)unlockMobileAudio()
 if(typeof overlap!=='undefined'&&overlap&&(!automatic||overlap.next!==i))stopOverlap()
 if(!retry&&typeof endJournal==='function')endJournal(!automatic&&id!==i)
 if(!retry){attempts=new Set();youtubeBackup=null}
 activeFile=null
 resolveJob++;playNote.hidden=true
 audio.pause();closeOnline()
 waitingWave=false
 queue=buildQueue(i,ids,retry||automatic)
 mix=w;id=i;if(!retry)lastCounted=-1;starting=!!tracks[i].source;loadedAudio=-1
 const track=tracks[i]
 if(typeof selectTrackSound==='function')selectTrackSound(track)
 const guest=typeof partyState!=='undefined'&&partyState&&!partyState.isHost&&partyState.track?.key===track.key
 if(!track.source&&typeof partyPrepare==='function')partyPrepare(track)
 const cachedOff=offlineEntry(track)
 if(cachedOff&&!retry){
  partyPrepare(track)
  activeFile={url:'/api/offline/file/'+cachedOff.id,offline:true}
  starting=false;loadedAudio=i
  if(typeof prepareAudioCors==='function')prepareAudioCors(activeFile.url)
  audio.onerror=()=>{if(id===i&&activeFile?.offline){activeFile=null;start(i,ids,w,true)}}
  audio.src=activeFile.url;playAudio();saveResume(true);draw();return
 }
 if(!retry&&fromSearch&&playable(track))delete track.match
 if(!retry&&!guest&&track.source&&!track.match?.manual&&!(fromSearch&&playable(track))){
  activeFile=localVersion(track)
  if(activeFile){
   partyPrepare(track)
   starting=false;loadedAudio=i
   audio.onerror=()=>{if(id===i&&activeFile){activeFile=null;start(i,ids,w,true)}}
   prepareAudioCors(activeFile.url)
   audio.src=activeFile.url;playAudio();draw();return
  }
  restoreSuccess(track)
 }
 if(track.match&&!track.match.manual&&typeof isValidTrackMatch==='function'&&!isValidTrackMatch(track,track.match)){
  delete track.match;save()
 }
 const t=guest&&!retry&&playable(track)?track:resolved(i)
 if(track.source&&(!t||(typeof youtubeBlocked==='function'&&youtubeBlocked()&&youtubeTrack(t))||(fromSearch&&track.source==='yt'&&!track.video)||(!guest&&!retry&&!fromSearch&&!t.manual&&!t.confirmed&&(isFragment(t)||youtubeTrack(t)))||
    (isFragment(t)&&(state.noClips||mix))||(!fromSearch&&failedRecently(t.key))))return resolveBeforePlay(i,queue,w)
 if(tracks[i].source){
  attempts.add(t.key)
  if(isFragment(t))notice('Доступен фрагмент · '+provider(t))
  return playOnline(i,t)
 }
 loadedAudio=i;prepareAudioCors(tracks[i].url);audio.src=tracks[i].url;playAudio();draw()
}
function playAudio(){if(typeof discordRemoteActive==='function'&&discordRemoteActive())return;partyLaunch(()=>audio.play()).catch(e=>{if(e.name!=='AbortError')modal('Ошибка','<p>Браузер не смог воспроизвести файл.</p>')})}
function toggle(){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordToggle()
 lostPlayback=null
 if(typeof radioPending!=='undefined'&&radioPending){resetTrackWave();draw();return}
 if(starting){
  if(typeof partyChanged==='function'){partyStart=0;partyChanged()}
  resolveJob++;starting=false;waitingWave=false;playNote.hidden=true
  closeOnline();audio.pause();loadedAudio=-1;draw();return
 }
 if(id<0)return wave()
 if(tracks[id].source&&!usingAudio()){
  if(!remote)return start(id,queue,mix)
  return remoteToggle()
 }
 if(loadedAudio!==id)return start(id,queue,mix)
 audio.paused?playAudio():audio.pause()
}
function step(d,automatic=false){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive()){if(!automatic)discordCommand(d>0?'next':'previous');return}
 if(automatic)autoSkipped=new Set([id])
 if(!queue.length)return wave()
 const k=queue.indexOf(id),n=queue.length
 if(mix&&d>0&&k===n-1)return continueWave()
 if(d>0&&singleTrackRadio())return trackWave(id,true)
 start(queue[(k+d+n)%n],queue,mix,false,automatic)
}
function modal(title,html,m=''){hideFinder();mode=m;pop.innerHTML='<div class="title"><h2>'+title+'</h2>'+btn('x','Закрыть','pop.close()')+'</div>'+html;if(!pop.open)pop.showModal();syncTelegramBackButton();icons()}
function expand(){if(tracks[id]?.discordOnly)return openDiscordConnect();if(typeof mini!=='undefined'&&mini)toggleMini();if(id<0)return findTracks();if(page==='words')go(previousPage);else lyrics(id)}
function createList(i=-1){modal('Новый плейлист','<form onsubmit="event.preventDefault();make(this.nick.value,'+i+')"><input name="nick" required pattern=".*\\S.*" autofocus placeholder="Название" maxlength="50"><button class="cta">Создать</button></form>')}
function make(n,i){n=n.trim();if(!n||Object.hasOwn(Object.prototype,n)||state.lists.some(l=>l[0]===n))return notice('Выберите другое название');state.lists.push(i<0?[n]:[n,i]);save();go(state.lists.length-1)}
function options(i){if(tracks[i]?.discordOnly)return openDiscordConnect();menuQueue=!results.hidden?[...resultIds]:[...shown];if(!menuQueue.includes(i))menuQueue=[i];modal('Трек',trackTools(i)+'<p>Добавить в плейлист</p>'+state.lists.map(([n,...ids],k)=>'<button class="nav" onclick="editList('+k+','+i+')">'+ic(ids.includes(i)?'minus-circle':'plus-circle')+esc(n)+'</button>').join('')+'<button class="nav" onclick="createList('+i+')">'+ic('plus')+'Новый плейлист</button><button class="nav" onclick="enqueue('+i+')">'+ic('list-plus')+'Играть следующим</button><button class="nav" onclick="enqueueLast('+i+')">'+ic('list-end')+'Добавить в конец очереди</button>')}
function enqueue(i){if(typeof enqueueNext==='function')return enqueueNext(i);if(i!==id){queue=queue.filter(x=>x!==i);queue.splice(queue.indexOf(id)+1,0,i)}pop.close();go('queue')}
function editList(k,i){let l=state.lists[k];if(listMetaOf(l[0]).rule)return notice('Состав задаётся правилами');recordList(l);if(l.includes(i))l.splice(l.indexOf(i),1);else l.push(i);save();pop.close();draw()}
files.onchange=()=>{importFiles(Array.from(files.files));files.value=''}
query.onfocus=showFinder;query.onclick=showFinder;query.oninput=typeSearch;query.onkeydown=finderKey
document.addEventListener('click',e=>{if(!e.target.closest('aside,#menu'))side.classList.remove('open')})
document.onkeydown=shortcuts
monitorStream()
audio.onplaying=()=>{
 if(typeof discordRemoteActive==='function'&&discordRemoteActive()){audio.pause();return}
 clearTimeout(stalledTimer)
 if(loadedAudio!==id||!tracks[id]||tracks[id].source&&!usingAudio())return
 if(pendingResumeTime>0&&audio.duration&&pendingResumeTime<audio.duration-2){
  try{audio.currentTime=pendingResumeTime}catch{}
 }
 pendingResumeTime=0
 partyStarted()
 starting=false;clearTimeout(clockTimer);rememberSuccess(id);recordListen();prepareNext();saveResume(true);draw()
}
audio.addEventListener('seeked',()=>partyChanged(true))
audio.addEventListener('ratechange',()=>partyChanged())
audio.onpause=()=>{if(typeof discordRemoteActive==='function'&&discordRemoteActive())return;partyChanged();saveResume(true);draw()};audio.onended=()=>{if(typeof discordRemoteActive==='function'&&discordRemoteActive())return;repeatMode()==='one'?playAudio():advanceQueue()}
audio.ontimeupdate=()=>{
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 if(!tracks[id]||tracks[id].source&&!usingAudio())return
 if(loadedAudio===id&&!audio.paused&&audio.currentTime>0.2){
  clearTimeout(clockTimer);clearTimeout(stalledTimer)
  if(starting){starting=false;rememberSuccess(id);recordListen();prepareNext();saveResume(true);draw()}
 }
 syncWords(audio.currentTime);pos.textContent=time(audio.currentTime);seek.value=1000*audio.currentTime/(audio.duration||1);seek.style.setProperty('--v',seek.value/10+'%');saveResume(false)
}
seek.oninput=()=>{if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordSeek((dc.session?.duration||dc.session?.track?.d||0)*seek.value/1000);if(!tracks[id])return;if(tracks[id].source&&!usingAudio())remoteSeek();else if(audio.duration)audio.currentTime=audio.duration*seek.value/1000;partyChanged(true);saveResume(true);if(typeof refreshIntegration==='function')refreshIntegration(true)}
vol.oninput=()=>{if(typeof discordRemoteActive==='function'&&discordRemoteActive())return discordSetVolume(vol.value/100);audio.muted=false;audio.volume=vol.value/100}
audio.onvolumechange=()=>{if(typeof discordPaint==='function'&&discordRemoteActive()){discordPaint();return}if(typeof overlap!=='undefined'&&overlap)overlap.muted=audio.muted;if(!(typeof isCrossfading==='function'&&isCrossfading()))localStorage.volume=audio.volume;syncVolume();mute.innerHTML=ic(audio.muted||!audio.volume?'volume-x':'volume-2');vol.style.setProperty('--v',audio.muted?'0%':vol.value+'%');icons()}
window.addEventListener('pagehide',()=>saveResume(true))
if(desktopMode)window.addEventListener('beforeunload',()=>saveResume(true))
else bindWebPlayback(audio)
let dropDepth=0
function ensureDropVeil(){
 let d=document.getElementById('dropVeil')
 if(!d){d=document.createElement('div');d.id='dropVeil';d.hidden=true;d.innerHTML='<div>'+ic('upload')+'<b>Отпустите аудиофайлы, чтобы добавить в медиатеку</b><small>MP3, FLAC, WAV, OGG, M4A</small></div>';document.body.appendChild(d);icons()}
 return d
}
document.addEventListener('dragenter',e=>{if(!e.dataTransfer?.types?.includes('Files'))return;dropDepth++;ensureDropVeil().hidden=false})
document.addEventListener('dragover',e=>{if(!e.dataTransfer?.types?.includes('Files'))return;e.preventDefault()})
document.addEventListener('dragleave',()=>{dropDepth=Math.max(0,dropDepth-1);if(!dropDepth){const d=document.getElementById('dropVeil');if(d)d.hidden=true}})
document.addEventListener('drop',e=>{
 if(!e.dataTransfer?.files?.length)return
 e.preventDefault();dropDepth=0
 const d=document.getElementById('dropVeil');if(d)d.hidden=true
 const audioFiles=Array.from(e.dataTransfer.files).filter(f=>f.type.startsWith('audio/')||/\.(mp3|flac|wav|ogg|m4a|aac|opus)$/i.test(f.name))
 if(audioFiles.length)importFiles(audioFiles)
 else notice('Поддерживаются только аудиофайлы')
})
audio.volume=Number(localStorage.volume??.7);vol.value=audio.volume*100;save();restoreResume();initFeatures();draw();loadWave();loadOfflineList();if(typeof loadReleases==='function')loadReleases();if(typeof initTelegramApp==='function')Promise.resolve(initTelegramApp()).finally(()=>{if(typeof initEsllId==='function')Promise.resolve(initEsllId()).finally(()=>{if(typeof discordInit==='function')discordInit()})});else if(typeof initEsllId==='function')Promise.resolve(initEsllId()).finally(()=>{if(typeof discordInit==='function')discordInit()})

installStudio()
installPlayerTools()
installNetwork()
