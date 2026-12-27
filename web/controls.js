let meterTrack=-1,peaks=[],beatTimes=[],lastPulse=0,baseLevel=0,mini=false,themeTrack='',lyricsJob=0
function studioPanel(){
 const bpm=tempoMap[tracks[id]?.key]
 const row=(icon,title,action)=>'<button type="button" class="studioAction" onclick="'+action+'"><span>'+ic(icon)+'</span><b>'+title+'</b>'+ic('chevron-right','studioArrow')+'</button>'
 const remaining=sleepAt>Date.now()?Math.ceil((sleepAt-Date.now())/60000):0
 const timer=[0,15,30,45,60].map(n=>'<button type="button" aria-pressed="'+(n===(remaining?sleepChoice:0))+'" aria-label="'+(n?n+' минут':'Отключить таймер')+'" onclick="chooseSleep('+n+')">'+(n?n+' мин':'Выкл')+'</button>').join('')
 modal('Студия и устройства','<div class="studioMenu">'+
 row('smartphone','ESLL Connect','openConnect()')+
 (desktopMode?row('picture-in-picture-2','Мини-плеер','toggleMini()'):'')+
 row('palette','Оформление','customStudio()')+
 row('sliders-horizontal','Звук'+(bpm?' · '+bpm+' BPM':''),'openAudioFx()')+
 row('radio','Jam','openParty()')+row('users','Друзья и сообщения','socialHub()')+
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
function customStudio(){
 const opts=[['onlineStatus','Показывать статус в профиле',false],['adaptive','Цвета обложки',true],['motionArt','Движение обложки',true],['showPeaks','Аудиоволна на перемотке',true],['homeMix','Ваши миксы',true],['homeRelease','Новинки',true],['homeMood','Жанры',true],['homeAlbums','Альбомы',true],['homeRecent','История',true]]
 const toggles=rows=>'<div class="studioGroup">'+rows.map(([k,label,def])=>'<label class="studioOption"><span>'+label+'</span><input type="checkbox" role="switch" data-key="'+k+'" '+((state[k]??def)?'checked':'')+' onchange="state[this.dataset.key]=this.checked;themeTrack=String(Math.random());save();if(this.dataset.key===&quot;onlineStatus&quot;)publishMyProfileCard(true);draw()"></label>').join('')+'</div>'
 const colors=[['#cb244b','Малиновый'],['#7850ed','Фиолетовый'],['#0b9187','Бирюзовый'],['#c85311','Оранжевый'],['#2456bf','Синий']]
 const palette=colors.map(([c,title])=>'<button type="button" title="'+title+'" aria-label="'+title+'" aria-pressed="'+((state.banner||colors[0][0])===c)+'" style="--swatch:'+c+'" data-color="'+c+'" onclick="selectBanner(this)">'+ic('check')+'</button>').join('')
 modal('Оформление',studioBack()+'<div class="studioPrefs"><h3>Плеер и профиль</h3>'+toggles(opts.slice(0,4))+'<h3>Главная</h3>'+toggles(opts.slice(4))+'<h3>Баннер профиля</h3><div class="studioColors" role="group" aria-label="Цвет баннера">'+palette+'</div><p>Этот цвет увидят друзья в вашем профиле.</p></div>','appearance')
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
function drawMeter(){
 if(id<0||document.hidden||!isPlaying()||!usingAudio()||audio.paused)return
 const energy=getAudioEnergy()
 if(!energy)return
 if(id!==meterTrack){meterTrack=id;beatTimes=[];peaks=[];lastPulse=baseLevel=0}
 const t=audio.currentTime
 if(t<lastPulse||t-lastPulse>2){beatTimes=[];lastPulse=t}
 if(energy.kick>baseLevel*1.35+.016&&t-lastPulse>.28){
  lastPulse=t;beatTimes.push(t);if(beatTimes.length>20)beatTimes.shift()
  const tempo=estimateTempo(beatTimes),key=tracks[id].key
  if(tempo&&key&&(tempoMap[key]!==tempo||beatTimes.length===12)){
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
 if(state.showPeaks===false||!Number.isFinite(audio.duration)||!audio.duration)return
 const at=Math.floor(t/audio.duration*160)
 peaks[at]=Math.max(peaks[at]||0,energy.level)
 const c=document.getElementById('peakMeter')
 if(c)c.hidden=false
 if(!c||!c.offsetWidth||c.dataset.at===id+':'+at)return
 c.dataset.at=id+':'+at
 const g=c.getContext('2d')
 g.clearRect(0,0,640,40)
 for(let k=0;k<160;k++){
  const h=peaks[k]?Math.min(40,5+peaks[k]*44):3
  g.fillStyle=k<=at?'#ffffffb0':'#ffffff35'
  g.fillRect(k*4,20-h/2,2,h)
 }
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
 const c=document.getElementById('peakMeter')
 if(c){
  c.hidden=state.showPeaks===false||id!==meterTrack||!usingAudio()
  if(id!==meterTrack)c.getContext('2d').clearRect(0,0,640,40)
 }
}
function installStudio(){
 const wrap=document.createElement('span')
 wrap.className='waveSeek'
 seek.before(wrap);wrap.append(seek)
 const c=document.createElement('canvas');c.width=640;c.height=40;c.id='peakMeter';c.hidden=true
 wrap.prepend(c)
 document.body.insertAdjacentHTML('beforeend','<div class="miniTools" onmousedown="winDrag(event)">'+btn('maximize-2','Вернуть окно','toggleMini()')+'</div>')
 setInterval(sampleStudio,1000)
 let clock
 function startMeter(){clearInterval(clock);clock=setInterval(drawMeter,65)}
 audio.addEventListener('playing',startMeter)
 audio.addEventListener('pause',()=>clearInterval(clock))
 audio.addEventListener('ended',()=>clearInterval(clock))
 if(!audio.paused)startMeter()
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
 modal('Перевод текста','<form class="editor" onsubmit="event.preventDefault();translateSong(this)"><label>Оригинал<select name="src">'+list(/[а-яё]/i.test(box.textContent)?'ru':'en')+'</select></label><label>Перевод<select name="dst">'+list(/[а-яё]/i.test(box.textContent)?'en':'ru')+'</select></label><small>Используется встроенный переводчик браузера. Если он недоступен, можно указать собственный сервер LibreTranslate. При указании адреса текст уйдёт на этот сервер.</small><input type="url" name="endpoint" placeholder="https://…/translate"><button class="cta">Перевести</button></form>')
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
  form.querySelector('button').disabled=true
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
 }catch(e){notice(e.message||'Перевод недоступен')}finally{engine?.destroy?.();form.querySelector('button').disabled=false}
}
