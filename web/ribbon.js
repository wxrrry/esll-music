// Compare the short bass envelope with its recent floor. A sustained note
// should only trigger once, even if its absolute level is high.
function followBeat(s,dt,kick){
 if(!Number.isFinite(kick)||dt>.18){
  s.floor=undefined;s.hold=0;s.pulse=0
  return
 }
 const step=Math.max(0,dt)
 s.pulse=(s.pulse||0)*Math.exp(-step*8)
 s.hold=Math.max(0,(s.hold||0)-step)
 if(s.floor===undefined){s.floor=kick;return}
 const rise=kick-s.floor
 if(!s.hold&&rise>Math.max(.018,s.floor*.32)){
  s.pulse=Math.min(1,rise/(.09+s.floor*.55))
  s.hold=.17
 }
 s.floor+=rise*(1-Math.exp(-step*(rise>0?13:7)))
}

// Cluster hues instead of averaging the whole cover to grey.
function coverPalette(pixels){
 const bins=Array.from({length:18},()=>[0,0,0,0])
 let total=0
 for(let i=0;i<pixels.length;i+=4){
  const r=pixels[i],g=pixels[i+1],b=pixels[i+2]
  const max=Math.max(r,g,b),min=Math.min(r,g,b),range=max-min
  if(pixels[i+3]<128||max<26||range<14||range/max<.14)continue
  const hue=max===r?(g-b)/range:max===g?2+(b-r)/range:4+(r-g)/range
  const bin=bins[(Math.round(hue*3)+18)%18]
  const weight=range*range/max
  bin[0]+=weight;bin[1]+=weight*r;bin[2]+=weight*g;bin[3]+=weight*b
  total+=weight
 }
 if(total<pixels.length*.08)return [[200,208,222],[146,154,169]]
 const main=bins.reduce((a,b)=>a[0]>=b[0]?a:b)
 const index=bins.indexOf(main)
 const secondary=bins.filter((b,i)=>Math.abs(i-index)>1&&Math.abs(i-index)<17)
  .sort((a,b)=>b[0]-a[0])[0]
 function lighten(bin){
  const rgb=bin.slice(1),lo=Math.min(...rgb),hi=Math.max(...rgb)
  const base=Math.min(168,Math.max(58,lo/hi*255))
  const out=rgb.map(v=>base+(255-base)*(v-lo)/(hi-lo))
  const lum=.21*out[0]+.72*out[1]+.07*out[2]
  return out.map(v=>Math.round(v+(255-v)*Math.max(0,(132-lum)/(255-lum))))
 }
 const a=lighten(main)
 return [a,secondary[0]>main[0]*.1?lighten(secondary):a.map(v=>Math.round(v*.65+89))]
}

async function sampleArtwork(url){
 const image=new Image()
 image.referrerPolicy='no-referrer'
 image.crossOrigin='anonymous'
 image.src=url
 const sample=document.createElement('canvas')
 sample.width=sample.height=32
 const c=sample.getContext('2d',{willReadFrequently:true})
 try{
  await image.decode()
  c.drawImage(image,0,0,32,32)
  return {colors:coverPalette(c.getImageData(0,0,32,32).data)}
 }catch{
  // Some CDNs permit display only. Composite a soft texture without reading pixels.
  const art=new Image()
  art.referrerPolicy='no-referrer'
  art.src=url
  await art.decode()
  c.filter='blur(4px) saturate(170%) brightness(165%)'
  c.drawImage(art,-6,-6,44,44)
  return {colors:[[220,225,230],[160,168,176]],texture:sample}
 }
}

function accentPalette(hex){
 const color=/^#[0-9a-f]{6}$/i.test(hex)?hex:'#ff394b'
 const rgb=color.slice(1).match(/../g).map(x=>parseInt(x,16))
 return [rgb,rgb]
}
function blendPalette(a,b,t){
 return b.map((rgb,i)=>rgb.map((v,k)=>Math.round(a[i][k]+(v-a[i][k])*t)))
}

// Animation time is integrated, so a change of playback speed never jumps to another phase.
function advanceRibbon(s,dt,playing,energy){
 followBeat(s,dt,energy?.kick)
 const step=Math.min(.05,Math.max(0,dt))
 const follow=(a,b,k)=>a+(b-a)*(1-Math.exp(-step*k))
 s.speed=follow(s.speed,playing?1.03:.46,3.8)
 s.bass=follow(s.bass,energy?.bass||0,(energy?.bass||0)>s.bass?14:4)
 s.mid=follow(s.mid,energy?.mid||0,7)
 s.high=follow(s.high,energy?.high||0,10)
 s.phase+=step*(s.speed+.38*s.bass+1.55*s.pulse)
}
function paintRibbon(ctx,w,h,s,color,alt,texture){
 const {sin,cos,PI}=Math,t=s.phase,b=s.bass
 const pulse=s.pulse||0
 const n=Math.max(80,Math.min(190,Math.ceil(w/4)))
 const unit=Math.min(w/680,h/260)
 ctx.clearRect(0,0,w,h)
 ctx.save()
 ctx.globalCompositeOperation='lighter'
 ctx.lineCap='round'
 const glow=ctx.createRadialGradient(w*.56,h*.5,0,w*.56,h*.5,w*.48)
 glow.addColorStop(0,color);glow.addColorStop(1,'transparent')
 ctx.fillStyle=glow;ctx.globalAlpha=.105+.1*b+.14*pulse
 ctx.fillRect(0,0,w,h)
 const ink=ctx.createLinearGradient(0,0,w,h*.32)
 ink.addColorStop(0,alt);ink.addColorStop(.52+.1*sin(t*.7),color);ink.addColorStop(1,alt)
 ctx.strokeStyle=ink
 // Two folded sheets, sampled along their length. All the parallel curves share the same envelope.
 for(let layer=1;layer>=0;layer--){
  const lines=layer?17:36
  const p=t*(layer?-.64:1)+layer*2.35
  const amp=(layer?.59:.88)*(1+.12*pulse)
  const strip=[]
  for(let i=0;i<=n;i++){
   const x=i/n,u=2*PI*x
   const taper=Math.pow(Math.max(0,sin(PI*x)),.84)
   const center=.5+amp*taper*((.175+.06*b)*sin(1.48*u-p)+.068*cos(2.2*u+p*.38))
   const fold=amp*taper*(.184+.065*b+.06*pulse)*cos(1.24*u-p*.54+.32)
   const curve=amp*taper*(.10+.04*s.mid)*sin(1.72*u+p*.62)
   const ripple=taper*(.008+.015*s.high)*sin(u*4-p*1.6)
   strip.push([x*w,h*center,h*fold,h*curve,h*ripple])
  }
  for(let j=0;j<lines;j++){
   const v=j/(lines-1)*2-1,skew=v*v-.36
   ctx.beginPath()
   for(let i=0;i<=n;i++){
    const a=strip[i]
    const raw=a[1]+a[2]*v+a[3]*skew+a[4]*v*v*v
    const dy=raw/h-.5
    const y=Math.abs(dy)<.38?raw:h*(.5+Math.sign(dy)*(.38+.11*Math.tanh((Math.abs(dy)-.38)/.11)))
    if(i===0)ctx.moveTo(a[0],y)
    else ctx.lineTo(a[0],y)
   }
   const edge=j===0||j===lines-1
   const light=.5+.5*cos(v*3.2+p*.54)
   ctx.setLineDash([])
   ctx.lineWidth=Math.max(.56,unit*(edge?1.15:.74))
   ctx.globalAlpha=(layer?.09:.18)*(.6+light*.83)+(edge?.18:0)
   ctx.stroke()
   if(!layer){
    ctx.setLineDash([.1,Math.max(3,4.7*unit)])
    ctx.lineDashOffset=-t*9+j*.44
    ctx.lineWidth=Math.max(1.25,unit*(1.55+light*.66+b*.45+pulse*.52))
    ctx.globalAlpha=.38+light*.34+pulse*.19
    ctx.stroke()
   }
  }
 }
 if(texture){
  ctx.globalCompositeOperation='source-atop'
  ctx.globalAlpha=.8
  ctx.drawImage(texture,0,0,w,h)
 }
 ctx.restore()
}

function mountRibbon(){
 const motion=matchMedia('(prefers-reduced-motion: reduce)')
 const s={phase:1.55,speed:.46,bass:0,mid:0,high:0}
 let canvas,ctx,last=0,raf=0,onScreen=false,dirty=true,w=0,h=0
 let url,accent,track=-1,revision=0,texture
 let current=accentPalette(state.accent),from=current,target=current,since=0
 function setColors(colors,art){
  from=current;target=colors;texture=art;since=performance.now()
  wake()
 }
 function artwork(){
  if(track!==id){track=id;followBeat(s,0,null);s.bass=s.mid=s.high=0}
  const next=artUrl(tracks[id])
  if(next===url&&(next||accent===state.accent))return
  url=next;accent=state.accent
  const ticket=++revision
  if(!url){setColors(accentPalette(state.accent));return}
  sampleArtwork(url).then(({colors,texture})=>{
   if(ticket===revision)setColors(colors,texture)
  }).catch(()=>{if(ticket===revision)setColors(accentPalette(state.accent))})
 }
 const still=()=>motion.matches||!!state.still
 function wake(){
  dirty=true
  if(!raf&&!document.hidden)raf=requestAnimationFrame(tick)
 }
 function tick(now){
  raf=0
  if(document.hidden)return
  const lyrics=page==='words'
  if(!lyrics&&!onScreen)return
  const pausedMotion=still()
  const playing=isPlaying()
  const dt=last?(now-last)/1000:0
  if(!dirty&&dt<(playing?1/65:1/33)){raf=requestAnimationFrame(tick);return}
  last=now
  const energy=playing&&!pausedMotion&&state.reactiveWave!==false?getAudioEnergy():null
  if(!pausedMotion)advanceRibbon(s,dt,playing,energy)
  else {s.bass=s.mid=s.high=0;followBeat(s,0,null)}
  if(lyrics){
   view.style.setProperty('--beat',String(1+(energy?s.bass*.024+s.pulse*.04:0)))
  }else if(canvas&&ctx&&w&&h){
   if(dirty){
    const dpr=Math.min(devicePixelRatio||1,1.75)
    const width=Math.round(w*dpr),height=Math.round(h*dpr)
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
    ctx.setTransform(dpr,0,0,dpr,0,0)
   }
   let blend=pausedMotion?1:Math.min(1,Math.max(0,(now-since)/820))
   current=blend===1?target:blendPalette(from,target,blend*blend*(3-2*blend))
   const [main,alt]=current.map(v=>'rgb('+v.join(',')+')')
   if(dirty||from!==target){
    view.style.setProperty('--wave-main',main)
    view.style.setProperty('--wave-alt',alt)
    if(blend===1)from=target
   }
   paintRibbon(ctx,w,h,s,main,alt,texture)
  }
  dirty=false
  if(!pausedMotion&&(!lyrics||playing&&state.reactiveWave!==false&&!audio.paused))raf=requestAnimationFrame(tick)
 }
 const resize=new ResizeObserver(()=>{if(canvas){w=canvas.clientWidth;h=canvas.clientHeight;wake()}})
 const visibility=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.target===canvas){onScreen=entry.isIntersecting;last=0;wake()}
 })
 motion.addEventListener('change',wake)
 document.addEventListener('visibilitychange',()=>{last=0;wake()})
 return ()=>{
  const next=document.getElementById('ribbon')
  if(!next){
   view.style.removeProperty('--wave-main')
   view.style.removeProperty('--wave-alt')
  }
  if(next)artwork()
  else if(track!==id){revision++;url=undefined}
  if(next!==canvas){
   visibility.disconnect();resize.disconnect()
   canvas=next;ctx=next?.getContext('2d');onScreen=!!next
   if(next){
    w=next.clientWidth;h=next.clientHeight
    visibility.observe(next);resize.observe(next)
   }
  }
  wake()
 }
}
