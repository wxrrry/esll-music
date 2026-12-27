const tracks=[]
let state=JSON.parse(localStorage.esll1||'null')||{version:2,user:'Слушатель',fav:[],recent:[],lists:[],remote:[]}
state.noClips??=true
if(state.version!==2){
 const migrate=ids=>ids.filter(i=>i>=6).map(i=>i-6)
 state.fav=migrate(state.fav);state.recent=migrate(state.recent)
 state.lists=state.lists.map(([name,...ids])=>[name,...migrate(ids)]).filter(([name,...ids])=>ids.length||!['Ночной город','Фокус','В дороге'].includes(name))
 historyItems=historyItems.filter(h=>!h.t||h.t.source);storeHistory()
 state.version=2
}
let page='home',id=-1,offset=0,queue=[],shuffle=false,repeat=false,mode='',shown=[],mix=false,navHistory=['home'],navIndex=0,navigatingHistory=false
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
const save=()=>{
 const useful=new Set([...state.fav,...state.recent,...state.lists.flatMap(l=>l.slice(1))])
 const remote=[],map=new Map()
 tracks.forEach((t,i)=>{if(t.source&&useful.has(i))map.set(i,remote.push(t)-1)})
 const pack=ids=>ids.filter(i=>map.has(i)).map(i=>map.get(i))
 try{localStorage.esll1=JSON.stringify({...state,remote,fav:pack(state.fav),recent:pack(state.recent),lists:state.lists.map(([name,...ids])=>[name,...pack(ids)])})}catch{notice('Недостаточно места в браузере для сохранения')}
}
const icons=()=>lucide.createIcons(),ic=(n,c='')=>'<i data-lucide="'+n+'" class="'+c+'"></i>',btn=(n,t,fn,c='')=>'<button title="'+t+'" aria-label="'+t+'" class="'+c+'" onclick="'+fn+'">'+ic(n)+'</button>',art=i=>trackArt(tracks[i],i),time=d=>!d&&d!==0?'—':Math.floor(d/60)+':'+String(Math.floor(d%60)).padStart(2,'0'),info=i=>'<span class="cut"><b>'+esc(tracks[i].name)+'</b><small>'+esc(tracks[i].artist)+'</small></span>'
const pages={home:['house','Главная'],all:['compass','Обзор'],fav:['heart','Избранное'],recent:['history','Недавние'],local:['folder','Мои файлы'],queue:['list-music','Очередь'],search:['search','Результаты поиска']}

function nav(p){return btn(pages[p][0],pages[p][1],"go('"+p+"')","nav "+p+(p===page?" active":""))}
function library(){modal('Плейлисты','<button class="nav" onclick="importBox()">'+ic('list-plus')+'Импорт по ссылке</button>'+state.lists.map(([n,i],k)=>'<button class="nav pl" onclick="go('+k+')">'+art(i)+'<span class="cut">'+esc(n)+'</span></button>').join('')+'<button class="nav" onclick="createList()">'+ic('plus')+'Создать плейлист</button>')}
function findTracks(){pop.close();showFinder();query.focus();query.select()}
function go(p){
 if(!navigatingHistory&&p!==page){
  navHistory=navHistory.slice(0,navIndex+1)
  navHistory.push(p)
  if(navHistory.length>40)navHistory.shift()
  navIndex=navHistory.length-1
 }
 if(typeof p==='number')prepare(state.lists[p].slice(1,6),true);hideFinder();found=[];searchStatus='';page=p;query.value='';side.classList.remove('open');pop.close();document.querySelector('main').scrollTo(0,0);draw()
}
function heart(i){return btn('heart',state.fav.includes(i)?'Убрать из избранного':'В избранное','like('+i+')',state.fav.includes(i)?'on':'')}
function like(i){if(i<0)return;state.fav=state.fav.includes(i)?state.fav.filter(x=>x!==i):[i,...state.fav];save();draw();scheduleWave()}
function rows(ids){shown=ids;return ids.map(i=>'<div class="row '+(id===i?'current':'')+'"><button class="track" onclick="selectTrack('+i+')">'+art(i)+info(i)+'</button><span class="sourceTag">'+esc(sourceLabel(i))+'</span>'+versionButton(i)+orderTools(i)+heart(i)+'<small>'+(tracks[i].d?time(tracks[i].d):'—')+'</small>'+btn('ellipsis','Управление треком','options('+i+')')+'</div>').join('')||'<p>Здесь пока нет треков.</p>'}
function draw(){
 document.body.classList.toggle('expanded',page==='words')
renderAvatar()

side.innerHTML='<button class="brand" title="esll // music" aria-label="esll // music" onclick="go(&quot;home&quot;)">'+BRAND_MARK+'</button>'
 +'<div class="railGroup">'
 +nav('home')
 +btn('user-round','Профиль','profile()','nav '+(page==='profile'?'active':''))
 +btn('search','Поиск','findTracks()','nav')
 +btn('library','Плейлисты','library()','nav')
 +btn('settings','Настройки','settings()','nav '+(page==='settings'?'active':''))
 +'</div>'
 +'<div class="line"></div>'
 +'<div class="railTiles">'
 +nav('fav')
 +nav('recent')
 +nav('local')
 +state.lists.map(([n,i],k)=>'<button title="'+esc(n)+'" class="nav pl '+(page===k?'active':'')+'" onclick="go('+k+')">'+art(i)+'</button>').join('')
 +btn('plus','Создать плейлист','createList()','nav addTile')
 +'</div>'
 +'<div class="railSpacer"></div>'
 +'<button class="avatar railAvatar" onclick="profile()" title="Профиль" aria-label="Профиль">А</button>'
renderAvatar();syncNavArrows();if(typeof updateFxButton==='function')updateFxButton()
let all=tracks.map((_,i)=>i),playing=isPlaying()
if(page==='words')renderWords();else if(page==='artist')renderArtist()
else if(page==='home')renderHome()
else if(page==='profile')renderProfile()
else if(page==='settings')renderSettings()
else if(page==='wave')view.innerHTML='<div class="title"><h2>Моя волна</h2>'+btn('refresh-cw','Обновить','loadWave(true)','dot')+'</div>'+rows(waveIds)

else{
let list=state.lists[page],ids=list?list.slice(1):({all,fav:state.fav,recent:state.recent,local:all.filter(i=>!tracks[i].source),queue,search:all.filter(i=>(tracks[i].name+' '+tracks[i].artist).toLowerCase().includes(query.value.toLowerCase().trim()))})[page]
view.innerHTML='<div class="title"><h2>'+esc(list?list[0]:pages[page][1])+'</h2>'+(ids.length?btn('play','Слушать','selectTrack(shown[0])','round'):'')+'</div>'+(list?manageList()+listTools(ids):page==='recent'&&ids.length?'<button class="clearRecent" onclick="state.recent=[];save();draw();scheduleWave()">Очистить историю</button>':'')+(page==='local'?'<p>Аудио остаётся в этой вкладке. Для поиска обложек используются название и исполнитель. Настроить это можно в разделе «Медиатека».</p><br><button class="cta" onclick="files.click()">Выбрать файлы</button><br><br>':'')+(list&&!ids.length?'<p>Найдите песню и нажмите на три точки рядом с ней, чтобы добавить её в плейлист.</p>':rows(ids))}
song.innerHTML=id<0?'<button onclick="findTracks()">'+ic('music-2')+'Выбрать трек</button>':'<div class="songMeta"><button onclick="expand()">'+art(id)+info(id)+'</button>'+sourceCredit(id)+'</div>'+heart(id)
buttons.innerHTML=btn('shuffle','Перемешать','shuffle=!shuffle;draw()',shuffle?'on':'')+btn('skip-back','Предыдущий','step(-1)')+btn(starting?'loader':playing?'pause':'play',starting?'Отменить загрузку':playing?'Пауза':'Играть','toggle()',starting?'round starting':'round')+btn('skip-forward','Следующий','step(1)')+btn('repeat-1','Повтор трека','repeat=!repeat;draw()',repeat?'on':'')
end.textContent=isClip()&&audio.duration?time(audio.duration):tracks[id]?.d?time(tracks[id].d):'—'
refreshIntegration();refreshMedia();if(pop.open&&mode==='big')expand()
icons()}
function shiftCards(d){offset=(offset+d+waveIds.length)%waveIds.length;draw()}
function selectTrack(i){start(i,shown)}
function start(i,ids,w=false,retry=false,automatic=false,fromSearch=false){
 if(!retry)exactSelection=fromSearch?i:-1
 if(!retry&&!automatic)autoSkipped.clear()
 if(!tracks[i])return
 if(!retry){attempts=new Set();youtubeBackup=null}
 activeFile=null
 resolveJob++;playNote.hidden=true
 audio.pause();closeOnline()
 queue=[...new Set(ids.includes(i)?ids:[i,...ids])]
 mix=w;id=i;lastCounted=-1;starting=!!tracks[i].source;loadedAudio=-1
 const track=tracks[i]
 if(!retry&&fromSearch&&playable(track))delete track.match
 if(!retry&&track.source&&!track.match?.manual&&!(fromSearch&&playable(track))){
  activeFile=localVersion(track)
  if(activeFile){
   starting=false;loadedAudio=i
   audio.onerror=()=>{if(id===i&&activeFile){activeFile=null;start(i,ids,w,true)}}
   audio.src=activeFile.url;playAudio();draw();return
  }
  restoreSuccess(track)
 }
 const t=resolved(i)
 if(track.source&&(!t||(!retry&&!fromSearch&&!t.manual&&!t.confirmed&&(isFragment(t)||youtubeTrack(t)))||
    (isFragment(t)&&(state.noClips||mix))||(!fromSearch&&failedRecently(t.key))))return resolveBeforePlay(i,queue,w)
 if(tracks[i].source){
  attempts.add(t.key)
  if(isFragment(t))notice('Доступен фрагмент · '+provider(t))
  return playOnline(i)
 }
 loadedAudio=i;audio.src=tracks[i].url;playAudio();draw()
}
function playAudio(){audio.play().catch(e=>{if(e.name!=='AbortError')modal('Ошибка','<p>Браузер не смог воспроизвести файл.</p>')})}
function toggle(){
 if(starting){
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
function step(d,automatic=false){if(automatic)autoSkipped=new Set([id]);if(!queue.length)return wave();let k=queue.indexOf(id),n=queue.length;start(queue[(k+(shuffle&&n>1?1+Math.floor(Math.random()*(n-1)):d)+n)%n],queue,mix,false,automatic)}
function modal(title,html,m=''){hideFinder();mode=m;pop.innerHTML='<div class="title"><h2>'+title+'</h2>'+btn('x','Закрыть','pop.close()')+'</div>'+html;if(!pop.open)pop.showModal();icons()}
function expand(){if(id<0)return findTracks();if(page==='words')go(previousPage);else lyrics(id)}
function createList(i=-1){modal('Новый плейлист','<form onsubmit="event.preventDefault();make(this.nick.value,'+i+')"><input name="nick" required pattern=".*\\S.*" autofocus placeholder="Название" maxlength="50"><button class="cta">Создать</button></form>')}
function make(n,i){state.lists.push(i<0?[n]:[n,i]);save();go(state.lists.length-1)}
function options(i){menuQueue=!results.hidden?[...resultIds]:[...shown];if(!menuQueue.includes(i))menuQueue=[i];modal('Трек',trackTools(i)+'<p>Добавить в плейлист</p>'+state.lists.map(([n,...ids],k)=>'<button class="nav" onclick="editList('+k+','+i+')">'+ic(ids.includes(i)?'minus-circle':'plus-circle')+esc(n)+'</button>').join('')+'<button class="nav" onclick="createList('+i+')">'+ic('plus')+'Новый плейлист</button><button class="nav" onclick="enqueue('+i+')">'+ic('list-plus')+'Играть следующим</button>')}
function enqueue(i){if(i!==id){queue=queue.filter(x=>x!==i);queue.splice(queue.indexOf(id)+1,0,i)}pop.close();go('queue')}
function editList(k,i){let l=state.lists[k];if(l.includes(i))l.splice(l.indexOf(i),1);else l.push(i);save();pop.close();draw()}
files.onchange=()=>{importFiles(Array.from(files.files));files.value=''}
query.onfocus=showFinder;query.onclick=showFinder;query.oninput=typeSearch;query.onkeydown=finderKey
document.addEventListener('click',e=>{if(!e.target.closest('aside,#menu'))side.classList.remove('open')})
document.onkeydown=shortcuts
audio.onplaying=()=>{if(loadedAudio!==id||!tracks[id]||tracks[id].source&&!usingAudio())return;starting=false;clearTimeout(clockTimer);rememberSuccess(id);recordListen();prepareNext();draw()}
audio.onpause=draw;audio.onended=()=>repeat?playAudio():advanceQueue()
audio.ontimeupdate=()=>{if(!tracks[id]||tracks[id].source&&!usingAudio())return;syncWords(audio.currentTime);pos.textContent=time(audio.currentTime);seek.value=1000*audio.currentTime/(audio.duration||1);seek.style.setProperty('--v',seek.value/10+'%')}
seek.oninput=()=>{if(!tracks[id])return;if(tracks[id].source&&!usingAudio())remoteSeek();else if(audio.duration)audio.currentTime=audio.duration*seek.value/1000;if(typeof refreshIntegration==='function')refreshIntegration(true)}
vol.oninput=()=>{audio.muted=false;audio.volume=vol.value/100}
audio.onvolumechange=()=>{localStorage.volume=audio.volume;syncVolume();mute.innerHTML=ic(audio.muted||!audio.volume?'volume-x':'volume-2');vol.style.setProperty('--v',audio.muted?'0%':vol.value+'%');icons()}
audio.volume=Number(localStorage.volume??.7);vol.value=audio.volume*100;save();initFeatures();draw();loadWave()

let frame=0,lastCanvas
function animate(now){
 requestAnimationFrame(animate)
 const c=document.getElementById('ribbon')
 if(!c||!c.clientWidth)return
 let w=c.clientWidth,h=c.clientHeight,scale=Math.min(devicePixelRatio,2)
 const still=!!state.still||matchMedia('(prefers-reduced-motion: reduce)').matches
 if(c===lastCanvas&&c.width===Math.round(w*scale)&&(still||now-frame<42))return
 frame=now;lastCanvas=c;c.width=Math.round(w*scale);c.height=Math.round(h*scale)
 const g=c.getContext('2d');g.scale(scale,scale)
 const accent=state.accent||'#ff3b4e'
 const t=still?0.4:now/(isPlaying()?1400:3000)
 const {sin,cos,sqrt,max,min,PI}=Math
 // Glowing halftone dot-matrix wave background
 const cols=52,rows=24,cw=w/cols,ch=h/rows
 for(let r=0;r<rows;r++){
  const v=(r+0.5)/rows
  for(let col=0;col<cols;col++){
   const u=(col+0.5)/cols
   const dx=(u-0.58)/0.42
   const dy=(v-0.50)/0.42
   const dist=sqrt(dx*dx+dy*dy)
   if(dist>1.12)continue
   const env=max(0,1-dist*dist)
   const w1=0.5+0.5*sin(u*9.5-t*1.25+cos(v*5.2+t*0.75)*1.4)
   const w2=0.5+0.5*cos(u*13.5+v*6.5+t*0.9)
   const ring=0.5+0.5*sin(dist*10.5-t*1.5)
   const energy=env*(0.24+0.42*w1+0.18*w2+0.26*ring)
   if(energy<0.08)continue
   const rad=min(cw,ch)*0.40*min(1,energy*1.08)
   g.fillStyle=accent
   g.globalAlpha=min(0.88,0.14+energy*0.76)
   g.beginPath()
   g.arc(col*cw+cw*0.5,r*ch+ch*0.5,rad,0,PI*2)
   g.fill()
  }
 }
 // Flowing dotted wave ribbons overlay
 for(let j=0;j<=26;j++){
  const v=j/26
  g.beginPath()
  for(let i=0;i<110;i++){
   const x=i/109,a=x*PI*2,env=sin(PI*x)**1.3
   const y=.5+env*(.24*sin(1.48*a+v*3.4+t)+.13*cos(a*2.25-v*1.5+t*.48)+.11*(v-.5))
   const r=(.55+1.05*env)*(.78+.28*cos(v*4.8+a+t))*min(1,w/560)
   g.moveTo(x*w+r,y*h);g.arc(x*w,y*h,r,0,PI*2)
  }
  g.fillStyle=accent;g.globalAlpha=.28+.48*v;g.fill()
 }
}
requestAnimationFrame(animate)



