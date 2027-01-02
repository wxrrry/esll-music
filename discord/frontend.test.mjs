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
