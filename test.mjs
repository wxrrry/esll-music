import {matchQuality} from './web/matching.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {identify,api} from './catalog.mjs'
test('Разбор ссылок без параметров отслеживания',()=>{
 for(const [u,k] of [['soundcloud.com/odesza/sets/in-return?si=a','sc'],['www.deezer.com/fr/playlist/900','dz'],['open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=a','sp'],['music.apple.com/us/playlist/name/pl.abc','ap'],['music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI','yt'],['youtu.be/khnokW3Mw24','video']])assert.equal(identify('https://'+u)[0],k)
})
test('Отклоняет неподдерживаемые ссылки',async()=>{
 for(const s of ['http://127.0.0.1/','https://soundcloud.com.example.com/a/b','file:///c:/','https://soundcloud.com/a/b/edit','https://example.com'])assert.throws(()=>identify(s))
 assert.equal((await api(new Request('https://example.com/api/search?q=a'))).status,422)
})
test('Различает исполнителей и версии одной композиции',()=>{
 const ctx={score:matchQuality}
 const t={name:'Stop The Wedding!',artist:'Ashe',d:199}
 assert.ok(ctx.score(t,{...t,artist:'ashe',d:0})>.91)
 assert.ok(ctx.score(t,{...t,artist:'Other'})<.91)
 assert.ok(ctx.score(t,{...t,d:380})<.91)
 assert.ok(ctx.score(t,{...t,name:'Stop The Wedding (Remix)'})<.91)
})

import {parseYandex,mergeResults} from './catalog.mjs'
import {openDB} from './db.mjs'
import {account} from './social.mjs'
test('Яндекс Музыка — метаданные и ссылка на песню',()=>{
 const {items}=parseYandex({result:{tracks:{results:[{id:'102',title:'Трек',artists:[{name:'Автор'}],durationMs:157000,albums:[{id:7,title:'Альбом'}]}]}}})
 assert.equal(items[0].artist,'Автор');assert.equal(items[0].d,157)
 assert.equal(items[0].link,'https://music.yandex.ru/album/7/track/102')
 assert.equal(mergeResults([items,[{key:'sc:x',name:'Трек',artist:'Автор'}],items],'трек').length,2)
})
test('Профили, заявки между двумя пользователями и изоляция копий',async()=>{
 const db=openDB(true)
 const send=async(uid,body,params='')=>(await account(new Request('https://localhost/api/account'+params,{headers:{'Content-Type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined}),db,uid)).json()
 const a=(await send('a',{action:'register',name:'А'})).profile
 const b=(await send('b',{action:'register',name:'Б'})).profile
 await send('a',{action:'invite',code:b.code})
 assert.equal((await send('b')).links[0].accepted,0)
 await send('b',{action:'accept',code:a.code})
 assert.equal((await send('a')).links[0].accepted,1)
 const snapshot=JSON.stringify({lists:[['Рок']],remote:[]})
 await send('a',{action:'backup',snapshot})
 assert.equal((await send('a',null,'?restore=1')).snapshot,snapshot)
 assert.equal((await send('b',null,'?restore=1')).snapshot,null)
 await send('b',{action:'remove',code:a.code})
 assert.equal((await send('a')).links.length,0)
})

function playerHarness(callApi){
 const ctx={callApi,tracks:[{source:'ya',artist:'Ashe',name:'Stop The Wedding!',key:'ya:1'}],id:0,
  queue:[0],mix:false,playNote:{},resolveJob:0,state:{noClips:false},draw(){},save(){},start(i){ctx.started=ctx.tracks[i].match.key},
  notice(msg){ctx.message=msg},setTimeout:f=>f()}
 runInNewContext(readFileSync('web/engine.js','utf8'),ctx)
 return ctx
}
test('Запасная запись запускается после ошибки, без диалога',async()=>{
 const meta={artist:'Ashe',name:'Stop The Wedding!'}
 const first={...meta,key:'sc:1',source:'sc'},second={...meta,key:'dz:2',source:'dz',clip:2}
 const ctx=playerHarness(async()=>({items:[first,second]}))
 await ctx.resolveBeforePlay(0,[0],false)
 assert.equal(ctx.started,'sc:1')
 await ctx.retryRecording(0,first)
 assert.equal(ctx.started,'dz:2')
 await ctx.retryRecording(0,second)
 assert.match(ctx.message,/недоступна/)
})
test('Отключение фрагментов и отмена устаревшего запуска',async()=>{
 const ctx=playerHarness(async()=>({items:[{source:'dz',clip:1,key:'dz:1'}]}))
 ctx.state.noClips=true
 await ctx.resolveBeforePlay(0,[0],false)
 assert.equal(ctx.started,undefined)
 assert.match(ctx.message,/недоступна/)
 ctx.state.noClips=false
 const pending=ctx.resolveBeforePlay(0,[0],false)
 ctx.resolveJob++
 await pending
 assert.equal(ctx.started,undefined)
})
test('Параллельные запросы очереди используют один поиск',async()=>{
 let count=0
 const ctx=playerHarness(async()=>{count++;return {items:[]}})
 await Promise.all([ctx.recordings(0),ctx.recordings(0)])
 assert.equal(count,1)
})
test('SoundCloud без движения таймера переключается на резервную запись',async()=>{
 const handlers={},t={source:'sc',key:'sc:/ashe/song',ref:'/ashe/song'},timeouts=new Set()
 const widget={bind(k,fn){handlers[k]=fn},getDuration(){},getCurrentSound(){},play(){},pause(){},setVolume(){}}
 const ctx={state:{},localStorage:{},tracks:[t],id:0,document:{getElementById(){},body:{append(){}},createElement(){return {}}},
 audio:{volume:0.5},window:{SC:{Widget:true}},SC:{Widget:Object.assign(()=>widget,{Events:{READY:1,PLAY:2,PAUSE:3,PLAY_PROGRESS:4}})},
 pos:{},seek:{style:{setProperty(){}}},draw(){},retryRecording(){ctx.retried=true},
 setTimeout(fn){timeouts.add(fn);return fn},clearTimeout(fn){timeouts.delete(fn)},clearInterval(fn){timeouts.delete(fn)}}
 runInNewContext(readFileSync('web/online.js','utf8'),ctx)
 await ctx.playOnline(0)
 handlers[1]();handlers[2]();handlers[3]()
 assert.equal(timeouts.size,1)
 for(const fn of [...timeouts])fn()
 assert.equal(ctx.retried,true)
})

test('Плеер различает отмену загрузки, запуск и продолжение фрагмента',()=>{
 const app=readFileSync('web/app.js','utf8')
 const ctx={id:1,tracks:[{}, {source:'ya'}],queue:[1],mix:false,starting:true,resolveJob:2,loadedAudio:0,
  playNote:{},audio:{pause(){}},draw(){},closeOnline(){},usingAudio:()=>true,start(){ctx.started=true},playAudio(){ctx.resumed=true}}
 runInNewContext(app.slice(app.indexOf('function toggle(){'),app.indexOf('function step(')),ctx)
 ctx.toggle()
 assert.equal(ctx.resolveJob,3)
 assert.equal(ctx.starting,false)
 ctx.toggle()
 assert.equal(ctx.started,true)
 assert.equal(ctx.resumed,undefined)
 ctx.loadedAudio=1;ctx.audio.paused=true;ctx.toggle()
 assert.equal(ctx.resumed,true)
})

test('Оригинал YouTube имеет приоритет над автоматической заменой из старой библиотеки',()=>{
 const yt={source:'yt',key:'yt:DY7XljLkjJ4',ref:'DY7XljLkjJ4'}
 const ctx={state:{},localStorage:{},tracks:[{...yt,match:{source:'dz',clip:1}},{...yt,match:{source:'sc',manual:true}},{source:'yt',ref:'bad'}]}
 runInNewContext(readFileSync('web/online.js','utf8'),ctx)
 assert.equal(ctx.resolved(0).ref,yt.ref)
 assert.equal(ctx.resolved(1).source,'sc')
 assert.equal(ctx.resolved(2),null)
 ctx.state.audioOnly=true
 assert.equal(ctx.resolved(0),null)
 assert.equal(ctx.resolved(1).source,'sc')
})
test('Управление YouTube, окончание записи и отмена устаревших событий',async()=>{
 let events,failures=0,ended=0,seconds=0,playing=false
 const ctx={id:0,positionPoll:null,playerSeq:4,location:{origin:'http://127.0.0.1:5198'},btn:()=>'',esc:s=>s,original:()=>'',draw(){},
  setTimeout(){},clearTimeout(){},setInterval(){},clearInterval(){},syncVolume(){},repeat:false,URLSearchParams,
  document:{createElement:()=>({}),getElementById:()=>({replaceWith(){}}),body:{append(){},classList:{add(){}}}},
  window:{YT:{Player:function(frame,config){events=config.events;return {playVideo(){},pauseVideo(){},getDuration:()=>200,getCurrentTime:()=>9,seekTo:s=>seconds=s}}}},
  onlineState:v=>playing=v,updateTime(){},advanceQueue(){ended++},closeOnline(){ctx.playerSeq++},retryRecording(){failures++},notice(){},console:{warn(){}}}
 runInNewContext(readFileSync('web/youtube.js','utf8'),ctx)
 await ctx.playYouTube(0,{ref:'DY7XljLkjJ4'},4)
 events.onReady();events.onStateChange({data:1});assert.equal(playing,true)
 ctx.remote.seekTo(24000);assert.equal(seconds,24)
 events.onStateChange({data:2});assert.equal(playing,false)
 events.onStateChange({data:0});assert.equal(ended,1)
 events.onError({data:150});events.onError({data:150});assert.equal(failures,1)
 events.onStateChange({data:1});assert.equal(playing,false)
})

import {recordPriority} from './catalog.mjs'
test('Полная запись выше любого отрывка, YouTube Music выше видео',()=>{
 const items=[{source:'dz',clip:1},{source:'yt',video:true},{source:'sc',access:'SNIP'},{source:'yt',video:false},{source:'sc',access:'ALLOW'}]
 const sorted=items.map((t,i)=>({...t,rank:i===0?1:.87,i})).sort((a,b)=>recordPriority(b)-recordPriority(a))
 assert.deepEqual(sorted.map(t=>t.i),[4,3,1,2,0])
})
test('Локальный файл должен совпасть по исполнителю, названию и длительности',()=>{
 const ctx=playerHarness(async()=>({items:[]}))
 const t=ctx.tracks[0];t.d=199
 ctx.tracks.push({url:'blob:1',artist:'Ashe',name:t.name,d:59},{url:'blob:2',artist:'Other',name:t.name,d:199})
 assert.equal(ctx.localVersion(t),null)
 ctx.tracks.push({url:'blob:3',artist:'ASHE',name:'Stop The Wedding',d:200})
 assert.equal(ctx.localVersion(t).url,'blob:3')
})
test('При недоступности пропускает трек без повтора очереди',async()=>{
 const ctx=playerHarness(async()=>({items:[{source:'dz',clip:1,key:'dz:1'}]}))
 ctx.state.noClips=true
 ctx.start=i=>{ctx.next=i}
 await ctx.resolveBeforePlay(0,[0,1,2],false)
 assert.equal(ctx.next,1)
 ctx.next=null;ctx.state.noAutoplay=true
 ctx.skipUnavailable(1,[0,1,2],false)
 assert.equal(ctx.next,null)
})
test('Волна не воспроизводит отрывки даже при включённой настройке',async()=>{
 const ctx=playerHarness(async()=>({items:[{source:'dz',clip:1,key:'dz:1'}]}))
 ctx.unavailable=()=>{ctx.skipped=true}
 await ctx.resolveBeforePlay(0,[0],true)
 assert.equal(ctx.started,undefined)
 assert.equal(ctx.skipped,true)
})
test('Рабочая версия сохраняется, неудачная временно исключается',()=>{
 const ctx=playerHarness(async()=>({items:[]}))
 ctx.tracks[0].match={source:'yt',ref:'DY7XljLkjJ4',key:'yt:DY7XljLkjJ4'}
 ctx.resolved=i=>ctx.tracks[i].match;ctx.activeFile=null;ctx.playable=()=>true;ctx.localStorage={}
 ctx.rememberSuccess(0)
 const copy={key:'ya:1'}
 ctx.restoreSuccess(copy)
 assert.equal(copy.match.confirmed,true)
 assert.equal(copy.match.key,'yt:DY7XljLkjJ4')
 runInNewContext("failures.set('yt:DY7XljLkjJ4',Date.now()+10000)",ctx)
 const second={key:'ya:1'};ctx.restoreSuccess(second);assert.equal(second.match,undefined)
})

test('Поиск сохраняет конкретную загрузку и не смешивает unreleased с оригиналом',()=>{
 const exact={source:'yt',video:true,ref:'njHVNH3HAyw',key:'yt:njHVNH3HAyw',name:'CUPSIZE - день рождения (unreleased)',artist:'лина лифонова',d:101}
 const other={...exact,key:'yt:w9-RL7vU0-A',ref:'w9-RL7vU0-A',name:'CUPSIZE - день рождения',artist:'wowmeow'}
 assert.deepEqual(mergeResults([[other,exact]],'лина лифонова день рождения'),[exact])
 assert.ok(matchQuality(exact,other)<.86)
})
test('Совпадение общего названия не компенсирует другого артиста',()=>{
 const song={artist:'A',name:'A very very long song name with many more words',d:130}
 assert.ok(matchQuality(song,{...song,artist:'B'})<.86)
})

import {packet,activity,APP_ICON_URL,APP_REPO_URL} from './presence.mjs'
test('Discord получает трек, прогресс-бар, иконку и кнопку «Слушать вместе» только при воспроизведении',()=>{
 const meta={title:'Музыка',artist:'Исполнитель',album:'Альбом',source:'SoundCloud',cover:'https://example.org/a.jpg',url:'https://soundcloud.com/a/b',position:30,duration:180,playing:true}
 const a=activity(meta),frame=packet(1,a)
 assert.equal(frame.readUInt32LE(4),frame.length-8)
 assert.equal(JSON.parse(frame.subarray(8)).details,meta.title)
 assert.equal(a.assets.large_image,meta.cover)
 assert.equal(a.assets.large_text,meta.album)
 assert.equal(a.assets.small_image,APP_ICON_URL)
 assert.equal(a.assets.small_text,'esll // music · SoundCloud')
 assert.equal(a.timestamps.end-a.timestamps.start,180)
 assert.deepEqual(a.buttons,[{label:'Слушать вместе',url:meta.url},{label:'Скачать',url:'https://esllstudio.ru/cases/esll-music'}])
 const noCover=activity({title:'Локальный трек',artist:'Автор',playing:true})
 assert.equal(noCover.assets.large_image,APP_ICON_URL)
 assert.deepEqual(noCover.buttons,[{label:'Скачать',url:'https://esllstudio.ru/cases/esll-music'}])
 assert.equal(activity({...meta,playing:false}),null)
})

test('Поиск показывает быстрый источник, игнорирует старый запрос и не ждёт зависшую площадку',async()=>{
 const {progressiveSearch}=await import('./web/matching.js')
 const slow=Promise.withResolvers(),signal=new AbortController()
 const row={key:'au:1',source:'au',name:'Джин',artist:'CUPSIZE'}
 const updates=[]
 const done=progressiveSearch('джин',['sc','au','yt'],async src=>{
  if(src==='sc')return slow.promise
  if(src==='yt')throw Error('offline')
  return {items:[row]}
 },signal.signal,x=>updates.push(x))
 await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(updates.at(-1).items,[row])
 assert.equal(updates.at(-1).pending,1)
 const count=updates.length
 signal.abort()
 slow.resolve({items:[row]})
 await done
 assert.equal(updates.length,count)
})
test('Поиск по началу слова и латинице в названиях не смешивает разные записи',()=>{
 const t={key:'yt:1',name:'Джин (demo)',artist:'CUPSIZE'}
 assert.deepEqual(mergeResults([[t]],'джи'),[t])
 assert.deepEqual(mergeResults([[t]],'cupsize джин'),[t])
 assert.deepEqual(mergeResults([[t]],'cupsize лето'),[])
})

test('Spotify без ключей явно сообщает о необходимости подключения',async()=>{
 const r=await api(new Request('https://example.com/api/search?src=sp&q=test'),{})
 assert.deepEqual((await r.json()).setup,true)
})
test('Spotify и SoundCloud возвращают метаданные из API, без токенов в выдаче',async t=>{
 const id='1234567890123456789012'
 const env={SPOTIFY_CLIENT_ID:'test',SPOTIFY_CLIENT_SECRET:'hidden',SOUNDCLOUD_CLIENT_ID:'test',SOUNDCLOUD_CLIENT_SECRET:'hidden'}
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.endsWith('/token'))return Response.json({access_token:'private-token',expires_in:3600})
  assert.match(options.headers.Authorization,/private-token/)
  if(url.startsWith('https://api.spotify.com/'))return Response.json({tracks:{items:[{id,name:'Джин',artists:[{name:'CUPSIZE'}],duration_ms:35000}]}})
  return Response.json([{title:'Джин',user:{username:'CUPSIZE'},permalink_url:'https://soundcloud.com/cupsize/song',duration:35000}])
 })
 for(const src of ['sp','sc']){
  const r=await api(new Request('https://example.com/api/search?src='+src+'&q=джин'),env)
  const data=await r.json()
  assert.equal(data.items[0].source,src)
  assert.equal(data.items[0].d,35)
  assert.doesNotMatch(JSON.stringify(data),/private-token|hidden/)
 }
})

test('Публичная ссылка на отдельную запись Spotify работает без ключей',async t=>{
 const id='1234567890123456789012',url='https://open.spotify.com/intl-de/track/'+id+'?si=test'
 const track={id,title:'Джин',artists:[{name:'CUPSIZE'}],duration:35000}
 t.mock.method(globalThis,'fetch',async u=>{
  assert.equal(u,'https://open.spotify.com/embed/track/'+id)
  return new Response('<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{state:{data:{entity:track}}}}})+'</script>')
 })
 const {playlist}=await import('./catalog.mjs')
 const r=await playlist(url)
 assert.equal(r.items[0].artist,'CUPSIZE')
 assert.equal(r.items[0].source,'sp')
 assert.equal(r.items[0].d,35)
})
test('Точное слово в названии выше частичного совпадения',()=>{
 const rows=[{key:'a',name:'Джингл',artist:'А'},{key:'b',name:'CUPSIZE — джин (demo)',artist:'Б',video:true}]
 assert.equal(mergeResults([rows],'джин')[0].key,'b')
})

import {compareSemver,shapeUpdate,isTrustedSetupUrl} from './update.mjs'
test('Проверка обновлений сравнивает semver и доверяет только Setup.exe из GitHub Releases',()=>{
 assert.equal(compareSemver('0.5.1','0.5.0'),1)
 assert.equal(compareSemver('v1.0.0','0.9.9'),1)
 assert.equal(compareSemver('0.5.0','0.5.0'),0)
 assert.equal(compareSemver('0.4.9','0.5.0'),-1)
 const shaped=shapeUpdate({
  tag_name:'v0.6.0',
  html_url:'https://github.com/wxrrry/esll-music/releases/tag/v0.6.0',
  assets:[{name:'esll-music-0.6.0-Setup.exe',browser_download_url:'https://github.com/wxrrry/esll-music/releases/download/v0.6.0/esll-music-0.6.0-Setup.exe'}],
  body:'Новые возможности'
 },'0.5.0')
 assert.equal(shaped.available,true)
 assert.equal(shaped.latest,'0.6.0')
 assert.equal(isTrustedSetupUrl(shaped.downloadUrl),true)
 assert.equal(isTrustedSetupUrl('https://evil.example/Setup.exe'),false)
 assert.equal(isTrustedSetupUrl('https://github.com/wxrrry/esll-music/releases/download/../Setup.exe'),false)
})

test('Discord Application ID задан по умолчанию и скорость ограничена 0.8x-2.0x',()=>{
 const integ=readFileSync('web/integrations.js','utf8')
 assert.match(integ,/DEFAULT_DISCORD_ID='1586578585140068414'/)
 const app=readFileSync('web/app.js','utf8')
 assert.doesNotMatch(app,/class="brand"[^>]*>esll/)
 const fx=readFileSync('web/audiofx.js','utf8')
 const ctx={state:{},audio:{addEventListener(){}},window:{addEventListener(){}},document:{getElementById:()=>null,querySelectorAll:()=>[]},save(){},esc:s=>s,ic:()=>'',modal(){},pop:{open:false},setInterval(){},clearInterval(){}}
 runInNewContext(fx,ctx)
 assert.equal(ctx.clampSpeed(0.2),0.8)
 assert.equal(ctx.clampSpeed(3.5),2)
 assert.equal(ctx.clampSpeed(1.25),1.25)
 assert.equal(runInNewContext('EQ_BANDS.length',ctx),10)
 assert.equal(ctx.clampReverb(0.42),0.42)
 assert.equal(ctx.clampReverb(2),0.8)
 assert.equal(ctx.clampReverb(-1),0)
 assert.equal(ctx.clampCrossfade(6),6)
 assert.equal(ctx.clampCrossfade(25),10)
 ctx.setFxMode('slowed')
 assert.equal(ctx.state.speed,0.85)
 assert.equal(ctx.state.preservesPitch,false)
 assert.equal(ctx.state.reverb,0.42)
 ctx.setFxMode('nightcore')
 assert.equal(ctx.state.speed,1.25)
 assert.equal(ctx.state.preservesPitch,false)
})

import {isTrustedAudioUrl,offlineIdForKey,listOffline,removeOffline} from './offline.mjs'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('Офлайн-кэш проверяет URL и управляет списком файлов',()=>{
 assert.equal(isTrustedAudioUrl('https://api.audius.co/v1/tracks/123/stream'),true)
 assert.equal(isTrustedAudioUrl('http://127.0.0.1/audio.mp3'),false)
 assert.equal(isTrustedAudioUrl('https://127.0.0.1/audio.mp3'),false)
 assert.equal(isTrustedAudioUrl('file:///etc/passwd'),false)
 const dir=mkdtempSync(join(tmpdir(),'esll-off-'))
 try{
  const id=offlineIdForKey('au:123')
  writeFileSync(join(dir,id+'.bin'),Buffer.alloc(4096))
  writeFileSync(join(dir,'index.json'),JSON.stringify([{id,key:'au:123',name:'Test',artist:'Artist',size:4096}]))
  assert.equal(listOffline(dir).length,1)
  assert.equal(removeOffline(id,dir),true)
  assert.equal(listOffline(dir).length,0)
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('Discord показывает статус на паузе только при showPaused=true',()=>{
 const pausedHidden=activity({title:'Трек',artist:'Автор',playing:false,showPaused:false})
 assert.equal(pausedHidden,null)
 const pausedShown=activity({title:'Трек',artist:'Автор',playing:false,showPaused:true})
 assert.equal(pausedShown.details,'Трек')
 assert.match(pausedShown.state,/На паузе/)
 assert.equal(pausedShown.timestamps,undefined)
})

test('Ярлыки Windows в установщике не содержат запрещённых символов /',()=>{
 const iss=readFileSync('installer/setup.iss','utf8')
 const icons=iss.match(/\[Icons\][\s\S]*?(?=\n\[|$)/)?.[0]||''
 for(const line of icons.split(/\r?\n/).filter(l=>l.trim().startsWith('Name:'))){
  const name=line.match(/Name:\s*"([^"]+)"/)?.[1]||''
  assert.doesNotMatch(name,/\//)
 }
 assert.match(iss,/App Paths\\esll-music\.exe/)
 assert.match(iss,/Software\\Classes\\esllmusic/)
})

import {lastFridayDate,shapeReleases} from './catalog.mjs'
test('Новинки пятницы вычисляют дату пятницы и помечают свежие релизы',()=>{
 assert.equal(lastFridayDate(new Date('2026-12-27T12:00:00Z')),'2026-12-25')
 assert.equal(lastFridayDate(new Date('2026-12-25T05:00:00Z')),'2026-12-25')
 assert.equal(lastFridayDate(new Date('2026-12-24T12:00:00Z')),'2026-12-18')
 const res=shapeReleases(
  [{id:'1',name:'Old Album',artistName:'A',releaseDate:'2026-11-01',artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg',url:'https://music.apple.com/ru/album/old/1'},
   {id:'2',name:'Fresh Album',artistName:'B',releaseDate:'2026-12-25',artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/b/100x100bb.jpg',url:'https://music.apple.com/ru/album/fresh/2'}],
  [{id:'3',name:'Fresh Song',artistName:'C',releaseDate:'2026-12-24',artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/c/100x100bb.jpg',url:'https://music.apple.com/ru/album/s/3'}],
  new Date('2026-12-27T12:00:00Z')
 )
 assert.equal(res.friday,'2026-12-25')
 assert.equal(res.albums[0].name,'Fresh Album')
 assert.equal(res.albums[0].fresh,true)
 assert.match(res.albums[0].cover,/500x500bb\./)
 assert.equal(res.albums[1].fresh,false)
 assert.equal(res.tracks[0].fresh,true)
})

test('Анимация текста разбивает строки LRC и enhanced LRC на слова с таймкодами',()=>{
 const ctx={esc:s=>s}
 runInNewContext(readFileSync('web/features.js','utf8'),ctx)
 const std=ctx.parseSyncedLines('[00:10.00] Привет мой друг\n[00:13.00] Вторая строка',20)
 assert.equal(std.length,2)
 assert.equal(std[0].words.length,3)
 assert.ok(std[0].words[0].s<std[0].words[0].e)
 assert.ok(std[0].words[2].e<=13)
 const enh=ctx.parseSyncedLines('[00:05.00]<00:05.00>Раз <00:05.50>два <00:06.10>три',10)
 assert.equal(enh[0].words.length,3)
 assert.equal(enh[0].words[1].s,5.5)
})

import {createRoom,joinRoom,syncRoom,getRoom,leaveRoom,parseRelayLines} from './party.mjs'
test('Jam-комната создаётся, синхронизирует трек, пускает участников и передаётся в Discord party с secrets.join',()=>{
 const room=createRoom('Алекс')
 assert.equal(room.code.length,6)
 const joined=joinRoom(room.code,'Мария')
 assert.equal(joined.size,2)
 const synced=syncRoom(room.code,{playing:true,position:12,duration:200,track:{key:'sc:1',source:'sc',name:'Song',artist:'Artist',d:200}})
 assert.equal(synced.playing,true)
 assert.equal(synced.track.name,'Song')
 const fetched=getRoom(room.code)
 assert.equal(fetched.size,2)
 const act=activity({title:'Song',artist:'Artist',playing:true,url:'https://soundcloud.com/a/b',party:{code:room.code,size:fetched.size}})
 assert.deepEqual(act.party,{id:'esll-'+room.code,size:[2,10]})
 assert.deepEqual(act.secrets,{join:room.code})
 assert.equal(act.instance,true)
 assert.equal(act.buttons,undefined)
 assert.equal(act.assets.small_text,'Jam · '+room.code)
 const ndjson=[
  JSON.stringify({event:'message',time:100,message:JSON.stringify({type:'create',code:room.code,host:'Алекс',updatedAt:1000})}),
  JSON.stringify({event:'message',time:101,message:JSON.stringify({type:'join',code:room.code,name:'Дима',updatedAt:1001})}),
  JSON.stringify({event:'message',time:102,message:JSON.stringify({type:'state',code:room.code,host:'Алекс',playing:true,position:45,duration:200,track:{key:'sc:1',name:'Song'},updatedAt:1002})})
 ].join('\n')
 const parsed=parseRelayLines(ndjson,room.code)
 assert.equal(parsed.playing,true)
 assert.equal(parsed.position,45)
 assert.deepEqual(parsed.members,['Алекс','Дима'])
 assert.equal(leaveRoom(room.code,'Мария'),true)
 assert.equal(getRoom(room.code).size,1)
 assert.equal(leaveRoom(room.code,'Алекс'),true)
 assert.equal(getRoom(room.code),null)
})

import {getOfflineLyrics,getOfflineCover} from './offline.mjs'
test('Офлайн-кэш хранит и очищает тексты, а AudioFX ограничивает баланс L/R и режим 8D',()=>{
 const dir=mkdtempSync(join(tmpdir(),'esll-off2-'))
 try{
  const id=offlineIdForKey('au:999')
  writeFileSync(join(dir,id+'.bin'),Buffer.alloc(4096))
  writeFileSync(join(dir,id+'.img'),Buffer.alloc(512))
  writeFileSync(join(dir,id+'.lrc.json'),JSON.stringify({synced:'[00:01.00] Тест',text:'',source:'LRCLIB'}))
  writeFileSync(join(dir,'index.json'),JSON.stringify([{id,key:'au:999',name:'T',artist:'A',coverMime:'image/png',size:4096}]))
  assert.equal(getOfflineLyrics(id,dir).source,'LRCLIB')
  assert.equal(getOfflineCover(id,dir).mime,'image/png')
  assert.equal(listOffline(dir)[0].hasLyrics,true)
  assert.equal(listOffline(dir)[0].hasCover,true)
  assert.equal(removeOffline(id,dir),true)
  assert.equal(getOfflineLyrics(id,dir),null)
  assert.equal(getOfflineCover(id,dir),null)
 }finally{rmSync(dir,{recursive:true,force:true})}
 const fx=readFileSync('web/audiofx.js','utf8')
 const ctx={state:{},audio:{addEventListener(){}},window:{addEventListener(){}},document:{getElementById:()=>null,querySelectorAll:()=>[]},save(){},esc:s=>s,ic:()=>'',modal(){},pop:{open:false},setInterval(){},clearInterval(){}}
 runInNewContext(fx,ctx)
 assert.equal(ctx.clampPan(-3),-1)
 assert.equal(ctx.clampPan(2.5),1)
 assert.equal(ctx.clampPan(0.35),0.35)
 ctx.setFxMode('audio8d')
 assert.equal(ctx.state.mode8d,true)
 ctx.toggleNormalize()
 assert.equal(ctx.state.normalize,true)
})

test('YouTube использует www.youtube.com/embed и переключается на SoundCloud/Audius после ошибки',async()=>{
 const ytSrc=readFileSync('web/youtube.js','utf8')
 assert.match(ytSrc,/https:\/\/www\.youtube\.com\/embed\//)
 assert.doesNotMatch(ytSrc,/youtube-nocookie\.com/)
 const ytTrack={source:'yt',video:true,ref:'abc12345678',key:'yt:abc12345678',name:'Test Song',artist:'Artist'}
 const scAlt={source:'sc',key:'sc:/artist/test-song',ref:'/artist/test-song',name:'Test Song',artist:'Artist',access:'ALLOW'}
 const ctx={callApi:async()=>({items:[scAlt]}),tracks:[ytTrack],id:0,queue:[0],mix:false,exactSelection:0,playNote:{},resolveJob:0,state:{noClips:false},draw(){},save(){},start(i){ctx.started=ctx.tracks[i].match.key},notice(){},setTimeout:f=>f()}
 runInNewContext(readFileSync('web/engine.js','utf8'),ctx)
 await ctx.retryRecording(0,ytTrack)
 assert.equal(ctx.started,'sc:/artist/test-song')
})

import {isEmbeddableYouTube} from './catalog.mjs'
test('isEmbeddableYouTube отклоняет HTTP 401/403 и тихо переключает при ошибке 101/150',async t=>{
 const ytSrc=readFileSync('web/youtube.js','utf8')
 assert.doesNotMatch(ytSrc,/Встраивание запрещено/)
 t.mock.method(globalThis,'fetch',async url=>({status:url.includes('blockedId12')?401:200}))
 assert.equal(await isEmbeddableYouTube('blockedId12'),false)
 assert.equal(await isEmbeddableYouTube('allowedId12'),true)
})

import {resolveYoutubeAudio} from './ytstream.mjs'
test('Боковая панель рендерит все разделы без NaN и ytstream отклоняет невалидные ID',async()=>{
 const appSrc=readFileSync('web/app.js','utf8')
 const start=appSrc.indexOf('side.innerHTML=[')
 const end=appSrc.indexOf("].join('')",start)+"].join('')".length
 assert.ok(start>0&&end>start,'side.innerHTML array missing')
 const snippet=appSrc.slice(start,end)
 const ctx={
  side:{innerHTML:''},
  BRAND_MARK:'<svg></svg>',
  page:'home',
  partyState:{code:'ABCDEF'},
  state:{lists:[['Мой плейлист',0]]},
  nav:p=>'<nav>'+p+'</nav>',
  btn:(icon,title)=>'<button>'+title+'</button>',
  esc:s=>s,
  playlistArt:n=>'<img alt="'+n+'">'
 }
 runInNewContext(snippet,ctx)
 for(const label of ['Профиль','Поиск','Плейлисты','Jam-комната','Настройки','fav','recent','local','Мой плейлист','Создать плейлист']){
  assert.ok(ctx.side.innerHTML.includes(label),'Missing sidebar item: '+label)
 }
 assert.doesNotMatch(ctx.side.innerHTML,/NaN/)
 assert.equal(await resolveYoutubeAudio('../../etc/passwd'),null)
 assert.equal(await resolveYoutubeAudio('short'),null)
})

import {searchArtists,loadArtistProfile} from './catalog.mjs'
test('Поиск исполнителей и загрузка карточки артиста из Spotify embed',async t=>{
 assert.equal(identify('https://open.spotify.com/artist/1Xyo4u8uXC1ZmMpatF05PJ')[0],'sp-artist')
 t.mock.method(globalThis,'fetch',async url=>{
  if(url.includes('open.spotify.com/embed/artist/')){
   const entity={name:'The Weeknd',visualIdentity:{image:[{url:'https://i.scdn.co/image/big',maxWidth:640}]},trackList:[{uri:'spotify:track:0VjIjW4GlUZAMYd2vXMi3b',title:'Blinding Lights',subtitle:'The Weeknd',duration:200000}]}
   return new Response('<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{state:{data:{entity}}}}})+'</script>')
  }
  if(url.includes('/search/artist'))return Response.json({data:[{id:12345,name:'MACAN',nb_fan:62000,picture_big:'https://cdn-images.dzcdn.net/macan.jpg',link:'https://www.deezer.com/artist/12345'}]})
  if(url.includes('/albums'))return Response.json({data:[{id:99,title:'I AM 2',release_date:'2026-12-18',cover_big:'https://cdn-images.dzcdn.net/a.jpg',record_type:'album'}]})
  if(url.includes('/top'))return Response.json({data:[]})
  return Response.json({id:12345,name:'MACAN',nb_fan:62000,picture_big:'https://cdn-images.dzcdn.net/macan.jpg'})
 })
 const list=await searchArtists('MACAN',{})
 assert.equal(list.artists[0].name,'MACAN')
 assert.equal(list.artists[0].fans,62000)
 const profile=await loadArtistProfile({id:'1Xyo4u8uXC1ZmMpatF05PJ',source:'sp',name:'The Weeknd'},{})
 assert.equal(profile.artist.name,'The Weeknd')
 assert.equal(profile.artist.source,'sp')
 assert.equal(profile.tracks[0].name,'Blinding Lights')
 assert.deepEqual(profile.albums,[])
})

import {loadAppleAlbum} from './catalog.mjs'
test('Альбом Apple Music открывается по URL и ID через iTunes Lookup',async t=>{
 assert.deepEqual(identify('https://music.apple.com/ru/album/i-am-2/6847547122'),['ap-album','6847547122','ru'])
 t.mock.method(globalThis,'fetch',async()=>Response.json({
  results:[
   {wrapperType:'collection',collectionName:'I AM 2',artistName:'MACAN',releaseDate:'2026-12-18T08:00:00Z',artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg',collectionViewUrl:'https://music.apple.com/ru/album/i-am-2/6847547122'},
   {wrapperType:'track',trackId:111,trackName:'Terminal C',artistName:'MACAN',trackTimeMillis:185000,artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg'}
  ]
 }))
 const album=await loadAppleAlbum('6847547122','ru')
 assert.equal(album.title,'I AM 2')
 assert.equal(album.artist,'MACAN')
 assert.equal(album.items.length,1)
 assert.equal(album.items[0].name,'Terminal C')
 assert.equal(album.items[0].d,185)
})

import {loadYandexImport} from './catalog.mjs'
test('Импорт плейлистов, альбомов и треков из Яндекс Музыки',async t=>{
 assert.deepEqual(identify('https://music.yandex.ru/users/yamusic-top/playlists/1000'),['ya-list','yamusic-top/1000'])
 assert.deepEqual(identify('https://music.yandex.ru/playlists/lk.abc-123'),['ya-uuid','lk.abc-123'])
 assert.deepEqual(identify('https://music.yandex.ru/album/34176402'),['ya-album','34176402'])
 assert.deepEqual(identify('https://music.yandex.ru/album/34176402/track/100000'),['ya-track','100000'])
 t.mock.method(globalThis,'fetch',async()=>Response.json({
  result:{title:'Мой плейлист ЯМ',trackCount:1,tracks:[{track:{id:42,title:'Ночь',durationMs:190000,coverUri:'avatars.yandex.net/get/%%/orig',artists:[{name:'Автор'}],albums:[{id:7,title:'Релиз'}]}}]}
 }))
 const pl=await loadYandexImport('ya-list','yamusic-top/1000')
 assert.equal(pl.title,'Мой плейлист ЯМ')
 assert.equal(pl.items[0].name,'Ночь')
 assert.equal(pl.items[0].artist,'Автор')
 assert.equal(pl.items[0].d,190)
})

test('Импортированный трек Spotify/Apple ищет аналог через fallback-поиск',async()=>{
 const spTrack={source:'sp',key:'sp:123',name:'Cool Track (feat. Guest) [Remastered]',artist:'Cool Artist, Guest',d:200}
 const scAlt={source:'sc',key:'sc:/cool/track',ref:'/cool/track',name:'Cool Track',artist:'Cool Artist',access:'ALLOW'}
 const calls=[]
 const ctx={
  callApi:async(route,params)=>{
   calls.push([route,params])
   if(route==='resolve')return {items:[]}
   if(route==='search'&&params.src==='sc')return {items:[scAlt]}
   return {items:[]}
  },
  tracks:[spTrack],id:0,queue:[0],mix:false,playNote:{},resolveJob:0,
  state:{noClips:true},draw(){},save(){},start(i){ctx.started=ctx.tracks[i].match.key},notice(){},setTimeout:f=>f()
 }
 runInNewContext(readFileSync('web/engine.js','utf8'),ctx)
 await ctx.resolveBeforePlay(0,[0],false)
 assert.equal(ctx.started,'sc:/cool/track')
 assert.ok(calls.some(([r,p])=>r==='search'&&p.src==='sc'))
})

import {verifySetup} from './update.mjs'
test('Поиск исключает одноимённый трек другого исполнителя даже без точного результата',()=>{
 const wrong={key:'ya:1',name:'День рождения',artist:'Эффект & Лина Миллер'}
 assert.deepEqual(mergeResults([[wrong]],'день рождения лина лифонова'),[])
})
test('Волна сохраняет фазу на паузе и при смене частоты кадров',()=>{
 const ctx={}
 runInNewContext(readFileSync('web/ribbon.js','utf8'),ctx)
 function animate(fps){
  const s={phase:0,speed:.46,bass:0,mid:0,high:0}
  for(let i=0;i<fps*3;i++)ctx.advanceRibbon(s,1/fps,true,{bass:1,mid:.7,high:.4})
  const prev=s.phase
  ctx.advanceRibbon(s,40,false,null)
  assert.ok(s.phase>prev&&s.phase-prev<.08&&s.bass<1)
  return prev
 }
 assert.ok(Math.abs(animate(30)-animate(60))<.012)
})
test('Обновление проверяет размер и SHA-256 до запуска',()=>{
 const release={size:3,digest:'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'}
 assert.ok(verifySetup(Buffer.from('abc'),release))
 assert.ok(!verifySetup(Buffer.from('abd'),release))
 assert.ok(!verifySetup(Buffer.from('abc'),{...release,size:4}))
 assert.ok(!verifySetup(Buffer.from('abc'),{}))
})

import {createRoomRelay,syncRoomRelay} from './party.mjs'
test('Jam сообщает о сбое сервера и исключает локальные файлы',async t=>{
 const send=t.mock.method(globalThis,'fetch',async()=>new Response('',{status:503}))
 await assert.rejects(createRoomRelay('Гость'),{status:503})
 send.mock.mockImplementation(async()=>new Response('ok'))
 const room=await createRoomRelay('Host')
 await syncRoomRelay(room.code,{playing:true,track:{key:'local:1',name:'private.mp3'}})
 const event=JSON.parse(send.mock.calls.at(-1).arguments[1].body)
 assert.equal(event.track,null)
 assert.equal(event.playing,false)
 await (await import("./party.mjs")).leaveRoomRelay(room.code,"Host")
})

test('Смещение текста учитывается при переходе к строке и отдельно для каждого трека',()=>{
 const ctx={id:1,esc:s=>s}
 runInNewContext(readFileSync('web/features.js','utf8'),ctx)
 const seeked=[]
 ctx.jump=t=>seeked.push(t)
 ctx.lyricClock=()=>0
 ctx.syncWords=()=>{}
 ctx.document={getElementById:()=>({})}
 ctx.adjustLyrics(1)
 assert.equal(ctx.lyricShift(),.1)
 ctx.jumpToLine(2)
 ctx.jumpToLine(0)
 ctx.id=2
 assert.equal(ctx.lyricShift(),0)
 ctx.adjustLyrics(-1)
 ctx.jumpToLine(2)
 assert.deepEqual(seeked,[1.9,0,2.1])
 ctx.id=1
 assert.equal(ctx.lyricShift(),.1)
 ctx.adjustLyrics(0)
 assert.equal(ctx.lyricShift(),0)
 assert.match(ctx.renderSyncedHtml([{at:2,words:[]}]),/jumpToLine\(2\)/)
})

test('Волна ловит удары 120 BPM и не пульсирует повторно на ровном басе',()=>{
 const ctx={}
 runInNewContext(readFileSync('web/ribbon.js','utf8'),ctx)
 for(const fps of [30,60,120]){
  const s={}
  let hits=0
  for(let i=0;i<13*fps;i++){
   const t=i/fps,prev=s.pulse||0
   const kick=t<.5?0:t<5?.45*Math.exp(-10*(t%.5)):.45
   ctx.followBeat(s,1/fps,kick)
   if(s.pulse>prev)hits++
  }
  assert.equal(hits,10)
  ctx.followBeat(s,1/fps,null)
  assert.equal(s.pulse,0)
  ctx.followBeat(s,1/fps,.8)
  assert.equal(s.pulse,0)
 }
})
test('Цвета волны следуют обложке и плавно переходят между треками',()=>{
 const ctx={}
 runInNewContext(readFileSync('web/ribbon.js','utf8'),ctx)
 const cold=ctx.coverPalette([0,94,168,255,0,94,168,255,30,230,188,255])
 const warm=ctx.coverPalette([237,99,0,255,237,99,0,255,255,36,161,255])
 assert.ok(cold[0][2]>cold[0][0]&&cold[1][1]>cold[1][2])
 assert.ok(warm[0][0]>warm[0][2]&&warm[1][2]>warm[1][1])
 const middle=ctx.blendPalette(cold,warm,.5)
 assert.ok(middle[0][0]>cold[0][0]&&middle[0][0]<warm[0][0])
 assert.deepEqual(ctx.blendPalette(cold,warm,1),warm)
 const grey=ctx.coverPalette([0,0,0,255,128,128,128,255,255,0,0,0])
 assert.ok(grey.every(rgb=>Math.max(...rgb)-Math.min(...rgb)<25))
})

import {rankArtists,loadDeezerAlbum} from './catalog.mjs'
test('Исполнитель с точным именем выше совпадений по префиксу, альбом грузится по ID со всеми страницами',async t=>{
 const artists=rankArtists([{name:'MACAN remix',fans:100},{name:'Macan',fans:2},{name:'Other'}],'MACAN')
 assert.deepEqual(artists.map(a=>a.name),['Macan','MACAN remix'])
 const rows=Array.from({length:132},(_,i)=>({id:i+1,title:'Track '+i,duration:185}))
 t.mock.method(globalThis,'fetch',async input=>{
  const u=new URL(input)
  if(u.pathname==='/album/321')return Response.json({id:321,title:'Live',artist:{name:'M'},nb_tracks:132})
  assert.equal(u.pathname,'/album/321/tracks')
  const start=+u.searchParams.get('index')
  return Response.json({data:rows.slice(start,start+100),total:132})
 })
 const album=await loadDeezerAlbum('321')
 assert.equal(album.partial,false)
 assert.equal(album.items.length,132)
 assert.equal(album.items[131].key,'dz:132')
 const ctx={};runInNewContext(readFileSync('web/features.js','utf8'),ctx)
 ctx.openAppleAlbum=a=>a
 const meta=runInNewContext("artistAlbums=[{id:'321',title:'Live'}];playArtistAlbum(0)",ctx)
 assert.equal(meta.id,'321')
 assert.equal(meta.source,'dz')
})

import {createServer} from 'node:http'
import {setTimeout as delay} from 'node:timers/promises'
test('Два независимых клиента обмениваются заявками и получают Jam через поток событий',async t=>{
 const history=new Map(),clients=new Map()
 const server=createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost'),topic=u.pathname.split('/')[1]
  if(req.method==='POST'){
   let message=''
   for await(const part of req)message+=part
   const line=JSON.stringify({event:'message',message})+'\n'
   history.set(topic,(history.get(topic)||'')+line)
   for(const client of clients.get(topic)||[])client.write(line)
   return res.end('ok')
  }
  res.writeHead(200,{'Content-Type':'application/x-ndjson'})
  res.write(history.get(topic)||'\n')
  if(u.searchParams.has('poll'))return res.end()
  if(!clients.has(topic))clients.set(topic,new Set())
  clients.get(topic).add(res)
  res.on("close",()=>clients.get(topic).delete(res))
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const prev=process.env.ESLL_PARTY_RELAY
 process.env.ESLL_PARTY_RELAY='http://127.0.0.1:'+server.address().port
 t.after(()=>{
  if(prev===undefined)delete process.env.ESLL_PARTY_RELAY
  else process.env.ESLL_PARTY_RELAY=prev
  server.close();server.closeAllConnections()
 })
 const {desktopAccount,friendStore}=await import('./friends.mjs?isolated')
 function client(name){
  const db=openDB(true),store=friendStore(db)
  return async payload=>{
   const req=new Request('http://localhost/api/account?friends=1',{headers:{origin:'http://localhost','Content-Type':'application/json'},method:payload?'POST':'GET',body:payload?JSON.stringify(payload):undefined})
   const r=await desktopAccount(req,db,name,account,store)
   assert.ok(r.ok)
   return r.json()
  }
 }
 const first=client('a'),second=client('b')
 const a=(await first({action:'register',name:'Алекс'})).profile
 const b=(await second({action:'register',name:'Мария'})).profile
 await first({action:'invite',code:b.code})
 assert.equal((await second()).links[0].name,'Алекс')
 assert.ok(!JSON.stringify([...history]).includes(a.code))
 await second({action:'accept',code:a.code})
 assert.equal((await first()).links[0].accepted,1)
 assert.equal((await second()).links[0].accepted,1)
 await first({action:'remove',code:b.code})
 assert.equal((await second()).links.length,0)
 assert.equal((await first()).links.length,0)
 const host=await import('./party.mjs?host'),guest=await import('./party.mjs?guest')
 const {code}=await host.createRoomRelay('Alex')
 await guest.joinRoomRelay(code,'M')
 const track={key:'yt:aaaaaaaaaaa',source:'yt',name:'Music'}
 const when=Date.now()+2400
 await host.syncRoomRelay(code,{track,playing:true,startAt:when,position:0,duration:100})
 async function waitForRoom(pred){
  for(let i=0;i<100;i++){
   const r=await guest.getRoomRelay(code)
   if(pred(r))return r
   await delay(15)
  }
  assert.fail('Событие Jam не дошло')
 }
 const ready=await waitForRoom(r=>r?.startAt===when)
 assert.equal(ready.position,0)
 assert.ok(ready.members.includes('M'))
 await host.syncRoomRelay(code,{track,playing:false,position:1.75,seekId:2,duration:100})
 const seek=await waitForRoom(r=>r?.seekId===2)
 assert.equal(seek.position,1.75)
 assert.equal(seek.playing,false)
 await host.leaveRoomRelay(code,'Alex')
 await waitForRoom(r=>!r)
})

test('Jam запускает плееры по одному таймеру и перематывает при паузе, в том числе на 0,1 с',async()=>{
 const code='AAA123',key='yt:aaaaaaaaaaa',room={code,track:{key},playing:true,startAt:12000,sampledAt:10000,position:0,duration:200}
 const events=[]
 function player(isHost,now){
  const ctx={AbortSignal,window:{addEventListener(){}},id:0,tracks:[{key}],starting:false,playerSeq:1,draw(){},Date:{now:()=>now},
   setTimeout:(fn,delay)=>{now+=delay;fn()},audio:{currentTime:3.2,playbackRate:1},usingAudio:()=>true,isPlaying:()=>false,pop:{open:false},
   fetch:async()=>Response.json({room:{...room,playing:false,position:3.1,seekId:1,startAt:11000}}),jump:t=>events.push(t)}
  runInNewContext(readFileSync('web/party.js','utf8'),ctx)
  ctx.room={...room,isHost}
  runInNewContext('partyState=room;partyStart=12000',ctx)
  return {play:()=>ctx.partyLaunch(()=>events.push(now)),poll:()=>{ctx.starting=false;return ctx.pollPartyListener()}}
 }
 const a=player(true,10000),b=player(false,10720)
 await Promise.all([a.play(),b.play()])
 await b.poll()
 assert.deepEqual(events,[12000,12000,3.1])
})

test('track presets persist independently and restore the original sound',()=>{
 const fx=readFileSync('web/audiofx.js','utf8')
 let saved
 function player(state){
  const ctx={state,audio:{preservesPitch:true,addEventListener(){}},window:{addEventListener(){}},document:{getElementById:()=>null,querySelectorAll:()=>[]},save(){saved=JSON.stringify({...state,...ctx.globalSound()})},pop:{open:false},setInterval(){},clearInterval(){},notice(){}}
  runInNewContext(fx,ctx)
  return ctx
 }
 let p=player({speed:1.1})
 const a={source:'yt',key:'yt:1'},b={source:'sc',key:'sc:1'}
 p.selectTrackSound(a)
 p.setFxMode('nightcore');p.saveTrackSound('')
 assert.equal(p.fxShelf().items[0].name,'Nightcore')
 p.setFxMode('slowed');p.saveTrackSound('Slow')
 p.saveTrackSound('slow')
 assert.equal(p.fxShelf().items.length,2)
 p.selectTrackSound(b)
 assert.equal(p.audio.playbackRate,1.1)
 assert.equal(p.state.eqEnabled,false)
 p.selectTrackSound(a)
 assert.equal(p.audio.playbackRate,.85)
 p.useTrackSound(0)
 assert.equal(JSON.parse(saved).speed,1.1)
 p=player(JSON.parse(saved))
 p.selectTrackSound(a)
 assert.equal(p.audio.playbackRate,1.25)
 assert.equal(p.audio.preservesPitch,false)
 p.deleteTrackSound(0)
 assert.equal(p.audio.playbackRate,1.1)
 p.useTrackSound(0);p.useTrackSound(-1)
 assert.equal(p.audio.playbackRate,1.1)
 assert.equal(p.fxShelf().items.length,1)
})
test('only browser builds register navigator media session handlers',()=>{
 const src=readFileSync('web/integrations.js','utf8')
 for(const desktop of [true,false]){
  const actions=[]
  const ctx={location:{hostname:'127.0.0.1'},document:{documentElement:{hasAttribute:()=>desktop}},navigator:{mediaSession:{setActionHandler:name=>actions.push(name)}}}
  runInNewContext(src.slice(0,src.indexOf('function winAction')),ctx)
  ctx.registerTransport()
  assert.deepEqual(actions,desktop?[]:['nexttrack','previoustrack','play','pause','seekto'])
 }
})

test('loadArtistProfile falls back to iTunes when Spotify embed fails and Deezer top is empty',async t=>{
 t.mock.method(globalThis,'fetch',async input=>{
  const u=new URL(input)
  if(u.hostname==='open.spotify.com')return new Response('blocked',{status:403})
  if(u.hostname==='api.deezer.com'){
   if(u.pathname==='/search/artist')return Response.json({data:[{id:777,name:'Test Artist'}]})
   if(u.pathname==='/artist/777')return Response.json({id:777,name:'Test Artist',nb_fan:1234})
   if(u.pathname==='/artist/777/top')return Response.json({data:[]})
   if(u.pathname==='/artist/777/albums')return Response.json({data:[]})
   if(u.pathname==='/search')return Response.json({data:[]})
  }
  if(u.hostname==='itunes.apple.com'){
   return Response.json({results:[
    {trackId:101,trackName:'Hit One',artistName:'Test Artist',collectionName:'Debut',trackTimeMillis:195000,artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',trackViewUrl:'https://music.apple.com/track/101'},
    {trackId:102,trackName:'Unrelated',artistName:'Someone Else',collectionName:'Other',trackTimeMillis:180000,artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg'}
   ]})
  }
  return new Response('',{status:404})
 })
 const profile=await loadArtistProfile({id:'1234567890123456789012',source:'sp',name:'Test Artist'})
 assert.equal(profile.tracks.length,1)
 assert.equal(profile.tracks[0].key,'ap:101')
 assert.equal(profile.tracks[0].name,'Hit One')
 assert.equal(profile.tracks[0].d,195)
 assert.equal(profile.tracks[0].cover,'https://is1-ssl.mzstatic.com/image/thumb/500x500bb.jpg')
 assert.equal(profile.artist.image,'https://is1-ssl.mzstatic.com/image/thumb/500x500bb.jpg')
})

import {createEsllIdClient,pkcePair} from './esll-id.mjs'
test('ESLL ID client выполняет PKCE S256 вход, облачную синхронизацию и выход',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'esll-id-test-'))
 const calls=[]
 let openedUrl=''
 t.mock.method(globalThis,'fetch',async(url,opts={})=>{
  const u=new URL(url)
  calls.push([u.pathname,opts.method||'GET'])
  if(u.pathname==='/oauth/token'){
   const body=new URLSearchParams(opts.body)
   assert.equal(body.get('grant_type'),'authorization_code')
   assert.equal(body.get('client_id'),'esll-music')
   assert.ok(body.get('code_verifier').length>=43)
   return Response.json({access_token:'at-1',refresh_token:'rt-1',expires_in:900})
  }
  if(u.pathname==='/oauth/userinfo'){
   return Response.json({sub:'u-1',email:'test@esllstudio.ru',given_name:'Алекс'})
  }
  if(u.pathname==='/api/apps/esll-music/sync'&&(!opts.method||opts.method==='GET')){
   return Response.json({user:{id:'u-1',email:'test@esllstudio.ru',displayName:'Алекс'},profile:{code:'aabbccddeeff',name:'Алекс',bio:''},links:[],state:{fav:[0],waveMood:'chill'},version:2})
  }
  if(u.pathname==='/api/apps/esll-music/sync'&&opts.method==='PUT'){
   return Response.json({ok:true,version:3,saved:Date.now()})
  }
  if(u.pathname==='/oauth/revoke')return Response.json({ok:true})
  return new Response('',{status:404})
 })
 try{
  const {verifier,challenge}=pkcePair()
  assert.ok(verifier.length>=43&&challenge.length>=43)
  const client=createEsllIdClient({dataDir:dir,issuer:'https://id.esllstudio.ru',openBrowser:u=>{openedUrl=u;return true}})
  assert.equal(client.getStatus().authenticated,false)
  const reg=client.openRegister()
  assert.equal(reg.url,'https://id.esllstudio.ru/?mode=new')
  const {authUrl}=client.startAuth(5195)
  const parsed=new URL(authUrl)
  assert.equal(parsed.origin,'https://id.esllstudio.ru')
  assert.equal(parsed.pathname,'/oauth/authorize')
  assert.equal(parsed.searchParams.get('code_challenge_method'),'S256')
  assert.equal(parsed.searchParams.get('client_id'),'esll-music')
  assert.equal(openedUrl,authUrl)
  const state=parsed.searchParams.get('state')
  const bad=await client.handleCallback(new URL('http://127.0.0.1:5195/auth/callback?code=c1&state=wrong'),5195)
  assert.match(bad,/ОШИБКА/)
  const ok=await client.handleCallback(new URL(`http://127.0.0.1:5195/auth/callback?code=c1&state=${encodeURIComponent(state)}`),5195)
  assert.match(ok,/УСПЕШНО/)
  assert.equal(client.getStatus().authenticated,true)
  assert.equal(client.getStatus().user.email,'test@esllstudio.ru')
  const synced=await client.pullSync()
  assert.equal(synced.state.waveMood,'chill')
  const pushed=await client.pushSync({fav:[0,1],waveMood:'drive'})
  assert.equal(pushed.version,3)
  await client.logout()
  assert.equal(client.getStatus().authenticated,false)
 }finally{rmSync(dir,{recursive:true,force:true})}
 const html=readFileSync('web/index.html','utf8')
 assert.match(html,/esll-id\.js/)
 const js=readFileSync('web/esll-id.js','utf8')
 assert.match(js,/Войти через ESLL ID/)
 assert.match(js,/Создать аккаунт/)
 assert.match(js,/id\.esllstudio\.ru/)
})

test('openExternalUrl on Windows uses rundll32 instead of cmd start so & in OAuth URLs is not truncated',()=>{
 const src=readFileSync('esll-id.mjs','utf8')
 assert.doesNotMatch(src,/spawn\(\s*'cmd'\s*,\s*\[\s*'\/c'\s*,\s*'start'/)
 assert.match(src,/spawn\(\s*'rundll32'\s*,\s*\[\s*'url\.dll,FileProtocolHandler'/)
})

test('ESLL ID openAccount opens issuer and profile friends hub separates incoming, friends, and outgoing',()=>{
 const dir=mkdtempSync(join(tmpdir(),'esll-id-acc-'))
 let opened=''
 try{
  const client=createEsllIdClient({dataDir:dir,issuer:'https://id.esllstudio.ru',openBrowser:u=>{opened=u;return true}})
  const res=client.openAccount()
  assert.equal(res.url,'https://id.esllstudio.ru')
  assert.equal(res.opened,true)
  assert.equal(opened,'https://id.esllstudio.ru')
 }finally{rmSync(dir,{recursive:true,force:true})}
 const ctx={
  location:{hostname:'127.0.0.1'},
  localStorage:{},
  page:'profile',
  profilePane:'friends',
  state:{user:'Алекс',fav:[],recent:[],lists:[]},
  tracks:[],
  partyState:{code:'AB12CD'},
  esc:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  ic:name=>'<svg data-ic="'+name+'"></svg>',
  btn:(icon,label,click)=>'<button onclick="'+click+'">'+label+'</button>',
  setInterval(){},
  isEsllIdReady:()=>true,
  esllIdStatus:{authenticated:true,user:{email:'alex@esllstudio.ru'}},
  document:{hidden:false,activeElement:null,getElementById:()=>null,querySelectorAll:()=>[]}
 }
 runInNewContext(readFileSync('web/profile.js','utf8'),ctx)
 runInNewContext(`accountData=${JSON.stringify({
  profile:{code:'111122223333',name:'Алекс',bio:''},
  links:[
   {code:'aaaa11112222',name:'Входящий',accepted:0,sender:'aaaa11112222'},
   {code:'bbbb11112222',name:'Друг Один',accepted:1,sender:'111122223333'},
   {code:'cccc11112222',name:'Исходящий',accepted:0,sender:'111122223333'}
  ]
 })}`,ctx)
 assert.equal(ctx.incomingFriendRequests().length,1)
 assert.equal(ctx.incomingFriendRequests()[0].code,'aaaa11112222')
 const html=ctx.accountBlock()
 assert.match(html,/Входящие заявки \(1\)/)
 assert.match(html,/Мои друзья \(1\)/)
 assert.match(html,/Исходящие заявки \(1\)/)
 assert.match(html,/Слушать вместе/)
 assert.match(html,/111122223333/)
 assert.match(html,/Скопировать Jam/)
 const friendAvatarHtml=ctx.contactAvatar({name:'Аня',avatarUrl:'/uploads/a.png'})
 assert.match(friendAvatarHtml,/src="\/api\/esll-id\/avatar\?url=https%3A%2F%2Fid\.esllstudio\.ru%2Fuploads%2Fa\.png"/)
 let modalHtml=''
 ctx.modal=(title,body)=>{modalHtml=body}
 ctx.editProfile()
 assert.match(modalHtml,/openEsllAccount\(\)/)
 assert.match(modalHtml,/Сменить аватар и обложку в ESLL ID/)
})

import crypto from 'node:crypto'
import {verifyTelegramInitData,createSessionCookie,readSessionCookie} from './telegram-auth.mjs'
test('Telegram initData HMAC-SHA256 verification and signed session cookies',()=>{
 const botToken='123456:TEST_TOKEN_XYZ'
 const authDate=Math.floor(Date.now()/1000)
 const params=new URLSearchParams({
  auth_date:String(authDate),
  query_id:'AAHdF6IQAAAAAN0XohDhrOrc',
  start_param:'party_AB12CD',
  user:JSON.stringify({id:42,first_name:'Алекс',username:'alex'})
 })
 const pairs=[...params.entries()].map(([k,v])=>`${k}=${v}`).sort().join('\n')
 const secretKey=crypto.createHmac('sha256','WebAppData').update(botToken).digest()
 const hash=crypto.createHmac('sha256',secretKey).update(pairs).digest('hex')
 params.set('hash',hash)
 const ok=verifyTelegramInitData(params.toString(),botToken)
 assert.equal(ok.ok,true)
 assert.equal(ok.user.id,42)
 assert.equal(ok.startParam,'party_AB12CD')
 const bad=verifyTelegramInitData(params.toString().replace('party_AB12CD','party_ZZZZZZ'),botToken)
 assert.equal(bad.ok,false)
 const expParams=new URLSearchParams(params)
 expParams.set('auth_date',String(authDate-999999))
 const expPairs=[...expParams.entries()].filter(([k])=>k!=='hash').map(([k,v])=>`${k}=${v}`).sort().join('\n')
 expParams.set('hash',crypto.createHmac('sha256',secretKey).update(expPairs).digest('hex'))
 assert.equal(verifyTelegramInitData(expParams.toString(),botToken).ok,false)
 const cookie=createSessionCookie({sid:'s-123'},'secret-key',{secure:true})
 assert.match(cookie,/HttpOnly/)
 assert.match(cookie,/SameSite=None; Secure/)
 assert.deepEqual(readSessionCookie(cookie,'secret-key'),{sid:'s-123'})
 assert.equal(readSessionCookie(cookie,'wrong-key'),null)
 const html=readFileSync('web/index.html','utf8')
 assert.match(html,/mobile\.css/)
 assert.match(html,/telegram\.js/)
 assert.match(html,/id="mobileTabs"/)
})

test('resilientFetch retries friendAction on transient fetch failed with Connection close and localizes permanent failure',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'esll-id-retry-'))
 const headersSeen=[]
 let mode='transient'
 t.mock.method(globalThis,'fetch',async(url,opts={})=>{
  const u=new URL(url)
  if(u.pathname==='/oauth/token')return Response.json({access_token:'at-ok',refresh_token:'rt-ok',expires_in:900})
  if(u.pathname==='/api/apps/esll-music/friends'){
   headersSeen.push(opts.headers||{})
   if(mode==='transient'&&headersSeen.length===1)throw new TypeError('fetch failed')
   if(mode==='fail')throw Object.assign(new TypeError('fetch failed'),{cause:{code:'ECONNRESET'}})
   return Response.json({ok:true,links:[{code:'aabbccddeeff',name:'Друг',accepted:0,sender:'self'}]})
  }
  return new Response('',{status:404})
 })
 try{
  const client=createEsllIdClient({dataDir:dir,issuer:'https://id.esllstudio.ru',openBrowser:()=>true})
  const {authUrl}=client.startAuth(5195)
  const st=new URL(authUrl).searchParams.get('state')
  await client.handleCallback(new URL(`http://127.0.0.1:5195/auth/callback?code=c1&state=${encodeURIComponent(st)}`),5195)
  const ok=await client.friendAction({action:'invite',code:'aabbccddeeff'})
  assert.equal(ok.ok,true)
  assert.equal(headersSeen.length,2)
  assert.equal(headersSeen[1].Connection,'close')
  mode='fail'
  await assert.rejects(client.friendAction({action:'invite',code:'aabbccddeeff'}),e=>{
   assert.match(e.message,/Нет связи с сервером ESLL ID/)
   assert.match(e.message,/ECONNRESET/)
   assert.doesNotMatch(e.message,/^fetch failed$/i)
   return true
  })
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('dislike hides tracks from recommendations, search resultRow includes like button, and shared track link round-trips',()=>{
 const appSrc=readFileSync('web/app.js','utf8')
 const start=appSrc.indexOf('function trackSig(t){')
 const end=appSrc.indexOf('let dragTrackIdx=',start)
 assert.ok(start>0&&end>start,'dislike helpers missing in web/app.js')
 const notices=[]
 const ctx={
  id:1,
  tracks:[{key:'sc:1',source:'sc',name:'Ночь',artist:'Кишлак',d:180},{key:'sc:2',source:'sc',name:'День',artist:'Тест',d:150}],
  state:{fav:[0],disliked:[]},
  waveIds:[0,1],
  queue:[0,1],
  results:{hidden:true},
  btn:(icon,label,click,cls='')=>`<button data-ic="${icon}" class="${cls}" onclick="${click}">${label}</button>`,
  save(){},draw(){},scheduleWave(){},step(){},notice:m=>notices.push(m)
 }
 runInNewContext(appSrc.slice(start,end),ctx)
 assert.equal(ctx.isDisliked(0),false)
 ctx.dislike(0)
 assert.equal(ctx.isDisliked(0),true)
 assert.deepEqual(Array.from(ctx.state.fav),[])
 assert.deepEqual(Array.from(ctx.waveIds),[1])
 assert.match(ctx.dislikeBtn(0),/heart-off/)
 ctx.like(0)
 assert.equal(ctx.isDisliked(0),false)
 assert.deepEqual(Array.from(ctx.state.fav),[0])

 const onlineSrc=readFileSync('web/online.js','utf8')
 const rStart=onlineSrc.indexOf('function resultRow(i,k){')
 const rEnd=onlineSrc.indexOf('function searchLinks(',rStart)
 assert.ok(rStart>0&&rEnd>rStart)
 const sCtx={
  id:0,
  tracks:[{key:'sc:1',source:'sc',name:'Трек',artist:'Артист',d:180}],
  art:()=>'<img>',
  info:()=>'<b>Трек</b>',
  esc:s=>s,
  sourceLabel:()=>'SoundCloud',
  time:()=>'3:00',
  heart:i=>`<button data-like="${i}">heart</button>`,
  btn:(icon,label)=>`<button data-ic="${icon}">${label}</button>`
 }
 runInNewContext(onlineSrc.slice(rStart,rEnd),sCtx)
 const rowHtml=sCtx.resultRow(0)
 assert.match(rowHtml,/data-like="0"/)

 const fCtx={tracks:[],esc:s=>s,artUrl:t=>t.cover||'',TextEncoder,TextDecoder,btoa,atob}
 runInNewContext(readFileSync('web/features.js','utf8'),fCtx)
 const orig={key:'yt:abcdefghijk',source:'yt',name:'Моя песня',artist:'Кишлак',d:205,cover:'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg',link:'https://youtube.com/watch?v=abcdefghijk'}
 const tok=fCtx.encodeSharedTrack(orig)
 const decoded=fCtx.decodeSharedTrack(tok)
 assert.equal(decoded.key,orig.key)
 assert.equal(decoded.name,orig.name)
 assert.equal(decoded.artist,orig.artist)
 assert.equal(decoded.d,orig.d)
 assert.equal(decoded.cover,orig.cover)
})

test('Jam calibrates clock skew against relay Date header so guest does not jump ahead 7s',async t=>{
 const realNow=Date.now
 const baseMs=Math.floor(realNow()/1000)*1000
 const serverDate=new Date(baseMs).toUTCString()
 const messages=[]
 const prevRelay=process.env.ESLL_PARTY_RELAY
 process.env.ESLL_PARTY_RELAY='https://relay.invalid'
 t.after(()=>{
  Date.now=realNow
  if(prevRelay===undefined)delete process.env.ESLL_PARTY_RELAY
  else process.env.ESLL_PARTY_RELAY=prevRelay
 })
 t.mock.method(globalThis,'fetch',async(url,opts={})=>{
  const headers={'Date':serverDate,'Content-Type':'application/x-ndjson'}
  if(opts.method==='POST'){
   const line=JSON.stringify({event:'message',time:Math.floor(baseMs/1000),message:opts.body})+'\n'
   messages.push(line)
   return new Response('ok',{status:200,headers})
  }
  const body=messages.join('')
  if(String(url).includes('poll=1'))return new Response(body,{status:200,headers})
  return new Response(body,{status:200,headers})
 })
 // Host PC clock is 7 seconds behind the relay server.
 Date.now=()=>baseMs-7000
 const host=await import('./party.mjs?skewhost')
 const {code}=await host.createRoomRelay('Host')
 await host.syncRoomRelay(code,{track:{key:'yt:aaaaaaaaaaa',source:'yt',name:'Track'},playing:true,position:0,duration:180})
 // Guest PC clock matches the relay server.
 Date.now=()=>baseMs
 const guest=await import('./party.mjs?skewguest')
 await guest.joinRoomRelay(code,'Guest')
 const room=await guest.getRoomRelay(code)
 assert.ok(room.position<1.0,`Expected guest position < 1.0s, got ${room.position}`)
})

test('ESLL ID deduplicates concurrent refresh requests and preserves session on transient 502',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'esll-id-mutex-'))
 let refreshCalls=0,tokenPhase='ok'
 t.mock.method(globalThis,'fetch',async(url,opts={})=>{
  const u=new URL(url)
  if(u.pathname==='/oauth/token'){
   const body=new URLSearchParams(opts.body)
   if(body.get('grant_type')==='authorization_code'){
    return Response.json({access_token:'at-0',refresh_token:'rt-0',expires_in:60})
   }
   refreshCalls++
   await new Promise(r=>setTimeout(r,30))
   if(tokenPhase==='502')return new Response('bad gateway',{status:502})
   return Response.json({access_token:'at-new-'+refreshCalls,refresh_token:'rt-new-'+refreshCalls,expires_in:900})
  }
  if(u.pathname==='/api/apps/esll-music/sync'){
   if(opts.headers?.Authorization==='Bearer at-0')return new Response(JSON.stringify({error:'expired'}),{status:401})
   return Response.json({user:{id:'u1',displayName:'Alex'},state:{}})
  }
  return new Response('',{status:404})
 })
 try{
  const client=createEsllIdClient({dataDir:dir,issuer:'https://id.esllstudio.ru',openBrowser:()=>true})
  const {authUrl}=client.startAuth(5195)
  const st=new URL(authUrl).searchParams.get('state')
  await client.handleCallback(new URL(`http://127.0.0.1:5195/auth/callback?code=c1&state=${encodeURIComponent(st)}`),5195)
  await Promise.all([client.pullSync(),client.pullSync(),client.pullSync()])
  assert.equal(refreshCalls,1,'Concurrent 401s must share a single refresh request')
  assert.equal(client.getStatus().authenticated,true)
  // Transient 502 during forced refresh must NOT clear the saved session.
  writeFileSync(join(dir,'esll-id-session.json'),JSON.stringify({accessToken:'at-expired',refreshToken:'rt-live',expiresAt:Date.now()-1000,user:{id:'u1'}}))
  tokenPhase='502'
  await assert.rejects(client.pullSync(),e=>e.status===502)
  assert.equal(client.getStatus().authenticated,true,'Session must survive transient 502')
 }finally{rmSync(dir,{recursive:true,force:true})}
})

import {checkServices} from './catalog.mjs'
test('checkServices ignores 403/404 and reports exact Russian failure reasons',async t=>{
 t.mock.method(globalThis,'fetch',async url=>{
  const h=new URL(url).hostname
  if(h==='genius.com')return new Response('cf',{status:403})
  if(h==='lrclib.net')return new Response('nf',{status:404})
  if(h==='music.youtube.com'){const e=new Error('timeout');e.name='TimeoutError';throw e}
  if(h==='open.spotify.com'){throw Object.assign(new TypeError('fetch failed'),{cause:{code:'ECONNRESET'}})}
  if(h==='api.music.yandex.net')return new Response('geo',{status:451})
  if(h==='music.esllstudio.ru')return new Response('err',{status:503})
  return new Response('ok',{status:200})
 })
 const res=await checkServices()
 assert.ok(!res.failed.includes('Genius'),'HTTP 403 must not be treated as offline')
 assert.ok(!res.failed.includes('Тексты (LRCLIB)'),'HTTP 404 must not be treated as offline')
 const byName=Object.fromEntries(res.issues.map(x=>[x.name,x.reason]))
 assert.equal(byName['YouTube Music'],'таймаут')
 assert.equal(byName['Spotify'],'соединение сброшено')
 assert.equal(byName['Яндекс Музыка'],'недоступен в регионе (HTTP 451)')
 assert.equal(byName['Jam'],'ошибка сервера (HTTP 503)')
})

test('ESLL ID fetchAvatar proxies issuer images with Bearer auth and rejects other origins',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'esll-id-avatar-'))
 const seen=[]
 t.mock.method(globalThis,'fetch',async(url,opts={})=>{
  seen.push([String(url),opts.headers?.Authorization||''])
  return new Response(Uint8Array.from([137,80,78,71]),{status:200,headers:{'Content-Type':'image/png'}})
 })
 try{
  writeFileSync(join(dir,'esll-id-session.json'),JSON.stringify({accessToken:'tok-img',refreshToken:'rt',expiresAt:Date.now()+60000}))
  const client=createEsllIdClient({dataDir:dir,issuer:'https://id.esllstudio.ru',openBrowser:()=>true})
  const img=await client.fetchAvatar('/uploads/a.png')
  assert.equal(img.contentType,'image/png')
  assert.equal(img.buf.length,4)
  assert.deepEqual(seen,[['https://id.esllstudio.ru/uploads/a.png','Bearer tok-img']])
  await assert.rejects(client.fetchAvatar('https://evil.example/a.png'),{status:403})
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('openFriendProfile and renderFriendProfile show friend avatar, bio, code, and Jam invite',async()=>{
 const view={innerHTML:''}
 let curPage='profile'
 const tracks=[]
 const ctx={
  location:{hostname:'127.0.0.1'},
  localStorage:{},
  page:'profile',
  profilePane:'friends',
  state:{user:'Алекс',fav:[],recent:[],lists:[]},
  tracks,
  partyState:{code:'AB12CD'},
  view,
  esc:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  ic:name=>'<svg data-ic="'+name+'"></svg>',
  btn:(icon,label,click)=>'<button onclick="'+click+'">'+label+'</button>',
  remember:t=>{const i=tracks.findIndex(x=>x.key===t.key);if(i>=0)return i;tracks.push(t);return tracks.length-1},
  heart:i=>'<button data-like="'+i+'">like</button>',
  rows:ids=>'<div class="rowsMock">'+ids.map(i=>tracks[i].name).join(',')+'</div>',
  setInterval(){},
  isEsllIdReady:()=>true,
  esllIdStatus:{authenticated:true,issuer:'https://id.esllstudio.ru',user:{email:'alex@esllstudio.ru'}},
  go:p=>{curPage=p;ctx.page=p},
  draw:()=>{},
  fetch:async url=>{
   if(String(url).includes('/api/friend/card?code=bbbb11112222')){
    return {ok:true,json:async()=>({card:{
     name:'Аня',
     bio:'Люблю инди',
     avatarUrl:'/uploads/anya.png',
     waveMood:'Спокойное',
     nowPlaying:{key:'sc:np1',source:'sc',name:'Ночной город',artist:'Луна',cover:'https://img.example/np.jpg',d:180},
     stats:{seconds:7500,listens:42,favCount:12,listsCount:3,artistsCount:9},
     topTracks:[{key:'sc:t1',source:'sc',name:'Осень',artist:'Кино',cover:'https://img.example/t1.jpg',d:200,count:11}],
     topArtists:[{name:'Кино',count:15,image:'https://img.example/a1.jpg'}],
     favTracks:[{key:'dz:f1',source:'dz',name:'Звезда',artist:'Цой',cover:'https://img.example/f1.jpg',d:210}],
     playlists:[{name:'Вечер',count:8,cover:'https://img.example/p1.jpg'}]
    }})}
   }
   return {ok:false}
  },
  document:{hidden:false,activeElement:null,getElementById:()=>null,querySelectorAll:()=>[]}
 }
 runInNewContext(readFileSync('web/profile.js','utf8'),ctx)
 runInNewContext(`accountData=${JSON.stringify({
  profile:{code:'111122223333',name:'Алекс'},
  links:[{code:'bbbb11112222',name:'Аня',accepted:1,sender:'111122223333',bio:'Люблю инди',avatarUrl:'/uploads/anya.png'}]
 })}`,ctx)
 assert.match(ctx.accountBlock(),/openFriendProfile\(this\.dataset\.code\)/)
 await ctx.openFriendProfile('bbbb11112222')
 assert.equal(curPage,'friend')
 ctx.renderFriendProfile()
 assert.match(view.innerHTML,/Аня/)
 assert.match(view.innerHTML,/Люблю инди/)
 assert.match(view.innerHTML,/bbbb11112222/)
 assert.match(view.innerHTML,/\/api\/esll-id\/avatar\?url=https%3A%2F%2Fid\.esllstudio\.ru%2Fuploads%2Fanya\.png/)
 assert.match(view.innerHTML,/Слушать вместе/)
 assert.match(view.innerHTML,/К друзьям/)
 assert.match(view.innerHTML,/СЕЙЧАС СЛУШАЕТ/)
 assert.match(view.innerHTML,/Ночной город/)
 assert.match(view.innerHTML,/2 ч 5 мин/)
 assert.match(view.innerHTML,/42/)
 assert.match(view.innerHTML,/Самые <em>прослушиваемые<\/em>/)
 assert.match(view.innerHTML,/Осень/)
 assert.match(view.innerHTML,/11 раз/)
 assert.match(view.innerHTML,/Топ <em>исполнителей<\/em>/)
 assert.match(view.innerHTML,/Кино/)
 assert.match(view.innerHTML,/Избранное <em>друга<\/em>/)
 assert.match(view.innerHTML,/Звезда/)
 assert.match(view.innerHTML,/Плейлисты <em>друга<\/em>/)
 assert.match(view.innerHTML,/Вечер/)
})

test('publishProfileCard and fetchProfileCard encrypt and decrypt friend profile cards via relay',async t=>{
 const {publishProfileCard,fetchProfileCard}=await import('./friends.mjs?cardtest')
 const inbox=new Map()
 const oldFetch=globalThis.fetch
 t.after(()=>{globalThis.fetch=oldFetch})
 globalThis.fetch=async(url,opts={})=>{
  const u=new URL(url)
  if(opts.method==='POST'){
   const topic=u.pathname.split('/').pop()||''
   assert.ok(topic.length<=64,'relay topic exceeds 64 chars: '+topic)
   assert.match(u.pathname,/^\/api\/jam-relay\/esll-p-[a-f0-9]{32}$/)
   const body=String(opts.body||'')
   assert.ok(body.length<3950,'payload exceeds relay limit: '+body.length)
   assert.ok(!body.includes('Секретный трек'),'plaintext track leaked to relay')
   assert.ok(!body.includes('Секретный артист'),'plaintext artist leaked to relay')
   assert.ok(!body.includes('Аня'),'plaintext name leaked to relay')
   inbox.set(topic,[...(inbox.get(topic)||[]),JSON.stringify({message:body})])
   return new Response('ok',{status:200})
  }
  const topic=u.pathname.replace(/\/json$/,'').split('/').pop()||''
  return new Response((inbox.get(topic)||[]).join('\n'),{status:200})
 }
 const code='abcdef123456'
 const fresh=await import('./friends.mjs?cardread')
 // Fetch before publish must return null and NOT cache null
 assert.equal(await fresh.fetchProfileCard(code),null)
 const mkTrack=(n)=>({key:'sc:'+n,source:'sc',name:'Секретный трек '+n+' с длинным названием',artist:'Секретный артист '+n,cover:'https://i1.sndcdn.com/artworks-long-cover-url-'+n+'-t500x500.jpg',d:180+n})
 const pub=await publishProfileCard(code,{
  name:'Аня',
  bio:'Привет, слушаю много музыки каждый день',
  avatarUrl:'https://id.esllstudio.ru/uploads/a.png',
  waveMood:'Бодрое',
  updatedAt:Date.now()-5000,
  nowPlaying:mkTrack(0),
  stats:{seconds:3600,listens:10,favCount:10,listsCount:6,artistsCount:5},
  topTracks:Array.from({length:8},(_,i)=>({...mkTrack(i+1),count:20-i})),
  topArtists:Array.from({length:5},(_,i)=>({name:'Секретный артист '+(i+1),count:15-i,image:'https://i1.sndcdn.com/artworks-artist-'+i+'-t500x500.jpg'})),
  favTracks:[...Array.from({length:10},(_,i)=>mkTrack(i+10)),{key:'local:9',source:'local',name:'Локальный',artist:'Я',d:100}],
  playlists:Array.from({length:6},(_,i)=>({name:'Плейлист '+i,count:4+i,cover:'https://i1.sndcdn.com/artworks-pl-'+i+'-t500x500.jpg'}))
 })
 assert.equal(pub.ok,true)
 assert.equal(pub.card.favTracks.length,10)
 const code2='fedcba654321'
 await publishProfileCard(code2,{name:'Борис',topTracks:[{name:'Трек',artist:'Исп',count:3}],updatedAt:1000})
 // Test decryption from relay using fresh import (proves null was not cached)
 const loaded=await fresh.fetchProfileCard(code)
 assert.equal(loaded.name,'Аня')
 assert.match(loaded.nowPlaying.name,/Секретный трек/)
 assert.equal(loaded.topTracks[0].count,20)
 assert.match(loaded.topArtists[0].name,/Секретный артист/)
 assert.equal(loaded.playlists.length>=3,true)
 assert.equal(await fresh.fetchProfileCard('bad'),null)
})

test('saveLocalUpload and updateOfflineCover persist local audio files on disk with dedup',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const {saveLocalUpload,updateOfflineCover,listOffline,getOfflineFile,getOfflineCover}=await import('./offline.mjs?localtest')
 const dir=mkdtempSync(join(tmpdir(),'esll-local-'))
 try{
  const audio=Buffer.alloc(2048,0x42)
  const item1=saveLocalUpload({name:'Мой трек',artist:'Мой артист',d:185,mime:'audio/mpeg',fxKey:'fx1'},audio,null,dir)
  assert.equal(item1.local,true)
  assert.match(item1.key,/^local:[a-f0-9]{16}$/)
  assert.equal(item1.hasCover,false)
  const cover=Buffer.alloc(512,0x7f)
  assert.equal(updateOfflineCover(item1.id,cover,'image/png',dir),true)
  const item2=saveLocalUpload({name:'Мой трек',artist:'Мой артист',d:185,mime:'audio/mpeg',fxKey:'fx1'},audio,null,dir)
  assert.equal(item2.id,item1.id)
  assert.equal(item2.hasCover,true)
  const listed=listOffline(dir)
  assert.equal(listed.length,1)
  assert.equal(listed[0].local,true)
  assert.equal(listed[0].hasCover,true)
  assert.equal(getOfflineFile(item1.id,dir).size,2048)
  assert.equal(getOfflineCover(item1.id,dir).mime,'image/png')
 }finally{
  rmSync(dir,{recursive:true,force:true})
 }
})

test('share links use esllmusic:// protocol URLs on desktop',()=>{
 const fCtx={tracks:[{key:'sc:1',source:'sc',name:'Песня',artist:'Артист',d:120}],location:{hostname:'127.0.0.1',origin:'http://127.0.0.1:5197'},artUrl:()=>'',esc:s=>s,TextEncoder,TextDecoder,btoa,atob}
 runInNewContext(readFileSync('web/features.js','utf8'),fCtx)
 const tLink=fCtx.buildTrackShareLink(0)
 assert.match(tLink,/^esllmusic:\/\/track\/[A-Za-z0-9_-]+$/)
 const pCtx={window:{addEventListener(){}},location:{hostname:'127.0.0.1',origin:'http://127.0.0.1:5197'}}
 runInNewContext(readFileSync('web/party.js','utf8'),pCtx)
 assert.equal(pCtx.buildPartyShareLink('AB12CD'),'esllmusic://party/AB12CD')
})

test('matchQuality and isValidTrackMatch block wrong-artist audio substitutions',()=>{
 const cupsize={artist:'CUPSIZE',name:'оригами',d:144}
 assert.ok(matchQuality(cupsize,{artist:'Nikolay',name:'АрХангел feat. Белла - Оригами',d:196})<.65)
 assert.ok(matchQuality(cupsize,{artist:'fan_channel',name:'CUPSIZE - оригами',d:144})>=.68)
 const madk1d={artist:'madk1d',name:'так похуй',d:108}
 assert.ok(matchQuality(madk1d,{artist:'Другой',name:'так похуй',d:108})<.65)
 assert.ok(matchQuality(madk1d,{artist:'madk1d',name:'так похуй',d:108})>=.9)
 const ctx={localStorage:{},tracks:[],id:0,queue:[],mix:false,playNote:{},resolveJob:0,state:{noClips:false},draw(){},save(){},start(){},notice(){},setTimeout:f=>f()}
 runInNewContext(readFileSync('web/engine.js','utf8'),ctx)
 assert.equal(ctx.isValidTrackMatch(cupsize,{key:'au:g63lwvp',artist:'Nikolay',name:'АрХангел feat. Белла - Оригами',d:196}),false)
 assert.equal(ctx.isValidTrackMatch(madk1d,{key:'sc:other',artist:'Другой',name:'так похуй',d:108}),false)
 assert.equal(ctx.isValidTrackMatch(cupsize,{key:'yt:KEviVqwhLVw',artist:'CUPSIZE',name:'оригами',d:144}),true)
 assert.equal(ctx.isValidTrackMatch(cupsize,{key:'yt:fan',artist:'fan_channel',name:'CUPSIZE - оригами',d:144}),true)
 assert.equal(ctx.isValidTrackMatch(cupsize,{key:'sc:man',manual:true,artist:'Anyone',name:'Anything',d:300}),true)
})

test('queue drawer manages enqueueNext, enqueueLast, move, shuffle, clear, and saveQueueAsPlaylist',()=>{
 const qBtn={title:'',dataset:{},classList:{vals:new Set(),toggle(c,v){v?this.vals.add(c):this.vals.delete(c)}}}
 const drawer={id:'queueDrawer',hidden:true,innerHTML:'',setAttribute(){}}
 const els={queueBtn:qBtn}
 const notices=[]
 const ctx={
  tracks:[
   {key:'sc:0',name:'Первый',artist:'А'},
   {key:'sc:1',name:'Второй',artist:'Б'},
   {key:'sc:2',name:'Третий',artist:'В'},
   {key:'sc:3',name:'Четвёртый',artist:'Г'}
  ],
  id:0,
  queue:[0,1],
  state:{lists:[]},
  page:'home',
  pop:{open:false,close(){this.open=false}},
  esc:s=>String(s??''),
  ic:n=>'<svg data-ic="'+n+'"></svg>',
  btn:(i,l,fn)=>'<button onclick="'+fn+'">'+l+'</button>',
  art:()=>'<img class="art">',
  icons(){},
  save(){},
  draw(){},
  saveResume(){},
  notice:m=>notices.push(m),
  document:{
   getElementById:id=>els[id]||null,
   createElement:()=>drawer,
   body:{appendChild:el=>{els[el.id]=el}},
   querySelectorAll:()=>[]
  }
 }
 runInNewContext(readFileSync('web/features.js','utf8'),ctx)
 ctx.enqueueNext(2)
 assert.deepEqual([...ctx.queue],[0,2,1])
 ctx.enqueueLast(3)
 assert.deepEqual([...ctx.queue],[0,2,1,3])
 ctx.moveQueueTrack(3,-1)
 assert.deepEqual([...ctx.queue],[0,2,3,1])
 ctx.moveQueueTrack(2,0)
 assert.deepEqual([...ctx.queue],[0,3,1])
 ctx.toggleQueueDrawer()
 assert.equal(drawer.hidden,false)
 assert.equal(qBtn.classList.vals.has('on'),true)
 assert.equal(qBtn.dataset.count,'2')
 assert.match(drawer.innerHTML,/СЕЙЧАС ИГРАЕТ/)
 assert.match(drawer.innerHTML,/Первый/)
 assert.match(drawer.innerHTML,/ДАЛЕЕ В ОЧЕРЕДИ/)
 assert.match(drawer.innerHTML,/Четвёртый/)
 ctx.shuffleQueue()
 assert.equal(ctx.queue[0],0)
 assert.equal(ctx.queue.length,3)
 ctx.saveQueueAsPlaylist()
 assert.equal(ctx.state.lists.length,1)
 assert.equal(ctx.state.lists[0].length,4)
 ctx.clearQueue()
 assert.deepEqual([...ctx.queue],[0])
 assert.match(drawer.innerHTML,/Очередь пуста/)
 ctx.toggleQueueDrawer(false)
 assert.equal(drawer.hidden,true)
 assert.ok(notices.length>=4)
})

test('Волна исключает три повтора, запрашивает свежие треки и сохраняет ручную очередь',async()=>{
 const tracks=['А','Б','В','Вручную','Г','Д','Е','Ж','З','И'].map((name,k)=>({name,artist:'Исполнитель',source:k%2?'sc':'au',key:'au:'+k}))
 let calls=0
 const ctx={tracks,id:2,mix:true,queue:[0,1,2,3],state:{fav:[],recent:[2,1,0]},page:'home',offset:0,
  URLSearchParams,setInterval(){},draw(){},saveResume(){},failedRecently:()=>false,resolved:i=>tracks[i],remember:t=>tracks.indexOf(t),
  callApi:async()=>({items:++calls===1?tracks.slice(0,3):tracks})}
 runInNewContext(readFileSync('web/wave.js','utf8'),ctx)
 await ctx.loadWave(true)
 assert.equal(calls,2)
 assert.deepEqual(ctx.queue.slice(0,4).join(','),'0,1,2,3')
 assert.equal(ctx.queue.length,10)
 assert.equal(new Set(ctx.queue).size,10)
 ctx.id=ctx.queue.at(-1)
 ctx.onlineState=()=>{};ctx.notice=()=>{};ctx.start=()=>assert.fail('stale wave replayed')
 runInNewContext('waitingWave=true',ctx)
 await ctx.loadWave(true)
 assert.equal(calls,5)
 assert.equal(ctx.mix,false)
 assert.equal(runInNewContext('waveIds.length',ctx),0)
})
test('Очередь перемешивается один раз, ручной следующий трек имеет приоритет, очистка отменяется',()=>{
 const ctx={tracks:[{},{},{},{},{}],id:1,queue:[0,1,2,3,4],shuffle:false,mix:true,page:'home',
  draw(){},saveResume(){},notice(){},document:{getElementById:()=>null}}
 runInNewContext(readFileSync('web/features.js','utf8'),ctx)
 ctx.toggleQueueShuffle()
 ctx.enqueueNext(4)
 assert.deepEqual([...ctx.queue.slice(0,3)],[0,1,4])
 const before=[...ctx.queue]
 ctx.clearQueue()
 assert.equal(ctx.mix,false)
 assert.deepEqual([...ctx.queue],[0,1])
 ctx.undoQueue()
 assert.deepEqual([...ctx.queue],before)
 assert.equal(ctx.mix,true)
 ctx.enqueueLast(0)
 assert.equal(ctx.queue.at(-1),0)
 assert.equal(new Set(ctx.queue).size,5)
})
test('После перезапуска восстанавливаются и треки вне медиатеки за пределами первых 40',()=>{
 const app=readFileSync('web/app.js','utf8')
 const tracks=Array.from({length:66},(_,i)=>({key:'au:'+i,source:'au',ref:String(i),name:'Трек '+i}))
 const ctx={libraryKey:key=>key,tracks,id:42,pendingResumeTime:65,pos:{},time:String,queue:tracks.map((_,i)=>i),shuffle:false,mix:false,repeat:'off',state:{},localStorage:{},usingAudio:()=>false,seek:{value:0},lastResumeSave:0,
  remember(t){let n=ctx.tracks.findIndex(x=>x.key===t.key);return n<0?ctx.tracks.push(t)-1:n}}
 runInNewContext(app.slice(app.indexOf('function saveResume('),app.indexOf('function offlineSectionHtml')),ctx)
 ctx.saveResume(true)
 ctx.tracks=[];ctx.queue=[];ctx.id=-1;ctx.pendingResumeTime=0
 ctx.restoreResume()
 assert.equal(ctx.pendingResumeTime,65)
 assert.equal(ctx.queue.length,66)
 assert.equal(ctx.tracks[ctx.id].key,'au:42')
 assert.deepEqual([...ctx.queue].map(n=>ctx.tracks[n].ref),tracks.map(t=>t.ref))
})
test('Профиль публикует недавние записи только по выбору пользователя и без локальных файлов',async()=>{
 const {sanitizeProfileCard}=await import('./friends.mjs')
 const ctx={state:{fav:[],recent:[0,1],lists:[['Музыка',0,1]]},tracks:[{key:'sc:/band/song',source:'sc',name:'Трек'},{key:'local:2',name:'Приватный файл'}],
  location:{hostname:'localhost'},setInterval(){},window:{addEventListener(){}},remember:t=>{ctx.track=t;return 0}}
 runInNewContext(readFileSync('web/profile.js','utf8'),ctx)
 assert.equal(ctx.buildPublicProfileCard().recentTracks.length,0)
 ctx.state.shareListening=true
 const card=sanitizeProfileCard(ctx.buildPublicProfileCard())
 assert.equal(card.recentTracks.length,1)
 assert.equal(card.playlists[0].tracks.length,1)
 assert.doesNotMatch(JSON.stringify(card),/Приватный файл/)
 ctx.registerFriendTrack(card.recentTracks[0])
 assert.equal(ctx.track.ref,'/band/song')
})

test('Дневник учитывает пропуски и долю, отсеивает короткие пропуски из итогов и уважает приватность',()=>{
 const ctx={tracks:[{artist:'A',name:'One',d:180},{artist:'B',name:'Two',d:180}],id:0,state:{},artistOf:t=>t.artist,localStorage:{getItem(){return null},setItem(){}}}
 runInNewContext(readFileSync('web/studio.js','utf8'),ctx)
 ctx.startJournal();runInNewContext('sessionListen.event.seconds=7',ctx);ctx.endJournal(true)
 ctx.id=1;ctx.startJournal();runInNewContext('sessionListen.event.seconds=155',ctx);ctx.endJournal(false)
 assert.equal(ctx.journalStats(7).seconds,155)
 assert.equal(ctx.journalStats(365).artists[0][0],'B')
 const score=ctx.listeningModel()
 assert(score(ctx.tracks[0])<0&&score(ctx.tracks[1])>0)
 ctx.state.noPlays=true
 assert.equal(ctx.listeningModel()(ctx.tracks[0]),0)
})
test('Оценка темпа игнорирует отдельную пропущенную долю',()=>{
 const ctx={}
 runInNewContext(readFileSync('web/controls.js','utf8'),ctx)
 assert.equal(ctx.estimateTempo([0,.5,1,1.5,2,2.5,3.5,4,4.5]),120)
 assert.equal(ctx.estimateTempo([0,1]),0)
})
test('Две копии сервиса передают сообщения через канал с курсором и отбрасывают повреждённые записи',async t=>{
 const messages=[]
 t.mock.method(globalThis,'fetch',async(url,opts={})=>{
  assert.ok(new URL(url).pathname.split('/')[1].length<=64)
  if(opts.method==='POST'){
   assert.ok(!opts.body.includes('Привет'))
   messages.push({event:'message',id:String(messages.length),message:opts.body})
   return new Response('ok')
  }
  return new Response([...messages,{event:'message',id:'bad',message:'invalid'}].map(e=>JSON.stringify(e)+'\n').join(''))
 })
 const a=await import('./friends.mjs?sender2')
 const b=await import('./friends.mjs?reader2')
 const key='pair-'+'e'.repeat(32)
 await a.exchangeChannel({key,send:{kind:'message',data:{text:'Привет'}}})
 await b.exchangeChannel({key})
 await new Promise(ok=>setImmediate(ok))
 const first=await b.exchangeChannel({key})
 assert.equal(first.events[0].data.text,'Привет')
 assert.equal(first.events.length,1)
 assert.equal((await b.exchangeChannel({key,cursor:first.cursor})).events.length,0)
 await assert.rejects(a.exchangeChannel({key:'bad'}))
})
function networkClient(){
 const ctx={crypto:globalThis.crypto,tracks:[{key:'au:1',source:'au',name:'Песня',artist:'Группа',d:200}],id:0,state:{user:'Юля',trackPresets:{}},partyState:null,
  seek:{value:250},audio:{volume:.6,playbackRate:1},document:{getElementById:()=>null},usingAudio:()=>false,isPlaying:()=>true,upcomingQueue:()=>[],
  setTimeout:()=>0,step:n=>ctx.stepBy=n,jump:n=>ctx.seekTo=n,notice(){},renderJamPanel(){},toPublicTrack:t=>t}
 runInNewContext(readFileSync('web/network.js','utf8'),ctx)
 return ctx
}
test('Connect передаёт позицию, принимает команды только от связанного устройства и отклоняет старые',()=>{
 const host=networkClient(),controller=networkClient()
 runInNewContext("connect={host:true,key:'test',peer:'phone',since:Date.now()}",host)
 runInNewContext("connect={host:false,key:'test',peer:'',since:Date.now()}",controller)
 controller.receivePair({kind:'snapshot',data:host.pairState(),at:Date.now(),sender:'pc'})
 assert.equal(runInNewContext('connect.snapshot.position',controller),50)
 const cmd={kind:'command',data:{op:'next'},at:Date.now(),sender:'other'}
 host.receivePair(cmd)
 host.receivePair({...cmd,sender:'phone',at:Date.now()-40000})
 assert.equal(host.stepBy,undefined)
 host.receivePair({...cmd,sender:'phone'})
 assert.equal(host.stepBy,1)
 host.receivePair({...cmd,sender:'phone',data:{op:'seek',value:400}})
 assert.equal(host.seekTo,80)
})
test('Jam считает уникальные голоса для текущей записи и кворум больше половины',()=>{
 const ctx=networkClient()
 ctx.partyState={isHost:true,size:3,seekId:2,track:ctx.tracks[0]}
 const e={kind:'vote',sender:'A',data:{round:2,key:'au:1'},at:Date.now()}
 ctx.onJamEvent(e);ctx.onJamEvent(e);ctx.onJamEvent({...e,sender:'B',data:{round:1,key:'au:1'}})
 assert.equal(ctx.stepBy,undefined)
 ctx.onJamEvent({...e,sender:'B'})
 assert.equal(ctx.stepBy,1)
})
test('Совместный список применяет изменения на обоих клиентах без повторного добавления',()=>{
 const a=networkClient(),b=networkClient()
 for(const c of [a,b]){
  c.pop={open:false};c.studioStore=()=>{};c.studioRead=()=>[]
  runInNewContext("sharedList={key:'list',name:'Test',items:[],seen:[]}",c)
  const e={uid:'one',kind:'add',data:{item:a.tracks[0]}}
  c.applyListEvent(e);c.applyListEvent(e)
  assert.equal(runInNewContext('sharedList.items.length',c),1)
  c.applyListEvent({uid:'two',kind:'remove',data:{key:'au:1'}})
  c.applyListEvent(e)
  assert.equal(runInNewContext('sharedList.items.length',c),0)
 }
})
test('Передача Jam меняет ведущего и выход гостя не закрывает общую комнату',async t=>{
 t.mock.method(globalThis,'fetch',async(url,opts)=>new Response(opts.method==='POST'?'ok':''))
 const rooms=await import('./party.mjs?handoff')
 const {code}=await rooms.createRoomRelay('Алекс')
 await rooms.joinRoomRelay(code,'Маша')
 await rooms.joinRoomRelay(code,'Аня')
 await rooms.leaveRoomRelay(code,'Аня')
 const current=await rooms.syncRoomRelay(code,{track:null,transfer:'Маша'})
 assert.equal(current.host,'Маша')
 assert.equal(rooms.getRoom(code).members.length,2)
})

test('Кроссфейд подмешивает только локальный или офлайн-файл и останавливается при отмене',()=>{
 const ctx={id:0,tracks:[{url:'a'},{url:'b'}],state:{crossfade:4},queue:[0,1],partyState:null,
  audio:{addEventListener(){},duration:100,currentTime:98,paused:false},window:{addEventListener(){}},
  document:{getElementById:()=>null},localStorage:{volume:0.6},offlineEntry:()=>null,repeatMode:()=>'off',
  Audio:class{constructor(url){this.url=url}play(){return Promise.resolve()}pause(){this.paused=true}load(){}removeAttribute(){}}
 }
 runInNewContext(readFileSync('web/audiofx.js','utf8'),ctx)
 ctx.handleCrossfadeTail()
 const tail=runInNewContext('overlap',ctx)
 assert.equal(tail.url,'b')
 assert.equal(tail.volume,.3)
 assert.equal(ctx.audio.volume,.3)
 ctx.audio.currentTime=20;ctx.handleCrossfadeTail()
 assert.equal(tail.paused,true);assert.equal(ctx.audio.volume,.6)
 ctx.partyState={isHost:true}
 ctx.audio.currentTime=98;ctx.handleCrossfadeTail()
 assert.equal(runInNewContext('overlap',ctx),null)
})

test('Студия показывает доступные кнопки, выбранный таймер и цвет баннера',()=>{
 const ctx={tracks:[],id:-1,tempoMap:{},desktopMode:true,sleepAt:0,ic:()=>'',state:{banner:'#7850ed'},modal:(title,html)=>{ctx.html=html},setSleep:n=>{ctx.sleepChoice=n;ctx.sleepAt=n?Date.now()+n*60000:0},pop:{querySelector:()=>null}}
 runInNewContext(readFileSync('web/controls.js','utf8'),ctx)
 ctx.studioPanel()
 assert.equal((ctx.html.match(/class="studioAction"/g)||[]).length,9)
 assert.match(ctx.html,/openAtmosphere/)
 assert.match(ctx.html,/discoverDaily/)
 ctx.desktopMode=false
 ctx.chooseSleep(15)
 assert.match(ctx.html,/aria-pressed="true" aria-label="15 минут"/)
 assert.doesNotMatch(ctx.html,/toggleMini/)
 ctx.chooseSleep(0)
 assert.match(ctx.html,/aria-pressed="true" aria-label="Отключить таймер"/)
 ctx.customStudio()
 assert.equal((ctx.html.match(/role="switch"/g)||[]).length,8)
 assert.doesNotMatch(ctx.html,/showPeaks/)
 assert.equal((ctx.html.match(/aria-pressed="true"/g)||[]).length,1)
 assert.match(ctx.html,/aria-label="Фиолетовый" aria-pressed="true"/)
})

test('Короткий топ артиста дополняется без дублей, чужих треков и ложных превью',async t=>{
 const song=(id,title,artist=42)=>({id,title,artist:{id:artist,name:artist===42?'Nova':'Supernova'},duration:150})
 t.mock.method(globalThis,'fetch',async url=>{
  if(url.includes('/top?'))return Response.json({data:[song(1,'One')]})
  if(url.includes('/albums?'))return Response.json({data:[{id:2,title:'Album'}]})
  if(url.includes('/album/2/tracks'))return Response.json({data:[song(5,'Five')]})
  if(url.includes('/search?')&&url.includes('deezer'))return Response.json({data:[song(2,'One'),song(3,'Three'),song(4,'Foreign',13)]})
  if(url.includes('itunes'))return Response.json({results:[{trackId:6,trackName:'Six',artistName:'Nova',primaryGenreName:'Dance'}]})
  return Response.json({name:'Nova'})
 })
 const {tracks}=await loadArtistProfile({source:'dz',id:'42',name:'Nova'})
 assert.deepEqual(tracks.map(t=>t.name).sort(),['Five','One','Six','Three'])
 assert.ok(!tracks.some(t=>t.clip))
})
function waveFixture(){
 const tracks=['Seed','Else','Twin','Rock'].map((name,k)=>({name,artist:['Alpha','Beta','Gamma','Delta'][k],source:'sc',ref:'/x/'+k,key:'sc:'+k,genre:['Drum & Bass','Pop','DnB','Rock'][k]}))
 const ctx={tracks,id:0,queue:[0],mix:false,page:'queue',state:{fav:[1],recent:[0]},repeatMode:()=>'off',
  URLSearchParams,setInterval(){},clearTimeout(){},draw(){},onlineState(){},notice(){},saveResume(){},failedRecently:()=>false,resolved:i=>tracks[i],remember:t=>tracks.indexOf(t),
  callApi:async(route,p)=>{ctx.params=p;return {items:tracks}},start:(i,ids,w)=>{ctx.played={i,ids,w}}}
 runInNewContext(readFileSync('web/wave.js','utf8'),ctx)
 return ctx
}
test('Один трек автоматически продолжается похожими, без исходника и постороннего жанра',async()=>{
 const c=waveFixture()
 await c.advanceQueue()
 assert.equal(c.played?.i,2)
 assert.equal(c.played.w,true)
 assert.equal(c.params.get('ref'),'/x/0')
 assert.equal(c.params.get('artist'),'Alpha')
 assert.equal(c.params.getAll('artist').length,1)
})
test('Отключение автоплея и конец плейлиста не запускают радио',async()=>{
 const c=waveFixture()
 c.state.noAutoplay=true
 await c.advanceQueue()
 c.state.noAutoplay=false;c.queue=[1,0]
 await c.advanceQueue()
 assert.equal(c.params,undefined)
})
test('Карточка каталога не означает воспроизведение фрагмента',()=>{
 const ctx={state:{},localStorage:{},tracks:[{source:'dz',clip:42}],id:-1,isFragment:t=>!!t.clip,isPlaying:()=>false}
 runInNewContext(readFileSync('web/online.js','utf8'),ctx)
 assert.doesNotMatch(ctx.versionButton(0),/Фрагмент/)
})

test('Ручная Волна берёт выбранный трек и учитывает рекомендации источника',async()=>{
 const c=waveFixture()
 c.state.noAutoplay=true
 c.tracks[3].related=true
 await c.trackWave(1)
 assert.equal(c.params.get('track'),'Else')
 assert.equal(c.played.i,3)
 assert.ok(!c.played.ids.includes(1))
})
test('Отмена подбора и добавленная вручную песня имеют приоритет над ответом сети',async()=>{
 const c=waveFixture()
 let pending=c.advanceQueue()
 c.resetTrackWave()
 await pending
 assert.equal(c.played,undefined)
 c.step=(n,auto)=>{c.skipped=[n,auto]}
 pending=c.advanceQueue()
 c.queue.push(3)
 await pending
 assert.deepEqual(c.skipped,[1,true])
 assert.equal(c.played,undefined)
})
test('Повтор очереди и гостевой Jam не стартуют отдельную волну',async()=>{
 const c=waveFixture()
 c.repeatMode=()=>'all'
 c.step=()=>{c.repeated=true}
 await c.advanceQueue()
 assert.equal(c.repeated,true)
 c.repeatMode=()=>'off';c.partyState={isHost:false}
 await c.advanceQueue()
 assert.equal(c.params,undefined)
})
test('Волна учитывает дослушивания, пропуски и лайки, исключает скрытые песни',()=>{
 const c=waveFixture()
 c.state.recent=[0,3]
 c.journal=[{...c.tracks[3],skip:true,seconds:2},{...c.tracks[0],seconds:150,length:160}]
 const model=c.seeds()
 assert.ok(model.types.get('drum and bass')>4)
 assert.ok(model.types.get('pop')>4)
 assert.ok(model.types.get('rock')<0)
 assert.ok(!model.chosen.includes(3))
 c.isDisliked=i=>i===2
 assert.equal(c.rateWave([2]).length,0)
 c.state.noPlays=true
 assert.equal(c.seeds().types.size,1)
})

test('Офлайн-карточка исполнителя объединяет медиатеку без дублей и чужих видео',()=>{
 const ctx={tracks:[{artist:'Арт',name:'Один'},{artist:'АРТ',name:'один'},{artist:'Арт',name:'Два'},{artist:'Арт',name:'Другой - Песня',video:true},{artist:'Артем',name:'Три'}],state:{fav:[0,1],recent:[3,4],lists:[['Микс',2]]}}
 runInNewContext(readFileSync('web/features.js','utf8'),ctx)
 assert.deepEqual([...ctx.artistLibrary('арт')],[0,2])
})

test('Волна не зацикливает пять треков и не разбавляет их чужими ответами',async()=>{
 const c=waveFixture()
 c.state.recent=[0];c.state.fav=[0];c.mix=true
 const five=Array.from({length:5},(_,k)=>({artist:'Гость '+k,name:'Песня '+k,key:'ya:'+k,source:'ya',related:true,reason:'song'}))
 c.tracks.push(...five)
 c.callApi=async()=>({items:[...five,c.tracks[3]]})
 await c.loadWave(true)
 assert.equal(c.queue.length,6)
 assert.ok(!c.queue.includes(3))
 c.id=c.queue.at(-1)
 runInNewContext('waitingWave=true',c)
 await c.loadWave(true)
 assert.equal(c.played,undefined)
 assert.equal(c.mix,false)
})
test('Волна исключает переиздания, соблюдает выбранный срок и точный режим открытий',()=>{
 const c=waveFixture()
 c.journal=[{artist:'Gamma',name:'Twin (Official Audio)',at:Date.now()-36*3600000,seconds:90}]
 c.state.waveHours=48
 assert.equal(c.freshWave([2]).length,0)
 c.state.waveHours=24
 assert.equal(c.freshWave([2]).length,1)
 c.state.waveMode='new'
 assert.equal(c.rateWave([2],new Set([2])).length,0)
})
test('Длинная сессия сохраняет исходный лайк и исключает повторения из пересекающихся выдач',async()=>{
 const c=waveFixture()
 c.mix=true;c.state.fav=[0];c.journal=[]
 const rows=Array.from({length:180},(_,k)=>({source:'ya',key:'ya:'+k,name:'Трек '+k,artist:'Артист '+k%18,reason:'song',related:true}))
 c.tracks.push(...rows)
 let page=0
 c.callApi=async(route,p)=>{
  assert.ok(p.getAll('seed').some(x=>JSON.parse(x)[0]==='sc:0'))
  const from=page++*22
  return {items:rows.slice(from,from+35)}
 }
 const seen=new Set()
 for(let n=0;n<6;n++){
  c.id=c.queue.at(-1)
  await c.loadWave(true)
  const batch=c.queue.slice(c.queue.indexOf(c.id)+1)
  assert.ok(batch.length>=16)
  for(const i of batch){
   assert.ok(!seen.has(i));seen.add(i)
   c.journal.push({...c.tracks[i],at:Date.now(),seconds:120})
   c.state.recent.unshift(i)
  }
 }
 assert.ok(seen.size>120)
})
test('Connect листает всю сетевую очередь, игнорирует устаревшие правки и локальные файлы',()=>{
 const host=networkClient()
 host.tracks.push(...Array.from({length:21},(_,i)=>({source:'au',key:'au:'+(i+2),artist:'A',name:'Song '+i})),{url:'file:///private',name:'Private'})
 host.upcomingQueue=()=>host.tracks.slice(1).map((_,k)=>k+1)
 runInNewContext("connect={host:true,key:'test',peer:'phone',since:Date.now()}",host)
 const batch=host.pairState(2)
 assert.equal(batch.total,21);assert.equal(batch.items.length,5)
 assert.ok(!JSON.stringify(batch).includes('Private'))
 host.moveQueueTrack=(i,n)=>{host.changed=[i,n]}
 host.broadcastPair=()=>{}
 const e={sender:'phone',at:Date.now(),kind:'command',data:{op:'remove',value:{key:batch.items[0].key,rev:'old'}}}
 host.receivePair(e)
 assert.equal(host.changed,undefined)
 e.data.value.rev=batch.rev
 host.receivePair(e)
 assert.deepEqual(host.changed,[17,0])
 assert.equal(host.pairPosition({position:32,playing:false,at:0}),32)
})
test('Connect переносит 21 трек в правильном порядке с подтверждением источника',async()=>{
 const host=networkClient(),phone=networkClient()
 host.tracks.push(...Array.from({length:20},(_,i)=>({source:'au',key:'au:'+(i+2),artist:'A',name:'Song '+i})))
 host.upcomingQueue=()=>host.tracks.slice(1).map((_,k)=>k+1)
 runInNewContext("connect={host:true,key:'test',peer:'phone',since:Date.now()}",host)
 runInNewContext("connect={host:false,key:'test',peer:'pc',since:Date.now()}",phone)
 phone.receivePair({kind:'snapshot',data:host.pairState(1),at:Date.now(),sender:'pc'})
 phone.friendTrackIds=items=>{phone.tracks=items;return items.map((_,k)=>k)}
 phone.start=(i,ids)=>{phone.queue=ids}
 Object.assign(phone,{pop:{close(){},open:false},fxDefaults:null,fxTrack:'',save(){},clearTimeout(){}})
 phone.remoteCommand=async(op,value)=>{
  if(op==='batch')phone.receivePair({kind:'batch',data:host.pairState(value.page),at:Date.now(),sender:'pc'})
  return true
 }
 await phone.takePlayback()
 assert.equal(phone.queue.length,21)
 assert.deepEqual(Array.from(phone.tracks,t=>t.key),host.tracks.map(t=>t.key))
 phone.networkPlaying()
 assert.equal(runInNewContext('connect.host',phone),false)
 phone.broadcastPair=()=>{}
 phone.receivePair({kind:'taken',data:{key:'au:1'},at:Date.now(),sender:'pc'})
 assert.equal(runInNewContext('connect.host',phone),true)
})
test('Крупная обложка не изменяет миниатюру, внешние адреса не подменяются',()=>{
 const c={localStorage:{esllArtwork:'{'},URL,esc:s=>s}
 runInNewContext(readFileSync('web/covers.js','utf8').split('function observeCover')[0],c)
 const tiny='https://avatars.yandex.net/get-music-content/123/album/100x100'
 assert.equal(c.largeArtwork(tiny)[0],tiny.replace('100x100','orig'))
 assert.ok(c.trackArt({cover:tiny},1,true).includes('data-large'))
 assert.equal(c.largeArtwork('https://example.com/100x100').length,0)
 assert.match(c.largeArtwork('https://is1-ssl.mzstatic.com/image/thumb/xyz/100x100bb.jpg')[0],/1200x1200/)
})

test('Проверка обновлений при лимите GitHub предлагает страницу, без установки непроверенного файла',async t=>{
 const {checkUpdate}=await import('./update.mjs?fallback')
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(options.method==='HEAD')return new Response(null,{status:302,headers:{location:'https://github.com/wxrrry/esll-music/releases/tag/v99.0.0'}})
  return new Response(null,{status:403})
 })
 const update=await checkUpdate(true)
 assert.equal(update.available,true)
 assert.equal(update.assetName,'')
 assert.equal(update.digest,'')
 assert.match(update.releaseUrl,/releases\/tag\/v99\.0\.0$/)
})
test('Волна не подменяет оригинал кавером или короткой записью',()=>{
 const c=playerHarness(async()=>({items:[]}))
 const song={name:'Море'}
 assert.equal(c.waveRecording(song,{name:'Море (cover)',rank:.95}),false)
 assert.equal(c.waveRecording(song,{name:'Море',access:'SNIP',rank:1}),false)
 assert.equal(c.waveRecording(song,{name:'Море',rank:.69}),false)
 assert.equal(c.waveRecording(song,{name:'Море',rank:1}),true)
})
test('После потери связи восстанавливается лишь тот же трек',()=>{
 const c=playerHarness(async()=>({items:[]}))
 Object.assign(c,{partyState:null,tracks:[{source:'au',key:'au:x'}],id:0,queue:[0],mix:false,activeFile:null,currentPosition:()=>72,isPlaying:()=>true,pendingResumeTime:0})
 c.interruptStream()
 c.isPlaying=()=>false
 c.start=i=>{c.resumed=i}
 c.recoverStream()
 assert.equal(c.resumed,0)
 assert.equal(c.pendingResumeTime,72)
 c.isPlaying=()=>true;c.interruptStream();c.id=1;c.resumed=-1;c.recoverStream()
 assert.equal(c.resumed,-1)
})

test('ESLL ID profile cover renders proxied in own profile, friend profile, and persists in relay card',async()=>{
 const {sanitizeProfileCard}=await import('./friends.mjs?covertest')
 const clean=sanitizeProfileCard({name:'Аня',coverUrl:'https://id.esllstudio.ru/covers/bg.webp',avatarUrl:'/avatars/a.png'})
 assert.equal(clean.coverUrl,'https://id.esllstudio.ru/covers/bg.webp')
 assert.equal(sanitizeProfileCard({coverUrl:'javascript:alert(1)'}).coverUrl,'')
 const view={innerHTML:'',querySelector:()=>({style:{setProperty(){}}})}
 const ctx={
  location:{hostname:'127.0.0.1'},
  localStorage:{},
  page:'profile',
  profilePane:'library',
  state:{user:'Алекс',bio:'Тест',fav:[],recent:[],lists:[]},
  tracks:[],
  view,
  esc:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  ic:name=>'<svg data-ic="'+name+'"></svg>',
  btn:(icon,label,click)=>'<button onclick="'+click+'">'+label+'</button>',
  rows:()=>'',
  artistOf:()=>'',
  playlistArt:()=>'',
  setInterval(){},
  isEsllIdReady:()=>true,
  esllIdStatus:{authenticated:true,issuer:'https://id.esllstudio.ru',user:{email:'alex@esllstudio.ru',coverUrl:'/covers/my.jpg'}},
  esllCoverUrl:()=>'/covers/my.jpg',
  esllAvatarUrl:()=>'/avatars/my.jpg',
  go:p=>{ctx.page=p},
  draw:()=>{},
  fetch:async()=>({ok:true,json:async()=>({card:{name:'Аня',coverUrl:'https://id.esllstudio.ru/covers/friend.png'}})}),
  document:{hidden:false,activeElement:null,getElementById:()=>null,querySelectorAll:()=>[]}
 }
 runInNewContext(readFileSync('web/profile.js','utf8'),ctx)
 runInNewContext(`accountData=${JSON.stringify({profile:{code:'111122223333',name:'Алекс'},links:[{code:'bbbb11112222',name:'Аня',accepted:1,sender:'111122223333'}]})}`,ctx)
 ctx.renderProfile()
 assert.match(view.innerHTML,/hasCoverImg/)
 assert.match(view.innerHTML,/profileCoverBg/)
 assert.match(view.innerHTML,/\/api\/esll-id\/avatar\?url=https%3A%2F%2Fid\.esllstudio\.ru%2Fcovers%2Fmy\.jpg/)
 await ctx.openFriendProfile('bbbb11112222')
 ctx.renderFriendProfile()
 assert.match(view.innerHTML,/hasCoverImg/)
 assert.match(view.innerHTML,/\/api\/esll-id\/avatar\?url=https%3A%2F%2Fid\.esllstudio\.ru%2Fcovers%2Ffriend\.png/)
})

test('Выбор версии отличает песни одного артиста и предпочитает полную запись',()=>{
 const ctx={}
 runInNewContext(readFileSync('web/engine.js','utf8'),ctx)
 const t={key:'a',name:'День рождения',artist:'Лина Лифонова',d:180}
 const version={...t,key:'b'}
 const list=[{...version,name:'Другая песня'},{...version,name:'День рождения (remix)'},{...version,access:'BLOCK'},{...version,clip:'sample'},version]
 assert.deepEqual([...ctx.rankRecordings(t,list)],[version,list[3]])
})

test('Волна распределяет 20 песен по четырём группам, дубли не занимают места',()=>{
 const c={setInterval(){}}
 runInNewContext(readFileSync('web/wave.js','utf8'),c)
 const rows=Array.from({length:80},(_,i)=>({i,bucket:i%4,artist:'a'+i,key:String(i),value:10}))
 const out=[...c.balanceWave([...rows,...rows],20)]
 assert.deepEqual([0,1,2,3].map(n=>out.filter(i=>i%4===n).length),[5,6,6,3])
 assert.equal(c.balanceWave([rows[1],rows[1],rows[5]]).length,2)
})

test('Синхронизация не загружает файлы с диска и сохраняет очередь при получении настроек',()=>{
 const ctx={window:{addEventListener(){}},localStorage:{},tracks:[{key:'local',localSaved:true,url:'private'},{source:'au',key:'au:1'}],state:{fav:[0,1],recent:[1],lists:[['Клуб',0,1]]},queue:[0,1],originalOrder:[1,0],id:0}
 runInNewContext(readFileSync('web/esll-id.js','utf8'),ctx)
 const snap=ctx.remoteLibrary({...ctx.state,remote:ctx.tracks})
 assert.equal(JSON.stringify(snap.lists),'[["Клуб",0]]')
 assert.doesNotMatch(JSON.stringify(snap),/private/)
 ctx.applyCloudSync({state:{accent:'red'}})
 assert.equal(ctx.state.accent,'red')
 assert.equal(ctx.state.fav.length,2)
 assert.equal(ctx.tracks[ctx.id].key,'local')
 assert.equal(ctx.tracks[ctx.originalOrder[0]].key,'au:1')
 assert.equal(ctx.tracks[ctx.queue[1]].key,'au:1')
})

test('Управление Jam требует разрешения, участия в комнате и актуального трека',()=>{
 const ctx=networkClient()
 ctx.partyState={isHost:true,members:['Юля','Аня']}
 const send=(name,key)=>ctx.onJamEvent({kind:'control',name,at:Date.now(),data:{action:'next',key}})
 send('Аня','au:1');assert.equal(ctx.stepBy,undefined)
 runInNewContext('jamControlSince=Date.now()-50',ctx)
 send('Аня','au:2');send('Пётр','au:1');assert.equal(ctx.stepBy,undefined)
 send('Аня','au:1');assert.equal(ctx.stepBy,1)
 ctx.partyState=null;ctx.watchJam()
 assert.equal(runInNewContext('jamControlSince',ctx),0)
})

test('Удаление из Jam очищает предстоящий трек и исходный порядок',()=>{
 const ctx=networkClient()
 Object.assign(ctx,{partyState:{isHost:true},queue:[0,1,2],originalOrder:[0,2,1],syncQueueState(){},emitEvent(){},renderJamPanel(){}})
 ctx.tracks.push({key:'au:2'},{key:'au:3'})
 runInNewContext("jamChannel='jam-test';jamQueue=[{item:tracks[1]}]",ctx)
 ctx.jamRemove('au:2')
 assert.deepEqual(ctx.queue,[0,2]);assert.deepEqual(ctx.originalOrder,[0,2])
 assert.equal(runInNewContext('jamQueue.length',ctx),0)
})

test('Discover исключает знакомые песни, Blend объединяет две медиатеки без дублей',async()=>{
 const ctx={state:{fav:[0],recent:[1]},tracks:['A','B','C','C'].map((name,i)=>({name,key:'au:'+i,artist:'Band',source:'au'})),activeFriend:{accepted:true,favTracks:[1]},waveIds:[0,1,2,3],localStorage:{},isDisliked:()=>false,artistIdentity:t=>t.artist,friendTrackIds:a=>a,songFingerprint:t=>t.name,netTrack:i=>ctx.tracks[i],waveKey:i=>ctx.tracks[i].name}
 runInNewContext(readFileSync('web/studio.js','utf8'),ctx)
 ctx.showCollection=(name,ids)=>ctx.out=[...ctx.usableCollection(ids)]
 await ctx.discoverDaily();assert.deepEqual(ctx.out,[2])
 ctx.friendBlend();assert.deepEqual(ctx.out,[0,1,2])
})

test('Копия плейлиста сохраняет кириллицу и отбрасывает неподдерживаемые ссылки',()=>{
 const ctx=networkClient()
 Object.assign(ctx,{atob,btoa,TextDecoder,TextEncoder,friendTrackIds:a=>a,showCollection:(name,list)=>ctx.copy=[name,list[0].name],notice:()=>ctx.failed=true})
 runInNewContext(readFileSync('web/features.js','utf8'),ctx)
 ctx.openListCopy(ctx.encodeListCopy('Утро',ctx.tracks))
 assert.deepEqual(ctx.copy,['Утро','Песня'])
 ctx.openListCopy(ctx.encodeListCopy('Утро',[{name:'bad',key:'file:secret'}]))
 assert.equal(ctx.failed,true)
})

test('Метки версий остаются значимыми внутри служебных скобок',()=>{
 const ctx={state:{quality:'max'}}
 runInNewContext(readFileSync('web/engine.js','utf8'),ctx)
 const song={artist:'Лина Лифонова',name:'День рождения',key:'a',d:180}
 const copy={...song,key:'b'}
 for(const suffix of [' (Official Remix)',' (Live Audio)',' [Official Nightcore]',' (демо)'])assert.equal(ctx.isValidTrackMatch(song,{...copy,name:song.name+suffix}),false)
 assert.equal(ctx.isValidTrackMatch(song,{...copy,name:song.name+' (Official Audio)'}),true)
 const versions=[{...copy,kbps:128},{...copy,kbps:320}]
 assert.equal(ctx.rankRecordings(song,versions)[0].kbps,320)
 ctx.state.quality='economy'
 assert.equal(ctx.rankRecordings(song,versions)[0].kbps,128)
})
test('Миксы одной даты не повторяются, недоступные треки исключаются',()=>{
 const tracks=Array.from({length:13},(_,i)=>({key:'au:'+i,name:'song'+i,artist:'band',genre:'pop'}))
 tracks[12].access='BLOCK'
 const c={tracks,state:{recent:[0],fav:[1]},waveIds:tracks.map((_,i)=>i),isDisliked:()=>false,songFingerprint:t=>t.name}
 runInNewContext(readFileSync('web/studio.js','utf8'),c)
 const groups=c.dailyGroups(),all=groups.flatMap(g=>g.ids)
 assert.equal(groups.length,3);assert.equal(new Set(all).size,12);assert.equal(all.length,12)
 assert.deepEqual(groups,c.dailyGroups());assert(!all.includes(12))
})
test('Дневник и итоги разделены по владельцам, смена владельца не стирает историю',()=>{
 const data=new Map(),ctx={localStorage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)},id:0,state:{},tracks:[{artist:'A',name:'B',album:'C'}]}
 runInNewContext(readFileSync('web/studio.js','utf8'),ctx)
 ctx.switchJournal({id:'alex'});ctx.startJournal()
 runInNewContext('sessionListen.event.seconds=55',ctx)
 ctx.switchJournal({id:'maria'});assert.equal(ctx.journalStats(7).seconds,0)
 ctx.switchJournal({id:'alex'});assert.equal(ctx.journalStats(7).seconds,55)
 assert.equal(ctx.journalStats(7).albums[0][0],'C')
})
test('Правила плейлиста учитывают период, число прослушиваний, пропуски и жанр',()=>{
 const tracks=['A','B','C'].map(name=>({name,genre:'Поп',artist:'Группа'}))
 const c={tracks,state:{fav:[0,1,2],recent:[0],lists:[]},isDisliked:()=>false,waveKey:i=>tracks[i].name,songFingerprint:t=>t.name,
 journal:['A','A','B','B','C'].map((name,i)=>({name,seconds:60,at:Date.now(),skip:i===2}))}
 runInNewContext(readFileSync('web/features.js','utf8'),c)
 assert.deepEqual([...c.smartTracks({genre:'поп',plays:2,days:7,clean:true})],[0])
 assert.deepEqual([...c.smartTracks({genre:'рок',plays:0,days:0})],[])
})
test('Разные участники Jam с одинаковыми именами получают разные метки',()=>{
 const participant=()=>{const c={window:{addEventListener(){}},crypto:globalThis.crypto,state:{user:'Юля'}};runInNewContext(readFileSync('web/party.js','utf8'),c);return c}
 const first=participant(),second=participant()
 assert.notEqual(first.memberLabel(),second.memberLabel())
 assert.equal(first.memberLabel(),first.memberLabel())
})
test('В Jam голос за композицию меняет реальный порядок и учитывается один раз',()=>{
 const c=networkClient()
 Object.assign(c,{partyState:{isHost:true,members:['Юля','Гость']},queue:[0,1,2],registerFriendTrack:t=>c.tracks.indexOf(t),syncQueueState(){},renderJamPanel(){}})
 c.tracks.push({key:'au:2'},{key:'au:3'})
 runInNewContext('jamQueue=[{item:tracks[1]},{item:tracks[2]}]',c)
 for(let n=0;n<2;n++)c.onJamEvent({kind:'choose',name:'Гость',at:Date.now(),data:{key:'au:3'}})
 assert.deepEqual([...c.queue],[0,2,1]);assert.equal(runInNewContext('jamChoices.size',c),1)
})

test('Откат предлагает ближайший предыдущий стабильный выпуск с контрольной суммой',async()=>{
 const {previousStable}=await import('./update.mjs')
 const release=v=>{const name='esll-music-'+v+'-Setup.exe';return {tag_name:'v'+v,assets:[{name,digest:'sha256:'+'1'.repeat(64),size:5,browser_download_url:'https://github.com/wxrrry/esll-music/releases/download/v'+v+'/'+name}]}}
 const candidates=['2.2.0','3.0.0','3.1.0','4.0.0'].map(release)
 assert.equal(previousStable(candidates,'3.1.0').latest,'3.0.0')
 candidates[1].prerelease=true
 assert.equal(previousStable(candidates,'3.1.0').latest,'2.2.0')
 candidates[0].assets[0].digest=''
 assert.equal(previousStable(candidates,'3.1.0'),null)
})

test('Повторный вход хранит медиатеку и устройства в отдельных пространствах имён',()=>{
 const storage={},create=()=>{
  const ctx={window:{addEventListener(){}},clearTimeout,localStorage:storage,location:{reload(){ctx.reloading=true}}}
  runInNewContext(readFileSync('web/esll-id.js','utf8'),ctx)
  return ctx
 }
 const a=create()
 assert.equal(a.activateOwner({id:'alpha'}),true)
 assert.equal(a.libraryKey('esll1'),'esll1')
 assert.equal(a.activateOwner({id:'beta'}),false);assert.equal(a.reloading,true)
 const b=create()
 assert.equal(b.activateOwner({id:'beta'}),true)
 assert.notEqual(a.libraryKey('esll1'),b.libraryKey('esll1'))
 assert.notEqual(a.libraryKey('esllPair'),b.libraryKey('esllPair'))
})
test('Корзина очищает просроченные записи и хранит несколько плейлистов',()=>{
 let entries=[{at:Date.now()-31*86400000},{at:Date.now()-1000},{at:Date.now()}]
 const c={privateStudioKey:k=>k,studioRead:k=>k==='trash'?entries:null,studioStore:(k,x)=>{entries=x}}
 runInNewContext(readFileSync('web/controls.js','utf8'),c)
 assert.equal(c.deletedLists().length,2);assert.equal(entries.length,2)
})
test('Изменение доли открытий сдвигает баланс к незнакомым трекам',()=>{
 const c={setInterval(){}}
 runInNewContext(readFileSync('web/wave.js','utf8'),c)
 const rows=Array.from({length:160},(_,i)=>({i,bucket:i%4,artist:'a'+i,key:String(i),value:10}))
 const count=d=>c.balanceWave(rows,40,d).filter(i=>i%4>=2).length
 assert(count(0)<count(50)&&count(50)<count(100))
})

test('Восстановление копии объединяет медиатеку и сохраняет правила и текущие настройки',async()=>{
 const ctx={state:{lists:[['Микс',0]],fav:[0],listMeta:{Микс:{pin:true}}},privateStudioKey:k=>k,isEsllIdReady:()=>true,remember:()=>1,go(){},save:()=>true,notice(){}}
 runInNewContext(readFileSync('web/controls.js','utf8'),ctx)
 ctx.archiveOp=async()=>[{at:5,snapshot:{remote:[{key:'au:1'}],fav:[0],lists:[['Микс',0],['Умный']],listMeta:{Микс:{pin:false},Умный:{rule:{plays:2}}}}}]
 await ctx.restoreArchive(5);await ctx.restoreArchive(5)
 assert.deepEqual([...ctx.state.fav],[0,1])
 assert.deepEqual([...ctx.state.lists[0]],['Микс',0,1])
 assert.equal(ctx.state.lists.length,2)
 assert.equal(ctx.state.listMeta.Микс.pin,true)
 assert.equal(ctx.state.listMeta.Умный.rule.plays,2)
})

test('Window drag requires a deliberate movement on empty chrome',()=>{
 const src=readFileSync('web/integrations.js','utf8')
 const events=new Map(),calls=[]
 const ctx={desktopMode:true,winAction:a=>calls.push(a),window:{
  addEventListener:(k,fn)=>events.set(k,fn),removeEventListener:k=>events.delete(k)
 }}
 runInNewContext(src.slice(src.indexOf('function winDrag('),src.indexOf('function refreshIntegration')),ctx)
 const bar={matches:s=>s.includes('header')},text={matches:()=>false}
 const ev={currentTarget:bar,target:text,button:0,detail:1,clientX:10,clientY:10}
 ctx.winDrag(ev)
 ctx.winDrag({...ev,detail:2})
 ctx.winDrag({...ev,currentTarget:text})
 assert.equal(events.size,0)
 ctx.winDrag({...ev,target:bar})
 events.get('mousemove')({...ev,buttons:1,clientX:12})
 events.get('mouseup')()
 assert.equal(events.size,0)
 assert.deepEqual(calls,[])
 ctx.winDrag({...ev,target:bar})
 events.get('mousemove')({...ev,buttons:1,clientX:20})
 assert.equal(events.size,0)
 ctx.winDrag({...ev,target:bar,detail:2})
 assert.deepEqual(calls,['drag','maximize'])
})
test('Bundled release history covers the installed version and searches descriptions offline',()=>{
 const ctx={ic:()=>'',esc:s=>s}
 const versions=runInNewContext(readFileSync('web/changelog.js','utf8')+'\npatchHistory.map(r=>r[0])',ctx)
 assert.equal(versions[0],JSON.parse(readFileSync('package.json','utf8')).version)
 assert.equal(new Set(versions).size,versions.length)
 assert.ok(versions.length>=67)
 assert.match(ctx.patchEntries('jAM 2.3.3'),/Общая очередь Jam/)
 assert.match(ctx.patchEntries('v0.1.0'),/v0\.1\.0/)
 assert.match(ctx.patchEntries('<img>'),/Совпадений нет/)
})

test('Mobile web keeps native audio for visuals, saves on hide and exposes lock screen position',()=>{
 const handlers={},positions=[]
 const target={addEventListener:(name,fn)=>{handlers[name]=fn}}
 const player={...target,duration:150,currentTime:77,playbackRate:1.25}
 const ctx={id:0,tracks:[{}],location:{hostname:'example.org'},document:{...target,hidden:true},
  window:{...target,matchMedia:()=>({matches:true})},navigator:{audioSession:{},mediaSession:{setPositionState:v=>positions.push(v)}},
  saveResume:()=>ctx.saved=true,refreshIntegration:()=>ctx.refreshed=true,isWebMode:()=>true,state:{reactiveWave:true}}
 const fx=readFileSync('web/audiofx.js','utf8')
 runInNewContext(fx.slice(fx.indexOf('function reactiveAudioGraph'),fx.indexOf('function prepareAudioCors')),ctx)
 assert.equal(ctx.reactiveAudioGraph(),false)
 ctx.isWebMode=()=>false
 assert.equal(ctx.reactiveAudioGraph(),true)
 const src=readFileSync('web/integrations.js','utf8')
 runInNewContext(src.slice(0,src.indexOf('function winAction')),ctx)
 ctx.bindWebPlayback(player)
 handlers.play()
 assert.equal(ctx.navigator.audioSession.type,'playback')
 handlers.visibilitychange()
 assert.equal(ctx.saved,true)
 assert.equal(positions.at(-1).position,77)
 assert.equal(positions.at(-1).playbackRate,1.25)
 player.currentTime=155
 handlers.seeked()
 assert.equal(positions.at(-1).position,150)
 player.duration=Infinity
 ctx.document.hidden=false
 handlers.visibilitychange()
 assert.equal(ctx.refreshed,true)
 assert.equal(positions.length,2)
 handlers.emptied()
 assert.equal(positions.at(-1),undefined)
})

test('Mobile library uses main view, keeps actions and returns to a scrolled playlist list',()=>{
 const src=readFileSync('web/app.js','utf8')
 const ctx={page:'home',navIndex:0,navHistory:['home'],navigatingHistory:false,view:{scrollTop:0},shown:[1],
  state:{lists:[['Sample',0]],fav:[0],recent:[],still:true},tracks:[{source:'yt'}],offlineMap:new Map(),
  isWebMode:()=>true,playlistArt:()=>'',esc:s=>s,ic:()=>'',listMetaOf:()=>({}),queueDrawerOpen:false,
  hideFinder(){},resetListView(){},query:{},side:{classList:{remove(){}}},pop:{close(){}},prepare(){},
  draw(){if(ctx.page==='library')ctx.renderLibrary()},modal(title){ctx.dialog=title}}
 runInNewContext(src.slice(src.indexOf('function library(){'),src.indexOf('function trackSig('))+
  src.slice(src.indexOf('function navBack()'),src.indexOf('function navForward()')),ctx)
 ctx.openMobileLibrary()
 assert.equal(ctx.page,'library')
 assert.equal(ctx.dialog,undefined)
 assert.match(ctx.view.innerHTML,/libraryPage/)
 assert.match(ctx.view.innerHTML,/Sample/)
 for(const action of ['createList','importBox','smartEditor','shelf','openTrash','archivePanel'])assert.ok(ctx.view.innerHTML.includes(action+'()'))
 ctx.view.scrollTop=235
 ctx.go(0)
 ctx.openMobileLibrary()
 assert.equal(ctx.view.scrollTop,235)
 assert.equal(ctx.navIndex,1)
 ctx.state.lists=[]
 ctx.renderLibrary()
 assert.match(ctx.view.innerHTML,/Плейлистов пока нет/)
 ctx.library()
 assert.equal(ctx.dialog,'Медиатека')
})

test('Web mode skips desktop-only /api/offline and /api/autostart requests',async()=>{
 const appSrc=readFileSync('web/app.js','utf8')
 const profSrc=readFileSync('web/profile.js','utf8')
 const calls=[]
 const ctx={isWebMode:()=>true,offlineMap:new Map(),tracks:[],state:{lists:[]},fetch:async url=>{calls.push(url);return {headers:{get:()=>''},json:async()=>({})}}}
 runInNewContext(appSrc.slice(appSrc.indexOf('async function loadOfflineList(){'),appSrc.indexOf('function offlineEntry(')),ctx)
 runInNewContext(profSrc.slice(profSrc.indexOf('async function loadAutostart(){'),profSrc.indexOf('async function toggleAutostart()')),ctx)
 await ctx.loadOfflineList()
 await ctx.loadAutostart()
 assert.deepEqual(calls,[])
})

test('prepareNext pre-warms upcoming YouTube tracks in web mode and skips in economy',()=>{
 const src=readFileSync('web/engine.js','utf8')
 const warmed=[]
 const makeCtx=quality=>({
  id:0,queue:[0,1,2,3],repeat:false,
  state:{noAutoplay:false,noClips:true,quality},
  tracks:[{source:'yt',ref:'aaa11111111'},{source:'yt',ref:'bbb22222222'},{source:'yt',ref:'ccc33333333'},{source:'yt',ref:'ddd44444444'}],
  navigator:{connection:{saveData:false}},
  isWebMode:()=>true,
  youtubeTrack:t=>t?.source==='yt'&&!!t?.ref,
  resolved:i=>({source:'yt',ref:['aaa11111111','bbb22222222','ccc33333333','ddd44444444'][i]}),
  prepare(){},warmQueue(){},loadClip(){},loadSound(){},
  fetch:async url=>{warmed.push(url);return {ok:true}}
 })
 const normal=makeCtx('auto')
 runInNewContext(src.slice(src.indexOf('const ytWarmed=new Set()'),src.indexOf('function waveRecording(')),normal)
 normal.prepareNext()
 assert.deepEqual(warmed,['/api/yt-audio?id=bbb22222222','/api/yt-audio?id=ccc33333333'])
 warmed.length=0
 const eco=makeCtx('economy')
 runInNewContext(src.slice(src.indexOf('const ytWarmed=new Set()'),src.indexOf('function waveRecording(')),eco)
 eco.prepareNext()
 assert.deepEqual(warmed,[])
})

test('Service worker caches versioned shell assets and bypasses audio, range and API',()=>{
 const sw=readFileSync('web/sw.js','utf8')
 assert.match(sw,/const CACHE_NAME = 'esll-shell-v3\.1\.12-discord-connect'/)
 assert.match(sw,/req\.headers\.has\('range'\)/)
 assert.match(sw,/\['audio','video'\]\.includes\(req\.destination\)/)
 assert.match(sw,/url\.pathname\.startsWith\('\/api\/'\)/)
 assert.match(sw,/url\.searchParams\.has\('v'\)/)
})

test('Direct YouTube startup timeout does not skip a track that is already playing',async()=>{
 const src=readFileSync('web/youtube.js','utf8')
 let timerFn=null,retried=0,drawn=0
 const makeCtx=audio=>({
  activeFile:null,loadedAudio:-1,starting:true,clockTimer:null,stalledTimer:null,
  AbortSignal:{timeout:()=>undefined},
  audio,
  fetch:async()=>({headers:{get:()=>'application/json'},json:async()=>({ok:true,url:'/api/yt-stream?id=abc12345678'})}),
  setTimeout:fn=>{timerFn=fn;return 1},
  clearTimeout(){},
  closeOnline(){},
  retryRecording(){retried++},
  draw(){drawn++}
 })
 const playingAudio={paused:false,currentTime:3.5,src:'',onerror:null,play:async()=>{}}
 const ctxPlaying=makeCtx(playingAudio)
 runInNewContext(src.slice(src.indexOf('async function tryDirectYouTubeAudio('),src.indexOf('async function playYouTube(')),ctxPlaying)
 assert.equal(await ctxPlaying.tryDirectYouTubeAudio(0,{ref:'abc12345678'},()=>true),true)
 timerFn()
 assert.equal(retried,0)
 assert.equal(ctxPlaying.starting,false)
 assert.equal(drawn,1)

 retried=0
 const stalledAudio={paused:false,currentTime:0,src:'',onerror:null,play:async()=>{}}
 const ctxStalled=makeCtx(stalledAudio)
 runInNewContext(src.slice(src.indexOf('async function tryDirectYouTubeAudio('),src.indexOf('async function playYouTube(')),ctxStalled)
 assert.equal(await ctxStalled.tryDirectYouTubeAudio(0,{ref:'abc12345678'},()=>true),true)
 timerFn()
 assert.equal(retried,1)
})

test('Friend top tracks rows are left-aligned and constrained against horizontal overflow',()=>{
 const css=readFileSync('web/account.css','utf8')
 const listRule=css.match(/\.friendTopList\{([^}]*)\}/)?.[1]||''
 const trackRule=css.match(/\.friendTopRow \.track\{([^}]*)\}/)?.[1]||''
 const cutRule=css.match(/\.friendTopRow \.cut\{([^}]*)\}/)?.[1]||''
 assert.match(listRule,/grid-template-columns:minmax\(0,1fr\)/)
 assert.match(trackRule,/justify-content:flex-start/)
 assert.match(trackRule,/min-width:0/)
 assert.match(cutRule,/flex:1\b/)
 assert.match(cutRule,/min-width:0/)
})

test('Mobile layout hides unused top-left menu button and caps bottom nav safe-area padding',()=>{
 const css=readFileSync('web/mobile.css','utf8')
 const mobileBlock=css.slice(css.indexOf('@media (max-width: 820px)'))
 assert.match(mobileBlock,/aside,\s*#menu\s*\{\s*display:\s*none\s*!important;/)
 assert.match(mobileBlock,/--tab-safe:\s*min\(var\(--safe-bottom\),\s*12px\)/)
 assert.match(mobileBlock,/#mobileTabs\s*\{[\s\S]*?height:\s*calc\(var\(--tab-h\)\s*\+\s*var\(--tab-safe\)\)/)
 assert.match(mobileBlock,/body:not\(\.expanded\)\s+footer\s*\{[\s\S]*?bottom:\s*calc\(var\(--tab-h\)\s*\+\s*var\(--tab-safe\)\s*\+\s*6px\)/)
})

test('Desktop mode routes direct YouTube audio via music.esllstudio.ru with CORS and guarded iframe timeout',async()=>{
 const ytSrc=readFileSync('web/youtube.js','utf8')
 const streamSrc=readFileSync('ytstream.mjs','utf8')
 const seen=[]
 const audio={paused:true,currentTime:0,src:'',onerror:null,play:async()=>{}}
 const ctx={
  desktopMode:true,activeFile:null,loadedAudio:-1,starting:true,clockTimer:null,stalledTimer:null,
  AbortSignal:{timeout:()=>undefined},
  audio,
  fetch:async url=>{seen.push(url);return {headers:{get:()=>'application/json'},json:async()=>({ok:true,url:'/api/yt-stream?id=oxv5WWJ0oAo'})}},
  setTimeout:()=>1,
  clearTimeout(){},
  closeOnline(){},
  retryRecording(){},
  draw(){}
 }
 runInNewContext(ytSrc.slice(ytSrc.indexOf('async function tryDirectYouTubeAudio('),ytSrc.indexOf('async function playYouTube(')),ctx)
 assert.equal(await ctx.tryDirectYouTubeAudio(0,{ref:'oxv5WWJ0oAo'},()=>true),true)
 assert.equal(seen[0],'https://music.esllstudio.ru/api/yt-audio?id=oxv5WWJ0oAo')
 assert.equal(audio.src,'https://music.esllstudio.ru/api/yt-stream?id=oxv5WWJ0oAo')
 assert.match(ytSrc,/player\?\.getPlayerState\?\.\(\)===1\|\|player\?\.getCurrentTime\?\.\(\)>0\.2/)
 assert.match(ytSrc,/\},15000\)/)
 assert.match(streamSrc,/'Access-Control-Allow-Origin':'\*'/)
 assert.match(streamSrc,/'Access-Control-Expose-Headers':'Content-Range, Content-Length, Accept-Ranges'/)
})

