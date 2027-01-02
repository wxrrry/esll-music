import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAudioEngine } from './audio.mjs'

// A deterministic synthetic signal, no music or external data.
function wave(seconds = 2) {
  const sampleRate = 16000, frames = seconds * sampleRate
  const bytes = Buffer.alloc(44 + frames * 2)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36)
  bytes.writeUInt32LE(frames * 2, 40)
  for (let i = 0; i < frames; i++) bytes.writeInt16LE(Math.round(300 * Math.sin(2 * Math.PI * 440 * i / sampleRate)), 44 + i * 2)
  return bytes
}
async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'esll-discord-audio-'))
  const cleanup = []
  t.after(async () => {
    try { for (const fn of cleanup.reverse()) await fn() }
    finally { await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
  })
  const mediaRoot = join(base, 'media'); await mkdir(mediaRoot)
  const manifestPath = join(base, 'manifest.json')
  await writeFile(join(mediaRoot, 'tone.wav'), wave())
  await writeFile(join(base, 'outside.wav'), wave())
  await writeFile(join(mediaRoot, 'playlist.m3u'), '#EXTM3U\nhttps://invalid.example/non-audio')
  await writeFile(manifestPath, JSON.stringify({ tracks: {
    'owned:tone': { file: 'tone.wav' }, escape: { file: '../outside.wav' }, absolute: { file: join(base, 'outside.wav') },
    symlink: { file: 'escape.wav' }, playlist: { file: 'playlist.m3u' }, missing: { file: 'absent.wav' },
    url: { file: 'https://invalid.example/tone.wav' }
  } }))
  return { base, mediaRoot, manifestPath, defer: fn => cleanup.push(fn) }
}
function fakeVoice() {
  const AudioPlayerStatus = { Idle: 'idle', Playing: 'playing', Paused: 'paused' }
  const NoSubscriberBehavior = { Pause: 'pause' }
  class Player extends EventEmitter {
    state = { status: AudioPlayerStatus.Idle }
    update(next) { const old = this.state; this.state = next; this.emit('stateChange', old, next) }
    play(resource) { this.update({ status: AudioPlayerStatus.Playing, resource }); resource.stream.resume() }
    pause() { this.update({ ...this.state, status: AudioPlayerStatus.Paused }); return true }
    unpause() { this.update({ ...this.state, status: AudioPlayerStatus.Playing }); return true }
    stop() { this.update({ status: AudioPlayerStatus.Idle }); return true }
  }
  return {
    AudioPlayerStatus, NoSubscriberBehavior, StreamType: { Raw: 'raw' },
    createAudioPlayer: () => new Player(),
    createAudioResource: stream => {
      const resource = { stream, playbackDuration: 0, bytes: 0, volume: { value: null, setVolume(value) { this.value = value } } }
      stream.on('data', chunk => { resource.bytes += chunk.length })
      return resource
    },
    entersState: async (player, status) => { assert.equal(player.state.status, status); return player }
  }
}

test('deny all unconfigured and unapproved sources without attempting network access', async t => {
  const config = await fixture(t)
  const engine = createAudioEngine(config)
  const noConfig = createAudioEngine()
  await assert.rejects(noConfig.prepare({ key: 'owned:tone' }), { code: 'SOURCE_UNAVAILABLE' })
  for (const key of ['unapproved', 'escape', 'absolute', 'playlist', 'missing', 'url', 'constructor', '__proto__']) {
    await assert.rejects(engine.prepare({ key, url: 'https://invalid.example/ignored' }), { code: 'SOURCE_UNAVAILABLE' }, key)
  }
})

test('reject a permitted media key resolving through a symlink outside the media root', async t => {
  const config = await fixture(t)
  // File symlinks require Developer Mode or an elevated account on some Windows
  // installations. Only this diagnostic depends on that capability.
  try { await symlink(join(config.base, 'outside.wav'), join(config.mediaRoot, 'escape.wav'), 'file') }
  catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) throw error
    t.skip(`File symlink creation unavailable in this environment (${error.code})`)
    return
  }
  // Check that the link really resolves outside first, rather than passing due
  // to a missing target. The engine must reject the otherwise valid WAV file.
  assert.equal(await realpath(join(config.mediaRoot, 'escape.wav')), await realpath(join(config.base, 'outside.wav')))
  const engine = createAudioEngine(config)
  await assert.rejects(engine.prepare({ key: 'symlink' }), { code: 'SOURCE_UNAVAILABLE' })
})

test('probe synthetic media, reject invalid positions, ignore client paths and duration', async t => {
  const config = await fixture(t)
  const engine = createAudioEngine(config)
  const descriptor = await engine.prepare({ key: 'owned:tone', d: 999, url: '/etc/passwd' }, 0.5)
  assert.equal(descriptor.duration, 2)
  assert.equal(descriptor.key, 'owned:tone')
  assert.equal(descriptor.path, await realpath(join(config.mediaRoot, 'tone.wav')))
  for (const position of [-1, 2, Infinity, NaN, '0.5']) await assert.rejects(engine.prepare({ key: 'owned:tone' }, position), { code: 'INVALID_POSITION' })
})

test('real ffmpeg PCM pipeline, pause, volume, seek, stale callbacks, stop and close', async t => {
  const config = await fixture(t), voice = fakeVoice()
  const engine = createAudioEngine({ ...config, voice })
  const descriptor = await engine.prepare({ key: 'owned:tone' })
  let ended = 0, errors = 0
  const session = await engine.createSession({ onEnded: () => ended++, onError: () => errors++ })
  config.defer(() => session.close())
  await assert.rejects(session.play({ ...descriptor }), { code: 'SOURCE_UNAVAILABLE' })
  await session.play(descriptor, 0.25)
  const first = session.player.state.resource
  first.playbackDuration = 500
  assert.equal(session.position(), 0.75)
  session.setVolume(0.7); assert.equal(first.volume.value, 0.7)
  assert.throws(() => session.setVolume(1.2), { code: 'INVALID_VOLUME' })
  session.pause(); assert.equal(session.player.state.status, 'paused')
  await session.seek(1)
  assert.equal(session.player.state.status, 'paused')
  assert.equal(session.position(), 1)
  const second = session.player.state.resource
  assert.notEqual(first, second); assert.equal(second.volume.value, 0.7)
  session.resume(); assert.equal(session.player.state.status, 'playing')
  // Old resource events must not advance or fail the active queue item.
  session.player.emit('stateChange', { resource: first }, { status: 'idle' })
  const stale = Error('stale'); stale.resource = first; session.player.emit('error', stale)
  assert.equal(ended, 0); assert.equal(errors, 0)
  if (!second.stream.readableEnded) await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('ffmpeg output timed out')), 3000)
    second.stream.once('end', () => { clearTimeout(timer); resolve() })
    second.stream.once('error', err => { clearTimeout(timer); reject(err) })
  })
  assert.equal(second.bytes, 48000 * 2 * 2, 'one second of stereo 48 kHz signed 16-bit PCM')
  session.player.stop(true); assert.equal(ended, 1)
  await session.play(descriptor)
  await session.stop(); assert.equal(ended, 1); assert.equal(errors, 0); assert.equal(session.position(), 0)
  await session.close(); await assert.rejects(session.play(descriptor), { code: 'AUDIO_CANCELLED' })
})

test('refuse media modified between probe and spawn', async t => {
  const config = await fixture(t), voice = fakeVoice(), engine = createAudioEngine({ ...config, voice })
  const descriptor = await engine.prepare({ key: 'owned:tone' })
  const session = await engine.createSession()
  config.defer(() => session.close())
  await writeFile(descriptor.path, wave(3))
  await assert.rejects(session.play(descriptor), { code: 'SOURCE_UNAVAILABLE' })
})

test('ffmpeg startup failure is bounded and does not advance queue', async t => {
  const config = await fixture(t), voice = fakeVoice()
  const engine = createAudioEngine({ ...config, voice, ffmpegPath: join(config.base, 'missing-ffmpeg') })
  const descriptor = await engine.prepare({ key: 'owned:tone' })
  let ended = 0, errors = 0
  const session = await engine.createSession({ onEnded: () => ended++, onError: () => errors++ })
  config.defer(() => session.close())
  await assert.rejects(session.play(descriptor), { code: 'AUDIO_FAILED' })
  assert.equal(ended, 0); assert.equal(errors, 0)
})

test('real discord.js voice player encodes and dispatches synthetic Opus to an offline sink, then naturally ends', { timeout: 10000 }, async t => {
  const config = await fixture(t)
  const voice = await import('@discordjs/voice')
  const engine = createAudioEngine({ ...config, voice })
  const descriptor = await engine.prepare({ key: 'owned:tone' }, 1)
  let packets = 0, ended = 0
  let finish
  const complete = new Promise(resolve => { finish = resolve })
  const session = await engine.createSession({ onEnded: () => { ended++; finish() }, onError: error => finish(error) })
  const sink = {
    state: { status: voice.VoiceConnectionStatus.Ready },
    prepareAudioPacket(packet) { assert.ok(Buffer.isBuffer(packet)); if (!packet.equals(Buffer.from([248, 255, 254]))) packets++ },
    dispatchAudio() {}, setSpeaking() {}, onSubscriptionRemoved() {}
  }
  // In-process transport stub: no Discord gateway, UDP, token or network.
  const subscription = session.player.subscribe(sink)
  config.defer(async () => { await session.close(); subscription.unsubscribe() })
  await session.play(descriptor, 1)
  assert.equal(session.player.state.status, voice.AudioPlayerStatus.Playing)
  assert.ok(session.position() >= 1 && session.position() <= 1.1)
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.ok(session.position() > 1)
  assert.equal(session.pause(), true)
  const paused = session.position()
  await new Promise(resolve => setTimeout(resolve, 160))
  assert.equal(session.position(), paused)
  assert.equal(session.resume(), true)
  const result = await complete
  assert.equal(result, undefined, 'no transcoder error')
  assert.equal(ended, 1)
  assert.ok(packets >= 45 && packets <= 55, `expected about 50 Opus packets, got ${packets}`)
  assert.equal(session.player.state.status, voice.AudioPlayerStatus.Idle)
  assert.equal(session.position(), 2, 'natural end retains latest position for session coordinator')
})

test('stop/close terminate a real blocked ffmpeg child promptly without queue advance', { timeout: 8000 }, async t => {
  const config = await fixture(t), voice = fakeVoice()
  await writeFile(join(config.mediaRoot, 'tone.wav'), wave(60))
  const { spawn } = await import('node:child_process')
  const children = []
  const engine = createAudioEngine({ ...config, voice, spawnProcess(...args) {
    const child = spawn(...args); children.push(child); return child
  } })
  const descriptor = await engine.prepare({ key: 'owned:tone' })
  let ended = 0, errors = 0
  const session = await engine.createSession({ onEnded: () => ended++, onError: () => errors++ })
  config.defer(() => session.close())
  await session.play(descriptor)
  const child = children[0]
  // Backpressure keeps the producer alive while paused instead of letting the
  // mock drain its full output. Session stop must still release it.
  session.player.state.resource.stream.pause()
  session.pause()
  let childClosed = false; child.once('close', () => { childClosed = true })
  assert.equal(child.exitCode, null)
  await session.stop()
  assert.equal(childClosed, true, 'stop waits until child closes and releases media handle')
  assert.ok(child.killed || child.signalCode === 'SIGKILL')
  assert.equal(ended, 0); assert.equal(errors, 0)
  await session.play(descriptor, 10)
  const next = children[1]
  session.player.state.resource.stream.pause()
  let nextClosed = false; next.once('close', () => { nextClosed = true })
  await session.close()
  assert.equal(nextClosed, true, 'close waits until child closes')
  assert.ok(next.killed || next.signalCode === 'SIGKILL')
  assert.equal(ended, 0); assert.equal(errors, 0)
})


test('current stream error retains last measured position for coordinator, then explicit stop resets', async t => {
  const config = await fixture(t), voice = fakeVoice(), engine = createAudioEngine({ ...config, voice })
  const descriptor = await engine.prepare({ key: 'owned:tone' })
  let errors = 0, ended = 0
  const session = await engine.createSession({ onError: () => errors++, onEnded: () => ended++ })
  config.defer(() => session.close())
  await session.play(descriptor, 0.4)
  const resource = session.player.state.resource
  resource.playbackDuration = 440
  const err = Error('decoder failed'); err.resource = resource; session.player.emit('error', err)
  assert.equal(errors, 1); assert.equal(ended, 0)
  assert.ok(Math.abs(session.position() - 0.84) < 0.001)
  await session.stop(); assert.equal(session.position(), 0)
})

test('session coordinator plus real synthetic FFmpeg/Opus audio auto-advance and transfer', { timeout: 10000 }, async t => {
  const { createSessionManager } = await import('./session.mjs')
  const voice = await import('@discordjs/voice')
  const config = await fixture(t)
  const { spawn } = await import('node:child_process')
  const children = []
  const audio = createAudioEngine({ ...config, voice, spawnProcess(...args) {
    const child = spawn(...args), record = { closed: false }
    children.push(record); child.once('close', () => { record.closed = true })
    return child
  } })
  const guildId = '123456789012345678', channelId = '223456789012345678', discordUserId = '323456789012345678'
  let disconnected = false, packets = 0, subscription
  const transport = {
    connect: async () => ({ subscribe(player) {
      subscription = player.subscribe({ state: { status: voice.VoiceConnectionStatus.Ready },
        prepareAudioPacket() { packets++ }, dispatchAudio() {}, setSpeaking() {}, onSubscriptionRemoved() {} })
    }, disconnect() { disconnected = true; subscription.unsubscribe() } }),
    checkAccess: async () => true,
    getState: () => ({ status: 'ready', guildName: 'Synthetic guild', channelName: 'Offline sink', memberCount: 1 })
  }
  const sessions = createSessionManager({ audio, voice: transport })
  config.defer(() => sessions.close())
  const track = { key: 'owned:tone', name: 'Test signal', artist: 'Synthetic', d: 2 }
  const result = await sessions.connect('owner', discordUserId, { guildId, channelId, queue: [track, track], currentIndex: 0,
    position: 1.5, playing: true, requestId: 'offline-connect' })
  assert.equal(result.currentIndex, 0); assert.equal(result.playing, true)
  const deadline = Date.now() + 4000
  let session = result
  while (session.currentIndex !== 1 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 25))
    session = await sessions.get('owner', discordUserId)
  }
  assert.equal(session.currentIndex, 1, 'natural end advanced to second authorized queue entry'); assert.ok(packets >= 20)
  assert.equal(session.playing, true)
  const op = (session, requestId, op, value) => sessions.command('owner', discordUserId, {
    sessionId: session.sessionId, expectedRevision: session.revision, requestId, op, value
  })
  session = await op(session, 'offline-pause', 'pause')
  assert.equal(session.status, 'paused')
  session = await op(session, 'offline-seek', 'seek', 1)
  assert.equal(session.status, 'paused'); assert.ok(session.position >= 1 && session.position < 1.1)
  session = await op(session, 'offline-resume', 'resume')
  const final = await sessions.transfer('owner', discordUserId, { sessionId: session.sessionId, expectedRevision: session.revision, requestId: 'offline-transfer' })
  assert.equal(final.reason, 'transfer'); assert.equal(final.wasPlaying, true)
  assert.equal(final.currentIndex, 1); assert.ok(final.position >= 1 && final.position < 1.2)
  assert.equal(final.queue.length, 2); assert.equal(disconnected, true)
  assert.ok(children.length >= 3, 'advance and seek spawn separate transcoders')
  assert.ok(children.every(child => child.closed), 'transfer awaits all FFmpeg handles, including replaced tracks')
  assert.equal(await sessions.get('owner', discordUserId), null)
})

test('cached synthetic WAV feeds the existing FFmpeg pipeline and remains seekable', async t => {
  const { createPreloader } = await import('./preload.mjs')
  const config = await fixture(t), voice = fakeVoice(), audio = createAudioEngine({ ...config, voice })
  const cache = await createPreloader({ audio }); config.defer(() => cache.close())
  const track = { key:'owned:tone', entryId:'next' }
  cache.schedule([track])
  let descriptor
  for (let i=0; i<200 && !descriptor; i++) { descriptor=await cache.get(track); if (!descriptor) await new Promise(r=>setTimeout(r,10)) }
  assert.ok(descriptor); assert.notEqual(descriptor.path, await realpath(join(config.mediaRoot,'tone.wav')))
  const session=await audio.createSession();config.defer(()=>session.close())
  cache.schedule([],track.entryId)
  await session.play(descriptor,0.25); await session.seek(1)
  assert.equal(session.position(),1)
})

test('Audius adapter uses official track identity and cached MP3 in Discord session', { timeout:10000 }, async t => {
  const { createSessionManager } = await import('./session.mjs')
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const config=await fixture(t), voice=fakeVoice(), mp3=join(config.base,'test.mp3')
  await promisify(execFile)('ffmpeg',['-v','error','-y','-i',join(config.mediaRoot,'tone.wav'),mp3])
  const bytes=await readFile(mp3), calls=[]
  const audio=createAudioEngine({...config,voice,downloadAudiusTrack:async (track,{path,signal,onProgress})=>{
    assert.match(track.key,/^au:/); assert.equal(signal.aborted,false);calls.push(track.key)
    await writeFile(path,bytes);onProgress(bytes.length,bytes.length)
  }})
  const transport={checkAccess:async()=>true,connect:async()=>({subscribe(){},disconnect(){}}),getState:()=>({status:'ready'})}
  const manager=createSessionManager({audio,voice:transport});config.defer(()=>manager.close())
  const guildId='123456789012345678',channelId='223456789012345678', user='323456789012345678'
  const state=await manager.connect('owner',user,{guildId,channelId,queue:[{key:'au:first',name:'first',d:2},{key:'au:second',name:'second',d:2}],playing:true,requestId:'audius'})
  assert.equal(state.track.key,'au:first');assert.ok(calls.includes('au:first'))
  for(let i=0;i<200 && !(await manager.get('owner',user)).preload.some(p=>p.key==='au:second'&&p.state==='ready');i++) await new Promise(r=>setTimeout(r,10))
  const before=await manager.get('owner',user);assert.ok(before.preload.some(p=>p.key==='au:second'&&p.state==='ready'))
  const next=await manager.command('owner',user,{sessionId:state.sessionId,requestId:'next-audius',expectedRevision:before.revision,op:'next'})
  assert.equal(next.track.key,'au:second');assert.equal(next.playing,true)
})

test('alternative matching verifies actual duration and reports Audius source', { timeout:10000 }, async t => {
  const {execFile}=await import('node:child_process'), {promisify}=await import('node:util')
  const config=await fixture(t), mp3=join(config.base,'long.mp3'), cachePath=join(config.base,'cache')
  await mkdir(cachePath)
  const cacheRoot=await realpath(cachePath)
  await promisify(execFile)('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=440:duration=35',mp3])
  const bytes=await readFile(mp3), track={key:'yt:abc',name:'Tone',artist:'Synthetic',d:35}
  let selected
  const searchAudius=async()=>({items:[{key:'au:example',name:'Synthetic - Tone',artist:'Synthetic',d:35}]})
  const audio=createAudioEngine({...config,searchAudius,downloadAudiusTrack:async(t,{path})=>{selected=t.key;await writeFile(path,bytes)}})
  const descriptor=await audio.copyToCache(track,{root:cacheRoot,path:join(cacheRoot,'1'),maxBytes:1e7})
  assert.equal(selected,'au:example');assert.equal(descriptor.key,track.key);assert.equal(descriptor.sourceLabel,'Audius · подобранная версия')
  const unknown=await audio.copyToCache({...track,d:0},{root:cacheRoot,path:join(cacheRoot,'unknown'),maxBytes:1e7})
  assert.ok(unknown.duration>34 && unknown.duration<36)
  const short=join(config.base,'short.mp3')
  await promisify(execFile)('ffmpeg',['-v','error','-y','-i',join(config.mediaRoot,'tone.wav'),short])
  const wrong=createAudioEngine({...config,searchAudius,downloadAudiusTrack:async(_,{path})=>{await writeFile(path,await readFile(short))}})
  await assert.rejects(wrong.copyToCache(track,{root:cacheRoot,path:join(cacheRoot,'2'),maxBytes:1e7}),{code:'SOURCE_UNAVAILABLE',message:'Найденная запись отличается по длительности.'})
})

test('approved SoundCloud-keyed local recording preserves truthful source label through temporary cache', async t => {
  const config=await fixture(t), key='sc:/fixture/approved', cache=join(config.base,'sc-cache')
  await mkdir(cache)
  await writeFile(config.manifestPath,JSON.stringify({tracks:{[key]:{file:'tone.wav',artist:'Fixture',name:'Approved original'}}}))
  const engine=createAudioEngine({...config,enableAudius:false})
  const original=await engine.prepare({key})
  assert.equal(original.sourceLabel,'SoundCloud · серверная запись')
  const cached=await engine.copyToCache({key},{root:await realpath(cache),path:join(await realpath(cache),'track'),maxBytes:1e6})
  assert.equal(cached.sourceLabel, original.sourceLabel)
  assert.equal(cached.key,key)
  await assert.rejects(engine.prepare({key:'sc:/fixture/unapproved'}),{code:'SOURCE_UNAVAILABLE'})
})
