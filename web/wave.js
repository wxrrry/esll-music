let waveIds=[],waveLoading=false,waveError='',waveSeq=0,waveTimer,waveRequest,waveSalt=0,lastCounted=-1,badTracks=new Set(),waitingWave=false
const artistOf=t=>(t?.artist||'').trim().toLowerCase().replace(/\s+/g,' ')
function seeds(){
 const favorites=state.fav.filter(i=>tracks[i]?.source),recent=state.recent.filter(i=>tracks[i]?.source)
 const score=new Map()
 favorites.forEach((i,k)=>score.set(i,6+3/(1+k)))
 recent.forEach((i,k)=>score.set(i,(score.get(i)||0)+4/(1+k*.26)))
 const rank=Array.from(score.keys()).sort((a,b)=>score.get(b)-score.get(a))
 const chosen=new Set([...favorites.slice(0,2),...recent.slice(0,2),...rank])
 return {chosen:Array.from(chosen).slice(0,7),rank,score}
}
function recordListen(){
 if(id<0||lastCounted===id)return
 lastCounted=id
 if(!state.noPlays){
  state.recent=[id,...state.recent.filter(i=>i!==id)].slice(0,100)
  state.count=(state.count??Math.max(0,state.recent.length-1))+1
  save();scheduleWave()
 }
}
function scheduleWave(){clearTimeout(waveTimer);waveTimer=setTimeout(()=>loadWave(),1400)}
function rateWave(ids){
 const {score,rank}=seeds(),artists=new Map(),genres=new Map(),heard=new Set()
 for(const i of rank){
  const t=tracks[i],s=score.get(i)
  for(const a of new Set([artistOf(t),artistOf(resolved(i))]))if(a)artists.set(a,(artists.get(a)||0)+s)
  if(t.genre)genres.set(t.genre,(genres.get(t.genre)||0)+s)
  heard.add(resolved(i)?.key||t.key)
 }
 let choices=Array.from(new Set(ids)).filter(i=>tracks[i]?.source==='sc'&&!badTracks.has(i))
 if(state.waveMode==='new'&&choices.some(i=>!heard.has(tracks[i].key)))choices=choices.filter(i=>!heard.has(tracks[i].key))
 const ranked=choices.map((i,k)=>{
  const t=tracks[i],affinity=Math.log2(1+(artists.get(artistOf(t))||0))
  const value=affinity*(state.waveMode==='familiar'?4:1.55)+Math.log2(1+(genres.get(t.genre)||0))*.72+Math.log10(1+(t.plays||0))*.47+2/(k+1)+(t.cover?1.7:0)+(heard.has(t.key)?-5:0)+(state.recent.slice(0,4).includes(i)?-8:0)+Math.random()*1.7
  return {i,value}
 }).sort((a,b)=>b.value-a.value)
 const ordered=[],seen=new Set(),counts=new Map()
 while(ranked.length){
  const best=ranked.reduce((n,x,k)=>{const weight=y=>y.value-(counts.get(artistOf(tracks[y.i]))||0)*2.8-(ordered.length&&artistOf(tracks[ordered.at(-1)])===artistOf(tracks[y.i])?8:0);return weight(x)>weight(ranked[n])?k:n},0)
  const {i}=ranked.splice(best,1)[0],t=tracks[i],a=artistOf(t),key=a+t.name.toLowerCase().trim()
  if(seen.has(key))continue
  seen.add(key);ordered.push(i);counts.set(a,(counts.get(a)||0)+1)
 }
 return ordered
}
async function loadWave(refresh=false){
 const token=++waveSeq
 const {chosen}=seeds()
 if(refresh){waveSalt++;badTracks.clear()}
 const params=new URLSearchParams({q:waveSalt.toString()})
 const authors=new Set()
 for(const i of chosen){
  const t=tracks[i],sc=resolved(i)
  if(sc?.ref&&!sc.ref.startsWith('/tracks/'))params.append('ref',sc.ref)
  else if(t.artist)authors.add(t.artist.split(',')[0])
 }
 for(const a of Array.from(authors).slice(0,2))params.append('artist',a)
 waveLoading=true;waveError=''
 if(page==='home'||page==='wave')draw()
 waveRequest=callApi('wave',params)
 try{
  const result=await waveRequest
  if(token!==waveSeq)return
  const rated=rateWave(result.items.map(remember))
  if(rated.length){waveIds=rated;offset=0}
  if(!waveIds.length)waveError='Не удалось подобрать треки. Попробуйте обновить волну.'
 }catch(e){if(token===waveSeq)waveError='Каталог временно недоступен. Попробуйте обновить волну.'}
 if(token!==waveSeq)return
 waveLoading=false
 if(id<0&&waveIds.length){id=waveIds[0];queue=[...waveIds]}
 if(waitingWave){waitingWave=false;if(waveIds.length)start(waveIds[0],waveIds,true)}
 draw()
}
function wave(){
 if(mix&&id>=0&&(starting||remote||loadedAudio===id))return toggle()
 if(!waveIds.length){waitingWave=!waitingWave;if(!waveLoading)loadWave(true);else draw();return}
 start(waveIds[0],waveIds,true)
}
function advanceQueue(){
 if(state.noAutoplay)return onlineState(false)
 if(mix&&queue.at(-1)===id){mix=false;waitingWave=true;loadWave(true);return}
 step(1,true)
}
function unavailable(i){
 if(i!==id)return
 badTracks.add(i)
 if(mix&&badTracks.size<=4){
 const rest=queue.filter(x=>!badTracks.has(x))
 if(rest.length){start(rest[0],rest,true);return}
 }
 notice('Запись не запустилась')
}
function tune(){
 modal('Моя волна','<p>Как подбирать музыку</p><br>'+[['balance','Баланс','audio-lines'],['new','Новое для меня','sparkles'],['familiar','Любимые исполнители','heart']].map(([key,title,icon])=>'<button class="nav '+((state.waveMode||'balance')===key?'active':'')+'" onclick="setWaveMode(&quot;'+key+'&quot;)">'+ic(icon)+title+'</button>').join('')+'<br><button class="cta" onclick="pop.close();loadWave(true)">Обновить подборку</button>')
}
function setWaveMode(key){state.waveMode=key;save();pop.close();loadWave(true)}
function renderHome(){
 const seed=seeds(),cards=waveIds.length?Array.from({length:Math.min(5,waveIds.length)},(_,k)=>waveIds[(offset+k)%waveIds.length]):[]
 const names=Array.from(new Set(seed.chosen.map(i=>tracks[i].artist))).slice(0,3)
 const heading=names.length?'Похожие <em>треки</em>':'Музыка <em>для вас</em>'
 view.innerHTML='<div class="hero"><canvas id="ribbon"></canvas><h1>Моя<span>волна</span></h1><div class="actions"><button class="cta" onclick="wave()">'+(mix&&starting?ic('loader')+'Отменить':mix&&isPlaying()?ic('pause')+'Пауза':waitingWave?ic('loader')+'Отменить':ic('play')+'Слушать')+'</button>'+btn('sliders-horizontal','Настроить волну','tune()','glass')+'</div></div><div class="title radioTitle"><h2>'+heading+'</h2>'+btn('refresh-cw','Обновить подборку','loadWave(true)','dot '+(waveLoading?'spin':''))+btn('chevron-left','Назад','if(waveIds.length)shiftCards(-1)','dot')+btn('chevron-right','Дальше','if(waveIds.length)shiftCards(1)','dot')+'</div>'+(names.length?'<div class="because">На основе '+esc(names.join(', '))+'</div>':'')+(waveError?'<p>'+waveError+'</p>':'')+'<div class="cards">'+(cards.length?cards.map(i=>'<button class="card real" onclick="start('+i+',waveIds,true)">'+art(i)+'<b>'+esc(tracks[i].name)+'</b><small>'+esc(tracks[i].artist)+'</small></button>').join(''):waveLoading?'<div class="loadingArt"></div>'.repeat(5):'')+'</div><div class="title"><h2>'+(state.recent.length?'Недавно <em>играло</em>':'Дальше <em>в волне</em>')+'</h2><button onclick="go(&quot;'+(state.recent.length?'recent':'wave')+'&quot;)">Показать все</button></div>'+rows(state.recent.length?state.recent.slice(0,6):waveIds.slice(5,11))
}
