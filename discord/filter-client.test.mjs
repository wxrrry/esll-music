import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createContext, runInContext} from 'node:vm'
const source=readFileSync(new URL('../web/discord-connect.js',import.meta.url),'utf8')
function fixture(tracks,handler){
 const calls=[]
 const ctx=createContext({tracks,localStorage:{},libraryKey:k=>k,AbortSignal,URLSearchParams,URL,performance,
  window:{addEventListener(){}},document:{getElementById:()=>null},setInterval:()=>0,setTimeout,clearTimeout,
  fetch:async(url,options)=>{
   const keys=new URL(url,'https://example.invalid').searchParams.getAll('key')
   calls.push({url,keys,options})
   const result=await handler(keys,options)
   return {ok:(result.status||200)<400,status:result.status||200,json:async()=>result.body}
  }})
 runInContext(source,ctx)
 return {calls,ctx,run:code=>runInContext(code,ctx)}
}
const track=(key,extra={})=>({key,source:key.split(':')[0],...extra})
test('exact approved SoundCloud and Audius candidate accepted; unapproved, invalid and local files excluded',async()=>{
 const tracks=[track('sc:/artist/approved'),track('au:fixture'),track('sc:/artist/unavailable'),{key:'sc:/artist/fake'},track('sc:bad key'),track('au:removed',{removed:true})]
 const h=fixture(tracks,keys=>({body:{tracks:keys.map(key=>({key,status:key==='au:fixture'?'candidate':key==='sc:/artist/approved'?'manifest':'unavailable'}))}}))
 assert.deepEqual(Array.from(await h.run('discordFilterTrackIds([2,0,1,3,4,5])')),[0,1]); assert.equal(h.calls.length,1)
 assert.deepEqual(h.calls[0].keys,['sc:/artist/unavailable','sc:/artist/approved','au:fixture']);assert.equal(h.calls[0].options.method,'GET')
})
test('queries are bounded and deduplicated and retain order',async()=>{
 const tracks=Array.from({length:61},(_,i)=>track('au:id-'+i));tracks.push(tracks[0])
 const h=fixture(tracks,keys=>({body:{tracks:keys.map(key=>({key,status:'candidate'}))}}))
 assert.equal((await h.run('discordFilterTrackIds(tracks.map((t,i)=>i))')).length,62)
 assert.deepEqual(h.calls.map(x=>x.keys.length),[25,25,11])
})
test('unavailable response, malformed payload and aborted request never return unfiltered IDs',async()=>{
 const h=fixture([track('au:fixture')],()=>({status:503,body:{error:'Unavailable'}}))
 await assert.rejects(h.run('discordFilterTrackIds([0])'),/Unavailable/)
 const malformed=fixture([track('au:fixture')],()=>({body:{tracks:[{key:'sc:unexpected',status:'manifest'}]}}))
 await assert.rejects(malformed.run('discordFilterTrackIds([0])'))
 const c=new AbortController();c.abort();h.ctx.signal=c.signal
 await assert.rejects(h.run('discordFilterTrackIds([0],{signal})'),{name:'AbortError'});assert.equal(h.calls.length,1)
})
