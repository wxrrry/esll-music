// A playback request owns its retry set. A newer click invalidates all older callbacks.
let starting=false,loadedAudio=-1
let autoSkipped=new Set(),attempts=new Set(),workers=0
const inflight=new Map(),preparing=new Set(),answers=new Map()
const isFragment=x=>!!x.clip||x.access==='SNIP'
const failures=new Map()
function failedRecently(key){
 if(failures.get(key)>Date.now())return true
 failures.delete(key);return false
}
const successful=new Map()
try{for(const [k,v] of JSON.parse(localStorage.esllPlayedVersions5||'[]'))successful.set(k,v)}catch{}
function isValidTrackMatch(t,m){
 if(!t||!m)return false
 if(m.manual||t.key&&m.key===t.key)return true
 if(m.access==='BLOCK')return false
 // Detect version labels before stripping promotional text in parentheses.
 const labels=s=>new Set(String(s||'').toLowerCase().match(/[\p{L}\d]+/gu)||[])
 const from=labels(t.name),to=labels(m.name)
 for(const label of ['remix','ремикс','cover','кавер','live','концертная','instrumental','инструментал','demo','демо','slowed','sped','караоке','karaoke','nightcore','acoustic','reverb','edit','минус']){
  if(from.has(label)!==to.has(label))return false
 }
 const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/ё/g,'е')
   .replace(/\s*[(\[][^)\]]*(?:official|lyrics?|audio|клип|remaster|feat\.|prod\.)[^)\]]*[)\]]/gi,' ')
   .replace(/\b(?:official|video|audio|lyrics?|hd|4k)\b/g,' ').match(/[\p{L}\d]+/gu)||[]
 const a=clean(t.name),b=clean(m.name)
 if(a.length&&!b.length)return false
 if(a.length&&b.length){
  const words=new Set(b)
  if(a.filter(x=>words.has(x)).length/a.length<.8)return false
  const allowed=new Set([...a,...clean(t.artist)])
  if(b.filter(x=>!allowed.has(x)).length>Math.floor(a.length*.25))return false
 }
 const primaryArtist=String(t.artist||'').split(/,| & | feat\.? | ft\.? /i)[0].replace(/\s*-\s*Topic$/i,'').trim()
 const artistToks=clean(primaryArtist)
 if(artistToks.length){
  const targetToks=new Set(clean((m.artist||'')+' '+(m.name||'')))
  const hits=artistToks.filter(tok=>targetToks.has(tok)).length
  const needed=artistToks.length===1?1:Math.ceil(artistToks.length*.75)
  if(hits<needed)return false
 }
 if(t.d>0&&m.d>0&&Math.abs(t.d-m.d)>Math.max(10,t.d*.09))return false
 return true
}
function rankRecordings(t,list){
 const mode=typeof state==='undefined'?'auto':state.quality||'auto'
 const quality=x=>{
  const n=Number(x.bitrateKbps||x.kbps)
  if(!Number.isFinite(n)||n<=0)return 0
  if(mode==='economy')return Math.max(-2,3-Math.abs(128-n)/50)
  if(mode==='high')return Math.min(3,n/96)
  if(mode==='max')return Math.min(5,n/64)
  return Math.min(1,n/320)
 }
 const score=x=>(isFragment(x)?-100:0)+(Number(x.rank)||0)*10+
  (t.d&&x.d?Math.max(0,3-Math.abs(t.d-x.d)/3):0)+quality(x)
 return list.filter(x=>isValidTrackMatch(t,x)&&x.access!=='BLOCK').sort((a,b)=>score(b)-score(a))
}
function localVersion(t){
 const normal=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'')
 const title=normal(t.name),artist=normal(t.artist)
 if(!title||!artist)return null
 return tracks.find(x=>!x.source&&x.url&&!x.reading&&normal(x.name)===title&&normal(x.artist)===artist&&
   (!x.d||!t.d||Math.abs(x.d-t.d)<=6))||null
}
function rememberSuccess(i){
 const t=tracks[i],version=resolved(i)
 if(!t?.key||activeFile&&!activeFile.ytDirect||!version||isFragment(version))return
 failures.delete(version.key)
 if(t.match===version)t.match.confirmed=true
 const {match,manual,...record}=version
 successful.delete(t.key)
 successful.set(t.key,{record,at:Date.now()})
 if(successful.size>400)successful.delete(successful.keys().next().value)
 try{localStorage.esllPlayedVersions5=JSON.stringify([...successful])}catch{}
 if(t.match===version)save()
}
function restoreSuccess(t){
 const hit=successful.get(t.key)
 if(!hit||Date.now()-hit.at>7*86400000||failedRecently(hit.record.key))return
 if(playable(hit.record)&&!isFragment(hit.record)&&isValidTrackMatch(t,hit.record))t.match={...hit.record,confirmed:true}
}
function recordings(i,refresh=false){
 const t=tracks[i],key=JSON.stringify([t.name,t.artist,t.d,t.video,state.noClips])
 if(inflight.has(key))return inflight.get(key)
 const hit=answers.get(key)
 if(!refresh&&hit?.expires>Date.now())return Promise.resolve(hit.items)
 const request=callApi('resolve',{q:t.name,artist:t.artist,d:t.d||0,video:+!!t.video,refresh:refresh?'1':'',clips:state.noClips?'0':'1'})
 .then(({items,offline})=>{
  if(offline)throw Error('Площадки недоступны')
  if(answers.size>=250)answers.delete(answers.keys().next().value)
  answers.set(key,{items,expires:Date.now()+(items.length?300000:60000)})
  return items
 }).finally(()=>inflight.delete(key))
 inflight.set(key,request)
 return request
}
function prepare(ids,priority=false){
 const missing=ids.filter(i=>{
  const t=tracks[i]
  return t?.source&&!t.match?.manual&&!t.match?.confirmed&&(!resolved(i)||youtubeTrack(t)||isFragment(resolved(i)))&&!localVersion(t)
 })
 const ordered=priority?[...missing,...preparing]:[...preparing,...missing]
 preparing.clear()
 for(const i of ordered.slice(0,30))preparing.add(i)
 while(workers<2&&preparing.size)prepareOne()
}
async function prepareOne(){
 const i=preparing.values().next().value
 preparing.delete(i);workers++
 const t=tracks[i]
 try{
  const list=await recordings(i)
  const inWave=typeof mix!=='undefined'&&mix&&queue.includes(i)
  const best=rankRecordings(t,list).find(x=>!failedRecently(x.key)&&(!isFragment(x)||!state.noClips&&!inWave)&&(!state.audioOnly||x.source!=='yt')&&isValidTrackMatch(t,x)&&(!inWave||waveRecording(t,x)))
  if(inWave&&!best&&!resolved(i)&&tracks[i]===t&&i!==id&&queue.indexOf(i)>queue.indexOf(id)&&!offlineEntry(t)&&!localVersion(t)&&!queueUndo){
   failures.set(t.key,Date.now()+180000)
   queue=queue.filter(n=>n!==i)
   syncQueueState()
   if(queue.length-queue.indexOf(id)<=4)scheduleWave()
   return
  }
  if(best&&i!==id&&tracks[i]===t&&!t.match){
   t.match=best
   if(best.clip&&queue.slice(queue.indexOf(id)+1,queue.indexOf(id)+3).includes(i))loadClip(best.clip).catch(()=>{})
   if(youtubeTrack(best)&&queue.slice(queue.indexOf(id)+1,queue.indexOf(id)+3).includes(i))warmYouTubeTrack(best.ref)
   if(typeof page==='number'&&shown.includes(i))draw()
  }
 }catch{}finally{
  setTimeout(()=>{workers--;if(preparing.size)prepareOne()},400)
 }
}
const clipLinks=new Map()
function loadClip(clip){
 const entry=clipLinks.get(clip)
 if(entry?.expires>Date.now())return entry.request
 const request=callApi('clip',{q:String(clip)}).catch(e=>{clipLinks.delete(clip);throw e})
 if(clipLinks.size>=8)clipLinks.delete(clipLinks.keys().next().value)
 clipLinks.set(clip,{request,expires:Date.now()+60000})
 return request
}
const warmAudio=new Map()
function warmQueue(ids){
 if(typeof Audio==='undefined')return
 const urls=new Set()
 if(!navigator.connection?.saveData&&state.quality!=='economy')for(const i of ids){
  const t=tracks[i],off=t&&offlineEntry(t),v=resolved(i)
  const url=off?'/api/offline/file/'+off.id:t&&!t.source?t.url:audiusTrack(v)?'https://api.audius.co/v1/tracks/'+v.ref+'/stream?app_name=esll-music':''
  if(url)urls.add(url)
 }
 for(const [url,node] of warmAudio)if(!urls.has(url)){
  node.removeAttribute('src');node.load();warmAudio.delete(url)
 }
 for(const url of urls)if(!warmAudio.has(url)){
  const node=new Audio()
  node.preload=url===[...urls][0]&&(url.startsWith('/api/offline/')||url.startsWith('blob:'))?'auto':'metadata'
  if(url.startsWith('https:'))node.crossOrigin='anonymous'
  node.src=url;warmAudio.set(url,node)
 }
}
const ytWarmed=new Set()
function warmYouTubeTrack(ref){
 if(!ref||ytWarmed.has(ref)||typeof fetch!=='function')return
 if(typeof navigator!=='undefined'&&navigator.connection?.saveData)return
 if(typeof state!=='undefined'&&state.quality==='economy')return
 if(typeof isWebMode!=='function'||!isWebMode())return
 if(ytWarmed.size>=40)ytWarmed.delete(ytWarmed.values().next().value)
 ytWarmed.add(ref)
 fetch('/api/yt-audio?id='+encodeURIComponent(ref)).catch(()=>{})
}
function prepareNext(){
 if(state.noAutoplay||repeat==='one'||repeat===true)warmQueue([])
 if(!state.noAutoplay&&repeat!=='one'&&repeat!==true){
  const k=queue.indexOf(id)
  const following=queue.slice(k+1,k+4)
  prepare(following,true);warmQueue(following)
  for(const [idx,i] of following.entries()){
   const t=resolved(i)
   if(state.quality==='economy')continue
   if(t?.clip&&!state.noClips)loadClip(t.clip).catch(()=>{})
   if(idx<2&&youtubeTrack(t))warmYouTubeTrack(t.ref)
   if(t?.source==='sc')loadSound().catch(()=>{})
  }
 }
}
function waveRecording(t,x){
 if(isFragment(x)||x.access==='BLOCK'||x.rank!=null&&x.rank<.82)return false
 const alternate=/\b(?:karaoke|cover|remix|nightcore|slowed|reverb|live|sped up|instrumental|demo)\b|кавер|ремикс|караоке|ускоренн|замедленн/i
 return alternate.test(t.name)===alternate.test(x.name)
}
async function resolveBeforePlay(i,ids,w){
 const job=++resolveJob,t=tracks[i]
 pendingQueue=[...ids]
 draw()
 playNote.textContent='Подбираем запись…';playNote.hidden=false
 let list=[],offline=false
 try{list=await recordings(i)}catch{offline=true}
 if(job!==resolveJob||i!==id||tracks[i]!==t)return
 const ytDown=typeof youtubeBlocked==='function'&&youtubeBlocked()
 const keepExactOnly=typeof exactSelection!=='undefined'&&exactSelection===i&&t.source==='yt'&&t.video&&!attempts.has(t.key)&&!ytDown
 const choices=rankRecordings(t,list).filter(x=>(!w||waveRecording(t,x))&&(!(state.audioOnly||ytDown)||x.source!=='yt')&&!keepExactOnly&&x.key!==t.key&&!attempts.has(x.key)&&!failedRecently(x.key)&&(!(state.noClips||w)||!isFragment(x)))
 if(!(state.audioOnly||ytDown)&&t.source==='yt'&&/^[\w-]{11}$/.test(t.ref||'')&&!attempts.has(t.key)&&!failedRecently(t.key)){
  const {match,...own}=t
  const k=choices.findIndex(x=>isFragment(x)||x.source==='yt'&&(!t.video||x.video))
  choices.splice(k<0?choices.length:k,0,own)
 }
 if(t.source==='sc'&&t.access==='SNIP'&&!failedRecently(t.key)&&!w&&!state.noClips&&!attempts.has(t.key)){
  const {match,...own}=t
  choices.push(own)
 }
 let next=choices.find(x=>!isFragment(x))||choices[0]
 if(!next&&t.source&&attempts.size<7&&!w){
  try{
   const cleanName=String(t.name||'')
    .replace(/\s*[\[(][^\]\)]*(?:official|video|clip|lyrics|audio|mv|hd|4k|prod\.?|feat\.?|ft\.?|remaster(?:ed)?|explicit|clean|bonus|radio edit|version)[^\]\)]*[\])]/gi,'')
    .replace(/\s+(?:feat\.?|ft\.?)\s+.*$/i,'')
    .trim()
   const artistPart=t.artist&&!/topic|vevo/i.test(t.artist)?String(t.artist).split(/,| & | feat\.? | ft\.? /i)[0].replace(/\s*-\s*Topic$/i,'').trim():''
   const queries=[((artistPart?artistPart+' ':'')+cleanName).trim().slice(0,160)]
   const mq=typeof matchQuality==='function'?matchQuality:(await import('./matching.js').then(m=>m.matchQuality).catch(()=>(a,b)=>{
    const tok=s=>String(s||'').normalize('NFKD').toLowerCase().match(/[\p{L}\d]+/gu)||[]
    const an=tok(a.name),bn=new Set(tok(b.name)),aa=tok(a.artist),ba=new Set(tok((b.artist||'')+' '+(b.name||'')))
    const artOk=!aa.length||aa.filter(w=>ba.has(w)).length>=(aa.length===1?1:Math.ceil(aa.length/2))
    if(!artOk)return 0
    const nameHit=an.length?an.filter(w=>bn.has(w)).length/an.length:0
    return nameHit>=.7?(.3+.7*nameHit):0
   }))
   const srcs=['sc','au']
   if(!(state.audioOnly||ytDown))srcs.push('yt')
   if(!state.noClips)srcs.push('dz')
   for(const fallbackQuery of queries){
    if(fallbackQuery.length<2)continue
    const results=await Promise.allSettled(srcs.map(src=>callApi('search',{q:fallbackQuery,src})))
    if(job!==resolveJob||i!==id||tracks[i]!==t)return
    const pool=results.flatMap(r=>r.status==='fulfilled'?(r.value?.items||[]):[])
     .filter(x=>x&&x.key!==t.key&&!attempts.has(x.key)&&!failedRecently(x.key)&&x.access!=='BLOCK'&&(state.noClips?!isFragment(x):true)&&isValidTrackMatch(t,x))
     .map(x=>({...x,score:mq({name:cleanName||t.name,artist:artistPart||t.artist,d:t.d||0},x)}))
     .filter(x=>x.score>=.70)
     .sort((a,b)=>(isFragment(a)-isFragment(b))||(b.score-a.score))
    if(pool[0]){next=pool[0];break}
   }
  }catch{}
 }
 if(next&&attempts.size<7){
  t.match={...next};if(t.source==='yt')youtubeBackup=t.match
  return start(i,ids,w,true)
 }
 if(typeof partyChanged==='function'&&partyState?.isHost){partyStart=0;partyChanged()}
 playNote.hidden=true;starting=false;draw()
 if(typeof healthEvent==='function')healthEvent(offline?'network':'resolve')
 if(w)return unavailable(i)
 if(t.source==='ya'&&t.link){
  const box=document.createElement('div')
  box.className='toast'
  const link=document.createElement('a')
  link.textContent='Открыть в Яндекс Музыке ↗'
  link.href=t.link;link.target='_blank';link.rel='noopener noreferrer'
  box.append('Нет полной версии · '+t.name+' ',link);document.body.append(box)
  setTimeout(()=>box.remove(),8500)
 }else if(t.source==='sp'&&t.link)playbackNote(i,'Точная аудиоверсия не найдена. Трек доступен в Spotify.')
 else if(t.source==='yt')playbackNote(i,'YouTube не разрешил воспроизведение или недоступен')
 else notice(offline?'Площадки не ответили. Попробуйте позже.':'Запись недоступна · '+t.name)
 if(!offline&&(typeof exactSelection==='undefined'||exactSelection!==i))skipUnavailable(i,ids,w)
}
function skipUnavailable(i,ids,w){
 autoSkipped.add(i)
 if(state.noAutoplay||autoSkipped.size>=ids.length)return
 const next=ids.slice(ids.indexOf(i)+1).find(n=>!autoSkipped.has(n)&&(!w||!badTracks.has(n)))
 if(next!==undefined)return start(next,ids,w,false,true)
}
function retryRecording(i,t){
 if(i!==id)return
 if(lostPlayback?.id===id&&typeof navigator!=='undefined'&&navigator.onLine===false){starting=false;draw();return}
 attempts.add(t.key)
 failures.set(t.key,Date.now()+10*60000)
 if(tracks[i].match===t){delete tracks[i].match;save()}
 return resolveBeforePlay(i,queue,mix)
}

let lostPlayback=null,stalledTimer
function interruptStream(){
 if(id<0||!tracks[id]?.source||activeFile&&!activeFile.ytDirect||partyState||!isPlaying()&&!starting)return
 if(typeof healthEvent==='function')healthEvent('network')
 lostPlayback={id,track:tracks[id],position:currentPosition(),until:Date.now()+300000}
}
function recoverStream(){
 const lost=lostPlayback
 lostPlayback=null
 if(!lost||lost.id!==id||lost.track!==tracks[id]||Date.now()>lost.until||partyState)return
 if(isPlaying()&&currentPosition()>lost.position+1&&(!usingAudio()||audio.readyState>=3))return
 pendingResumeTime=Math.max(lost.position,currentPosition())
 if(tracks[id].key)failures.delete(tracks[id].key)
 start(id,queue,mix,false,true)
}
function monitorStream(){
 window.addEventListener('offline',interruptStream)
 window.addEventListener('online',recoverStream)
 audio.addEventListener('waiting',()=>{
  clearTimeout(stalledTimer)
  if(!usingAudio()||!tracks[id]?.source||partyState||audio.paused||audio.seeking||activeFile&&!activeFile.ytDirect)return
  const token=playerSeq,track=tracks[id],pos=audio.currentTime
  stalledTimer=setTimeout(()=>{
   if(token!==playerSeq||track!==tracks[id]||audio.paused||partyState||audio.readyState>=3||audio.currentTime>pos+.5)return
   if(navigator.onLine===false)return interruptStream()
   healthEvent('stream')
   pendingResumeTime=pos
   const version=resolved(id)
   if(version){closeOnline();retryRecording(id,version)}
  },14000)
 })
}
