// Local listening journal. No audio, file paths or playback URLs are stored.
const dayKey=date=>[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
function studioRead(key,empty){
 try{return JSON.parse(localStorage.getItem('studio.'+key))??empty}catch{return empty}
}
function studioStore(key,value){
 try{localStorage.setItem('studio.'+key,JSON.stringify(value));return true}catch{return false}
}
let journal=studioRead('journal',[]),sessionListen=null,tempoMap=studioRead('tempo',{})
function startJournal(){
 if(state.noPlays||!tracks[id])return
 const t=tracks[id]
 const event={at:Date.now(),day:dayKey(new Date()),hour:new Date().getHours(),artist:String(t.artist||'').slice(0,70),name:String(t.name).slice(0,96),genre:String(t.genre||(typeof songStyle==='function'?songStyle(id):'')).slice(0,32),seconds:0,length:Number(t.d)||0}
 sessionListen={id,event}
 journal.push(event)
 if(journal.length>6500)journal=journal.slice(-6000)
 studioStore('journal',journal)
}
function endJournal(skip=false){
 if(!sessionListen)return
 const e=sessionListen.event
 if(!state.noPlays){
  e.skip=skip&&e.seconds<Math.min(35,(e.length||150)*.35)
  studioStore('journal',journal)
 }
 sessionListen=null
}
function journalStats(days,now=new Date()){
 const start=new Date(now)
 start.setDate(now.getDate()-days+1)
 const since=dayKey(start)
 const bins=new Map(),artists=new Map(),songs=new Map()
 let seconds=0,count=0
 for(const e of journal){
  if(e.day<since||e.day>dayKey(now)||e.skip||e.seconds<1)continue
  seconds+=e.seconds;count++
  const title=e.artist+' — '+e.name
  bins.set(e.day,(bins.get(e.day)||0)+e.seconds)
  artists.set(e.artist,(artists.get(e.artist)||0)+e.seconds)
  songs.set(title,(songs.get(title)||0)+1)
 }
 const top=map=>[...map].sort((a,b)=>b[1]-a[1]).slice(0,5)
 return {count,seconds,bins,artists:top(artists),songs:top(songs)}
}
function wrappedTime(seconds){
 const m=Math.floor(seconds/60)
 return m>=60?Math.floor(m/60)+' ч '+m%60+' мин':m?m+' мин':seconds+' с'
}
function openWrapped(days=30){
 const info=journalStats(days),now=new Date()
 const calendar=Array.from({length:days},(_,k)=>{
  const d=new Date(now);d.setDate(d.getDate()-days+1+k)
  const day=dayKey(d),min=Math.ceil((info.bins.get(day)||0)/60)
  return '<i title="'+day+' · '+min+' мин" style="opacity:'+(min?Math.min(1,.27+min/80):.085)+'"></i>'
 }).join('')
 const top=(label,items,minutes)=>items.length?'<section><h3>'+label+'</h3>'+items.map(([name,value],k)=>'<div class="topEntry" style="--pct:'+100*value/items[0][1]+'%"><small>0'+(k+1)+'</small><b>'+esc(name)+'</b><small>'+(minutes?Math.ceil(value/60)+' мин':value+' ×')+'</small></div>').join('')+'</section>':''
 const tabs=[[7,'Неделя'],[30,'30 дней'],[365,'Год']].map(([n,label])=>'<button aria-pressed="'+(n===days)+'" onclick="openWrapped('+n+')">'+label+'</button>').join('')
 const leader=info.artists[0]?.[0]
 modal('ESLL // Wrapped','<div class="replay"><div class="studioTimer">'+tabs+'</div><div class="wrapped"><i class="vinyl"></i><small>ESLL // REPLAY &nbsp; '+now.getFullYear()+'</small><strong>'+wrappedTime(info.seconds)+'</strong><b>Прослушиваний — '+info.count+' · Дней с музыкой — '+info.bins.size+'</b>'+(leader?'<p>Артист № 1</p><h3>'+esc(leader)+'</h3>':'')+'</div>'+
 (info.count?'<div class="replayTops">'+top('Артисты',info.artists,true)+top('Треки',info.songs,false)+'</div><div class="replayDays"><h3>Активность</h3><div class="calendar" style="--cols:'+Math.ceil(days/7)+'">'+calendar+'</div></div><button class="deviceAction" onclick="exportWrapped('+days+')">'+ic('share-2')+'Поделиться карточкой</button>':'<p>Включите музыку, чтобы увидеть итоги. Дневник хранится на этом устройстве.</p>')+
 '<button class="replayClear" onclick="clearJournal()">Очистить дневник</button></div>','wrapped')
}
function clearJournal(){
 modal('Очистить дневник?','<p>История итогов и предпочтений на этом устройстве будет удалена.</p><div class="chips"><button onclick="openWrapped()">Назад</button><button onclick="journal=[];sessionListen=null;studioStore(&quot;journal&quot;,[]);studioStore(&quot;weekly&quot;,{});openWrapped()">Очистить</button></div>')
}
async function exportWrapped(days){
 const data=journalStats(days),c=document.createElement('canvas')
 c.width=1080;c.height=1350
 const g=c.getContext('2d'),bg=g.createRadialGradient(960,150,40,800,400,1100)
 bg.addColorStop(0,'#ff334d');bg.addColorStop(.55,'#590f21');bg.addColorStop(1,'#090a0d')
 g.fillStyle=bg;g.fillRect(0,0,c.width,c.height)
 const label=(s,y,size,color='#fff')=>{g.fillStyle=color;g.font='800 '+size+'px Arial';g.fillText(s,75,y,930)}
 for(let r=315;r>82;r-=4){g.beginPath();g.arc(930,170,r,0,Math.PI*2);g.strokeStyle=r%8===3?'#190612':'#3e1120';g.lineWidth=5;g.stroke()}
 label('ESLL // WRAPPED',125,42);label('Дней с музыкой — '+data.bins.size+' из '+days,310,48)
 label(wrappedTime(data.seconds),530,132);label('Любимые артисты',715,45,'#ffbec8')
 data.artists.forEach(([a],i)=>label('0'+(i+1)+'   '+a,815+i*88,56))
 const blob=await new Promise(ok=>c.toBlob(ok))
 const file=new File([blob],'esll-wrapped.png',{type:'image/png'})
 if(navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file]})}catch{}return}
 const a=document.createElement('a');a.download=file.name;a.href=URL.createObjectURL(file);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function listeningModel(hour=new Date().getHours()){
 const affinity=new Map(),times=new Map(),negative=new Set()
 if(!state.noPlays)for(const e of journal.slice(-300)){
  const a=artistOf(e),fraction=Math.min(1,e.seconds/(e.length||180))
  affinity.set(a,(affinity.get(a)||0)*.94+(e.skip?-2:fraction*2))
  if(e.skip)negative.add(a+'|'+e.name.toLowerCase())
  if(!e.skip&&state.dayWave!==false&&e.genre&&Math.min(Math.abs(e.hour-hour),24-Math.abs(e.hour-hour))<=2)times.set(e.genre,(times.get(e.genre)||0)+fraction)
 }
 return t=>{
  const a=artistOf(t),bpm=tempoMap[tracks[id]?.key],target=tempoMap[t.key]
  const tempo=state.tempoWave&&bpm&&target?Math.max(0,3-Math.abs(bpm-target)/5):0
  return Math.max(-6,Math.min(4,affinity.get(a)||0))+Math.min(3,times.get(t.genre)||0)+tempo-(negative.has(a+'|'+t.name.toLowerCase())?14:0)
 }
}
function whyTrack(i){
 const t=tracks[i],model=listeningModel()
 const reasons=[]
 if(t.reason==='song')reasons.push('Каталог предложил эту песню как похожую на одну из прослушанных.')
 if(t.reason==='artist')reasons.push('Песня есть в подборке по вашему артисту.')
 if(state.fav.some(n=>artistOf(tracks[n])===artistOf(t)))reasons.push('Вы добавляли этого артиста в любимые.')
 if(state.recent.some(n=>artistOf(tracks[n])===artistOf(t)))reasons.push('Этот исполнитель есть в вашей истории.')
 if(t.genre&&state.recent.some(n=>tracks[n]?.genre===t.genre))reasons.push('В вашей истории есть жанр '+t.genre+'.')
 if(model(t)>0)reasons.push('На позицию повлияли ваши прослушивания или близкий темп.')
 if(!reasons.length)reasons.push('Новая рекомендация из каталога '+provider(t)+'.')
 modal('Почему этот трек?',art(i)+'<h3>'+esc(t.name)+'</h3>'+reasons.map(x=>'<p>'+esc(x)+'</p>').join('')+'<button class="cta" onclick="tune()">Настроить волну</button>')
}
function waveControls(){
 return '<div class="waveOptGroup"><b>Открытия · <span id="discoveryValue">'+(state.discovery??50)+'%</span></b><input class="explore" type="range" min="0" max="100" step="5" aria-label="Доля открытий" value="'+(state.discovery??50)+'" oninput="state.discovery=+this.value;document.getElementById(&quot;discoveryValue&quot;).textContent=this.value+&quot;%&quot;" onchange="save()"><div class="spread"><small>Знакомое</small><small>Новые имена</small></div></div>'+
 '<div class="chips">'+[['dayWave','Время суток',true],['tempoWave','Похожий BPM',false]].map(([key,title,def])=>'<button class="'+((state[key]??def)?'selected':'')+'" data-key="'+key+'" onclick="state[this.dataset.key]=!this.classList.contains(&quot;selected&quot;);save();tune()">'+title+'</button>').join('')+'</div>'
}
function dailyMix(k){
 const pool=[...new Set([...waveIds,...state.fav,...state.recent])].filter(i=>tracks[i]&&!tracks[i].removed&&!isDisliked(i))
 const genres=new Map()
 for(const i of pool){const g=tracks[i].genre;if(g)genres.set(g,(genres.get(g)||0)+1)}
 const genre=[...genres].sort((a,b)=>b[1]-a[1])[k]?.[0]
 const date=dayKey(new Date())
 const hash=i=>{let n=0;for(const c of date+k+(tracks[i].key||i))n=(Math.imul(n,31)+c.charCodeAt(0))>>>0;return n}
 const sorted=pool.map(i=>({i,h:hash(i)})).sort((a,b)=>a.h-b.h).map(x=>x.i)
 const first=genre?sorted.filter(i=>tracks[i].genre===genre):sorted.filter((_,idx)=>idx%5===k)
 return {genre,ids:[...new Set([...first,...sorted])].slice(0,15)}
}
