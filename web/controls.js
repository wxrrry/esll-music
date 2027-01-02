let meterTrack=-1,beatTimes=[],lastPulse=0,baseLevel=0,mini=false,themeTrack='',lyricsJob=0
function studioPanel(){
 const bpm=tempoMap[tracks[id]?.key]
 const row=(icon,title,action)=>'<button type="button" class="studioAction" onclick="'+action+'"><span>'+ic(icon)+'</span><b>'+title+'</b>'+ic('chevron-right','studioArrow')+'</button>'
 const remaining=sleepAt>Date.now()?Math.ceil((sleepAt-Date.now())/60000):0
 const timer=[0,15,30,45,60].map(n=>'<button type="button" aria-pressed="'+(n===(remaining?sleepChoice:0))+'" aria-label="'+(n?n+' минут':'Отключить таймер')+'" onclick="chooseSleep('+n+')">'+(n?n+' мин':'Выкл')+'</button>').join('')
 modal('Студия и устройства','<div class="studioMenu">'+
 row('smartphone','ESLL Connect','openConnect()')+(typeof dc!=='undefined'&&dc.enabled?row('monitor','Discord Connect','openDiscordConnect()'):'')+
 (desktopMode?row('picture-in-picture-2','Мини-плеер','toggleMini()'):'')+
 row('palette','Оформление','customStudio()')+
 row('sliders-horizontal','Звук'+(bpm?' · '+bpm+' BPM':''),'openAudioFx()')+
 row('radio','Jam','openParty()')+row('users','Друзья и сообщения','socialHub()')+
 row('sparkles','Discover','discoverDaily()')+row('radio','Atmosphere','openAtmosphere()')+
 (typeof studioRead==='function'&&deletedLists().length?row('library','Корзина','openTrash()'):'')+
 row('chart-no-axes-column','Итоги прослушиваний','openWrapped()')+
 '</div><div class="sleepLabel">'+ic('moon')+'Таймер сна<small aria-live="polite">'+(remaining?'Осталось '+remaining+' мин':'')+'</small></div><div class="studioTimer" role="group" aria-label="Таймер сна">'+timer+'</div>','studio')
}
function chooseSleep(n){
 setSleep(n)
 studioPanel()
 pop.querySelector('.studioTimer [aria-pressed=true]')?.focus({preventScroll:true})
}
function studioBack(){
 return '<button type="button" class="studioBack" onclick="studioPanel()">'+ic('chevron-left')+'Студия</button>'
}
function selectBanner(button){
 state.banner=button.dataset.color
 for(const el of button.parentElement.children)el.setAttribute('aria-pressed',String(el===button))
 save();draw();publishMyProfileCard(true)
}
function homeSectionOrder(){
 const keys=['homeMix','homeRelease','homeMood','homeAlbums','homeRecent']
 const saved=Array.isArray(state.homeOrder)?state.homeOrder:[]
 return [...new Set([...saved.filter(k=>keys.includes(k)),...keys])]
}
function moveHome(n,d){
 const order=homeSectionOrder()
 if(!order[n]||!order[n+d])return
 ;[order[n],order[n+d]]=[order[n+d],order[n]]
 state.homeOrder=order;save();draw();customStudio()
}
function customStudio(){
 const opts=[['onlineStatus','Показывать статус в профиле',false],['adaptive','Цвета обложки',true],['motionArt','Движение обложки',true],['homeMix','Ваши миксы',true],['homeRelease','Новинки',true],['homeMood','Жанры',true],['homeAlbums','Альбомы',true],['homeRecent','История',true]]
 const toggles=rows=>'<div class="studioGroup">'+rows.map(([k,label,def])=>'<label class="studioOption"><span>'+label+'</span><input type="checkbox" role="switch" data-key="'+k+'" '+((state[k]??def)?'checked':'')+' onchange="state[this.dataset.key]=this.checked;themeTrack=String(Math.random());save();if(this.dataset.key===&quot;onlineStatus&quot;)publishMyProfileCard(true);draw()"></label>').join('')+'</div>'
 const colors=[['#cb244b','Малиновый'],['#7850ed','Фиолетовый'],['#0b9187','Бирюзовый'],['#c85311','Оранжевый'],['#2456bf','Синий']]
 const palette=colors.map(([c,title])=>'<button type="button" title="'+title+'" aria-label="'+title+'" aria-pressed="'+((state.banner||colors[0][0])===c)+'" style="--swatch:'+c+'" data-color="'+c+'" onclick="selectBanner(this)">'+ic('check')+'</button>').join('')
 modal('Оформление',studioBack()+'<div class="studioPrefs"><h3>Плеер и профиль</h3><label class="studioOption">Ширина панели<input type="range" min="60" max="96" step="4" value="'+(Number(state.panelWidth)||68)+'" oninput="state.panelWidth=+this.value;applyAppearance()" onchange="save()"></label>'+toggles(opts.slice(0,3))+'<h3>Главная</h3>'+homeSectionOrder().map((key,i,arr)=>'<div class="sectionOrder">'+toggles(opts.filter(o=>o[0]===key))+'<button aria-label="Выше" '+(!i?'disabled':'')+' onclick="moveHome('+i+',-1)">'+ic('chevron-up')+'</button><button aria-label="Ниже" '+(i===arr.length-1?'disabled':'')+' onclick="moveHome('+i+',1)">'+ic('chevron-down')+'</button></div>').join('')+'<h3>Баннер профиля</h3><div class="studioColors" role="group" aria-label="Цвет баннера">'+palette+'</div><p>Этот цвет увидят друзья в вашем профиле.</p></div>','appearance')
}
function toggleMini(){
 if(!desktopMode)return
 pop.close()
 if(!mini&&page==='words')go(previousPage)
 if(!mini&&queueDrawerOpen)toggleQueueDrawer(false)
 mini=!mini
 document.body.classList.toggle('miniWindow',mini)
 winAction(mini?'mini':'restore')
}
function estimateTempo(times){
 const intervals=times.slice(1).map((t,i)=>t-times[i]).filter(x=>x>.28&&x<1.1).sort((a,b)=>a-b)
 if(intervals.length<5)return 0
 const med=intervals[Math.floor(intervals.length/2)]
 return intervals.filter(x=>Math.abs(x-med)<.08).length>=intervals.length*.55?Math.round(60/med):0
}
function sampleStudio(){
 if(sessionListen&&!state.noPlays&&sessionListen.id===id&&isPlaying()){
  sessionListen.event.seconds++
  if(sessionListen.event.seconds%30===0)studioStore('journal',journal)
 }
}
function sampleTempo(){
 if(id<0||document.hidden||!isPlaying()||!usingAudio()||audio.paused)return
 const energy=getAudioEnergy()
 if(!energy)return
 if(id!==meterTrack){meterTrack=id;beatTimes=[];lastPulse=baseLevel=0}
 const t=audio.currentTime
 if(t<lastPulse||t-lastPulse>2){beatTimes=[];lastPulse=t}
 if(energy.kick>baseLevel*1.35+.016&&t-lastPulse>.28){
  lastPulse=t;beatTimes.push(t);if(beatTimes.length>20)beatTimes.shift()
  const tempo=estimateTempo(beatTimes),key=tracks[id].key
  if(tempo&&key&&(!tempoMap[key]||Math.abs(tempoMap[key]-tempo)>=3||beatTimes.length===12)){
   tempoMap[key]=tempo
   if(state.tempoWave&&mix&&!partyState&&beatTimes.length===12&&typeof queueUndo!=='undefined'&&!queueUndo){
    const from=queue.indexOf(id)+1
    const next=queue.slice(from).filter(n=>tempoMap[tracks[n]?.key]).sort((a,b)=>Math.abs(tempoMap[tracks[a].key]-tempo)-Math.abs(tempoMap[tracks[b].key]-tempo))[0]
    if(next!==undefined&&next!==queue[from]){
     queue.splice(queue.indexOf(next),1);queue.splice(from,0,next);syncQueueState()
    }
   }
   if(Object.keys(tempoMap).length>750)delete tempoMap[Object.keys(tempoMap)[0]]
   studioStore('tempo',tempoMap)
  }
 }
 baseLevel=baseLevel*.77+energy.kick*.23

}
function refreshStudio(){
 const body=document.body
 body.classList.toggle('motionArt',state.motionArt!==false&&!state.still&&isPlaying())
 body.classList.toggle('adaptive',state.adaptive!==false)
 const img=tracks[id]?artUrl(tracks[id]):''
 const token=id+'-'+img
 if(themeTrack!==token){
  themeTrack=token
  body.style.removeProperty('--album')
  if(img&&state.adaptive!==false)sampleArtwork(img).then(p=>{
   if(themeTrack===token&&p?.colors?.[0])body.style.setProperty('--album',p.colors[0].join(' '))
  }).catch(()=>{})
 }
 if(page==='profile')document.querySelector('.profileCover')?.style.setProperty('--banner',state.banner||'#cb244b')
}
function installStudio(){
 const wrap=document.createElement('span')
 wrap.className='waveSeek'
 seek.before(wrap);wrap.append(seek)
 document.body.insertAdjacentHTML('beforeend','<div class="miniTools" onmousedown="winDrag(event)" title="Перетащите окно"><span aria-hidden="true"></span>'+btn('maximize-2','Вернуть окно','toggleMini()')+'</div>')
 setInterval(sampleStudio,1000)
 let clock
 function startTempo(){clearInterval(clock);clock=setInterval(sampleTempo,65)}
 audio.addEventListener('playing',startTempo)
 audio.addEventListener('pause',()=>clearInterval(clock))
 audio.addEventListener('ended',()=>clearInterval(clock))
 if(!audio.paused)startTempo()
 window.addEventListener('pagehide',()=>studioStore('journal',journal))
 refreshStudio()
}
function lyricLanguage(){
 const box=document.getElementById('words')
 if(!box?.textContent.trim())return notice('Текст не найден')
 if(box.querySelector('.translation')){
  const show=box.dataset.show!=='yes'
  box.dataset.show=show?'yes':'no'
  box.classList.toggle('translated',show);return
 }
 const langs=[['en','Английский'],['ru','Русский'],['de','Немецкий'],['fr','Французский'],['es','Испанский'],['ko','Корейский'],['ja','Японский']]
 const list=key=>langs.map(([k,v])=>'<option value="'+k+'" '+(k===key?'selected':'')+'>'+v+'</option>').join('')
 const ru=/[а-яё]/i.test(box.textContent)
 modal('Перевод текста','<form class="editor languageForm" onsubmit="event.preventDefault();translateSong(this)">'+
  '<div class="languagePair"><label>Оригинал<select name="src">'+list(ru?'ru':'en')+'</select></label>'+
  '<button class="swapLang" type="button" aria-label="Поменять языки местами" onclick="swapLanguages(this.form)">'+'<span aria-hidden="true">⇄</span>'+'</button>'+
  '<label>Перевод<select name="dst">'+list(ru?'en':'ru')+'</select></label></div>'+
  '<small>По умолчанию перевод выполняет браузер. Если переводчик недоступен, можно подключить свой сервер.</small>'+
  '<details class="langServer"><summary>Сервер LibreTranslate</summary><small>Если указать адрес, текст песни будет отправлен на этот сервер.</small><input type="url" aria-label="Адрес сервера перевода" name="endpoint" placeholder="https://…/translate" oninvalid="this.parentElement.open=true"></details>'+
  '<button class="cta">Перевести</button></form>')
}
function swapLanguages(form){
 const original=form.src.value
 form.src.value=form.dst.value
 form.dst.value=original
}
async function translateSong(form){
 const src=form.src.value,dst=form.dst.value,url=form.endpoint.value.trim(),box=document.getElementById('words')
 if(!box||src===dst)return notice('Выберите два разных языка')
 const nodes=[...box.querySelectorAll('[data-line],.lyrics p')].filter(el=>el.textContent.trim())
 if(!nodes.length&&box.querySelector('.lyrics'))nodes.push(box.querySelector('.lyrics'))
 if(!nodes.length)return notice('Нет строк для перевода')
 const job=++lyricsJob
 let engine
 try{
  form.querySelector('.cta').disabled=true
  if(!url){
   if(!window.Translator)throw Error('Для этого браузера укажите адрес LibreTranslate')
   engine=await window.Translator.create({sourceLanguage:src,targetLanguage:dst})
  }else if(!url.startsWith('https://'))throw Error('Нужен адрес HTTPS')
  const texts=nodes.map(n=>n.innerText.trim()),translated=[]
  for(let i=0;i<texts.length;i+=20){
   if(job!==lyricsJob||!box.isConnected||!form.isConnected||!pop.open)return
   const batch=texts.slice(i,i+20)
   if(engine){for(const line of batch)translated.push(await engine.translate(line))}
   else{
    const r=await fetch(url,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:batch,source:src,target:dst}),signal:AbortSignal.timeout(25000)})
    const data=await r.json()
    if(!Array.isArray(data.translatedText)||data.translatedText.length!==batch.length)throw Error('Ошибка сервера перевода')
    translated.push(...data.translatedText)
   }
  }
  if(job!==lyricsJob||!box.isConnected||!form.isConnected||!pop.open)return
  nodes.forEach((el,k)=>{const sub=document.createElement('small');sub.className='translation';sub.textContent=translated[k];el.append(sub)})
  box.dataset.show='yes';box.classList.add('translated');pop.close()
 }catch(e){notice(e.message||'Перевод недоступен')}finally{engine?.destroy?.();form.querySelector('.cta').disabled=false}
}

function installPlayerTools(){
 setInterval(()=>{
  if(!document.hidden&&Date.now()-studioRead(privateStudioKey('library')+'.time',0)>86400000)saveArchive()
 },60000)
 document.addEventListener('contextmenu',e=>{
  const row=e.target.closest('[data-track],#song,.trackCaption')
  if(!row||pop.open||e.target.closest('input,textarea,a'))return
  const i=row.dataset.track===undefined?id:Number(row.dataset.track)
  if(!tracks[i])return
  e.preventDefault();options(i)
 })
 side.addEventListener('dragover',e=>{
  if(dragTrackIdx<0||!e.target.closest('[data-list]'))return
  e.preventDefault();e.dataTransfer.dropEffect='copy'
 })
 side.addEventListener('drop',e=>{
  const dest=e.target.closest('[data-list]'),i=dragTrackIdx
  if(!dest||i<0||!tracks[i])return
  e.preventDefault();onRowDragEnd()
  const list=state.lists[Number(dest.dataset.list)]
  if(!list||list.includes(i))return notice('Трек уже в плейлисте')
  if(listMetaOf(list[0]).rule)return notice('Состав задаётся правилами')
  recordList(list)
  list.push(i)
  if(save()===false){list.pop();return}
  draw();notice('Добавлено в «'+list[0]+'»')
 })
 setInterval(()=>{
  pruneMetadata()
  for(const [key,until] of failures)if(until<Date.now())failures.delete(key)
  for(const [key,entry] of clipLinks)if(entry.expires<Date.now())clipLinks.delete(key)
 },120000)
}
function openAtmosphere(){
 if(!tracks[id])return notice('Сначала выберите трек')
 modal('Atmosphere','<canvas id="sky"></canvas><div class="skyTrack"></div><div class="skyKeys">'+
 btn('skip-back','Предыдущий','step(-1)')+btn('play','Пауза или воспроизведение','toggle()')+btn('skip-forward','Далее','step(1)')+'</div>','atmosphere')
 const canvas=document.getElementById('sky'),g=canvas.getContext('2d'),label=pop.querySelector('.skyTrack')
 const motion=matchMedia('(prefers-reduced-motion: reduce)')
 let raf,last=-Infinity,phase=0
 function paint(now){
  if(!pop.open||!canvas.isConnected||document.hidden)return
  raf=requestAnimationFrame(paint)
  const still=state.still||motion.matches
  if(now-last<(still||!isPlaying()?400:32))return
  const dt=Math.min(80,now-last);last=now
  const t=tracks[id],energy=getAudioEnergy(),level=energy?.level||0
  if(!still&&isPlaying())phase+=dt*(.0007+level*.002)
  const title=t?t.artist+' — '+t.name:''
  if(label.textContent!==title)label.textContent=title
  const w=Math.min(1920,canvas.clientWidth),h=Math.round(w*canvas.clientHeight/Math.max(1,canvas.clientWidth))
  if(!w||!h)return
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  g.clearRect(0,0,w,h)
  const color=getComputedStyle(document.body).getPropertyValue('--album').trim()||'255 55 79'
  for(let j=0;j<52;j++){
   g.beginPath()
   for(let p=0;p<=180;p++){
    const u=p/180,k=Math.sin(u*Math.PI)
    const y=Math.sin(u*9+phase+j*.037)*(.15+level*.2)+Math.cos(u*17-phase*.67-j*.081)*(.055+(energy?.bass||0)*.09)
    g.lineTo(u*w,h*(.46+k*y))
   }
   g.strokeStyle='rgb('+color+' / '+(.14+j*.009)+')';g.stroke()
  }
 }
 function resume(){cancelAnimationFrame(raf);paint(performance.now())}
 document.addEventListener('visibilitychange',resume)
 const cleanup=()=>{cancelAnimationFrame(raf);document.removeEventListener('visibilitychange',resume);observer.disconnect()}
 const observer=new MutationObserver(()=>{if(!canvas.isConnected)cleanup()})
 observer.observe(pop,{childList:true})
 pop.addEventListener('close',cleanup,{once:true})
 resume()
}
function deletedLists(){
 const old=studioRead(privateStudioKey('deletedList'),null)
 if(old?.items&&studioStore(privateStudioKey('trash'),[...studioRead(privateStudioKey('trash'),[]),{...old,at:Date.now()}]))studioStore(privateStudioKey('deletedList'),null)
 const all=studioRead(privateStudioKey('trash'),[])
 const valid=all.filter(x=>x.at>Date.now()-30*86400000)
 if(valid.length!==all.length)studioStore(privateStudioKey('trash'),valid)
 return valid
}
function openTrash(){
 const entries=deletedLists()
 modal('Корзина','<p>Плейлисты хранятся 30 дней на этом устройстве.</p>'+entries.map(x=>'<button class="nav" onclick="restoreDeletedList('+x.at+')">'+ic('undo')+esc(x.name)+' · '+x.items.length+' · '+new Date(x.at).toLocaleDateString('ru')+'</button>').join(''))
}
function trashList(){
 const list=state.lists[page]
 if(!list)return
 const backup={at:Date.now(),meta:listMetaOf(list[0]),name:list[0],items:list.slice(1).map(i=>({key:tracks[i]?.key,track:netTrack(i)}))}
 if(!studioStore(privateStudioKey('trash'),[backup,...deletedLists()]))return notice('Не удалось создать копию. Плейлист сохранён.')
 state.lists.splice(page,1)
 if(state.listMeta)delete state.listMeta[list[0]]
 if(save()===false){state.lists.splice(page,0,list);(state.listMeta??={})[list[0]]=backup.meta;studioStore(privateStudioKey('trash'),deletedLists().slice(1));return}
 go('home');notice('Вернуть плейлист можно в Студии')
}
function restoreDeletedList(at){
 const backup=deletedLists().find(x=>x.at===at)
 if(!backup?.items)return
 const ids=backup.items.map(x=>x.key?tracks.findIndex(t=>t.key===x.key&&!t.removed):-1)
 backup.items.forEach((x,k)=>{if(ids[k]<0&&x.track)ids[k]=registerFriendTrack(x.track)})
 let name=backup.name,n=1
 while(state.lists.some(l=>l[0]===name))name=backup.name+' · '+(++n)
 state.lists.push([name,...ids.filter(i=>i>=0)])
 ;(state.listMeta??={})[name]=backup.meta||{}
 if(save()===false){state.lists.pop();delete state.listMeta[name];return}
 studioStore(privateStudioKey('trash'),deletedLists().filter(x=>x.at!==at));go(state.lists.length-1)
 if(ids.includes(-1))notice('Некоторые файлы больше недоступны')
}

// Only library references and preferences are archived, never device keys or login sessions.
let archiveDb
function openArchive(){
 if(!archiveDb)archiveDb=new Promise((resolve,reject)=>{
  const req=indexedDB.open('esll-library',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('snapshots')
  req.onerror=()=>reject(req.error);req.onsuccess=()=>resolve(req.result)
 })
 return archiveDb
}
async function archiveOp(owner,entry){
 const db=await openArchive()
 return new Promise((ok,fail)=>{
  const tx=db.transaction('snapshots',entry?'readwrite':'readonly')
  const store=tx.objectStore('snapshots')
  const req=store.get(owner)
  let result
  req.onsuccess=()=>{
   result=req.result||[]
   if(entry){result=[entry,...result].slice(0,7);store.put(result,owner)}
  }
  tx.oncomplete=()=>ok(result)
  tx.onabort=()=>fail(tx.error)
 })
}
async function saveArchive(manual=false){
 if((!isEsllIdReady()||!esllIdPulled||esllIdHydrating)&&!telegramOwner())return manual&&notice('Дождитесь синхронизации аккаунта')
 const owner=privateStudioKey('library')
 try{
  const snapshot=buildCloudSnapshot()
  if(!snapshot?.remote)return
  await archiveOp(owner,{at:Date.now(),snapshot})
  studioStore(owner+'.time',Date.now())
  if(manual)archivePanel()
 }catch{if(manual)notice('Хранилище недоступно')}
}
async function archivePanel(){
 const owner=privateStudioKey('library')
 try{
  const entries=await archiveOp(owner)
  if(owner!==privateStudioKey('library'))return
  modal('Резервные копии','<p>Последние семь копий на этом устройстве. Восстановление объединяет сетевые треки и плейлисты с текущими. Аудиофайлы не копируются.</p><button class="cta" onclick="saveArchive(true)">Создать копию</button>'+entries.map(x=>'<button class="nav" onclick="restoreArchive('+x.at+')">'+new Date(x.at).toLocaleString('ru')+' · '+x.snapshot.lists.length+' пл.</button>').join(''))
 }catch{notice('Хранилище недоступно')}
}
async function restoreArchive(at){
 const owner=privateStudioKey('library')
 try{
  const entry=(await archiveOp(owner)).find(x=>x.at===at)
  if(!entry||owner!==privateStudioKey('library')||(!isEsllIdReady()&&!telegramOwner()))return
  const {remote,fav,lists,listMeta={},follows=[],albums=[]}=entry.snapshot
  const ids=remote.map(t=>remember(t)),map=a=>a.map(i=>ids[i]).filter(i=>i>=0)
  const before=state
  state={...state,fav:[...new Set([...state.fav,...map(fav)])],lists:state.lists.map(l=>l.slice()),
   listMeta:{...listMeta,...state.listMeta},follows:[...new Set([...(state.follows||[]),...follows])],
   albums:[...new Map([...albums,...(state.albums||[])].map(a=>[a.name,a])).values()]}
  for(const [name,...items] of lists){
   const old=state.lists.find(l=>l[0]===name)
   if(old)old.push(...map(items).filter(i=>!old.includes(i)))
   else state.lists.push([name,...map(items)])
  }
  if(!save()){state=before;return}
  go('home');notice('Медиатека восстановлена')
 }catch{notice('Копия недоступна')}
}
