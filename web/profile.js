const onDevice=location.hostname==='127.0.0.1'
async function profileApi(payload,restore=false){
 if(typeof isEsllIdReady==='function'&&isEsllIdReady()){
  if(!payload){
   const r=await fetch('/api/esll-id/sync',{cache:'no-store'})
   if(r.status===401){logoutEsllId();throw Error('Сессия ESLL ID завершена')}
   const data=await r.json();if(!r.ok)throw Error(data.error||'Ошибка ESLL ID')
   if(restore)return {snapshot:JSON.stringify(data.state||{})}
   return data
  }
  if(payload.action==='register'){
   const r=await fetch('/api/esll-id/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({displayName:payload.name})})
   const data=await r.json();if(!r.ok)throw Error(data.error||'Ошибка обновления профиля')
   return data
  }
  if(['invite','accept','remove'].includes(payload.action)){
   const r=await fetch('/api/esll-id/friends',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:payload.action,code:payload.code})})
   const data=await r.json();if(!r.ok)throw Error(data.error||'Ошибка работы с друзьями')
   return data
  }
  if(payload.action==='backup'){
   const parsed=JSON.parse(payload.snapshot||'{}')
   const r=await fetch('/api/esll-id/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:{...buildCloudSnapshot(),...parsed}})})
   const data=await r.json();if(!r.ok)throw Error(data.error||'Ошибка сохранения в ESLL ID')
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
const portrait=()=>{
 if(localStorage.esllPortrait?.startsWith('data:image/'))return '<img alt="" src="'+esc(localStorage.esllPortrait)+'">'
 if(typeof esllAvatarUrl==='function'&&esllAvatarUrl())return '<img alt="" src="'+esc(esllAvatarUrl())+'">'
 return esc((state.user||'А').trim().slice(0,1).toUpperCase())
}
function renderAvatar(){document.querySelectorAll('.avatar').forEach(el=>el.innerHTML=portrait())}
async function getAccount(){
 accountBusy=true;accountProblem=''
 try{accountData=await profileApi();if(accountData.profile?.name){state.user=accountData.profile.name;save()}}
 catch(e){accountProblem=e.message}
 accountBusy=false;if(['profile','settings'].includes(page))draw()
}
function profile(){profilePane='library';go('profile');getAccount()}
function switchProfile(key){profilePane=key;draw();if(key==='friends')refreshFriends()}
let checkingFriends=false
async function refreshFriends(){
 if(checkingFriends||page!=='profile'||profilePane!=='friends'||document.hidden)return
 checkingFriends=true
 try{
  const fresh=await profileApi()
  if(page!=='profile'||profilePane!=='friends'||accountBusy)return
  if(JSON.stringify(fresh)===JSON.stringify(accountData))return
  const draft=document.getElementById('friendCode')
  const value=draft?.value,focused=draft&&document.activeElement===draft
  accountData=fresh;draw()
  const input=document.getElementById('friendCode')
  if(value&&input)input.value=value
  if(focused)input?.focus()
 }catch(e){if(!accountProblem){accountProblem=e.message;notice(e.message)}}
 finally{checkingFriends=false}
}
setInterval(refreshFriends,20000)
function accountBlock(){
 if(accountBusy)return '<p>Загружаем профиль…</p>'
 const me=accountData?.profile,links=accountData?.links||[]
 if(!me)return '<div class="setting"><div><b>Профиль '+(onDevice?'на компьютере':'на сайте')+'</b><small>'+esc(accountProblem||'Создайте профиль для заявок в друзья и резервных копий.')+'</small></div><button class="cta" onclick="registerName()">Создать</button></div>'
 return '<div class="setting"><div><b>Код для друзей</b><small>'+esc(me.code)+'</small></div>'+btn('copy','Скопировать код','copyFriendCode()','dot')+'</div><form class="accountForm" onsubmit="event.preventDefault();accountAction(&quot;invite&quot;,this.code.value)"><input name="code" id="friendCode" placeholder="Код друга · 12 символов" required maxlength="40"><button class="cta">Добавить</button></form><small>'+(typeof isEsllIdReady==='function'&&isEsllIdReady()?'Друзья, лайки и параметры волны хранятся в вашем аккаунте ESLL ID и автоматически доступны на всех устройствах.':onDevice?'Для связи между ПК откройте эту вкладку на обоих устройствах с версией 1.3.0 или новее. Заявки передаются через сервер Jam и доступны для получения до 12 часов.':'Для добавления друга ему нужен доступ к этому сайту.')+'</small><button class="nav" onclick="refreshFriends()">Обновить заявки</button>'+(accountData.friendError?'<p>'+esc(accountData.friendError)+'</p>':'')+links.map(x=>'<div class="contact"><span><b>'+esc(x.name)+'</b><small>'+(x.accepted?'Друг':x.sender===me.code?(x.expired?'Истекла · отправьте повторно':'Заявка отправлена'):'Входящая заявка · '+esc(x.code))+'</small></span>'+(!x.accepted&&x.sender!==me.code?btn('check','Принять','accountAction(&quot;accept&quot;,&quot;'+x.code+'&quot;)'):'')+btn('x','Убрать контакт','accountAction(&quot;remove&quot;,&quot;'+x.code+'&quot;)')+'</div>').join('')
}
function renderProfile(){
 const friends=accountData?.links?.filter(x=>x.accepted)||[]
 const stats=[[state.fav.length,'Избранное','fav'],[state.lists.length,'Плейлисты','library'],[state.count??state.recent.length,'Прослушивания','recent'],[friends.length,'Друзья','friends']]
 const names=new Map()
 for(const i of [...state.fav,...state.recent]){const a=artistOf(tracks[i]);if(!a||!tracks[i].source)continue;const item=names.get(a)||{i,n:0};item.n+=state.fav.includes(i)?2:1;if(tracks[i].cover||resolved(i)?.cover)item.i=i;names.set(a,item)}
 const artists=[...names.values()].sort((a,b)=>b.n-a.n).slice(0,5)
 const content=profilePane==='stats'?renderStatsBlock():profilePane==='friends'?accountBlock():'<div class="title"><h2>Плейлисты</h2>'+btn('list-plus','Импорт','importBox()','dot')+btn('plus','Создать плейлист','createList()','dot')+'</div><div class="myLists">'+state.lists.map(([name,i,...rest],k)=>'<button onclick="go('+k+')">'+playlistArt(name,i)+'<span class="cut"><b>'+esc(name)+'</b><small>Треков · '+(i===undefined?0:rest.length+1)+'</small></span></button>').join('')+'<button onclick="createList()"><span class="createArt">'+ic('plus')+'</span>Новый плейлист</button></div>'+(artists.length?'<div class="title"><h2>Часто слушаете</h2></div><div class="artists">'+artists.map(({i})=>'<button onclick="artistPage('+i+')">'+art(i)+'<b>'+esc(tracks[i].artist)+'</b></button>').join('')+'</div>':'')+'<div class="title"><h2>Избранное</h2><button onclick="go(&quot;fav&quot;)">Все треки</button></div>'+rows(state.fav.slice(0,6))
 view.innerHTML='<div class="profileCover"><div class="portrait">'+portrait()+'</div><div class="identity"><small>'+(typeof isEsllIdReady==='function'&&isEsllIdReady()?'ESLL ID · '+esc(esllIdStatus.user?.email||''):'МОЙ ПРОФИЛЬ')+'</small><h1>'+esc(state.user)+'</h1>'+(state.bio?'<p>'+esc(state.bio)+'</p>':'')+'<div class="profileButtons"><button onclick="editProfile()">'+ic('pencil')+'Редактировать</button>'+btn('settings','Настройки','settings()')+(typeof isEsllIdReady==='function'&&isEsllIdReady()?'<button onclick="manualEsllSync()">'+ic('refresh-cw')+'Синхронизировать</button><button onclick="logoutEsllId()">'+ic('log-out')+'Выйти</button>':'')+'</div></div></div><div class="stats">'+stats.map(([value,name,where])=>'<button onclick="'+(where==='library'||where==='friends'?'switchProfile(&quot;'+where+'&quot;)':'go(&quot;'+where+'&quot;)')+'"><b>'+value+'</b><small>'+name+'</small></button>').join('')+'</div><div class="profileTabs"><button class="'+(profilePane==='library'?'selected':'')+'" onclick="switchProfile(&quot;library&quot;)">Медиатека</button><button class="'+(profilePane==='stats'?'selected':'')+'" onclick="switchProfile(&quot;stats&quot;)">Итоги</button><button class="'+(profilePane==='friends'?'selected':'')+'" onclick="switchProfile(&quot;friends&quot;)">Друзья и заявки</button></div>'+content
}
let newPhoto
function editProfile(){
 newPhoto=localStorage.esllPortrait||''
 modal('Редактировать профиль','<form class="editor" onsubmit="event.preventDefault();updateProfile(this)"><div class="choosePhoto"><div class="portrait" id="photoPreview">'+portrait()+'</div><button type="button" onclick="document.getElementById(&quot;photoFile&quot;).click()">Выбрать фото</button><button type="button" onclick="clearPhoto()">Убрать</button></div><input hidden type="file" id="photoFile" accept="image/png,image/jpeg,image/webp" onchange="pickPhoto(this)"><small>Отображаемое имя</small><input name="nick" required maxlength="30" value="'+esc(state.user)+'"><small>О себе</small><textarea name="bio" maxlength="160" placeholder="Что вы слушаете?">'+esc(state.bio||'')+'</textarea><small>Фото и описание хранятся в этом браузере.</small><button class="cta">Сохранить</button></form>')
}
function clearPhoto(){newPhoto='';photoPreview.textContent=state.user[0]}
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
  await fetch('/api/esll-id/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({displayName:name,bio})})
 }else if(accountData?.profile){
  await profileApi({action:'register',name})
 }
 localStorage.esllPortrait=newPhoto;state.user=name;state.bio=bio;save();pop.close();draw()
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
 const tabs=[['look','palette','Оформление'],['play','audio-lines','Воспроизведение'],['player','play','Плеер'],['text','mic-2','Тексты песен'],['privacy','database','Медиатека'],['keys','keyboard','Клавиши']]
 const me=accountData?.profile
 const ytActive=!!document.getElementById('videoDock')&&id>=0&&tracks[id]
 const ytVer=ytActive?(resolved(id)||tracks[id]):null
 const ytLink=ytVer&&(ytVer.link||ytVer.ref)?original(ytVer):''
 const playerPane='<div id="ytPlayerSlot" class="ytPlayerSlot">'+(ytActive?'':'<div class="ytEmpty">'+ic('play')+'<b>Видеоплеер YouTube</b><small>Появится здесь, когда будет воспроизводиться трек с YouTube. При переключении вкладок звук не прерывается.</small></div>')+'</div>'
  +(ytActive?'<div class="ytMetaBar"><div class="cut"><b>'+esc(tracks[id].name)+'</b><small>'+esc(tracks[id].artist)+'</small></div><div class="chips">'+(ytLink?'<a class="nav" target="_blank" rel="noopener noreferrer" href="'+esc(ytLink)+'">YouTube ↗</a>':'')+'<button onclick="matchBox('+id+',queue)">Другая версия</button></div></div>':'')
  +pref('audioOnly','Без видео','Исключить YouTube из поиска и автоматического подбора при следующем запуске трека')
 const content={
 look:settingRow('Акцент','Кнопки, волна и активные строки','<div class="colors">'+['#ff3549','#ff792c','#af7aff','#7ddfb3','#75baff'].map((c,k)=>'<button aria-label="'+['Красный','Оранжевый','Фиолетовый','Мятный','Голубой'][k]+'" style="background:'+c+'" onclick="setAccent(&quot;'+c+'&quot;)">'+((state.accent||'#ff3549')===c?ic('check'):'')+'</button>').join('')+'</div>')+pref('still','Анимация волны','Движение во время воспроизведения',true)+pref('compact','Компактный список','Больше треков на одном экране')+(autostartInfo.supported?'<div class="setting"><div><b>Автозапуск с Windows</b><small>Запускать esll // music при входе в систему</small></div><button class="switch '+(autostartInfo.enabled?'checked':'')+'" role="switch" aria-checked="'+autostartInfo.enabled+'" onclick="toggleAutostart()"><i></i></button></div>':'')+settingRow('Профиль','Имя, фотография и описание','<button onclick="editProfile()">Изменить</button>')+(typeof updateSettings==='function'?updateSettings():''),
 play:discordSettings()+settingRow('Звук, скорость и эквалайзер','0.8×–2.0×, Slowed + Reverb, Nightcore и 10-полосный EQ','<button onclick="openAudioFx()">Открыть</button>')+settingRow('Кроссфейд переходов','Плавное затухание между треками','<div class="chips">'+[0,2,4,6,8,10].map(s=>'<button class="'+((Number(state.crossfade)||0)===s?'selected':'')+'" onclick="setCrossfade('+s+')">'+(s?s+'с':'Выкл')+'</button>').join('')+'</div>')+pref('autoResume','Автопродолжение при запуске','Автоматически запускать последний трек с сохранённой позиции')+pref('reactiveWave','Волна в такт музыке','Реагировать на удары, когда доступен анализ звука. Цвета берутся из обложки.')+pref('audioOnly','Без видео','Исключить YouTube из поиска и автоматического подбора при следующем запуске трека')+pref('noClips','Фрагменты','Если полной записи нет, воспроизводить доступный отрывок',true)+pref('noAutoplay','Автопереход','Включать следующий трек после завершения',true)+settingRow('Моя волна','Характер, настроение, язык и занятие','<button onclick="tune()">Настроить</button>')+settingRow('Таймер сна',sleepAt>Date.now()?'Осталось минут · '+Math.ceil((sleepAt-Date.now())/60000):'Приостановить музыку через заданное время','<div class="chips">'+[15,30,60,0].map(m=>'<button onclick="setSleep('+m+')">'+(m?m+' мин':'Выкл.')+'</button>').join('')+'</div>'),
 player:playerPane,
 text:'<div class="wordSample">Музыка в каждом слове</div>'+settingRow('Размер шрифта','Для полноэкранного текста','<div class="chips">'+[0,22,26,30,36,42].map(n=>'<button class="'+((state.wordsSize||0)===n?'selected':'')+'" onclick="preference(&quot;wordsSize&quot;,'+n+')">'+(n||'Авто')+'</button>').join('')+'</div>')+pref('boldWords','Жирный шрифт','Выделить слова более плотным начертанием')+pref('centerWords','По центру','Выровнять строки по центру')+pref('manualScroll','Автопрокрутка','Следовать за исполнением песни',true)+settingRow('Текущий трек','Поддерживаются синхронные .lrc и обычные .txt','<button onclick="expand()">К тексту</button>'),
 privacy:pref('disableFileCovers','Обложки локальных файлов','Если файл без картинки, искать её по названию и исполнителю',true)+pref('noHistory','История поиска','Сохранять поисковые запросы на устройстве',true)+pref('noPlays','История прослушивания','Использовать прослушанные треки в волне',true)+settingRow('Поисковые запросы','Удалить список недавних поисков','<button onclick="removeHistory();notice(&quot;История очищена&quot;)">Очистить</button>')+settingRow('Облако ESLL ID',typeof isEsllIdReady==='function'&&isEsllIdReady()?(esllIdLastSyncAt?'Синхронизировано '+new Date(esllIdLastSyncAt).toLocaleString('ru'):'Подключено · '+esc(esllIdStatus.user?.email||'')):'Требуется вход через ESLL ID',typeof isEsllIdReady==='function'&&isEsllIdReady()?'<div class="chips"><button class="esllSyncBtn" onclick="manualEsllSync()">Синхронизировать</button><button onclick="logoutEsllId()">Выйти</button></div>':'<button onclick="startEsllLogin()">Войти</button>')+settingRow('Резервная копия',me?.saved?'Сохранено '+new Date(me.saved).toLocaleString('ru'):'Плейлисты, избранное и история без аудиофайлов',me?'<div class="chips"><button onclick="backup()">Сохранить</button>'+(me.saved?'<button onclick="restoreLibrary()">Объединить</button>':'')+'</div>':'<button onclick="registerName()">Создать профиль</button>'),
 keys:[['Пауза и воспроизведение','Пробел'],['Следующий или предыдущий трек','←  →'],['Поиск','/'],['Добавить в избранное','L'],['Отключить звук','M'],['Очередь','Q'],['Закрыть поиск или текст','Esc']].map(([n,k])=>settingRow(n,'','<kbd>'+k+'</kbd>')).join('')
 }
 view.innerHTML='<div class="title"><h2>Настройки</h2></div><div class="preferences"><nav>'+tabs.map(([k,icon,label])=>'<button class="nav '+(settingsPane===k?'active':'')+'" onclick="showSetting(&quot;'+k+'&quot;)">'+ic(icon)+label+'</button>').join('')+'</nav><div class="settingsContent"><h3>'+tabs.find(t=>t[0]===settingsPane)[2]+'</h3>'+content[settingsPane]+'</div></div>'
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
 await getAccount()
 if(action==='invite')notice(accountData?.links?.find(x=>x.code===code)?.accepted?'Друг добавлен':'Заявка отправлена. Ждём подтверждения.')
 if(action==='accept')notice('Друг добавлен')
 }catch(e){profileError(e)}
}
async function backup(){
 try{
 save();const {remote,lists,recent,fav}=JSON.parse(localStorage.esll1)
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
