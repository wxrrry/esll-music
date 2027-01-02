function readArtwork(){
 try{return new Map(JSON.parse(localStorage.esllArtwork||'[]').slice(-400))}catch{return new Map()}
}
const artworkCache=readArtwork()
const requestedArt=new Set(),waitingArt=new Map(),badImages=new Set()
let runningArt=0,artTimer
function artKey(t){return t.key||'file:'+t.artist+':'+t.name}
function eligible(url){
 if(!url||badImages.has(url))return false
 if(/^https:\/\/[\w.-]+\/content\/[\w-]+\/480x480\.jpg$/.test(url))return true
 if(url.startsWith('blob:'))return true
 return /^https:\/\/(?:i\.ytimg\.com|i\d+\.sndcdn\.com|avatars(?:\.mds)?\.yandex\.net|[\w-]+\.dzcdn\.net|[\w-]+\.mzstatic\.com|[\w-]+\.spotifycdn\.com|i\.scdn\.co|image\.spotifycdn\.com|[\w-]+\.yandex\.net)\//.test(url)
}
function artUrl(t){
 if(!t)return ''
 return [t.cover,artworkCache.get(artKey(t)),t.match?.cover].find(eligible)||''
}
function largeArtwork(url){
 if(!eligible(url)||!url.startsWith('https://'))return []
 const host=new URL(url).hostname
 const options=[]
 if(/\.yandex\.net$/.test(host)){
  for(const size of ['orig','1000x1000','600x600'])options.push(url.replace(/\/\d+x\d+(?=[/?#]|$)/,'/'+size))
 }else if(/\.dzcdn\.net$/.test(host)){
  options.push(url.replace(/\/\d+x\d+(?:-[^/?]+)?\.jpg/,'/1000x1000-000000-80-0-0.jpg'))
 }else if(/\.mzstatic\.com$/.test(host)){
  options.push(url.replace(/\/\d+x\d+bb\./,'/1200x1200bb.'))
 }else if(/\.sndcdn\.com$/.test(host)){
  for(const size of ['t1080x1080','t500x500'])options.push(url.replace(/-(?:large|t\d+x\d+|crop|small)\./,'-'+size+'.'))
 }else if(host==='i.ytimg.com'){
  options.push(url.replace(/\/(?:hq|mq|sd)?default\.jpg/,'/maxresdefault.jpg'))
 }else if(host==='i.scdn.co'){
  options.push(url.replace(/ab67616d0000(?:1e02|0488)/,'ab67616d0000b273'))
 }
 return [...new Set(options.filter(candidate=>candidate!==url&&eligible(candidate)))]
}
const largeResults=new Map()
async function sharpenCover(el){
 const src=el.getAttribute('src')
 if(!src||el.dataset.upgrading)return
 el.dataset.upgrading='true'
 const known=largeResults.get(src)
 for(const url of known?[known]:largeArtwork(src)){
  const img=new Image()
  img.referrerPolicy='no-referrer'
  img.src=url
  try{await img.decode()}catch{continue}
  if(!el.isConnected||el.getAttribute('src')!==src)return
  if(img.naturalWidth<Math.max(420,el.naturalWidth)||img.naturalHeight<Math.max(360,el.naturalHeight))continue
  if(largeResults.size>=60)largeResults.delete(largeResults.keys().next().value)
  largeResults.set(src,url)
  el.dataset.preview=src
  el.src=url
  return
 }
}
function trackArt(t,i,large=false){
 if(t?.discordOnly)return '<span class="art badge neutral">'+ic('disc-3')+'</span>'
 const url=artUrl(t)
 const data=(Number.isInteger(i)?' data-cover="'+i+'"':'')+(large?' data-large="true"':'')
 if(url)return '<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" class="art" '+data+' src="'+esc(url)+'">'
 return '<span class="art badge neutral"'+data+'>'+ic('disc-3')+'</span>'
}
function updateArt(i){
 if(i===id&&page==='home')refreshRibbon()
 const bg=document.querySelector('.atmosphere')
 if(bg&&i===id){
  const url=artUrl(tracks[i])
  if(typeof applyLyricsAurora==='function')applyLyricsAurora(url)
  else if(!url){bg.classList.add('noCover');bg.style.removeProperty('--cover-url')}
  else{bg.classList.remove('noCover');bg.style.setProperty('--cover-url','url('+JSON.stringify(url)+')')}
 }
 const t=tracks[i];if(!t)return
 document.querySelectorAll('[data-cover="'+i+'"]').forEach(el=>{
 if((el.dataset.preview||el.getAttribute('src'))===artUrl(t))return
 el.outerHTML=trackArt(t,i,!!el.dataset.large)
 })
}
function observeCover(el){
 if(el.matches('img[data-large]'))sharpenCover(el)
 if(el.matches('span[data-cover]'))artObserver.observe(el)
}
const artObserver=new IntersectionObserver(entries=>{
 for(const item of entries){
  if(!item.isIntersecting)continue
  artObserver.unobserve(item.target)
  const i=+item.target.dataset.cover,t=tracks[i]
  if(t&&!artUrl(t)&&!t.reading&&(!t.source?!state.disableFileCovers:true))waitingArt.set(i,true)
 }
 processArt()
},{rootMargin:'140px'})
new MutationObserver(changes=>{
 for(const change of changes){
  for(const node of change.addedNodes)if(node.nodeType===1){
   observeCover(node);node.querySelectorAll('span[data-cover],img[data-large]').forEach(observeCover)
  }
  for(const node of change.removedNodes)if(node.nodeType===1){
   artObserver.unobserve(node);node.querySelectorAll('span[data-cover]').forEach(el=>artObserver.unobserve(el))
  }
 }
}).observe(document.body,{subtree:true,childList:true})
document.addEventListener('error',e=>{
 const el=e.target
 if(el.tagName!=='IMG'||!el.hasAttribute('data-cover'))return
 const i=+el.dataset.cover,t=tracks[i]
 if(el.dataset.preview){
  largeResults.delete(el.dataset.preview)
  el.src=el.dataset.preview;delete el.dataset.preview;return
 }
 if(badImages.size>=400)badImages.delete(badImages.values().next().value)
 badImages.add(el.src);if(t){t.skipArt=new URL(el.src).hostname;updateArt(i)}
},true)
async function processArt(){
 while(waitingArt.size&&runningArt<4){
  const i=waitingArt.keys().next().value
  waitingArt.delete(i)
  const t=tracks[i]
  if(!t||artUrl(t)||!document.querySelector('[data-cover="'+i+'"]'))continue
  const hash=artKey(t)+'|'+(t.skipArt||'')
  if(requestedArt.has(hash))continue
  if(requestedArt.size>=800)requestedArt.delete(requestedArt.values().next().value)
  requestedArt.add(hash);runningArt++
  const params={q:t.name,artist:t.artist==='Локальный файл'?'':t.artist,key:t.key||'',skip:t.skipArt||''}
  callApi('cover',params).then(meta=>{
   if(!eligible(meta.cover))return
   if(!artUrl(t))t.cover=meta.cover
   if(meta.d&&!t.d)t.d=meta.d
   if(meta.access)t.access=meta.access
   if(t.key)artworkCache.set(artKey(t),meta.cover)
   while(artworkCache.size>400)artworkCache.delete(artworkCache.keys().next().value)
   updateArt(i)
   clearTimeout(artTimer);artTimer=setTimeout(()=>{
    try{localStorage.esllArtwork=JSON.stringify([...artworkCache].slice(-400))}catch{}
   },600)
  }).catch(()=>requestedArt.delete(hash)).finally(()=>{runningArt--;processArt()})
 }
}
async function persistLocalFile(f,tr,picture){
 if(location.hostname!=='127.0.0.1')return
 try{
  if(!tr.d){
   await new Promise(r=>setTimeout(r,400))
  }
  const meta={
   name:tr.name||'Трек',
   artist:tr.artist||'Локальный файл',
   album:tr.album||'',
   d:Math.max(0,Math.floor(Number(tr.d)||0)),
   mime:f.type||'audio/mpeg',
   fxKey:tr.fxKey||''
  }
  const res=await fetch('/api/offline/upload',{
   method:'POST',
   headers:{'Content-Type':f.type||'audio/mpeg','X-Track-Meta':encodeURIComponent(JSON.stringify(meta))},
   body:f
  })
  const data=await res.json().catch(()=>({}))
  if(!res.ok||!data.item?.id)return
  const it=data.item
  tr.key=it.key
  tr.offlineId=it.id
  tr.localSaved=true
  tr.url='/api/offline/file/'+it.id
  if(typeof offlineMap==='object'&&offlineMap?.set)offlineMap.set(it.key,it)
  if(picture?.data?.length&&/^image\/(jpeg|jpg|png|webp|gif)$/i.test(picture.format)){
   try{
    const cRes=await fetch('/api/offline/cover/'+encodeURIComponent(it.id),{
     method:'POST',
     headers:{'Content-Type':picture.format},
     body:new Uint8Array(picture.data)
    })
    if(cRes.ok){
     tr.cover='/api/offline/cover/'+it.id
     it.hasCover=true
    }
   }catch{}
  }
  if(typeof save==='function')save()
  if(typeof draw==='function')draw()
 }catch{}
}
function importFiles(files){
 for(const f of files){
  const url=URL.createObjectURL(f),a=new Audio(url),title=f.name.replace(/\.[^.]+$/,'')
  const parts=title.split(/\s+[-–—]\s+/)
  const tr={size:f.size,mime:f.type,fxKey:JSON.stringify([f.name,f.size,f.lastModified]),name:parts.length>1?parts.slice(1).join(' - '):title,artist:parts.length>1?parts[0]:'Локальный файл',url,d:0,reading:true}
  const i=tracks.push(tr)-1
  a.onloadedmetadata=()=>{if(Number.isFinite(a.duration)&&a.duration>0)tr.d=a.duration;draw()}
  const finish=tags=>{
   tr.name=tags?.title||tr.name;tr.artist=tags?.artist||tr.artist;tr.album=tags?.album
   const picture=tags?.picture
   if(picture?.data?.length&&/^image\/(jpeg|jpg|png|webp|gif)$/i.test(picture.format))tr.cover=URL.createObjectURL(new Blob([new Uint8Array(picture.data)],{type:picture.format}))
   tr.reading=false;draw();updateArt(i)
   persistLocalFile(f,tr,picture)
  }
  try{jsmediatags.read(f,{onSuccess:r=>finish(r.tags),onError:()=>finish()})}catch{finish()}
 }
 go('local')
}
