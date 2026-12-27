// Animation time is integrated, so a change of playback speed never jumps to another phase.
function advanceRibbon(s,dt,playing,energy){
 const step=Math.min(.05,Math.max(0,dt))
 const follow=(a,b,k)=>a+(b-a)*(1-Math.exp(-step*k))
 s.speed=follow(s.speed,playing?1.03:.46,3.8)
 s.bass=follow(s.bass,energy?.bass||0,(energy?.bass||0)>s.bass?14:4)
 s.mid=follow(s.mid,energy?.mid||0,7)
 s.high=follow(s.high,energy?.high||0,10)
 s.phase+=step*(s.speed+.38*s.bass)
}
function paintRibbon(ctx,w,h,s,color){
 const {sin,cos,PI}=Math,t=s.phase,b=s.bass
 const n=Math.max(80,Math.min(190,Math.ceil(w/4)))
 const unit=Math.min(w/680,h/260)
 ctx.clearRect(0,0,w,h)
 ctx.save()
 ctx.globalCompositeOperation='lighter'
 ctx.lineCap='round'
 const glow=ctx.createRadialGradient(w*.56,h*.5,0,w*.56,h*.5,w*.48)
 glow.addColorStop(0,color);glow.addColorStop(1,'transparent')
 ctx.fillStyle=glow;ctx.globalAlpha=.105+.1*b
 ctx.fillRect(0,0,w,h)
 ctx.strokeStyle=color
 // Two folded sheets, sampled along their length. All the parallel curves share the same envelope.
 for(let layer=1;layer>=0;layer--){
  const lines=layer?17:36
  const p=t*(layer?-.64:1)+layer*2.35
  const amp=layer?.59:.88
  const strip=[]
  for(let i=0;i<=n;i++){
   const x=i/n,u=2*PI*x
   const taper=Math.pow(Math.max(0,sin(PI*x)),.84)
   const center=.5+amp*taper*((.175+.06*b)*sin(1.48*u-p)+.068*cos(2.2*u+p*.38))
   const fold=amp*taper*(.184+.075*b)*cos(1.24*u-p*.54+.32)
   const curve=amp*taper*(.10+.04*s.mid)*sin(1.72*u+p*.62)
   const ripple=taper*(.008+.015*s.high)*sin(u*4-p*1.6)
   strip.push([x*w,h*center,h*fold,h*curve,h*ripple])
  }
  for(let j=0;j<lines;j++){
   const v=j/(lines-1)*2-1,skew=v*v-.36
   ctx.beginPath()
   for(let i=0;i<=n;i++){
    const a=strip[i]
    const y=a[1]+a[2]*v+a[3]*skew+a[4]*v*v*v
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
    ctx.lineWidth=Math.max(1.25,unit*(1.55+light*.66+b*.45))
    ctx.globalAlpha=.38+light*.34
    ctx.stroke()
   }
  }
 }
 ctx.restore()
}

function mountRibbon(){
 const motion=matchMedia('(prefers-reduced-motion: reduce)')
 const s={phase:1.55,speed:.46,bass:0,mid:0,high:0}
 let canvas,ctx,last=0,raf=0,onScreen=false,dirty=true,w=0,h=0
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
  if(lyrics){
   view.style.setProperty('--beat',String(1+(energy?s.bass*.048:0)))
  }else if(canvas&&ctx&&w&&h){
   if(dirty){
    const dpr=Math.min(devicePixelRatio||1,1.75)
    const width=Math.round(w*dpr),height=Math.round(h*dpr)
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
    ctx.setTransform(dpr,0,0,dpr,0,0)
   }
   paintRibbon(ctx,w,h,s,state.accent||'#ff394b')
  }
  dirty=false
  if(!pausedMotion&&(!lyrics||energy))raf=requestAnimationFrame(tick)
 }
 const resize=new ResizeObserver(()=>{if(canvas){w=canvas.clientWidth;h=canvas.clientHeight;wake()}})
 const visibility=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.target===canvas){onScreen=entry.isIntersecting;last=0;wake()}
 })
 motion.addEventListener('change',wake)
 document.addEventListener('visibilitychange',()=>{last=0;wake()})
 return ()=>{
  const next=document.getElementById('ribbon')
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
