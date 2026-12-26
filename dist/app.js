const tracks=['Into the Blue|Aster Vale|43','Redshift|NØRA|35','Liquid Form|Chrome Theory|39','Night Drive|Vesper Lane|47','Silence|Elia North|37','Solar Dust|Arden Echo|41'].map((s,i)=>{let [name,artist,d]=s.split('|');return {name,artist,d:+d,url:i+'.mp3'}})
let state=JSON.parse(localStorage.esll1||'null')||{user:'Алекс',fav:[0,3],recent:[3,1,5,0],lists:[['Ночной город',3,1,0],['Фокус',2,4,0],['В дороге',5,3,2]]}
let page='home',id=0,offset=0,queue=[0,1,2,3,4,5],shuffle=false,repeat=false,mode='',shown=[],mix=false
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const save=()=>localStorage.esll1=JSON.stringify({...state,fav:state.fav.filter(i=>i<6),recent:state.recent.filter(i=>i<6),lists:state.lists.map(([name,...ids])=>[name,...ids.filter(i=>i<6)])})
const icons=()=>lucide.createIcons(),ic=(n,c='')=>'<i data-lucide="'+n+'" class="'+c+'"></i>',btn=(n,t,fn,c='')=>'<button title="'+t+'" aria-label="'+t+'" class="'+c+'" onclick="'+fn+'">'+ic(n)+'</button>',art=i=>'<span class="art" style="--x:'+i%3*50+'%;--y:'+Math.floor(i%6/3)*100+'%"></span>',time=d=>Math.floor(d/60)+':'+String(Math.floor(d%60)).padStart(2,'0'),info=i=>'<span class="cut"><b>'+esc(tracks[i].name)+'</b><small>'+esc(tracks[i].artist)+'</small></span>'
const pages={home:['house','Главная'],all:['compass','Обзор'],fav:['heart','Избранное'],recent:['history','Недавние'],local:['folder','Мои файлы'],queue:['list-music','Очередь'],search:['search','Результаты поиска']}

function nav(p){return btn(pages[p][0],pages[p][1],"go('"+p+"')","nav "+p+(p===page?" active":""))}
const sets=[[1,4,0],[0,2,3],[2,5,1],[3,4,1],[5,0,2],[4,2,0]]
function library(){modal('Плейлисты',state.lists.map(([n,i],k)=>'<button class="nav pl" onclick="go('+k+')">'+art(i??k)+'<span class="cut">'+esc(n)+'</span></button>').join('')+'<button class="nav" onclick="createList()">'+ic('plus')+'Создать плейлист</button>')}
function findTracks(){go('all');query.focus()}
function go(p){page=p;query.value='';side.classList.remove('open');pop.close();scrollTo(0,0);draw()}
function heart(i){return btn('heart',state.fav.includes(i)?'Убрать из избранного':'В избранное','like('+i+')',state.fav.includes(i)?'on':'')}
function like(i){state.fav=state.fav.includes(i)?state.fav.filter(x=>x!==i):[i,...state.fav];save();draw()}
function rows(ids){shown=ids;return ids.map(i=>'<div class="row '+(id===i?'current':'')+'"><button class="track" onclick="selectTrack('+i+')">'+art(i)+info(i)+'</button><span>'+(i<6?'esll//music':'Мои файлы')+'</span>'+heart(i)+'<small>'+time(tracks[i].d)+'</small>'+btn('ellipsis','Управление треком','options('+i+')')+'</div>').join('')||'<p>Здесь пока нет треков.</p>'}
function draw(){
document.querySelector('.avatar').textContent=state.user[0].toUpperCase()

side.innerHTML='<button class="brand" title="esll//music" onclick="go(&quot;home&quot;)">//</button>'+nav('home')+btn('search','Поиск','findTracks()','nav')+btn('library','Плейлисты','library()','nav')+btn('sliders-horizontal','Настройка микса','tune()','nav')+'<div class="line"></div>'+nav('fav')+nav('recent')+nav('local')+state.lists.map(([n,i],k)=>'<button title="'+esc(n)+'" class="nav pl '+(page===k?'active':'')+'" onclick="go('+k+')">'+art(i??k)+'</button>').join('')+btn('plus','Создать плейлист','createList()','nav')
let all=tracks.map((_,i)=>i),playing=!audio.paused
if(page==='home')view.innerHTML='<div class="hero"><canvas id="ribbon"></canvas><h1>Моя<span>волна</span></h1><div class="actions"><button class="cta" onclick="wave()">'+(mix&&playing?ic('pause')+'Пауза':ic('play')+'Слушать')+'</button>'+btn('sliders-horizontal','Настроить волну','tune()','glass')+'</div></div><div class="title"><h2>Ваши <em>миксы</em></h2>'+btn('chevron-left','Назад','shiftCards(-1)','dot')+btn('chevron-right','Дальше','shiftCards(1)','dot')+'</div><div class="cards">'+all.slice(0,5).map(k=>{let i=(k+offset)%6,q=sets[i];return '<button class="card" onclick="start('+q[0]+',sets['+i+'])"><span class="tile">'+art(q[0])+'<strong>MIX '+(i+1)+'</strong></span><b>Микс дня '+(i+1)+'</b><small>'+q.map(j=>tracks[j].artist).join(', ')+'</small></button>'}).join('')+'</div><div class="title"><h2>Недавно <em>играло</em></h2><button onclick="go(\'recent\')">Показать все</button></div>'+rows(state.recent.slice(0,5))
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

let frame=0,lastCanvas
function animate(now){
 requestAnimationFrame(animate)
 const c=document.getElementById('ribbon')
 if(!c||!c.clientWidth)return
 let w=c.clientWidth,h=c.clientHeight,scale=Math.min(devicePixelRatio,2)
 if(c===lastCanvas && c.width===Math.round(w*scale)&&(audio.paused||now-frame<50||matchMedia('(prefers-reduced-motion: reduce)').matches))return
 frame=now;lastCanvas=c;c.width=Math.round(w*scale);c.height=Math.round(h*scale)
 const g=c.getContext('2d');g.scale(scale,scale)
 const t=audio.paused?0:now/1750
 const {sin,cos,PI}=Math
 for(let j=0;j<=38;j++){
  const v=j/38
  g.beginPath()
  for(let i=0;i<155;i++){
   let x=i/154,a=x*PI*2,env=sin(PI*x)**1.25
   let y=.5+env*(.26*sin(1.48*a+v*3.6+t)+.148*cos(a*2.35-v*1.6+t*.43)+.13*(v-.5))
   let r=(.55+1.12*env)*(.8+.3*cos(v*5+a+t))*Math.min(1,w/570)
   g.moveTo(x*w+r,y*h);g.arc(x*w,y*h,r,0,PI*2)
  }
  g.fillStyle='rgba(255,'+Math.round(30+64*v)+','+Math.round(48+55*v)+','+(.55+.4*v)+')';g.fill()
 }
}
requestAnimationFrame(animate)
