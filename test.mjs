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
  queue:[0],mix:false,playNote:{},resolveJob:0,state:{},draw(){},save(){},start(i){ctx.started=ctx.tracks[i].match.key},
  notice(msg){ctx.message=msg},setTimeout:f=>f()}
 runInNewContext(readFileSync('web/engine.js','utf8'),ctx)
 return ctx
}
test('Запасная запись запускается после ошибки, без диалога',async()=>{
 const first={key:'sc:1',source:'sc'},second={key:'dz:2',source:'dz',clip:2}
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
 const ctx={localStorage:{},tracks:[t],id:0,document:{getElementById(){},body:{append(){}},createElement(){return {}}},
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
  playNote:{},audio:{pause(){}},draw(){},closeOnline(){},isClip:()=>true,start(){ctx.started=true},playAudio(){ctx.resumed=true}}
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
