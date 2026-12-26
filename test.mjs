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
 const ctx={}
 runInNewContext(readFileSync('web/online.js','utf8'),ctx)
 const t={name:'Stop The Wedding!',artist:'Ashe',d:199}
 assert.ok(ctx.score(t,{...t,artist:'ashe',d:0})>.91)
 assert.ok(ctx.score(t,{...t,artist:'Other'})<.91)
 assert.ok(ctx.score(t,{...t,d:380})<.91)
 assert.ok(ctx.score(t,{...t,name:'Stop The Wedding (Remix)'})<.91)
})
