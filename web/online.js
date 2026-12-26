let searchSeq=0,debounce,filterBy='all',found=[],searchStatus='',pendingImport,matchJob=0,remote=null,remotePlaying=false,playerSeq=0,clockTimer,matchIds=[],chosenId,proposals=[]
const services={video:'Клипы',yt:'YouTube Music',sc:'SoundCloud',sp:'Spotify',ap:'Apple Music',dz:'Deezer'}
const resolved=i=>tracks[i]?.match||(tracks[i]?.ref?tracks[i]:null)
const isPlaying=()=>tracks[id]?.source?remotePlaying:!audio.paused
const scURL=t=>(t.ref.startsWith('/tracks/')?'https://api.soundcloud.com':'https://soundcloud.com')+t.ref
const original=t=>t.source==='yt'?'https://www.youtube.com/watch?v='+encodeURIComponent(t.ref):scURL(t)
function sourceLabel(i){const t=tracks[i];return services[t.source]+(t.match?' · '+(t.match.source==='yt'?'YT':'SC'):t.ref?'':' · Подобрать')}
function coverArt(i){
 const t=resolved(i)||tracks[i],url=t.cover
 if(url&&/^https:\/\/(?:i\.ytimg\.com|i\d+\.sndcdn\.com)\//.test(url))return '<img loading="lazy" alt="" class="art" src="'+esc(url)+'">'
 return '<span class="art badge '+t.source+'">'+ic(t.source==='sc'?'cloud':t.source==='yt'?'youtube':'music-2')+'</span>'
}
function notice(msg){let b=document.createElement('div');b.className='toast';b.textContent=msg;document.body.appendChild(b);setTimeout(()=>b.remove(),3800)}
async function callApi(route,params){
 const r=await fetch('/api/'+route+'?'+new URLSearchParams(params),{signal:AbortSignal.timeout(32000)})
 if(!r.headers.get('content-type')?.includes('json'))throw Error('Для поиска запустите сервер esll//music.')
 const data=await r.json();if(!r.ok||data.error)throw Error(data.error||'Ошибка сервиса')
 return data
}
function remember(t){
 const old=tracks.findIndex(x=>x.key===t.key)
 if(old!==-1)return old
 return tracks.push(t)-1
}
function typeSearch(){
 clearTimeout(debounce);searchSeq++;filterBy='all';found=[];searchStatus=''
 page=query.value.trim()?'search':'home';scrollTo(0,0);draw()
 if(page==='search'&&query.value.trim().length>1&&!/^https?:/.test(query.value))debounce=setTimeout(runSearch,650)
}
async function runSearch(){
 clearTimeout(debounce)
 const q=query.value.trim()
 if(/^https?:/.test(q))return preview(q)
 page='search';let seq=++searchSeq;found=[];filterBy='all'
 if(q.length<2){searchStatus='Введите хотя бы два символа';draw();return}
 searchStatus='Поиск на YouTube Music и SoundCloud…';draw()
 try{
  let result=await callApi('search',{q})
  if(seq!==searchSeq)return
  found=result.items.map(remember)
  searchStatus=result.failed?.length?'Недоступно: '+result.failed.join(', '):found.length?'':'В интернете ничего не найдено'
 }catch(e){if(seq===searchSeq)searchStatus=e.message}
 if(seq===searchSeq)draw()
}
function renderResults(){
 const q=query.value.trim().toLowerCase()
 let local=tracks.map((_,i)=>i).filter(i=>!tracks[i].source&&(tracks[i].name+' '+tracks[i].artist).toLowerCase().includes(q))
 const albums=[...new Map(found.filter(i=>tracks[i].albumRef).map(i=>[tracks[i].albumRef,i])).values()]
 const groups={all:['Все',[...local,...found]],yt:['YouTube Music',found.filter(i=>tracks[i].source==='yt'&&!tracks[i].video)],video:['Клипы',found.filter(i=>tracks[i].video)],sc:['SoundCloud',found.filter(i=>tracks[i].source==='sc')],album:['Альбомы',albums],local:['На устройстве',local]}
 let ids=groups[filterBy][1]
 view.innerHTML='<div class="title"><h2>Поиск</h2><button onclick="importBox()">'+ic('list-plus')+'Импорт</button></div><div class="chips">'+Object.entries(groups).map(([k,[name,g]])=>'<button class="'+(k===filterBy?'selected':'')+'" onclick="filterBy=\''+k+'\';draw()">'+name+' · '+g.length+'</button>').join('')+'</div><p class="status">'+esc(searchStatus||(!q?'Введите название песни или вставьте ссылку на плейлист.':''))+'</p>'+(filterBy==='album'?ids.map(i=>'<button class="nav pl album" onclick="openAlbum('+i+')">'+art(i)+esc(tracks[i].album||tracks[i].name)+'</button>').join('')||'<p>Нет альбомов</p>':ids.length?rows(ids):'')
}
function openAlbum(i){preview('https://music.youtube.com/browse/'+tracks[i].albumRef)}
function importBox(){
 pendingImport=null
 modal('Импорт музыки','<p>Публичные плейлисты Spotify, Apple Music, Deezer, SoundCloud и YouTube. Также можно вставить ссылку на трек SoundCloud или YouTube.</p><form class="importform" onsubmit="event.preventDefault();preview(this.link.value.trim())"><input type="url" required autofocus name="link" placeholder="https://…" maxlength="1000"><button class="cta">Получить треки</button></form>')
}
async function preview(q){
 const token=++searchSeq;pendingImport=null
 modal('Импорт','<p>Читаем список треков…</p>','import')
 try{
  let data=await callApi('import',{q})
  if(!pop.open||mode!=='import'||token!==searchSeq)return
  pendingImport=data
  const n=data.items.length
  modal('Импорт музыки','<b>'+esc(data.title)+'</b><p>'+esc(data.source)+' · Получено треков: '+n+'</p>'+(data.partial?'<p class="warn">Источник может показывать только часть плейлиста.</p>':'')+(!data.items[0].ref?'<p>После импорта выберите «Подобрать записи» для поиска версий на YouTube Music и SoundCloud.</p>':'')+'<ol class="preview">'+data.items.map(t=>'<li>'+esc(t.name)+'<small>'+esc(t.artist)+'</small></li>').join('')+'</ol><div class="actions"><button class="cta" onclick="commitList()">Сохранить</button>'+(data.items[0].ref?'<button onclick="listenPreview()">Слушать</button>':'')+'</div>','import')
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
 return missing.length?'<div class="chips"><button class="selected" onclick="batchMatch()">Подобрать записи · '+missing.length+'</button><span>Нажмите на трек для ручного выбора</span></div>':''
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
async function candidates(i,auto=false){
 let t=tracks[i],q=(t.artist.split(',')[0]+' '+t.name).slice(0,175)
 const {items}=await callApi('search',{q,src:auto?'match':'all'})
 return items.map(x=>({...x,rank:score(t,x)})).sort((a,b)=>b.rank-a.rank)
}
async function matchBox(i,ids){
 const token=++matchJob;matchIds=ids;chosenId=i
 modal('Выбрать запись',info(i)+'<p>Поиск совпадений…</p>','pick')
 try{
  const c=await candidates(i)
  if(token!==matchJob||mode!=='pick'||!pop.open)return
  proposals=[...c.filter(x=>x.source==='yt'&&!x.video).slice(0,4),...c.filter(x=>x.video).slice(0,3),...c.filter(x=>x.source==='sc').slice(0,5)].sort((a,b)=>b.rank-a.rank)
  modal('Выбрать запись',info(i)+'<br><p>Выберите версию для сохранения и воспроизведения</p>'+(proposals.map((t,k)=>'<button class="choice" onclick="choose('+k+')"><b>'+esc(t.name)+'</b><small>'+esc(t.artist)+' · '+(t.video?'Клип':services[t.source])+(t.d?' · '+time(t.d):'')+'</small></button>').join('')||'<p>Подходящих записей нет.</p>'),'pick')
 }catch(e){if(token===matchJob&&pop.open&&mode==='pick')modal('Ошибка','<p>'+esc(e.message)+'</p>')}
}
function choose(k){
 const t=tracks[chosenId]
 if(t.ref){const i=remember(proposals[k]);pop.close();return start(i,matchIds.map(x=>x===chosenId?i:x))}
 t.match=proposals[k];save();pop.close();start(chosenId,matchIds)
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
   if(c[0]?.rank>=.91&&similarity(tracks[i].name,c[0].name)===1){tracks[i].match=c[0];count++;save()}
  }catch{errors++}
  done++;if(errors>=3)break
  await new Promise(r=>setTimeout(r,450))
 }
 if(token===matchJob&&pop.open&&mode==='batch')modal('Подбор завершён','<p>Подобрано '+count+' из '+ids.length+'. Остальные записи можно выбрать вручную.</p>'+(errors?'<p>Ошибок источника: '+errors+'</p>':''))
 draw()
}
function trackTools(i){
 const t=tracks[i]
 return (t.source?'<button class="nav" onclick="matchBox('+i+',shown)">'+ic('replace')+'Выбрать другую запись</button><button class="nav" onclick="lyrics('+i+')">'+ic('text')+'Текст песни</button>':'')+(t.albumRef?'<button class="nav" onclick="openAlbum('+i+')">'+ic('disc')+'Открыть альбом</button>':'')
}
async function lyrics(i){
 const t=tracks[i];modal('Текст песни','<p>Поиск в LRCLIB…</p>','lyrics')
 try{const r=await callApi('lyrics',{artist:t.artist,q:t.name})
 if(mode==='lyrics'&&pop.open)modal('Текст песни','<p class="lyrics">'+esc(r.text||(r.instrumental?'Инструментал':'Текст не найден'))+'</p><small>LRCLIB</small>')
 }catch{if(mode==='lyrics'&&pop.open)modal('Текст песни','<p>Текст недоступен.</p>')}
}
const loaded={}
function loadPlatform(key){
 if(loaded[key])return loaded[key]
 return loaded[key]=new Promise((resolve,reject)=>{
  const s=document.createElement('script')
  s.src=key==='yt'?'https://www.youtube.com/iframe_api':'https://w.soundcloud.com/player/api.js'
  if(key==='yt')window.onYouTubeIframeAPIReady=resolve
  else s.onload=resolve
  s.onerror=()=>{delete loaded[key];reject(Error('Не удалось загрузить плеер'))}
  document.head.append(s)
 })
}
function closeOnline(){
 playerSeq++;remotePlaying=false;clearInterval(clockTimer)
 remote?.destroy?.();remote=null;dock.replaceChildren();dock.hidden=true;dock.classList.remove('large')
 pos.textContent='0:00';seek.value=0;seek.style.setProperty('--v','0%')
}
function stopOnline(){closeOnline();mix=false;draw()}
function onlineState(value){
 if(remotePlaying===value)return
 remotePlaying=value
 if(value){
 state.recent=[id,...state.recent.filter(x=>x!==id)].slice(0,100);save()
 }
 draw()
}
function updateTime(position,length){
 if(!length||!Number.isFinite(length))return
 pos.textContent=time(position);end.textContent=time(length);seek.value=1000*position/length;seek.style.setProperty('--v',seek.value/10+'%')
 tracks[id].d=Math.round(length)
}
function remoteToggle(){
 if(!remote){playOnline(id);return}
 if(remote.toggle)remote.toggle()
 else if(remotePlaying)remote.pauseVideo?.()
 else remote.playVideo?.()
}
function remoteSeek(){
 const n=tracks[id].d*seek.value/1000
 if(remote&&n)remote.seekTo(remote.toggle?n*1000:n,true)
}
function syncVolume(){remote?.setVolume?.(audio.muted?0:audio.volume*100)}
async function playOnline(i){
 closeOnline();const token=playerSeq,t=resolved(i),valid=()=>token===playerSeq
 if(!t)return matchBox(i,queue)
 dock.hidden=false
 dock.innerHTML='<div class="dockhead"><b>'+services[t.source]+'</b><a rel="noopener noreferrer" target="_blank" href="'+esc(original(t))+'">Открыть</a>'+btn('replace','Другая запись','matchBox(id,queue)')+btn('x','Закрыть','stopOnline()')+'</div><div id="embed"></div><small id="hint">Загружаем плеер…</small>'
 draw()
 const hint=document.getElementById('hint'),message=s=>{if(valid())hint.textContent=s}
 const fail=()=>{if(valid()){onlineState(false);message('Запись недоступна. Выберите другую версию кнопкой ↔ или откройте источник.')}}
 const frame=document.createElement('iframe')
 frame.title=services[t.source];frame.allow='autoplay; encrypted-media; fullscreen; picture-in-picture'
 frame.referrerPolicy='strict-origin-when-cross-origin';frame.allowFullscreen=true
 frame.src=t.source==='yt'?'https://www.youtube.com/embed/'+encodeURIComponent(t.ref)+'?enablejsapi=1&playsinline=1&autoplay=1&origin='+encodeURIComponent(location.origin):'https://w.soundcloud.com/player/?url='+encodeURIComponent(scURL(t))+'&auto_play=true&color=%23ff3549&show_related=false&visual=false'
 document.getElementById('embed').append(frame)
 const warning=setTimeout(()=>message('Если плеер недоступен, выберите другую запись или откройте источник.'),11000)
 try{
 await loadPlatform(t.source)
 if(!valid())return
 if(t.source==='yt'){
 remote=new YT.Player(frame,{events:{
 onReady:e=>{if(!valid())return;clearTimeout(warning);message('');syncVolume();e.target.playVideo()
 clockTimer=setInterval(()=>{if(valid())updateTime(e.target.getCurrentTime(),e.target.getDuration())},500)},
 onStateChange:e=>{if(!valid())return;if(e.data===0)return repeat?e.target.playVideo():step(1);if(e.data===1||e.data===2)onlineState(e.data===1)},
 onError:()=>{clearTimeout(warning);fail()},onAutoplayBlocked:()=>message('Нажмите ▶ в окне YouTube.')
 }})
 }else{
 const w=remote=SC.Widget(frame),ev=SC.Widget.Events
 w.bind(ev.READY,()=>{if(!valid())return;clearTimeout(warning);message('');syncVolume();w.getDuration(d=>{if(valid())updateTime(0,d/1000)});w.play()})
 w.bind(ev.PLAY,()=>{if(valid())onlineState(true)})
 w.bind(ev.PAUSE,()=>{if(valid())onlineState(false)})
 w.bind(ev.PLAY_PROGRESS,e=>{if(valid())updateTime(e.currentPosition/1000,tracks[i].d||e.currentPosition/e.relativePosition/1000)})
 w.bind(ev.FINISH,()=>{if(valid())repeat?w.play():step(1)})
 w.bind(ev.ERROR,()=>{clearTimeout(warning);fail()})
 }
 }catch{clearTimeout(warning);fail()}
}


