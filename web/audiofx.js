const EQ_BANDS=[32,64,125,250,500,1000,2000,4000,8000,16000]
const EQ_LABELS=['32','64','125','250','500','1K','2K','4K','8K','16K']
const EQ_PRESETS={
 flat:{name:'Ровный',gains:[0,0,0,0,0,0,0,0,0,0]},
 bass:{name:'Бас',gains:[6,5.5,4,2,0,-0.5,0,1,1.5,1]},
 electronic:{name:'Электроника',gains:[5,4,2,0,-2,1,2,3,4,4.5]},
 rock:{name:'Рок',gains:[4,3,1,-1,-1.5,0,2,3.5,4,4]},
 vocal:{name:'Вокал',gains:[-2,-1.5,-1,1.5,4,4.5,3,1,0,-1]},
 acoustic:{name:'Акустика',gains:[2,2,1,0.5,1,1.5,2.5,2,1.5,1]},
 night:{name:'Ночной',gains:[3,2,1,0,-1,0,1,0,-1.5,-2.5]}
}
const FX_MODES={
 normal:{name:'Обычный',speed:1,preserve:true,reverb:0,preset:'flat',mode8d:false},
 slowed:{name:'Slowed + Reverb',speed:0.85,preserve:false,reverb:0.42,preset:'bass',mode8d:false},
 nightcore:{name:'Nightcore',speed:1.25,preserve:false,reverb:0.08,preset:'electronic',mode8d:false},
 speedup:{name:'Speed Up',speed:1.3,preserve:true,reverb:0,preset:'flat',mode8d:false},
 audio8d:{name:'8D Audio',speed:1,preserve:true,reverb:0.22,preset:'flat',mode8d:true}
}
let levelGain=null,levelSamples=null,levelTimer
function smoothLevel(){
 if(!levelGain||!analyser||audio.paused||!state.normalize)return
 analyser.getFloatTimeDomainData(levelSamples)
 let energy=0
 for(const x of levelSamples)energy+=x*x
 const rms=Math.sqrt(energy/levelSamples.length)
 if(rms<.018)return
 const target=Math.min(1.6,Math.max(.5,.126/rms))
 levelGain.gain.setTargetAtTime(target,eqCtx.currentTime,target<levelGain.gain.value?.65:3)
}
let eqCtx=null,eqSource=null,eqFilters=[],dryGain=null,wetGain=null,convolver=null,compressor=null,panner=null,analyser=null,analyserData=null,eqFailed=false,fadeTimer=null,userVolumeBeforeFade=null,crossfadeActive=false,pan8dTimer=null,pan8dPhase=0
function isCrossfading(){return crossfadeActive}
function clampPan(v){
 const n=Number(v)
 if(!Number.isFinite(n))return 0
 return Math.round(Math.min(1,Math.max(-1,n))*100)/100
}

function clampSpeed(v){
 const n=Number(v)
 if(!Number.isFinite(n))return 1
 return Math.round(Math.min(2,Math.max(0.8,n))*100)/100
}
function clampReverb(v){
 const n=Number(v)
 if(!Number.isFinite(n))return 0
 return Math.round(Math.min(0.8,Math.max(0,n))*100)/100
}
function clampCrossfade(v){
 const n=Number(v)
 if(!Number.isFinite(n))return 0
 return Math.round(Math.min(10,Math.max(0,n)))
}
function getEqGains(){
 if(!Array.isArray(state.eqGains)||state.eqGains.length!==EQ_BANDS.length)return EQ_PRESETS.flat.gains.slice()
 return state.eqGains.map(v=>Math.max(-12,Math.min(12,Number(v)||0)))
}
let fxTrack='',fxDefaults=null
function trackFxKey(t){
 return t?.source&&t.key?'track:'+t.key:t?.fxKey||''
}
function soundSnapshot(){
 return {
  speed:clampSpeed(state.speed??1),preservesPitch:state.preservesPitch!==false,
  fxMode:state.fxMode||'',reverb:clampReverb(state.reverb??0),
  pan:clampPan(state.pan??0),mode8d:!!state.mode8d,normalize:!!state.normalize,
  eqEnabled:!!state.eqEnabled,eqPreset:state.eqPreset||'flat',eqGains:getEqGains()
 }
}
function fxShelf(){return state.trackPresets?.[fxTrack]||{active:-1,items:[]}}
function globalSound(){return fxShelf().active>=0?fxDefaults:null}
function selectTrackSound(track){
 const key=trackFxKey(track)
 if(key===fxTrack)return
 const defaults=globalSound()||soundSnapshot()
 fxTrack=key;fxDefaults=defaults
 const {items,active}=fxShelf()
 Object.assign(state,items[active]?.sound||defaults)
 applySpeed()
 if(eqCtx)applyEq()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
function storeTrackSound(items,active){
 if(!fxTrack)return
 const old=fxShelf(),before=soundSnapshot()
 state.trackPresets??={}
 if(items.length)state.trackPresets[fxTrack]={items,active}
 else delete state.trackPresets[fxTrack]
 Object.assign(state,items[active]?.sound||fxDefaults)
 if(save()===false){
  state.trackPresets[fxTrack]=old
  Object.assign(state,before)
  return
 }
 applySpeed();applyEq()
 if(pop.open&&mode==='audiofx')openAudioFx()
 return true
}
function saveTrackSound(label){
 const sound=soundSnapshot()
 const name=(label||'').trim().slice(0,40)||FX_MODES[sound.fxMode]?.name||'Мой звук'
 const items=fxShelf().items.slice()
 let index=items.findIndex(v=>v.name.toLowerCase()===name.toLowerCase())
 if(index<0)index=items.length
 items[index]={name,sound}
 if(storeTrackSound(items,index))notice('Для этого трека сохранён пресет «'+name+'»')
}
function useTrackSound(index){
 const {items}=fxShelf()
 if(index===-1||items[index])storeTrackSound(items,index)
}
function deleteTrackSound(index){
 const {items,active}=fxShelf()
 if(!items[index])return
 storeTrackSound(items.filter((_,k)=>k!==index),active===index?-1:active-(index<active?1:0))
}
function soundShelfHtml(){
 if(!fxTrack||!tracks[id])return ''
 const {items,active}=fxShelf()
 const chips=items.map((item,k)=>'<div class="pinnedSound"><button type="button" class="'+(k===active?'selected':'')+'" aria-pressed="'+(k===active)+'" onclick="useTrackSound('+k+')">'+esc(item.name)+'</button>'+btn('x','Удалить пресет','deleteTrackSound('+k+')')+'</div>').join('')
 const hint=FX_MODES[state.fxMode]?.name||'Мой звук'
 return '<section class="trackSound"><div class="soundTitle">'+art(id)+'<div class="cut"><b>'+esc(tracks[id].name)+'</b><small>'+(items[active]?'При запуске · '+esc(items[active].name):'Общие настройки звука')+'</small></div></div>'+
  (chips?'<div class="chips"><button type="button" class="'+(active<0?'selected':'')+'" onclick="useTrackSound(-1)">Общий звук</button>'+chips+'</div>':'')+
  '<form onsubmit="event.preventDefault();saveTrackSound(this.presetName.value)"><input name="presetName" maxlength="40" autocomplete="off" aria-label="Название пресета" placeholder="'+esc(hint)+'"><button class="cta" type="submit">'+ic('bookmark')+'Сохранить для трека</button></form></section>'
}
function fxActive(){
 return Math.abs(clampSpeed(state.speed??1)-1)>0.005||clampReverb(state.reverb??0)>0.01||!!state.eqEnabled||!!state.normalize||!!state.mode8d||Math.abs(clampPan(state.pan??0))>0.02
}
function eqCanProcessUrl(src){
 if(!src)return false
 if(src.startsWith('blob:')||src.startsWith('data:'))return true
 try{
  const u=new URL(src,location.href)
  if(u.origin===location.origin)return true
  if(u.hostname==='api.audius.co')return true
  return false
 }catch{return false}
}
// A MediaElementAudioSourceNode cannot be detached on lock. Avoid it for visuals alone.
function reactiveAudioGraph(){
 return state.reactiveWave!==false&&!(typeof isWebMode==='function'&&isWebMode()&&
  (window.matchMedia?.('(pointer: coarse)')?.matches||/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)))
}
function prepareAudioCors(url){
 if(typeof audio==='undefined')return
 const needGraph=!!state.eqEnabled||clampReverb(state.reverb??0)>0.01||reactiveAudioGraph()
 if(needGraph&&eqCanProcessUrl(url))audio.crossOrigin='anonymous'
 else if(!eqSource)audio.removeAttribute('crossorigin')
}
function createReverbIR(ctx,duration=2.3,decay=2.6){
 const rate=ctx.sampleRate
 const len=Math.max(1,Math.floor(rate*duration))
 const impulse=ctx.createBuffer(2,len,rate)
 for(let ch=0;ch<2;ch++){
  const data=impulse.getChannelData(ch)
  for(let i=0;i<len;i++){
   const env=Math.pow(1-i/len,decay)
   data[i]=(Math.random()*2-1)*env
  }
 }
 return impulse
}
function applySpeed(){
 const rate=clampSpeed(state.speed??1)
 const preserve=state.preservesPitch!==false
 if(typeof audio!=='undefined'){
  try{
   audio.playbackRate=rate
   if('preservesPitch' in audio)audio.preservesPitch=preserve
   if('mozPreservesPitch' in audio)audio.mozPreservesPitch=preserve
   if('webkitPreservesPitch' in audio)audio.webkitPreservesPitch=preserve
  }catch{}
 }
 if(typeof remote!=='undefined'&&remote?.setPlaybackRate){
  try{remote.setPlaybackRate(rate)}catch{}
 }
 updateFxButton()
}
function ensureEqGraph(){
 if(eqFailed)return false
 if(eqCtx)return true
 const src=audio.currentSrc||audio.src
 if(src&&!eqCanProcessUrl(src))return false
 try{
  const AC=window.AudioContext||window.webkitAudioContext
  if(!AC)return false
  eqCtx=new AC()
  if(src&&eqCanProcessUrl(src)&&!audio.crossOrigin)audio.crossOrigin='anonymous'
  eqSource=eqCtx.createMediaElementSource(audio)
  eqFilters=EQ_BANDS.map(freq=>{
   const f=eqCtx.createBiquadFilter()
   f.type='peaking'
   f.frequency.value=freq
   f.Q.value=1.4
   f.gain.value=0
   return f
  })
  let node=eqSource
  for(const f of eqFilters){node.connect(f);node=f}
  dryGain=eqCtx.createGain()
  wetGain=eqCtx.createGain()
  convolver=eqCtx.createConvolver()
  convolver.buffer=createReverbIR(eqCtx)
  compressor=eqCtx.createDynamicsCompressor()
  compressor.threshold.value=-20
  compressor.knee.value=18
  compressor.ratio.value=1
  compressor.attack.value=0.01
  compressor.release.value=0.18
  panner=eqCtx.createStereoPanner?eqCtx.createStereoPanner():null
  analyser=eqCtx.createAnalyser()
  analyser.fftSize=1024
  analyser.smoothingTimeConstant=0.18
  analyserData=new Float32Array(analyser.frequencyBinCount)

  dryGain.gain.value=1
  wetGain.gain.value=0
  node.connect(dryGain)
  node.connect(convolver)
  convolver.connect(wetGain)
  dryGain.connect(compressor)
  wetGain.connect(compressor)
  if(panner){compressor.connect(panner);panner.connect(analyser)}
  else compressor.connect(analyser)
  levelSamples=new Float32Array(analyser.fftSize)
  levelGain=eqCtx.createGain()
  analyser.connect(levelGain);levelGain.connect(eqCtx.destination)
  audio.addEventListener('loadstart',()=>{levelGain.gain.cancelScheduledValues(eqCtx.currentTime);levelGain.gain.value=1})
  return true
 }catch(e){
  console.warn('AudioFX unavailable:',e)
  eqFailed=true
  return false
 }
}
function applyReverb(){
 const wet=clampReverb(state.reverb??0)
 if(wet>0.01&&ensureEqGraph()){
  if(eqCtx.state==='suspended')eqCtx.resume().catch(()=>{})
 }
 if(dryGain&&wetGain){
  dryGain.gain.value=1-wet*0.35
  wetGain.gain.value=wet
 }
 updateFxButton()
}
function applyNormalize(){
 clearInterval(levelTimer)
 if(state.normalize)levelTimer=setInterval(smoothLevel,250)
 else if(levelGain)levelGain.gain.setTargetAtTime(1,eqCtx.currentTime,.05)
 if(state.normalize&&ensureEqGraph()){
  if(eqCtx.state==='suspended')eqCtx.resume().catch(()=>{})
 }
 if(compressor){
  compressor.threshold.value=state.normalize?-22:0
  compressor.ratio.value=state.normalize?4.5:1
  compressor.knee.value=state.normalize?22:0
 }
 updateFxButton()
}
function applyPan(){
 clearInterval(pan8dTimer);pan8dTimer=null
 const need=!!state.mode8d||Math.abs(clampPan(state.pan??0))>0.01
 if(need&&ensureEqGraph()){
  if(eqCtx.state==='suspended')eqCtx.resume().catch(()=>{})
 }
 if(!panner)return updateFxButton()
 if(state.mode8d){
  pan8dTimer=setInterval(()=>{
   if(!panner||!state.mode8d){clearInterval(pan8dTimer);pan8dTimer=null;return}
   if(typeof isPlaying==='function'&&!isPlaying())return
   pan8dPhase+=0.055
   panner.pan.value=Math.sin(pan8dPhase)*0.88
  },60)
 }else{
  panner.pan.value=clampPan(state.pan??0)
 }
 updateFxButton()
}
function toggleNormalize(){
 state.normalize=!state.normalize
 save();applyNormalize()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
function toggle8d(){
 state.mode8d=!state.mode8d
 if(state.mode8d&&clampReverb(state.reverb??0)<0.12)state.reverb=0.22
 save();applyReverb();applyPan()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
function setPan(v){
 state.pan=clampPan(v)
 state.mode8d=false
 save();applyPan()
 const lbl=document.getElementById('panVal')
 if(lbl)lbl.textContent=state.pan===0?'C':(state.pan<0?'L '+Math.round(Math.abs(state.pan)*100)+'%':'R '+Math.round(state.pan*100)+'%')
}
function applyEq(){
 const enabled=!!state.eqEnabled
 const gains=getEqGains()
 const needGraph=enabled||clampReverb(state.reverb??0)>0.01||!!state.normalize||!!state.mode8d||Math.abs(clampPan(state.pan??0))>0.01||(reactiveAudioGraph()&&eqCanProcessUrl(audio.currentSrc||audio.src))
 if(needGraph&&ensureEqGraph()){
  if(eqCtx.state==='suspended')eqCtx.resume().catch(()=>{})
 }
 if(eqFilters.length){
  eqFilters.forEach((f,k)=>f.gain.value=enabled?gains[k]:0)
 }
 applyReverb();applyNormalize();applyPan()
 updateFxButton()
}
function getAudioEnergy(){
 if(!analyser||!analyserData||!eqCtx||eqCtx.state!=='running')return null
 if(typeof isPlaying==='function'&&!isPlaying())return null
 try{
  if(audio.paused||audio.seeking||audio.readyState<2)return null
  analyser.getFloatFrequencyData(analyserData)
  const binHz=eqCtx.sampleRate/analyser.fftSize
  const n=Math.min(analyserData.length,Math.floor(12000/binHz))
  let bass=0,mid=0,high=0,kick=0
  const bEnd=Math.max(1,Math.round(220/binHz))
  const mEnd=Math.max(bEnd+1,Math.round(2400/binHz))
  for(let i=0;i<n;i++){
   const db=analyserData[i]
   // Track transients before the display bands saturate on mastered tracks.
   if(i>0&&i*binHz<=180)kick=Math.max(kick,Math.pow(10,db/40))
   const v=Math.max(0,Math.min(1,(db+85)/65))
   if(i<bEnd)bass+=v
   else if(i<mEnd)mid+=v
   else high+=v
  }
  bass/=bEnd;mid/=(mEnd-bEnd);high/=(n-mEnd)
  return {bass,mid,high,kick,level:Math.min(1,bass*0.55+mid*0.35+high*0.1)}
 }catch{return null}
}
function setSpeed(val){
 state.speed=clampSpeed(val)
 state.fxMode='custom'
 save();applySpeed()
 const lbl=document.getElementById('speedVal')
 if(lbl)lbl.textContent=state.speed.toFixed(2).replace(/\.?0+$/,'')+'×'
 const rng=document.getElementById('speedRange')
 if(rng){rng.value=state.speed;rng.style.setProperty('--v',((state.speed-0.8)/1.2*100)+'%')}
 document.querySelectorAll('.speedChip').forEach(b=>b.classList.toggle('selected',Math.abs(Number(b.dataset.rate)-state.speed)<0.01))
 document.querySelectorAll('.fxModeChip').forEach(b=>b.classList.remove('selected'))
}
function setReverb(val){
 state.reverb=clampReverb(val)
 state.fxMode='custom'
 save();applyReverb()
 const lbl=document.getElementById('reverbVal')
 if(lbl)lbl.textContent=Math.round(state.reverb*100)+'%'
 const rng=document.getElementById('reverbRange')
 if(rng){rng.value=state.reverb;rng.style.setProperty('--v',(state.reverb/0.8*100)+'%')}
 document.querySelectorAll('.fxModeChip').forEach(b=>b.classList.remove('selected'))
}
function setCrossfade(sec){
 state.autoFade=false
 state.crossfade=clampCrossfade(sec)
 if(!state.crossfade&&crossfadeActive){stopOverlap();clearInterval(fadeTimer);fadeTimer=null;audio.volume=Number(localStorage.volume??.7);crossfadeActive=false}
 save()
 if(pop.open&&mode==='audiofx')openAudioFx()
 else if(typeof page!=='undefined'&&page==='settings')draw()
}
function setFxMode(key){
 const m=FX_MODES[key]
 if(!m)return
 state.fxMode=key
 state.speed=m.speed
 state.preservesPitch=m.preserve
 state.reverb=m.reverb
 state.mode8d=!!m.mode8d
 if(!m.mode8d)state.pan=0
 if(m.preset&&EQ_PRESETS[m.preset]){
  state.eqPreset=m.preset
  state.eqGains=EQ_PRESETS[m.preset].gains.slice()
  state.eqEnabled=m.preset!=='flat'
 }
 save();applySpeed();applyEq()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
function togglePreservePitch(){
 state.preservesPitch=state.preservesPitch===false
 state.fxMode='custom'
 save();applySpeed()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
function toggleEq(){
 state.eqEnabled=!state.eqEnabled
 save();applyEq()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
function setEqBand(index,val){
 const gains=getEqGains()
 gains[index]=Math.max(-12,Math.min(12,Number(val)||0))
 state.eqGains=gains
 state.eqPreset='custom'
 if(!state.eqEnabled)state.eqEnabled=true
 save();applyEq()
 const graph=document.getElementById('eqGraph')
 if(graph)graph.outerHTML=curveHtml()
 const readout=document.getElementById('eqVal'+index)
 if(readout)readout.textContent=(gains[index]>0?'+':'')+Math.round(gains[index])
 document.querySelectorAll('.eqPreset').forEach(b=>b.classList.remove('selected'))
}
function applyEqPreset(key){
 const preset=EQ_PRESETS[key]
 if(!preset)return
 state.eqPreset=key
 state.eqGains=preset.gains.slice()
 state.eqEnabled=true
 save();applyEq()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
function resetAudioFx(){
 state.fxMode='normal'
 state.speed=1
 state.reverb=0
 state.pan=0
 state.mode8d=false
 state.normalize=false
 state.preservesPitch=true
 state.eqPreset='flat'
 state.eqGains=EQ_PRESETS.flat.gains.slice()
 state.eqEnabled=false
 save();applySpeed();applyEq()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
// Overlap only directly playable files. Embedded players retain their own controls.
let overlap=null
function stopOverlap(){
 if(!overlap)return
 overlap.pause();overlap.removeAttribute('src');overlap.load();overlap=null
}
function blendNext(sec,left,base){
 if(typeof queue==='undefined'||typeof partyState!=='undefined'&&partyState||state.noAutoplay||repeatMode()==='one'||audio.muted||audio.seeking||audio.duration<sec*2)return
 const next=queue[queue.indexOf(id)+1],track=tracks[next]
 if(!track)return
 const source=offlineEntry(track),url=source?'/api/offline/file/'+source.id:!track.source&&track.url
 if(!url)return
 if(overlap&&overlap.next!==next)stopOverlap()
 if(!overlap){
  const element=new Audio(url)
  overlap=element
  element.next=next
  element.volume=0
  const shelf=state.trackPresets?.[trackFxKey(track)]
  const sound=shelf?.items[shelf.active]?.sound||globalSound()||state
  element.playbackRate=clampSpeed(sound.speed??1)
  element.preservesPitch=sound.preservesPitch!==false
  element.play().catch(()=>{if(overlap===element)stopOverlap()})
 }
 overlap.volume=Math.min(1,Math.max(0,base*(1-left/sec)))
}
function runFadeIn(){
 if(overlap&&overlap.next===id){
  const pos=overlap.currentTime
  stopOverlap()
  const resume=()=>{if(pos>0&&Number.isFinite(audio.duration)&&pos<audio.duration)audio.currentTime=pos}
  if(audio.readyState>=1)resume()
  else audio.addEventListener('loadedmetadata',resume,{once:true})
  audio.volume=Number(localStorage.volume??.7)
  return
 }
 const sec=clampCrossfade(state.crossfade??0)
 if(!sec||typeof audio==='undefined')return
 clearInterval(fadeTimer)
 const target=Math.max(0,Math.min(1,Number(localStorage.volume??.7)))
 if(audio.muted||target<=0)return
 userVolumeBeforeFade=target
 crossfadeActive=true
 audio.volume=0
 const startAt=Date.now(),durMs=Math.min(sec,4)*1000
 fadeTimer=setInterval(()=>{
  const p=Math.min(1,(Date.now()-startAt)/durMs)
  if(audio.paused||p>=1){
   clearInterval(fadeTimer);fadeTimer=null
   audio.volume=userVolumeBeforeFade??target
   userVolumeBeforeFade=null
   crossfadeActive=false
   return
  }
  audio.volume=target*p
 },60)
}
function transitionTime(){
 const fallback=clampCrossfade(state.crossfade??0)
 if(!state.autoFade||typeof queue==='undefined')return fallback
 const n=queue[queue.indexOf(id)+1]
 if(!tracks[n]||!tracks[id])return 0
 const a=songTempo(id),b=songTempo(n)
 return a&&b?(Math.abs(a-b)<10?6:Math.abs(a-b)>26?2:4):4
}
function handleCrossfadeTail(){
 const sec=transitionTime()
 if(!sec||fadeTimer||typeof audio==='undefined'||!audio.duration||audio.paused)return
 const left=audio.duration-audio.currentTime
 if(left>0&&left<=sec){
  const base=Number(localStorage.volume??.7)
  crossfadeActive=true
  audio.volume=Math.max(0,base*(left/sec))
  blendNext(sec,left,base)
 }else if(crossfadeActive&&left>sec){
  stopOverlap()
  audio.volume=Number(localStorage.volume??.7)
  crossfadeActive=false
 }
}
function updateFxButton(){
 const b=document.getElementById('fxBtn')
 if(!b)return
 const active=fxActive()
 b.classList.toggle('on',active)
 const speed=clampSpeed(state.speed??1)
 const rev=Math.round(clampReverb(state.reverb??0)*100)
 b.title=active?('Скорость '+speed+'×'+(rev?' · Реверб '+rev+'%':'')+(state.eqEnabled?' · EQ':'')):'Скорость, реверб и эквалайзер'
 const {items,active:pin}=fxShelf()
 if(items[pin])b.title=items[pin].name+' · '+b.title
 const input=document.querySelector?.('.trackSound input')
 if(input)input.placeholder=FX_MODES[state.fxMode]?.name||'Мой звук'
}
function eqStatusNote(){
 if(!state.eqEnabled&&clampReverb(state.reverb??0)<=0.01)return 'Включите эквалайзер, ревербератор или выберите готовый режим (Slowed + Reverb / Nightcore).'
 if(id>=0&&tracks[id]?.source&&!usingAudio())return 'Для встроенного плеера SoundCloud/YouTube доступна только скорость; реверб, EQ и живая волна работают для локальных файлов, офлайна и Audius.'
 if(eqFailed)return 'Браузер ограничил обработку звука для текущего источника.'
 const src=audio.currentSrc||audio.src
 if(src&&!eqCanProcessUrl(src))return 'Этот внешний поток не поддерживает Web Audio обработку (локальные файлы, офлайн и Audius работают).'
 return 'Web Audio обработка и живой анализатор частот активны.'
}
function openAudioFx(){
 const speed=clampSpeed(state.speed??1)
 const rev=clampReverb(state.reverb??0)
 const cf=clampCrossfade(state.crossfade??0)
 const preserve=state.preservesPitch!==false
 const enabled=!!state.eqEnabled
 const gains=getEqGains()
 const preset=state.eqPreset||'flat'
 const curMode=state.fxMode||''
 const modeChips=Object.entries(FX_MODES).map(([k,m])=>'<button type="button" class="fxModeChip '+(curMode===k?'selected':'')+'" onclick="setFxMode(&quot;'+k+'&quot;)">'+m.name+'</button>').join('')
 const speedChips=[0.8,1,1.25,1.5,2].map(r=>'<button type="button" class="speedChip '+(Math.abs(speed-r)<0.01?'selected':'')+'" data-rate="'+r+'" onclick="setSpeed('+r+')">'+r+'×</button>').join('')
 const cfChips=[0,2,4,6,8,10].map(s=>'<button type="button" class="'+(!state.autoFade&&cf===s?'selected':'')+'" onclick="setCrossfade('+s+')">'+(s?s+'с':'Выкл')+'</button>').join('')
 const presetChips=Object.entries(EQ_PRESETS).map(([k,p])=>'<button type="button" class="eqPreset '+(preset===k&&enabled?'selected':'')+'" onclick="applyEqPreset(&quot;'+k+'&quot;)">'+p.name+'</button>').join('')
 const bands=EQ_BANDS.map((freq,k)=>{
  const g=gains[k]
  return '<div class="eqBand"><span class="eqDb" id="eqVal'+k+'">'+(g>0?'+':'')+Math.round(g)+'</span><div class="eqTrack"><input type="range" min="-12" max="12" step="0.5" value="'+g+'" aria-label="'+EQ_LABELS[k]+' Гц" oninput="setEqBand('+k+',this.value)"></div><small>'+EQ_LABELS[k]+'</small></div>'
 }).join('')
 const html=soundInspector()+'<div class="fxSection">'
  +'<div class="fxHead"><b>Режимы звучания</b></div>'
  +'<div class="chips">'+modeChips+'</div>'+soundShelfHtml()
  +'</div>'
  +'<div class="fxSection">'
  +'<div class="fxHead"><b>Скорость воспроизведения</b><span class="fxBadge" id="speedVal">'+speed.toFixed(2).replace(/\.?0+$/,'')+'×</span></div>'
  +'<input type="range" id="speedRange" min="0.8" max="2" step="0.05" value="'+speed+'" style="--v:'+((speed-0.8)/1.2*100)+'%" aria-label="Скорость трека" oninput="setSpeed(this.value)">'
  +'<div class="fxLimits"><span>0.8×</span><span>1.0×</span><span>2.0×</span></div>'
  +'<div class="chips">'+speedChips+'</div>'
  +'<div class="fxToggle"><span>Сохранять тональность</span><button type="button" class="switch '+(preserve?'checked':'')+'" role="switch" aria-checked="'+preserve+'" onclick="togglePreservePitch()"><i></i></button></div>'
  +'<div class="fxHead" style="margin-top:14px"><b>Реверберация (Reverb)</b><span class="fxBadge" id="reverbVal">'+Math.round(rev*100)+'%</span></div>'
  +'<input type="range" id="reverbRange" min="0" max="0.8" step="0.02" value="'+rev+'" style="--v:'+(rev/0.8*100)+'%" aria-label="Реверберация" oninput="setReverb(this.value)">'
  +'<div class="fxHead" style="margin-top:14px"><b>Кроссфейд переходов</b></div>'
  +'<div class="chips">'+cfChips+'<button class="'+(state.autoFade?'selected':'')+'" onclick="state.autoFade=true;state.crossfade=4;save();openAudioFx()">Авто · по темпу</button></div>'
  +'<div class="fxToggle"><span>Нормализация громкости</span><button type="button" class="switch '+(state.normalize?'checked':'')+'" role="switch" aria-checked="'+!!state.normalize+'" onclick="toggleNormalize()"><i></i></button></div>'
  +'<div class="fxToggle"><span>8D-эффект (вращение звука)</span><button type="button" class="switch '+(state.mode8d?'checked':'')+'" role="switch" aria-checked="'+!!state.mode8d+'" onclick="toggle8d()"><i></i></button></div>'
  +'<div class="fxHead" style="margin-top:12px"><b>Баланс L / R</b><span class="fxBadge" id="panVal">'+(clampPan(state.pan??0)===0?'C':(clampPan(state.pan??0)<0?'L '+Math.round(Math.abs(clampPan(state.pan??0))*100)+'%':'R '+Math.round(clampPan(state.pan??0)*100)+'%'))+'</span></div>'
  +'<input type="range" id="panRange" min="-1" max="1" step="0.05" value="'+clampPan(state.pan??0)+'" style="--v:'+((clampPan(state.pan??0)+1)/2*100)+'%" aria-label="Баланс L/R" oninput="setPan(this.value)">'
  +'</div>'
  +'<div class="fxSection">'
  +'<div class="fxHead"><b>Эквалайзер</b><button type="button" class="switch '+(enabled?'checked':'')+'" role="switch" aria-label="Включить эквалайзер" aria-checked="'+enabled+'" onclick="toggleEq()"><i></i></button></div>'
  +'<div class="chips eqPresets">'+presetChips+'</div>'
  +curveHtml()+'<div class="eqGrid">'+bands+'</div>'
  +'<small class="fxNote">'+esc(eqStatusNote())+'</small>'
  +'</div>'
  +'<div class="fxFooter"><button type="button" onclick="resetAudioFx()">'+ic('rotate-ccw')+'Сбросить</button><button type="button" class="cta" onclick="pop.close()">Готово</button></div>'
 modal('Звук, скорость и эквалайзер',html,'audiofx')
}
function initAudioFx(){
 if(typeof audio!=='undefined'){
  audio.addEventListener('loadedmetadata',applySpeed)
  audio.addEventListener('timeupdate',handleCrossfadeTail)
  audio.addEventListener('play',()=>{
   applySpeed()
   if(eqCtx||fxActive()||(state.reactiveWave!==false&&eqCanProcessUrl(audio.currentSrc||audio.src)))applyEq()
   runFadeIn()
  })
  audio.addEventListener('pause',()=>{if(!audio.ended)stopOverlap()})
  audio.addEventListener('ended',()=>{if(crossfadeActive)audio.volume=Number(localStorage.volume??.7);if(fadeTimer){clearInterval(fadeTimer);fadeTimer=null}if(userVolumeBeforeFade!==null){audio.volume=userVolumeBeforeFade;userVolumeBeforeFade=null}crossfadeActive=false})
 }
 applySpeed()
 updateFxButton()
}
window.addEventListener('load',initAudioFx)

function curveHtml(){
 const points=getEqGains().map((g,k)=>(15+k*30)+','+(28-2*g)).join(' ')
 return '<svg id="eqGraph" viewBox="0 0 300 56" style="width:100%;height:64px" preserveAspectRatio="none" aria-label="Усиление по частотам"><path stroke="#ffffff30" d="M0 28H300"/><polyline fill="none" stroke="#ff465a" stroke-linejoin="round" stroke-width="2" points="'+points+'"/></svg>'
}
function soundInspector(){
 const t=tracks[id],v=t&&resolved(id)
 const off=t&&offlineEntry(t),local=off||activeFile||(!t?.source?t:null)
 const kb=local?.size&&audio.duration>0?Math.round(local.size*8/audio.duration/1000):Number(v?.bitrateKbps||v?.kbps)
 const info=[local&&!local.ytDirect?'На устройстве':v?provider(v):'',kb>0?kb+' кбит/с':'',local?.codec||v?.codec,eqCtx?.sampleRate?'Вывод '+eqCtx.sampleRate+' Гц':''].filter(Boolean)
 return '<div class="fxSection"><b>Качество записи</b><div class="chips">'+[['auto','Авто'],['economy','Экономия'],['high','Высокое'],['max','Максимум']].map(([key,title])=>'<button class="'+((state.quality||'auto')===key?'selected':'')+'" data-quality="'+key+'" onclick="state.quality=this.dataset.quality;save();openAudioFx()">'+title+'</button>').join('')+'</div><small>Предпочтение при подборе версии с известным битрейтом. Экономия отключает загрузку аудио наперёд.</small>'+(info.length?'<p>'+esc(info.join(' · '))+'</p>':'')+'</div>'
}
