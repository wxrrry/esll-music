// Keep an immutable namespace for this window. A different login needs a clean player.
const windowOwner=typeof localStorage==='undefined'?'':localStorage.esllOwner||''
function libraryKey(key){
 return windowOwner&&windowOwner!==localStorage.esllFirstOwner?key+'.'+windowOwner:key
}
function activateOwner(user){
 const owner=String(user?.id||user?.sub||'')
 if(!owner)return true
 if(!localStorage.esllFirstOwner)localStorage.esllFirstOwner=owner
 if(windowOwner===owner||!windowOwner&&localStorage.esllFirstOwner===owner){
  localStorage.esllOwner=owner
  return true
 }
 esllIdPulled=false
 clearTimeout(esllIdSyncTimer)
 localStorage.esllOwner=owner
 location.reload()
 return false
}
let esllIdStatus={authenticated:false,pending:false,issuer:'https://id.esllstudio.ru',registerUrl:'https://id.esllstudio.ru/?mode=new',user:null,error:''}
let esllIdPollTimer=null
let esllIdSyncTimer=null
let esllIdSyncing=false
let esllIdLastSyncAt=0
let esllIdHydrating=false
let esllIdPulled=false
let esllIdCloudVersion=0
let esllIdLastFavCount=0

const SYNC_FIELDS=[
 'artistFeedback','playerView','quality','autoFade','follows','albums','blockedArtists','waveFeedback','homeOrder','pinSong','pinAlbum','homeMix','homeRelease','homeMood','homeAlbums','homeRecent','user','bio','fav','recent','lists','listMeta','remote','count','stats',
 'trackPresets','banner','discovery','tempoWave','dayWave','waveMode','waveMood','waveLang','waveActivity','reactiveWave','still',
 'accent','compact','crossfade','speed','preservesPitch','reverb','eq',
 'eqEnabled','eqGains','eqPreset','fxMode','waveHours','lessArtists','pan','mode8d','normalize','autoResume','audioOnly','noClips',
 'noAutoplay','wordsSize','boldWords','centerWords','manualScroll',
 'disableFileCovers','noHistory','noPlays','showPaused','trackSounds','fxShelf','disliked'
]

function isEsllIdReady(){
 return Boolean(esllIdStatus?.authenticated)
}

function esllAvatarUrl(){
 return esllIdStatus?.user?.avatarUrl||esllIdStatus?.user?.picture||esllIdStatus?.user?.avatar||(typeof accountData==='object'&&accountData?.profile?.avatarUrl)||''
}
function esllCoverUrl(){
 return esllIdStatus?.user?.coverUrl||esllIdStatus?.user?.cover_url||(typeof accountData==='object'&&accountData?.profile?.coverUrl)||''
}

// Device-only files have no playable counterpart on another device.
function remoteLibrary(snapshot){
 const index=new Map(),remote=[]
 for(const [i,t] of (snapshot.remote||[]).entries()){
  if(!t?.source||t.localSaved)continue
  index.set(i,remote.push(t)-1)
 }
 const pack=ids=>(ids||[]).filter(i=>index.has(i)).map(i=>index.get(i))
 return {...snapshot,remote,fav:pack(snapshot.fav),recent:pack(snapshot.recent),
  lists:(snapshot.lists||[]).filter(Array.isArray).map(([name,...ids])=>[name,...pack(ids)])}
}
function buildCloudSnapshot(){
 try{
  const saved=JSON.parse(localStorage[libraryKey('esll1')]||'{}')
  const out={}
  for(const k of SYNC_FIELDS){
   if(saved[k]!==undefined)out[k]=saved[k]
  }
  if(out.trackPresets)out.trackPresets=Object.fromEntries(Object.entries(out.trackPresets).filter(([key])=>key.startsWith('track:')))
  return Array.isArray(out.remote)?remoteLibrary(out):out
 }catch{
  return {}
 }
}

function hasLocalMusicData(){
 try{
  const s=JSON.parse(localStorage[libraryKey('esll1')]||'{}')
  return Boolean((s.fav&&s.fav.length)||(s.lists&&s.lists.length)||(s.recent&&s.recent.length)||s.waveMood||s.waveMode)
 }catch{
  return false
 }
}

function trackSyncKey(t){
 if(!t||typeof t!=='object')return ''
 if(t.key)return String(t.key)
 return String(t.source||'')+':'+String(t.name||'').trim().toLowerCase()+':'+String(t.artist||'').trim().toLowerCase()
}

function mergeCloudWithLocal(cloud,local){
 const cloudRemote=Array.isArray(cloud?.remote)?cloud.remote:[]
 const localRemote=Array.isArray(local?.remote)?local.remote:[]
 const mergedRemote=[]
 const keyToNew=new Map()
 const cloudMap=new Map()
 const localMap=new Map()
 let changed=false

 cloudRemote.forEach((t,i)=>{
  const k=trackSyncKey(t)
  if(k&&keyToNew.has(k)){cloudMap.set(i,keyToNew.get(k));return}
  const idx=mergedRemote.push(t)-1
  if(k)keyToNew.set(k,idx)
  cloudMap.set(i,idx)
 })
 localRemote.forEach((t,i)=>{
  if(!t||typeof t!=='object'||(!t.source&&!t.localSaved))return
  const k=trackSyncKey(t)
  if(k&&keyToNew.has(k)){localMap.set(i,keyToNew.get(k));return}
  const idx=mergedRemote.push(t)-1
  if(k)keyToNew.set(k,idx)
  localMap.set(i,idx)
  changed=true
 })

 const unionIds=(cArr,lArr,limit=0)=>{
  const out=[],seen=new Set()
  const add=(v,map)=>{
   if(!Number.isInteger(v)||!map.has(v))return false
   const ni=map.get(v)
   if(seen.has(ni))return false
   seen.add(ni);out.push(ni);return true
  }
  if(Array.isArray(cArr))for(const v of cArr)add(v,cloudMap)
  let addedFromLocal=false
  if(Array.isArray(lArr))for(const v of lArr){if(add(v,localMap))addedFromLocal=true}
  if(addedFromLocal)changed=true
  return limit>0?out.slice(0,limit):out
 }

 const fav=unionIds(cloud?.fav,local?.fav)
 const recent=unionIds(cloud?.recent,local?.recent,100)

 const listMap=new Map()
 const listOrder=[]
 const addList=(entry,map,isLocal)=>{
  if(!Array.isArray(entry)||!entry.length)return
  const name=String(entry[0]||'').trim()
  if(!name)return
  let rec=listMap.get(name)
  if(!rec){
   rec={name,ids:[],seen:new Set()}
   listMap.set(name,rec)
   listOrder.push(name)
   if(isLocal)changed=true
  }
  for(const rawIdx of entry.slice(1)){
   if(!Number.isInteger(rawIdx)||!map.has(rawIdx))continue
   const ni=map.get(rawIdx)
   if(!rec.seen.has(ni)){
    rec.seen.add(ni);rec.ids.push(ni)
    if(isLocal)changed=true
   }
  }
 }
 if(Array.isArray(cloud?.lists))for(const l of cloud.lists)addList(l,cloudMap,false)
 if(Array.isArray(local?.lists))for(const l of local.lists)addList(l,localMap,true)
 const lists=listOrder.map(name=>[name,...listMap.get(name).ids])

 return {
  state:{...cloud,remote:mergedRemote,fav,recent,lists},
  changed,
 }
}

function applyCloudSync(bundle,opts={}){
 if(!bundle)return false
 esllIdHydrating=true
 let mergedChanged=false
 try{
  if(bundle.user){
   esllIdStatus={...esllIdStatus,authenticated:true,user:bundle.user}
   if(typeof switchJournal==='function')switchJournal(esllIdStatus.user)
  }
  if(Number.isInteger(bundle.version)&&bundle.version>=0){
   esllIdCloudVersion=bundle.version
  }
  const rawCloud=bundle.state
  if(rawCloud&&typeof rawCloud==='object'&&Object.keys(rawCloud).length>0){
   let cloud=rawCloud
   // Settings-only responses have no table for resolving track indices.
   if(!Array.isArray(rawCloud.remote)){
    cloud={...rawCloud,remote:tracks.slice(),fav:state.fav,recent:state.recent,lists:state.lists}
   }
   if(opts.mergeLocal){
    const localSnap=buildCloudSnapshot()
    if(localSnap&&Object.keys(localSnap).length>0){
     const m=mergeCloudWithLocal(cloud,localSnap)
     cloud=m.state
     mergedChanged=m.changed
    }
   }
   if(Array.isArray(cloud.remote))cloud=remoteLibrary(cloud)
   const before=tracks.slice()
   const localFiles=before.filter(t=>!t.source)
   const localFavRefs=new Set((Array.isArray(state.fav)?state.fav:[]).map(i=>before[i]).filter(t=>t&&!t.source))
   const localRecentRefs=(Array.isArray(state.recent)?state.recent:[]).map(i=>before[i]).filter(t=>t&&!t.source)
   const localListRefs=new Map()
   if(Array.isArray(state.lists)){
    for(const l of state.lists){
     if(!Array.isArray(l)||!l.length)continue
     const refs=l.slice(1).map(i=>before[i]).filter(t=>t&&!t.source)
     if(refs.length)localListRefs.set(l[0],refs)
    }
   }
   tracks.length=0
   const remote=Array.isArray(cloud.remote)?cloud.remote:[]
   tracks.push(...remote)
   for(const lf of localFiles){
    if(!lf.key||!tracks.some(x=>x.key===lf.key))tracks.push(lf)
   }

   const byKey=new Map(tracks.map((t,i)=>[t.key,i]))
   const translate=i=>{
    const t=before[i]
    if(!t)return -1
    if(t.key&&byKey.has(t.key))return byKey.get(t.key)
    const n=tracks.indexOf(t)
    if(n>=0)return n
    const next=tracks.push(t)-1
    if(t.key)byKey.set(t.key,next)
    return next
   }
   if(typeof queue!=='undefined'){
    queue=queue.map(translate).filter(i=>i>=0)
    if(typeof id!=='undefined'&&id>=0){
     const old=id
     id=translate(old)
     if(typeof loadedAudio!=='undefined'&&loadedAudio===old)loadedAudio=id
     if(typeof sessionListen!=='undefined'&&sessionListen)sessionListen.id=id
    }
    if(typeof stationSeeds!=='undefined')stationSeeds=stationSeeds.map(translate).filter(i=>i>=0)
    if(typeof waveAnchor!=='undefined'&&waveAnchor>=0)waveAnchor=translate(waveAnchor)
    if(typeof waveIds!=='undefined')waveIds=waveIds.map(translate).filter(i=>i>=0)
   }
   const nextState={...state,version:2}
   for(const k of SYNC_FIELDS){
    if(cloud[k]!==undefined&&k!=='remote')nextState[k]=cloud[k]
   }
   if(bundle.user?.displayName&&!cloud.user)nextState.user=bundle.user.displayName
   if(bundle.profile?.bio!==undefined&&!cloud.bio)nextState.bio=bundle.profile.bio
   nextState.trackPresets={...state.trackPresets,...nextState.trackPresets}
   state=nextState
   const favBase=Array.isArray(state.fav)?state.fav.filter(i=>Number.isInteger(i)&&i>=0&&i<remote.length):[]
   const favSeen=new Set(favBase)
   for(const ref of localFavRefs){
    const idx=ref.key&&byKey.has(ref.key)?byKey.get(ref.key):tracks.indexOf(ref)
    if(idx>=0&&!favSeen.has(idx)){favSeen.add(idx);favBase.push(idx)}
   }
   state.fav=favBase
   const recentBase=Array.isArray(state.recent)?state.recent.filter(i=>Number.isInteger(i)&&i>=0&&i<remote.length):[]
   const recentSeen=new Set(recentBase)
   for(const ref of localRecentRefs){
    const idx=ref.key&&byKey.has(ref.key)?byKey.get(ref.key):tracks.indexOf(ref)
    if(idx>=0&&!recentSeen.has(idx)){recentSeen.add(idx);recentBase.push(idx)}
   }
   state.recent=recentBase.slice(0,100)
   state.lists=Array.isArray(state.lists)?state.lists.map(l=>{
    const ids=l.slice(1).filter(i=>Number.isInteger(i)&&i>=0&&i<remote.length)
    const seen=new Set(ids)
    for(const ref of localListRefs.get(l[0])||[]){
     const idx=ref.key&&byKey.has(ref.key)?byKey.get(ref.key):tracks.indexOf(ref)
     if(idx>=0&&!seen.has(idx)){seen.add(idx);ids.push(idx)}
    }
    return [l[0],...ids]
   }):[]
   for(const [name,refs] of localListRefs)if(!state.lists.some(l=>l[0]===name)){
    state.lists.push([name,...refs.map(t=>tracks.indexOf(t)).filter(i=>i>=0)])
   }
   if(typeof collectionIds!=='undefined')collectionIds=collectionIds.map(translate).filter(i=>i>=0)
   if(typeof originalOrder!=='undefined'&&Array.isArray(originalOrder))originalOrder=originalOrder.map(translate).filter(i=>i>=0)
   esllIdLastFavCount=Array.isArray(cloud.fav)?cloud.fav.length:state.fav.filter(i=>i<remote.length).length
   try{
    if(typeof persistLibrary==='function')persistLibrary()
    else localStorage[libraryKey('esll1')]=JSON.stringify({...state,remote,fav:state.fav.filter(i=>i<remote.length),recent:state.recent.filter(i=>i<remote.length),lists:state.lists.map(l=>[l[0],...l.slice(1).filter(i=>i<remote.length)])})
   }catch{}
   if(typeof applyAppearance==='function')applyAppearance()
   if(typeof applyEq==='function'&&!audio.paused)applyEq()
   esllIdLastSyncAt=bundle.updatedAt?new Date(bundle.updatedAt).getTime():Date.now()
  }else if(bundle.user?.displayName){
   state.user=bundle.user.displayName
   if(bundle.profile?.bio)state.bio=bundle.profile.bio
   try{localStorage[libraryKey('esll1')]=JSON.stringify({...JSON.parse(localStorage[libraryKey('esll1')]||'{}'),user:state.user,bio:state.bio||''})}catch{}
  }

  if(bundle.profile){
   accountData={profile:bundle.profile,links:bundle.links||[]}
   if(typeof publishMyProfileCard==='function')publishMyProfileCard(true)
  }
  if(typeof draw==='function')draw()
  if(typeof loadWave==='function')loadWave(true)
  return mergedChanged
 }finally{
  esllIdHydrating=false
 }
}

function scheduleEsllSync(immediate=false){
 if(esllIdHydrating||!isEsllIdReady()||!esllIdPulled)return
 clearTimeout(esllIdSyncTimer)
 if(immediate){pushEsllSync();return}
 esllIdSyncTimer=setTimeout(()=>pushEsllSync(),2500)
}

async function verifyEsllAuthAfter401(){
 try{
  const sr=await fetch('/api/esll-id/status',{cache:'no-store'})
  if(!sr.ok)return false
  const st=await sr.json()
  if(st.authenticated){
   if(!activateOwner(st.user))return true
   esllIdStatus=st
   if(typeof switchJournal==='function')switchJournal(esllIdStatus.user)
   return false
  }
  esllIdStatus={...esllIdStatus,authenticated:false,user:null}
  if(typeof switchJournal==='function')switchJournal(esllIdStatus.user)
  renderEsllAuthGate()
  return true
 }catch{
  return false
 }
}

async function pushEsllSync(keepalive=false,retried=false){
 if(!isEsllIdReady()||!esllIdPulled||esllIdSyncing)return
 if(localStorage.esllOwner&&String(esllIdStatus.user?.id||esllIdStatus.user?.sub||'')!==localStorage.esllOwner)return
 esllIdSyncing=true
 let retryConflict=null
 try{
  const snapshot=buildCloudSnapshot()
  const nextFavCount=Array.isArray(snapshot.fav)?snapshot.fav.length:0
  const allowShrink=esllIdLastFavCount>0&&nextFavCount<esllIdLastFavCount&&(esllIdLastFavCount-nextFavCount)<=3
  const r=await fetch('/api/esll-id/sync',{
   method:'POST',
   headers:{'Content-Type':'application/json'},
   body:JSON.stringify({state:snapshot,baseVersion:esllIdCloudVersion,allowShrink}),
   keepalive,
  })
  if(r.status===401){
   await verifyEsllAuthAfter401()
   return
  }
  const data=await r.json().catch(()=>({}))
  if(r.status===409&&!retried&&!keepalive&&data?.state){
   retryConflict=data
   return
  }
  if(r.ok&&data.ok){
   if(Number.isInteger(data.version)&&data.version>=0)esllIdCloudVersion=data.version
   esllIdLastFavCount=nextFavCount
   esllIdLastSyncAt=data.saved||Date.now()
   if(accountData?.profile)accountData.profile.saved=esllIdLastSyncAt
   if(page==='settings'&&typeof draw==='function')draw()
  }
 }catch{}finally{
  esllIdSyncing=false
 }
 if(retryConflict){
  applyCloudSync({state:retryConflict.state,version:retryConflict.version},{mergeLocal:true})
  await pushEsllSync(false,true)
 }
}

async function pullEsllSync(){
 if(!activateOwner(esllIdStatus.user))return
 if(typeof restoreDevice==='function')restoreDevice()
 const r=await fetch('/api/esll-id/sync',{cache:'no-store'})
 if(r.status===401){
  await verifyEsllAuthAfter401()
  return null
 }
 if(!r.ok)throw Error('Не удалось загрузить профиль из ESLL ID')
 const bundle=await r.json()
 if(!activateOwner(bundle.user))return
 const firstPull=!esllIdPulled
 const mergedChanged=applyCloudSync(bundle,{mergeLocal:firstPull&&hasLocalMusicData()})
 esllIdPulled=true
 if(mergedChanged||((!bundle.state||!Object.keys(bundle.state).length)&&hasLocalMusicData())){
  await pushEsllSync()
 }
 return bundle
}

async function manualEsllSync(){
 try{
  if(typeof notice==='function')notice('Синхронизация с ESLL ID…')
  await pushEsllSync()
  await pullEsllSync()
  if(typeof publishMyProfileCard==='function')publishMyProfileCard(true)
  if(typeof notice==='function')notice('Профиль, треки и волна синхронизированы')
 }catch(e){
  if(typeof notice==='function')notice(e.message||'Ошибка синхронизации')
 }
}

function ensureAuthGateEl(){
 let el=document.getElementById('esllAuthGate')
 if(!el){
  el=document.createElement('div')
  el.id='esllAuthGate'
  el.hidden=true
  document.body.appendChild(el)
 }
 return el
}

function renderEsllAuthGate(message='',busy=false){
 const el=ensureAuthGateEl()
 const tgReady=typeof isTelegramApp==='function'&&isTelegramApp()&&Boolean(window.telegramUser)
 if(isEsllIdReady()||tgReady){
  el.hidden=true
  document.body.classList.remove('authLocked')
  return
 }
 const regUrl=esllIdStatus?.registerUrl||'https://id.esllstudio.ru/?mode=new'
 const statusText=message||esllIdStatus?.error||(esllIdStatus?.pending?'Завершите вход в открывшемся окне браузера…':'')
 el.hidden=false
 document.body.classList.add('authLocked')
 el.innerHTML=`
  <div class="authGateCard">
    <div class="authGateMark">esll <em>//</em> music</div>
    <span class="authGateBadge">● ESLL ID</span>
    <h1>Единый вход в музыку</h1>
    <p>Войдите через ESLL ID, чтобы ваши лайки, плейлисты, друзья и параметры «Моей волны» автоматически сохранялись и применялись на всех устройствах.</p>
    <div class="authGateActions">
      <button type="button" class="cta authGatePrimary" id="esllLoginBtn" ${busy?'disabled':''}>${busy?'Открываем браузер…':'Войти через ESLL ID'}</button>
      <a class="authGateSecondary" id="esllRegisterBtn" href="${esc(regUrl)}" target="_blank" rel="noopener noreferrer">Создать аккаунт</a>
    </div>
    ${statusText?`<div class="authGateStatus${esllIdStatus?.error&&!message?' err':''}" role="status">${esc(statusText)}</div>`:''}
    <small class="authGateNote">Если аккаунта ещё нет, нажмите «Создать аккаунт» — откроется сайт id.esllstudio.ru.</small>
  </div>
 `
 el.querySelector('#esllLoginBtn').onclick=startEsllLogin
 el.querySelector('#esllRegisterBtn').onclick=e=>{
  e.preventDefault()
  openEsllRegister()
 }
}

async function startEsllLogin(){
 renderEsllAuthGate('Открываем окно входа ESLL ID…',true)
 try{
  const r=await fetch('/api/esll-id/start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
  const data=await r.json().catch(()=>({}))
  if(!r.ok)throw Error(data.error||'Не удалось начать вход через ESLL ID')
  if(!data.opened&&data.authUrl){
   if(typeof isTelegramApp==='function'&&isTelegramApp()&&window.Telegram?.WebApp?.openLink){
    window.Telegram.WebApp.openLink(data.authUrl)
   }else if(typeof isWebMode==='function'&&isWebMode()){
    window.location.assign(data.authUrl)
    return
   }else{
    window.open(data.authUrl,'_blank','noopener')
   }
  }
  esllIdStatus={...esllIdStatus,pending:true,error:''}
  renderEsllAuthGate('Завершите вход в открывшемся окне браузера…',false)
  startEsllPoll()
 }catch(e){
  esllIdStatus={...esllIdStatus,pending:false,error:e.message}
  renderEsllAuthGate('',false)
 }
}

function navigateEsllExternal(targetUrl){
 if(typeof isTelegramApp==='function'&&isTelegramApp()&&window.Telegram?.WebApp?.openLink){
  window.Telegram.WebApp.openLink(targetUrl)
 }else if(typeof isWebMode==='function'&&isWebMode()){
  window.location.assign(targetUrl)
 }else{
  window.open(targetUrl,'_blank','noopener')
 }
}

async function openEsllRegister(){
 const fallback='https://id.esllstudio.ru/?mode=new'
 try{
  const r=await fetch('/api/esll-id/open-register',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
  const data=await r.json().catch(()=>({}))
  if(!data.opened)navigateEsllExternal(data.url||fallback)
 }catch{
  navigateEsllExternal(fallback)
 }
}

async function openEsllAccount(){
 const fallback=esllIdStatus?.issuer||'https://id.esllstudio.ru'
 try{
  const r=await fetch('/api/esll-id/open-account',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
  const data=await r.json().catch(()=>({}))
  if(!data.opened)navigateEsllExternal(data.url||fallback)
 }catch{
  navigateEsllExternal(fallback)
 }
}

function startEsllPoll(){
 clearInterval(esllIdPollTimer)
 esllIdPollTimer=setInterval(async()=>{
  try{
   const r=await fetch('/api/esll-id/status',{cache:'no-store'})
   if(!r.ok)return
   const st=await r.json()
   esllIdStatus=st
   if(typeof switchJournal==='function')switchJournal(esllIdStatus.user)
   if(st.authenticated){
    clearInterval(esllIdPollTimer)
    esllIdPollTimer=null
    renderEsllAuthGate()
    await pullEsllSync()
    if(typeof discordInit==='function')discordInit()
    if(typeof notice==='function')notice('Вход выполнен · профиль загружен из ESLL ID')
   }else if(st.error){
    renderEsllAuthGate('',false)
   }
  }catch{}
 },1500)
}

async function logoutEsllId(){
 if(typeof endConnect==='function')endConnect(true)
 if(typeof partyState!=='undefined'&&partyState)await leaveParty()
 if(typeof isPlaying==='function'&&isPlaying()&&!(typeof discordRemoteActive==='function'&&discordRemoteActive()))toggle()
 if(typeof discordAfterLogout==='function')discordAfterLogout()
 if(typeof pop!=='undefined'&&pop.open)pop.close()
 try{
  if(isEsllIdReady())await pushEsllSync()
  await fetch('/api/esll-id/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
 }catch{}
 clearTimeout(esllIdSyncTimer)
 clearInterval(esllIdPollTimer)
 esllIdPulled=false
 esllIdCloudVersion=0
 esllIdLastFavCount=0
 esllIdStatus={...esllIdStatus,authenticated:false,pending:false,user:null,error:''}
 if(typeof switchJournal==='function')switchJournal(esllIdStatus.user)
 accountData=null
 renderEsllAuthGate()
}

function telegramOwner(){
 return window.telegramUser?.id?{id:'tg-'+window.telegramUser.id}:null
}
async function initEsllId(){
 try{
  const r=await fetch('/api/esll-id/status',{cache:'no-store'})
  if(!r.ok)return
  esllIdStatus=await r.json()
  const owner=esllIdStatus.user||telegramOwner()
  if(!activateOwner(owner))return
  if(typeof switchJournal==='function')switchJournal(owner)
  if(owner&&typeof restoreDevice==='function')restoreDevice()
  if(esllIdStatus.authenticated){
   renderEsllAuthGate()
   await pullEsllSync()
   if(typeof discordInit==='function')discordInit()
  }else{
   renderEsllAuthGate()
   if(esllIdStatus.pending)startEsllPoll()
  }
 }catch{
  renderEsllAuthGate('Не удалось проверить статус ESLL ID. Убедитесь, что приложение запущено.',false)
 }
}

window.addEventListener('visibilitychange',()=>{if(document.hidden&&isEsllIdReady())pushEsllSync(true)})
window.addEventListener('beforeunload',()=>{if(isEsllIdReady())pushEsllSync(true)})
