import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createJamPolicy} from './jam.mjs'

const owner = {userId:'owner', discordUserId:'100000000000000001', displayName:'Владелец'}
const dj = {userId:'dj', discordUserId:'100000000000000002', displayName:'DJ'}
const guest = {userId:'guest', discordUserId:'100000000000000003', displayName:'Слушатель'}
const outsider = {userId:'remote', discordUserId:'100000000000000004', displayName:'DJ'}
const track = {key:'test:one', name:'Synthetic one', artist:'Test', d:20}
const other = {key:'test:two', name:'Synthetic two', artist:'Test', d:20}
function harness() {
  const voice = new Set([owner.discordUserId,dj.discordUserId,guest.discordUserId])
  const snapshot = {sessionId:'session-1',guildId:'guild-1',channelId:'ch-1',ownerId:owner.userId,ownerDiscordId:owner.discordUserId, track,queue:[track],trackGeneration:1,history:[]}
  const jam = createJamPolicy({isVoiceMember:async(guild,channel,id) => guild===snapshot.guildId && channel===snapshot.channelId && voice.has(id),getVoiceMemberIds:()=>voice})
  return {jam,snapshot,voice}
}
async function bound(h) { await h.jam.command(h.snapshot,owner,'jam:bind',{code:'ABCDEF'}) }
async function join(h,actor) { await h.jam.command(h.snapshot,actor,'jam:join') }

test('Discord Jam defaults owner-only; legacy code and display names confer no access',async()=>{
  const h=harness(); await bound(h)
  assert.equal(await h.jam.authorize(h.snapshot,outsider,'read'),false)
  assert.equal(await h.jam.authorize(h.snapshot,outsider,'jam:join'),false)
  await assert.rejects(h.jam.command(h.snapshot,outsider,'jam:join',{code:'ABCDEF'}),{status:403})
  assert.equal(h.jam.snapshot(h.snapshot,outsider),null)
  assert.equal(await h.jam.authorize(h.snapshot,dj,'play'),false)
  await join(h,dj)
  assert.equal(h.jam.sessionFor(dj.userId),'session-1')
  assert.equal(await h.jam.authorize(h.snapshot,dj,'read'),true)
  assert.equal(await h.jam.authorize(h.snapshot,dj,'play'),false)
  assert.equal(await h.jam.authorize(h.snapshot,{...dj,discordUserId:outsider.discordUserId},'read'),false)
  assert.equal(h.jam.snapshot(h.snapshot,dj).canControl,false)
  await assert.rejects(h.jam.command(h.snapshot,dj,'jam:mode',{mode:'members'}),{status:403})
  assert.doesNotMatch(JSON.stringify(h.jam.snapshot(h.snapshot,dj)),/10000000000000000/)
})

test('Discord Jam fresh channel checks, assigned DJs, revocation and cleanup',async()=>{
  const h=harness(); await bound(h); await join(h,dj); await join(h,guest)
  await h.jam.command(h.snapshot,owner,'jam:mode',{mode:'djs'})
  await h.jam.command(h.snapshot,owner,'jam:dj',{userId:dj.userId,enabled:true})
  assert.equal(await h.jam.authorize(h.snapshot,dj,'next'),true)
  assert.equal(h.jam.snapshot(h.snapshot,dj).canControl,true)
  assert.equal(await h.jam.authorize(h.snapshot,guest,'next'),false)
  assert.equal(await h.jam.authorize(h.snapshot,dj,'move-channel'),false)
  assert.equal(await h.jam.authorize(h.snapshot,dj,'disconnect'),false)
  h.voice.delete(dj.discordUserId)
  assert.equal(await h.jam.authorize(h.snapshot,dj,'next'),false)
  assert.equal(await h.jam.authorize(h.snapshot,dj,'read'),false)
  await h.jam.command(h.snapshot,dj,'jam:leave')
  assert.equal(h.jam.sessionFor(dj.userId),null)
  await h.jam.command(h.snapshot,owner,'jam:mode',{mode:'members'})
  assert.equal(await h.jam.authorize(h.snapshot,guest,'pause'),true)
  h.jam.close(h.snapshot.sessionId)
  assert.equal(h.jam.sessionFor(guest.userId),null)
  assert.equal(h.jam.snapshot(h.snapshot,owner),null)
})

test('Discord Jam suggestions and one vote per account; acceptance validates playback via coordinator',async()=>{
  const h=harness(); await bound(h); await join(h,dj); await join(h,guest)
  const supplied = {...other,sourceUrl:'https://example.invalid/audio',file:'/private.wav'}
  await h.jam.command(h.snapshot,dj,'jam:suggest',{track:supplied})
  await assert.rejects(h.jam.command(h.snapshot,guest,'jam:suggest',{track:supplied}),{status:409})
  await h.jam.command(h.snapshot,guest,'jam:vote',{key:other.key}); await h.jam.command(h.snapshot,guest,'jam:vote',{key:other.key})
  assert.equal(h.jam.snapshot(h.snapshot,owner).suggestions[0].votes,1)
  await assert.rejects(h.jam.command(h.snapshot,guest,'jam:accept',{key:other.key}),{status:403})
  const result=await h.jam.command(h.snapshot,owner,'jam:accept',{key:other.key})
  assert.deepEqual(result,{accepted:true,action:{op:'enqueue',value:other}})
  // Failed enqueue (queue unchanged) does not erase the suggestion.
  assert.equal(h.jam.snapshot(h.snapshot,dj).suggestions.length,1)
  h.snapshot.queue.push(other)
  const state=h.jam.snapshot(h.snapshot,dj)
  assert.equal(state.suggestions.length,0)
  assert.deepEqual(state.queueAuthors,[{key:other.key,by:dj.userId,name:dj.displayName}])
})

test('Discord Jam skip uses current voice roster and exact track generation',async()=>{
  const h=harness(); await bound(h); await join(h,dj); await join(h,guest)
  await assert.rejects(h.jam.command(h.snapshot,dj,'jam:skip',{generation:1}),{status:403})
  await h.jam.command(h.snapshot,owner,'jam:mode',{mode:'vote'})
  assert.equal(await h.jam.authorize(h.snapshot,guest,'next'),false)
  assert.deepEqual(await h.jam.command(h.snapshot,dj,'jam:skip',{generation:1}),{accepted:true})
  assert.deepEqual(await h.jam.command(h.snapshot,dj,'jam:skip',{generation:1}),{accepted:true})
  assert.equal(h.jam.snapshot(h.snapshot,owner).skipVotes,1)
  const result=await h.jam.command(h.snapshot,guest,'jam:skip',{generation:1})
  assert.deepEqual(result,{accepted:true,action:{op:'next'}})
  assert.deepEqual(await h.jam.command(h.snapshot,guest,'jam:skip',{generation:1}),{accepted:true})
  h.snapshot.track=other; h.snapshot.trackGeneration=2; h.snapshot.history=[{...track,playedAt:100}]
  assert.equal(h.jam.snapshot(h.snapshot,owner).skipVotes,0)
  assert.equal(h.jam.snapshot(h.snapshot,owner).history[0].key,track.key)
  await assert.rejects(h.jam.command(h.snapshot,dj,'jam:skip',{generation:1}),{status:409})
  await h.jam.command(h.snapshot,dj,'jam:skip',{generation:2})
  h.voice.delete(dj.discordUserId)
  const second=await h.jam.command(h.snapshot,guest,'jam:skip',{generation:2})
  assert.deepEqual(second,{accepted:true})
  assert.equal(h.jam.snapshot(h.snapshot,owner).skipVotes,1)
})

test('Discord Jam session isolation and duplicate Discord account prevention',async()=>{
  const h=harness(); await bound(h); await join(h,dj)
  await assert.rejects(h.jam.command(h.snapshot,{...dj,userId:'other-id'},'jam:join'),{status:409})
  const second={...h.snapshot,sessionId:'session-2',ownerId:guest.userId,ownerDiscordId:guest.discordUserId}
  await h.jam.command(second,guest,'jam:bind',{code:'ABCDEF'})
  await assert.rejects(h.jam.command(second,dj,'jam:join'),{status:403})
  assert.equal(h.jam.snapshot(second,dj),null)
  h.jam.close(second.sessionId)
  assert.equal(h.jam.sessionFor(dj.userId),'session-1')
})

test('Discord Jam commands integrate with serialized session coordinator',async()=>{
  const {createSessionManager}=await import('./session.mjs')
  const members=new Set([owner.discordUserId,dj.discordUserId,guest.discordUserId])
  const guildId='200000000000000001',channelId='300000000000000001'
  const jam=createJamPolicy({isVoiceMember:async(g,c,u)=>g===guildId&&c===channelId&&members.has(u),getVoiceMemberIds:()=>members})
  let pos=0,playing=false,closed=false
  const engine={player:{},setVolume(){},play(_descriptor,at){playing=true;pos=at},position:()=>pos,
    pause(){playing=false;return true},resume(){playing=true;return true},seek(at){pos=at},stop(){playing=false},close(){closed=true}}
  const manager=createSessionManager({jam,voice:{checkAccess:async()=>true,connect:async()=>({subscribe(){},disconnect(){}})},
    audio:{prepare:async()=>({duration:20}),createSession:async()=>engine}})
  const command=(actor,state,op,value,requestId)=>manager.command(actor.userId,actor.discordUserId,{requestId,sessionId:state.sessionId,
    expectedRevision:state.revision,op,value})
  let s=await manager.connect(owner.userId,owner.discordUserId,{guildId,channelId,requestId:'connect',queue:[track],playing:true})
  s=await command(owner,s,'jam:bind',{code:'ABCDEF'},'bind')
  assert.equal(s.jam.mode,'owner')
  await assert.rejects(manager.get(outsider.userId,outsider.discordUserId,s.sessionId),{status:403})
  s=await command(dj,s,'jam:join',{},'join-dj')
  assert.equal((await manager.get(dj.userId,dj.discordUserId)).sessionId,s.sessionId)
  assert.equal(s.permissions.control,false)
  s=await command(guest,s,'jam:join',{},'join-guest')
  s=await command(dj,s,'jam:suggest',{track:other},'suggest')
  s=await command(owner,s,'jam:accept',{key:other.key},'accept')
  assert.equal(s.queue[1].key,other.key)
  s=await command(owner,s,'jam:mode',{mode:'vote'},'mode-vote')
  const generation=s.trackGeneration
  s=await command(dj,s,'jam:skip',{generation},'skip-dj')
  assert.equal(s.track.key,track.key)
  s=await command(guest,s,'jam:skip',{generation},'skip-guest')
  assert.equal(s.track.key,other.key)
  assert.equal(s.jam.skipVotes,0)
  assert.equal(playing,true)
  assert.equal(s.ownerDiscordId,undefined)
  await manager.close()
  assert.equal(closed,true)
  assert.equal(jam.sessionFor(dj.userId),null)
})
