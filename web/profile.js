const onDevice=location.hostname==='127.0.0.1'&&!(typeof document!=='undefined'&&document.documentElement?.hasAttribute?.('data-web'))
async function profileApi(payload,restore=false){
 if(typeof isEsllIdReady==='function'&&isEsllIdReady()){
  const on401=async()=>{
   const lost=typeof verifyEsllAuthAfter401==='function'?await verifyEsllAuthAfter401():true
   throw Error(lost?'Сессия ESLL ID завершена':'Не удалось подтвердить сессию ESLL ID. Повторите попытку.')
  }
  if(!payload){
   const r=await fetch('/api/esll-id/sync',{cache:'no-store'})
   if(r.status===401)await on401()
   const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'Ошибка ESLL ID')
   if(restore)return {snapshot:JSON.stringify(data.state||{})}
   return data
  }
  if(payload.action==='register'){
   const r=await fetch('/api/esll-id/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({displayName:payload.name})})
   if(r.status===401)await on401()
   const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'Ошибка обновления профиля')
   return data
  }
  if(['invite','accept','remove'].includes(payload.action)){
   const r=await fetch('/api/esll-id/friends',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:payload.action,code:payload.code})})
   if(r.status===401)await on401()
   const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'Ошибка работы с друзьями')
   return data
  }
  if(payload.action==='backup'){
   const parsed=JSON.parse(payload.snapshot||'{}')
   const r=await fetch('/api/esll-id/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:{...buildCloudSnapshot(),...parsed}})})
   if(r.status===401)await on401()
   const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'Ошибка сохранения в ESLL ID')
   return data
  }
 }
 const headers={'Content-Type':'application/json'}
 if(onDevice){localStorage.deviceProfile||=crypto.randomUUID();headers['X-Local-Profile']=localStorage.deviceProfile}
 const r=await fetch('/api/account'+(restore?'?restore=1':profilePane==='friends'&&page==='profile'?'?friends=1':''),{method:payload?'POST':'GET',headers,body:payload?JSON.stringify(payload):undefined})
 if(!r.headers.get('content-type')?.includes('json'))throw Error('Сервис профилей недоступен')
 const data=await r.json();if(!r.ok)throw Error(data.error||'Ошибка сервера')
 return data
}
let accountData=null,accountBusy=false,profilePane='library',settingsPane='look',accountProblem='',autostartInfo={supported:false,enabled:false}
async function loadAutostart(){
 if(typeof isWebMode==='function'&&isWebMode())return
 try{
  const r=await fetch('/api/autostart',{cache:'no-store'})
  if(r.headers.get('content-type')?.includes('json')){autostartInfo=await r.json();if(page==='settings')draw()}
 }catch{}
}
async function toggleAutostart(){
 try{
  const r=await fetch('/api/autostart',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:!autostartInfo.enabled})})
  autostartInfo=await r.json();draw()
  notice(autostartInfo.enabled?'Автозапуск с Windows включён':'Автозапуск с Windows выключен')
 }catch{notice('Не удалось изменить автозапуск')}
}
function renderStatsBlock(){
 const st=state.stats||{seconds:0,artists:{},tracks:{},genres:{}}
 const secs=st.seconds||0
 const hours=Math.floor(secs/3600),mins=Math.floor((secs%3600)/60)
 const timeLabel=hours?hours+' ч '+mins+' мин':mins+' мин'
 const topArtists=Object.entries(st.artists||{}).sort((a,b)=>b[1]-a[1]).slice(0,5)
 const topTracks=Object.entries(st.tracks||{}).sort((a,b)=>b[1]-a[1]).slice(0,5)
 const topGenres=Object.entries(st.genres||{}).sort((a,b)=>b[1]-a[1]).slice(0,5)
 const maxA=topArtists[0]?.[1]||1
 const maxG=topGenres[0]?.[1]||1
 return '<div class="statsSummary"><div class="statBox"><b>'+timeLabel+'</b><small>Время прослушивания</small></div><div class="statBox"><b>'+(state.count??state.recent.length)+'</b><small>Прослушиваний</small></div><div class="statBox"><b>'+Object.keys(st.artists||{}).length+'</b><small>Исполнителей</small></div></div>'
  +(topArtists.length?'<div class="title"><h2>Топ <em>исполнителей</em></h2></div><div class="statBars">'+topArtists.map(([n,c])=>'<div class="statBar"><span><b>'+esc(n)+'</b><small>'+c+'</small></span><i style="width:'+Math.round(c/maxA*100)+'%"></i></div>').join('')+'</div>':'<p style="color:var(--sub)">Послушайте несколько треков, чтобы увидеть вашу статистику.</p>')
  +(topTracks.length?'<div class="title"><h2>Топ <em>треков</em></h2></div><div class="statBars">'+topTracks.map(([n,c])=>'<div class="statBar"><span><b>'+esc(n)+'</b><small>'+c+'</small></span></div>').join('')+'</div>':'')
  +(topGenres.length?'<div class="title"><h2>Любимые <em>жанры</em></h2></div><div class="statBars">'+topGenres.map(([n,c])=>'<div class="statBar"><span><b>'+esc(n)+'</b><small>'+c+'</small></span><i style="width:'+Math.round(c/maxG*100)+'%"></i></div>').join('')+'</div>':'')
}
function resolveEsllAsset(url){
 const raw=String(url||'').trim()
 if(!raw)return ''
 const base=(typeof esllIdStatus==='object'&&esllIdStatus?.issuer?esllIdStatus.issuer:'https://id.esllstudio.ru').replace(/\/+$/,'')
 if(raw.startsWith('data:image/'))return raw
 let full=''
 if(raw.startsWith('/'))full=base+raw
 else if(/^https?:\/\//i.test(raw))full=raw
 else return ''
 if(full.startsWith(base+'/'))return '/api/esll-id/avatar?url='+encodeURIComponent(full)
 return full
}
const portrait=()=>{
 const initial=esc((state.user||'А').trim().slice(0,1).toUpperCase())
 const remoteEsll=(typeof isEsllIdReady==='function'&&isEsllIdReady()&&typeof esllAvatarUrl==='function')?resolveEsllAsset(esllAvatarUrl()):''
 if(remoteEsll)return initial+'<img alt="" referrerpolicy="no-referrer" src="'+esc(remoteEsll)+'" onerror="this.remove()">'
 if(localStorage.esllPortrait?.startsWith('data:image/'))return initial+'<img alt="" src="'+esc(localStorage.esllPortrait)+'" onerror="this.remove()">'
 if(typeof window!=='undefined'&&window.telegramUser?.photo_url)return initial+'<img alt="" referrerpolicy="no-referrer" src="'+esc(window.telegramUser.photo_url)+'" onerror="this.remove()">'
 return initial
}
function renderAvatar(){document.querySelectorAll('.avatar').forEach(el=>el.innerHTML=portrait())}
let lastCardPublishAt=0
const REMOTE_TRACK_KEY_RE=/^(sc|yt|ya|sp|au|dz|ap):/
function isHttpUrl(u){return /^https?:\/\//i.test(String(u||'').trim())}
function toPublicTrack(t){
 if(!t||!t.name||!REMOTE_TRACK_KEY_RE.test(String(t.key||'')))return null
 return {
  key:String(t.key).slice(0,160),
  source:String(t.source||t.key.split(':')[0]||'').slice(0,16),
  name:String(t.name).slice(0,120),
  artist:String(t.artist||'').slice(0,120),
  cover:isHttpUrl(t.cover)?String(t.cover).slice(0,512):'',
  d:Math.max(0,Math.floor(Number(t.d)||0))
 }
}
function buildPublicProfileCard(){
 const st=state.stats||{seconds:0,artists:{},tracks:{},genres:{}}
 const remoteTracks=tracks.filter(t=>t?.name&&REMOTE_TRACK_KEY_RE.test(String(t.key||'')))
 const cur=(typeof isPlaying==='function'&&isPlaying()&&typeof id==='number'&&id>=0)?toPublicTrack(tracks[id]):null
 const topTracks=Object.entries(st.tracks||{}).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([label,count])=>{
  const sep=label.indexOf(' — ')
  const artist=sep>0?label.slice(0,sep):''
  const name=sep>0?label.slice(sep+3):label
  const match=remoteTracks.find(t=>((t.artist+' — '+t.name).slice(0,96)===label)||(t.name===name&&(!artist||t.artist===artist)))
  return {
   key:match?.key||'',
   source:match?.source||'',
   name:String(name||'').slice(0,120),
   artist:String(artist||'').slice(0,120),
   cover:isHttpUrl(match?.cover)?String(match.cover).slice(0,512):'',
   d:Math.max(0,Math.floor(Number(match?.d)||0)),
   count:Math.max(0,Math.floor(Number(count)||0))
  }
 }).filter(x=>x.name)
 const topArtists=Object.entries(st.artists||{}).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([name,count])=>{
  const match=remoteTracks.find(t=>t.artist===name&&isHttpUrl(t.cover))
  return {name:String(name||'').slice(0,80),count:Math.max(0,Math.floor(Number(count)||0)),image:match?String(match.cover).slice(0,512):''}
 }).filter(x=>x.name)
 const favTracks=(state.fav||[]).map(i=>toPublicTrack(tracks[i])).filter(Boolean).slice(0,10)
 const playlists=(state.lists||[]).slice(0,6).map(([name,first,...rest])=>{
  const t=first!==undefined?tracks[first]:null
  const preview=state.shareListening?[first,...rest].map(i=>toPublicTrack(tracks[i])).filter(Boolean).slice(0,10).map(t=>({...t,cover:''})):[]
  return {tracks:preview,name:String(name||'').slice(0,80),count:first===undefined?0:rest.length+1,cover:isHttpUrl(t?.cover)?String(t.cover).slice(0,512):''}
 }).filter(x=>x.name)
 const rawAvatar=typeof esllAvatarUrl==='function'?esllAvatarUrl():''
 const rawCover=typeof esllCoverUrl==='function'?esllCoverUrl():''
 return {
  name:String(state.user||'').slice(0,32),
  bio:String(state.bio||'').slice(0,180),
  avatarUrl:/^(https?:\/\/|\/)/i.test(String(rawAvatar||'').trim())?String(rawAvatar).trim().slice(0,512):'',
  coverUrl:/^(https?:\/\/|\/)/i.test(String(rawCover||'').trim())?String(rawCover).trim().slice(0,512):'',
  onlineUntil:state.onlineStatus?Date.now()+180000:0,
  banner:state.banner,
  waveMood:String(state.waveMood||'').slice(0,40),
  updatedAt:Date.now(),
  recentTracks:state.shareListening?(state.recent||[]).map(i=>toPublicTrack(tracks[i])).filter(Boolean).slice(0,8):[],
  nowPlaying:cur,
  stats:{
   seconds:Math.max(0,Math.floor(Number(st.seconds)||0)),
   listens:Math.max(0,Math.floor(Number(state.count??state.recent?.length??0)||0)),
   favCount:(state.fav||[]).length,
   listsCount:(state.lists||[]).length,
   artistsCount:Object.keys(st.artists||{}).length
  },
  topTracks,
  topArtists,
  favTracks,
  playlists
 }
}
function publishMyProfileCard(force=false){
 const code=String(accountData?.profile?.code||'').trim().toLowerCase()
 if(!/^[a-f0-9]{12}$/.test(code))return
 if(!force&&Date.now()-lastCardPublishAt<30000)return
 lastCardPublishAt=Date.now()
 fetch('/api/friend/card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,card:buildPublicProfileCard()})}).catch(()=>{})
}
setInterval(()=>{if(typeof isPlaying==='function'&&isPlaying())publishMyProfileCard(false)},180000)
async function getAccount(){
 accountBusy=true;accountProblem=''
 try{accountData=await profileApi();if(accountData.profile?.name){state.user=accountData.profile.name;save()}publishMyProfileCard(false)}
 catch(e){accountProblem=e.message}
 accountBusy=false;if(['profile','settings'].includes(page))draw()
}
function profile(){profilePane='library';go('profile');getAccount()}
function switchProfile(key){profilePane=key;draw();if(key==='friends')refreshFriends()}
let checkingFriends=false,seenIncomingCodes=null
function incomingFriendRequests(){
 const myCode=accountData?.profile?.code
 if(!myCode)return []
 return (accountData?.links||[]).filter(x=>!x.accepted&&x.sender!==myCode)
}
function contactAvatar(contact){
 const obj=contact&&typeof contact==='object'?contact:{name:contact}
 const initial=(String(obj.name||'Д').trim().slice(0,1)||'Д').toUpperCase()
 const src=resolveEsllAsset(obj.avatarUrl||obj.avatar||obj.picture||obj.photoUrl||obj.image||'')
 const img=src?'<img loading="lazy" referrerpolicy="no-referrer" alt="" src="'+esc(src)+'" onerror="this.remove()">':''
 return '<span class="contactAvatar">'+esc(initial)+img+'</span>'
}
async function inviteFriendToJam(friendName='друга'){
 let code=(typeof partyState==='object'&&partyState?.code)||''
 if(!code&&typeof createParty==='function'){
  await createParty()
  code=(typeof partyState==='object'&&partyState?.code)||''
 }
 if(!code)return notice('Не удалось создать Jam-комнату')
 const link=typeof buildPartyShareLink==='function'?buildPartyShareLink(code):('esllmusic://party/'+code)
 try{await navigator.clipboard.writeText(link);notice('Ссылка на Jam '+code+' скопирована для '+friendName)}
 catch{notice('Jam '+code+': '+link)}
}
async function refreshFriends(background=false){
 if(checkingFriends||document.hidden||accountBusy)return
 const onFriends=page==='profile'&&profilePane==='friends'
 const readyEsll=typeof isEsllIdReady==='function'&&isEsllIdReady()
 if(background){if(!readyEsll)return}
 else if(!onFriends)return
 checkingFriends=true
 try{
  const fresh=await profileApi()
  if(accountBusy)return
  if(!background&&(page!=='profile'||profilePane!=='friends'))return
  if(JSON.stringify(fresh)===JSON.stringify(accountData))return
  const prevCodes=seenIncomingCodes
  const nextIncoming=(fresh?.links||[]).filter(x=>!x.accepted&&x.sender!==fresh?.profile?.code)
  seenIncomingCodes=new Set(nextIncoming.map(x=>x.code))
  const draft=document.getElementById('friendCode')
  const value=draft?.value,focused=draft&&document.activeElement===draft
  accountData=fresh
  if(prevCodes&&background){
   const added=nextIncoming.find(x=>!prevCodes.has(x.code))
   if(added&&typeof notice==='function')notice('Новая заявка в друзья: '+added.name)
  }
  draw()
  const input=document.getElementById('friendCode')
  if(value&&input)input.value=value
  if(focused)input?.focus()
 }catch(e){if(!background&&!accountProblem){accountProblem=e.message;notice(e.message)}}
 finally{checkingFriends=false}
}
setInterval(()=>refreshFriends(page!=='profile'||profilePane!=='friends'),30000)
let activeFriend=null,friendLoading=false,friendRequest=0,friendSection='overview'
function showFriendSection(key){
 friendSection=key
 draw()
}
function registerFriendTrack(t){
 if(!t?.name||typeof t.key!=='string'||!REMOTE_TRACK_KEY_RE.test(t.key)||typeof remember!=='function')return -1
 const {key,name,artist,cover,d}=t
 return remember({key,name,artist,cover,d,source:key.split(':')[0],ref:key.slice(3)})
}
function friendTrackIds(items){
 return (items||[]).map(registerFriendTrack).filter(i=>i>=0)
}
function openFriendList(index){
 const list=activeFriend?.playlists?.[index]
 const ids=friendTrackIds(list?.tracks)
 if(!ids.length)return
 modal(esc(list.name),'<p>Доступно '+ids.length+' из '+Number(list.count||ids.length)+'</p><div class="chips"><button onclick="pop.close();playFriendList('+index+')">Слушать</button><button onclick="copyFriendList('+index+')">Добавить в медиатеку</button></div>'+ids.map(i=>'<button class="qItemMain" onclick="pop.close();start('+i+',['+ids.join(',')+'])">'+art(i)+info(i)+'</button>').join(''))
}
function playFriendList(index){
 const ids=friendTrackIds(activeFriend?.playlists?.[index]?.tracks)
 if(ids.length)start(ids[0],ids)
}
function copyFriendList(index){
 const list=activeFriend?.playlists?.[index],ids=friendTrackIds(list?.tracks)
 if(!ids.length)return
 state.lists.push([list.name,...new Set(ids)])
 if(save()===false){state.lists.pop();return}
 pop.close();draw();notice('Плейлист добавлен в медиатеку')
}
async function copyCodeValue(code){
 if(!code)return
 try{await navigator.clipboard.writeText(code);notice('Код скопирован')}
 catch{notice(code)}
}
async function openFriendProfile(code,force=false){
 const clean=String(code||'').trim().toLowerCase()
 const request=++friendRequest
 const previous=activeFriend?.code===clean?activeFriend:null
 if(!previous)friendSection='overview'
 const found=(accountData?.links||[]).find(x=>String(x.code||'').toLowerCase()===clean)
 activeFriend=found?{...previous,...found,unavailable:false}:{code:clean,name:'Пользователь',accepted:0}
 friendLoading=true
 if(page!=='friend')go('friend')
 else draw()
 try{
  const r=await fetch('/api/friend/card?code='+encodeURIComponent(clean)+(force?'&force=1':''),{cache:'no-store'})
  if(r.ok){
   const payload=await r.json().catch(()=>null)
   const card=payload?.card||payload
   if(request===friendRequest&&card&&typeof card==='object'&&activeFriend?.code===clean){
    activeFriend={
     ...activeFriend,

     name:card.profile?.name||card.name||activeFriend.name,
     bio:card.profile?.bio??card.bio??activeFriend.bio??'',
     avatarUrl:card.profile?.avatarUrl||card.avatarUrl||card.avatar||activeFriend.avatarUrl||'',
     coverUrl:card.profile?.coverUrl||card.coverUrl||activeFriend.coverUrl||'',
     stats:card.stats||activeFriend.stats||null,
     nowPlaying:card.nowPlaying||card.currentTrack||null,
     recentTracks:Array.isArray(card.recentTracks)?card.recentTracks:[],
     topTracks:Array.isArray(card.topTracks)?card.topTracks:activeFriend.topTracks||[],
     topArtists:Array.isArray(card.topArtists)?card.topArtists:activeFriend.topArtists||[],
     favTracks:Array.isArray(card.favTracks)?card.favTracks:Array.isArray(card.tracks)?card.tracks:activeFriend.favTracks||[],
     playlists:Array.isArray(card.playlists)?card.playlists:activeFriend.playlists||[],
     onlineUntil:card.onlineUntil,
     banner:card.banner,
     waveMood:card.waveMood||activeFriend.waveMood||'',
     updatedAt:card.updatedAt||activeFriend.updatedAt||0
    }
   }
  }else if(request===friendRequest)activeFriend.unavailable=true
 }catch{if(request===friendRequest)activeFriend.unavailable=true}finally{
  if(request!==friendRequest)return
  friendLoading=false
  if(page==='friend'&&activeFriend?.code===clean)draw()
 }
}
function formatDurationRu(secs){
 const total=Math.max(0,Math.floor(Number(secs)||0))
 const h=Math.floor(total/3600),m=Math.floor((total%3600)/60)
 return h?h+' ч '+m+' мин':m+' мин'
}
function formatPlayCount(n){
 const c=Math.max(0,Math.floor(Number(n)||0))
 const m10=c%10,m100=c%100
 if(m10>=2&&m10<=4&&(m100<12||m100>14))return c+' раза'
 return c+' раз'
}
function profileCoverBg(rawUrl){
 const src=resolveEsllAsset(rawUrl)
 return src?'<img class="profileCoverBg" referrerpolicy="no-referrer" alt="" src="'+esc(src)+'" onerror="this.remove()">':''
}
function renderFriendProfile(){
 if(!activeFriend){profilePane='friends';go('profile');return}
 const f=activeFriend
 const readyEsll=typeof isEsllIdReady==='function'&&isEsllIdReady()
 const myCode=accountData?.profile?.code
 const isAccepted=Boolean(f.accepted)
 const isIncoming=!isAccepted&&f.sender&&f.sender!==myCode
 const initial=esc((String(f.name||'Д').trim().slice(0,1)||'Д').toUpperCase())
 const avatarSrc=resolveEsllAsset(f.avatarUrl||f.avatar||f.picture||f.photoUrl||f.image||'')
 const portraitHtml=initial+(avatarSrc?'<img referrerpolicy="no-referrer" alt="" src="'+esc(avatarSrc)+'" onerror="this.remove()">':'')
 const statusLabel=isAccepted?(readyEsll?'● ESLL ID · Друг':'● Друг'):isIncoming?'● Входящая заявка':'● Исходящая заявка'
 const metaRow='<div class="esllMetaRow"><span class="esllPill">'+statusLabel+'</span><button class="esllCodePill" data-code="'+esc(f.code)+'" onclick="copyCodeValue(this.dataset.code)" title="Скопировать код">'+ic('copy')+'Код: '+esc(f.code)+'</button></div>'
 const safeName=esc(f.name||'Друг')
 const safeCode=esc(f.code||'')
 let buttons=''
 if(isAccepted){
  buttons='<button class="cta" data-name="'+safeName+'" onclick="inviteFriendToJam(this.dataset.name)">'+ic('radio')+'Слушать вместе</button>'
   +'<button data-code="'+safeCode+'" onclick="copyCodeValue(this.dataset.code)">'+ic('copy')+'Скопировать код</button>'
   +'<button data-code="'+safeCode+'" onclick="accountAction(&quot;remove&quot;,this.dataset.code).then(()=>{profilePane=&quot;friends&quot;;go(&quot;profile&quot;)})">'+ic('x')+'Убрать из друзей</button>'
 }else if(isIncoming){
  buttons='<button class="cta" data-code="'+safeCode+'" onclick="accountAction(&quot;accept&quot;,this.dataset.code).then(()=>{if(activeFriend)activeFriend.accepted=1;draw()})">'+ic('check')+'Принять</button>'
   +'<button data-code="'+safeCode+'" onclick="accountAction(&quot;remove&quot;,this.dataset.code).then(()=>{profilePane=&quot;friends&quot;;go(&quot;profile&quot;)})">'+ic('x')+'Отклонить</button>'
 }else{
  buttons='<button data-code="'+safeCode+'" onclick="copyCodeValue(this.dataset.code)">'+ic('copy')+'Скопировать код</button>'
   +'<button data-code="'+safeCode+'" onclick="accountAction(&quot;remove&quot;,this.dataset.code).then(()=>{profilePane=&quot;friends&quot;;go(&quot;profile&quot;)})">'+ic('x')+'Отменить заявку</button>'
 }
 const reg=registerFriendTrack
 const np=f.nowPlaying?.name&&(!f.updatedAt||Date.now()-f.updatedAt<300000)?f.nowPlaying:null
 const npIdx=np?reg(np):-1
 const npCover=np&&isHttpUrl(np.cover)?'<img class="art" referrerpolicy="no-referrer" alt="" src="'+esc(np.cover)+'" onerror="this.remove()">':'<span class="art neutral">'+ic('music-2')+'</span>'
 const nowPlayingHtml=np?(npIdx>=0?'<button class="friendNowPlaying" onclick="start('+npIdx+',['+npIdx+'])">':'<div class="friendNowPlaying">')
  +npCover+'<span class="cut"><small class="friendNpLabel">● СЕЙЧАС СЛУШАЕТ</small><b>'+esc(np.name)+'</b><small>'+esc(np.artist||'')+'</small></span>'
  +'<span class="friendNpPlay">'+ic('play')+'</span>'+(npIdx>=0?'</button>':'</div>'):''

 const favIds=(f.favTracks||[]).map(reg).filter(i=>i>=0)
 const topTracks=(Array.isArray(f.topTracks)?f.topTracks:[]).filter(t=>t?.name)
 const topArtists=(Array.isArray(f.topArtists)?f.topArtists:[]).filter(a=>a?.name)
 const playlists=(Array.isArray(f.playlists)?f.playlists:[]).filter(p=>p?.name)

 const allTop=friendTrackIds(topTracks)
 const statsItems=[]
 if(f.stats?.artistsCount>0)statsItems.push([f.stats.artistsCount,'Артисты'])
 if(f.stats?.seconds>0)statsItems.push([formatDurationRu(f.stats.seconds),'Время'])
 if(f.stats?.listens>0)statsItems.push([f.stats.listens,'Прослушивания'])
 if(f.stats?.favCount>0||favIds.length)statsItems.push([f.stats?.favCount||favIds.length,'Избранное'])
 if(f.stats?.listsCount>0||playlists.length)statsItems.push([f.stats?.listsCount||playlists.length,'Плейлисты'])
 if(f.waveMood)statsItems.push([f.waveMood,'Волна'])
 const statsHtml=statsItems.length?'<div class="stats">'+statsItems.map(([v,l])=>'<div><b>'+esc(v)+'</b><small>'+l+'</small></div>').join('')+'</div>':''

 const topTracksHtml=topTracks.length?'<div class="title"><h2>Самые <em>прослушиваемые</em></h2></div><div class="friendTopList">'
  +topTracks.map((t,idx)=>{
   const tIdx=reg(t)
   const cov=isHttpUrl(t.cover)?'<img class="art" referrerpolicy="no-referrer" alt="" src="'+esc(t.cover)+'" onerror="this.remove()">':'<span class="art neutral">'+ic('music-2')+'</span>'
   const main=tIdx>=0?'<button class="track" onclick="start('+tIdx+',['+allTop.join(',')+'])">'+cov+'<span class="cut"><b>'+esc(t.name)+'</b><small>'+esc(t.artist||'')+'</small></span></button>'
    :'<button class="track" data-query="'+esc([t.artist,t.name].filter(Boolean).join(' '))+'" onclick="showFinder();query.value=this.dataset.query;typeSearch();runSearch()">'+cov+'<span class="cut"><b>'+esc(t.name)+'</b><small>'+esc(t.artist||'')+'</small></span></button>'
   const countHtml=t.count?'<span class="friendTopCount">'+formatPlayCount(t.count)+'</span>':''
   const likeHtml=tIdx>=0&&typeof heart==='function'?heart(tIdx):''
   return '<div class="friendTopRow"><span class="friendTopRank">'+(idx+1)+'</span>'+main+countHtml+likeHtml+'</div>'
  }).join('')+'</div>':''

 const topArtistsHtml=topArtists.length?'<div class="title"><h2>Топ <em>исполнителей</em></h2></div><div class="artists">'
  +topArtists.map(a=>{
   const img=isHttpUrl(a.image)?'<img class="art" referrerpolicy="no-referrer" alt="" src="'+esc(a.image)+'" onerror="this.remove()">':'<span class="art neutral">'+esc(String(a.name).slice(0,1).toUpperCase())+'</span>'
   return '<button data-artist="'+esc(a.name)+'" data-image="'+esc(isHttpUrl(a.image)?a.image:'')+'" onclick="openArtistCard({name:this.dataset.artist,image:this.dataset.image})">'+img+'<b>'+esc(a.name)+'</b>'+(a.count?'<small>'+formatPlayCount(a.count)+'</small>':'')+'</button>'
  }).join('')+'</div>':''

 const favHtml=favIds.length&&typeof rows==='function'?'<div class="title"><h2>Избранное <em>друга</em></h2></div>'+rows(favIds.slice(0,20)):''
 const listsHtml=playlists.length?'<div class="title"><h2>Плейлисты <em>друга</em></h2></div><div class="myLists">'
  +playlists.map((p,k)=>{
   const cov=isHttpUrl(p.cover)?'<img class="art" referrerpolicy="no-referrer" alt="" src="'+esc(p.cover)+'" onerror="this.remove()">':'<span class="createArt">'+ic('list-music')+'</span>'
   const available=friendTrackIds(p.tracks).length
   return '<button class="friendListCard" '+(available?'onclick="openFriendList('+k+')"':'disabled')+'>'+cov+'<span class="cut"><b>'+esc(p.name)+'</b><small>Треков · '+Math.max(0,Math.floor(Number(p.count)||0))+(available?' · Открыть':' · Только обложка')+'</small></span></button>'
  }).join('')+'</div>':''

 const recentIds=friendTrackIds(f.recentTracks)
 const mine=new Set((state.fav||[]).map(i=>tracks[i]?.key).filter(Boolean))
 const common=favIds.filter(i=>mine.has(tracks[i]?.key))
 const tabs=[['overview','Обзор'],['top','Топ',allTop],['favorites','Любимые',favIds],['recent','Недавно',recentIds],['common','Общие',common],['lists','Плейлисты',playlists]].filter(([,key,items])=>!items||items.length||key==='Топ'&&topTracks.length)
 const selected=tabs.find(([key])=>key===friendSection)||tabs[0]
 const nav=tabs.length>1?'<div class="chips friendTabs">'+tabs.map(([key,label,items])=>'<button class="'+(key===selected[0]?'selected':'')+'" data-key="'+key+'" onclick="showFriendSection(this.dataset.key)">'+label+(items?.length?' · '+items.length:'')+'</button>').join('')+'</div>':''
 const detail=selected[0]==='overview'?topTracksHtml+topArtistsHtml+favHtml+listsHtml:selected[0]==='lists'?listsHtml:selected[0]==='top'?topTracksHtml+topArtistsHtml:rows(selected[2])
 const stamp=Number(f.updatedAt)>0?'Обновлено '+new Date(Number(f.updatedAt)).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):''
 const status=friendLoading?'Обновляем профиль…':f.unavailable?'Профиль недоступен. Попробуйте обновить позже.':stamp
 const hasBody=Boolean(recentIds.length||np||topTracks.length||topArtists.length||favIds.length||playlists.length)
 const emptyHtml=hasBody?'':(friendLoading?'<p style="color:var(--sub)">Загружаем профиль…</p>':'<div class="friendsEmpty">'+ic('music-2')+'<b>'+(isAccepted?'Пока нет данных о прослушиваниях':'Профиль ESLL ID')+'</b><small>'+(isAccepted?'Когда '+safeName+' откроет новую версию приложения и послушает треки, здесь появятся топ треков, артисты и текущий трек.':'После подтверждения заявки вы сможете приглашать друг друга в Jam-комнаты.')+'</small></div>')

 const fCoverHtml=profileCoverBg(f.coverUrl||'')
 view.innerHTML='<div class="friendBackBar"><button class="friendBackBtn" onclick="profilePane=&quot;friends&quot;;go(&quot;profile&quot;)">'+ic('chevron-left')+'К друзьям</button><button class="friendBackBtn" data-code="'+safeCode+'" onclick="openFriendProfile(this.dataset.code,true)">'+ic('refresh-cw')+'Обновить</button></div>'
  +'<div class="profileCover'+(fCoverHtml?' hasCoverImg':'')+'">'+fCoverHtml+'<div class="portrait">'+portraitHtml+'</div><div class="identity">'+metaRow+'<h1>'+safeName+'</h1>'+(f.bio?'<p>'+esc(f.bio)+'</p>':'')+'<div class="profileButtons">'+buttons+'</div></div></div>'
  +(typeof friendExtras==='function'?friendExtras(f):'')+'<small class="friendStamp">'+esc(status)+'</small>'+nowPlayingHtml+statsHtml+nav+detail+emptyHtml
 if(/^#[0-9a-f]{6}$/i.test(f.banner))view.querySelector('.profileCover').style.setProperty('--banner',f.banner)
}
function accountBlock(){
 if(accountBusy)return '<p>Загружаем профиль…</p>'
 const me=accountData?.profile,links=accountData?.links||[]
 if(!me)return '<div class="setting"><div><b>Профиль '+(onDevice?'на компьютере':'на сайте')+'</b><small>'+esc(accountProblem||'Создайте профиль для заявок в друзья и резервных копий.')+'</small></div><button class="cta" onclick="registerName()">Создать</button></div>'
 const readyEsll=typeof isEsllIdReady==='function'&&isEsllIdReady()
 const incoming=links.filter(x=>!x.accepted&&x.sender!==me.code)
 const friends=links.filter(x=>x.accepted)
 const outgoing=links.filter(x=>!x.accepted&&x.sender===me.code)
 const hasParty=typeof partyState==='object'&&partyState?.code
 const renderIncoming=x=>'<div class="contact incoming"><button class="contactMain" data-code="'+esc(x.code)+'" onclick="openFriendProfile(this.dataset.code)">'+contactAvatar(x)+'<span class="cut"><b>'+esc(x.name)+'</b><small>Входящая заявка · '+esc(x.code)+'</small></span></button><div class="contactActions"><button class="cta" onclick="accountAction(&quot;accept&quot;,&quot;'+esc(x.code)+'&quot;)">'+ic('check')+'Принять</button>'+btn('x','Отклонить','accountAction(&quot;remove&quot;,&quot;'+esc(x.code)+'&quot;)')+'</div></div>'
 const renderFriend=x=>'<div class="contact friend"><button class="contactMain" data-code="'+esc(x.code)+'" onclick="openFriendProfile(this.dataset.code)">'+contactAvatar(x)+'<span class="cut"><b>'+esc(x.name)+'</b><small>'+(readyEsll?'ESLL ID · Друг':'Друг')+'</small></span></button><div class="contactActions"><button class="nav" data-name="'+esc(x.name)+'" onclick="inviteFriendToJam(this.dataset.name)">'+ic('radio')+'Слушать вместе</button>'+btn('x','Убрать друга','accountAction(&quot;remove&quot;,&quot;'+esc(x.code)+'&quot;)')+'</div></div>'
 const renderOutgoing=x=>'<div class="contact outgoing"><button class="contactMain" data-code="'+esc(x.code)+'" onclick="openFriendProfile(this.dataset.code)">'+contactAvatar(x)+'<span class="cut"><b>'+esc(x.name)+'</b><small>'+(x.expired?'Истекла · отправьте повторно':'Ожидает подтверждения')+'</small></span></button><div class="contactActions">'+btn('x','Отменить заявку','accountAction(&quot;remove&quot;,&quot;'+esc(x.code)+'&quot;)')+'</div></div>'
 return '<div class="friendCodeCard"><div><small>ВАШ КОД ДЛЯ ДРУЗЕЙ</small><strong class="friendCodeBig">'+esc(me.code)+'</strong></div><div class="chips" style="margin:0;gap:8px"><button class="cta" onclick="copyFriendCode()">'+ic('copy')+'Скопировать код</button><button onclick="inviteFriendToJam()">'+ic('radio')+(hasParty?'Скопировать Jam':'Создать Jam')+'</button></div></div>'
  +'<form class="accountForm" onsubmit="event.preventDefault();accountAction(&quot;invite&quot;,this.code.value)"><input name="code" id="friendCode" placeholder="Код друга · 12 символов" required maxlength="40"><button class="cta">Добавить</button><button type="button" class="nav" onclick="refreshFriends(false)">'+ic('refresh-cw')+'Обновить</button></form>'
  +'<small class="friendsHint">'+(readyEsll?'Друзья, лайки и параметры волны хранятся в вашем аккаунте ESLL ID и автоматически доступны на всех устройствах.':onDevice?'Для связи между ПК откройте эту вкладку на обоих устройствах с версией 1.3.0 или новее. Заявки передаются через сервер Jam и доступны для получения до 12 часов.':'Для добавления друга ему нужен доступ к этому сайту.')+'</small>'
  +(accountData.friendError?'<p class="friendErr">'+esc(accountData.friendError)+'</p>':'')
  +(incoming.length?'<div class="friendSectionTitle">Входящие заявки ('+incoming.length+')</div>'+incoming.map(renderIncoming).join(''):'')
  +'<div class="friendSectionTitle">Мои друзья ('+friends.length+')</div>'
  +(friends.length?friends.map(renderFriend).join(''):'<div class="friendsEmpty">'+ic('users')+'<b>Пока нет друзей</b><small>Отправьте свой код выше или введите 12-значный код друга, чтобы слушать музыку вместе.</small></div>')
  +(outgoing.length?'<div class="friendSectionTitle">Исходящие заявки ('+outgoing.length+')</div>'+outgoing.map(renderOutgoing).join(''):'')
}
function renderProfile(){
 const readyEsll=typeof isEsllIdReady==='function'&&isEsllIdReady()
 const me=accountData?.profile
 const friends=accountData?.links?.filter(x=>x.accepted)||[]
 const inc=incomingFriendRequests()
 const stats=[[state.fav.length,'Избранное','fav'],[state.lists.length,'Плейлисты','library'],[state.count??state.recent.length,'Прослушивания','recent'],[friends.length,'Друзья','friends']]
 const names=new Map()
 for(const i of [...state.fav,...state.recent]){const a=artistOf(tracks[i]);if(!a||!tracks[i].source)continue;const item=names.get(a)||{i,n:0};item.n+=state.fav.includes(i)?2:1;if(tracks[i].cover||resolved(i)?.cover)item.i=i;names.set(a,item)}
 const artists=[...names.values()].sort((a,b)=>b.n-a.n).slice(0,5)
 const content=profilePane==='stats'?renderStatsBlock():profilePane==='friends'?accountBlock():'<div class="title"><h2>Плейлисты</h2>'+btn('list-plus','Импорт','importBox()','dot')+btn('plus','Создать плейлист','createList()','dot')+'</div><div class="myLists">'+state.lists.map(([name,i,...rest],k)=>'<button onclick="go('+k+')">'+playlistArt(name,i)+'<span class="cut"><b>'+esc(name)+'</b><small>Треков · '+(i===undefined?0:rest.length+1)+'</small></span></button>').join('')+'<button onclick="createList()"><span class="createArt">'+ic('plus')+'</span>Новый плейлист</button></div>'+(artists.length?'<div class="title"><h2>Часто слушаете</h2></div><div class="artists">'+artists.map(({i})=>'<button onclick="artistPage('+i+')">'+art(i)+'<b>'+esc(tracks[i].artist)+'</b></button>').join('')+'</div>':'')+'<div class="title"><h2>Избранное</h2><button onclick="go(&quot;fav&quot;)">Все треки</button></div>'+rows(state.fav.slice(0,6))
 const tgUser=typeof window!=='undefined'?window.telegramUser:null
 const syncLabel=typeof esllIdLastSyncAt!=='undefined'&&esllIdLastSyncAt?'Синхронизировано · '+new Date(esllIdLastSyncAt).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'}):'Облако подключено'
 const metaRow=readyEsll?'<div class="esllMetaRow"><span class="esllPill">● ESLL ID'+(esllIdStatus.user?.email?' · '+esc(esllIdStatus.user.email):'')+'</span><span class="esllPill">'+esc(syncLabel)+'</span>'+(me?.code?'<button class="esllCodePill" onclick="copyFriendCode()" title="Скопировать код для друзей">'+ic('copy')+'Код: '+esc(me.code)+'</button>':'')+'</div>':tgUser?'<div class="esllMetaRow"><span class="esllPill">● Telegram'+(tgUser.username?' · @'+esc(tgUser.username):'')+'</span>'+(me?.code?'<button class="esllCodePill" onclick="copyFriendCode()" title="Скопировать код для друзей">'+ic('copy')+'Код: '+esc(me.code)+'</button>':'')+'</div>':'<small>МОЙ ПРОФИЛЬ</small>'
 const linkEsllBtn=(!readyEsll&&(tgUser||(typeof isWebMode==='function'&&isWebMode())))?'<button class="cta" onclick="startEsllLogin()">'+ic('link')+'Подключить ESLL ID</button>':''
 const portraitAttr=readyEsll?' onclick="openEsllAccount()" title="Сменить аватар и обложку в ESLL ID"':''
 const myCoverHtml=readyEsll&&typeof esllCoverUrl==='function'?profileCoverBg(esllCoverUrl()):''
 view.innerHTML='<div class="profileCover'+(myCoverHtml?' hasCoverImg':'')+'">'+myCoverHtml+'<div class="portrait"'+portraitAttr+'>'+portrait()+'</div><div class="identity">'+metaRow+'<h1>'+esc(state.user)+'</h1>'+(state.bio?'<p>'+esc(state.bio)+'</p>':'')+'<div class="profileButtons"><button onclick="studioPanel()">'+ic('sparkles')+'Студия</button><button onclick="openWrapped()">Итоги</button>'+linkEsllBtn+'<button onclick="editProfile()">'+ic('pencil')+'Редактировать</button>'+btn('settings','Настройки','settings()')+(readyEsll?'<button onclick="manualEsllSync()">'+ic('refresh-cw')+'Синхронизировать</button><button onclick="openEsllAccount()">'+ic('external-link')+'Кабинет ESLL ID ↗</button><button onclick="logoutEsllId()">'+ic('log-out')+'Выйти</button>':'')+'</div></div></div><div class="stats">'+stats.map(([value,name,where])=>'<button onclick="'+(where==='library'||where==='friends'?'switchProfile(&quot;'+where+'&quot;)':'go(&quot;'+where+'&quot;)')+'"><b>'+value+'</b><small>'+name+'</small></button>').join('')+'</div><div class="profileTabs"><button class="'+(profilePane==='library'?'selected':'')+'" onclick="switchProfile(&quot;library&quot;)">Медиатека</button><button class="'+(profilePane==='stats'?'selected':'')+'" onclick="switchProfile(&quot;stats&quot;)">Итоги</button><button class="'+(profilePane==='friends'?'selected':'')+'" onclick="switchProfile(&quot;friends&quot;)">Друзья и заявки'+(inc.length?' <span class="tabBadge">'+inc.length+'</span>':'')+'</button></div>'+(profilePane==='library'?profilePins():profilePane==='friends'?'<button class="deviceAction" onclick="friendActivity()">Что слушают друзья</button>':'')+content
}
let newPhoto
function editProfile(){
 newPhoto=localStorage.esllPortrait||''
 const readyEsll=typeof isEsllIdReady==='function'&&isEsllIdReady()
 const photoControls=readyEsll
  ?'<button type="button" onclick="openEsllAccount()">Сменить аватар и обложку в ESLL ID ↗</button>'
  :'<button type="button" onclick="document.getElementById(&quot;photoFile&quot;).click()">Выбрать фото</button><button type="button" onclick="clearPhoto()">Убрать</button><input hidden type="file" id="photoFile" accept="image/png,image/jpeg,image/webp" onchange="pickPhoto(this)">'
 const hint=readyEsll?'Изменения профиля синхронизируются через ESLL ID.':'Фото и описание хранятся в этом браузере.'
 modal('Редактировать профиль','<form class="editor profileForm" onsubmit="event.preventDefault();updateProfile(this)"><div class="choosePhoto"><div class="portrait" id="photoPreview">'+portrait()+'</div>'+photoControls+'</div><label for="profileNick">Отображаемое имя</label><input id="profileNick" name="nick" required maxlength="30" value="'+esc(state.user)+'"><label for="profileBio">О себе</label><textarea id="profileBio" name="bio" maxlength="160" placeholder="Что вы слушаете?">'+esc(state.bio||'')+'</textarea><small>'+hint+'</small><label class="shareListening"><input type="checkbox" name="sharing" '+(state.shareListening?'checked':'')+'><span><b>Делиться музыкой по коду профиля</b><small>Будут видны 8 недавних треков и до 10 песен из каждого из первых 6 плейлистов.</small></span></label><button class="cta">Сохранить</button></form>')
}
function clearPhoto(){
 newPhoto=''
 const remote=typeof esllAvatarUrl==='function'?esllAvatarUrl():''
 photoPreview.innerHTML=remote?'<img alt="" src="'+esc(remote)+'">':esc((state.user||'А').trim().slice(0,1).toUpperCase())
}
function pickPhoto(el){
 const f=el.files[0];if(!f)return
 if(f.size>1000000||!['image/png','image/jpeg','image/webp'].includes(f.type)){el.setCustomValidity('Выберите PNG, JPEG или WebP до 1 МБ');alert('Выберите PNG, JPEG или WebP до 1 МБ');el.setCustomValidity('');return}
 const reader=new FileReader()
 reader.onload=()=>{newPhoto=reader.result;photoPreview.innerHTML='<img alt="" src="'+esc(newPhoto)+'">'}
 reader.readAsDataURL(f)
}
async function updateProfile(form){
 const name=form.nick.value.trim(),bio=form.bio.value.trim();if(!name)return
 try{
 if(typeof isEsllIdReady==='function'&&isEsllIdReady()){
  const r=await fetch('/api/esll-id/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({displayName:name,bio})})
  const data=await r.json().catch(()=>({}))
  if(!r.ok)throw Error(data.error||'Не удалось сохранить профиль в ESLL ID')
  if(esllIdStatus?.user){
   esllIdStatus.user={...esllIdStatus.user,displayName:data.user?.displayName||name,...(data.user?.avatarUrl?{avatarUrl:data.user.avatarUrl}:{})}
  }
  if(accountData?.profile){
   accountData.profile={...accountData.profile,name,bio}
  }
 }else if(accountData?.profile){
  await profileApi({action:'register',name})
 }
 state.shareListening=!!form.sharing?.checked
 localStorage.esllPortrait=newPhoto;state.user=name;state.bio=bio;save()
 if(typeof scheduleEsllSync==='function')scheduleEsllSync(true)
 publishMyProfileCard(true)
 pop.close();draw()
 }catch(e){modal('Профиль','<p>'+esc(e.message)+'</p>')}
}
async function copyFriendCode(){try{await navigator.clipboard.writeText(accountData.profile.code);notice('Код скопирован')}catch{notice(accountData.profile.code)}}
function registerName(){accountAction('register',state.user)}
function showSetting(key){settingsPane=key;draw()}
function settings(){settingsPane='look';go('settings');getAccount();loadAutostart()}
function textSettings(){settingsPane='text';go('settings')}
function applyAppearance(){
 const css=document.body.style
 css.setProperty('--red',state.accent||'#ff3549')
 css.setProperty('--panelWidth',Math.max(60,Math.min(96,Number(state.panelWidth)||68))+'px')
 css.setProperty('--wordSize',state.wordsSize?state.wordsSize+'px':'clamp(20px,1.74vw,34px)')
 css.setProperty('--wordAlign',state.centerWords?'center':'left')
 css.setProperty('--wordWeight',state.boldWords?'800':'620')
 document.body.classList.toggle('compact',!!state.compact)
 document.body.classList.toggle('less',!!state.still)
}
function preference(key,val){state[key]=val;save();applyAppearance();if(key==='reactiveWave'&&val&&!audio.paused)applyEq();draw()}
function pref(key,title,description,invert=false){
 const on=invert?!state[key]:!!state[key]
 return '<div class="setting"><div><b>'+title+'</b><small>'+description+'</small></div><button class="switch '+(on?'checked':'')+'" role="switch" aria-label="'+title+'" aria-checked="'+on+'" onclick="preference(&quot;'+key+'&quot;,'+(!state[key])+')"><i></i></button></div>'
}
function settingRow(title,desc,action){return '<div class="setting"><div><b>'+title+'</b><small>'+desc+'</small></div>'+action+'</div>'}
function renderSettings(){
 const tabs=[['look','palette','Оформление'],['play','audio-lines','Воспроизведение'],...(typeof discordVisible==='function'&&discordVisible()?[['discord','monitor','Discord']]:[]),['player','play','Плеер'],['text','mic-2','Тексты песен'],['privacy','database','Медиатека'],['keys','keyboard','Клавиши']]
 const me=accountData?.profile
 const ytActive=!!document.getElementById('videoDock')&&id>=0&&tracks[id]
 const ytVer=ytActive?(resolved(id)||tracks[id]):null
 const ytLink=ytVer&&(ytVer.link||ytVer.ref)?original(ytVer):''
 const playerPane='<div id="ytPlayerSlot" class="ytPlayerSlot">'+(ytActive?'':'<div class="ytEmpty">'+ic('play')+'<b>Видеоплеер YouTube</b><small>Появится здесь, когда будет воспроизводиться трек с YouTube. При переключении вкладок звук не прерывается.</small></div>')+'</div>'
  +(ytActive?'<div class="ytMetaBar"><div class="cut"><b>'+esc(tracks[id].name)+'</b><small>'+esc(tracks[id].artist)+'</small></div><div class="chips">'+(ytLink?'<a class="nav" target="_blank" rel="noopener noreferrer" href="'+esc(ytLink)+'">YouTube ↗</a>':'')+'<button onclick="matchBox('+id+',queue)">Другая версия</button></div></div>':'')
  +pref('audioOnly','Без видео','Исключить YouTube из поиска и автоматического подбора при следующем запуске трека')
 const content={
 look:settingRow('Студия','Главная, оформление, устройства и итоги','<button onclick="studioPanel()">Открыть</button>')+settingRow('Акцент','Кнопки, волна и активные строки','<div class="colors">'+['#ff3549','#ff792c','#af7aff','#7ddfb3','#75baff'].map((c,k)=>'<button aria-label="'+['Красный','Оранжевый','Фиолетовый','Мятный','Голубой'][k]+'" style="background:'+c+'" onclick="setAccent(&quot;'+c+'&quot;)">'+((state.accent||'#ff3549')===c?ic('check'):'')+'</button>').join('')+'</div>')+pref('still','Анимация волны','Движение во время воспроизведения',true)+pref('compact','Компактный список','Больше треков на одном экране')+(autostartInfo.supported?'<div class="setting"><div><b>Автозапуск с Windows</b><small>Запускать esll // music при входе в систему</small></div><button class="switch '+(autostartInfo.enabled?'checked':'')+'" role="switch" aria-checked="'+autostartInfo.enabled+'" onclick="toggleAutostart()"><i></i></button></div>':'')+settingRow('Профиль','Имя, фотография и описание','<button onclick="editProfile()">Изменить</button>')+(typeof updateSettings==='function'?updateSettings():''),
 play:discordSettings()+settingRow('Звук, скорость и эквалайзер','0.8×–2.0×, Slowed + Reverb, Nightcore и 10-полосный EQ','<button onclick="openAudioFx()">Открыть</button>')+settingRow('Кроссфейд переходов','Плавное затухание между треками','<div class="chips">'+[0,2,4,6,8,10].map(s=>'<button class="'+((Number(state.crossfade)||0)===s?'selected':'')+'" onclick="setCrossfade('+s+')">'+(s?s+'с':'Выкл')+'</button>').join('')+'</div>')+pref('autoResume','Автопродолжение при запуске','Автоматически запускать последний трек с сохранённой позиции')+pref('reactiveWave','Волна в такт музыке','Реагировать на удары, когда доступен анализ звука. Цвета берутся из обложки.')+pref('audioOnly','Без видео','Исключить YouTube из поиска и автоматического подбора при следующем запуске трека')+pref('noClips','Фрагменты','Если полной записи нет, воспроизводить доступный отрывок',true)+pref('noAutoplay','Автопереход','Включать следующий трек после завершения',true)+settingRow('Моя волна','Характер, настроение, язык и занятие','<button onclick="tune()">Настроить</button>')+settingRow('Таймер сна',sleepAt>Date.now()?'Осталось минут · '+Math.ceil((sleepAt-Date.now())/60000):'Приостановить музыку через заданное время','<div class="chips">'+[15,30,60,0].map(m=>'<button onclick="setSleep('+m+')">'+(m?m+' мин':'Выкл.')+'</button>').join('')+'</div>'),
 discord:typeof discordSettingsPane==='function'?discordSettingsPane():'',
 player:playerPane,
 text:'<div class="wordSample">Музыка в каждом слове</div>'+settingRow('Размер шрифта','Для полноэкранного текста','<div class="chips">'+[0,22,26,30,36,42].map(n=>'<button class="'+((state.wordsSize||0)===n?'selected':'')+'" onclick="preference(&quot;wordsSize&quot;,'+n+')">'+(n||'Авто')+'</button>').join('')+'</div>')+pref('boldWords','Жирный шрифт','Выделить слова более плотным начертанием')+pref('centerWords','По центру','Выровнять строки по центру')+pref('manualScroll','Автопрокрутка','Следовать за исполнением песни',true)+settingRow('Текущий трек','Поддерживаются синхронные .lrc и обычные .txt','<button onclick="expand()">К тексту</button>'),
 privacy:pref('disableFileCovers','Обложки локальных файлов','Если файл без картинки, искать её по названию и исполнителю',true)+pref('noHistory','История поиска','Сохранять поисковые запросы на устройстве',true)+pref('noPlays','История прослушивания','Использовать прослушанные треки в волне',true)+settingRow('Поисковые запросы','Удалить список недавних поисков','<button onclick="removeHistory();notice(&quot;История очищена&quot;)">Очистить</button>')+settingRow('Облако ESLL ID',typeof isEsllIdReady==='function'&&isEsllIdReady()?(esllIdLastSyncAt?'Синхронизировано '+new Date(esllIdLastSyncAt).toLocaleString('ru'):'Подключено · '+esc(esllIdStatus.user?.email||'')):'Требуется вход через ESLL ID',typeof isEsllIdReady==='function'&&isEsllIdReady()?'<div class="chips"><button class="esllSyncBtn" onclick="manualEsllSync()">Синхронизировать</button><button onclick="logoutEsllId()">Выйти</button></div>':'<button onclick="startEsllLogin()">Войти</button>')+settingRow('Резервная копия',me?.saved?'Сохранено '+new Date(me.saved).toLocaleString('ru'):'Плейлисты, избранное и история без аудиофайлов',me?'<div class="chips"><button onclick="backup()">Сохранить</button>'+(me.saved?'<button onclick="restoreLibrary()">Объединить</button>':'')+'</div>':'<button onclick="registerName()">Создать профиль</button>'),
 keys:[['Пауза и воспроизведение','Пробел'],['Следующий или предыдущий трек','←  →'],['Поиск','/'],['Добавить в избранное','L'],['Отключить звук','M'],['Очередь','Q'],['Закрыть поиск или текст','Esc']].map(([n,k])=>settingRow(n,'','<kbd>'+k+'</kbd>')).join('')
 }
 view.innerHTML='<div class="title"><h2>Настройки</h2></div><div class="preferences"><nav>'+tabs.map(([k,icon,label])=>'<button class="nav '+(settingsPane===k?'active':'')+'" onclick="showSetting(&quot;'+k+'&quot;)">'+ic(icon)+label+'</button>').join('')+'</nav><div class="settingsContent"><h3>'+(tabs.find(t=>t[0]===settingsPane)||tabs[0])[2]+'</h3>'+content[settingsPane]+'</div></div>'
}
function loadWordsFile(){
 const picker=document.createElement('input');picker.type='file';picker.accept='.txt,.lrc'
 picker.onchange=async()=>{
 const file=picker.files[0];if(!file||file.size>500000)return notice('Выберите файл до 500 КБ')
 const raw=await file.text();wordJob++;wordSource="Мой файл"
 lines=parseSyncedLines(raw)
 wordsHtml=lines.length?renderSyncedHtml(lines):'<p class="lyrics">'+esc(raw)+'</p>'
 draw()
 };picker.click()
}

function profileError(e){notice(e.message)}
async function accountAction(action,value){
 try{
 const code=action==='register'?undefined:String(value||'').replace(/[\s-]/g,'').toLowerCase()
 if(action==='invite'&&!/^[a-f0-9]{12}$/.test(code))return notice('Нужен код друга из 12 символов. Код Jam вводится в разделе Jam.')
 if(code&&code===accountData?.profile?.code)return notice('Это ваш собственный код')
 const result=await profileApi({action,name:action==='register'?value:undefined,code})
 if(result.profile){state.user=result.profile.name;save();draw()}
 if(Array.isArray(result.links)&&accountData){accountData={...accountData,links:result.links};draw()}
 try{await getAccount()}catch{}
 if(action==='invite')notice(accountData?.links?.find(x=>x.code===code)?.accepted?'Друг добавлен':'Заявка отправлена. Ждём подтверждения.')
 if(action==='accept')notice('Друг добавлен')
 }catch(e){profileError(e)}
}
async function backup(){
 try{
 save();const {remote,lists,recent,fav}=JSON.parse(localStorage[libraryKey('esll1')])
 await profileApi({action:'backup',snapshot:JSON.stringify({remote,lists,recent,fav})})
 await getAccount()
 }catch(e){profileError(e)}
}
async function restoreLibrary(){
 try{
 const {snapshot}=await profileApi(null,true)
 const copy=JSON.parse(snapshot)
 const mapping=copy.remote.map(remember)
 const map=ids=>ids.filter(i=>Number.isSafeInteger(i)&&i>=0&&i<mapping.length).map(i=>mapping[i])
 state.fav=[...new Set([...state.fav,...map(copy.fav)])]
 state.recent=[...new Set([...state.recent,...map(copy.recent)])].slice(0,100)
 for(const [name,...ids] of copy.lists){
 const restored=[name,...map(ids)]
 if(!state.lists.some(l=>JSON.stringify(l)===JSON.stringify(restored)))state.lists.push(restored)
 }
 save();go('home');loadWave();notice('Медиатека обновлена')
 }catch(e){profileError(e)}
}

function pinTrack(i){
 const item=netTrack(i)
 if(!item)return
 state.pinSong=item;save();pop.close();notice('Трек закреплён в вашем профиле')
}
function pinAlbum(){
 if(!albumData?.id)return
 const {id,title,artist,source}=albumData
 state.pinAlbum={id,title,artist,source};save();notice('Альбом закреплён в вашем профиле')
}
function profilePins(){
 const song=state.pinSong,album=state.pinAlbum
 if(!song&&!album)return ''
 const pin=(title,action,key)=>'<div class="spread"><button class="nav" onclick="'+action+'">'+ic('bookmark')+'<span class="cut">'+esc(title)+'</span></button>'+btn('x','Открепить','delete state.'+key+';save();draw()')+'</div>'
 return '<div class="title"><h2>Закреплено</h2></div>'+
 (song?pin(song.artist+' — '+song.name,'playPin()','pinSong'):'')+
 (album?pin('Альбом · '+album.title,'openAppleAlbum(state.pinAlbum)','pinAlbum'):'')
}
function playPin(){
 const i=registerFriendTrack(state.pinSong)
 if(i>=0)start(i,[i])
}
async function friendActivity(){
 const friends=linkedFriends().slice(0,24)
 modal('Что слушают друзья','<p class="activityStatus">Загрузка…</p>','activity')
 const box=pop.querySelector('.activityStatus')
 const items=[]
 for(let j=0;j<friends.length&&box.isConnected&&pop.open;j+=4){
  await Promise.allSettled(friends.slice(j,j+4).map(async f=>{
   const r=await fetch('/api/friend/card?code='+encodeURIComponent(f.code),{cache:'no-store',signal:AbortSignal.timeout(6000)})
   if(!r.ok)return
   const data=await r.json(),card=data.card||data
   if(Array.isArray(card.favTracks))f.favTracks=card.favTracks.map(safeTrack).filter(Boolean)
   const live=card.onlineUntil>Date.now()&&card.nowPlaying
   const t=safeTrack(live||card.recentTracks?.[0])
   if(t)items.push({f,t,live:!!live,at:Number(card.updatedAt)||0})
  }))
 }
 if(!pop.open||!box.isConnected)return
 items.sort((a,b)=>Number(b.live)-Number(a.live)||b.at-a.at)
 box.innerHTML=items.map(({f,t,live})=>'<button class="nav" data-code="'+esc(f.code)+'" onclick="pop.close();openFriendProfile(this.dataset.code)"><span class="cut"><b>'+esc(f.name)+' · '+(live?'Сейчас':'Недавно')+'</b><small>'+esc(t.artist+' — '+t.name)+'</small></span></button>').join('')||'Нет доступных прослушиваний друзей.'
}
