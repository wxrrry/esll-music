// Local listening journal. No audio, file paths or playback URLs are stored.
const dayKey=date=>[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
let journalOwner='local'
function journalKey(key){return ['journal','weekly','tempo'].includes(key)?key+'.'+journalOwner:key}
function switchJournal(user){
 const owner=String(user?.id||user?.sub||'local')
 if(owner===journalOwner)return
 if(sessionListen)endJournal()
 journalOwner=owner
 journal=studioRead('journal',[])
 tempoMap=studioRead('tempo',{})
 if(typeof waveMemory!=='undefined')waveMemory.length=0
 if(typeof lastCounted!=='undefined')lastCounted=-1
}
function studioRead(key,empty){
 try{return JSON.parse(localStorage.getItem('studio.'+journalKey(key)))??empty}catch{return empty}
}
function studioStore(key,value){
 try{localStorage.setItem('studio.'+journalKey(key),JSON.stringify(value));return true}catch{return false}
}
let journal=studioRead('journal',[]),sessionListen=null,tempoMap=studioRead('tempo',{})
function startJournal(){
 if(state.noPlays||!tracks[id])return
 const t=tracks[id]
 const event={album:String(t.album?.title||t.album||'').slice(0,120),key:t.source?String(t.key||'').slice(0,164):'',at:Date.now(),day:dayKey(new Date()),hour:new Date().getHours(),artist:String(t.artist||'').slice(0,70),name:String(t.name).slice(0,96),genre:String(t.genre||(typeof songStyle==='function'?songStyle(id):'')).slice(0,32),seconds:0,length:Number(t.d)||0}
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
 const bins=new Map(),artists=new Map(),songs=new Map(),genres=new Map(),albums=new Map(),hours=new Map(),known=new Set()
 for(const e of journal)if(e.day<since&&!e.skip&&e.seconds>0)known.add(e.artist+' — '+e.name)
 let seconds=0,count=0
 for(const e of journal){
  if(e.day<since||e.day>dayKey(now)||e.skip||e.seconds<1)continue
  seconds+=e.seconds;count++
  if(e.genre)genres.set(e.genre,(genres.get(e.genre)||0)+e.seconds)
  const title=e.artist+' — '+e.name
  if(e.album)albums.set(e.album,(albums.get(e.album)||0)+e.seconds)
  if(Number.isInteger(e.hour))hours.set(e.hour,(hours.get(e.hour)||0)+e.seconds)
  bins.set(e.day,(bins.get(e.day)||0)+e.seconds)
  artists.set(e.artist,(artists.get(e.artist)||0)+e.seconds)
  songs.set(title,(songs.get(title)||0)+1)
 }
 const top=map=>[...map].sort((a,b)=>b[1]-a[1]).slice(0,5)
 return {count,seconds,bins,first:[...songs.keys()].filter(k=>!known.has(k)).length,peak:top(hours)[0]?.[0],albums:top(albums),genres:top(genres),artists:top(artists),songs:top(songs)}
}
function wrappedTime(seconds){
 const m=Math.floor(seconds/60)
 return m>=60?Math.floor(m/60)+' ч '+m%60+' мин':m?m+' мин':seconds+' с'
}
function legacyJournal(){
 if(typeof localStorage==='undefined'||!journalOwner||journalOwner==='local'||journalOwner!==localStorage.esllFirstOwner||localStorage.journalImported)return []
 try{
  const entries=JSON.parse(localStorage.getItem('studio.journal')||'[]')
  return Array.isArray(entries)?entries.filter(e=>e&&typeof e.name==='string'&&typeof e.day==='string'):[]
 }catch{return []}
}
function importLegacyJournal(){
 const entries=legacyJournal()
 if(!entries.length)return
 const next=[...entries,...journal].slice(-6500)
 if(!studioStore('journal',next))return notice('Недостаточно места для импорта')
 localStorage.journalImported='1';journal=next;openWrapped()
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
 (info.count?'<p>Впервые в дневнике · '+info.first+(info.peak!=null?' &nbsp; Пик · '+info.peak+':00':'')+'</p>'+activityGraph(info,days)+'<div class="replayTops">'+top('Артисты',info.artists,true)+top('Треки',info.songs,false)+top('Жанры',info.genres,true)+top('Альбомы',info.albums,true)+'</div><div class="replayDays"><h3>Активность</h3><div class="calendar" style="--cols:'+Math.ceil(days/7)+'">'+calendar+'</div></div><div class="replayActions"><button class="deviceAction" onclick="openReplay('+days+')">'+ic('play')+'Слушать Replay</button><button class="deviceAction secondary" onclick="exportWrapped('+days+')">'+ic('share-2')+'Поделиться карточкой</button></div>':'<p>Включите музыку, чтобы увидеть итоги. Дневник хранится на этом устройстве.</p>')+
 (legacyJournal().length?'<button class="deviceAction importDiary" onclick="importLegacyJournal()">'+ic('history')+'Импортировать дневник с этого компьютера</button>':'')+'<button class="replayClear" onclick="clearJournal()">Очистить дневник</button></div>','wrapped')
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
 if(data.songs.length){label('Трек периода',1240,34,'#ffbec8');label(data.songs[0][0],1300,42)}
 const blob=await new Promise(ok=>c.toBlob(ok))
 const file=new File([blob],'esll-wrapped.png',{type:'image/png'})
 if(navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file]})}catch{}return}
 const a=document.createElement('a');a.download=file.name;a.href=URL.createObjectURL(file);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function listeningModel(hour=new Date().getHours()){
 const affinity=new Map(),times=new Map(),negative=new Map(),skips=new Map()
 if(!state.noPlays)for(const e of journal.slice(-300)){
  const a=artistOf(e),fraction=Math.min(1,e.seconds/(e.length||180))
  const key=a+'|'+e.name.toLowerCase()
  if(e.skip){
   skips.set(a,(skips.get(a)||0)+1)
   negative.set(key,Math.min(14,(negative.get(key)||0)+6))
  }else if(fraction>=.6){negative.delete(key);skips.set(a,0)}
  affinity.set(a,(affinity.get(a)||0)*.94+(e.skip?(skips.get(a)>1?-2.5:0):fraction*2))
  if(!e.skip&&state.dayWave!==false&&e.genre&&Math.min(Math.abs(e.hour-hour),24-Math.abs(e.hour-hour))<=2)times.set(e.genre,(times.get(e.genre)||0)+fraction)
 }
 return t=>{
  const a=artistOf(t),bpm=tempoMap[tracks[id]?.key],target=tempoMap[t.key]
  const tempo=state.tempoWave&&bpm&&target?Math.max(0,3-Math.abs(bpm-target)/5):0
  return Math.max(-6,Math.min(4,affinity.get(a)||0))+Math.min(3,times.get(t.genre)||0)+tempo-(negative.get(a+'|'+t.name.toLowerCase())||0)
 }
}
function whyTrack(i){
 const t=tracks[i],model=listeningModel()
 const reasons=[]
 if(state.waveFeedback?.[waveKey(i)]===1)reasons.push('Вы попросили больше похожих песен.')
 if(state.waveMode==='friends'&&friendsTaste().has(artistIdentity(t)))reasons.push('Этот артист есть в любимых у ваших друзей.')
 if(state.waveMode==='night'&&songTempo(i)&&Math.abs(songTempo(i)-75)<20)reasons.push('Темп подходит для ночной подборки.')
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
function dailyGroups(){
 const seen=new Set(),pool=[]
 for(const i of [...waveIds,...state.fav,...state.recent]){
  const t=tracks[i]
  if(!t||t.removed||isDisliked(i)||state.blockedArtists?.includes(artistIdentity(t))||t.access==='BLOCK'||t.access==='SNIP'||t.clip)continue
  const key=songFingerprint(t)
  if(!seen.has(key)){seen.add(key);pool.push(i)}
 }
 const seed=dayKey(new Date())
 const hash=i=>{let h=17;for(const c of seed+tracks[i].key)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0}
 const byGenre=new Map()
 for(const i of pool.sort((a,b)=>hash(a)-hash(b))){
  const key=tracks[i].genre||''
  if(!byGenre.has(key))byGenre.set(key,[])
  byGenre.get(key).push(i)
 }
 const count=Math.min(8,Math.ceil(pool.length/5))
 const groups=Array.from({length:count},()=>({ids:[]}))
 for(const ids of [...byGenre.values()].sort((a,b)=>b.length-a.length)){
  for(const i of ids){
   const g=groups.find(g=>g.ids.length<Math.min(15,Math.ceil(pool.length/count)))
   if(g)g.ids.push(i)
  }
 }
 return groups.filter(g=>g.ids.length).map((g,k)=>{
  const genres=new Set(g.ids.map(i=>tracks[i].genre))
  const genre=genres.size===1&&tracks[g.ids[0]].genre
  return {...g,genre:genre?genre+' · '+(k+1):'Микс '+(k+1)}
 })
}
function dailyMix(k){return dailyGroups()[k]||{ids:[]}}
let collectionIds=[],collectionName=''
function usableCollection(ids){
 const seen=new Set()
 return ids.filter(i=>{
  const t=tracks[i]
  if(!t||t.removed||isDisliked(i)||!t.source&&!t.url&&!offlineEntry(t)||t.access==='BLOCK')return false
  const key=songFingerprint(t)
  if(seen.has(key))return false
  seen.add(key);return true
 })
}
function showCollection(name,ids,description){
 collectionName=name;collectionIds=usableCollection(ids)
 const list=collectionIds.map((i,n)=>'<button class="nav collectTrack" onclick="playCollection('+n+')">'+art(i)+info(i)+ic('play')+'</button>').join('')
 modal(esc(name),'<p>'+esc(description)+'</p>'+(list?'<div class="chips"><button class="cta" onclick="playCollection(0)">Слушать</button><button onclick="saveCollection()">Сохранить в плейлист</button></div>'+list:'<p>Пока нет подходящих записей.</p>'),'collection')
}
function playCollection(n){
 if(!tracks[collectionIds[n]])return
 pop.close();start(collectionIds[n],collectionIds.slice())
}
function saveCollection(){
 const ids=usableCollection(collectionIds)
 if(!ids.length)return
 let name=collectionName,k=1
 while(state.lists.some(l=>l[0]===name))name=collectionName+' · '+(++k)
 state.lists.push([name,...ids])
 if(save()===false){state.lists.pop();return}
 go(state.lists.length-1)
}
function openReplay(days){
 const since=new Date();since.setDate(since.getDate()-days+1)
 const from=dayKey(since),hits=new Map()
 for(const e of journal){
  if(e.skip||e.seconds<1||e.day<from||e.day>dayKey(new Date()))continue
  const key=songFingerprint(e),row=hits.get(key)||{e,count:0}
  row.count++;hits.set(key,row)
 }
 const lookup=new Map(tracks.map((t,i)=>[songFingerprint(t),i]))
 const ids=[...hits].sort((a,b)=>b[1].count-a[1].count).slice(0,50).map(([k,{e}])=>
  lookup.get(k)??(e.key?registerFriendTrack({...e,d:e.length}):-1))
 showCollection('Replay · '+days+' дн.',ids,'Самые частые треки за выбранный период, до 50 записей.')
}
function privateStudioKey(key){
 const user=typeof esllIdStatus==='undefined'?null:esllIdStatus.user||(typeof telegramOwner==='function'?telegramOwner():null)
 return key+'.'+(user?.id||user?.sub||'local')
}
async function discoverDaily(retry=true){
 const strict=typeof waveDiscordOnly==='function'&&waveDiscordOnly(),epoch=strict?waveDiscordEpoch:null
 const current=()=>!strict||epoch===waveDiscordEpoch
 const today=dayKey(new Date()),cacheKey=privateStudioKey(strict?'discover-discord':'discover'),last=studioRead(cacheKey,null)
 let ids
 if(last?.day===today&&Array.isArray(last.items)&&last.items.length)ids=friendTrackIds(last.items)
 if(!ids?.length||strict){
  const known=new Set([...state.fav,...state.recent].filter(i=>tracks[i]).map(waveKey))
  if(!state.noPlays)for(const e of journal)known.add(songFingerprint(e))
  const pool=usableCollection(waveIds).filter(i=>!known.has(waveKey(i))&&netTrack(i)).slice(0,20)
  if(strict){
   try{ids=(await waveEligible([...new Set([...(ids||[]),...pool])])).slice(0,20)}
   catch(e){if(current())notice(e.message);return}
   if(!current())return
  }else ids=pool
  if(ids.length)studioStore(cacheKey,{day:today,items:ids.map(netTrack)})
 }
 if(!ids.length&&retry){
  modal('Discover','<p id="dailyPending">Подбираем новые треки…</p>','collection')
  const pending=document.getElementById('dailyPending')
  if(!waveLoading)await loadWave(true)
  else for(let j=0;waveLoading&&pop.open&&pending.isConnected&&j<120;j++)await new Promise(r=>setTimeout(r,150))
  if(current()&&pop.open&&pending.isConnected)return discoverDaily(false)
  return
 }
 if(current())showCollection('Discover · '+today,ids,ids.length?'Подборка на сегодня из незнакомых треков Волны.':'Попробуйте позже или добавьте ещё любимых треков.')
}
function friendBlend(){
 const f=activeFriend
 if(!f?.accepted)return
 const a=usableCollection(state.fav),b=usableCollection(friendTrackIds(f.favTracks))
 if(!a.length||!b.length)return notice('Добавьте любимые треки в оба профиля')
 const mine=new Set(a.map(i=>artistIdentity(tracks[i]))),theirs=new Set(b.map(i=>artistIdentity(tracks[i])))
 const common=[...mine].filter(x=>x&&theirs.has(x))
 const shared=new Set(common)
 const pool=usableCollection([...a,...b,...waveIds.filter(i=>shared.has(artistIdentity(tracks[i])))])
 const priority=pool.filter(i=>shared.has(artistIdentity(tracks[i])))
 const ids=priority.slice(0,4)
 for(let k=0;k<Math.max(a.length,b.length)&&ids.length<50;k++)ids.push(a[k],b[k])
 showCollection('Blend · '+String(f.name||'Вместе').slice(0,28),ids,common.length?'Общие артисты · '+common.join(', '):'По очереди из ваших любимых треков. Общих артистов пока нет.')
}

function activityGraph(info,days){
 const step=Math.ceil(days/31),data=[]
 for(let i=days-1;i>=0;i-=step){
  let seconds=0
  const d=new Date();d.setDate(d.getDate()-i)
  const label=dayKey(d)
  for(let n=0;n<step&&n<=i;n++){seconds+=info.bins.get(dayKey(d))||0;d.setDate(d.getDate()+1)}
  data.push({label,seconds})
 }
 const peak=Math.max(1,...data.map(x=>x.seconds))
 return '<div class="playGraph" aria-label="Прослушивания по периодам">'+data.map(x=>'<i title="'+x.label+' · '+wrappedTime(x.seconds)+'" style="height:'+Math.max(3,100*x.seconds/peak)+'%"></i>').join('')+'</div>'
}
