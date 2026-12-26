// A playback request owns its retry set. A newer click invalidates all older callbacks.
let starting=false,loadedAudio=-1
let autoSkipped=new Set(),attempts=new Set(),workers=0
const inflight=new Map(),preparing=new Set(),answers=new Map()
const isFragment=x=>!!x.clip||x.access==='SNIP'
function recordings(i,refresh=false){
 const t=tracks[i],key=JSON.stringify([t.name,t.artist,t.d,t.video])
 if(inflight.has(key))return inflight.get(key)
 const hit=answers.get(key)
 if(!refresh&&hit?.expires>Date.now())return Promise.resolve(hit.items)
 const request=callApi('resolve',{q:t.name,artist:t.artist,d:t.d||0,video:+!!t.video,refresh:refresh?'1':''})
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
 const missing=ids.filter(i=>tracks[i]?.source&&!resolved(i)&&!tracks[i].match)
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
  const best=list.find(x=>!isFragment(x)||!state.noClips)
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
 if(!state.noAutoplay&&!shuffle&&!repeat){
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
 const choices=list.filter(x=>x.key!==t.key&&!attempts.has(x.key)&&(!state.noClips||!isFragment(x)))
 if(t.source==='sc'&&t.access==='SNIP'&&!state.noClips&&!attempts.has(t.key)){
  const {match,...own}=t
  choices.push(own)
 }
 const next=choices.find(x=>!isFragment(x))||choices[0]
 if(next&&attempts.size<3){
  if(t.source==='yt')youtubeBackup=next
  t.match=next;save()
  return start(i,ids,w,true)
 }
 playNote.hidden=true;starting=false;draw()
 if(w)return unavailable(i)
 if(autoSkipped.size&&autoSkipped.size<5){
  const next=ids.slice(ids.indexOf(i)+1).find(n=>!autoSkipped.has(n))
  if(next!==undefined){autoSkipped.add(i);return start(next,ids,w,false,true)}
 }
 if(t.source==='yt')return playbackNote(i,'YouTube не разрешил воспроизведение или недоступен')
 notice(offline?'Площадки не ответили. Попробуйте позже.':'Запись недоступна · '+t.name)
}
function retryRecording(i,t){
 if(i!==id)return
 attempts.add(t.key)
 if(tracks[i].match===t){delete tracks[i].match;save()}
 return resolveBeforePlay(i,queue,mix)
}
