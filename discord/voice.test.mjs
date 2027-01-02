import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createVoiceManager } from './voice.mjs'

const ids = {
  user: '123456789012345678', other: '123456789012345679', bot: '123456789012345680',
  guild: '123456789012345681', guild2: '123456789012345682',
  voice: '123456789012345683', voice2: '123456789012345684',
  hidden: '123456789012345685', stage: '123456789012345686', full: '123456789012345687',
  forbidden: '123456789012345688', voice3: '123456789012345689',
}

class FakeClient extends EventEmitter {
  user = { id: ids.bot, bot: true }
  guilds = { cache: new Map() }
  ready = true
  isReady() { return this.ready }
  destroy() { this.ready = false }
}

class FakeConnection extends EventEmitter {
  state = { status: 'ready' }
  constructor(options) {
    super()
    this.options = options
  }
  subscribe(player) {
    this.player = player
    return { unsubscribe: () => { this.player = null } }
  }
  rejoin(options) {
    this.options = { ...this.options, ...options }
    return true
  }
  destroy() {
    this.destroyed = true
    const old = this.state
    this.state = { status: 'destroyed' }
    this.emit('stateChange', old, this.state)
  }
}

function makeGuild(id, channelId) {
  const members = new Map([
    [ids.user, { id: ids.user, user: { bot: false } }],
    [ids.other, { id: ids.other, user: { bot: false } }],
    [ids.bot, { id: ids.bot, user: { bot: true } }],
  ])
  const guild = {
    id, name: 'Test Guild', icon: null, available: true, voiceAdapterCreator() {},
    members: {
      fetch: async ({user}) => { if (!members.has(user)) throw Object.assign(Error(), { status: 404 }); return members.get(user) },
      fetchMe: async () => members.get(ids.bot),
    },
    channels: { cache: new Map(), async fetch(channel) { return this.cache.get(channel) } },
    voiceStates: { cache: new Map([[ids.user, { channelId }]]) },
  }
  function channel(key, opts = {}) {
    const value = {
      id: key, guildId: id, type: opts.type ?? 2, name: key, userLimit: opts.full ? 1 : 0,
      members: new Map(opts.empty ? [] : [[ids.user, members.get(ids.user)]]),
      permissionsFor(member) {
        return { has: () => !opts.hidden && !(opts.noBot && member.id === ids.bot) }
      },
    }
    guild.channels.cache.set(key, value)
    return value
  }
  channel(channelId)
  if (id === ids.guild) {
    channel(ids.voice2)
    channel(ids.hidden, { hidden: true })
    channel(ids.stage, { type: 13 })
    channel(ids.full, { full: true })
    channel(ids.forbidden, { noBot: true })
  }
  return guild
}

async function setup(options = {}) {
  const client = new FakeClient()
  const guild = makeGuild(ids.guild, ids.voice)
  const guild2 = makeGuild(ids.guild2, ids.voice3)
  client.guilds.cache.set(ids.guild, guild)
  client.guilds.cache.set(ids.guild2, guild2)
  const joined = []
  const voice = {
    VoiceConnectionStatus: {
      Ready: 'ready', Disconnected: 'disconnected', Destroyed: 'destroyed',
      Signalling: 'signalling', Connecting: 'connecting',
    },
    joinVoiceChannel(opts) {
      const connection = new FakeConnection(opts)
      joined.push(connection)
      return connection
    },
    async entersState(connection, status) {
      if (connection.state.status !== status) throw Error('not ready')
      return connection
    },
  }
  const manager = createVoiceManager({ client, voice, idleTimeout: 0, ...options })
  await manager.start()
  return { manager, client, voice, guild, guild2, joined }
}
const query = (guildId = ids.guild, channelId = ids.voice, discordUserId = ids.user) =>
  ({ guildId, channelId, discordUserId })

test('guild list filters private/stage channels, reports bot permissions, count and current channel', async t => {
  const { manager } = await setup()
  t.after(() => manager.close())
  const guilds = await manager.listGuilds(ids.user, [
    { id: ids.guild }, { id: '123456789012345690', name: 'Not installed' },
  ])
  assert.equal(guilds[0].currentChannelId, ids.voice)
  assert.equal(guilds[0].channels.find(c => c.id === ids.voice).memberCount, 1)
  assert.equal(guilds[0].channels.some(c => c.id === ids.hidden || c.id === ids.stage), false)
  assert.equal(guilds[0].channels.find(c => c.id === ids.forbidden).available, false)
  assert.equal(guilds[0].channels.find(c => c.id === ids.full).available, false)
  assert.deepEqual(guilds[1].channels, [])
  assert.equal(guilds[1].botPresent, false)
  await assert.rejects(manager.checkAccess(query(ids.guild, ids.hidden)), { status: 403 })
  await assert.rejects(manager.checkAccess(query(ids.guild, ids.full)), { status: 403 })
  await assert.rejects(manager.checkAccess(query(ids.guild, ids.stage)), { status: 403 })
  await assert.rejects(manager.checkAccess(query(ids.guild, ids.forbidden)), { status: 403 })
  await assert.rejects(manager.checkAccess(query(ids.guild, ids.voice, '123456789012345699')), { status: 403 })
})

test('one connection per guild, per-guild isolation, moves and subscription lifecycle', async t => {
  const { manager, joined } = await setup({maxSessions: 2})
  t.after(() => manager.close())
  const [first, second] = await Promise.all([
    manager.connect(query()), manager.connect(query(ids.guild2, ids.voice3)),
  ])
  assert.equal(joined.length, 2)
  assert.equal(joined[0].options.daveEncryption, true)
  assert.equal(joined[0].options.selfDeaf, true)
  first.subscribe({ name: 'synthetic-player' })
  assert.equal(joined[0].player.name, 'synthetic-player')
  await assert.rejects(manager.connect(query(ids.guild, ids.voice2, ids.other)), { status: 409 })
  const moved = await manager.connect(query(ids.guild, ids.voice2))
  assert.equal(joined.length, 2)
  assert.equal(moved.channelId, ids.voice2)
  assert.equal(manager.getState(ids.guild).channelId, ids.voice2)
  assert.equal(second.channelId, ids.voice3)
  first.destroy()
  assert.equal(joined[0].destroyed, true)
  assert.equal(joined[0].player, null)
  assert.equal(manager.getState(ids.guild), null)
  assert.equal(joined[1].destroyed, undefined)
})

test('concurrent guild reservation stops duplicate connections and max session races', async t => {
  const { manager } = await setup({maxSessions: 1})
  t.after(() => manager.close())
  const connecting = manager.connect(query())
  await assert.rejects(manager.connect(query()), { status: 409 })
  await assert.rejects(manager.connect(query(ids.guild2, ids.voice3)), { status: 429 })
  await connecting
})

test('connection failure releases reservation; failed move rolls back current voice channel', async t => {
  const { manager, joined, voice } = await setup()
  t.after(() => manager.close())
  const realWait = voice.entersState
  voice.entersState = async connection => { throw Error('no ready') }
  await assert.rejects(manager.connect(query()), { code: 'discord_connect_failed' })
  assert.equal(joined[0].destroyed, true)
  assert.equal(manager.getState(ids.guild), null)
  voice.entersState = realWait
  const wrapper = await manager.connect(query())
  voice.entersState = async (connection, status) => {
    if (connection.options.channelId === ids.voice2) throw Error('move failed')
    return realWait(connection, status)
  }
  await assert.rejects(manager.connect(query(ids.guild, ids.voice2)), {code:'discord_connect_failed'})
  assert.equal(wrapper.channelId, ids.voice)
  assert.equal(joined[1].options.channelId, ids.voice)
  assert.equal(joined[1].destroyed, undefined)
})

test('bot kicked or externally moved stops session and notifies; other guild unaffected', async t => {
  const events = []
  const { manager, client, guild, joined } = await setup({onDisconnect:(...args)=>events.push(args)})
  t.after(() => manager.close())
  await manager.connect(query())
  await manager.connect(query(ids.guild2, ids.voice3))
  client.emit('voiceStateUpdate', {id:ids.bot, guild, channelId:ids.voice},
    {id:ids.bot, guild, channelId:null})
  assert.deepEqual(events, [[ids.guild, 'voice_channel_changed']])
  assert.equal(manager.getState(ids.guild), null)
  assert.equal(joined[1].destroyed, undefined)
})

test('empty channel automatically stops voice without affecting other guilds', async t => {
  const events = []
  const { manager, client, guild, joined } = await setup({idleTimeout:.02, onEmpty:(...args)=>events.push(args)})
  t.after(() => manager.close())
  await manager.connect(query())
  await manager.connect(query(ids.guild2, ids.voice3))
  guild.channels.cache.get(ids.voice).members.clear()
  client.emit('voiceStateUpdate', {id:ids.user,guild,channelId:ids.voice},
    {id:ids.user,guild,channelId:null})
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.deepEqual(events, [[ids.guild, 'empty_channel']])
  assert.equal(joined[0].destroyed, true)
  assert.equal(joined[1].destroyed, undefined)
})

test('close cancels pending connections, destroys client and rejects new operations', async () => {
  const { manager, client, joined } = await setup()
  const connecting = manager.connect(query())
  await manager.close()
  await assert.rejects(connecting, { code:'discord_unavailable' })
  assert.equal(client.isReady(), false)
  assert.equal(joined.length, 0)
  await assert.rejects(manager.connect(query()), { code:'discord_unavailable' })
})

test('Jam voice membership is verified against actual gateway voice state and excludes bots', async t => {
  const { manager, guild } = await setup()
  t.after(() => manager.close())
  assert.equal(await manager.isVoiceMember(ids.guild, ids.voice, ids.user), true)
  assert.equal(await manager.isVoiceMember(ids.guild, ids.voice2, ids.user), false)
  assert.equal(await manager.isVoiceMember(ids.guild, ids.voice, ids.other), false)
  guild.channels.cache.get(ids.voice).members.set(ids.bot, {id:ids.bot,user:{bot:true}})
  assert.deepEqual(manager.getVoiceMemberIds(ids.guild,ids.voice),[ids.user])
})

test('temporary disconnection reports reconnecting, survives quick recovery', async t=>{
  const {manager,joined,voice,guild}=await setup()
  t.after(()=>manager.close())
  await manager.connect(query())
  let ready
  guild.voiceStates.cache.set(ids.bot,{channelId:ids.voice})
  voice.entersState=async (_connection,status)=>{
    if(status==='signalling'||status==='connecting')throw Error('not ready')
    return new Promise(resolve=>{ready=resolve})
  }
  const connection=joined[0],old=connection.state
  connection.state={status:'disconnected'}
  connection.emit('stateChange',old,connection.state)
  assert.equal(manager.getState(ids.guild).status,'reconnecting')
  connection.state={status:'ready'}
  ready(connection)
  await Promise.resolve();await Promise.resolve()
  ready(connection)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(manager.getState(ids.guild).status,'ready')
})

test('per-guild idle preferences: disabling auto leave cancels pending timer without affecting another guild',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const events=[]
  const {manager,client,guild,guild2,joined}=await setup({idleTimeout:60,onEmpty:(...args)=>events.push(args)})
  t.after(()=>manager.close())
  await manager.connect({...query(),idlePolicy:{autoLeave:true,idleTimeout:10}})
  await manager.connect({...query(ids.guild2,ids.voice3),idlePolicy:{autoLeave:true,idleTimeout:20}})
  for(const [g,c]of [[guild,ids.voice],[guild2,ids.voice3]]) {
    g.channels.cache.get(c).members.clear()
    client.emit('voiceStateUpdate',{id:ids.user,guild:g,channelId:c},{id:ids.user,guild:g,channelId:null})
  }
  t.mock.timers.tick(5000)
  assert.equal(manager.setIdlePolicy(ids.guild,{autoLeave:false,idleTimeout:10}),true)
  t.mock.timers.tick(15000)
  assert.deepEqual(events,[[ids.guild2,'empty_channel']])
  assert.equal(joined[0].destroyed,undefined)
  assert.equal(joined[1].destroyed,true)
  assert.deepEqual(manager.getState(ids.guild).idlePolicy,{autoLeave:false,idleTimeout:10})
  manager.setIdlePolicy(ids.guild,{autoLeave:true,idleTimeout:10})
  t.mock.timers.tick(9999)
  assert.equal(joined[0].destroyed,undefined)
  t.mock.timers.tick(1)
  assert.deepEqual(events,[[ids.guild2,'empty_channel'],[ids.guild,'empty_channel']])
})

test('explicit timeout validated, policy survives move or rollback, and returned state is a copy',async t=>{
  const {manager,voice,joined}=await setup()
  t.after(()=>manager.close())
  await assert.rejects(manager.connect({...query(),idlePolicy:{autoLeave:false,idleTimeout:9}}),{status:400})
  await assert.rejects(manager.connect({...query(),idlePolicy:{autoLeave:'false',idleTimeout:10}}),{status:400})
  assert.equal(joined.length,0)
  await manager.connect({...query(),idlePolicy:{autoLeave:false,idleTimeout:120}})
  const state=manager.getState(ids.guild)
  state.idlePolicy.autoLeave=true
  assert.deepEqual(manager.getState(ids.guild).idlePolicy,{autoLeave:false,idleTimeout:120})
  await manager.connect(query(ids.guild,ids.voice2))
  assert.deepEqual(manager.getState(ids.guild).idlePolicy,{autoLeave:false,idleTimeout:120})
  const realWait=voice.entersState
  voice.entersState=async(connection,status)=>{
    if(connection.options.channelId===ids.voice)throw Error('move failed')
    return realWait(connection,status)
  }
  await assert.rejects(manager.connect({...query(),idlePolicy:{autoLeave:true,idleTimeout:10}}),{code:'discord_connect_failed'})
  assert.deepEqual(manager.getState(ids.guild).idlePolicy,{autoLeave:false,idleTimeout:120})
  assert.throws(()=>manager.setIdlePolicy(ids.guild,{autoLeave:true,idleTimeout:3601}),{status:400})
  assert.equal(manager.setIdlePolicy(ids.guild2,{autoLeave:true,idleTimeout:3600}),false)
})

test('empty auto-leave disabled still enforces capacity and explicit cleanup',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {manager,client,guild,joined}=await setup({maxSessions:1})
  t.after(()=>manager.close())
  guild.channels.cache.get(ids.voice).members.clear()
  await manager.connect({...query(),idlePolicy:{autoLeave:false,idleTimeout:10}})
  t.mock.timers.tick(60000)
  assert.equal(joined[0].destroyed,undefined)
  await assert.rejects(manager.connect(query(ids.guild2,ids.voice3)),{status:429})
  client.emit('guildDelete',guild)
  assert.equal(joined[0].destroyed,true)
  await manager.connect(query(ids.guild2,ids.voice3))
  assert.equal(manager.setIdlePolicy(ids.guild,{autoLeave:true,idleTimeout:10}),false)
})

test('repeated empty-channel voice updates do not reset existing idle timer',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {manager,client,guild,joined}=await setup()
  t.after(()=>manager.close())
  guild.channels.cache.get(ids.voice).members.clear()
  await manager.connect({...query(),idlePolicy:{autoLeave:true,idleTimeout:10}})
  t.mock.timers.tick(6000)
  client.emit('voiceStateUpdate',{id:ids.bot,guild,channelId:ids.voice},{id:ids.bot,guild,channelId:ids.voice})
  t.mock.timers.tick(4000)
  assert.equal(joined[0].destroyed,true)
})
