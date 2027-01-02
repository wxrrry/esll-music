let searchSeq=0,spotifySetup=false,debounce,found=[],searchStatus='',pendingImport,matchJob=0,remote=null,remotePlaying=false,positionPoll,playerSeq=0,clockTimer,matchIds=[],chosenId,proposals=[]
const services={discord:'Сервер Discord',au:'Audius',ya:'Яндекс Музыка',video:'Клипы',yt:'YouTube Music',sc:'SoundCloud',sp:'Spotify',ap:'Apple Music',dz:'Deezer'}
const youtubeTrack=t=>t?.source==='yt'&&/^[\w-]{11}$/.test(t.ref||'')
function resolved(i){
 const t=tracks[i]
 if(playable(t?.match)&&(t.match.manual||t.match.confirmed||!youtubeTrack(t)||t.match===youtubeBackup))return t.match
 return playable(t)?t:null
}
let youtubeBackup=null,activeFile=null
const audiusTrack=t=>t?.source==='au'&&/^[a-zA-Z0-9_-]+$/.test(t.ref)
const usingAudio=()=>!!activeFile||isClip()||audiusTrack(resolved(id))
const isPlaying=()=>typeof discordRemoteActive==='function'&&discordRemoteActive()?discordRemotePlaying():id>=0&&(tracks[id]?.source&&!usingAudio()?remotePlaying:!audio.paused)
const scURL=t=>(t.ref.startsWith('/tracks/')?'https://api.soundcloud.com':'https://soundcloud.com')+t.ref
const original=t=>t.link||(t.source==='yt'?'https://www.youtube.com/watch?v='+encodeURIComponent(t.ref):scURL(t))
function sourceLabel(i){const t=tracks[i];return t.source?(t.video?'YouTube':services[t.source]):'Мои файлы'}
function notice(msg){let b=document.createElement('div');b.className='toast';b.textContent=msg;document.body.appendChild(b);setTimeout(()=>b.remove(),3800)}
const metadataCache=new Map()
function pruneMetadata(now=Date.now()){
 for(const [key,entry] of metadataCache)if(entry.expires<=now)metadataCache.delete(key)
 if(typeof answers!=='undefined')for(const [key,entry] of answers)if(entry.expires<=now)answers.delete(key)
}
async function callApi(route,params,signal=AbortSignal.timeout(32000)){
 const url='/api/'+route+'?'+new URLSearchParams(params)
 const ttl={artists:60,search:60,lyrics:900,genius:900,album:300,artist:300}[route]
 if(ttl&&!signal.aborted){
  const hit=metadataCache.get(url)
  if(hit?.expires>Date.now())return structuredClone(hit.data)
 }
 const r=await fetch(url,{signal})
 if(!r.headers.get('content-type')?.includes('json'))throw Error('Для поиска запустите сервер esll//music.')
 const data=await r.json();if(!r.ok||data.error)throw Error(data.error||'Ошибка сервиса')
 if(ttl&&!data.offline&&!signal.aborted&&typeof structuredClone==='function'&&JSON.stringify(data).length<160000){
  pruneMetadata()
  if(metadataCache.size>=64)metadataCache.delete(metadataCache.keys().next().value)
  metadataCache.set(url,{expires:Date.now()+ttl*1000,data:structuredClone(data)})
 }
 return data
}
function remember(t){
 const old=tracks.findIndex(x=>x.key===t.key)
 if(old!==-1){const orig=tracks[old];if(t.ref&&!orig.ref)orig.ref=t.ref;if(t.link)orig.link=t.link;if(t.cover)orig.cover=t.cover;if(t.access)orig.access=t.access;if(t.d)orig.d=t.d;if(t.genre)orig.genre=t.genre;if(t.bpm)orig.bpm=t.bpm;if(t.reason){orig.reason=t.reason;orig.basedOn=t.basedOn;orig.basedArtist=t.basedArtist}if(t.source==='dz'&&'clip' in t)orig.clip=t.clip;if(t.plays)orig.plays=t.plays;return old}
 return tracks.push(t)-1
}
let exactSelection=-1,foundArtists=[]
function readSearchHistory(){
 try{const items=JSON.parse(localStorage.esllHistory||'[]');if(Array.isArray(items))return items.filter(item=>item&&typeof item.q==='string').slice(0,20)}catch{}
 return []
}
let historyItems=readSearchHistory(),resultIds=[],focusIndex=-1,yaMissing=false,regionBlock=false
function storeHistory(){
 localStorage.esllHistory=JSON.stringify(historyItems.filter(h=>h.file==null).slice(0,20))
}
function addHistory(q,i){
 if(state.noHistory||!q||q.length<2||/^https?:/.test(q))return
 const item=i===undefined?{q}:{q,t:tracks[i],file:!tracks[i].source?i:null}
 historyItems=[item,...historyItems.filter(h=>item.t?h.t?.key!==item.t.key||h.t?.name!==item.t.name:h.t||h.q.toLowerCase()!==q.toLowerCase())].slice(0,20)
 storeHistory()
}
function removeHistory(k){if(k===undefined)historyItems=[];else historyItems.splice(k,1);storeHistory();renderResults()}
let searchDiscordOnly=false,searchEligibility=null,searchEligibilityAbort=null
function clearSearchEligibility(){
 searchEligibilityAbort?.abort();searchEligibilityAbort=null;searchEligibility=null
}
function setSearchDiscordOnly(enabled){
 const next=enabled===true
 if(next===searchDiscordOnly)return
 searchDiscordOnly=next;focusIndex=-1;clearSearchEligibility();renderResults()
}
function searchFilterHtml(){
 const selected=searchDiscordOnly
 return '<div class="searchDiscordFilters" role="group" aria-label="Фильтр песен"><button type="button" aria-pressed="'+(!selected)+'" onclick="setSearchDiscordOnly(false)">Все треки</button><button type="button" aria-pressed="'+selected+'" onclick="setSearchDiscordOnly(true)">Доступно в Discord</button></div>'
}
function searchDiscordCandidates(ids,q){
 const key=JSON.stringify([q,...ids.map(i=>[i,tracks[i]?.key])])
 if(searchEligibility?.key!==key){
  clearSearchEligibility()
  const check=searchEligibility={key,ids:[],pending:true,error:false}
  const controller=searchEligibilityAbort=new AbortController()
  Promise.resolve().then(()=>discordFilterTrackIds(ids,{signal:controller.signal})).then(eligible=>{
   if(controller.signal.aborted||searchEligibility!==check||!searchDiscordOnly||results.hidden)return
   const approved=new Set(eligible)
   check.ids=ids.filter(i=>approved.has(i));check.pending=false
   focusIndex=-1;renderResults()
  }).catch(()=>{
   if(controller.signal.aborted||searchEligibility!==check||!searchDiscordOnly||results.hidden)return
   check.pending=false;check.error=true;check.ids=[];focusIndex=-1;renderResults()
  })
 }
 return searchEligibility
}
let activeSearch
function cancelSearch(){
 clearTimeout(debounce)
 activeSearch?.abort()
 activeSearch=null
 clearSearchEligibility()
 searchSeq++

}
function showFinder(){
 if(typeof queueDrawerOpen!=='undefined'&&queueDrawerOpen)toggleQueueDrawer(false)
 side.classList.remove('open')
 if(!results.hidden)return
 document.body.classList.add('finding');results.hidden=veil.hidden=false;focusIndex=-1
 if(typeof syncTelegramBackButton==='function')syncTelegramBackButton()
 if(query.value.trim()&&!found.length)typeSearch()
 else renderResults()
}
function hideFinder(){if(results.hidden)return;
 cancelSearch();focusIndex=-1
 results.hidden=veil.hidden=true;if(typeof syncTelegramBackButton==='function')syncTelegramBackButton();document.body.classList.remove('finding');query.blur()
}
function typeSearch(){
 showFinder();cancelSearch();found=[];foundArtists=[];searchStatus='';yaMissing=false;spotifySetup=false;focusIndex=-1
 const q=query.value.trim()
 if(q.length>1&&!/^https?:/.test(q)){searchStatus='Ищем музыку…';debounce=setTimeout(()=>runSearch(false),300)}
 renderResults()
}
async function runSearch(explicit=true){
 clearTimeout(debounce)
 const q=query.value.trim()
 if(searchDiscordOnly&&/^https?:|^esllmusic:\/\//.test(q)){renderResults();return}
 const esllPartyMatch=q.match(/^esllmusic:\/\/party\/([A-Za-z0-9]{6})/)||q.match(/[?&]party=([A-Za-z0-9]{6})/)
 if(esllPartyMatch&&typeof joinParty==='function'){hideFinder();return joinParty(esllPartyMatch[1].toUpperCase())}
 const esllTrackMatch=q.match(/^esllmusic:\/\/track\/([A-Za-z0-9_-]+)/)||q.match(/[?&]track=([A-Za-z0-9_-]+)/)
 if(esllTrackMatch&&typeof openSharedTrack==='function'){hideFinder();return openSharedTrack(esllTrackMatch[1])}
 const spArtistMatch=q.match(/^https:\/\/open\.spotify\.com\/(?:intl-[a-z]+\/)?artist\/([a-zA-Z0-9]{22})/)
 if(spArtistMatch){hideFinder();return openArtistCard({id:spArtistMatch[1],source:'sp',name:'Spotify'})}
 if(/^https?:/.test(q)){hideFinder();return preview(q)}
 showFinder()
 if(explicit&&q.length>=2)addHistory(q)
 cancelSearch()
 if(q.length<2||q.length>180){searchStatus=q?'Введите от 2 до 180 символов':'';renderResults();return}
 const controller=activeSearch=new AbortController()
 const signal=controller.signal
 const sources=state.audioOnly?['sc','sp','au','ya']:['sc','sp','video','au','ya','yt']
 callApi('artists',{q},signal).then(res=>{
  if(signal.aborted)return
  const before=foundArtists.length
  foundArtists=res?.artists||[]
  if(!searchDiscordOnly&&focusIndex>=before)focusIndex+=foundArtists.length-before
  renderResults()
 }).catch(()=>{})
 const fetchSource=src=>{
  const task=new AbortController(),abort=()=>task.abort()
  const timer=setTimeout(abort,src==='dz'?2800:src==='video'?9500:6500)
  signal.addEventListener('abort',abort,{once:true})
  return callApi('search',{q,src},task.signal).finally(()=>{clearTimeout(timer);signal.removeEventListener('abort',abort)})
 }
 searchStatus='Ищем музыку…';renderResults()
 try{
  const {progressiveSearch}=await import('./matching.js')
  if(signal.aborted)return
  let failed=[]
  await progressiveSearch(q,sources,fetchSource,signal,part=>{
   failed=part.failed
   spotifySetup=part.setup.includes("sp")
   regionBlock=part.region
   yaMissing=failed.includes('ya')
   if(!part.items.length){if(spotifySetup)renderResults();return}
   const artistCount=searchDiscordOnly?0:foundArtists.length
   const focused=resultIds[focusIndex-artistCount]
   found=part.items.map(remember)
   if(focusIndex>=artistCount)focusIndex=-1
   searchStatus=''
   renderResults()
   if(focused!==undefined&&resultIds.includes(focused)){focusIndex=artistCount+resultIds.indexOf(focused);highlightSearch()}
  })
  if(signal.aborted)return
  if(!found.length){
   searchStatus="Проверяем Deezer…";renderResults()
   const fallback=await fetchSource('dz').catch(()=>null)
   if(signal.aborted)return
   const {mergeResults}=await import('./matching.js')
   if(signal.aborted)return
   found=mergeResults([fallback?.items||[]],q).map(remember)
  }
  if(found.length){
   searchStatus=''
   if(!searchDiscordOnly)prepare(found.slice(0,3),true)
  }else searchStatus=(failed.includes('sc')?'SoundCloud не ответил.':'В SoundCloud точных совпадений нет.')+(failed.includes('sp')?' Spotify не ответил.':'')+' Попробуйте другое название.'
 }catch(e){if(!signal.aborted)searchStatus='Не удалось выполнить поиск. Нажмите Enter для повтора.'}
 if(!signal.aborted)renderResults()
}
function historyId(h){return h.file??(!h.t.source?tracks.findIndex(t=>t.url===h.t.url):remember(h.t))}
function restoreHistory(k){
 const h=historyItems[k]
 if(!h.t){query.value=h.q;typeSearch();runSearch();return}
 const i=historyId(h);addHistory(h.q,i);hideFinder();start(i,[i],false,false,false,true)
}
function playFound(i){
 if(searchDiscordOnly&&!resultIds.includes(i))return
 const q=query.value.trim();addHistory(q);addHistory(q,i);hideFinder();query.value='';found=[];searchStatus='';yaMissing=false
 const playable=searchDiscordOnly?resultIds.slice():resultIds.filter(n=>n===i||!tracks[n].source||resolved(n))
 start(i,playable,false,false,false,true)
}
function resultRow(i,k){
 const recent=k!==undefined,t=tracks[i]
 return '<div class="hit '+(i===id?'now':'')+'"><button class="hitMain" onclick="'+(recent?'restoreHistory('+k+')':'playFound('+i+')')+'">'+art(i)+info(i)+'</button><span class="sourceTag">'+esc(sourceLabel(i))+'</span><small>'+(t.d?time(t.d):'—')+'</small>'+heart(i)+btn('ellipsis-vertical','Меню трека','options('+i+')')+(recent?btn('x','Убрать из истории','removeHistory('+k+')'):'')+'</div>'
}
function searchLinks(term){
 if(term.length<2)return ''
 const q=encodeURIComponent(term)
 return '<div class="catalogLinks"><a target="_blank" rel="noopener noreferrer" href="https://soundcloud.com/search/sounds?q='+q+'">SoundCloud ↗</a><a target="_blank" rel="noopener noreferrer" href="https://open.spotify.com/search/'+q+'">Spotify ↗</a>'+(spotifySetup?'<small>Поиск Spotify доступен по ссылке</small>':'')+'</div>'
}
function renderResults(){
 if(results.hidden)return
 const q=query.value.trim().toLowerCase()
 if(searchDiscordOnly){
  resultIds=[]
  const hint='<p class="searchDiscordHint">Треки Audius и разрешённые записи сервера. Доступность может измениться при воспроизведении.</p>'
  let body=''
  if(!q)body='<p>Введите название или исполнителя для поиска.</p>'
  else if(/^https?:|^esllmusic:\/\//.test(q))body='<p>Для открытия ссылок переключитесь на «Все треки».</p>'
  else{
   const local=tracks.map((_,i)=>i).filter(i=>!tracks[i].source&&(tracks[i].name+' '+tracks[i].artist).toLowerCase().includes(q))
   const ids=[...new Set([...local,...found])].filter(i=>tracks[i]&&!tracks[i].removed)
   if(ids.length){
    const checked=searchDiscordCandidates(ids,q)
    resultIds=checked.ids
    body=checked.pending?'<p role="status">Проверяем доступность в Discord…</p>':checked.error?'<p role="status">Не удалось проверить доступность. Подключите Discord и повторите поиск.</p>':resultIds.length?resultIds.map(i=>resultRow(i)).join(''):'<p>В этой подборке доступных в Discord треков не найдено.</p>'
   }else{
    clearSearchEligibility()
    body='<p>'+esc(searchStatus||'Введите название или исполнителя для поиска.')+'</p>'
   }
  }
  results.innerHTML=searchFilterHtml()+hint+body
 }else if(!q){
  resultIds=[]
  results.innerHTML='<div class="historyTop"><b>Недавние поиски</b>'+(historyItems.length?'<button onclick="removeHistory()">Очистить</button>':'')+'</div>'+(historyItems.length?historyItems.map((h,k)=>h.t?resultRow(historyId(h),k):'<div class="hit saved"><button class="hitMain" onclick="restoreHistory('+k+')">'+ic('search')+'<b>'+esc(h.q)+'</b></button>'+btn('x','Убрать из истории','removeHistory('+k+')')+'</div>').join(''):'<p>Здесь появятся ваши запросы и выбранные треки.</p>')
 }else if(/^https?:|^esllmusic:\/\//.test(q)){
  results.innerHTML='<button class="nav" onclick="runSearch()">'+ic('list-plus')+'Открыть ссылку</button>'
 }else{
  const local=tracks.map((_,i)=>i).filter(i=>!tracks[i].source&&(tracks[i].name+' '+tracks[i].artist).toLowerCase().includes(q))
  resultIds=[...local,...found]
  const artistHtml=foundArtists.length?'<div class="artistStripHead"><b>Исполнители</b></div><div class="artistStrip">'+foundArtists.map((a,k)=>'<button class="artistChip" onclick="pickFoundArtist('+k+')">'+(a.image?'<img loading="lazy" referrerpolicy="no-referrer" src="'+esc(a.image)+'" alt="">':'<span class="artistFallback">'+ic('user-round')+'</span>')+'<span class="cut"><b>'+esc(a.name)+'</b><small>'+(a.source==='sp'?'Spotify':'Исполнитель')+(a.fans?' · '+formatFans(a.fans):'')+'</small></span></button>').join('')+'</div>':''
  results.innerHTML=artistHtml+(searchStatus&&(!foundArtists.length||found.length)?'<p>'+esc(searchStatus)+'</p>':'')+resultIds.map(i=>resultRow(i)).join('')+searchLinks(query.value.trim())+(yaMissing&&!found.length?'<p>'+(regionBlock?'Яндекс Музыка недоступна в регионе сервера.':'Яндекс Музыка не ответила.')+' <a target="_blank" rel="noopener noreferrer" href="https://music.yandex.ru/search?text='+encodeURIComponent(query.value.trim())+'">Искать на сайте</a></p>':'')
 }
 if(!searchDiscordOnly)results.innerHTML=searchFilterHtml()+results.innerHTML
 if(focusIndex>=0)highlightSearch()
 icons()
}
function formatFans(n){
 if(!n)return ''
 if(n>=1000000)return (n/1000000).toFixed(1).replace(/\.0$/,'')+'M'
 if(n>=1000)return Math.round(n/1000)+'K'
 return String(n)
}
function pickFoundArtist(k){
 const a=foundArtists[k]
 if(!a)return
 hideFinder()
 openArtistCard(a)
}
function highlightSearch(){
 const items=[...results.querySelectorAll('.artistChip,.hitMain')]
 items.forEach((b,k)=>(b.classList.contains('artistChip')?b:b.parentElement).classList.toggle('highlight',k===focusIndex))
}
function finderKey(e){
 if(e.key==='Escape'){e.preventDefault();hideFinder();return}
 const items=[...results.querySelectorAll('.artistChip,.hitMain')]
 if(e.key==='Enter'){e.preventDefault();if(items[focusIndex])items[focusIndex].click();else runSearch();return}
 if(!items.length||!['ArrowUp','ArrowDown'].includes(e.key))return
 e.preventDefault();focusIndex=focusIndex<0&&e.key==='ArrowUp'?items.length-1:(focusIndex+(e.key==='ArrowDown'?1:-1)+items.length)%items.length
 highlightSearch()
 items[focusIndex].scrollIntoView({block:'nearest'})
}


function openAlbum(i){preview('https://music.youtube.com/browse/'+tracks[i].albumRef)}
function importBox(){hideFinder();
 pendingImport=null
 modal('Импорт музыки','<p>Публичные плейлисты и альбомы <b>Яндекс Музыки</b>, Spotify, Apple Music, Deezer, SoundCloud и YouTube. Также можно вставить ссылку на отдельный трек или артиста Spotify.</p><form class="importform" onsubmit="event.preventDefault();preview(this.link.value.trim())"><input type="url" required autofocus name="link" placeholder="https://…" maxlength="1000"><button class="cta">Получить треки</button></form>')
}
async function preview(q){
 hideFinder();const token=++searchSeq;pendingImport=null
 modal('Импорт','<p>Читаем список треков…</p>','import')
 try{
  let data=await callApi('import',{q})
  if(!pop.open||mode!=='import'||token!==searchSeq)return
  pendingImport=data
  const n=data.items.length
  modal('Импорт музыки','<b>'+esc(data.title)+'</b><p>'+esc(data.source)+' · Получено треков: '+n+'</p>'+(data.partial?'<p class="warn">Источник может показывать только часть плейлиста.</p>':'')+(!data.items[0].ref?'<p>После сохранения плеер автоматически подберёт записи.</p>':'')+'<ol class="preview">'+data.items.map(t=>{const i=remember(t);return '<li>'+art(i)+info(i)+'</li>'}).join('')+'</ol><div class="actions"><button class="cta" onclick="commitList()">Сохранить</button>'+(data.items[0].ref||n===1?'<button onclick="listenPreview()">Слушать</button>':'')+'</div>','import')
 }catch(e){if(pop.open&&mode==='import'&&token===searchSeq)modal('Импорт','<p>'+esc(e.message)+'</p><br><button class="cta" onclick="importBox()">Другая ссылка</button>')}
}
function listenPreview(){const ids=pendingImport.items.map(remember);pop.close();start(ids[0],ids)}
function commitList(){
 let data=pendingImport,ids=data.items.map(remember)
 prepare(ids)
 const old=state.lists.findIndex(([title,...a])=>title===data.title&&a.join()===ids.join())
 if(old!==-1)return go(old)
 state.lists.push([data.title,...ids]);save();go(state.lists.length-1)
}
function listTools(ids){
 const missing=ids.filter(i=>tracks[i].source&&!resolved(i))
 const radio=ids.length?'<div class="chips"><button onclick="station(shown.slice())">Волна по плейлисту</button></div>':''
 return radio+(missing.length?'<div class="chips"><button class="selected" onclick="batchMatch()">Повторить поиск · '+missing.length+'</button><span>Другую запись можно выбрать в меню трека</span></div>':'')
}
let versionQuery='',versionJob=0
function accessLabel(t){
 if(audiusTrack(t)||youtubeTrack(t))return 'В плеере'
 if(t.source==='sc')return t.access==='SNIP'?'Фрагмент':t.access==='BLOCK'?'На сайте':t.access==='ALLOW'?'В плеере':'Проверить'
 if(t.clip)return 'Фрагмент'
 return 'На сайте'
}
function playable(t){return !!t&&(audiusTrack(t)||(!state.audioOnly&&youtubeTrack(t))||(t.source==='sc'&&t.access!=='BLOCK')||!!t.clip)}
function provider(t){return t.video?'YouTube':services[t.source]}
async function candidates(i,custom=''){
 const {primary,matchQuality}=await import("./matching.js")
 const t=tracks[i],base=primary(t)
 const q=(custom||base.artist+' '+base.name).trim().slice(0,175)
 const params={q}
 if(!custom){
 params.extra=(base.name+' '+base.artist).slice(0,175)
 params.alt=base.name.replace(/\s*[\[(].*$/,'').slice(0,175)
 }
 const {items}=await callApi('versions',params)
 const seen=new Set(),list=[]
 for(const x of items){
  const key=['yt','dz'].includes(x.source)?provider(x)+x.name+x.artist+Math.round(x.d/4):x.key
  if(seen.has(key)||x.key===t.key&&x.source==='sc')continue
  seen.add(key)
  const rank=matchQuality(t,x)
  const weight=rank+(x.source==='sc'&&x.access==='ALLOW'?.09:x.clip?.03:0)
  list.push({...x,rank,weight})
 }
 list.sort((a,b)=>b.weight-a.weight)
 return list
}
function matchHeader(i){
 return '<div class="matchIntro">'+art(i)+info(i)+'</div><form class="versionForm" onsubmit="event.preventDefault();searchVersions(this.term.value.trim())"><input name="term" required minlength="2" maxlength="175" value="'+esc(versionQuery)+'" aria-label="Уточнить название и исполнителя"><button class="cta">'+ic('search')+'Найти</button></form><div id="variants"><p>Сравниваем записи…</p></div>'
}
function matchBox(i,ids){
 ++matchJob;matchIds=ids.includes(i)?[...ids]:[i,...ids];chosenId=i;playNote.hidden=true
 const t=tracks[i];versionQuery=t.artist+' '+t.name
 modal('Выбрать версию',matchHeader(i),'pick')
 searchVersions('')
}
async function searchVersions(custom){
 const job=++versionJob,token=matchJob,box=document.getElementById('variants')
 box.innerHTML='<p>Ищем записи на площадках…</p>'
 try{
 const c=await candidates(chosenId,custom)
 if(job!==versionJob||token!==matchJob||mode!=='pick'||!pop.open)return
 const relevant=custom?c:c.filter(x=>x.rank>=.44)
 const top=relevant.slice(0,10)
 for(const x of relevant)if(!top.some(y=>provider(y)===provider(x)))top.push(x)
 proposals=top.sort((a,b)=>b.weight-a.weight)
 box.innerHTML=(proposals[0]?.rank>=.9?'<small>Сначала показаны наиболее точные совпадения</small>':'<p>Точного совпадения нет. Уточните запрос или выберите запись вручную.</p>')+proposals.map((t,k)=>{
 const link=original(t)
 return '<div class="versionItem">'+art(remember(t))+'<div class="cut"><b>'+esc(t.name)+'</b><small>'+esc(t.artist)+(t.d?' · '+time(t.d):'')+'</small><small class="versionSource">'+esc(provider(t))+' · '+accessLabel(t)+'</small></div>'+(link?'<a target="_blank" rel="noopener noreferrer" title="Открыть на площадке" href="'+esc(link)+'">'+ic('external-link')+'</a>':'')+'<button class="attach" onclick="choose('+k+')">'+(tracks[chosenId].match?.key===t.key?'Выбрано':'Выбрать')+'</button></div>'
 }).join('')
 icons()
 }catch(e){if(job===versionJob)box.textContent=e.message}
}
function choose(k){
 const t=tracks[chosenId],version=proposals[k]
 if(!version)return
 if(isFragment(version)&&state.noClips)return notice('Фрагменты отключены в настройках воспроизведения')
 t.match={...version,manual:true};save();pop.close();draw()
 if(playable(version))start(chosenId,matchIds)
 else playbackNote(chosenId,'Версия сохранена. Доступна на сайте площадки.')
}
function versionButton(i){
 const t=i===id&&!activeFile&&isPlaying()?resolved(i):null
 return t&&isFragment(t)?'<span class="versionFlag">Фрагмент</span>':''
}
function isClip(){return !!resolved(id)?.clip}
async function startClip(i,t,token){
 try{
 clockTimer=setTimeout(()=>{
  if(token!==playerSeq)return
  if(!audio.paused&&audio.currentTime>0.2){starting=false;draw();return}
  closeOnline();audio.pause();retryRecording(i,t)
 },9000)
 const data=await loadClip(t.clip)
 if(token!==playerSeq)return
 if(typeof prepareAudioCors==='function')prepareAudioCors(data.url)
 loadedAudio=i;audio.src=data.url;audio.onerror=()=>{if(token===playerSeq){closeOnline();retryRecording(i,t)}};await (typeof partyLaunch==='function'?partyLaunch(()=>audio.play()):audio.play())
 }catch(e){if(token!==playerSeq)return
 if(e.name==="NotAllowedError"){starting=false;clearTimeout(clockTimer);draw();notice("Нажмите «Играть», чтобы разрешить звук");return}
 closeOnline();retryRecording(i,t)}
}

async function batchMatch(){
 const ids=shown.filter(i=>tracks[i].source&&!resolved(i)),token=++matchJob
 let count=0,done=0,errors=0
 modal('Подбор записей','<p id="progress">Ищем треки…</p><br><button onclick="pop.close()">Остановить</button>','batch')
 for(const i of ids){
  if(token!==matchJob||!pop.open||mode!=='batch')return
  document.getElementById('progress').textContent=(done+1)+' / '+ids.length+' · '+tracks[i].name
  try{
   const c=await recordings(i,true)
   if(token!==matchJob||!pop.open||mode!=='batch')return
   const best=c.find(x=>!isFragment(x)||!state.noClips)
   if(best&&!resolved(i)){tracks[i].match=best;count++;save()}
  }catch{errors++}
  done++;if(errors>=3)break
  await new Promise(r=>setTimeout(r,450))
 }
 if(token===matchJob&&pop.open&&mode==='batch')modal('Подбор завершён','<p>Подобрано '+count+' из '+ids.length+'. Остальные записи можно выбрать вручную.</p>'+(errors?'<p>Ошибок источника: '+errors+'</p>':''))
 draw()
}
function trackTools(i){
 const t=tracks[i]
 if(t.discordOnly)return '<p>Эта запись доступна только в Discord Connect.</p>'
 return extraTools(i)+(t.source?'<button class="nav" onclick="matchBox('+i+',menuQueue)">'+ic('replace')+'Выбрать другую запись</button><button class="nav" onclick="lyrics('+i+')">'+ic('text')+'Текст песни</button>':(t.offlineId?'<button class="nav" onclick="removeLocalTrack('+i+')">'+ic('trash-2')+'Удалить файл</button>':''))+(t.albumRef?'<button class="nav" onclick="openAlbum('+i+')">'+ic('disc')+'Открыть альбом</button>':'')
}
let platformLoad
function loadSound(){
 if(window.SC?.Widget)return Promise.resolve()
 if(platformLoad)return platformLoad
 return platformLoad=new Promise((resolve,reject)=>{
  const s=document.createElement('script')
  s.src='https://w.soundcloud.com/player/api.js'
  s.onload=resolve
  s.onerror=()=>{platformLoad=null;reject(Error('SoundCloud недоступен'))}
  document.head.append(s)
 })
}
function closeOnline(){
 playerSeq++;clearInterval(positionPoll);audio.onerror=null;remotePlaying=false;clearInterval(clockTimer)
 try{remote?.pause?.();remote?.destroy?.()}catch{}remote=null;if(typeof endYouTube==='function')endYouTube();document.getElementById('soundEngine')?.remove()
 pos.textContent='0:00';seek.value=0;seek.style.setProperty('--v','0%')
}
function onlineState(value){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 if(remotePlaying===value)return
 remotePlaying=value
 if(typeof partyChanged==='function'){if(value)partyStarted();else partyChanged()}
 if(value&&typeof pendingResumeTime!=='undefined'&&pendingResumeTime>0&&remote){
  const at=pendingResumeTime;pendingResumeTime=0
  if(at<(tracks[id]?.d||86400)-2)jump(at)
 }
 if(value){rememberSuccess(id);if(typeof saveResume==='function')saveResume(true);starting=false;playNote.hidden=true;prepareNext();
 recordListen()
 }
 draw()
}
function updateTime(position,length){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 if(!length||!Number.isFinite(length))return
 pos.textContent=time(position);end.textContent=time(length);seek.value=1000*position/length;seek.style.setProperty('--v',seek.value/10+'%')
 if(!tracks[id].d)tracks[id].d=Math.round(length);syncWords(position)
}
function remoteToggle(){if(remote)remote.toggle();else playOnline(id)}
function remoteSeek(){
 const n=tracks[id].d*seek.value/1000
 if(remote&&Number.isFinite(n))remote.seekTo(n*1000)
}
function syncVolume(){remote?.setVolume?.(audio.muted?0:audio.volume*100)}
function sourceCredit(i){
 if(typeof dc!=='undefined'&&dc.session&&i===id)return ''
 if(i===id&&activeFile?.ytDirect)return '<a class="sourceCredit" target="_blank" rel="noopener noreferrer" href="'+esc(original(tracks[i].match||tracks[i]))+'">YouTube · Аудио</a>'
 if(i===id&&activeFile)return '<small class="sourceCredit">Мои файлы</small>'
 const t=resolved(i)
 if(audiusTrack(t))return '<a class="sourceCredit" target="_blank" rel="noopener noreferrer" href="'+esc(t.link)+'">Audius</a>'
 if(t?.clip&&!isPlaying())return ''
 if(t?.clip)return '<a class="sourceCredit" target="_blank" rel="noopener noreferrer" href="'+esc(original(t))+'">Deezer · Фрагмент</a>'
 if(!t||t.source!=='sc')return ''
 return '<a class="sourceCredit" target="_blank" rel="noopener noreferrer" href="'+esc(original(t))+'">SoundCloud · '+(t.access==='SNIP'?'Фрагмент':esc(t.artist))+'</a>'
}
async function playOnline(i,t=resolved(i)){
 if(typeof discordRemoteActive==='function'&&discordRemoteActive())return
 closeOnline();const token=playerSeq,valid=()=>token===playerSeq
 if(typeof partyPrepare==='function'&&t)partyPrepare(t)
 if(audiusTrack(t)){
  draw();loadedAudio=i
  const fail=()=>{if(valid()){closeOnline();audio.pause();retryRecording(i,t)}}
  audio.onerror=fail;clockTimer=setTimeout(()=>{if(!audio.paused&&audio.currentTime>0.2)return;fail()},12000)
  const url='https://api.audius.co/v1/tracks/'+t.ref+'/stream?app_name=esll-music'
  if(typeof prepareAudioCors==='function')prepareAudioCors(url)
  audio.src=url
  return (typeof partyLaunch==='function'?partyLaunch(()=>audio.play()):audio.play()).catch(fail)
 }
 if(youtubeTrack(t))return playYouTube(i,t,token)
 if(t?.clip){draw();return startClip(i,t,token)}
 if(!t||t.source!=='sc')return resolveBeforePlay(i,queue,mix)
 let began=false
 draw()
 const fail=()=>{if(valid()){closeOnline();draw();retryRecording(i,t)}}
 try{
 clockTimer=setTimeout(fail,10000)
 if(typeof recordings==='function')recordings(i).then(items=>{
  if(!valid()||began||state.noClips||mix)return
  const alt=items.find(x=>x.clip)
  if(alt)loadClip(alt.clip).catch(()=>{})
 }).catch(()=>{})
 await loadSound()
 if(!valid())return
 const frame=document.createElement('iframe')
 frame.id='soundEngine';frame.title='SoundCloud';frame.allow='autoplay';frame.hidden=true;frame.tabIndex=-1
 frame.src='https://w.soundcloud.com/player/?url='+encodeURIComponent(scURL(t))+'&auto_play=false&show_related=false&visual=false'
 document.body.append(frame)
 const w=remote=SC.Widget(frame),ev=SC.Widget.Events
 w.bind(ev.READY,()=>{if(!valid()||began)return
 syncVolume()
 w.getDuration(d=>{
  if(!valid())return
  if(d>0&&d<=35000&&tracks[i].d>65&&(state.noClips||mix))return fail()
  updateTime(0,d/1000)
 })
 w.getCurrentSound(item=>{
 if(!valid()||!item)return
 if(item.artwork_url)t.cover=item.artwork_url.replace('-large.','-t500x500.')
 if(item.user?.username)t.artist=item.user.username
 if(item.policy)t.access=item.policy
 if(t.access==="BLOCK"||t.access==="SNIP"&&(state.noClips||mix))return fail()
 if(item.permalink_url?.startsWith('https://soundcloud.com/'))t.ref=new URL(item.permalink_url).pathname
 draw();save()
 })
 if(typeof partyLaunch==='function')partyLaunch(()=>w.play());else w.play()
 if(w.getPosition)positionPoll=setInterval(()=>{
  if(!valid()||began){clearInterval(positionPoll);return}
  w.getPosition(ms=>{if(valid()&&!began&&ms>=100)progress({currentPosition:ms})})
 },350)})
 w.bind(ev.PLAY,()=>{if(valid()&&began)onlineState(true)})
 w.bind(ev.PAUSE,()=>{if(valid()&&began){clearTimeout(clockTimer);onlineState(false)}})
 function progress(e){
  if(!valid()||e.currentPosition<100)return
  if(!began){began=true;clearInterval(positionPoll);clearTimeout(clockTimer);onlineState(true)}
  updateTime(e.currentPosition/1000,tracks[i].d||e.currentPosition/e.relativePosition/1000)
 }
 w.bind(ev.PLAY_PROGRESS,progress)
 w.bind(ev.FINISH,()=>{if(valid()){const rm=typeof repeatMode==='function'?repeatMode():(repeat?'one':'off');if(rm==='one'){w.seekTo(0);w.play()}else advanceQueue()}})
 w.bind(ev.ERROR,fail)
 }catch{fail()}
}
function playbackNote(i,text){
 const t=youtubeTrack(tracks[i])?tracks[i]:tracks[i].match||tracks[i],link=t.link||t.ref?original(t):''
 pendingQueue=id===i?[...queue]:[i];const line=document.getElementById('playNote')
 line.innerHTML='<span>'+esc(text)+'</span><button onclick="matchBox('+i+',pendingQueue)">Выбрать версию</button>'+(link?'<a target="_blank" rel="noopener noreferrer" href="'+esc(link)+'">Открыть источник</a>':'')+btn('x','Закрыть сообщение','playNote.hidden=true')
 line.hidden=false;icons()
}
