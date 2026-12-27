// A playback request owns its retry set. A newer click invalidates all older callbacks.
let starting=false,loadedAudio=-1
let autoSkipped=new Set(),attempts=new Set(),workers=0
const inflight=new Map(),preparing=new Set(),answers=new Map()
const isFragment=x=>!!x.clip||x.access==='SNIP'
const failures=new Map()
const failedRecently=key=>failures.get(key)>Date.now()
const successful=new Map()
try{for(const [k,v] of JSON.parse(localStorage.esllPlayedVersions5||'[]'))successful.set(k,v)}catch{}
function isValidTrackMatch(t,m){
 if(!t||!m||m.manual||m.key===t.key)return true
 const tokenize=s=>String(s||'').normalize('NFKD').toLowerCase().match(/[\p{L}\d]+/gu)||[]
 const primaryArtist=String(t.artist||'').split(/,| & | feat\.? | ft\.? /i)[0].replace(/\s*-\s*Topic$/i,'').trim()
 const artistToks=tokenize(primaryArtist)
 if(artistToks.length){
  const targetToks=new Set(tokenize((m.artist||'')+' '+(m.name||'')))
  const hits=artistToks.filter(tok=>targetToks.has(tok)).length
  const needed=artistToks.length===1?1:Math.ceil(artistToks.length/2)
  if(hits<needed)return false
 }
 if(t.d>0&&m.d>0&&Math.abs(t.d-m.d)>Math.max(25,t.d*.25))return false
 return true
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
 if(!t?.key||activeFile||!version||isFragment(version))return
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
 for(const i of ordered)preparing.add(i)
 while(workers<2&&preparing.size)prepareOne()
}
async function prepareOne(){
 const i=preparing.values().next().value
 preparing.delete(i);workers++
 const t=tracks[i]
 try{
  const list=await recordings(i)
  const best=list.find(x=>!failedRecently(x.key)&&(!isFragment(x)||!state.noClips))
  if(best&&i!==id&&tracks[i]===t&&!t.match){
   t.match=best;save()
   if(best.clip&&queue.slice(queue.indexOf(id)+1,queue.indexOf(id)+3).includes(i))loadClip(best.clip).catch(()=>{})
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
function prepareNext(){
 if(!state.noAutoplay&&repeat!=='one'&&repeat!==true){
  const k=queue.indexOf(id)
  const following=queue.slice(k+1,k+3)
  prepare(following,true)
  for(const i of following){
   const t=resolved(i)
   if(t?.clip&&!state.noClips)loadClip(t.clip).catch(()=>{})
   if(t?.source==='sc')loadSound().catch(()=>{})
  }
 }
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
 const choices=list.filter(x=>(!(state.audioOnly||ytDown)||x.source!=='yt')&&!keepExactOnly&&x.key!==t.key&&!attempts.has(x.key)&&!failedRecently(x.key)&&(!(state.noClips||w)||!isFragment(x)))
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
 attempts.add(t.key)
 failures.set(t.key,Date.now()+10*60000)
 if(tracks[i].match===t){delete tracks[i].match;save()}
 return resolveBeforePlay(i,queue,mix)
}
