let esllIdStatus={authenticated:false,pending:false,issuer:'https://id.esllstudio.ru',registerUrl:'https://id.esllstudio.ru/?mode=new',user:null,error:''}
let esllIdPollTimer=null
let esllIdSyncTimer=null
let esllIdSyncing=false
let esllIdLastSyncAt=0
let esllIdHydrating=false

const SYNC_FIELDS=[
 'user','bio','fav','recent','lists','listMeta','remote','count','stats',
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

function buildCloudSnapshot(){
 try{
  const saved=JSON.parse(localStorage.esll1||'{}')
  const out={}
  for(const k of SYNC_FIELDS){
   if(saved[k]!==undefined)out[k]=saved[k]
  }
  if(out.trackPresets)out.trackPresets=Object.fromEntries(Object.entries(out.trackPresets).filter(([key])=>key.startsWith('track:')))
  return out
 }catch{
  return {}
 }
}

function hasLocalMusicData(){
 try{
  const s=JSON.parse(localStorage.esll1||'{}')
  return Boolean((s.fav&&s.fav.length)||(s.lists&&s.lists.length)||(s.recent&&s.recent.length)||s.waveMood||s.waveMode)
 }catch{
  return false
 }
}

function applyCloudSync(bundle){
 if(!bundle)return
 esllIdHydrating=true
 try{
  if(bundle.user){
   esllIdStatus={...esllIdStatus,authenticated:true,user:bundle.user}
  }
  const cloud=bundle.state
  if(cloud&&typeof cloud==='object'&&Object.keys(cloud).length>0){
   const before=tracks.slice()
   const localFiles=before.filter(t=>!t.source)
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
   state.fav=Array.isArray(state.fav)?state.fav.filter(i=>Number.isInteger(i)&&i>=0&&i<remote.length):[]
   state.recent=Array.isArray(state.recent)?state.recent.filter(i=>Number.isInteger(i)&&i>=0&&i<remote.length):[]
   state.lists=Array.isArray(state.lists)?state.lists.map(l=>[l[0],...l.slice(1).filter(i=>Number.isInteger(i)&&i>=0&&i<remote.length)]):[]
   try{
    localStorage.esll1=JSON.stringify({...state,remote})
   }catch{}
   if(typeof applyAppearance==='function')applyAppearance()
   if(typeof applyEq==='function'&&!audio.paused)applyEq()
   esllIdLastSyncAt=bundle.updatedAt?new Date(bundle.updatedAt).getTime():Date.now()
  }else if(bundle.user?.displayName){
   state.user=bundle.user.displayName
   if(bundle.profile?.bio)state.bio=bundle.profile.bio
   try{localStorage.esll1=JSON.stringify({...JSON.parse(localStorage.esll1||'{}'),user:state.user,bio:state.bio||''})}catch{}
  }

  if(bundle.profile){
   accountData={profile:bundle.profile,links:bundle.links||[]}
   if(typeof publishMyProfileCard==='function')publishMyProfileCard(true)
  }
  if(typeof draw==='function')draw()
  if(typeof loadWave==='function')loadWave(true)
 }finally{
  esllIdHydrating=false
 }
}

function scheduleEsllSync(immediate=false){
 if(esllIdHydrating||!isEsllIdReady())return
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
   esllIdStatus=st
   return false
  }
  esllIdStatus={...esllIdStatus,authenticated:false,user:null}
  renderEsllAuthGate()
  return true
 }catch{
  return false
 }
}

async function pushEsllSync(keepalive=false){
 if(!isEsllIdReady()||esllIdSyncing)return
 esllIdSyncing=true
 try{
  const snapshot=buildCloudSnapshot()
  const r=await fetch('/api/esll-id/sync',{
   method:'POST',
   headers:{'Content-Type':'application/json'},
   body:JSON.stringify({state:snapshot}),
   keepalive,
  })
  if(r.status===401){
   await verifyEsllAuthAfter401()
   return
  }
  const data=await r.json().catch(()=>({}))
  if(r.ok&&data.ok){
   esllIdLastSyncAt=data.saved||Date.now()
   if(accountData?.profile)accountData.profile.saved=esllIdLastSyncAt
   if(page==='settings'&&typeof draw==='function')draw()
  }
 }catch{}finally{
  esllIdSyncing=false
 }
}

async function pullEsllSync(){
 const r=await fetch('/api/esll-id/sync',{cache:'no-store'})
 if(r.status===401){
  await verifyEsllAuthAfter401()
  return null
 }
 if(!r.ok)throw Error('Не удалось загрузить профиль из ESLL ID')
 const bundle=await r.json()
 applyCloudSync(bundle)
 if((!bundle.state||!Object.keys(bundle.state).length)&&hasLocalMusicData()){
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
   if(st.authenticated){
    clearInterval(esllIdPollTimer)
    esllIdPollTimer=null
    renderEsllAuthGate()
    await pullEsllSync()
    if(typeof notice==='function')notice('Вход выполнен · профиль загружен из ESLL ID')
   }else if(st.error){
    renderEsllAuthGate('',false)
   }
  }catch{}
 },1500)
}

async function logoutEsllId(){
 try{
  if(isEsllIdReady())await pushEsllSync()
  await fetch('/api/esll-id/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
 }catch{}
 clearTimeout(esllIdSyncTimer)
 clearInterval(esllIdPollTimer)
 esllIdStatus={...esllIdStatus,authenticated:false,pending:false,user:null,error:''}
 accountData=null
 renderEsllAuthGate()
}

async function initEsllId(){
 try{
  const r=await fetch('/api/esll-id/status',{cache:'no-store'})
  if(!r.ok)return
  esllIdStatus=await r.json()
  if(esllIdStatus.authenticated){
   renderEsllAuthGate()
   await pullEsllSync()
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
