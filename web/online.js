let searchSeq=0,debounce,found=[],searchStatus='',pendingImport,matchJob=0,remote=null,remotePlaying=false,playerSeq=0,clockTimer,matchIds=[],chosenId,proposals=[]
const services={ya:'Яндекс Музыка',video:'Клипы',yt:'YouTube Music',sc:'SoundCloud',sp:'Spotify',ap:'Apple Music',dz:'Deezer'}
const resolved=i=>tracks[i]?.match?playable(tracks[i].match)?tracks[i].match:null:tracks[i]?.source==='sc'?tracks[i]:null
const isPlaying=()=>id>=0&&(tracks[id]?.source&&!isClip()?remotePlaying:!audio.paused)
const scURL=t=>(t.ref.startsWith('/tracks/')?'https://api.soundcloud.com':'https://soundcloud.com')+t.ref
const original=t=>t.link||(t.source==='yt'?'https://www.youtube.com/watch?v='+encodeURIComponent(t.ref):scURL(t))
function sourceLabel(i){const t=tracks[i];return t.source?(t.video?'YouTube':services[t.source]):'Мои файлы'}
function notice(msg){let b=document.createElement('div');b.className='toast';b.textContent=msg;document.body.appendChild(b);setTimeout(()=>b.remove(),3800)}
async function callApi(route,params){
 const r=await fetch('/api/'+route+'?'+new URLSearchParams(params),{signal:AbortSignal.timeout(32000)})
 if(!r.headers.get('content-type')?.includes('json'))throw Error('Для поиска запустите сервер esll//music.')
 const data=await r.json();if(!r.ok||data.error)throw Error(data.error||'Ошибка сервиса')
 return data
}
function remember(t){
 const old=tracks.findIndex(x=>x.key===t.key)
 if(old!==-1){const orig=tracks[old];if(t.cover)orig.cover=t.cover;if(t.access)orig.access=t.access;if(t.d)orig.d=t.d;if(t.genre)orig.genre=t.genre;if(t.plays)orig.plays=t.plays;return old}
 return tracks.push(t)-1
}
let historyItems=JSON.parse(localStorage.esllHistory||'[]'),resultIds=[],focusIndex=-1,yaMissing=false,regionBlock=false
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
function showFinder(){
 side.classList.remove('open')
 if(!results.hidden)return
 document.body.classList.add('finding');results.hidden=veil.hidden=false;focusIndex=-1
 renderResults()
}
function hideFinder(){if(results.hidden)return;
 clearTimeout(debounce);searchSeq++;focusIndex=-1
 results.hidden=veil.hidden=true;document.body.classList.remove('finding');query.blur()
}
function typeSearch(){
 showFinder();clearTimeout(debounce);searchSeq++;found=[];searchStatus='';yaMissing=false;focusIndex=-1
 const q=query.value.trim()
 if(q.length>1&&!/^https?:/.test(q)){searchStatus='Ищем музыку…';debounce=setTimeout(()=>runSearch(false),420)}
 renderResults()
}
async function runSearch(explicit=true){
 clearTimeout(debounce)
 const q=query.value.trim()
 if(/^https?:/.test(q)){hideFinder();return preview(q)}
 showFinder()
 if(explicit&&q.length>=2)addHistory(q)
 const seq=++searchSeq
 if(q.length<2){searchStatus=q?'Введите хотя бы два символа':'';renderResults();return}
 searchStatus='Ищем музыку…';renderResults()
 try{
  const result=await callApi('search',{q})
  if(seq!==searchSeq)return
  found=result.items.map(remember)
  yaMissing=result.failed.includes('Яндекс Музыка');regionBlock=result.region
  const rest=result.failed.filter(x=>x!=='Яндекс Музыка')
  searchStatus=rest.length?'Недоступно: '+rest.join(', '):found.length?'':'В интернете ничего не найдено'
 }catch(e){if(seq===searchSeq)searchStatus=e.message}
 if(seq===searchSeq)renderResults()
}
function historyId(h){return h.file??(!h.t.source?tracks.findIndex(t=>t.url===h.t.url):remember(h.t))}
function restoreHistory(k){
 const h=historyItems[k]
 if(!h.t){query.value=h.q;typeSearch();runSearch();return}
 const i=historyId(h);addHistory(h.q,i);hideFinder();start(i,[i])
}
function playFound(i){
 const q=query.value.trim();addHistory(q);addHistory(q,i);hideFinder();query.value='';found=[];searchStatus='';yaMissing=false
 const playable=resultIds.filter(n=>n===i||!tracks[n].source||resolved(n))
 start(i,playable)
}
function resultRow(i,k){
 const recent=k!==undefined,t=tracks[i]
 return '<div class="hit '+(i===id?'now':'')+'"><button class="hitMain" onclick="'+(recent?'restoreHistory('+k+')':'playFound('+i+')')+'">'+art(i)+info(i)+'</button><span class="sourceTag">'+esc(sourceLabel(i))+'</span><small>'+(t.d?time(t.d):'—')+'</small>'+btn('ellipsis-vertical','Меню трека','options('+i+')')+(recent?btn('x','Убрать из истории','removeHistory('+k+')'):'')+'</div>'
}
function renderResults(){
 if(results.hidden)return
 const q=query.value.trim().toLowerCase()
 if(!q){
  resultIds=[]
  results.innerHTML='<div class="historyTop"><b>Недавние поиски</b>'+(historyItems.length?'<button onclick="removeHistory()">Очистить</button>':'')+'</div>'+(historyItems.length?historyItems.map((h,k)=>h.t?resultRow(historyId(h),k):'<div class="hit saved"><button class="hitMain" onclick="restoreHistory('+k+')">'+ic('search')+'<b>'+esc(h.q)+'</b></button>'+btn('x','Убрать из истории','removeHistory('+k+')')+'</div>').join(''):'<p>Здесь появятся ваши запросы и выбранные треки.</p>')
 }else if(/^https?:/.test(q)){
  results.innerHTML='<button class="nav" onclick="runSearch()">'+ic('list-plus')+'Открыть ссылку</button>'
 }else{
  const local=tracks.map((_,i)=>i).filter(i=>!tracks[i].source&&(tracks[i].name+' '+tracks[i].artist).toLowerCase().includes(q))
  resultIds=[...local,...found]
  results.innerHTML=(searchStatus?'<p>'+esc(searchStatus)+'</p>':'')+resultIds.map(i=>resultRow(i)).join('')+(yaMissing?'<p>'+(regionBlock?'Яндекс Музыка недоступна в регионе сервера.':'Яндекс Музыка не ответила.')+' <a target="_blank" rel="noopener noreferrer" href="https://music.yandex.ru/search?text='+encodeURIComponent(query.value.trim())+'">Искать на сайте</a></p>':'')
 }
 icons()
}
function finderKey(e){
 if(e.key==='Escape'){e.preventDefault();hideFinder();return}
 const items=[...results.querySelectorAll('.hitMain')]
 if(e.key==='Enter'){e.preventDefault();if(items[focusIndex])items[focusIndex].click();else runSearch();return}
 if(!items.length||!['ArrowUp','ArrowDown'].includes(e.key))return
 e.preventDefault();focusIndex=(focusIndex+(e.key==='ArrowDown'?1:-1)+items.length)%items.length
 items.forEach((b,k)=>b.parentElement.classList.toggle('highlight',k===focusIndex))
 items[focusIndex].scrollIntoView({block:'nearest'})
}


function openAlbum(i){preview('https://music.youtube.com/browse/'+tracks[i].albumRef)}
function importBox(){hideFinder();
 pendingImport=null
 modal('Импорт музыки','<p>Публичные плейлисты Spotify, Apple Music, Deezer, SoundCloud и YouTube. Также можно вставить ссылку на трек SoundCloud или YouTube.</p><form class="importform" onsubmit="event.preventDefault();preview(this.link.value.trim())"><input type="url" required autofocus name="link" placeholder="https://…" maxlength="1000"><button class="cta">Получить треки</button></form>')
}
async function preview(q){
 hideFinder();const token=++searchSeq;pendingImport=null
 modal('Импорт','<p>Читаем список треков…</p>','import')
 try{
  let data=await callApi('import',{q})
  if(!pop.open||mode!=='import'||token!==searchSeq)return
  pendingImport=data
  const n=data.items.length
  modal('Импорт музыки','<b>'+esc(data.title)+'</b><p>'+esc(data.source)+' · Получено треков: '+n+'</p>'+(data.partial?'<p class="warn">Источник может показывать только часть плейлиста.</p>':'')+(!data.items[0].ref?'<p>После импорта выберите «Подобрать записи» для поиска аудиоверсий на SoundCloud.</p>':'')+'<ol class="preview">'+data.items.map(t=>{const i=remember(t);return '<li>'+art(i)+info(i)+'</li>'}).join('')+'</ol><div class="actions"><button class="cta" onclick="commitList()">Сохранить</button>'+(data.items[0].ref?'<button onclick="listenPreview()">Слушать</button>':'')+'</div>','import')
 }catch(e){if(pop.open&&mode==='import'&&token===searchSeq)modal('Импорт','<p>'+esc(e.message)+'</p><br><button class="cta" onclick="importBox()">Другая ссылка</button>')}
}
function listenPreview(){const ids=pendingImport.items.map(remember);pop.close();start(ids[0],ids)}
function commitList(){
 let data=pendingImport,ids=data.items.map(remember)
 const old=state.lists.findIndex(([title,...a])=>title===data.title&&a.join()===ids.join())
 if(old!==-1)return go(old)
 state.lists.push([data.title,...ids]);save();go(state.lists.length-1)
}
function listTools(ids){
 const missing=ids.filter(i=>tracks[i].source&&!resolved(i))
 return missing.length?'<div class="chips"><button class="selected" onclick="batchMatch()">Подобрать записи · '+missing.length+'</button><span>Для ручного выбора нажмите «Версии»</span></div>':''
}
const tokens=s=>new Set(String(s||'').normalize('NFKD').toLowerCase().replace(/\([^)]*(?:feat|remaster)[^)]*\)/gi,'').match(/[\p{L}\d]+/gu)||[])
function similarity(a,b){
 let x=tokens(a),y=tokens(b)
 return 2*[...x].filter(k=>y.has(k)).length/Math.max(1,x.size+y.size)
}
function score(t,x){
 let title=similarity(t.name,x.name),artist=similarity(t.artist.split(/,| & /)[0],x.artist.split(/,| & /)[0])
 const delta=t.d&&x.d?Math.abs(t.d-x.d):null
 const alternate=["live","remix","demo","slowed","cover","instrumental","acoustic","karaoke","sped","ремикс","кавер"].some(k=>tokens(t.name).has(k)!==tokens(x.name).has(k));return (alternate?-.32:0)+.62*title+.32*artist+(delta===null?0:delta<6?.06:delta>15?-.28:0)
}
let versionQuery='',versionJob=0
function accessLabel(t){
 if(t.source==='sc')return t.access==='SNIP'?'Фрагмент':t.access==='BLOCK'?'На сайте':t.access==='ALLOW'?'В плеере':'Проверить'
 if(t.clip)return 'Фрагмент'
 return 'На сайте'
}
function playable(t){return !!t&&((t.source==='sc'&&t.access!=='BLOCK')||!!t.clip)}
function provider(t){return t.video?'YouTube':services[t.source]}
function matchQuality(t,x){
 const base=primary(t),other=primary(x)
 const a=scoreAudio(base,other)
 const title=similarity(base.name,other.name)
 const common=similarity(base.artist+' '+base.name,other.name+' '+other.artist)
 let value=Math.max(a,.87*common)
 const alt=['remix','demo','live','slowed','cover','sped','instrumental','караоке','ремикс','кавер']
 if(alt.some(k=>tokens(base.name).has(k)!==tokens(other.name).has(k)))value=Math.min(value,.63)
 if(base.d&&other.d&&Math.abs(base.d-other.d)>Math.max(14,.1*base.d))value=Math.min(value,.69)
 if(title===0&&common<.45)value=0
 return Math.max(0,Math.min(1,value))
}
async function candidates(i,auto=false,custom=''){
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
 if(auto)return list.filter(t=>t.source==='sc'&&t.access!=='BLOCK'&&t.access!=='SNIP')
 return list
}
function matchHeader(i){
 return '<div class="matchIntro">'+art(i)+info(i)+'</div><form class="versionForm" onsubmit="event.preventDefault();searchVersions(this.term.value.trim())"><input name="term" required minlength="2" maxlength="175" value="'+esc(versionQuery)+'" aria-label="Уточнить название и исполнителя"><button class="cta">'+ic('search')+'Найти</button></form><div id="variants"><p>Сравниваем записи…</p></div>'
}
function matchBox(i,ids){
 ++matchJob;matchIds=ids.includes(i)?[...ids]:[i,...ids];chosenId=i;playNote.hidden=true
 const t=primary(tracks[i]);versionQuery=t.artist+' '+t.name
 modal('Выбрать версию',matchHeader(i),'pick')
 searchVersions('')
}
async function searchVersions(custom){
 const job=++versionJob,token=matchJob,box=document.getElementById('variants')
 box.innerHTML='<p>Ищем записи на площадках…</p>'
 try{
 const c=await candidates(chosenId,false,custom)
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
 t.match=version;save();pop.close();draw()
 if(playable(version))start(chosenId,matchIds)
 else playbackNote(chosenId,'Версия сохранена. Доступна на сайте площадки.')
}
function versionButton(i){
 const t=tracks[i]
 if(!t?.source)return ''
 if(t.match)return '<button class="versionFlag" onclick="matchBox('+i+',shown)">'+esc(provider(t.match))+' · '+accessLabel(t.match)+'</button>'
 if(t.source==='sc')return t.access==='SNIP'?'<button class="versionFlag" onclick="matchBox('+i+',shown)">Фрагмент</button>':''
 return '<button class="versionFlag" onclick="matchBox('+i+',shown)">Версии</button>'
}
function isClip(){return !!resolved(id)?.clip}
async function startClip(i,t,token){
 try{
 const data=await callApi('clip',{q:String(t.clip)})
 if(token!==playerSeq)return
 audio.src=data.url;await audio.play()
 }catch{if(token===playerSeq)playbackNote(i,'Фрагмент недоступен')}
}

async function batchMatch(){
 const ids=shown.filter(i=>tracks[i].source&&!resolved(i)),token=++matchJob
 let count=0,done=0,errors=0
 modal('Подбор записей','<p id="progress">Ищем треки…</p><br><button onclick="pop.close()">Остановить</button>','batch')
 for(const i of ids){
  if(token!==matchJob||!pop.open||mode!=='batch')return
  document.getElementById('progress').textContent=(done+1)+' / '+ids.length+' · '+tracks[i].name
  try{
   const c=await candidates(i,true)
   if(token!==matchJob||!pop.open||mode!=='batch')return
   if(c[0]?.rank>=.94){tracks[i].match=c[0];count++;save()}
  }catch{errors++}
  done++;if(errors>=3)break
  await new Promise(r=>setTimeout(r,450))
 }
 if(token===matchJob&&pop.open&&mode==='batch')modal('Подбор завершён','<p>Подобрано '+count+' из '+ids.length+'. Остальные записи можно выбрать вручную.</p>'+(errors?'<p>Ошибок источника: '+errors+'</p>':''))
 draw()
}
function trackTools(i){
 const t=tracks[i]
 return extraTools(i)+(t.source?'<button class="nav" onclick="matchBox('+i+',menuQueue)">'+ic('replace')+'Выбрать другую запись</button><button class="nav" onclick="lyrics('+i+')">'+ic('text')+'Текст песни</button>':'')+(t.albumRef?'<button class="nav" onclick="openAlbum('+i+')">'+ic('disc')+'Открыть альбом</button>':'')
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
 playerSeq++;remotePlaying=false;clearInterval(clockTimer)
 remote?.pause?.();remote=null;document.getElementById('soundEngine')?.remove()
 pos.textContent='0:00';seek.value=0;seek.style.setProperty('--v','0%')
}
function onlineState(value){
 if(remotePlaying===value)return
 remotePlaying=value
 if(value){playNote.hidden=true;
 recordListen()
 }
 draw()
}
function updateTime(position,length){
 if(!length||!Number.isFinite(length))return
 pos.textContent=time(position);end.textContent=time(length);seek.value=1000*position/length;seek.style.setProperty('--v',seek.value/10+'%')
 tracks[id].d=Math.round(length);syncWords(position)
}
function remoteToggle(){if(remote)remote.toggle();else playOnline(id)}
function remoteSeek(){
 const n=tracks[id].d*seek.value/1000
 if(remote&&Number.isFinite(n))remote.seekTo(n*1000)
}
function syncVolume(){remote?.setVolume?.(audio.muted?0:audio.volume*100)}
function sourceCredit(i){
 const t=resolved(i)
 if(t?.clip)return '<a class="sourceCredit" target="_blank" rel="noopener noreferrer" href="'+esc(original(t))+'">Deezer · Фрагмент</a>'
 if(!t||t.source!=='sc')return ''
 return '<a class="sourceCredit" target="_blank" rel="noopener noreferrer" href="'+esc(original(t))+'">SoundCloud · '+(t.access==='SNIP'?'Фрагмент':esc(t.artist))+'</a>'
}
async function playOnline(i){
 closeOnline();const token=playerSeq,t=resolved(i),valid=()=>token===playerSeq
 if(t?.clip){draw();return startClip(i,t,token)}
 if(!t||t.source!=='sc')return resolveBeforePlay(i,queue,mix)
 let began=false
 draw()
 const fail=()=>{if(valid()){closeOnline();draw();unavailable(i)}}
 try{
 await loadSound()
 if(!valid())return
 const frame=document.createElement('iframe')
 frame.id='soundEngine';frame.title='SoundCloud';frame.allow='autoplay';frame.hidden=true;frame.tabIndex=-1
 frame.src='https://w.soundcloud.com/player/?url='+encodeURIComponent(scURL(t))+'&auto_play=false&show_related=false&visual=false'
 document.body.append(frame)
 const w=remote=SC.Widget(frame),ev=SC.Widget.Events
 clockTimer=setTimeout(fail,15000)
 w.bind(ev.READY,()=>{if(!valid())return;clearTimeout(clockTimer);syncVolume()
 w.getDuration(d=>{if(valid())updateTime(0,d/1000)})
 w.getCurrentSound(item=>{
 if(!valid()||!item)return
 if(item.artwork_url)t.cover=item.artwork_url.replace('-large.','-t500x500.')
 if(item.user?.username)t.artist=item.user.username
 if(item.policy)t.access=item.policy
 if(item.permalink_url?.startsWith('https://soundcloud.com/'))t.ref=new URL(item.permalink_url).pathname
 draw();save()
 })
 w.play();clockTimer=setTimeout(()=>{if(valid()&&!began)fail()},8000)})
 w.bind(ev.PLAY,()=>{if(valid()){began=true;clearTimeout(clockTimer);onlineState(true)}})
 w.bind(ev.PAUSE,()=>{if(valid()&&began){clearTimeout(clockTimer);onlineState(false)}})
 w.bind(ev.PLAY_PROGRESS,e=>{if(valid()&&e.currentPosition>0){began=true;clearTimeout(clockTimer);onlineState(true);updateTime(e.currentPosition/1000,tracks[i].d||e.currentPosition/e.relativePosition/1000)}})
 w.bind(ev.FINISH,()=>{if(valid()){if(repeat){w.seekTo(0);w.play()}else advanceQueue()}})
 w.bind(ev.ERROR,fail)
 }catch{fail()}
}
function playbackNote(i,text){
 const t=tracks[i].match||tracks[i],link=t.link||t.ref?original(t):''
 if(id===i)pendingQueue=[...queue];const line=document.getElementById('playNote')
 line.innerHTML='<span>'+esc(text)+'</span><button onclick="matchBox('+i+',pendingQueue)">Выбрать версию</button>'+(link?'<a target="_blank" rel="noopener noreferrer" href="'+esc(link)+'">Открыть источник</a>':'')+btn('x','Закрыть сообщение','playNote.hidden=true')
 line.hidden=false;icons()
}
function primary(t){
 let name=t.name.replace(/\s*[\[(](?:feat\.?|ft\.?|official|original version)[^)\]]*[)\]]/gi,'').trim()
 let artist=t.artist.split(/,| & | feat\.? /i)[0].trim()
 const parts=name.split(/\s+[-–—]\s+/)
 if(t.video&&parts.length===2)[artist,name]=parts
 return {...t,name,artist}
}
function scoreAudio(t,x){
 const base=primary(t),other=primary(x)
 const joined=s=>Array.from(tokens(s)).sort().join('')
 const a=joined(base.name+' '+base.artist),b=joined(other.name)
 const exact=a===b||joined(base.name)===b&&joined(base.artist)===joined(other.artist)
 if(exact&&(!t.d||!x.d||Math.abs(t.d-x.d)<12))return 1
 return score(base,other)
}

