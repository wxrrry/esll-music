import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createNowPlaying } from './now-playing.mjs'

const GUILD='123456789012345678', CHANNEL='123456789012345679', SECOND='123456789012345680',
  OWNER='123456789012345681', GUEST='123456789012345682', BOT='123456789012345683', VOICE='123456789012345684'
const fixture=()=>({sessionId:'session-a',guildId:GUILD,channelId:VOICE,ownerId:'esll-owner',
  ownerDiscordId:OWNER,channelName:'Музыка',status:'playing',playing:true,revision:1,trackGeneration:1,currentIndex:0,
  track:{name:'Synthetic A',artist:'Test',d:180,cover:'https://untrusted.invalid/art'},
  queue:[{name:'Synthetic A',artist:'Test',d:180},{name:'Synthetic B',artist:'Test',d:120}],duration:180})
const wait=ms=>new Promise(r=>setTimeout(r,ms))

function setup(options={}) {
  const client=new EventEmitter()
  client.isReady=()=>true
  const allowed=new Set([OWNER,GUEST,BOT])
  const channels=new Map()
  const guild={
    id:GUILD, available:true, channels:{cache:channels,fetch:async id=>channels.get(id)},
    members:{fetch:async ({user})=>allowed.has(user)?{id:user,displayName:user===OWNER?'DJ Test':'Guest',user:{bot:user===BOT}}:null,
      fetchMe:async()=>({id:BOT,user:{bot:true}})},
  }
  client.guilds={cache:new Map([[GUILD,guild]])}
  const sends=[],edits=[],actions=[],authorizations=[]
  const privateUsers=new Set()
  let counter=0
  function mockChannel(id,type=0) {
    return {id,guildId:GUILD,name:'Text Channel',type,
      permissionsFor(member){return {has:()=>!privateUsers.has(member.id)}},
      async send(payload){
        sends.push({id,payload})
        const message={id:'message-'+(++counter),async edit(body){edits.push({id:this.id,body})}}
        this.last=message
        return message
      }}
  }
  const main=mockChannel(CHANNEL)
  const second=mockChannel(SECOND)
  channels.set(CHANNEL,main);channels.set(SECOND,second);channels.set(VOICE,mockChannel(VOICE,2))
  let liveSession=fixture()
  const manager=createNowPlaying({client,intervalMs:20,getSession:async()=>liveSession,
    authorize:async params=>{authorizations.push(params);return params.discordUserId===OWNER?{userId:'esll-owner'}:false},
    command:async payload=>actions.push(payload),...options})
  function update(patch) {liveSession={...liveSession,...patch};return liveSession}
  const set=(channelId=CHANNEL,discordUserId=OWNER)=>manager.setChannel({session:liveSession,discordUserId,channelId})
  const interaction=(action='next',overrides={})=>{
    const button=sends.at(-1)?.payload.components[0].components.find(x=>x.custom_id.endsWith(':'+action))
    const result={id:'interaction-'+(++counter),user:{id:OWNER,bot:false},guildId:GUILD,channelId:CHANNEL,
      message:{id:main.last?.id},customId:button?.custom_id,isButton:()=>true,replies:[],
      async deferReply(opts){this.deferred=opts},
      async editReply(body){this.replies.push(body.content)},
      ...overrides}
    return result
  }
  return {manager,client,sends,edits,actions,authorizations,main,second,privateUsers,set,interaction,update,get session(){return liveSession}}
}

test('disabled by default; only owner opt-in and valid text channel permissions',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  assert.equal(ctx.manager.publish(ctx.session),false)
  assert.deepEqual(ctx.manager.getConfig(GUILD),{enabled:false})
  await assert.rejects(ctx.set(CHANNEL,GUEST),{status:403})
  await assert.rejects(ctx.set(VOICE),{status:403})
  ctx.privateUsers.add(BOT)
  await assert.rejects(ctx.set(),{status:403})
  ctx.privateUsers.clear()
  const channels=await ctx.manager.listChannels({session:ctx.session,discordUserId:OWNER})
  assert.deepEqual(channels.map(c=>c.id),[CHANNEL,SECOND])
  await ctx.set()
  await wait(35)
  assert.equal(ctx.sends.length,1)
  assert.equal(ctx.sends[0].payload.embeds[0].thumbnail,undefined)
  assert.deepEqual(ctx.sends[0].payload.allowedMentions.parse,[])
})

test('coalesces updates and edits one message; stale revisions ignored',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  await ctx.set()
  await wait(35)
  ctx.manager.publish(ctx.update({revision:2,playing:false,status:'paused'}))
  ctx.manager.publish(ctx.update({revision:3,track:{name:'Last update @everyone https://example.invalid/evil',artist:'Test'}}))
  ctx.manager.publish({...ctx.session,revision:1,track:{name:'stale'}})
  await wait(70)
  assert.equal(ctx.sends.length,1)
  assert.equal(ctx.edits.length,1)
  assert.match(ctx.edits[0].body.embeds[0].description,/Last update/)
  assert.doesNotMatch(ctx.edits[0].body.embeds[0].description,/https:\/\/example\.invalid|@everyone|stale/)
  ctx.manager.publish(ctx.session)
  await wait(35)
  assert.equal(ctx.edits.length,1)
})

test('each interaction requires current message, guild, channel, permissions and session authority',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  await ctx.set()
  await wait(35)
  const allowed=ctx.interaction('next')
  await ctx.manager.handleInteraction(allowed)
  assert.equal(allowed.deferred.flags,64)
  assert.equal(ctx.actions.length,1)
  assert.equal(ctx.actions[0].action,'next')
  const wrongMessage=ctx.interaction('next',{message:{id:'other-message'}})
  const wrongUser=ctx.interaction('next',{user:{id:GUEST,bot:false}})
  const wrongChannel=ctx.interaction('next',{channelId:SECOND})
  for(const interaction of [wrongMessage,wrongUser,wrongChannel])await ctx.manager.handleInteraction(interaction)
  // Replaying the same interaction cannot execute another command.
  await ctx.manager.handleInteraction(allowed)
  ctx.privateUsers.add(OWNER)
  await ctx.manager.handleInteraction(ctx.interaction('next'))
  ctx.privateUsers.clear()
  const queue=ctx.interaction('queue')
  await ctx.manager.handleInteraction(queue)
  assert.match(queue.replies[0],/Synthetic B/)
  assert.equal(ctx.actions.length,1)
  ctx.update({sessionId:'new-session'})
  await ctx.manager.handleInteraction(ctx.interaction('next'))
  assert.equal(ctx.actions.length,1)
})

test('stale pause button cannot resume; vote uses exact current track and mode',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  await ctx.set()
  await wait(35)
  const stalePause=ctx.interaction('pause')
  const staleVote=ctx.interaction('vote-skip')
  assert.equal(ctx.sends[0].payload.components[0].components.at(-1).disabled,true)
  ctx.update({playing:false,status:'paused',jam:{mode:'vote',djName:'Test DJ'}})
  await ctx.manager.handleInteraction(stalePause)
  assert.equal(ctx.actions.length,0)
  assert.match(stalePause.replies[0],/Состояние уже изменилось/)
  await ctx.manager.handleInteraction(staleVote)
  assert.deepEqual(ctx.actions.map(a=>a.action),['vote-skip'])
  const staleTrack=ctx.interaction('next')
  ctx.update({trackGeneration:2})
  await ctx.manager.handleInteraction(staleTrack)
  assert.equal(ctx.actions.length,1)
})

test('moving card and ending session disables old controls; new session does not opt-in implicitly',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  await ctx.set()
  await wait(35)
  await ctx.set(SECOND)
  await wait(35)
  assert.equal(ctx.sends.length,2)
  assert.deepEqual(ctx.edits[0].body.components,[])
  assert.equal(ctx.manager.getConfig(GUILD).channelId,SECOND)
  ctx.manager.publish(ctx.update({status:'disconnected'}))
  await wait(25)
  assert.equal(ctx.manager.getConfig(GUILD).enabled,false)
  assert.deepEqual(ctx.edits.at(-1).body.components,[])
  assert.equal(ctx.manager.publish(ctx.update({sessionId:'session-b',status:'playing'})),false)
  assert.equal(ctx.sends.length,2)
})

test('ambiguous send failure never auto-posts a duplicate; owner explicitly opts in again',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  const original=ctx.main.send
  let attempts=0
  ctx.main.send=async()=>{attempts++;throw Error('network timeout')}
  await ctx.set()
  await wait(35)
  ctx.manager.publish(ctx.update({revision:2}))
  await wait(35)
  assert.equal(attempts,1)
  assert.equal(ctx.manager.getConfig(GUILD).failed,true)
  ctx.main.send=original
  await ctx.set()
  await wait(35)
  assert.equal(ctx.sends.length,1)
})

test('session that ends during text-channel lookup cannot install or post a stale card',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  const guild=ctx.client.guilds.cache.get(GUILD)
  const original=guild.channels.fetch
  let release,entered
  const started=new Promise(resolve=>entered=resolve)
  const gate=new Promise(resolve=>release=resolve)
  guild.channels.fetch=async id=>{entered();await gate;return original(id)}
  const pending=ctx.set()
  await started
  ctx.update({status:'disconnected'})
  ctx.manager.publish(ctx.session)
  release()
  await assert.rejects(pending,{status:403})
  await wait(35)
  assert.equal(ctx.manager.getConfig(GUILD).enabled,false)
  assert.equal(ctx.sends.length,0)
})

test('card send rechecks live session after asynchronous permission lookup',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  await ctx.set()
  // First publish is queued but no message has been sent yet.
  ctx.update({status:'disconnected'})
  await wait(60)
  assert.equal(ctx.sends.length,0)
  assert.equal(ctx.manager.getConfig(GUILD).enabled,false)
})

test('old session cannot disable the explicitly installed card of a new session',async t=>{
  const ctx=setup()
  t.after(()=>ctx.manager.close())
  const first=ctx.session
  await ctx.set()
  await wait(35)
  ctx.manager.publish(ctx.update({status:'disconnected'}))
  await wait(25)
  ctx.update({sessionId:'session-b',status:'playing',revision:1})
  await ctx.set(SECOND)
  await assert.rejects(ctx.manager.disableFor({session:first,discordUserId:OWNER}),{status:403})
  assert.equal(ctx.manager.getConfig(GUILD).sessionId,'session-b')
  assert.equal(ctx.manager.getConfig(GUILD).channelId,SECOND)
})
