let waveIds=[],waveLoading=false,waveError='',waveSeq=0,waveTimer,waveRequest,waveSalt=0,lastCounted=-1,badTracks=new Set(),waitingWave=false,releasesData=null,releasesTab='albums',releasesLoading=false
// The default is unchanged. Strict mode is only for new Wave selections.
const waveDiscordEligible=new Set(),waveDiscordChecks=new Map()
let waveDiscordEpoch=0,waveDiscordCheckSeq=0
function waveDiscordOnly(){return state.waveDiscord==='only'}
async function waveEligible(ids){
 if(!waveDiscordOnly())return ids
 const epoch=waveDiscordEpoch,check=++waveDiscordCheckSeq,unique=[...new Set(ids)]
 for(const i of unique)waveDiscordChecks.set(i,check)
 const current=i=>epoch===waveDiscordEpoch&&waveDiscordChecks.get(i)===check
 let result
 try{result=unique.length?await discordFilterTrackIds(unique):[]}
 catch{
  if(epoch===waveDiscordEpoch){for(const i of unique)if(current(i))waveDiscordEligible.delete(i);waveIds=waveIds.filter(i=>waveDiscordEligible.has(i));waveTrimQueue()}
  throw Object.assign(new Error('Не удалось проверить доступность треков в Discord.'),{discordEligibility:true})
 }
 if(epoch!==waveDiscordEpoch)throw Object.assign(new Error('Настройки Волны изменились.'),{discordEligibility:true})
 const eligible=new Set(result)
 for(const i of unique)if(current(i)){waveDiscordEligible.delete(i);if(eligible.has(i))waveDiscordEligible.add(i)}
 waveIds=waveIds.filter(i=>waveDiscordEligible.has(i));waveTrimQueue()
 return unique.filter(i=>current(i)&&eligible.has(i))
}
function waveTrimQueue(){
 if(!waveDiscordOnly()||!mix||(typeof discordRemoteActive==='function'&&discordRemoteActive()))return
 // Only the already playing track may survive without an eligibility check.
 const next=queue.filter(i=>i===id||waveDiscordEligible.has(i))
 if(next.length===queue.length)return
 queue=next
 if(typeof originalOrder!=='undefined')originalOrder=next.slice()
 if(typeof queueUndo!=='undefined')queueUndo=null
 saveResume(true)
}
function waveInvalidateDiscordFilter(){
 waveDiscordEpoch++;waveDiscordEligible.clear();waveDiscordChecks.clear();waveIds=[];waveSeq++;waveLoading=false
 waveTrimQueue()
}
async function loadReleases(){
 if(releasesLoading)return
 releasesLoading=true
 try{
  const data=await callApi('releases',{})
  releasesData=data
  const following=new Set((state.follows||[]).map(name=>artistIdentity({artist:name})))
  if(following.size&&typeof studioRead==='function'){
   const key=privateStudioKey('recentReleases')
   const seen=new Set(studioRead(key,[]))
   const fresh=(data.albums||[]).filter(a=>a.fresh&&following.has(artistIdentity(a))&&!seen.has(a.artist+'|'+a.name))
   if(fresh.length){
    notice('Новый релиз · '+fresh[0].artist+' — '+fresh[0].name)
    studioStore(key,[...seen,...fresh.map(a=>a.artist+'|'+a.name)].slice(-150))
   }
  }
  if(page==='home')draw()
 }catch{}finally{releasesLoading=false}
}
function setReleasesTab(tab){releasesTab=tab==='tracks'?'tracks':'albums';draw()}
function formatRuDate(iso){
 if(!iso)return ''
 const m=iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
 if(!m)return iso
 const months=['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек']
 return Number(m[3])+' '+(months[Number(m[2])-1]||'')
}
function playReleaseTrack(k){
 const list=releasesData?.tracks||[]
 const ids=list.map(t=>remember({key:t.key,source:'ap',name:t.name,artist:t.artist,cover:t.cover,link:t.url}))
 if(ids[k]!==undefined)start(ids[k],ids)
}
function renderReleasesSection(){
 const list=releasesTab==='tracks'?(releasesData?.tracks||[]):(releasesData?.albums||[])
 const fridayLabel=releasesData?.friday?formatRuDate(releasesData.friday):''
 const tabs='<div class="releaseTabs"><button class="'+(releasesTab==='albums'?'selected':'')+'" onclick="setReleasesTab(&quot;albums&quot;)">Альбомы</button><button class="'+(releasesTab==='tracks'?'selected':'')+'" onclick="setReleasesTab(&quot;tracks&quot;)">Треки</button></div>'
 let body=''
 if(!releasesData&&releasesLoading){
  body='<div class="cards releaseGrid">'+'<div class="loadingArt"></div>'.repeat(5)+'</div>'
 }else if(!list.length){
  body='<p style="color:var(--sub);font-size:13.5px">Загружаем свежие релизы…</p>'
 }else if(releasesTab==='albums'){
  body='<div class="cards releaseGrid">'+list.slice(0,5).map((a,k)=>'<button class="card real releaseCard" onclick="openReleaseAlbum('+k+')"><div class="relCoverWrap">'+(a.cover?'<img loading="lazy" decoding="async" referrerpolicy="no-referrer" class="art" src="'+esc(a.cover)+'" alt="">':'<span class="art badge neutral">'+ic('disc-3')+'</span>')+(a.fresh?'<span class="newBadge">NEW</span>':'')+'</div><b>'+esc(a.name)+'</b><small>'+esc(a.artist)+(a.releaseDate?' · '+formatRuDate(a.releaseDate):'')+'</small></button>').join('')+'</div>'
 }else{
  body='<div class="releaseTracks">'+list.slice(0,8).map((t,k)=>'<button class="releaseTrackRow" onclick="playReleaseTrack('+k+')">'+(t.cover?'<img loading="lazy" decoding="async" referrerpolicy="no-referrer" class="art" src="'+esc(t.cover)+'" alt="">':'<span class="art badge neutral">'+ic('music-2')+'</span>')+'<span class="cut"><b>'+esc(t.name)+(t.fresh?' <em class="newDot">NEW</em>':'')+'</b><small>'+esc(t.artist)+'</small></span><small class="relDate">'+formatRuDate(t.releaseDate)+'</small></button>').join('')+'</div>'
 }
 return '<div class="title releaseHead"><h2>Новинки <em>пятницы</em>'+(fridayLabel?' <span class="fridayTag">'+fridayLabel+'</span>':'')+'</h2>'+tabs+'</div>'+body
}
const artistOf=t=>(t?.artist||'').trim().toLowerCase().replace(/\s+/g,' ')
let stationSeeds=[]
function station(ids){
 const items=[...new Set(ids)].filter(i=>tracks[i]&&!tracks[i].removed&&!isDisliked(i))
 if(!items.length)return notice('Для Волны нужны доступные треки')
 stationSeeds=items
 return trackWave(items[Math.floor(Math.random()*items.length)],false,true)
}
function lessLike(i){
 const a=artistIdentity(tracks[i])
 if(!a)return
 const less=new Set(state.lessArtists||[])
 if(less.has(a))less.delete(a);else less.add(a)
 state.lessArtists=[...less].slice(-150)
 save();pop.close();scheduleWave()
 notice(less.has(a)?'Будем реже предлагать этого артиста':'Ограничение снято')
}
async function weekMix(){
 const epoch=waveDiscordEpoch
 const now=new Date()
 now.setDate(now.getDate()-(now.getDay()+6)%7)
 const week=dayKey(now),stored=studioRead('weekly',{})
 if(!state.noPlays&&stored.week===week&&stored.items?.length){
  let ids=stored.items.map(remember).filter(i=>!isDisliked(i)&&!tracks[i].removed)
  if(waveDiscordOnly())try{ids=await waveEligible(ids)}catch(e){if(epoch===waveDiscordEpoch)notice(e.message);return}
  if(epoch!==waveDiscordEpoch)return
  if(ids.length)return start(ids[0],ids)
 }
 let pool=[...waveIds,...state.fav,...(state.noPlays?[]:state.recent)]
 if(waveDiscordOnly())try{pool=await waveEligible(pool)}catch(e){if(epoch===waveDiscordEpoch)notice(e.message);return}
 if(epoch!==waveDiscordEpoch)return
 const ids=rateWave(pool,new Set(waveIds)).slice(0,30)
 if(!ids.length)return notice('Сначала дождитесь загрузки Волны')
 const items=ids.map(i=>{const {key,artist,name,d,source,ref,genre,bpm,cover,access,link}=tracks[i];return {key,artist,name,d,source,ref,genre,bpm,cover,access,link}})
 if(!state.noPlays)studioStore('weekly',{week,items})
 start(ids[0],ids)
}
let waveAnchor=-1,radioPending=false,radioAuto=false
function resetTrackWave(){
 if(waveAnchor<0&&!waitingWave)return
 waveSeq++;waveLoading=false;waitingWave=false;radioPending=false;waveAnchor=-1;stationSeeds=[]
}
function canStartRadio(){
 return !!tracks[id]&&(typeof partyState==='undefined'||!partyState||partyState.isHost)
}
function singleTrackRadio(){
 return !mix&&queue.length===1&&queue[0]===id&&!state.noAutoplay&&repeatMode()==='off'&&canStartRadio()
}
function trackWave(i,automatic=false,group=false){
 if(!tracks[i]||radioPending&&waveAnchor===i)return
 if(typeof partyState!=='undefined'&&partyState&&!partyState.isHost)return notice('В Jam музыкой управляет ведущий')
 clearTimeout(waveTimer)
 if(!group)stationSeeds=[]
 waveAnchor=i;waitingWave=true;radioPending=true;radioAuto=automatic
 if(!automatic)notice('Подбираем похожие на «'+tracks[i].name+'»')
 return loadWave(true)
}
function artistIdentity(t){
 return artistOf(t).split(/,| feat\.? | & /)[0].replace(/[^\p{L}\p{N}]/gu,'')
}
function styleOf(t){
 const raw=String(t?.genre||'').trim().toLowerCase()
 const text=raw||String(t?.name||'').toLowerCase().match(/[([]([^()\]]+)[)\]]/)?.[1]||''
 for(const [style,re] of [
  ['drum and bass',/drum\s*(?:&|and|n)\s*bass|\bdnb\b|драмнбейс/],
  ['phonk',/phonk|фонк/],['lofi',/lo[- ]?fi|лоуфай/],['house',/\bhouse\b|хаус/],
  ['techno',/techno|техно/],['metal',/metal|метал/],['hip hop',/hip[- ]?hop|\brap\b|рэп|хип-хоп/],
  ['r&b',/\br\s*(?:&|n)\s*b\b/],['rock',/rock|рок(?: |$)/],['pop',/\bpop\b|поп(?: |$)/]
 ])if(re.test(text))return style
 return raw==='other'||raw==='unknown'?'':raw.slice(0,40)
}
function songStyle(i){
 const t=tracks[i],v=resolved(i)
 return styleOf({name:t.name,genre:t.genre||v?.genre})
}
function songTempo(i){
 const t=tracks[i]
 return Number(t.bpm||resolved(i)?.bpm||(typeof tempoMap!=='undefined'&&tempoMap[t.key]))||0
}
function seeds(){
 const score=new Map(),types=new Map(),skips=new Set(),recent=state.noPlays?[]:state.recent
 const eligible=i=>tracks[i]&&!tracks[i].removed&&!state.blockedArtists?.includes(artistIdentity(tracks[i]))&&!(typeof isDisliked==='function'&&isDisliked(i))
 const add=(style,w)=>{if(style)types.set(style,(types.get(style)||0)+w)}
 if(!state.noPlays&&typeof journal!=='undefined'){
  const history=journal.slice(-600)
  history.forEach((e,k)=>{
   const key=artistOf(e)+'|'+e.name.toLowerCase()
   if(e.skip)skips.add(key)
   else if(e.seconds>=20)skips.delete(key)
   const weight=e.skip?-1.5:Math.min(1,e.seconds/(e.length||180))*2
   add(styleOf(e),weight*Math.pow(.995,history.length-k))
  })
 }
 recent.forEach((i,k)=>{
  if(!eligible(i))return
  const t=tracks[i]
  if(skips.has(artistOf(t)+'|'+t.name.toLowerCase()))return
  const count=Number(state.stats?.tracks?.[(t.artist+' — '+t.name).slice(0,96)])||0
  score.set(i,4/(1+k*.2)+Math.min(3,Math.log2(1+count)))
 })
 state.fav.forEach((i,k)=>{if(eligible(i))score.set(i,(score.get(i)||0)+5+3/(1+k))})
 const rank=[...score.keys()].sort((a,b)=>score.get(b)-score.get(a))
 const artists=new Set(),pool=[]
 for(const i of rank){
  add(songStyle(i),score.get(i))
  const a=artistOf(tracks[i])
  if(a&&!artists.has(a)){pool.push(i);artists.add(a)}
 }
 const pivot=waveSalt%Math.max(1,pool.length)
 const rotating=[...pool.slice(pivot),...pool.slice(0,pivot)]
 const liked=state.fav.filter(eligible).filter(i=>!(state.lessArtists||[]).includes(artistIdentity(tracks[i])))
 const chosen=[...new Set([liked[waveSalt%Math.max(1,liked.length)],pool[waveSalt%Math.min(5,pool.length||1)],...rotating])].filter(i=>i!==undefined).slice(0,7)
 return {chosen,rank,score,types}
}
const waveMemory=[]
function waveKey(i){return songFingerprint(tracks[i])}
function songFingerprint(t){
 let artist=artistOf(t).replace(/\s*-\s*topic$/,'')
 let title=String(t?.name||'').toLowerCase()
 const parts=title.split(/\s+[-–—]\s+/)
 if(parts.length===2&&(parts[0]===artist||t?.source==='sc'||t?.video)&&!/^(remix|live|remaster|slowed)/.test(parts[1]))[artist,title]=parts
 return (artist.split(/ feat\.? | ft\. |, /)[0]+'|'+title).normalize('NFKC').replace(/ё/g,'е').replace(/[(\[][^)\]]*(?:official|lyrics?|audio|клип|remaster|sped up|slowed|nightcore|feat\.)[^)\]]*[)\]]/g,'').replace(/[^\p{L}\p{N}|]/gu,'')
}
function freshWave(ids){
 const blocked=new Set(waveMemory)
 if(!state.noPlays){
  const since=Date.now()-Number(state.waveHours||48)*3600000
  if(typeof journal!=='undefined'){
   for(const e of journal)if(e.at>=since||!e.at&&Date.parse(e.day+'T23:59:59')>=since)blocked.add(songFingerprint(e))
  }else for(const i of state.recent.slice(0,30))blocked.add(waveKey(i))
 }
 for(const key of state.disliked||[]){
  if(typeof key!=='string'||!key.includes('|'))continue
  const [artist,name]=key.split('|');blocked.add(songFingerprint({artist,name}))
 }
 if(waveAnchor>=0)blocked.add(waveKey(waveAnchor))
 if(mix&&!radioPending)for(const i of queue)blocked.add(waveKey(i))
 return ids.filter(i=>{
  const key=waveKey(i)
  if(blocked.has(key))return false
  blocked.add(key)
  return true
 })
}
function recordListen(){
 if(id<0||lastCounted===id)return
 lastCounted=id
 if(typeof startJournal==='function')startJournal()
 if(typeof networkPlaying==='function')networkPlaying()
 scheduleWave()
 if(mix){
  waveMemory.unshift(waveKey(id))
  waveMemory.length=Math.min(60,waveMemory.length)
 }
 if(!state.noPlays){
  state.recent=[id,...state.recent.filter(i=>i!==id)].slice(0,100)
  state.count=(state.count??Math.max(0,state.recent.length-1))+1
  const t=tracks[id]
  if(t){
   state.stats??={seconds:0,artists:{},tracks:{},genres:{}}
   const a=(t.artist||'Неизвестный').slice(0,64)
   state.stats.artists[a]=(state.stats.artists[a]||0)+1
   const tk=(t.artist+' — '+t.name).slice(0,96)
   state.stats.tracks[tk]=(state.stats.tracks[tk]||0)+1
   if(t.genre)state.stats.genres[t.genre]=(state.stats.genres[t.genre]||0)+1
  }
  save()
  if(typeof publishMyProfileCard==='function')publishMyProfileCard(false)
 }
}
setInterval(()=>{
 if(id>=0&&!state.noPlays&&typeof isPlaying==='function'&&isPlaying()){
  state.stats??={seconds:0,artists:{},tracks:{},genres:{}}
  state.stats.seconds=(state.stats.seconds||0)+15
  save()
 }
},15000)
function scheduleWave(){
 clearTimeout(waveTimer)
 waveTimer=setTimeout(()=>{if(!waveLoading&&!radioPending&&(!mix||queue.length-queue.indexOf(id)<=6))loadWave(true)},1400)
}
// Deficit scheduling redistributes missing groups without relaxing eligibility.
function balanceWave(ranked,limit=40,discovery=50){
 const delta=Math.max(-1,Math.min(1,(discovery-50)/50))
 const weights=[.25-.18*delta,.30-.12*delta,.30+.16*delta,.15+.14*delta],groups=weights.map(()=>[]),used=weights.map(()=>0)
 const out=[],seen=new Set(),counts=new Map()
 for(const row of ranked){
  if(seen.has(row.key))continue
  seen.add(row.key);groups[row.bucket].push(row)
 }
 while(out.length<limit){
  const prev=out.at(-1),n=out.length+1
  const options=groups.flatMap((rows,k)=>{
   if(!rows.length)return []
   let best,score=-Infinity
   for(const row of rows){
    const value=row.value-(counts.get(row.artist)||0)*3-(row.artist===prev?.artist?12:0)
      +(row.genre&&row.genre===prev?.genre?3:0)+(row.speed&&prev?.speed?Math.max(0,3-Math.abs(row.speed-prev.speed)/7):0)
    if(value>score){best=row;score=value}
   }
   return best?[{best,k,priority:n*weights[k]-used[k]-(best.artist===prev?.artist?1.2:0),score}]:[]
  })
  if(!options.length)break
  const {best,k}=options.sort((a,b)=>b.priority-a.priority||b.score-a.score)[0]
  groups[k].splice(groups[k].indexOf(best),1);used[k]++
  counts.set(best.artist,(counts.get(best.artist)||0)+1);out.push(best)
 }
 return out.map(row=>row.i)
}
function rateWave(ids,related=new Set()){
 const {score,rank,types:genres}=seeds(),artists=new Map(),heard=new Set()
 const anchor=tracks[waveAnchor],style=anchor?songStyle(waveAnchor):'',tempo=anchor?songTempo(waveAnchor):0
 for(const i of rank){
  const t=tracks[i],s=score.get(i)
  for(const a of new Set([artistOf(t),artistOf(resolved(i))]))if(a)artists.set(a,(artists.get(a)||0)+s)
  heard.add(t.key)
  heard.add(resolved(i)?.key||t.key)
 }
 let choices=Array.from(new Set(ids)).filter(i=>['sc','au','ya','dz','ap','sp','yt'].includes(tracks[i]?.source)&&!tracks[i].removed&&!badTracks.has(i)&&!(typeof isDisliked==='function'&&isDisliked(i))&&!failedRecently(tracks[i].key)&&!['BLOCK','SNIP'].includes(tracks[i].access))
 const stationArtists=new Set(stationSeeds.map(i=>artistIdentity(tracks[i])).filter(Boolean))
 const stationStyles=new Set(stationSeeds.filter(i=>tracks[i]).map(songStyle).filter(Boolean))
 if(anchor)choices=choices.filter(i=>{
  const t=tracks[i],author=artistIdentity(anchor)
  if(author&&artistIdentity(t)===author&&t.name.trim().toLowerCase()===anchor.name.trim().toLowerCase())return false
  return related.has(i)||stationArtists.has(artistIdentity(t))||stationStyles.has(songStyle(i))||(author&&artistIdentity(t)===author)||(style&&style===songStyle(i))
 })
 const known=new Set(rank.map(i=>artistIdentity(tracks[i])).filter(Boolean))
 if(state.waveMode==='friends')for(const a of friendsTaste())known.add(a)
 if(!anchor&&(rank.length||genres.size))choices=choices.filter(i=>related.has(i)||known.has(artistIdentity(tracks[i]))||genres.get(songStyle(i))>=2)
 const past=new Set(rank.map(waveKey)),old=new Set()
 if(!state.noPlays&&typeof journal!=='undefined')for(const e of journal){
  const key=songFingerprint(e)
  past.add(key)
  if(!e.skip&&e.seconds>=30&&Date.now()-(e.at||Date.parse(e.day))>=30*86400000)old.add(key)
 }
 if(state.waveLang==='ru'||state.waveLang==='en'){
  const ru=state.waveLang==='ru'
  choices=choices.filter(i=>/[а-яё]/i.test(tracks[i].name+' '+tracks[i].artist)===ru)
 }
 if(state.waveMode==='new')choices=choices.filter(i=>!heard.has(tracks[i].key)&&!past.has(waveKey(i)))
 const likedKeys=new Set(state.fav.map(i=>tracks[i]?.key).filter(Boolean))
 const likedArtists=new Set(state.fav.map(i=>artistIdentity(tracks[i])).filter(Boolean))
 const less=new Set(state.lessArtists||[])
 const discovery=(state.discovery??50)/50-1
 const learned=typeof listeningModel==='function'?listeningModel():()=>0
 const session=new Map(),sessionArtists=new Map()
 if(!state.noPlays&&typeof journal!=='undefined')for(const e of journal.slice(-12)){
  if(!e.at||Date.now()-e.at>3600000||e.seconds<20||e.skip)continue
  const genre=styleOf(e),artist=artistIdentity(e)
  if(artist)sessionArtists.set(artist,Math.min(3,(sessionArtists.get(artist)||0)+1))
  if(genre)session.set(genre,Math.min(5,(session.get(genre)||0)+1.5))
 }
 const pref=state.waveFeedback||{}
 const peerArtists=state.waveMode==='friends'?friendsTaste():new Set()
 const recentSong=tracks[id],prevTempo=recentSong?songTempo(id):0
 const prevGenre=recentSong?songStyle(id):''
 const boostGenres=new Set([...state.fav,...state.recent].filter(i=>tracks[i]&&pref[waveKey(i)]===1).map(songStyle).filter(Boolean))
 const blockedArtists=new Set(state.blockedArtists||[])
 const ranked=choices.filter(i=>!blockedArtists.has(artistIdentity(tracks[i]))).map((i,k)=>{
  const t=tracks[i],affinity=Math.log2(1+(artists.get(artistOf(t))||0))
  const genre=songStyle(i),speed=songTempo(i)
  const similarity=(related.has(i)?(t.reason==='song'?14:9):0)+(style&&genre===style?10:0)+(anchor&&artistIdentity(anchor)===artistIdentity(t)?4:0)+(tempo&&speed?Math.max(0,4-Math.abs(tempo-speed)/4):0)
  const bias=(less.has(artistIdentity(t))?-14:0)+(state.waveMode==='nostalgia'&&old.has(waveKey(i))?22:0)+(state.waveMode==='explore'&&!affinity?7:0)
  const rooted=likedKeys.has(t.basedOn)||likedArtists.has(artistIdentity({artist:t.basedArtist}))
  const pace=state.waveMode==='night'?75:state.waveMode==='rise'?Math.min(158,(prevTempo||85)+10):state.waveMood==='energetic'||state.waveActivity==='workout'?125:state.waveMood==='calm'||state.waveMood==='sad'?75:0
  const atmosphere=pace&&speed?Math.max(-3,4-Math.abs(speed-pace)/8):0
  const value=atmosphere+(rooted?6:0)+bias+similarity+learned(t)+discovery*(affinity?-4:4)+affinity*(state.waveMode==='familiar'?4:1.55)+Math.log2(1+Math.max(0,genres.get(genre)||0))*1.6+Math.log10(1+(t.plays||0))*(state.waveMode==='popular'?1.6:.47)+2/(k+1)+(t.cover?1.7:0)+(heard.has(t.key)?-5:0)+(state.recent.slice(0,4).includes(i)?-8:0)+Math.random()*1.7
  const key=waveKey(i),artist=artistIdentity(t)
  const bucket=past.has(key)?0:known.has(artist)?1:related.has(i)?2:3
  const continuity=(prevGenre&&prevGenre===genre?3:0)+(prevTempo&&speed?Math.max(0,3-Math.abs(speed-prevTempo)/8):0)
  const social=peerArtists.has(artist)?14:0
  const personal=(pref[key]||0)*12+(boostGenres.has(genre)?3:0)+Math.max(-8,Math.min(8,Number(state.artistFeedback?.[artist])||0))
  const sessionAffinity=(session.get(genre)||0)+(sessionArtists.get(artist)||0)
  let scoreValue=value+continuity+social+personal+sessionAffinity*2
  if(!anchor&&(!state.waveMode||state.waveMode==='balance')){
   const unit=x=>Math.max(0,Math.min(1,x))
   const history=unit((affinity*2+Math.log2(1+Math.max(0,genres.get(genre)||0))+learned(t)+(rooted?3:0))/12)
   const context=unit(sessionAffinity/5)
   const near=unit((continuity+similarity)/14)
   const novelty=unit((!past.has(key)?.6:0)+(!known.has(artist)?.4:0))
   const mood=unit((atmosphere+Math.max(0,learned(t)))/7)
   scoreValue=30*history+30*context+20*near+10*novelty+10*mood+bias+personal+Math.min(0,learned(t))+Math.random()
  }
  return {i,key,artist,bucket,value:scoreValue,genre,speed}
 }).sort((a,b)=>b.value-a.value)
 if(state.waveMode==='rise')return ranked.slice(0,40).sort((a,b)=>(a.speed||200)-(b.speed||200)).map(r=>r.i)
 if(!anchor&&(!state.waveMode||state.waveMode==='balance')&&rank.length)return balanceWave(ranked,40,state.discovery)
 const ordered=[],seen=new Set(),counts=new Map()
 while(ranked.length&&ordered.length<40){
  const previous=ordered.at(-1)??id,prevStyle=tracks[previous]?songStyle(previous):'',prevSpeed=tracks[previous]?songTempo(previous):0
  const best=ranked.reduce((n,x,k)=>{const weight=y=>y.value+(prevStyle&&y.genre===prevStyle?2.8:0)+(prevSpeed&&y.speed?Math.max(0,3-Math.abs(prevSpeed-y.speed)/7):0)-(counts.get(artistOf(tracks[y.i]))||0)*2.8-(ordered.length&&artistOf(tracks[ordered.at(-1)])===artistOf(tracks[y.i])?8:0);return weight(x)>weight(ranked[n])?k:n},0)
  const {i}=ranked.splice(best,1)[0],t=tracks[i],a=artistOf(t),key=a+t.name.toLowerCase().trim()
  if(seen.has(key))continue
  seen.add(key);ordered.push(i);counts.set(a,(counts.get(a)||0)+1)
 }
 return ordered
}
async function loadWave(refresh=false){
 const token=++waveSeq
 const strict=waveDiscordOnly()
 waveTrimQueue()
 if(refresh)waveSalt++
 const profile=seeds(),anchor=tracks[waveAnchor]
 if(!anchor&&state.waveMode==='friends'){
  waveLoading=true
  await loadFriendSeeds()
  if(token!==waveSeq)return
  const foreign=friendTrackIds((accountData?.links||[]).filter(f=>f.accepted).flatMap(f=>f.favTracks||[]).slice(0,45))
  profile.chosen=[...new Set([...foreign.slice(0,2),...profile.chosen,...foreign])]
 }
 if(!anchor&&state.waveMode==='friends'&&!friendsTaste().size){waveLoading=false;waveIds=[];waveError='Для этой Волны нужны доступные любимые песни друзей.';waitingWave=false;draw();return}
 if(!anchor&&!profile.chosen.length&&!profile.types.size&&!['waveMood','waveActivity','waveLang'].some(k=>state[k]&&state[k]!=='any')){
  waveLoading=false;waveIds=[];waveError='Включите песню или добавьте её в избранное, чтобы настроить Волну.'
  if(waitingWave){waitingWave=false;notice(waveError);findTracks()}
  draw();return
 }
 const pivot=waveSalt%Math.max(1,stationSeeds.length)
 const chosen=anchor?[...new Set([waveAnchor,...stationSeeds.slice(pivot),...stationSeeds.slice(0,pivot)])].slice(0,6):profile.chosen
 const params=new URLSearchParams({q:waveSalt.toString()})
 const context=chosen.slice(0,3)
 if(!anchor&&mix&&tracks[id]?.source&&!(typeof isDisliked==='function'&&isDisliked(id))&&!context.includes(id))context.splice(1,0,id)
 function setSeeds(pass){
  params.delete('seed')
  const neighbors=pass&&mix&&!radioPending?queue.slice(0,queue.indexOf(id)+1).reverse().filter(i=>tracks[i]?.reason&&!(typeof isDisliked==='function'&&isDisliked(i))):[]
  const options=pass?[...context.slice(0,1),...neighbors.slice(pass-1,pass+1),...chosen.slice(pass*2),...context]:context
  for(const i of [...new Set(options)].slice(0,3)){
   const t=tracks[i]
   if(t?.source&&t.artist)params.append('seed',JSON.stringify([t.key,t.artist,t.name]))
  }
 }
 setSeeds(0)
 if(anchor){
  params.set('radio','1')
  if(anchor.source)params.set('track',anchor.name)
 }
 const authors=new Set()
 for(const i of chosen){
  const t=tracks[i],sc=resolved(i)
  if(sc?.source==='sc'&&sc.ref&&!sc.ref.startsWith('/tracks/'))params.append('ref',sc.ref)
  if(t.artist&&t.artist!=='Локальный файл')authors.add(t.artist.split(',')[0])
 }
 const moodObj=WAVE_MOODS.find(x=>x[0]===state.waveMood)
 const langObj=WAVE_LANGS.find(x=>x[0]===state.waveLang)
 const actObj=WAVE_ACTIVITIES.find(x=>x[0]===state.waveActivity)
 const styles=[...profile.types].filter(([,w])=>w>0).sort((a,b)=>b[1]-a[1]).slice(0,3)
 const genre=anchor?songStyle(waveAnchor):styles[waveSalt%Math.max(1,styles.length)]?.[0]
 const moodTerms=anchor?genre:[genre,moodObj?.[2],langObj?.[2],actObj?.[2]].filter(Boolean).join(' ').trim()
 if(moodTerms)params.set('q',waveSalt+' '+moodTerms)
 for(const a of Array.from(authors).slice(0,2))params.append('artist',a)
 waveLoading=true;waveError=''
 if(radioPending||page==='home'||page==='wave')draw()

 let fresh=[],eligibilityFailed=false
 const related=new Set()
 for(let pass=0;pass<3;pass++){
  if(pass)setSeeds(pass)
  if(pass)params.set('q',String(++waveSalt)+(moodTerms?' '+moodTerms:''))
  try{
   waveRequest=callApi('wave',params)
   const result=await waveRequest
   if(token!==waveSeq)return
   if(anchor&&result.seedGenre&&!anchor.genre)anchor.genre=result.seedGenre
   const ids=result.items.map(t=>{
    const i=remember(t)
    if(t.related)related.add(i)
    return i
   })
   const nostalgia=!anchor&&state.waveMode==='nostalgia'?profile.rank:
     !anchor&&(!state.waveMode||state.waveMode==='balance')&&ids.length?profile.rank.filter(i=>state.fav.includes(i)).slice(0,25):[]
   let pool=[...fresh,...ids,...nostalgia].filter(i=>tracks[i]&&!['SNIP','BLOCK'].includes(tracks[i].access))
   if(strict)pool=await waveEligible(pool)
   if(token!==waveSeq)return
   fresh=rateWave(freshWave(pool),related).slice(0,24)
   if(fresh.length>=16||fresh.length>=6&&(waitingWave||pass>0))break
  }catch(e){
   if(token!==waveSeq)return
   if(strict&&e.discordEligibility){fresh=[];eligibilityFailed=true;waveError=e.message;break}
   if(typeof healthEvent==='function')healthEvent('wave')
   if(!fresh.length)waveError='Каталог временно недоступен. Попробуйте обновить волну.'
   break
  }
 }
 if(token!==waveSeq)return
 // The ordinary Wave catalogue can return before consulting Audius. Probe
 // its existing metadata search once on a relevant seed if strict results
 // are scarce. This never retrieves audio and still uses the eligibility gate.
 if(strict&&fresh.length<6&&!eligibilityFailed){
  const q=(anchor?[anchor.artist,genre].filter(Boolean).join(' '):[...authors][0]||moodTerms||genre||'').trim().slice(0,180)
  if(q.length>=2)try{
   const result=await callApi('search',{q,src:'au'})
   if(token!==waveSeq)return
   const ids=(result.items||[]).map(remember)
   for(const i of ids)related.add(i)
   const pool=await waveEligible([...fresh,...ids].filter(i=>tracks[i]&&!['SNIP','BLOCK'].includes(tracks[i].access)))
   if(token!==waveSeq)return
   fresh=rateWave(freshWave(pool),related).slice(0,24)
  }catch(e){
   if(token!==waveSeq)return
   if(e.discordEligibility){fresh=[];eligibilityFailed=true;waveError=e.message}
  }
 }
 if(!fresh.length&&anchor&&!eligibilityFailed){
  // Fallback must meet the same Discord eligibility gate.
  let pool=tracks.flatMap((t,i)=>t?.source&&t.ref?[i]:[]).slice(-300)
  if(strict)try{pool=await waveEligible(pool)}catch(e){pool=[];waveError=e.message}
  if(token!==waveSeq)return
  fresh=freshWave(rateWave(pool)).slice(0,20)
 }
 waveLoading=false
 if(!anchor){waveIds=fresh;offset=0}
 if(!strict&&fresh.length&&typeof prepare==='function')prepare(fresh.slice(0,3),true)
 if(radioPending){
  radioPending=false;waitingWave=false
  if(radioAuto&&(state.noAutoplay||!canStartRadio()||id!==waveAnchor||queue.length!==1||repeatMode()!=='off')){
   waveAnchor=-1;stationSeeds=[]
   if(!state.noAutoplay&&queue.indexOf(id)>=0&&queue.indexOf(id)<queue.length-1)step(1,true)
   else draw()
   return
  }
  if(!fresh.length){
   waveAnchor=-1
   notice(waveError||'Похожих треков пока нет. Попробуйте другую запись.')
   draw();return
  }
  if(typeof queueUndo!=='undefined')queueUndo=null
  if(typeof autoSkipped!=='undefined')autoSkipped.clear()
  queue=radioAuto?[waveAnchor,...fresh]:fresh
  if(typeof originalOrder!=='undefined')originalOrder=queue.slice()
  start(fresh[0],queue,true,false,radioAuto)
  return
 }
 if(fresh.length)waveError=''
 else waveError||=strict?'В подборке нет доступных для Discord треков. Измените настройки или обновите Волну.':'Свежих треков пока нет. Измените настройки волны или обновите подборку.'
 if(id<0&&!queue.length&&fresh.length){id=fresh[0];queue=[...fresh]}
 waveTrimQueue()
 if(mix&&fresh.length&&(waitingWave||queue.length-queue.indexOf(id)<=6)){
  if(typeof queueUndo!=='undefined')queueUndo=null
  queue=[...queue.slice(-60),...fresh]
  saveResume(true)
 }
 if(waitingWave){
  waitingWave=false
  if(fresh.length)start(fresh[0],mix?queue:fresh,true)
  else {mix=false;waveAnchor=-1;onlineState(false);notice(waveError)}
 }
 draw()
}
function continueWave(){
 waitingWave=true
 clearTimeout(waveTimer)
 if(!waveLoading)loadWave(true)
}
function wave(){
 if(waitingWave){resetTrackWave();draw();return}
 if(waveAnchor>=0){resetTrackWave();mix=false}
 else if(mix&&id>=0&&(starting||remote||loadedAudio===id))return toggle()
 if(waveDiscordOnly())waveIds=waveIds.filter(i=>waveDiscordEligible.has(i))
 waveIds=freshWave(waveIds)
 if(!waveIds.length){waitingWave=!waitingWave;if(!waveLoading)loadWave(true);else draw();return}
 start(waveIds[0],waveIds,true)
}
function advanceQueue(){
 if(state.noAutoplay||!canStartRadio())return onlineState(false)
 const rm=typeof repeatMode==='function'?repeatMode():(repeat?'one':'off')
 if(radioPending)return
 waveTrimQueue()
 if(singleTrackRadio())return trackWave(id,true)
 if(queue.length&&queue.at(-1)===id&&rm==='off'&&!mix)return onlineState(false)
 if(mix&&queue.at(-1)===id)return continueWave()
 step(1,true)
}
function unavailable(i){
 if(i!==id)return
 badTracks.add(i)
 waveIds=waveIds.filter(n=>n!==i)
 draw()
 if(mix&&queue.at(-1)===i&&!state.noAutoplay&&badTracks.size<12)return continueWave()
 skipUnavailable(i,queue,true)
}
const WAVE_MODES=[
 ['balance','Баланс','audio-lines'],
 ['explore','Открытия','compass'],
 ['new','Только новое','sparkles'],
 ['nostalgia','Ностальгия','history'],
 ['familiar','Знакомое','heart'],
 ['night','Ночная','moon'],['rise','Разгон','trending-up'],['friends','По друзьям','users'],
 ['popular','Популярное','trending-up']
]
const WAVE_MOODS=[
 ['any','Любое',''],
 ['energetic','Бодрое','energetic workout'],
 ['happy','Весёлое','happy upbeat'],
 ['calm','Спокойное','chill ambient'],
 ['sad','Грустное','sad melancholic']
]
const WAVE_LANGS=[
 ['any','Любой',''],
 ['ru','Русский','russian'],
 ['en','Иностранный','english'],
 ['instrumental','Без слов','instrumental']
]
const WAVE_ACTIVITIES=[
 ['any','Универсально',''],
 ['workout','Тренировка','gym phonk'],
 ['focus','Фокус','lofi focus'],
 ['drive','В дорогу','drive night'],
 ['night','Ночь','night ambient']
]
const MOOD_PLAYLISTS=[
 {key:'energy',title:'Энергия',sub:'Фонк, брейкбит, драйв',query:'phonk energetic workout',colors:['#4a1120','#ff3b4e']},
 {key:'chill',title:'Чилл и ночь',sub:'Атмосферные и мягкие треки',query:'chill night ambient',colors:['#121f3d','#4f7cff']},
 {key:'focus',title:'Фокус',sub:'Без лишнего для работы',query:'lofi instrumental focus',colors:['#133329','#32d2a3']},
 {key:'hiphop',title:'Рэп и хип-хоп',sub:'Свежие релизы и классика',query:'hip hop rap',colors:['#3c2214','#f59b42']},
 {key:'electronic',title:'Электроника',sub:'Синт, хаус и техно',query:'electronic house synthwave',colors:['#2d1646','#b46cff']},
 {key:'rock',title:'Рок и инди',sub:'Гитары и живой звук',query:'indie rock alternative',colors:['#292930','#a3a6b8']}
]
function waveFilterChips(){
 const chips=[]
 if(state.waveMode&&state.waveMode!=='balance'){
  const m=WAVE_MODES.find(x=>x[0]===state.waveMode);if(m)chips.push(m[1])
 }
 if(state.waveMood&&state.waveMood!=='any'){
  const m=WAVE_MOODS.find(x=>x[0]===state.waveMood);if(m)chips.push(m[1])
 }
 if(state.waveLang&&state.waveLang!=='any'){
  const m=WAVE_LANGS.find(x=>x[0]===state.waveLang);if(m)chips.push(m[1])
 }
 if(state.waveActivity&&state.waveActivity!=='any'){
  const m=WAVE_ACTIVITIES.find(x=>x[0]===state.waveActivity);if(m)chips.push(m[1])
 }
 if(waveDiscordOnly())chips.push('Доступно в Discord')
 if(!chips.length)return ''
 return '<div class="waveActiveFilters">'+chips.map(c=>'<span class="filterBadge">'+esc(c)+'</span>').join('')+'<button onclick="resetWaveFilters()">Сбросить</button></div>'
}
function resetWaveFilters(){
 if(waveDiscordOnly()){state.waveDiscord='all';waveInvalidateDiscordFilter()}
 state.waveHours=48;state.discovery=50;state.dayWave=true;state.tempoWave=false;state.waveMode='balance';state.waveMood='any';state.waveLang='any';state.waveActivity='any'
 save();loadWave(true)
}
function setWaveFilter(key,val){
 const previous=waveDiscordOnly()
 state[key]=val
 if(previous!==waveDiscordOnly())waveInvalidateDiscordFilter()
 save()
 if(pop.open)tune()
}
function tune(){
 const group=(title,key,items,cur)=>'<div class="waveOptGroup"><b>'+title+'</b><div class="chips">'+items.map(([id,label])=>'<button type="button" class="'+(cur===id?'selected':'')+'" onclick="setWaveFilter(&quot;'+key+'&quot;,&quot;'+id+'&quot;)">'+label+'</button>').join('')+'</div></div>'
 const html='<div class="waveTune">'
  +waveControls()
  +(state.blockedArtists?.length?'<details><summary>Скрытые артисты · '+state.blockedArtists.length+'</summary><div class="chips">'+state.blockedArtists.map((name,k)=>'<button onclick="state.blockedArtists.splice('+k+',1);save();tune();scheduleWave()">Вернуть · '+esc(name)+'</button>').join('')+'</div></details>':'')
  +group('Характер','waveMode',WAVE_MODES,state.waveMode||'balance')
  +group('Без повторов','waveHours',[['24','24 часа'],['48','48 часов'],['72','72 часа']],String(state.waveHours||48))
  +group('Настроение','waveMood',WAVE_MOODS,state.waveMood||'any')
  +group('Язык / Формат','waveLang',WAVE_LANGS,state.waveLang||'any')
  +group('Занятие','waveActivity',WAVE_ACTIVITIES,state.waveActivity||'any')
  +group('Воспроизведение','waveDiscord',[['all','Все треки'],['only','Только доступные в Discord']],waveDiscordOnly()?'only':'all')
  +(waveDiscordOnly()?'<p class="warn">Audius и разрешённые записи сервера; фактическое воспроизведение зависит от доступности.</p>':'')
  +'<div class="fxFooter" style="margin-top:14px"><button type="button" onclick="pop.close();resetWaveFilters()">Сбросить</button><button type="button" class="cta" onclick="pop.close();loadWave(true)">Применить</button></div>'
  +'</div>'
 modal('Настройка Моей волны',html,'wave')
}
function setWaveMode(key){state.waveMode=key;save();pop.close();loadWave(true)}
async function playMood(key){
 const epoch=waveDiscordEpoch
 const mood=MOOD_PLAYLISTS.find(m=>m.key===key)
 if(!mood)return
 notice('Собираем «'+mood.title+'»…')
 try{
  const sources=waveDiscordOnly()?['sc','au']:['sc']
  const responses=await Promise.allSettled(sources.map(src=>callApi('search',{q:mood.query,src})))
  if(responses.every(r=>r.status==='rejected'))throw new Error('Каталог временно недоступен')
  const items=responses.flatMap(r=>r.status==='fulfilled'?r.value.items||[]:[])
  let ids=items.map(remember).filter(i=>tracks[i]?.access!=='BLOCK'&&tracks[i]?.access!=='SNIP')
  if(waveDiscordOnly())ids=await waveEligible(ids)
  if(epoch!==waveDiscordEpoch)return
  if(!ids.length)return notice('Не удалось подобрать треки для «'+mood.title+'»')
  start(ids[0],ids,true)
 }catch(e){if(epoch===waveDiscordEpoch)notice(e.discordEligibility?e.message:'Каталог временно недоступен')}
}
const MIX_PALETTES=[
 ['#1f2247','#5e6bff','#c5c8ff'],
 ['#3c2214','#d88647','#ffe2b8'],
 ['#351615','#b94c42','#ffbfb8'],
 ['#16181c','#525660','#d9dce2'],
 ['#102b35','#32b5cc','#c6f5ff']
]
function mixSlice(k){
 if(typeof dailyMix==='function'){
  const ids=dailyMix(k).ids
  return waveDiscordOnly()?ids.filter(i=>waveDiscordEligible.has(i)):ids
 }
 const pool=[...new Set([...waveIds,...state.recent,...state.fav])].filter(i=>!waveDiscordOnly()||waveDiscordEligible.has(i))
 if(!pool.length)return []
 const step=Math.max(1,Math.ceil(pool.length/5))
 const slice=pool.filter((_,idx)=>idx%5===k)
 return slice.length?slice:pool.slice(k*step,(k+1)*step)
}
async function playMix(k){
 const epoch=waveDiscordEpoch
 let list=mixSlice(k)
 if(waveDiscordOnly())try{list=await waveEligible(list)}catch(e){if(epoch===waveDiscordEpoch)notice(e.message);return}
 if(epoch!==waveDiscordEpoch)return
 if(!list.length){waitingWave=true;loadWave(true);return}
 start(list[0],list,true)
}
function dismissWaveHint(){
 state.hideWaveHint=true;save();const el=document.getElementById('waveHint');if(el)el.remove()
}
function renderMixCover(k,list=[]){
 const [bg,mid,hi]=MIX_PALETTES[k%MIX_PALETTES.length]
 const coverItem=list.map(i=>tracks[i]).find(t=>t&&typeof artUrl==='function'&&artUrl(t))
 const coverSrc=coverItem?artUrl(coverItem):''
 const cells=[]
 for(let r=0;r<12;r++){
  for(let c=0;c<12;c++){
   const seed=Math.sin((r*17.3+c*31.7+k*53.1))*43758.5453
   const n=seed-Math.floor(seed)
   const radial=1-Math.hypot(c-5.5,r-4.5)/8.5
   const show=n*0.7+Math.max(0,radial)*0.55
   if(show>0.52){
    const tone=show>0.84?hi:mid
    const op=Math.min(0.95,0.28+(show-0.5)*1.4).toFixed(2)
    cells.push('<span style="background:'+tone+';opacity:'+op+'"></span>')
   }else cells.push('<span style="opacity:0"></span>')
  }
 }
 const backdrop=coverSrc
  ?'<img class="mixBgArt" loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" src="'+esc(coverSrc)+'"><div class="mixTint" style="background:linear-gradient(150deg,'+bg+'99,'+bg+'ee)"></div>'
  :''
 return '<div class="mixCover" style="background:radial-gradient(circle at 60% 35%,'+mid+'44,transparent 72%),'+bg+'">'+backdrop+'<div class="mixDots '+(coverSrc?'subtleDots':'')+'">'+cells.join('')+'</div><span class="mixMark">//</span><div class="mixTitle"><strong>МИ<br>КС</strong><b>'+(k+1)+'</b></div></div>'
}
function renderHome(){
 const cardPool=waveDiscordOnly()?waveIds.filter(i=>waveDiscordEligible.has(i)):waveIds
 const cards=cardPool.slice(0,6)
 const groups=dailyGroups().map((g,k)=>({...g,k,ids:waveDiscordOnly()?g.ids.filter(i=>waveDiscordEligible.has(i)):g.ids})).filter(g=>!waveDiscordOnly()||g.ids.length)
 const mixCards=Array.from({length:Math.min(5,groups.length)},(_,j)=>{
  const daily=groups[(offset+j)%groups.length],k=daily.k
  const list=daily.ids
  const artists=Array.from(new Set(list.map(i=>tracks[i]?.artist).filter(Boolean))).slice(0,3)
  const sub=artists.length?artists.join(', '):'Персональная подборка'
  return '<button class="card mixCard" onclick="playMix('+k+')">'+renderMixCover(k,list)+'<b>'+esc(daily.genre||'Daily Mix '+(k+1))+'</b><small>'+esc(sub)+'</small></button>'
 })
 const moodCards=MOOD_PLAYLISTS.map(m=>'<button class="moodCard" onclick="playMood(&quot;'+m.key+'&quot;)" style="background:radial-gradient(circle at 85% 20%,'+m.colors[1]+'55,transparent 65%),'+m.colors[0]+'"><b>'+esc(m.title)+'</b><small>'+esc(m.sub)+'</small></button>').join('')
 const hero=''
  +'<div class="hero">'
  +'<canvas id="ribbon"></canvas>'
  +'<div class="heroCopy">'
  +'<h1>Моя<span>Волна</span></h1>'
  +'<div class="actions">'
  +'<button class="cta" onclick="wave()">'+(mix&&starting?ic('loader')+'Отменить':mix&&isPlaying()?ic('pause')+'Пауза':waitingWave?ic('loader')+'Отменить':ic('play')+'Слушать')+'</button>'
  +btn('sliders-horizontal','Настроить волну','tune()','glass')
  +'</div>'
  +waveFilterChips()
  +'</div>'
  +(state.hideWaveHint?'':'<div id="waveHint" class="waveHint"><button onclick="tune()"><em>Новое!</em> Нажми, чтобы настроить</button><span>|</span><button onclick="dismissWaveHint()">Скрыть</button></div>')
  +'</div>'
 const sections={
  homeMix:(state.homeMix===false?'':'<div class="title radioTitle"><h2>Ваши <em>миксы</em></h2>'+btn('refresh-cw','Обновить подборку','loadWave(true)','dot '+(waveLoading?'spin':''))+btn('chevron-left','Назад','shiftCards(-1)','dot')+btn('chevron-right','Дальше','shiftCards(1)','dot')+'</div>'
  +(waveError?'<p class="waveErr">'+waveError+'</p>':'')
  +'<div class="chips"><button onclick="discoverDaily()">Discover</button><button onclick="weekMix()">Микс недели</button><button onclick="openWrapped(7)">Итоги недели</button></div>'
  +'<div class="cards mixGrid">'+(mixCards.join('')||(waveLoading?'<div class="loadingArt"></div>'.repeat(3):'<p>Добавьте любимые песни для персональных миксов.</p>'))+'</div>'),
  homeRelease:(state.homeRelease!==false?renderReleasesSection():''),
  homeMood:(state.homeMood===false?'':'<div class="title"><h2>По настроению <em>и жанрам</em></h2></div>'
  +'<div class="moodGrid">'+moodCards+'</div>'),
  homeAlbums:(state.homeAlbums===false?'':'<div class="title"><h2>Топ <em>альбомов</em></h2><button onclick="go(&quot;wave&quot;)">Показать все</button></div>'
  +'<div class="cards albumGrid">'+(cards.length?cards.map(i=>'<button class="card real" onclick="start('+i+',waveIds,true)">'+art(i)+'<b>'+esc(tracks[i].name)+'</b><small>'+esc(tracks[i].artist)+'</small></button>').join(''):waveLoading?'<div class="loadingArt"></div>'.repeat(6):'<p>Обновите волну, чтобы загрузить подборку.</p>')+'</div>'),
  homeRecent:(state.homeRecent!==false&&state.recent.length?'<div class="title"><h2>Недавно <em>играло</em></h2><button onclick="go(&quot;recent&quot;)">Показать все</button></div>'+rows(state.recent.slice(0,6)):'')
 }
 const order=typeof homeSectionOrder==='function'?homeSectionOrder():Object.keys(sections)
 view.innerHTML=hero+homeHighlights()+order.map(k=>sections[k]).join('')
}

function friendsTaste(){
 const friends=typeof accountData==='undefined'?[]:accountData?.links||[]
 return new Set(friends.filter(f=>f.accepted).flatMap(f=>(f.favTracks||[]).map(artistIdentity)).filter(Boolean))
}
function waveFeedback(i,action){
 const name=artistIdentity(tracks[i]),key=waveKey(i)
 if(action==='block'){
  if(!name)return
  const set=new Set(state.blockedArtists||[])
  if(set.has(name))set.delete(name);else set.add(name)
  state.blockedArtists=[...set]
 }else{
  const prefs=state.waveFeedback??={}
  const old=Number(prefs[key])||0,next=old===action?0:action
  if(next)prefs[key]=next;else delete prefs[key]
  const artistPrefs=state.artistFeedback??={}
  if(name)artistPrefs[name]=(Number(artistPrefs[name])||0)+3*(next-old)
 }
 save();pop.close();scheduleWave()
 notice('Предпочтения Волны обновлены')
}
function feedbackHtml(i){
 const blocked=state.blockedArtists?.includes(artistIdentity(tracks[i]))
 return '<div class="chips">'+[[1,'Больше такого'],[-1,'Меньше такого']].map(([n,s])=>'<button aria-pressed="'+(state.waveFeedback?.[waveKey(i)]===n)+'" onclick="waveFeedback('+i+','+n+')">'+s+'</button>').join('')+'<button onclick="waveFeedback('+i+',&quot;block&quot;)">'+(blocked?'Вернуть артиста':'Не рекомендовать артиста')+'</button></div>'
}

async function loadFriendSeeds(){
 if(!accountData)try{await getAccount()}catch{}
 const links=(accountData?.links||[]).filter(f=>f.accepted).slice(0,12)
 for(let j=0;j<links.length;j+=4){
  await Promise.allSettled(links.slice(j,j+4).map(async f=>{
   const r=await fetch('/api/friend/card?code='+encodeURIComponent(f.code),{signal:AbortSignal.timeout(3500)})
   if(!r.ok)return
   const data=await r.json()
   f.favTracks=(data.card?.favTracks||[]).map(safeTrack).filter(Boolean)
  }))
 }
}
function homeHighlights(){
 const recent=state.recent.find(i=>tracks[i]&&!tracks[i].removed)
 const friends=typeof linkedFriends==='function'&&linkedFriends().length
 const follows=new Set((state.follows||[]).map(a=>artistIdentity({artist:a})))
 const alerts=(releasesData?.albums||[]).map((a,k)=>({a,k})).filter(({a})=>follows.has(artistIdentity(a))).slice(0,5)
 const items=(recent!=null&&state.homeRecent!==false?'<button onclick="start('+recent+',state.recent.slice())">'+ic('play')+' Продолжить · '+esc(tracks[recent].name)+'</button>':'')+(friends?'<button onclick="friendActivity()">Что слушают друзья</button>':'')+alerts.map(({a,k})=>'<button onclick="openReleaseAlbum('+k+')">Релиз · '+esc(a.artist)+' — '+esc(a.name)+'</button>').join('')
 return items?'<div class="chips highlights">'+items+'</div>':''
}
