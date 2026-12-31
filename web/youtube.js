// The iframe lives outside #view, which is rebuilt on every player state change.
let youtubeAPI,youtubeUnavailableUntil=0
function youtubeBlocked(){return youtubeUnavailableUntil>Date.now()}
function loadYouTube(){
 if(window.YT?.Player)return Promise.resolve(window.YT)
 if(youtubeAPI)return youtubeAPI
 youtubeAPI=new Promise((resolve,reject)=>{
  const script=document.createElement('script')
  const timer=setTimeout(()=>script.onerror(),6000)
  script.src='https://www.youtube.com/iframe_api'
  window.onYouTubeIframeAPIReady=()=>{clearTimeout(timer);resolve(window.YT)}
  script.onerror=()=>{clearTimeout(timer);script.remove();youtubeAPI=null;youtubeUnavailableUntil=Date.now()+10*60000;reject(Error('YouTube недоступен'))}
  document.head.append(script)
 })
 return youtubeAPI
}
function endYouTube(){
 const dock=document.getElementById('videoDock')
 if(!dock)return
 dock.remove()
 document.body.classList.remove('videoMode')
}
function syncVideoSlot(){
 const dock=document.getElementById?.('videoDock')
 if(!dock||!dock.style)return
 const slot=typeof page!=='undefined'&&page==='settings'&&typeof settingsPane!=='undefined'&&settingsPane==='player'
  ?document.getElementById('ytPlayerSlot')
  :null
 if(slot&&slot.getBoundingClientRect){
  const r=slot.getBoundingClientRect()
  if(r.width>40&&r.height>40){
   dock.classList?.add?.('inSettingsSlot')
   dock.style.left=Math.round(r.left)+'px'
   dock.style.top=Math.round(r.top)+'px'
   dock.style.width=Math.round(r.width)+'px'
   dock.style.height=Math.round(r.height)+'px'
   dock.style.bottom='auto'
   dock.style.right='auto'
   return
  }
 }
 dock.classList?.remove?.('inSettingsSlot')
 dock.style.left=''
 dock.style.top=''
 dock.style.width=''
 dock.style.height=''
 dock.style.bottom=''
 dock.style.right=''
}
if(typeof window!=='undefined'&&window.addEventListener){
 window.addEventListener('resize',syncVideoSlot)
 window.addEventListener('load',()=>{const v=document.getElementById('view');if(v)v.addEventListener('scroll',syncVideoSlot,{passive:true})})
}
function dismissVideo(){
 if(!document.getElementById('videoDock'))return
 resolveJob++;starting=false;playNote.hidden=true;closeOnline();draw()
}
async function tryDirectYouTubeAudio(i,t,valid){
 if(typeof fetch!=='function'||typeof audio==='undefined'||!t?.ref)return false
 const YT_RELAY_ORIGIN='https://music.esllstudio.ru'
 const bases=(typeof desktopMode!=='undefined'&&desktopMode)?[YT_RELAY_ORIGIN,'']:['']
 let data=null,streamUrl=''
 for(const base of bases){
  try{
   const r=await fetch(base+'/api/yt-audio?id='+encodeURIComponent(t.ref),{signal:AbortSignal.timeout(12000)})
   if(!r.headers?.get?.('content-type')?.includes('json'))continue
   const candidate=await r.json()
   if(!valid())return false
   if(candidate?.ok&&candidate.url){
    data=candidate
    streamUrl=/^https?:\/\//i.test(candidate.url)?candidate.url:(base+candidate.url)
    break
   }
  }catch{
   if(!valid())return false
  }
 }
 if(!valid()||!data||!streamUrl)return false
 try{
  activeFile={url:streamUrl,ytDirect:true}
  loadedAudio=i
  if(typeof prepareAudioCors==='function')prepareAudioCors(streamUrl)
  const fail=()=>{if(valid()&&activeFile?.ytDirect){activeFile=null;closeOnline();retryRecording(i,t)}}
  const onTimeout=()=>{
   if(!valid()||!activeFile?.ytDirect)return
   if(!audio.paused&&audio.currentTime>0.2){starting=false;draw();return}
   fail()
  }
  audio.onerror=fail
  clockTimer=setTimeout(onTimeout,15000)
  audio.src=streamUrl
  await (typeof partyLaunch==='function'?partyLaunch(()=>audio.play()):audio.play())
  if(valid()&&!audio.paused&&audio.currentTime>0.2){
   clearTimeout(clockTimer)
   if(typeof stalledTimer!=='undefined')clearTimeout(stalledTimer)
  }
  return true
 }catch(e){
  if(e?.name==='NotAllowedError'&&valid()){
   starting=false;clearTimeout(clockTimer);draw()
   if(typeof notice==='function')notice('Нажмите ▶ ещё раз, чтобы включить звук')
   return true
  }
  return false
 }
}
async function playYouTube(i,t,token){
 const valid=()=>token===playerSeq&&i===id
 if(await tryDirectYouTubeAudio(i,t,valid))return
 if(!valid())return
 const dock=document.createElement('section')
 dock.id='videoDock'
 dock.innerHTML='<div class="videoBar"><a href="'+esc(original(t))+'" target="_blank" rel="noopener noreferrer">YouTube ↗</a>'+btn('x','Закрыть видео','dismissVideo()')+'</div><div id="videoFrame"></div>'
 document.body.append(dock)
 document.body.classList.add('videoMode')
 syncVideoSlot()
 draw()
 const fail=(reason)=>{
  if(!valid())return
  const code=reason?.data||reason?.message||'тайм-аут'
  console.warn('YouTube playback:',code)
  closeOnline()
  retryRecording(i,t)
 }
 try{
  const yt=await loadYouTube()
  if(!valid())return
  let player,ready=false
  const tick=()=>{
   if(!valid()||!ready)return
   const seconds=player.getCurrentTime(),duration=player.getDuration()
   if(duration>0)updateTime(seconds||0,duration)
  }
  const blocked=()=>{
   if(!valid()||remotePlaying)return
   clearTimeout(clockTimer);starting=false;dock.classList?.add?.('videoReveal');draw()
   notice('Для запуска нажмите ▶ в видео YouTube')
  }
  const change=({data})=>{
   if(!valid())return
   clearInterval(positionPoll)
   if(data===1){
    clearTimeout(clockTimer);dock.classList?.remove?.('videoReveal');onlineState(true);tick();positionPoll=setInterval(tick,400)
   }else if(data===2){
    clearTimeout(clockTimer);starting=false;onlineState(false);tick();draw()
   }else if(data===0){
    onlineState(false)
    const rm=typeof repeatMode==='function'?repeatMode():(repeat?'one':'off')
    if(rm==='one'){player.seekTo(0,true);player.playVideo()}else advanceQueue()
   }
  }
  clockTimer=setTimeout(()=>{
   if(!valid())return
   try{if(player?.getPlayerState?.()===1||player?.getCurrentTime?.()>0.2){starting=false;draw();return}}catch{}
   fail()
  },15000)
  const frame=document.createElement('iframe')
  frame.id='videoFrame';frame.title='YouTube'
  frame.allow='autoplay; encrypted-media; picture-in-picture; fullscreen'
  frame.referrerPolicy='no-referrer-when-downgrade'
  const autoplay=typeof partyDeadline==='function'&&partyDeadline()>Date.now()?0:1
  frame.src='https://www.youtube.com/embed/'+t.ref+'?'+new URLSearchParams({enablejsapi:'1',autoplay:String(autoplay),origin:location.origin,playsinline:'1',rel:'0'})
  document.getElementById('videoFrame').replaceWith(frame)
  player=new yt.Player(frame,{
   width:'100%',height:'100%',videoId:t.ref,
   playerVars:{autoplay,origin:location.origin,playsinline:1,controls:1,rel:0},
   events:{
    onReady:()=>{
     if(!valid())return
     ready=true;syncVolume();if(typeof state!=='undefined'&&player.setPlaybackRate)try{player.setPlaybackRate(Math.max(0.8,Math.min(2,Number(state.speed)||1)))}catch{};if(typeof partyLaunch==='function')partyLaunch(()=>player.playVideo());else player.playVideo()
    },
    onAutoplayBlocked:blocked,onStateChange:change,onError:fail
   }
  })
  remote={
   toggle(){if(!ready)return;remotePlaying?player.pauseVideo():player.playVideo()},
   pause(){if(ready)player.pauseVideo()},
   destroy(){player.destroy()},
   seekTo(ms){if(ready)player.seekTo(ms/1000,true)},
   setVolume(v){if(!ready)return;player.setVolume(Math.round(v));if(v===0)player.mute();else player.unMute()},
   setPlaybackRate(r){if(!ready||!player.setPlaybackRate)return;try{player.setPlaybackRate(r)}catch{}}
  }
 }catch(e){fail(e)}
}
