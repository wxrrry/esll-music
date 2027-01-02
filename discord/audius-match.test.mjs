import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchAudius} from './audius-match.mjs'
const src={name:'My Song',artist:'The Artist',d:200}
const item=(extra={})=>({key:'au:123',name:'My Song',artist:'The Artist',d:200,...extra})
const search=items=>async()=>({items})
test('matches known artist prefix and harmless official audio label',async()=>{
 assert.equal((await matchAudius({name:'Unity',artist:'TheFatRat',d:250},search([item({name:'TheFatRat - Unity',artist:'TheFatRat',d:249})])))?.key,'au:123')
 assert.equal((await matchAudius(src,search([item({name:'The Artist - My Song (Official Audio)',d:205})])))?.key,'au:123')
 assert.equal((await matchAudius({...src,d:0},search([item()])))?.key,'au:123')
})
test('does not silently replace a recording by remix, other artist or short preview',async()=>{
 for(const items of [[item({name:'My Song Remix'})],[item({name:'My Song (Live)'})],[item({artist:'Someone Else'})],[item({d:180})],[item(),item({key:'au:other'})],[]]) assert.equal(await matchAudius(src,search(items)),null)
 assert.equal(await matchAudius({...src,d:0},search([item({d:20})])),null)
 assert.equal(await matchAudius({...src,artist:''},search([item()])),null)
})
