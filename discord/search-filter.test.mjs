import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const src=readFileSync(new URL('../web/online.js',import.meta.url),'utf8')
function harness(){
 const pending=[]
 const ctx={state:{},localStorage:{},tracks:[
  {source:'au',key:'au:1',name:'Music Audius',artist:'Test'},
  {source:'sc',key:'sc:/artist/approved',name:'Music approved',artist:'Test'},
  {source:'sc',key:'sc:/artist/unknown',name:'Music unknown',artist:'Test'},
  {key:'local',name:'Music local',artist:'Test'}
 ],query:{value:'music'},results:{hidden:false,innerHTML:'',querySelectorAll:()=>[]},
 id:-1,esc:String,art:i=>'',info:i=>ctx.tracks[i].name,heart:()=>'',btn:()=>'',icons(){},
 AbortController,clearTimeout(){},start(i,ids){ctx.started=[i,...ids]},
 discordFilterTrackIds(ids,options){return new Promise((resolve,reject)=>pending.push({ids:[...ids],...options,resolve,reject}))}}
 runInNewContext(src,ctx)
 runInNewContext('found=[0,1,2]',ctx)
 ctx.hideFinder=()=>ctx.results.hidden=true
 return {ctx,pending}
}
const flush=()=>new Promise(resolve=>setImmediate(resolve))
test('Search defaults to all; strict mode clears unrelated rows and queue',async()=>{
 const {ctx,pending}=harness()
 ctx.renderResults()
 assert.match(ctx.results.innerHTML,/Music unknown/)
 assert.match(ctx.results.innerHTML,/Music local/)
 assert.match(ctx.results.innerHTML,/aria-pressed="true" onclick="setSearchDiscordOnly\(false\)"/)
 ctx.setSearchDiscordOnly(true)
 assert.match(ctx.results.innerHTML,/Проверяем доступность/)
 assert.doesNotMatch(ctx.results.innerHTML,/Music unknown/)
 await flush()
 assert.deepEqual(pending[0].ids,[3,0,1,2])
 pending[0].resolve([0,1])
 await flush()
 assert.match(ctx.results.innerHTML,/Music Audius/)
 assert.match(ctx.results.innerHTML,/Music approved/)
 assert.doesNotMatch(ctx.results.innerHTML,/Music unknown|Music local/)
 ctx.playFound(2)
 assert.equal(ctx.started,undefined)
 ctx.playFound(0)
 assert.deepEqual(ctx.started,[0,0,1])
})
test('Search ignores stale eligibility after toggling and new query; failures stay closed',async()=>{
 const {ctx,pending}=harness()
 ctx.setSearchDiscordOnly(true)
 await flush()
 ctx.setSearchDiscordOnly(false)
 assert.equal(pending[0].signal.aborted,true)
 pending[0].resolve([0])
 await flush()
 assert.match(ctx.results.innerHTML,/Music unknown/)
 ctx.setSearchDiscordOnly(true)
 await flush()
 ctx.query.value='music new'
 runInNewContext('found=[2]',ctx);ctx.renderResults()
 await flush()
 assert.equal(pending[1].signal.aborted,true)
 pending[1].resolve([0,1])
 pending[2].reject(Error('server offline'))
 await flush()
 assert.match(ctx.results.innerHTML,/Не удалось проверить доступность/)
 assert.doesNotMatch(ctx.results.innerHTML,/Music unknown|Music Audius/)
 ctx.setSearchDiscordOnly(false)
 assert.match(ctx.results.innerHTML,/Music unknown/)
})
test('Strict search does not show unrestricted history or open pasted links',async()=>{
 const {ctx}=harness()
 ctx.query.value=''
 ctx.setSearchDiscordOnly(true)
 assert.doesNotMatch(ctx.results.innerHTML,/Недавние поиски/)
 ctx.query.value='https://soundcloud.com/artist/track'
 await ctx.runSearch()
 assert.match(ctx.results.innerHTML,/переключитесь на/)
 assert.doesNotMatch(ctx.results.innerHTML,/Открыть ссылку/)
})
