import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createContext,runInContext} from 'node:vm'

const file=readFileSync(new URL('../web/discord-connect.js',import.meta.url),'utf8')
function harness(handle){
 const calls=[],events=[],storage={}
 const tracks=[{key:'au:approvedA',source:'au',ref:'approvedA',name:'Тестовый сигнал А',artist:'Test',d:180},{key:'au:approvedB',source:'au',ref:'approvedB',name:'Тестовый сигнал Б',artist:'Test',d:60}]
 const ctx=createContext({
  setInterval:()=>0,setTimeout,clearTimeout,performance,AbortSignal,URL,
  window:{addEventListener(){}},document:{getElementById:()=>null,activeElement:null},
  localStorage:Object.assign(storage,{removeItem(k){delete this[k]}}),libraryKey:k=>k,
  deviceKey:()=>String(calls.length+1),tracks,id:0,queue:[0,1],mix:false,shuffle:false,repeat:'all',
  currentPosition:()=>32,isPlaying:()=>true,repeatMode:()=>ctx.repeat,
  toPublicTrack:t=>t.source?{...t}:null,remember:t=>(tracks.push(t),tracks.length-1),
  resolveJob:0,starting:false,waitingWave:false,stalledTimer:null,activeFile:null,loadedAudio:0,
  resetTrackWave(){},stopOverlap(){events.push('overlap-stop')},closeOnline(){events.push('widget-stop')},
  audio:{volume:.7,muted:false,pause(){events.push('local-pause')},removeAttribute(){},load(){}},
  vol:{value:70,style:{setProperty(){}}},mute:{dataset:{},innerHTML:''},
  seek:{value:0,style:{setProperty(){}}},pos:{},end:{},pop:{open:false},mode:'',page:'home',
  partyState:null,pendingResumeTime:0,draw(){},saveResume(){},syncWords(){},time:n=>String(n),ic:n=>n,icons(){},
  notice:s=>events.push(s),start(i,ids){events.push(['local-start',i,[...ids],ctx.pendingResumeTime])},
  fetch:async (url,options)=>{
   const call={url,method:options.method,headers:options.headers,body:options.body&&JSON.parse(options.body)}
   calls.push(call);events.push(url)
   const result=await handle(call,calls.length)
   return {ok:(result.status||200)<400,status:result.status||200,json:async()=>result.body}
  },
 })
 runInContext(file,ctx)
 runInContext("dc.enabled=true;dc.account={id:'12345678901234567'}",ctx)
 return {ctx,calls,events,run:code=>runInContext(code,ctx),tracks,storage}
}
function snapshot(tracks,p={}){return {sessionId:'session-a',guildId:'12345678901234567',channelId:'12345678901234568',
 queue:tracks.map(({key,name,artist,d})=>({key,name,artist,d})),currentIndex:0,track:tracks[0],
 position:32,duration:180,sampledAt:Date.now(),playing:true,status:'playing',repeat:'all',shuffle:false,volume:.7,
 revision:1,permissions:{control:true},...p}}

test('Discord handoff pauses local output before network request and preserves queue and position',async()=>{
 let h;h=harness(()=>({body:{session:snapshot(h.tracks)}}))
 await h.run("discordConnectChannel('12345678901234567','12345678901234568')")
 assert.ok(h.events.indexOf('local-pause')<h.events.indexOf('/api/discord/connect'))
 assert.deepEqual(h.calls[0].body.queue.map(t=>t.key),h.tracks.map(t=>t.key))
 assert.equal(h.calls[0].body.position,32)
 assert.equal(h.calls[0].body.playing,true)
 assert.equal(h.calls[0].headers['X-ESLL-Discord'],'1')
 assert.equal(h.run('discordRemotePlaying()'),true)
 assert.equal(h.storage.discordRemote,'1')
 assert.equal(h.events.filter(x=>Array.isArray(x)&&x[0]==='local-start').length,0)
})
test('failed connection resumes local playback only when server confirms no session',async()=>{
 const h=harness(call=>call.url.endsWith('/connect')?{status:422,body:{error:'Источник недоступен'}}:{body:{session:null}})
 await h.run("discordConnectChannel('12345678901234567','12345678901234568')")
 assert.ok(h.events.includes('/api/discord/session'))
 assert.deepEqual(h.events.find(x=>Array.isArray(x)&&x[0]==='local-start'),['local-start',0,[0,1],32])
 assert.equal(h.run('discordRemoteActive()'),false)
})
test('ambiguous connection failure leaves local paused to prevent double playback',async()=>{
 const h=harness(()=>({status:503,body:{error:'Связь потеряна'}}))
 await h.run("discordConnectChannel('12345678901234567','12345678901234568')")
 assert.equal(h.run('discordRemoteActive()'),true)
 assert.equal(h.storage.discordRemote,'1')
 assert.equal(h.events.some(x=>Array.isArray(x)&&x[0]==='local-start'),false)
})
test('transfer resumes using authoritative final position and wasPlaying flag',async()=>{
 let h;h=harness(()=>({body:{session:snapshot(h.tracks,{position:55,currentIndex:1,track:h.tracks[1],playing:false,wasPlaying:true})}}))
 h.ctx.initial=snapshot(h.tracks)
 h.run('discordApply(initial)')
 await h.run('discordTransferLocal()')
 assert.equal(h.calls.at(-1).url,'/api/discord/transfer')
 assert.ok(h.events.find(x=>Array.isArray(x)&&x[0]==='local-start'))
 assert.equal(h.ctx.pendingResumeTime,55)
 assert.equal(h.ctx.id,1)
 assert.equal(h.run('discordRemoteActive()'),false)
})
test('commands serialize against returned revision, stale snapshots cannot regress state',async()=>{
 let h;h=harness(call=>({body:{session:snapshot(h.tracks,{revision:call.body.expectedRevision+1,playing:call.body.op!=='pause'})}}))
 h.ctx.initial=snapshot(h.tracks)
 h.run('discordApply(initial)')
 await h.run("Promise.all([discordCommand('pause'),discordCommand('resume')])")
 assert.deepEqual(h.calls.map(c=>c.body.expectedRevision),[1,2])
 h.run('discordApply(initial)')
 assert.equal(h.run('dc.session.revision'),3)
})
test('local tracks are rejected before stopping playback',async()=>{
 const h=harness(()=>{throw Error('unexpected network')})
 h.ctx.tracks[0].source=''
 await h.run("discordConnectChannel('12345678901234567','12345678901234568')")
 assert.equal(h.calls.length,0)
 assert.equal(h.events.includes('local-pause'),false)
})

test('legacy pair and Jam relay events cannot forward authenticated Discord commands during remote or transition',()=>{
 const network=readFileSync(new URL('../web/network.js',import.meta.url),'utf8')
 const party=readFileSync(new URL('../web/party.js',import.meta.url),'utf8')
 const functions=[
  [network,'broadcastPair','renderPair'],[network,'receivePair','pairSound'],[network,'onJamEvent','renderJamPanel'],
  [network,'networkPlaying','friendExtras'],[party,'pollPartyListener','copyPartyCode'],
 ]
 for(const [source,start,end] of functions){
  const at=source.indexOf('function '+start+'('),stop=source.indexOf('function '+end+'(',at+1)
  assert.ok(at>=0&&stop>at,start)
  const code=source.slice(at-(start==='pollPartyListener'?6:0),stop).replace(/async\s*$/,'')
  const ctx=createContext({discordRemoteActive:()=>true,Error,notice:()=>{throw Error('must only return')}})
  runInContext(code,ctx)
  assert.doesNotThrow(()=>runInContext(start+'({kind:"control",data:{action:"next"}})',ctx),start)
 }
})

test('ambiguous connect retry reuses request id and does not roll back while session may be connecting',async()=>{
 const h=harness(call=>call.url.endsWith('/connect')?{status:503,body:{error:'Неизвестный результат'}}:{body:{session:null}})
 await h.run("discordConnectChannel('12345678901234567','12345678901234568')")
 const connects=h.calls.filter(c=>c.url.endsWith('/connect'))
 assert.equal(connects.length,2)
 assert.equal(connects[0].body.requestId,connects[1].body.requestId)
 assert.equal(h.run('discordRemoteActive()'),true)
 assert.equal(h.events.some(x=>Array.isArray(x)&&x[0]==='local-start'),false)
})

test('disconnect clears terminal snapshot immediately instead of retaining stopped remote controls',async()=>{
 let h;h=harness(()=>({body:{session:snapshot(h.tracks,{revision:2,playing:false,status:'disconnected'})}}))
 h.ctx.initial=snapshot(h.tracks,{permissions:{owner:true,control:true}})
 h.run('discordApply(initial)')
 assert.equal(await h.run("discordCommand('disconnect')"),true)
 assert.equal(h.run('discordRemoteActive()'),false)
 assert.equal(h.run('dc.session'),null)
 assert.equal(h.storage.discordRemote,undefined)
 assert.equal(h.events.some(x=>Array.isArray(x)&&x[0]==='local-start'),false)
})
test('joined Jam guest receiving 403 clears stale controls without local auto-start',async()=>{
 let h;h=harness(()=>({status:403,body:{error:'Доступ изменился'}}))
 h.ctx.initial=snapshot(h.tracks,{permissions:{owner:false,control:false},jam:{canControl:false}})
 h.run('discordApply(initial)')
 assert.equal(await h.run('discordRefresh()'),true)
 assert.equal(h.run('dc.session'),null)
 assert.equal(h.run('discordRemoteActive()'),false)
 assert.match(h.run('dc.problem'),/Доступ/)
 assert.equal(h.events.some(x=>Array.isArray(x)&&x[0]==='local-start'),false)
})
test('guest Jam leave clears a null response without starting local audio',async()=>{
 let h;h=harness(()=>({body:{session:null}}))
 h.ctx.initial=snapshot(h.tracks,{permissions:{owner:false,control:false},jam:{canControl:false}})
 h.run('discordApply(initial)')
 assert.equal(await h.run("discordCommand('jam:leave',{})"),true)
 assert.equal(h.run('dc.session'),null)
 assert.equal(h.run('discordRemoteActive()'),false)
 assert.equal(h.events.some(x=>Array.isArray(x)&&x[0]==='local-start'),false)
})

test('authorized server library test signal can start without local track and cannot transfer locally',async()=>{
 const tone={key:'test:tone',name:'Собственный тестовый сигнал',artist:'Test',d:8,ref:'https://must-not-forward.invalid',url:'file:///private.wav',path:'/private.wav'}
 let h;h=harness(call=>{
  if(call.url.endsWith('/library'))return {body:{tracks:[tone]}}
  if(call.url.endsWith('/connect'))return {body:{session:snapshot([tone],{position:0,duration:8,permissions:{owner:true,control:true}})}}
  if(call.url.endsWith('/command'))return {body:{session:snapshot([tone],{playing:false,status:'disconnected',revision:2})}}
  throw Error('unexpected network request '+call.url)
 })
 h.ctx.id=-1;h.ctx.queue=[]
 await h.run('discordLoadLibrary()');h.run('discordLibraryPick(0)')
 await h.run("discordConnectChannel('12345678901234567','12345678901234568')")
 const payload=h.calls.find(c=>c.url.endsWith('/connect')).body
 assert.deepEqual(payload.queue,[{key:tone.key,name:tone.name,artist:tone.artist,d:8}])
 assert.equal(payload.position,0);assert.equal(payload.playing,true)
 assert.equal(h.run('tracks[id].discordOnly'),true)
 assert.equal(h.run('tracks[id].source'),'discord')
 assert.equal(h.run('discordCanTransfer(dc.session)'),false)
 await h.run('discordTransferLocal()')
 assert.equal(h.calls.some(c=>c.url.endsWith('/transfer')),false)
 assert.equal(h.events.some(x=>Array.isArray(x)&&x[0]==='local-start'),false)
 await h.run("discordCommand('disconnect')")
 assert.equal(h.run('id'),-1);assert.equal(h.run('queue.length'),0)
})

test('desktop Discord link always delegates validated opening to local Node',async()=>{
 const h=harness(()=>({body:{opened:true,authUrl:'http://127.0.0.1:8080/'}}))
 h.ctx.desktopMode=true
 h.ctx.navigateEsllExternal=()=>{throw Error('must not navigate cached linkUrl')}
 h.run("dc.authenticated=true;dc.linkUrl='https://untrusted.invalid/'")
 await h.run('discordLink()')
 assert.equal(h.calls.length,1)
 assert.equal(h.calls[0].url,'/api/discord/auth/start')
 assert.equal(h.calls[0].method,'POST')
 assert.equal(h.calls[0].headers['X-ESLL-Discord'],'1')
 assert.deepEqual(h.calls[0].body,{})
})
test('desktop link fallback opens exact loopback origin, rejects other HTTP origins',async()=>{
 for(const [url,allowed] of [['http://127.0.0.1:8080/',true],['http://127.0.0.1:5195/',true],['https://music.example.org/',true],['http://127.0.0.1:8081/',false],['http://127.0.0.1:5196/',false],['http://localhost:5195/',false],['http://127.0.0.1:5195/auth/callback',false],['http://user:pass@127.0.0.1:5195/',false],['http://127.0.0.1:5195/?code=unsafe',false],['http://localhost:8080/',false],['https://music.example.org/callback?token=unsafe',false]]){
  const h=harness(call=>call.url==='/api/discord/auth/start'?{body:{opened:false,authUrl:url}}:{body:{ok:true}})
  h.ctx.desktopMode=true
  h.run('dc.authenticated=true')
  await h.run('discordLink()')
  const fallback=h.calls.find(c=>c.url==='/api/open-url')
  assert.equal(!!fallback,allowed,url)
  if(allowed)assert.deepEqual(fallback.body,{url})
 }
})

const botInvite='https://discord.com/oauth2/authorize?client_id=123456789012345678&scope=bot&permissions=3145728&integration_type=0'
test('native bot invite opens the validated URL through local Node, not a WebView popup',async()=>{
 const h=harness(call=>call.url==='/api/discord/invite'?{body:{url:botInvite}}:{body:{ok:true}})
 h.ctx.desktopMode=true
 h.ctx.window.open=()=>{throw Error('must not open WebView popup')}
 await h.run('discordInvite()')
 assert.deepEqual(h.calls.map(x=>x.url),['/api/discord/invite','/api/open-url'])
 assert.equal(h.calls[1].method,'POST')
 assert.deepEqual(h.calls[1].body,{url:botInvite})
})
test('bot invite rejects untrusted host, alternate scope, duplicate fields and Administrator',async()=>{
 const invalid=[botInvite.replace('discord.com','discord.com.evil.example'),botInvite.replace('https://','http://'),botInvite.replace('discord.com','user@discord.com'),botInvite.replace('/oauth2/authorize','/other'),botInvite+'&scope=bot',botInvite+'&redirect_uri=https://evil.example',botInvite.replace('scope=bot','scope=identify'),botInvite.replace('3145728','8'),botInvite.replace('integration_type=0','integration_type=1'),botInvite+'#unsafe']
 for(const url of invalid){
  const h=harness(()=>({body:{url}}));h.ctx.desktopMode=true
  await h.run('discordInvite()')
  assert.equal(h.calls.length,1,url)
  assert.ok(h.events.includes('Некорректная ссылка приглашения Discord'),url)
 }
})
test('native invite reports a system browser opening failure; browser and Telegram keep their existing navigation',async()=>{
 const h=harness(call=>call.url==='/api/discord/invite'?{body:{url:botInvite}}:{body:{ok:false}})
 h.ctx.desktopMode=true
 await h.run('discordInvite()')
 assert.ok(h.events.includes('Не удалось открыть браузер'))
 const web=harness(()=>({body:{url:botInvite}}));web.ctx.desktopMode=false;web.ctx.isWebMode=()=>true
 web.ctx.location={assign:url=>web.events.push(url)}
 await web.run('discordInvite()');assert.ok(web.events.includes(botInvite));assert.equal(web.calls.length,1)
 const tg=harness(()=>({body:{url:botInvite}}));tg.ctx.desktopMode=false;tg.ctx.isTelegramApp=()=>true
 tg.ctx.window.Telegram={WebApp:{openLink:url=>tg.events.push(url)}}
 await tg.run('discordInvite()');assert.ok(tg.events.includes(botInvite));assert.equal(tg.calls.length,1)
})

function settingsForm(values={}){
 const button={disabled:false},status={textContent:''}
 return {elements:{defaultVolume:{value:'0'},idleTimeout:{value:'90'},autoLeave:{checked:false},autoCurrent:{checked:false},...values},
 button,status,querySelector(q){return q.startsWith('button')?button:status}}
}
test('linked user can persist editable Discord defaults via authenticated PATCH-style body',async()=>{
 const saved={defaultVolume:0,idleTimeout:90,autoLeave:false,autoCurrent:false}
 const h=harness(()=>({body:{settings:saved}}))
 h.ctx.form=settingsForm()
 await h.run('discordSaveSettings(form)')
 const call=h.calls[0]
 assert.equal(call.url,'/api/discord/settings')
 assert.equal(call.method,'POST')
 assert.equal(call.headers['X-ESLL-Discord'],'1')
 assert.deepEqual(call.body,saved)
 assert.equal(h.run('dc.settings.defaultVolume'),0)
 assert.equal(h.run('dc.settings.autoCurrent'),false)
 assert.equal(h.ctx.form.status.textContent,'Сохранено')
 assert.equal(h.ctx.form.button.disabled,false)
 assert.match(h.run('discordSettingsForm()'),/aria-live="polite"/)
})
test('unlinked users or invalid defaults submit nothing',async()=>{
 const h=harness(()=>{throw Error('unexpected network')})
 h.ctx.form=settingsForm({idleTimeout:{value:'9'}})
 await h.run('discordSaveSettings(form)')
 assert.equal(h.calls.length,0)
 h.ctx.form=settingsForm()
 h.run('dc.account=null')
 await h.run('discordSaveSettings(form)')
 assert.equal(h.calls.length,0)
 assert.equal(h.run('discordSettingsForm()'),'')
})
test('turning off current-channel suggestion removes shortcut without removing manual channel selection',()=>{
 const h=harness(()=>{throw Error('unexpected network')})
 h.ctx.esc=s=>String(s)
 h.ctx.guildExample={id:'12345678901234567',name:'Тестовый сервер',currentChannelId:'12345678901234568',channels:[{id:'12345678901234568',name:'Тестовый канал',available:true,memberCount:1}]}
 h.run("dc.guilds=[guildExample];dc.opened.add(guildExample.id);dc.settings.autoCurrent=true")
 assert.match(h.run('discordGuildHtml()'),/Подключиться к моему каналу/)
 h.run('dc.settings.autoCurrent=false')
 const html=h.run('discordGuildHtml()')
 assert.doesNotMatch(html,/Подключиться к моему каналу/)
 assert.match(html,/Тестовый канал/)
 assert.match(html,/discordPick\(0,0\)/)
})
test('failed settings save leaves last confirmed state and reports error',async()=>{
 const h=harness(()=>({status:403,body:{error:'Нет доступа'}}))
 h.ctx.form=settingsForm()
 h.run('dc.settings={defaultVolume:0.6,idleTimeout:60,autoLeave:true,autoCurrent:true}')
 await h.run('discordSaveSettings(form)')
 assert.equal(h.run('dc.settings.defaultVolume'),.6)
 assert.equal(h.ctx.form.status.textContent,'Нет доступа')
 assert.equal(h.ctx.form.button.disabled,false)
})

const detachedCandidate={id:'12345678901234567',username:'demo-account',globalName:'Candidate',avatarUrl:'https://cdn.discordapp.com/avatars/12345678901234567/0123456789abcdef0123456789abcdef.png'}
const detachedStart={authUrl:'https://discord.com/oauth2/authorize?client_id=123&state=opaque',flowId:'flow_example_123456789012345678901234',opened:true}
function desktopAuthHarness(handler,t){
 const h=harness(handler)
 h.ctx.desktopMode=true
 h.ctx.esc=s=>String(s).replaceAll('<','&lt;').replaceAll('"','&quot;')
 h.run('dc.authenticated=true;dc.account=null')
 t.after(()=>h.run('discordAuthReset()'))
 return h
}
test('desktop browser callback only stages candidate; explicit user confirmation links displayed ID',async t=>{
 const h=desktopAuthHarness(call=>{
  if(call.url.endsWith('/auth/start'))return {body:detachedStart}
  if(call.url.includes('/auth/pending?'))return {body:{status:'ready',account:detachedCandidate}}
  if(call.url.endsWith('/auth/confirm'))return {body:{account:detachedCandidate}}
  throw Error('unexpected network')
 },t)
 await h.run('discordLink()')
 assert.equal(h.run('dcAuthFlow.status'),'authorizing')
 assert.equal(h.run('dc.account'),null)
 assert.equal(h.calls.length,1)
 await h.run('discordAuthPoll()')
 assert.equal(h.run('dcAuthFlow.status'),'ready')
 assert.equal(h.run('dc.account'),null)
 assert.match(h.run('discordAuthHtml()'),/Подтвердите аккаунт Discord/)
 assert.match(h.run('discordAuthHtml()'),/@demo-account/)
 assert.match(h.run('discordAuthHtml()'),/12345678901234567/)
 assert.equal(h.calls.some(c=>c.url.endsWith('/auth/confirm')),false)
 await h.run('discordAuthConfirm()')
 assert.deepEqual(h.calls.at(-1).body,{flowId:'flow_example_123456789012345678901234',discordId:detachedCandidate.id})
 assert.equal(h.calls.at(-1).headers['X-ESLL-Discord'],'1')
 assert.equal(h.run('dc.account.id'),detachedCandidate.id)
 assert.equal(h.run('dcAuthFlow'),null)
})
test('cancel invalidates pending response; stale candidate can never bind an account',async t=>{
 let complete
 const pending=new Promise(resolve=>{complete=resolve})
 const h=desktopAuthHarness(call=>{
  if(call.url.endsWith('/auth/start'))return {body:detachedStart}
  if(call.url.includes('/auth/pending?'))return pending
  if(call.url.endsWith('/auth/cancel'))return {body:{ok:true,revoked:true}}
  throw Error('unexpected network')
 },t)
 await h.run('discordLink()')
 const inFlight=h.run('discordAuthPoll()')
 await h.run('discordAuthCancel()')
 assert.deepEqual(h.calls.at(-1).body,{flowId:'flow_example_123456789012345678901234'})
 complete({body:{status:'ready',account:detachedCandidate}})
 await inFlight
 assert.equal(h.run('dcAuthFlow'),null)
 assert.equal(h.run('dc.account'),null)
 assert.equal(h.calls.some(c=>c.url.endsWith('/auth/confirm')),false)
})
test('detached authorization expires locally without additional polling or confirmation',async t=>{
 const h=desktopAuthHarness(()=>({body:detachedStart}),t)
 await h.run('discordLink()')
 h.run('dcAuthFlow.expiresAt=Date.now()-1')
 await h.run('discordAuthPoll()')
 assert.equal(h.run('dcAuthFlow.status'),'expired')
 assert.match(h.run('discordAuthHtml()'),/Срок действия привязки истёк/)
 await h.run('discordAuthConfirm()')
 assert.equal(h.calls.length,1)
})
test('detached desktop fallback opens only official HTTPS Discord authorize endpoint',async t=>{
 for(const [url,allowed] of [['https://discord.com/oauth2/authorize?client_id=123&state=x',true],['https://discord.com/other?state=x',false],['https://evil.invalid/oauth2/authorize?state=x',false],['http://discord.com/oauth2/authorize',false],['https://user:pass@discord.com/oauth2/authorize',false]]){
  const h=desktopAuthHarness(call=>call.url.endsWith('/auth/start')?{body:{...detachedStart,opened:false,authUrl:url}}:{body:{ok:true,revoked:true}},t)
  await h.run('discordLink()')
  const fallback=h.calls.find(c=>c.url==='/api/open-url')
  assert.equal(!!fallback,allowed,url)
  if(allowed){assert.deepEqual(fallback.body,{url});assert.equal(h.run('dcAuthFlow.status'),'authorizing')}
  else {assert.equal(h.run('dcAuthFlow'),null);assert.ok(h.calls.some(c=>c.url.endsWith('/auth/cancel')))}
  h.run('discordAuthReset()')
 }
})
test('existing web link still navigates to Discord through original same-cookie authorization',async()=>{
 const h=harness(()=>({body:{opened:false,authUrl:detachedStart.authUrl}}))
 h.ctx.desktopMode=false;h.ctx.isWebMode=()=>true;h.ctx.location={assign:url=>{h.ctx.navigated=url}}
 h.run('dc.authenticated=true;dc.account=null')
 await h.run('discordLink()')
 assert.equal(h.ctx.navigated,detachedStart.authUrl)
 assert.equal(h.run('dcAuthFlow'),null)
 assert.equal(h.calls.length,1)
})

test('status request already in flight cannot erase explicitly confirmed account',async t=>{
 let finishStatus
 const statusResponse=new Promise(resolve=>{finishStatus=resolve})
 const h=desktopAuthHarness(call=>{
  if(call.url.endsWith('/auth/start'))return {body:detachedStart}
  if(call.url.includes('/auth/pending?'))return {body:{status:'ready',account:detachedCandidate}}
  if(call.url.endsWith('/auth/confirm'))return {body:{account:detachedCandidate}}
  if(call.url.endsWith('/status'))return statusResponse
  throw Error('unexpected network')
 },t)
 await h.run('discordLink()')
 await h.run('discordAuthPoll()')
 const oldStatus=h.run('discordRefreshStatus()')
 await h.run('discordAuthConfirm()')
 finishStatus({body:{enabled:true,authenticated:true,account:null}})
 await oldStatus
 assert.equal(h.run('dc.account.id'),detachedCandidate.id)
})

test('desktop pending authorizing can reopen validated Discord URL without new flow; candidate clears URL',async t=>{
 const h=desktopAuthHarness(call=>{
  if(call.url.endsWith('/auth/start'))return {body:detachedStart}
  if(call.url==='/api/open-url')return {body:{ok:true}}
  if(call.url.includes('/auth/pending?'))return {body:{status:'ready',account:detachedCandidate}}
  throw Error('unexpected network')
 },t)
 await h.run('discordLink()')
 assert.match(h.run('discordAuthHtml()'),/Открыть Discord ещё раз/)
 await h.run('discordAuthReopen()')
 assert.deepEqual(h.calls.at(-1).body,{url:detachedStart.authUrl})
 assert.equal(h.calls.filter(c=>c.url.endsWith('/auth/start')).length,1)
 await h.run('discordAuthPoll()')
 assert.equal(h.run('dcAuthFlow.authUrl'),'')
 assert.doesNotMatch(h.run('discordAuthHtml()'),/Открыть Discord ещё раз/)
 const count=h.calls.length
 await h.run('discordAuthReopen()')
 assert.equal(h.calls.length,count)
})
test('untrusted authorization URL never retained or reopened even when opened reported true',async t=>{
 const h=desktopAuthHarness(call=>call.url.endsWith('/auth/start')?{body:{...detachedStart,authUrl:'https://evil.invalid/oauth2/authorize',opened:true}}:{body:{ok:true,revoked:true}},t)
 await h.run('discordLink()')
 assert.equal(h.run('dcAuthFlow'),null)
 await h.run('discordAuthReopen()')
 assert.equal(h.calls.some(c=>c.url==='/api/open-url'),false)
 assert.ok(h.calls.some(c=>c.url.endsWith('/auth/cancel')))
})
test('expiry and cancel clear transient auth URL and prevent reopening',async t=>{
 for(const expire of [true,false]){
  const h=desktopAuthHarness(call=>call.url.endsWith('/auth/start')?{body:detachedStart}:{body:{ok:true,revoked:true}},t)
  await h.run('discordLink()')
  h.ctx.oldFlow=h.run('dcAuthFlow')
  if(expire){h.run('dcAuthFlow.expiresAt=Date.now()-1');await h.run('discordAuthReopen()')}
  else await h.run('discordAuthCancel()')
  assert.equal(h.ctx.oldFlow.authUrl,'')
  assert.equal(h.calls.some(c=>c.url==='/api/open-url'),false)
 }
})

test('detached callback failure stops poll, clears reopen URL, shows safe reason and permits retry',async()=>{
 const h=harness(call=>{
  if(call.url.includes('/auth/start'))return {body:{authUrl:'https://discord.com/oauth2/authorize?state=synthetic',flowId:'e'.repeat(43),opened:true}}
  if(call.url.includes('/auth/pending?'))return {body:{status:'failed',reason:'token_network'}}
  throw Error('unexpected request')
 })
 h.ctx.esc=s=>String(s)
 h.run("dc.account=null;dc.authenticated=true;desktopMode=true")
 await h.run('discordLink()')
 await h.run('discordAuthPoll()')
 assert.equal(h.run('dcAuthFlow.status'),'failed')
 assert.equal(h.run('dcAuthFlow.authUrl'),'')
 assert.equal(h.run('dcAuthTimer'),null)
 assert.match(h.run('discordAuthHtml()'),/не смог подключиться к Discord/)
 assert.match(h.run('discordAuthHtml()'),/Повторить попытку/)
 assert.doesNotMatch(h.run('discordAuthHtml()'),/истёк|Открыть Discord ещё раз/)
 assert.equal(h.run("discordAuthFailureMessage('<unsafe response>')"),'Не удалось завершить привязку Discord.')
 assert.equal(h.run("discordAuthFailureMessage('constructor')"),'Не удалось завершить привязку Discord.')
 await h.run('discordLink()')
 assert.equal(h.calls.filter(c=>c.url.includes('/auth/start')).length,2)
 h.run('discordAuthReset()')
})

test('configured cold-start status failure shows recovery, retries without a focus event, redraws settings',async()=>{
 const h=harness((call,n)=>{
  assert.equal(call.url,'/api/discord/status')
  return n===1?{status:502,body:{error:'safe outage',configured:true}}:{body:{enabled:true,authenticated:false,account:null}}
 })
 const btn={hidden:true,classList:{toggle(){}},setAttribute(){}}
 h.ctx.document.getElementById=id=>id==='discordDeviceBtn'?btn:null
 let draws=0;h.ctx.draw=()=>draws++
 h.run("dc.enabled=false;dc.account=null;page='settings'")
 assert.equal(await h.run('discordRefreshStatus()'),false)
 assert.equal(h.run('dc.enabled'),false)
 assert.equal(h.run('dc.statusChecked'),false)
 assert.equal(h.run('dc.configured'),true)
 assert.equal(btn.hidden,false)
 assert.match(h.run('discordSettingsPane()'),/Повторить подключение/)
 const lastDraws=draws
 await h.run('discordPoll(discordStatusTick+12000)')
 assert.equal(h.calls.length,2)
 assert.equal(h.run('dc.enabled'),true)
 assert.equal(h.run('dc.statusUnavailable'),false)
 assert.ok(draws>lastDraws)
 assert.equal(btn.hidden,false)
})

test('unknown initial timeout retries, but does not show Discord unless proven configured',async()=>{
 const h=harness((call,n)=>{
  if(n===1)throw Error('synthetic timeout')
  return {body:{enabled:true,authenticated:false,account:null}}
 })
 h.run('dc.enabled=false;dc.account=null')
 assert.equal(await h.run('discordRefreshStatus()'),false)
 assert.equal(h.run('discordVisible()'),false)
 await h.run('discordPoll(discordStatusTick+11999)')
 assert.equal(h.calls.length,1)
 await h.run('discordPoll(discordStatusTick+12000)')
 assert.equal(h.calls.length,2)
 assert.equal(h.run('discordVisible()'),true)
})

test('true disabled and legacy 404 statuses hide feature and do not keep polling',async()=>{
 for(const failure of [{body:{enabled:false,account:null}},{status:404,body:{error:'not found'}}]){
  const h=harness(()=>failure)
  h.run('dc.enabled=false;dc.account=null')
  await h.run('discordRefreshStatus()')
  assert.equal(h.run('discordVisible()'),false)
  assert.equal(h.run('dc.statusChecked'),true)
  await h.run('discordPoll(discordStatusTick+90000)')
  assert.equal(h.calls.length,1)
 }
})

test('transient status failure cannot discard the linked account or remote playback ownership',async()=>{
 const h=harness(()=>({status:500,body:{error:'temporary'}}))
 h.ctx.initial=snapshot(h.tracks)
 h.run('discordApply(initial)')
 assert.equal(await h.run('discordRefreshStatus()'),false)
 assert.equal(h.run('dc.account.id'),'12345678901234567')
 assert.equal(h.run('dc.session.sessionId'),'session-a')
 assert.equal(h.run('discordRemoteActive()'),true)
 assert.equal(h.storage.discordRemote,'1')
})

test('logout while status is pending cannot resurrect the previous account or configured feature',async()=>{
 let finish
 const pending=new Promise(resolve=>{finish=resolve})
 const h=harness(()=>pending)
 const result=h.run('discordRefreshStatus()')
 h.run('discordAfterLogout()')
 finish({body:{enabled:true,authenticated:true,account:{id:'12345678901234567'}}})
 assert.equal(await result,false)
 assert.equal(h.run('dc.account'),null)
 assert.equal(h.run('dc.signedOut'),true)
 assert.equal(h.run('discordVisible()'),false)
 await h.run('discordPoll(discordStatusTick+12000)')
 assert.equal(h.calls.length,1)
})
