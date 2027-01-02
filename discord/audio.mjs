import { execFile, spawn } from 'node:child_process'
import { readFile, realpath, stat, open, unlink } from 'node:fs/promises'
import { constants } from 'node:fs'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { downloadAudius } from './audius-source.mjs'
import { matchAudius, durationMatches } from './audius-match.mjs'

const exec = promisify(execFile)
const formats = new Map([['.wav', 'wav'], ['.mp3', 'mp3'], ['.flac', 'flac'], ['.ogg', 'ogg'], ['.opus', 'ogg'], ['.aac', 'aac']])
const MAX_BYTES = 256 * 1024 * 1024
const MAX_DURATION = 4 * 60 * 60
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const START_TIMEOUT = 8000
const STOP_TIMEOUT = 5000
const probeArgs = ['-v', 'error', '-protocol_whitelist', 'file,pipe']
const ffArgs = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe']

export class DiscordAudioError extends Error {
  constructor(code, message) { super(message); this.name = 'DiscordAudioError'; this.code = code; this.publicMessage = message }
}
const unavailable = () => new DiscordAudioError('SOURCE_UNAVAILABLE', 'Для этого трека не найден разрешённый серверный аудиоисточник.')
const invalidPosition = () => new DiscordAudioError('INVALID_POSITION', 'Недопустимая позиция воспроизведения.')
const failed = () => new DiscordAudioError('AUDIO_FAILED', 'Не удалось подготовить аудио для Discord.')
const cancelled = () => new DiscordAudioError('AUDIO_CANCELLED', 'Операция воспроизведения отменена.')

function checkPosition(value, duration) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value >= duration) throw invalidPosition()
  return value
}
function inside(root, target) {
  const rel = relative(root, target)
  return !!rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}
function stopChild(child) {
  child?.stdout?.destroy()
  if (child && child.exitCode === null && child.signalCode === null) {
    try { child.kill('SIGKILL') } catch {}
  }
}
function notify(callback, error) {
  try { Promise.resolve(callback?.(error)).catch(() => {}) } catch {}
}
function waitForBytes(child, signal) {
  return new Promise((resolvePromise, reject) => {
    const stream = child.stdout
    let settled = false
    const timer = setTimeout(() => finish(failed()), START_TIMEOUT)
    timer.unref?.()
    function finish(err) {
      if (settled) return
      settled = true; clearTimeout(timer)
      stream.removeListener('readable', readable); stream.removeListener('end', ended)
      stream.removeListener('error', ended); child.removeListener('error', ended)
      child.removeListener('exit', exited); signal.removeEventListener('abort', aborted)
      err ? reject(err) : resolvePromise()
    }
    function readable() { if (stream.readableLength >= 4) finish() }
    function ended() { if (stream.readableLength >= 4) finish(); else finish(failed()) }
    function exited(code) { if (code !== 0) finish(failed()) }
    function aborted() { finish(cancelled()) }
    stream.on('readable', readable); stream.once('end', ended); stream.once('error', ended)
    child.once('error', ended); child.once('exit', exited); signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) aborted(); else readable()
  })
}

/**
 * The server operator explicitly grants retransmission rights in a private
 * manifest: {"tracks":{"<existing ESLL track key>":{"file":"relative.wav"}}}.
 * No audio URL, provider endpoint, client file path or browser cache is used.
 * Only administrator-owned media/root and manifest should be writable on disk.
 */
export function createAudioEngine({ mediaRoot, manifestPath, ffmpegPath = 'ffmpeg', ffprobePath = 'ffprobe', voice, spawnProcess = spawn, enableAudius = true, matchAlternatives = true, downloadAudiusTrack = downloadAudius, searchAudius = async query => (await import('../catalog.mjs')).audius(query) } = {}) {
  const prepared = new WeakMap()
  let probes = 0
  let voicePromise
  async function getVoice() { return voice || (voicePromise ||= import('@discordjs/voice')) }

  async function prepare(track, positionSec = 0) {
    if (!mediaRoot || !manifestPath || !track || typeof track.key !== 'string' || !track.key || track.key.length > 300) throw unavailable()
    if (probes >= 4) throw new DiscordAudioError('AUDIO_BUSY', 'Подготовка аудио занята. Повторите попытку.')
    probes++
    try {
      const root = await realpath(mediaRoot)
      const inputStat = await stat(manifestPath)
      if (!inputStat.isFile() || inputStat.size > MAX_MANIFEST_BYTES) throw unavailable()
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
      const entries = manifest?.tracks
      const item = entries && Object.hasOwn(entries, track.key) && entries[track.key]
      if (!item || typeof item.file !== 'string' || !item.file || isAbsolute(item.file) || /[\0\r\n]/.test(item.file)) throw unavailable()
      const target = await realpath(resolve(root, item.file))
      const format = formats.get(extname(target).toLowerCase())
      if (!inside(root, target) || !format) throw unavailable()
      const file = await stat(target)
      if (!file.isFile() || !file.size || file.size > MAX_BYTES) throw unavailable()
      // Fixed demuxer avoids playlist/concat and network-capable input formats.
      const { stdout } = await exec(ffprobePath, [...probeArgs, '-f', format, '-select_streams', 'a:0', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', target], { timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 128 * 1024, windowsHide: true })
      const info = JSON.parse(stdout)
      const duration = Number(info?.format?.duration)
      if (!info.streams?.some(s => s.codec_type === 'audio') || !Number.isFinite(duration) || duration <= 0 || duration > MAX_DURATION) throw unavailable()
      checkPosition(positionSec, duration)
      const sourceLabel = /^sc:\/[\w-]+\/[\w-]+$/u.test(track.key) ? 'SoundCloud · серверная запись' : undefined
      const result = Object.freeze({ key: track.key, path: target, duration, format, ...(sourceLabel ? {sourceLabel} : {}) })
      prepared.set(result, { root, dev: file.dev, ino: file.ino, size: file.size, mtimeMs: file.mtimeMs })
      return result
    } catch (error) {
      if (error instanceof DiscordAudioError) throw error
      throw unavailable()
    } finally { probes-- }
  }

  // Adapters resolve a track to a server-approved descriptor; the cache owns
  // the destination. Never accept URLs or local paths from queue metadata.
  function canFetch(track) { return enableAudius && (/^au:[A-Za-z0-9_-]{1,80}$/.test(track?.key || '') || (matchAlternatives && !!track?.name && !!track?.artist && Number.isFinite(track?.d) && track.d >= 0)) }
  async function copyToCache(track, { root, path, signal, maxBytes, onProgress = () => {} }) {
    let source
    try { source = await prepare(track, 0) } catch (e) {
      if (e.code !== 'SOURCE_UNAVAILABLE' || !canFetch(track)) throw e
      const cacheRoot=await realpath(root)
      if (!inside(cacheRoot,path)) throw unavailable()
      try {
        let sourceTrack=track
        if (!/^au:[A-Za-z0-9_-]{1,80}$/.test(track.key)) {
          sourceTrack=await matchAudius(track, searchAudius)
          if (!sourceTrack) throw new DiscordAudioError('SOURCE_UNAVAILABLE','Не найдено однозначное совпадение в Audius.')
        }
        if (signal?.aborted) throw cancelled()
        await downloadAudiusTrack(sourceTrack,{path,signal,maxBytes,onProgress})
        if (signal?.aborted) throw cancelled()
        const target=await realpath(path), file=await stat(target)
        if (!inside(cacheRoot,target) || !file.isFile() || !file.size || file.size>maxBytes) throw unavailable()
        const {stdout}=await exec(ffprobePath,[...probeArgs,'-f','mp3','-select_streams','a:0','-show_entries','stream=codec_type:format=duration','-of','json',target],{timeout:5000,killSignal:'SIGKILL',maxBuffer:128*1024,windowsHide:true})
        const info=JSON.parse(stdout), duration=Number(info?.format?.duration)
        if (!info.streams?.some(s=>s.codec_type==='audio') || !Number.isFinite(duration) || duration<=0 || duration>MAX_DURATION) throw unavailable()
        if (sourceTrack.key!==track.key && (!durationMatches(track.d,duration) || !durationMatches(sourceTrack.d,duration))) throw new DiscordAudioError('SOURCE_UNAVAILABLE','Найденная запись отличается по длительности.')
        const result=Object.freeze({key:track.key,path:target,duration,format:'mp3',sourceLabel:sourceTrack.key===track.key?'Audius':'Audius · подобранная версия'})
        prepared.set(result,{root:cacheRoot,dev:file.dev,ino:file.ino,size:file.size,mtimeMs:file.mtimeMs})
        return result
      } catch (cause) { await unlink(path).catch(()=>{});if (cause?.code) throw cause;throw failed() }
    }
    const verified = prepared.get(source)
    const cacheRoot = await realpath(root)
    if (!inside(cacheRoot, path) || maxBytes < verified.size) throw new DiscordAudioError('CACHE_LIMIT', 'Превышен лимит временного кеша.')
    let input, output
    try {
      if (signal?.aborted) throw cancelled()
      input = await open(source.path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      const before = await input.stat()
      if (['dev','ino','size','mtimeMs'].some(k => verified[k] !== before[k])) throw unavailable()
      output = await open(path, 'wx', 0o600)
      const buffer = Buffer.allocUnsafe(128 * 1024)
      let offset = 0
      while (offset < before.size) {
        if (signal?.aborted) throw cancelled()
        const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length,before.size-offset), offset)
        if (!bytesRead) throw failed()
        let written=0
        while (written < bytesRead) { const part=await output.write(buffer,written,bytesRead-written,offset+written); if (!part.bytesWritten) throw failed(); written+=part.bytesWritten }
        offset+=bytesRead; onProgress(offset,before.size)
      }
      const after=await input.stat()
      if (['dev','ino','size','mtimeMs'].some(k => verified[k] !== after[k])) throw unavailable()
      await output.close(); output=null
      const target=await realpath(path), file=await stat(target)
      if (!inside(cacheRoot,target) || file.size!==before.size) throw failed()
      const result=Object.freeze({ key:source.key, path:target, duration:source.duration, format:source.format, ...(source.sourceLabel ? {sourceLabel:source.sourceLabel} : {}) })
      prepared.set(result,{root:cacheRoot, dev:file.dev, ino:file.ino, size:file.size, mtimeMs:file.mtimeMs})
      return result
    } catch (err) {
      await output?.close().catch(() => {}); output=null
      await unlink(path).catch(() => {})
      throw err
    } finally { await input?.close().catch(() => {}); await output?.close().catch(() => {}) }
  }

  async function createSession({ onEnded, onError } = {}) {
    const v = await getVoice()
    const player = v.createAudioPlayer({ behaviors: { noSubscriber: v.NoSubscriberBehavior.Pause } })
    let current = null, pending = null, closed = false, volume = 0.5, operation = 0, lastPosition = 0, pauseRequested = false, closePromise
    // Keep every spawned child here until the actual close event, not merely
    // until kill() is called: on Windows an open media handle may persist.
    const children = new Set()
    function trackChild(child) {
      const record = { child, done: null }
      record.done = new Promise(resolve => child.once('close', () => { children.delete(record); resolve() }))
      children.add(record)
      return record
    }
    async function waitClosed(records) {
      if (!records.length) return
      let timer
      try {
        await Promise.race([
          Promise.all(records.map(record => record.done)),
          new Promise((_, reject) => { timer = setTimeout(() => reject(failed()), STOP_TIMEOUT) })
        ])
      } catch (error) {
        for (const record of records) if (children.has(record)) stopChild(record.child)
        throw error
      } finally { clearTimeout(timer) }
    }
    function dispose(entry) {
      if (!entry) return
      entry.controller.abort()
      stopChild(entry.child)
    }
    function measured(entry) {
      return Math.min(entry.descriptor.duration, entry.offset + (entry.resource?.playbackDuration || 0) / 1000)
    }
    function failEntry(entry) {
      if (current !== entry || !entry.active || entry.finished) return
      entry.finished = true
      lastPosition = measured(entry)
      current = null
      dispose(entry)
      player.stop(true)
      notify(onError, failed())
    }
    const stateChanged = (oldState, newState) => {
      const entry = current
      if (entry?.active && pauseRequested && newState.status === v.AudioPlayerStatus.Playing && oldState.status === v.AudioPlayerStatus.AutoPaused) player.pause()
      if (!entry || !entry.active || entry.finished || newState.status !== v.AudioPlayerStatus.Idle || oldState.resource !== entry.resource) return
      // A replacement may be prebuffering while this resource naturally ends.
      // Defer natural-end notification until replacement succeeds or fails.
      if (pending) { entry.endedDuringReplacement = true; return }
      lastPosition = entry.descriptor.duration
      current = null; entry.finished = true; dispose(entry); notify(onEnded)
    }
    const playerError = error => {
      if (current && error.resource === current.resource) failEntry(current)
    }
    player.on('stateChange', stateChanged)
    player.on('error', playerError)

    async function play(descriptor, positionSec = 0) {
      if (closed) throw cancelled()
      if (!prepared.has(descriptor)) throw unavailable()
      checkPosition(positionSec, descriptor.duration)
      const ticket = ++operation
      // Revalidate the canonical file immediately before spawn; don't follow a
      // symlink substituted since the probe. Media dir is server-admin-owned.
      const verified = prepared.get(descriptor)
      const root = await realpath(verified.root).catch(() => '')
      const path = await realpath(descriptor.path).catch(() => '')
      const file = path && await stat(path).catch(() => null)
      if (closed || ticket !== operation) throw cancelled()
      if (!root || path !== descriptor.path || !inside(root, path) || !file?.isFile() || ['dev','ino','size','mtimeMs'].some(k => verified[k] !== file[k])) throw unavailable()
      if (pending) dispose(pending)
      const entry = { descriptor, offset: positionSec, controller: new AbortController(), child: null, resource: null, active: false, finished: false }
      pending = entry
      try {
        entry.child = spawnProcess(ffmpegPath, [...ffArgs, '-ss', String(positionSec), '-threads', '1', '-f', descriptor.format, '-i', path, '-map', '0:a:0', '-vn', '-sn', '-dn', '-threads', '1', '-filter_threads', '1', '-t', String(descriptor.duration - positionSec), '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
        entry.childRecord = trackChild(entry.child)
        // Never leak filenames or ffmpeg diagnostics (possibly private metadata).
        entry.child.on('error', () => failEntry(entry))
        entry.child.stdout.on('error', () => failEntry(entry))
        entry.child.on('exit', code => { if (code !== 0) failEntry(entry) })
        await waitForBytes(entry.child, entry.controller.signal)
        if (closed || ticket !== operation || pending !== entry || entry.controller.signal.aborted) throw cancelled()
        entry.resource = v.createAudioResource(entry.child.stdout, { inputType: v.StreamType.Raw, inlineVolume: true })
        entry.resource.volume?.setVolume(volume)
        // Keep the old track until the replacement has yielded valid PCM.
        const previous = current
        current = entry
        dispose(previous)
        pauseRequested = false
        lastPosition = positionSec
        player.play(entry.resource)
        // Subscription is already established by the voice connection manager.
        await v.entersState(player, v.AudioPlayerStatus.Playing, START_TIMEOUT)
        if (closed || ticket !== operation || pending !== entry || entry.controller.signal.aborted || current !== entry) throw cancelled()
        if (player.state.status !== v.AudioPlayerStatus.Playing || player.state.resource !== entry.resource || (entry.child.exitCode !== null && entry.child.exitCode !== 0)) throw failed()
        pending = null; entry.active = true
        return descriptor.duration
      } catch (err) {
        if (pending === entry) pending = null
        if (current === entry) { current = null; player.stop(true) }
        dispose(entry)
        if (entry.childRecord) await waitClosed([entry.childRecord]).catch(() => {})
        if (!pending && current?.endedDuringReplacement) {
          const ended = current; lastPosition = ended.descriptor.duration; current = null; ended.finished = true; dispose(ended); notify(onEnded)
        }
        throw err instanceof DiscordAudioError ? err : failed()
      }
    }
    function pause() {
      if (!current) return false
      if (player.state.status === v.AudioPlayerStatus.AutoPaused) { pauseRequested = true; return true }
      if (player.state.status === v.AudioPlayerStatus.Paused) return true
      const ok = player.pause(); if (ok) pauseRequested = true
      return ok
    }
    function resume() {
      if (!current) return false
      if (player.state.status === v.AudioPlayerStatus.AutoPaused || player.state.status === v.AudioPlayerStatus.Playing) { pauseRequested = false; return true }
      const ok = player.unpause(); if (ok) pauseRequested = false
      return ok
    }
    function position() { return current ? measured(current) : lastPosition }
    async function seek(positionSec) {
      if (!current) throw unavailable()
      const wasPaused = pauseRequested || player.state.status === v.AudioPlayerStatus.Paused
      await play(current.descriptor, positionSec)
      if (wasPaused) pause()
      return position()
    }
    function stop() {
      operation++
      const old = current, next = pending
      current = null; pending = null; lastPosition = 0; pauseRequested = false
      dispose(old); if (next !== old) dispose(next)
      player.stop(true)
      return waitClosed([...children])
    }
    function setVolume(value) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new DiscordAudioError('INVALID_VOLUME', 'Недопустимая громкость.')
      volume = value; current?.resource?.volume?.setVolume(volume)
    }
    function close() {
      if (closePromise) return closePromise
      closed = true; closePromise = stop()
      player.removeListener('stateChange', stateChanged)
      // Keep the error listener for asynchronous disposal errors on old resources.
      return closePromise
    }
    return { player, play, pause, resume, seek, stop, setVolume, position, close }
  }
  return { prepare, copyToCache, canFetch, createSession }
}
