let previousPage='home',wordId=-1,lines=[],wordJob=0,activeLine=-1,menuQueue=[],artistTracks=[],artistName='',artistStatus='',artistJob=0,resolveJob=0,sleepTimer,sleepAt=0,lastTrack=-1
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
 if(e.key==='Escape'){if(!results.hidden)hideFinder();else if(page==='words')go(previousPage);return}
 if(e.target.matches('input,textarea,select')||e.metaKey||e.ctrlKey||e.altKey)return
 if(e.key==='/'){e.preventDefault();findTracks()}
 if(e.code==='Space'&&!e.target.closest('button,a')){e.preventDefault();toggle()}
 if(e.key==='ArrowRight')step(1)
 if(e.key==='ArrowLeft')step(-1)
 if(id>=0&&e.code==='KeyL')like(id)
 if(e.code==='KeyM')audio.muted=!audio.muted
 if(e.code==='KeyQ')go('queue')
}
let pendingQueue=[]
function extraTools(i){
 const t=tracks[i],target=t.source==='ya'||t.ref?t:resolved(i)
 let html='<button class="nav" onclick="like('+i+');pop.close()">'+ic('heart')+(state.fav.includes(i)?'Убрать из избранного':'В избранное')+'</button>'
 if(t.artist!=='Локальный файл')html+='<button class="nav" onclick="artistPage('+i+')">'+ic('user-round')+'Исполнитель</button><button class="nav" onclick="artistPage('+i+',true)">'+ic('radio')+'Радио по треку</button>'
 if(target)html+='<a class="nav" target="_blank" rel="noopener noreferrer" href="'+esc(original(target))+'">'+ic('external-link')+'Открыть в '+esc(target.video?'YouTube':services[target.source])+'</a><button class="nav" onclick="shareTrack('+i+')">'+ic('share-2')+'Поделиться</button>'
 if(t.key&&typeof offlineEntry==='function'){
  const off=offlineEntry(t)
  if(off)html+='<button class="nav" onclick="removeOfflineTrack(&quot;'+esc(off.id)+'&quot;,&quot;'+esc(off.key)+'&quot;)">'+ic('trash-2')+'Удалить из офлайна</button>'
  else if(target&&(target.source==='au'||target.clip))html+='<button class="nav" onclick="saveOfflineTrack('+i+')">'+ic('download')+'Скачать офлайн</button>'
 }
 return html
}
async function shareTrack(i){
 const t=tracks[i].source==='ya'||tracks[i].ref?tracks[i]:resolved(i)
 const url=original(t)
 try{await navigator.clipboard.writeText(url);pop.close();notice('Ссылка скопирована')}
 catch{modal('Поделиться','<input readonly value="'+esc(url)+'" onclick="this.select()">')}
}
function orderTools(i){
 if(page!=='queue'&&typeof page!=='number')return ''
 const arr=page==='queue'?queue:state.lists[page].slice(1),k=arr.indexOf(i)
 return '<div class="order">'+(k>0?btn('chevron-up','Выше','moveTrack('+i+',-1)'):'')+(k<arr.length-1?btn('chevron-down','Ниже','moveTrack('+i+',1)'):'')+(page==='queue'&&i!==id?btn('x','Убрать из очереди','moveTrack('+i+',0)'):'')+'</div>'
}
function moveTrack(i,dir){
 const arr=page==='queue'?queue:state.lists[page],k=arr.indexOf(i)
 if(!dir)arr.splice(k,1)
 else [arr[k],arr[k+dir]]=[arr[k+dir],arr[k]]
 save();draw()
}
function manageList(){return '<div class="chips"><button onclick="editName()">Переименовать</button><button onclick="exportList()">Скачать список</button><button onclick="removeList()">Удалить</button></div>'}
function editName(){modal('Переименовать','<form onsubmit="event.preventDefault();state.lists[page][0]=this.nick.value.trim()||state.lists[page][0];save();pop.close();draw()"><input name="nick" required maxlength="70" value="'+esc(state.lists[page][0])+'"><button class="cta">Сохранить</button></form>')}
function removeList(){modal('Удалить плейлист?','<p>'+esc(state.lists[page][0])+'</p><div class="actions"><button onclick="pop.close()">Отмена</button><button class="cta" onclick="state.lists.splice(page,1);save();go(&quot;home&quot;)">Удалить</button></div>')}
function exportList(){
 const [title,...ids]=state.lists[page]
 const text=ids.map(i=>tracks[i].artist+' — '+tracks[i].name+(resolved(i)?' '+original(resolved(i)):'')).join('\n')
 const a=document.createElement('a');a.download=title+'.txt';a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
async function artistPage(i,radio=false){
 const t=tracks[i],token=++artistJob
 artistName=t.artist;artistStatus='Ищем записи…';artistTracks=[i];go('artist')
 try{
  const {items}=await callApi('search',{q:artistName.slice(0,160),src:'match'})
  if(token!==artistJob||page!=='artist')return
  const {similarity}=await import("./matching.js")
  const picked=items.filter(x=>similarity(x.artist,artistName)>.34||x.name.toLowerCase().includes(artistName.toLowerCase()))
  artistTracks=Array.from(new Set([i,...picked.map(remember)]))
  artistStatus=picked.length?'':'Другие треки не найдены'
  if(radio&&artistTracks.length>1){
   const pool=artistTracks.slice(1).sort(()=>Math.random()-.5)
   start(pool[0],pool,true)
  }
 }catch{artistStatus='Каталог недоступен'}
 if(page==='artist')draw()
}
function renderArtist(){
 const albums=[...new Map(artistTracks.filter(i=>tracks[i].albumRef).map(i=>[tracks[i].albumRef,i])).values()]
 view.innerHTML='<div class="title"><h2>'+esc(artistName)+'</h2>'+btn('play','Слушать','selectTrack(shown[0])','round')+'</div><div class="chips">'+albums.map(i=>'<button onclick="openAlbum('+i+')">'+ic('disc')+esc(tracks[i].album||tracks[i].name)+'</button>').join('')+'</div><p>'+esc(artistStatus)+'</p>'+rows(artistTracks)
}
let wordsHtml='',wordSource='',geniusUrl='',directGenius=false
function renderWords(){
 const t=tracks[id]
 if(!t)return
 const ver=resolved(id)
 const audioSource=activeFile||!t.source?'Мои файлы':ver?provider(ver):sourceLabel(id)
 const empty=!lines.length&&(!wordsHtml.includes('class="lyrics"')||/Текст не найден|Инструментальная композиция/.test(wordsHtml))
 view.innerHTML='<div class="atmosphere"></div><div class="nowBar">'+btn('chevron-down','Вернуться','go(previousPage)','dot')+'<div class="credits"><span>'+ic('music-2')+esc(audioSource)+'</span><span>'+ic('file-text')+esc(wordSource)+'</span><a id="geniusLink" target="_blank" rel="noopener noreferrer" href="'+esc(geniusUrl)+'">'+(directGenius?'Genius ↗':'Поиск Genius ↗')+'</a></div>'+btn('file-text','Открыть текст','loadWordsFile()','dot')+btn('settings','Вид текста','textSettings()','dot')+'</div><div class="listening '+(empty?'instrumental':'')+'"><div class="sleeve">'+art(id)+'<div class="trackCaption">'+info(id)+heart(id)+btn('ellipsis','Управление треком','options(id)')+'</div></div><div id="words">'+wordsHtml+'</div></div>'
 const url=artUrl(t)
 if(url)view.querySelector('.atmosphere').style.backgroundImage='url('+JSON.stringify(url)+')'
 activeLine=-1
 if(lines.length)syncWords((Number(seek.value)||0)*(t.d||0)/1000)
}
function jump(t){
 if(!tracks[id])return;if(!tracks[id].source||usingAudio())audio.currentTime=t
 else if(remote&&tracks[id].d)remote.seekTo(remote.toggle?t*1000:t,true)
 if(typeof refreshIntegration==='function')refreshIntegration(true)
}
function syncWords(seconds){
 if(page!=='words'||!lines.length||!Number.isFinite(seconds))return
 const k=lines.findLastIndex(l=>l.at<=seconds)
 if(k===activeLine)return
 activeLine=k
 const box=document.getElementById('words')
 if(!box)return
 box.querySelector('.currentLine')?.classList.remove('currentLine')
 const line=box.children[k]
 if(line){line.classList.add('currentLine');if(!state.manualScroll)box.scrollTo({top:line.offsetTop-box.clientHeight*.38,behavior:state.still?'auto':'smooth'})}
}
async function lyrics(i){
 if(i!==id){pop.close();await start(i,menuQueue.length?menuQueue:[i]);if(id!==i)return}
 const token=++wordJob,t=tracks[id];wordId=id;lines=[];wordSource='Ищем текст';directGenius=false
 const params={artist:t.artist,q:t.name,video:+!!t.video,d:t.d||0}
 geniusUrl='https://genius.com/search?'+new URLSearchParams({q:t.artist+' '+t.name})
 wordsHtml='<p>Ищем текст песни…</p>'
 if(page!=='words')previousPage=page
 go('words')
 if(!t.source&&state.disableFileCovers){wordSource='Локальный текст';wordsHtml='<p>Выберите файл .lrc или .txt с текстом песни.</p>';draw();return}
 try{
 callApi('genius',params).then(g=>{
  if(token!==wordJob||id!==i||!g.direct)return
  geniusUrl=g.url;directGenius=true
  const a=document.getElementById('geniusLink');if(a){a.href=g.url;a.textContent='Genius ↗'}
 }).catch(()=>{})
 const r=await callApi('lyrics',params)
 if(token!==wordJob||page!=='words'||id!==wordId)return
 lines=Array.from((r.synced||'').matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]\s*([^\r\n[]+)/g),m=>({at:Number(m[1])*60+Number(m[2]),text:m[3].trim()})).filter(l=>l.text)
 wordsHtml=lines.length?lines.map(l=>'<button onclick="jump('+l.at+')">'+esc(l.text)+'</button>').join(''):'<p class="lyrics">'+esc(r.text||(r.instrumental?'Инструментальная композиция':'Текст не найден'))+'</p>'
 wordSource=r.source||'Текст не найден'
 }catch{if(token!==wordJob)return;wordSource='Текст недоступен';wordsHtml='<p>Текст недоступен</p>'}
 if(page==='words')draw()
}
function setAccent(value){state.accent=value;save();applyAppearance();draw()}
function setSleep(minutes){
 clearTimeout(sleepTimer);sleepAt=0
 if(minutes){sleepAt=Date.now()+minutes*60000;sleepTimer=setTimeout(()=>{if(isPlaying())toggle();sleepAt=0;notice('Таймер сна завершён')},minutes*60000)}
 draw()
}
