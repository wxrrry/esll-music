import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchAudius} from './audius-match.mjs'
const src={name:'My Song',artist:'The Artist',d:200}
const item=(extra={})=>({key:'au:123',name:'My Song',artist:'The Artist',d:200,...extra})
const search=items=>async()=>({items})
test('finds a single exact title, artist and duration only',async()=>{
 assert.equal((await matchAudius(src,search([item()]))).key,'au:123')
 for(const items of [[item({name:'My Song Remix'})],[item({artist:'Someone Else'})],[item({d:197-1})],[item(),item({key:'au:other'})],[]]) assert.equal(await matchAudius(src,search(items)),null)
 assert.equal(await matchAudius({...src,d:0},search([item()])),null)
})
