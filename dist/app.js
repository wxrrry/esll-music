const tracks=['Into the Blue|Aster Vale|43','Redshift|NØRA|35','Liquid Form|Chrome Theory|39','Night Drive|Vesper Lane|47','Silence|Elia North|37','Solar Dust|Arden Echo|41'].map((s,i)=>{let [name,artist,d]=s.split('|');return {name,artist,d:+d,url:i+'.mp3'}})
let state=JSON.parse(localStorage.pulse1||'null')||{user:'Алекс',fav:[0,3],recent:[3,1,5,0],lists:[['Ночной город',3,1,0],['Фокус',2,4,0],['В дороге',5,3,2]]}
let page='home',id=0,offset=0,queue=[0,1,2,3,4,5],shuffle=false,repeat=false,mode='',shown=[],mix=false
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const save=()=>localStorage.pulse1=JSON.stringify({...state,fav:state.fav.filter(i=>i<6),recent:state.recent.filter(i=>i<6),lists:state.lists.map(([name,...ids])=>[name,...ids.filter(i=>i<6)])})
const icons=()=>lucide.createIcons(),ic=(n,c='')=>'<i data-lucide="'+n+'" class="'+c+'"></i>',btn=(n,t,fn,c='')=>'<button title="'+t+'" aria-label="'+t+'" class="'+c+'" onclick="'+fn+'">'+ic(n)+'</button>',art=i=>'<span class="art" style="--x:'+i%3*50+'%;--y:'+Math.floor(i%6/3)*100+'%"></span>',time=d=>Math.floor(d/60)+':'+String(Math.floor(d%60)).padStart(2,'0'),info=i=>'<span class="cut"><b>'+esc(tracks[i].name)+'</b><small>'+esc(tracks[i].artist)+'</small></span>'
const pages={home:['house','Главная'],all:['compass','Обзор'],fav:['heart','Избранное'],recent:['history','Недавние'],local:['folder','Мои файлы'],queue:['list-music','Очередь'],search:['search','Результаты поиска']}
function nav(p){return '<button class="nav '+(p===page?'active':'')+'" onclick="go(\''+p+'\')">'+ic(pages[p][0])+pages[p][1]+'</button>'}
function go(p){page=p;query.value='';side.classList.remove('open');pop.close();scrollTo(0,0);draw()}
function heart(i){return btn('heart',state.fav.includes(i)?'Убрать из избранного':'В избранное','like('+i+')',state.fav.includes(i)?'on':'')}
function like(i){state.fav=state.fav.includes(i)?state.fav.filter(x=>x!==i):[i,...state.fav];save();draw()}
function rows(ids){shown=ids;return ids.map(i=>'<div class="row '+(id===i?'current':'')+'"><button class="track" onclick="selectTrack('+i+')">'+art(i)+info(i)+'</button><span>'+(i<6?'Pulse Sessions':'Мои файлы')+'</span>'+heart(i)+'<small>'+time(tracks[i].d)+'</small>'+btn('ellipsis','Управление треком','options('+i+')')+'</div>').join('')||'<p>Здесь пока нет треков.</p>'}
function draw(){
document.querySelector('.avatar').textContent=state.user[0].toUpperCase()
side.innerHTML='<button class="brand" onclick="go(\'home\')">'+ic('audio-lines')+'Pulse</button>'+nav('home')+nav('all')+'<div class="group">МЕДИАТЕКА</div>'+nav('fav')+nav('recent')+nav('local')+'<div class="line"></div><div class="group">ПЛЕЙЛИСТЫ'+btn('plus','Создать плейлист','createList()')+'</div>'+state.lists.map(([n,i],k)=>'<button class="nav pl '+(page===k?'active':'')+'" onclick="go('+k+')">'+art(i??k)+'<span class="cut">'+esc(n)+'</span></button>').join('')
let all=tracks.map((_,i)=>i),playing=!audio.paused
if(page==='home')view.innerHTML='<div class="hero"><div class="tag">'+ic('audio-lines')+' ПЕРСОНАЛЬНЫЙ МИКС</div><h1>Моя волна</h1><p>Музыка в твоём ритме</p><div class="actions"><button class="cta" onclick="wave()">'+(mix&&playing?ic('pause')+'Пауза':ic('play')+'Слушать')+'</button>'+btn('sliders-horizontal','Настроить волну','tune()','glass')+'</div></div><div class="title"><h2>Для вас</h2>'+btn('chevron-left','Назад','shiftCards(-1)','dot')+btn('chevron-right','Дальше','shiftCards(1)','dot')+'</div><div class="cards">'+all.slice(0,6).map(k=>{let i=(k+offset)%6;return '<button class="card" onclick="start('+i+',[0,1,2,3,4,5])">'+art(i)+info(i)+'</button>'}).join('')+'</div><div class="title"><h2>Недавно играло</h2><button onclick="go(\'recent\')">Показать все</button></div>'+rows(state.recent.slice(0,5))
else{
let list=state.lists[page],ids=list?list.slice(1):({all,fav:state.fav,recent:state.recent,local:all.slice(6),queue,search:all.filter(i=>(tracks[i].name+' '+tracks[i].artist).toLowerCase().includes(query.value.toLowerCase().trim()))})[page]
view.innerHTML='<div class="title"><h2>'+esc(list?list[0]:pages[page][1])+'</h2>'+(ids.length?btn('play','Слушать','selectTrack(shown[0])','round'):'')+'</div>'+(page==='local'?'<p>Файлы доступны до закрытия или обновления вкладки. Они не загружаются на сервер.</p><br><button class="cta" onclick="files.click()">Выбрать файлы</button><br><br>':'')+(list&&!ids.length?'<p>Откройте «Обзор» и нажмите на три точки рядом с треком, чтобы добавить его сюда.</p>':rows(ids))}
song.innerHTML='<button onclick="expand()">'+art(id)+info(id)+'</button>'+heart(id)
buttons.innerHTML=btn('shuffle','Перемешать','shuffle=!shuffle;draw()',shuffle?'on':'')+btn('skip-back','Предыдущий','step(-1)')+btn(playing?'pause':'play',playing?'Пауза':'Играть','toggle()','round')+btn('skip-forward','Следующий','step(1)')+btn('repeat-1','Повтор трека','repeat=!repeat;draw()',repeat?'on':'')
end.textContent=time(tracks[id].d)
if(pop.open&&mode==='big')expand()
icons()}
function shiftCards(d){offset=(offset+d+6)%6;draw()}
function selectTrack(i){start(i,shown)}
function start(i,ids,w=false){queue=[...ids];mix=w;id=i;audio.src=tracks[i].url;playAudio();draw()}
function playAudio(){audio.play().catch(e=>{if(e.name!=='AbortError')modal('Ошибка','<p>Браузер не смог воспроизвести файл.</p>')})}
function toggle(){audio.paused?playAudio():audio.pause()}
function step(d){let k=queue.indexOf(id),n=queue.length;start(queue[(k+(shuffle&&n>1?1+Math.floor(Math.random()*(n-1)):d)+n)%n],queue,mix)}
function wave(){if(mix)toggle();else mixStart(0)}
function mixStart(k){pop.close();let ids=[[0,1,2,3,4,5],[1,2,4],[3,0,5]][k];start(ids[0],ids,true)}
function tune(){modal('Настроить волну',['Все треки','Энергично','Спокойно'].map((s,k)=>'<button class="nav" onclick="mixStart('+k+')">'+ic('play')+s+'</button>').join(''))}
function modal(title,html,m=''){mode=m;pop.innerHTML='<div class="title"><h2>'+title+'</h2>'+btn('x','Закрыть','pop.close()')+'</div>'+html;if(!pop.open)pop.showModal();icons()}
function expand(){modal('Сейчас играет',art(id)+info(id)+'<div class="actions">'+buttons.innerHTML+'</div>','big')}
function profile(){modal('Мой профиль','<form onsubmit="event.preventDefault();state.user=this.nick.value.trim()||state.user;save();pop.close();draw()"><input name="nick" aria-label="Имя" maxlength="30" value="'+esc(state.user)+'"><button class="cta">Сохранить</button></form>')}
function createList(i=-1){modal('Новый плейлист','<form onsubmit="event.preventDefault();make(this.nick.value,'+i+')"><input name="nick" required pattern=".*\\S.*" autofocus placeholder="Название" maxlength="50"><button class="cta">Создать</button></form>')}
function make(n,i){state.lists.push(i<0?[n]:[n,i]);save();go(state.lists.length-1)}
function options(i){modal('Добавить в плейлист',state.lists.map(([n,...ids],k)=>'<button class="nav" onclick="editList('+k+','+i+')">'+ic(ids.includes(i)?'minus-circle':'plus-circle')+esc(n)+'</button>').join('')+'<button class="nav" onclick="createList('+i+')">'+ic('plus')+'Новый плейлист</button><button class="nav" onclick="enqueue('+i+')">'+ic('list-plus')+'Играть следующим</button>')}
function enqueue(i){if(i!==id){queue=queue.filter(x=>x!==i);queue.splice(queue.indexOf(id)+1,0,i)}pop.close();go('queue')}
function editList(k,i){let l=state.lists[k];if(l.includes(i))l.splice(l.indexOf(i),1);else l.push(i);save();pop.close();draw()}
files.onchange=()=>{for(const f of files.files){let url=URL.createObjectURL(f),a=new Audio(url),tr={name:f.name.replace(/\.[^.]+$/,''),artist:'Локальный файл',url,d:0};tracks.push(tr);a.onloadedmetadata=()=>{tr.d=a.duration;draw()}}files.value='';go('local')}
query.oninput=()=>{page=query.value?'search':'home';draw()}
document.addEventListener('click',e=>{if(!e.target.closest('aside,#menu'))side.classList.remove('open')})
document.onkeydown=e=>{if(pop.open||e.target.tagName==='INPUT')return;if(e.key==='/'){e.preventDefault();query.focus()}if(e.code==='Space'&&e.target===document.body){e.preventDefault();toggle()}}
audio.onplay=()=>{state.recent=[id,...state.recent.filter(i=>i!==id)];save();draw()}
audio.onpause=draw;audio.onended=()=>repeat?playAudio():step(1)
audio.ontimeupdate=()=>{pos.textContent=time(audio.currentTime);seek.value=1000*audio.currentTime/(audio.duration||1);seek.style.setProperty('--v',seek.value/10+'%')}
seek.oninput=()=>{if(audio.duration)audio.currentTime=audio.duration*seek.value/1000}
vol.oninput=()=>{audio.muted=false;audio.volume=vol.value/100}
audio.onvolumechange=()=>{mute.innerHTML=ic(audio.muted||!audio.volume?'volume-x':'volume-2');vol.style.setProperty('--v',audio.muted?'0%':vol.value+'%');icons()}
audio.volume=.7;audio.src=tracks[0].url;draw()
