import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs'
import {createContext,runInContext} from 'node:vm'
import {spawn} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')
const style=read('web/style.css'),studio=read('web/studio.css'),release=read('web/release.css'),css=read('web/discord-connect.css')
const network=read('web/network.js'),connect=read('web/discord-connect.js')
const links=[...read('web/index.html').matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map(m=>m[1])
const cssAll=links.map(f=>read('web/'+f)).join('\n')
const presetAccents=['#ff3549','#ff792c','#af7aff','#7ddfb3','#75baff']
function rgb(hex){return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)}
function luminance(c){return c.map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0)}
function whiteContrast(c){return 1.05/(luminance(c)+.05)}
function mix(a,b,percent){return a.map((v,i)=>v*percent+b[i]*(1-percent))}

test('device dialog explicit foreground overrides the real global hover cascade',()=>{
 assert.match(style,/button:hover\{color:var\(--red\)\}/)
 assert.match(studio,/\.deviceAction\{[^}]*background:var\(--red\);color:white/)
 assert.match(studio,/\.deviceAction:hover,[^{]+\{filter:brightness\([^)]*\)\}/)
 assert.ok(links.indexOf('discord-connect.css')>links.indexOf('studio.css'))
 assert.match(css,/#pop:has\(\.dcMenu\) button,\s*#pop \.dcPairSession button\{\s*color:#f4f4f7/)
 assert.match(css,/#pop:has\(\.dcMenu\) button:not\(:disabled\):is\(:hover,:focus-visible,:active\),\s*#pop \.dcPairSession button:not\(:disabled\):is\(:hover,:focus-visible,:active\)\{\s*color:#fff/)
 assert.match(css,/#pop:has\(\.dcMenu\) :is\(\.deviceAction:not\(\.disconnect\),\.cta\):not\(:disabled\):is\(:hover,:focus-visible\),\s*#pop \.dcPairSession [^\n]+,\s*#pop \.dcConnectCta:not\(:disabled\):is\(:hover,:focus-visible\)\{\s*background:var\(--dc-cta-hover\);color:#fff;filter:none/)
 assert.match(css,/#pop:has\(\.dcMenu\) \.deviceAction\.disconnect:not\(:disabled\):is\(:hover,:focus-visible,:active\),\s*#pop \.dcPairSession [^\n]+\{\s*background:[^;]+;color:#ffe1e5;filter:none/)
 assert.match(connect,/if\(!dc.enabled&&!dc.unknown&&!s\)return '<div class="deviceSetup dcMenu">/)
})
test('actual two Connect buttons use scoped home-style geometry, not pair submit or disconnect',()=>{
 assert.match(network,/<button class="deviceAction dcConnectCta" type="button" onclick="openDiscordConnect\(\)">['+]\+?ic\('monitor'\)\+'Discord Connect<\/button>/)
 assert.match(network,/<button class="deviceAction dcConnectCta" type="button" onclick="beginConnect\(\)">['+]\+?ic\('key-round'\)\+'Создать ключ<\/button>/)
 assert.equal((network.match(/class="deviceAction dcConnectCta"/g)||[]).length,2)
 assert.match(network,/class="deviceSetup dcPairSession"/)
 assert.match(css,/#pop \.dcPairSession :is\(\.deviceAction:not\(\.disconnect\),\.remoteKeys button:nth-child\(2\)\)/)
 assert.match(css,/\.chips button\.selected\{[^}]*color-mix\(in srgb,var\(--red,#ff3549\) 18%,transparent\)/)
 assert.match(network,/<button type="submit" class="deviceAction">Подключить<\/button>/)
 assert.match(network,/<button class="deviceAction disconnect" onclick="endConnect\(\)">Отключить<\/button>/)
 assert.match(release,/\.hero \.cta\{[^}]*height:40px/)
 assert.match(css,/#pop \.dcConnectCta,\s*#pop \.dcAuthActions>\.dcConnectCta,\s*\.dcSettings \.dcAuthActions>\.dcConnectCta\{[^}]*width:auto[^}]*height:40px[^}]*border-radius:10px[^}]*box-shadow:0 6px 24px/)
})
test('Discord authorization uses compact home CTA in modal and settings, plus compact retry/confirm',()=>{
 for(const fixture of [discordFixture('initial'),discordFixture('pending'),discordFixture('confirm'),discordFixture('expired'),discordFixture('settings')]){
  assert.match(fixture,/class="dcAuthActions">/)
  assert.match(fixture,/class="dcConnectCta" type="button" onclick="discord(?:Link|AuthConfirm|AuthReopen)\(\)"/)
  assert.doesNotMatch(fixture,/class="(?:deviceAction|cta)"[^>]*onclick="discord(?:Link|AuthConfirm|AuthReopen)/)
 }
 assert.match(css,/\.dcAuth\{[^}]*border:0[^}]*background:transparent/)
 assert.match(css,/\.dcAuthActions\{[^}]*justify-content:flex-start[^}]*flex-wrap:wrap/)
 assert.match(css,/\.dcSettings \.dcAuthActions>\.dcConnectCta\{[^}]*background:var\(--red\);color:#fff[^}]*height:40px[^}]*padding:0 26px/)
 assert.match(css,/\.dcSettings \.dcAuthActions>\.dcConnectCta:not\(:disabled\):is\(:hover,:focus-visible\)\{\s*background:#ff5465;color:#fff/)
})
test('fallback accent fills keep white letters readable across every selectable theme',()=>{
 for(const accent of presetAccents)assert.ok(read('web/profile.js').includes(accent),accent)
 const percentages=[...css.matchAll(/--dc-cta-(?:base|hover|active):color-mix\(in srgb,var\(--red,#ff3549\) (\d+)%,#151517\)/g)].map(m=>Number(m[1])/100)
 assert.equal(percentages.length,3)
 for(const color of presetAccents)for(const weight of percentages)assert.ok(whiteContrast(mix(rgb(color),rgb('#151517'),weight))>=4.5,`${color} @ ${weight}`)
 assert.match(css,/--dc-cta-base:oklch\(from var\(--red,#ff3549\) min\(l,\.52\) c h\)/)
 assert.match(css,/--dc-cta-hover:oklch\(from var\(--red,#ff3549\) min\(l,\.54\) c h\)/)
 assert.match(css,/#pop \.dcConnectCta:not\(:disabled\):focus-visible\{\s*outline:2px solid/)
})

/* Optional real Chromium cascade test with the installed browser, without
 * browser automation package downloads or the user's real browsing profile.
 * The fixture is generated from the actual modal renderers and all linked CSS.
 * It contains only synthetic data and a CSP blocking network requests. */
const browserCandidates=[
 process.env.ESLL_TEST_BROWSER_PATH,
 process.platform==='win32'&&process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft','Edge','Application','msedge.exe'),
 process.platform==='win32'&&process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google','Chrome','Application','chrome.exe'),
 process.platform==='linux'&&'/usr/lib/chromium/chromium',
 process.platform==='linux'&&'/usr/bin/google-chrome'
].filter(Boolean)
const browserPath=browserCandidates.find(existsSync)
function nativeFixture(connected=false){
 let markup
 const ctx=createContext({dc:{enabled:true},connect:connected?{host:false,key:'pair-fixture',saved:false}:null,renderPair(){},btn:(icon,label)=>'<button>'+label+'</button>',studioBack:()=>'<button class="studioBack">Назад</button>',deviceList:()=>'',ic:()=>'<svg aria-hidden="true" viewBox="0 0 16 16"></svg>',modal:(title,html)=>{markup=html}})
 runInContext(network.slice(network.indexOf('function openConnect('),network.indexOf('function rememberPair(')),ctx)
 ctx.openConnect()
 return markup
}
function discordFixture(auth='linked'){
 const ctx=createContext({window:{addEventListener(){}},setInterval:()=>0,clearTimeout(){},setTimeout(){},localStorage:{},libraryKey:k=>k,tracks:[],
  esc:s=>String(s),ic:()=>'<svg aria-hidden="true" viewBox="0 0 16 16"></svg>',deviceList:()=>'<div class="chips"><button>Доверенное устройство</button></div>'})
 runInContext(connect,ctx)
 runInContext(`dc.enabled=true;dc.account={id:'12345678901234567',username:'Synthetic'};
 dc.guilds=[{id:'12345678901234567',name:'Тестовый сервер',channels:[{id:'12345678901234568',name:'Музыка',memberCount:1,available:true},{id:'12345678901234569',name:'Недоступен',memberCount:0,available:false,reason:'Нет прав'}],currentChannelId:'12345678901234568'}];dc.opened.add(dc.guilds[0].id);
 dc.library=[{key:'test:tone',name:'Тестовый сигнал',artist:'Test',d:20}];
 dc.session={sessionId:'fixture',guildId:dc.guilds[0].id,channelId:dc.guilds[0].channels[0].id,guildName:'Тестовый сервер',channelName:'Музыка',queue:[dc.library[0]],currentIndex:0,permissions:{owner:true},status:'playing',jam:{mode:'owner',members:[{name:'DJ',role:'owner'}],suggestions:[{track:{name:'Тест',key:'test:two'},name:'Гость',votes:0}]}};
 dcNowPlaying={enabled:true,channelId:'12345678901234569'};dcNowChannels=[{id:'12345678901234569',name:'Тестовый чат'}]`,ctx)
 if(auth!=='linked'){
  runInContext("dc.account=null;dc.session=null",ctx)
  if(auth==='pending')runInContext("dcAuthFlow={status:'authorizing',authUrl:'https://discord.com/oauth2/authorize',error:'Тестовая ошибка'}",ctx)
  if(auth==='confirm')runInContext("dcAuthFlow={status:'ready',account:{id:'12345678901234567',username:'Synthetic'}}",ctx)
  if(auth==='expired')runInContext("dcAuthFlow={status:'expired',error:'Тестовая ошибка'}",ctx)
  if(auth==='settings')return runInContext('discordSettingsPane()',ctx)
 }
 return runInContext('discordMenuHtml()',ctx)
}
function documentHtml(content,accent){
 return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>${cssAll}</style><body style="--red:${accent}"><dialog id="pop" open><div class="title"><h2>Где воспроизводить?</h2><button aria-label="Закрыть">×</button></div>${content}</dialog></body>`
}
async function browserPipe(executable,fn){
 const profile=mkdtempSync(join(tmpdir(),'esll-css-test-'))
 const child=spawn(executable,['--headless=new','--disable-gpu','--disable-background-networking','--no-default-browser-check','--no-first-run','--disable-extensions','--remote-debugging-pipe','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe'],windowsHide:true})
 let seq=0,buffer='',closed=false
 const pending=new Map()
 const fail=e=>{closed=true;for(const p of pending.values()){clearTimeout(p.timer);p.reject(e)}pending.clear()}
 child.once('error',fail);child.once('exit',()=>fail(Error('Chromium exited')))
 child.stdio[4].on('data',chunk=>{
  buffer+=chunk.toString()
  let at
  while((at=buffer.indexOf('\0'))>=0){
   const line=buffer.slice(0,at);buffer=buffer.slice(at+1);if(!line)continue
   const response=JSON.parse(line),p=pending.get(response.id)
   if(!p)continue
   pending.delete(response.id);clearTimeout(p.timer)
   if(response.error)p.reject(Error(response.error.message));else p.resolve(response.result)
  }
 })
 const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
  if(closed)return reject(Error('Chromium closed'))
  const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method))},15000)
  pending.set(id,{resolve,reject,timer});child.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0')
 })
 try{
  const {targetId}=await send('Target.createTarget',{url:'about:blank'})
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true})
  const call=(method,params)=>send(method,params,sessionId)
  await call('Page.enable',{});await call('DOM.enable',{});await call('CSS.enable',{})
  await fn(call)
 }finally{
  await send('Browser.close').catch(()=>{})
  if(!closed)child.kill()
  if(!closed)await new Promise(r=>child.once('exit',r))
  try{rmSync(profile,{recursive:true,force:true})}catch{}
 }
}
test('real Chromium resolved hover/focus/active styles stay contrasting for both actual device dialogs',{skip:!browserPath?'No installed Chromium executable available; static cascade tests above still apply':false,timeout:120000},async()=>{
 await browserPipe(browserPath,async call=>{
  for(const fixture of [nativeFixture(),nativeFixture(true),discordFixture(),discordFixture("pending"),discordFixture("confirm"),discordFixture("expired"),discordFixture("settings")])for(const accent of presetAccents){
   const {frameTree}=await call('Page.getFrameTree',{})
   await call('Page.setDocumentContent',{frameId:frameTree.frame.id,html:documentHtml(fixture,accent)})
   const {root}=await call('DOM.getDocument',{})
   const {nodeIds}=await call('DOM.querySelectorAll',{nodeId:root.nodeId,selector:'#pop button'})
   assert.ok(nodeIds.length>=2)
   for(let i=0;i<nodeIds.length;i++)for(const state of [[],['hover'],['focus','focus-visible'],['active']]){
    await call('CSS.forcePseudoState',{nodeId:nodeIds[i],forcedPseudoClasses:state})
    const {result}=await call('Runtime.evaluate',{returnByValue:true,expression:`(()=>{
     const el=document.querySelectorAll('#pop button')[${i}], style=getComputedStyle(el);
     const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
     const c=canvas.getContext('2d');const rgba=color=>{c.clearRect(0,0,1,1);c.fillStyle=color;c.fillRect(0,0,1,1);return Array.from(c.getImageData(0,0,1,1).data).map(x=>x/255)};
     const stack=[];for(let e=el;e;e=e.parentElement)stack.push(rgba(getComputedStyle(e).backgroundColor));
     let bg=[0,0,0];for(const rgba of stack.reverse())bg=bg.map((x,j)=>rgba[j]*rgba[3]+x*(1-rgba[3]));
     const fg=rgba(style.color).slice(0,3);const linear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
     const lum=a=>a.map(linear).reduce((r,x,j)=>r+x*[.2126,.7152,.0722][j],0);const a=lum(fg),b=lum(bg);
     return {label:el.textContent.trim(),inScope:!!el.closest('.dcMenu,.dcPairSession')||el.classList.contains('dcConnectCta'),disabled:el.disabled,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),primary:el.classList.contains('dcConnectCta'),color:style.color,height:style.height,width:el.getBoundingClientRect().width,containerWidth:el.parentElement.getBoundingClientRect().width,outline:style.outlineStyle}
    })()`})
    const value=result.value
    if(value.inScope&&!value.disabled&&!value.primary)assert.ok(value.contrast>=4.5,`${accent} ${state} ${value.label} contrast ${value.contrast}`)
    if(value.primary){assert.equal(value.color,'rgb(255, 255, 255)');assert.equal(value.height,'40px');assert.ok(value.width<value.containerWidth||value.containerWidth<250, 'CTA should not fill the whole row')}
    await call('CSS.forcePseudoState',{nodeId:nodeIds[i],forcedPseudoClasses:[]})
   }
  }
 })
})
