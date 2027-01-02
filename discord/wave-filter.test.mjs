import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
const script=fs.readFileSync(new URL('../web/wave.js',import.meta.url),'utf8')
function harness({strict=true,reject=false,onlyOrdinary=false}={}){
 const calls=[]
 const tracks=[{key:'sc:/artist/track',source:'sc',ref:'x',artist:'A',name:'A'}, {key:'au:abc',source:'au',ref:'abc',artist:'Artist B',name:'B'}, {key:'sp:x',source:'sp',ref:'x',artist:'C',name:'C'}]
 const c=vm.createContext({
  tracks,state:{waveDiscord:strict?'only':'all',waveMode:'balance',waveMood:'any',waveLang:'any',waveActivity:'any',fav:[2],recent:[],noPlays:true},id:0,queue:[0,2],mix:true,offset:0,page:'wave',
  URLSearchParams,setTimeout:()=>0,clearTimeout(){},setInterval(){},draw(){},save(){},saveResume(){},notice(){},isDisliked:()=>false,remember:t=>tracks.indexOf(t),resolved:()=>null,
  callApi:async(route,params)=>{calls.push(route==='search'?'metadata:'+params.src:'wave');return {items:onlyOrdinary?(route==='search'&&params.src==='au'?[tracks[1]]:[tracks[0],tracks[2]]):[tracks[0],tracks[1],tracks[2]]}},discordFilterTrackIds:async ids=>{calls.push(Array.from(ids));if(reject)throw new Error('offline');return Array.from(ids).filter(i=>i===1)},
  prepare:()=>calls.push('prepare'),start:(...args)=>calls.push(['start',...args]),onlineState(){},esc:s=>s,pop:{open:false},originalOrder:[0,2],queueUndo:null
 })
 vm.runInContext(script,c)
 vm.runInContext("seeds=()=>({chosen:[1],rank:[2],types:new Map(),score:new Map()});songStyle=()=>'';freshWave=x=>x;rateWave=x=>[...new Set(x)];",c)
 return {c,calls,run:(s)=>vm.runInContext(s,c)}
}
test('strict mode filters new recommendations and nostalgia, preserves current only',async()=>{
 const {run,calls}=harness()
 await run('loadWave()')
 assert.deepEqual(Array.from(run('waveIds')),[1])
 assert.deepEqual(Array.from(run('queue')),[0,1])
 assert.ok(calls.every(x=>x!=='prepare'))
 assert.ok(calls.some(x=>Array.isArray(x)&&x.includes(2)))
 assert.ok(run('waveFilterChips()').includes('Доступно в Discord'))
})
test('unavailable eligibility gate fails closed, no unfiltered fallback',async()=>{
 const {run}=harness({reject:true})
 await run('loadWave()')
 assert.equal(run('waveIds.length'),0)
 assert.deepEqual(Array.from(run('queue')),[0])
 assert.match(run('waveError'),/Discord/)
})
test('default still uses original catalog, reset restores all',async()=>{
 const {run,calls}=harness({strict:false})
 await run('loadWave()')
 assert.deepEqual(Array.from(run('waveIds')),[0,1,2])
 assert.ok(calls.includes('prepare'))
 assert.equal(calls.some(x=>Array.isArray(x)),false)
 await run("setWaveFilter('waveDiscord','only'); loadWave()")
 assert.deepEqual(Array.from(run('waveIds')),[1])
 run('resetWaveFilters()')
 assert.equal(run('waveDiscordOnly()'),false)
})

test('strict mode consults relevant Audius metadata when ordinary Wave has no eligible items',async()=>{
 const {run,calls}=harness({onlyOrdinary:true})
 await run('loadWave()')
 assert.ok(calls.includes('metadata:au'))
 assert.deepEqual(Array.from(run('waveIds')),[1])
})
test('mood searches both metadata sources in strict mode and starts eligible IDs only',async()=>{
 const {run,calls}=harness({onlyOrdinary:true})
 await run("playMood('chill')")
 assert.ok(calls.includes('metadata:sc'))
 assert.ok(calls.includes('metadata:au'))
 const start=calls.find(x=>Array.isArray(x)&&x[0]==='start')
 assert.equal(start[1],1)
 assert.deepEqual(Array.from(start[2]),[1])
})

test('previously approved track is removed when the next check revokes it or fails',async()=>{
 const {run,c}=harness()
 await run('loadWave()')
 assert.equal(run('waveDiscordEligible.has(1)'),true)
 c.discordFilterTrackIds=async()=>[]
 assert.deepEqual(Array.from(await run('waveEligible([1])')),[])
 assert.equal(run('waveDiscordEligible.has(1)'),false)
 assert.deepEqual(Array.from(run('queue')),[0])
 c.discordFilterTrackIds=async()=>[1]
 await run('waveEligible([1])');run('queue=[0,1]')
 c.discordFilterTrackIds=async()=>{throw Error('offline')}
 await assert.rejects(run('waveEligible([1])'),/Discord/)
 assert.equal(run('waveDiscordEligible.has(1)'),false)
 assert.deepEqual(Array.from(run('queue')),[0])
})

test('late older eligibility cannot resurrect a revoked candidate',async()=>{
 const {run,c}=harness();let release
 c.discordFilterTrackIds=()=>new Promise(resolve=>{release=resolve})
 const old=run('waveEligible([1])')
 c.discordFilterTrackIds=async()=>[]
 await run('waveEligible([1])');release([1])
 assert.deepEqual(Array.from(await old),[])
 assert.equal(run('waveDiscordEligible.has(1)'),false)
})

test('Discover rechecks saved tracks, excludes revoked entries, and has separate strict cache',async()=>{
 const {run,c}=harness()
 vm.runInContext(fs.readFileSync(new URL('../web/studio.js',import.meta.url),'utf8'),c)
 const saved=[],shown=[]
 c.saved=saved;c.shown=shown
 vm.runInContext(`studioRead=(key,empty)=>key.startsWith('discover-discord')?{day:dayKey(new Date()),items:[0,1,2]}:empty;studioStore=(key,value)=>saved.push([key,value]);friendTrackIds=ids=>ids;netTrack=i=>tracks[i];waveKey=i=>tracks[i].key;usableCollection=ids=>ids;showCollection=(name,ids)=>shown.push(Array.from(ids));`,c)
 await run('discoverDaily(false)')
 assert.deepEqual(Array.from(shown[0]),[1]);assert.equal(saved[0][0],'discover-discord.local')
 c.discordFilterTrackIds=async()=>[];await run('discoverDaily(false)');assert.deepEqual(Array.from(shown[1]),[])
})
