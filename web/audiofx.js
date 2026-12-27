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
let eqCtx=null,eqSource=null,eqFilters=[],eqFailed=false

function clampSpeed(v){
 const n=Number(v)
 if(!Number.isFinite(n))return 1
 return Math.round(Math.min(2,Math.max(0.8,n))*100)/100
}
function getEqGains(){
 if(!Array.isArray(state.eqGains)||state.eqGains.length!==EQ_BANDS.length)return EQ_PRESETS.flat.gains.slice()
 return state.eqGains.map(v=>Math.max(-12,Math.min(12,Number(v)||0)))
}
function fxActive(){
 return Math.abs(clampSpeed(state.speed??1)-1)>0.005||!!state.eqEnabled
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
function prepareAudioCors(url){
 if(typeof audio==='undefined')return
 if(state.eqEnabled&&eqCanProcessUrl(url))audio.crossOrigin='anonymous'
 else if(!eqSource)audio.removeAttribute('crossorigin')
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
  node.connect(eqCtx.destination)
  return true
 }catch(e){
  console.warn('EQ unavailable:',e)
  eqFailed=true
  return false
 }
}
function applyEq(){
 const enabled=!!state.eqEnabled
 const gains=getEqGains()
 if(enabled){
  if(ensureEqGraph()){
   if(eqCtx.state==='suspended')eqCtx.resume().catch(()=>{})
   eqFilters.forEach((f,k)=>f.gain.value=gains[k])
  }
 }else if(eqFilters.length){
  eqFilters.forEach(f=>f.gain.value=0)
 }
 updateFxButton()
}
function setSpeed(val){
 state.speed=clampSpeed(val)
 save();applySpeed()
 const lbl=document.getElementById('speedVal')
 if(lbl)lbl.textContent=state.speed.toFixed(2).replace(/\.?0+$/,'')+'×'
 const rng=document.getElementById('speedRange')
 if(rng){rng.value=state.speed;rng.style.setProperty('--v',((state.speed-0.8)/1.2*100)+'%')}
 document.querySelectorAll('.speedChip').forEach(b=>b.classList.toggle('selected',Math.abs(Number(b.dataset.rate)-state.speed)<0.01))
}
function togglePreservePitch(){
 state.preservesPitch=state.preservesPitch===false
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
 state.speed=1
 state.preservesPitch=true
 state.eqPreset='flat'
 state.eqGains=EQ_PRESETS.flat.gains.slice()
 state.eqEnabled=false
 save();applySpeed();applyEq()
 if(pop.open&&mode==='audiofx')openAudioFx()
}
function updateFxButton(){
 const b=document.getElementById('fxBtn')
 if(!b)return
 const active=fxActive()
 b.classList.toggle('on',active)
 const speed=clampSpeed(state.speed??1)
 b.title=active?('Скорость '+speed+'×'+(state.eqEnabled?' · EQ':'')):'Скорость и эквалайзер'
}
function eqStatusNote(){
 if(!state.eqEnabled)return 'Включите эквалайзер для настройки частот.'
 if(id>=0&&tracks[id]?.source&&!usingAudio())return 'Для встроенного плеера SoundCloud/YouTube доступна только скорость; эквалайзер работает для локальных файлов и Audius.'
 if(eqFailed)return 'Браузер ограничил обработку звука для текущего источника.'
 const src=audio.currentSrc||audio.src
 if(src&&!eqCanProcessUrl(src))return 'Этот внешний поток не поддерживает Web Audio EQ (локальные файлы и Audius работают).'
 return '10-полосный эквалайзер активен.'
}
function openAudioFx(){
 const speed=clampSpeed(state.speed??1)
 const preserve=state.preservesPitch!==false
 const enabled=!!state.eqEnabled
 const gains=getEqGains()
 const preset=state.eqPreset||'flat'
 const speedChips=[0.8,1,1.25,1.5,2].map(r=>'<button type="button" class="speedChip '+(Math.abs(speed-r)<0.01?'selected':'')+'" data-rate="'+r+'" onclick="setSpeed('+r+')">'+r+'×</button>').join('')
 const presetChips=Object.entries(EQ_PRESETS).map(([k,p])=>'<button type="button" class="eqPreset '+(preset===k&&enabled?'selected':'')+'" onclick="applyEqPreset(&quot;'+k+'&quot;)">'+p.name+'</button>').join('')
 const bands=EQ_BANDS.map((freq,k)=>{
  const g=gains[k]
  return '<div class="eqBand"><span class="eqDb" id="eqVal'+k+'">'+(g>0?'+':'')+Math.round(g)+'</span><div class="eqTrack"><input type="range" min="-12" max="12" step="0.5" value="'+g+'" aria-label="'+EQ_LABELS[k]+' Гц" oninput="setEqBand('+k+',this.value)"></div><small>'+EQ_LABELS[k]+'</small></div>'
 }).join('')
 const html='<div class="fxSection">'
  +'<div class="fxHead"><b>Скорость воспроизведения</b><span class="fxBadge" id="speedVal">'+speed.toFixed(2).replace(/\.?0+$/,'')+'×</span></div>'
  +'<input type="range" id="speedRange" min="0.8" max="2" step="0.05" value="'+speed+'" style="--v:'+((speed-0.8)/1.2*100)+'%" aria-label="Скорость трека" oninput="setSpeed(this.value)">'
  +'<div class="fxLimits"><span>0.8×</span><span>1.0×</span><span>2.0×</span></div>'
  +'<div class="chips">'+speedChips+'</div>'
  +'<div class="fxToggle"><span>Сохранять тональность</span><button type="button" class="switch '+(preserve?'checked':'')+'" role="switch" aria-checked="'+preserve+'" onclick="togglePreservePitch()"><i></i></button></div>'
  +'</div>'
  +'<div class="fxSection">'
  +'<div class="fxHead"><b>Эквалайзер</b><button type="button" class="switch '+(enabled?'checked':'')+'" role="switch" aria-label="Включить эквалайзер" aria-checked="'+enabled+'" onclick="toggleEq()"><i></i></button></div>'
  +'<div class="chips eqPresets">'+presetChips+'</div>'
  +'<div class="eqGrid">'+bands+'</div>'
  +'<small class="fxNote">'+esc(eqStatusNote())+'</small>'
  +'</div>'
  +'<div class="fxFooter"><button type="button" onclick="resetAudioFx()">'+ic('rotate-ccw')+'Сбросить</button><button type="button" class="cta" onclick="pop.close()">Готово</button></div>'
 modal('Скорость и эквалайзер',html,'audiofx')
}
function initAudioFx(){
 if(typeof audio!=='undefined'){
  audio.addEventListener('loadedmetadata',applySpeed)
  audio.addEventListener('play',()=>{applySpeed();if(state.eqEnabled)applyEq()})
 }
 applySpeed()
 updateFxButton()
}
window.addEventListener('load',initAudioFx)
