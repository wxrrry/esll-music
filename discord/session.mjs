import { createPreloader } from './preload.mjs'
import { createHash, randomUUID } from 'node:crypto'

const ID = /^\d{17,20}$/
const KEY = /^[A-Za-z0-9_-]{1,24}:[^\s<>"\\\x00-\x1f]{1,160}$/u
const REQUEST = /^[A-Za-z0-9_-]{1,128}$/
const OPS = new Set(['play', 'pause', 'resume', 'seek', 'next', 'previous', 'volume', 'repeat', 'shuffle', 'enqueue', 'remove', 'move', 'disconnect', 'move-channel'])
const repeatModes = new Set(['off', 'one', 'all'])
const bounded = (n, low, high) => Math.min(high, Math.max(low, n))
const text = (value, limit) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').slice(0, limit) : ''
const error = (status, code, message) => Object.assign(new Error(message), { status, code })
const bad = (message) => error(400, 'INVALID_REQUEST', message)
const conflict = (message) => error(409, 'SESSION_CONFLICT', message)
const denied = () => error(403, 'FORBIDDEN', 'Нет прав управления Discord-сессией')
const absent = () => error(404, 'SESSION_NOT_FOUND', 'Discord-сессия не найдена')
function number(n, low, high, field) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < low || n > high) throw bad('Некорректное поле: ' + field)
  return n
}
function index(n, len) {
  if (!Number.isInteger(n) || n < 0 || n >= len) throw bad('Некорректный индекс очереди')
  return n
}
function discordId(value) {
  if (typeof value !== 'string' || !ID.test(value)) throw bad('Некорректный Discord ID')
  return value
}
function actorFor(userId, discordUserId) {
  if (typeof userId !== 'string' || !userId || userId.length > 200) throw error(401, 'AUTH_REQUIRED', 'Требуется вход через ESLL ID')
  return { userId, discordUserId: discordId(discordUserId) }
}
function coverUrl(value) {
  if (typeof value !== 'string' || value.length > 512) return ''
  try {
    const u = new URL(value)
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : ''
  } catch { return '' }
}
export function normalizeSessionTrack(track) {
  if (!track || typeof track.key !== 'string' || !KEY.test(track.key)) throw bad('Некорректный идентификатор трека')
  const name = text(track.name ?? track.title, 160)
  if (!name) throw bad('Нет названия трека')
  const d = number(track.d ?? track.duration ?? 0, 0, 86400, 'duration')
  return { key: track.key, name, artist: text(track.artist, 160), d, cover: coverUrl(track.cover), entryId: randomUUID() }
}

function signature(value) {
  if (Array.isArray(value)) return '[' + value.map(signature).join(',') + ']'
  if (value !== null && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + signature(value[k])).join(',') + '}'
  return JSON.stringify(value)
}

/** The server is the sole owner of playback and role decisions. No relay messages or remote stream URLs are trusted. */
export function createSessionManager({ voice, audio, jam = null, maxSessions = 10, maxQueue = 200, defaultVolume = 0.5,
  now = () => Date.now(), random = Math.random, onChange = null } = {}) {
  if (!voice || !audio) throw new TypeError('Voice and audio managers are required')
  maxSessions = Math.floor(number(maxSessions, 1, 1000, 'maxSessions'))
  maxQueue = Math.floor(number(maxQueue, 1, 1000, 'maxQueue'))
  defaultVolume = number(defaultVolume, 0, 1, 'defaultVolume')
  const sessions = new Map(), userGuild = new Map(), serial = new Map(), requests = new Map(), listeners = new Map(), joiningUsers = new Set()
  let closed = false
  function guardOpen() { if (closed) throw error(503, 'DISCORD_DISABLED', 'Discord Connect остановлен') }
  function serialized(guildId, task) {
    const result = (serial.get(guildId) || Promise.resolve()).then(task)
    const tail = result.then(() => {}, () => {})
    serial.set(guildId, tail)
    return result.finally(() => { if (serial.get(guildId) === tail) serial.delete(guildId) })
  }
  function once(actor, type, body, task) {
    const requestId = body?.requestId
    if (typeof requestId !== 'string' || !REQUEST.test(requestId)) throw bad('Требуется уникальный requestId')
    const key = JSON.stringify([actor.userId, actor.discordUserId, requestId])
    const stamp = type + ':' + createHash('sha256').update(signature(body)).digest('hex')
    const old = requests.get(key)
    if (old) {
      if (old.stamp !== stamp) throw conflict('requestId уже использован для другой команды')
      if (!old.promise) throw conflict('Ответ на повторную команду устарел. Обновите состояние.')
      return old.promise
    }
    const t = now()
    for (const [k,v] of requests) if (v.done && t - v.at > 5 * 60 * 1000) requests.delete(k)
    if (requests.size >= 4096) throw error(503, 'BUSY', 'Слишком много запросов')
    // Keep tombstones for the idempotency window, but bound cached snapshots.
    const completed = [...requests.values()].filter(v => v.done && v.promise)
    if (completed.length >= 256) completed.slice(0, completed.length - 255).forEach(v => { v.promise = null })
    const item = { stamp, at: t, done: false }
    item.promise = Promise.resolve().then(task).finally(() => { item.done = true; item.at = now() })
    requests.set(key, item)
    return item.promise
  }
  function queueFrom(raw) {
    if (!Array.isArray(raw) || !raw.length || raw.length > maxQueue) throw bad('Некорректная длина очереди')
    return raw.map(normalizeSessionTrack)
  }
  function position(s) {
    const measured = s.started ? s.engine?.position() : s.position
    const n = Number.isFinite(measured) ? measured : s.position
    return bounded(n || 0, 0, s.duration || 86400)
  }
  function plain(s) {
    const live = voice.getState?.(s.guildId) || {}
    const track = s.queue[s.currentIndex] || null
    const reconnecting = s.status === 'playing' && live.status && live.status !== 'ready'
    return {
      sessionId: s.sessionId, guildId: s.guildId, channelId: s.channelId,
      guildName: text(live.guildName || s.guildName, 100), channelName: text(live.channelName || s.channelName, 100),
      memberCount: Number(live.memberCount) || 0,
      ownerId: s.ownerId, ownerDiscordId: s.ownerDiscordId,
      status: reconnecting ? 'reconnecting' : s.status,
      playing: s.status === 'playing' && !reconnecting, position: position(s), sampledAt: now(), duration: s.duration,
      track: track ? { ...track, d: s.duration || track.d } : null,
      queue: s.queue.map(t => ({ ...t })), currentIndex: s.currentIndex,
      volume: s.volume, repeat: s.repeat, shuffle: s.shuffle,
      ...(s.prepared?.sourceLabel ? { audioSource: s.prepared.sourceLabel } : {}),
      revision: s.revision, trackGeneration: s.trackGeneration,
      ...(s.preloader ? { buffering: !!s.buffering, preload: s.preloader.snapshot() } : {}),
      ...(s.error ? { error: s.error } : {}),
      ...(s.history.length ? { history: s.history.map(t => ({ ...t })) } : {}),
    }
  }
  function isOwner(s, actor) { return s.ownerId === actor.userId && s.ownerDiscordId === actor.discordUserId }
  function snapshot(s, actor) {
    const out = plain(s)
    out.permissions = { owner: isOwner(s, actor), control: isOwner(s, actor) }
    const state = jam?.snapshot?.(out, actor)
    if (state) {
      out.jam = state
      out.permissions.control ||= state.canControl === true
    }
    delete out.ownerDiscordId
    return out
  }
  function notifyState(s, syncExternal = false) {
    if (sessions.get(s.guildId) !== s || s.status === 'connecting' || s.status === 'disconnected') return
    const actor = { userId: s.ownerId, discordUserId: s.ownerDiscordId }
    const state = snapshot(s, actor)
    if (syncExternal) { try { onChange?.(state,s.ownerDiscordId) } catch {} }
    for (const listener of listeners.get(s.ownerId) || []) {
      try { listener(state) } catch {}
    }
  }
  function changed(s) { s.revision++; notifyState(s, true) }
  function reconcilePreload(s) {
    if (!s.preloader) return
    const tail=s.queue.slice(s.currentIndex + 1)
    if (s.repeat === 'all') tail.push(...s.queue.slice(0,s.currentIndex))
    s.preloader.schedule(tail.slice(0,3), s.queue[s.currentIndex]?.entryId)
  }
  async function checkVoice(s, actor) {
    if (typeof voice.checkAccess === 'function') {
      const allowed = await voice.checkAccess({ guildId: s.guildId, channelId: s.channelId, discordUserId: actor.discordUserId })
      if (allowed === false) throw denied()
    } else if (typeof s.connection?.checkAccess === 'function') {
      if (await s.connection.checkAccess(actor.discordUserId) === false) throw denied()
    } else throw denied()
  }
  async function sessionFor(actor, sessionId, op) {
    let s
    if (sessionId) {
      if (typeof sessionId !== 'string' || sessionId.length > 100) throw bad('Некорректная сессия')
      s = [...sessions.values()].find(x => x.sessionId === sessionId)
    } else {
      const byUser = userGuild.get(actor.userId)
      s = byUser ? sessions.get(byUser) : null
      if (!s && jam?.sessionFor) {
        const joined = await jam.sessionFor(actor.userId)
        if (joined) s = [...sessions.values()].find(x => x.sessionId === joined)
      }
    }
    if (!s || s.status === 'connecting' || s.status === 'disconnected') throw absent()
    if (!isOwner(s, actor) && !await jam?.authorize?.(plain(s), actor, op)) throw denied()
    return s
  }
  function verifyRevision(s, payload) {
    if (!Number.isInteger(payload.expectedRevision)) throw bad('Требуется expectedRevision')
    if (payload.expectedRevision !== s.revision) throw error(409, 'STALE_REVISION', 'Сессия изменилась. Обновите состояние и повторите команду.')
  }
  function chooseRepeat(value) {
    if (!repeatModes.has(value)) throw bad('Некорректный режим повтора')
    return value
  }
  function rememberPlayed(s, track) {
    if (track) {
      s.history.push({ ...track, playedAt: now() })
      if (s.history.length > 200) s.history.shift()
    }
  }
  async function prepare(track, at, s = null) {
    let descriptor
    try { descriptor = await audio.prepare(track, at) }
    catch (e) {
      if (e?.code !== 'SOURCE_UNAVAILABLE' || !s?.preloader || !audio.canFetch?.(track)) throw e
      descriptor = await s.preloader.ensure(track)
    }
    const duration = Number(descriptor?.duration)
    if (!descriptor || !Number.isFinite(duration) || duration <= 0 || duration > 86400) throw error(422, 'SOURCE_UNAVAILABLE', 'Недоступный аудиоисточник')
    if (at >= duration) throw error(422, 'INVALID_POSITION', 'Позиция вне длительности записи')
    return { descriptor, duration }
  }
  async function setTrack(s, queue, currentIndex, at, playing, prepared = null, record = true) {
    const track = queue[currentIndex]
    let ready = prepared
    if (!ready && s.preloader) {
      const descriptor = await s.preloader.get(track)
      if (descriptor && at < descriptor.duration) ready = { descriptor, duration:descriptor.duration }
    }
    if (!ready) {
      s.buffering = true; notifyState(s)
      try { ready = await prepare(track, at, s) } finally { s.buffering = false; notifyState(s) }
    }
    const previous = { descriptor: s.prepared, position: position(s), status: s.status, started: s.started }
    const generation = s.trackGeneration
    s.trackGeneration++
    try {
      if (playing) {
        await s.engine.play(ready.descriptor, at)
        s.started = true
      } else {
        await s.engine.stop()
        s.started = false
      }
    } catch (cause) {
      try {
        if (previous.started && previous.descriptor) {
          await s.engine.play(previous.descriptor, previous.position)
          if (previous.status !== 'playing') await s.engine.pause()
          s.started = true
        } else {
          await s.engine.stop()
          s.started = false
        }
      } catch {
        s.position = previous.position
        s.started = false
        s.status = 'error'
        s.error = 'Не удалось восстановить аудиопоток'
        s.trackGeneration = generation + 2
        changed(s)
      }
      s.trackGeneration = generation + 2
      throw cause
    }
    if (record) rememberPlayed(s, s.queue[s.currentIndex])
    s.queue = queue
    s.currentIndex = currentIndex
    s.position = at
    s.prepared = ready.descriptor
    s.duration = ready.duration
    s.queue[s.currentIndex] = { ...s.queue[s.currentIndex], d: ready.duration }
    s.status = playing ? 'playing' : 'paused'
    s.trackGeneration = generation + 2
    s.error = ''
    reconcilePreload(s)
  }
  function shuffleTail(s) {
    for (let i = s.queue.length - 1; i > s.currentIndex + 1; i--) {
      const j = s.currentIndex + 1 + Math.floor(random() * (i - s.currentIndex))
      ;[s.queue[i], s.queue[j]] = [s.queue[j], s.queue[i]]
    }
  }
  function canonicalize(s) { s.originalOrder = s.queue.map(t => t.entryId) }
  async function advance(s, dir, automatic = false) {
    const len = s.queue.length
    const first = s.currentIndex
    if (!len) return
    const candidates = []
    if (automatic && s.repeat === 'one') candidates.push(first)
    else {
      for (let j = 1; j <= len; j++) {
        const target = first + dir * j
        if ((target < 0 || target >= len) && s.repeat !== 'all') break
        const k = (target % len + len) % len
        if (!candidates.includes(k)) candidates.push(k)
      }
    }
    const shouldPlay = automatic || s.status === 'playing'
    let failed = false
    for (const i of candidates) {
      try {
        await setTrack(s, s.queue, i, 0, shouldPlay)
        return
      } catch (e) {
        failed = true
        if (!['SOURCE_UNAVAILABLE', 'INVALID_POSITION'].includes(e?.code)) {
          if (!automatic) throw e
          break
        }
        if (s.repeat === 'one' && automatic) break
      }
    }
    if (!automatic && !candidates.length && dir < 0) {
      if (s.started) await s.engine.seek(0)
      s.position = 0
      return
    }
    if (!automatic && failed) throw error(422, 'SOURCE_UNAVAILABLE', 'Следующие записи недоступны для Discord')
    const oldPosition = position(s)
    await s.engine.stop()
    s.started = false
    s.position = automatic ? s.duration : oldPosition
    s.status = failed ? 'error' : 'ended'
    s.error = failed ? 'Следующие записи недоступны для Discord' : ''
    s.trackGeneration++
  }
  async function runEnded(s, generation) {
    if (sessions.get(s.guildId) !== s || generation !== s.trackGeneration || s.status !== 'playing') return
    s.started = false
    s.position = s.duration
    await advance(s, 1, true)
    changed(s)
  }
  async function runError(s, generation) {
    if (sessions.get(s.guildId) !== s || generation !== s.trackGeneration || !s.started || s.status === 'disconnected') return
    s.position = position(s)
    try { await s.engine.stop() } catch {}
    s.started = false
    s.status = 'error'
    s.error = 'Ошибка аудиопотока Discord. Повторите запуск или выберите другой трек.'
    s.trackGeneration++
    changed(s)
  }
  async function terminate(s, reason, disconnectVoice = true) {
    if (sessions.get(s.guildId) !== s) return null
    const previous = plain(s)
    const wasPlaying = s.status === 'playing'
    sessions.delete(s.guildId)
    if (userGuild.get(s.ownerId) === s.guildId) userGuild.delete(s.ownerId)
    s.status = 'disconnected'
    s.started = false
    s.position = previous.position
    s.error = ''
    s.revision++
    const final = { ...plain(s), wasPlaying, reason }
    delete final.ownerDiscordId
    try { await s.engine?.close() } catch {}
    try { await s.preloader?.close() } catch {}
    if (disconnectVoice && s.connection) {
      try {
        if (s.connection?.disconnect) await s.connection.disconnect()
        else if (s.connection?.destroy) await s.connection.destroy()
        else await voice.disconnect?.(s.guildId)
      } catch {}
    }
    try { await jam?.close?.(s.sessionId) } catch {}
    try { onChange?.(final,s.ownerDiscordId) } catch {}
    for (const listener of listeners.get(s.ownerId) || []) { try { listener(final) } catch {} }
    return final
  }
  async function connect(userId, discordUserId, payload, prefs = {}) {
    guardOpen()
    const actor = actorFor(userId, discordUserId)
    const guildId = discordId(payload?.guildId), channelId = discordId(payload?.channelId)
    return once(actor, 'connect', payload, async () => {
      guardOpen()
      if (joiningUsers.has(actor.userId) || userGuild.has(actor.userId) && userGuild.get(actor.userId) !== guildId) throw conflict('У вас уже есть активная Discord-сессия')
      if (jam?.sessionFor && await jam.sessionFor(actor.userId)) throw conflict('Сначала выйдите из другой Discord Jam')
      // Recheck after the asynchronous policy lookup, before reserving this user.
      if (joiningUsers.has(actor.userId) || userGuild.has(actor.userId) && userGuild.get(actor.userId) !== guildId) throw conflict('У вас уже есть активная Discord-сессия')
      userGuild.set(actor.userId, guildId)
      return serialized(guildId, async () => {
        let s
        try {
          guardOpen()
          if (sessions.has(guildId)) throw conflict('Этот сервер уже занят другой сессией')
          if (sessions.size >= maxSessions) throw error(503, 'SESSION_LIMIT', 'Достигнут лимит Discord-сессий')
          const queue = queueFrom(payload.queue), currentIndex = index(payload.currentIndex ?? 0, queue.length)
          const positionSec = number(payload.position ?? 0, 0, 86400, 'position')
          const playing = payload.playing === true
          if (payload.playing !== undefined && typeof payload.playing !== 'boolean') throw bad('Некорректный режим воспроизведения')
          const repeat = chooseRepeat(payload.repeat ?? 'off')
          const volume = number(payload.volume ?? prefs.defaultVolume ?? defaultVolume, 0, 1, 'volume')
          if (payload.shuffle !== undefined && typeof payload.shuffle !== 'boolean') throw bad('Некорректный shuffle')
          if (payload.jamCode !== undefined && (!jam?.command || typeof payload.jamCode !== 'string' || !/^[A-Z0-9]{6}$/.test(payload.jamCode))) throw bad('Невозможно создать Discord Jam')
          s = { sessionId: randomUUID(), guildId, channelId, ownerId: actor.userId, ownerDiscordId: actor.discordUserId,
            queue, currentIndex, status: 'connecting', volume, repeat, shuffle: payload.shuffle === true,
            position: positionSec, duration: 0, started: false, trackGeneration: 0, revision: 0, history: [], error: '', idlePolicy: typeof prefs.idleTimeout==='number'?{idleTimeout:prefs.idleTimeout,autoLeave:prefs.autoLeave!==false}:undefined }
          canonicalize(s)
          sessions.set(guildId, s)
          if (typeof audio.copyToCache === 'function') s.preloader = await createPreloader({ audio, onChange: () => notifyState(s) })
          const ready = await prepare(queue[currentIndex], positionSec, s)
          s.connection = await voice.connect({ guildId, channelId, discordUserId: actor.discordUserId, ...(s.idlePolicy?{idlePolicy:s.idlePolicy}:{}) })
          s.engine = await audio.createSession({
            onEnded: () => { const generation = s.trackGeneration; serialized(guildId, () => runEnded(s, generation)).catch(() => {}) },
            onError: () => { const generation = s.trackGeneration; serialized(guildId, () => runError(s, generation)).catch(() => {}) }
          })
          await s.connection.subscribe(s.engine.player)
          await s.engine.setVolume(volume)
          await setTrack(s, queue, currentIndex, positionSec, playing, ready, false)
          if (payload.jamCode !== undefined) {
            const result = await jam.command(plain(s), actor, 'jam:bind', {code: payload.jamCode})
            if (!result?.accepted) throw denied()
          }
          reconcilePreload(s)
          changed(s)
          return snapshot(s, actor)
        } catch (e) {
          if (s && sessions.get(guildId) === s) await terminate(s, 'connect_failed')
          else if (sessions.get(guildId)?.ownerId !== actor.userId && userGuild.get(actor.userId) === guildId) userGuild.delete(actor.userId)
          throw e
        }
      })
    })
  }
  async function execute(s, op, value, actor) {
    switch (op) {
      case 'play': {
        if (value && typeof value === 'object' && Array.isArray(value.queue)) {
          const queue = queueFrom(value.queue)
          const i = index(value.currentIndex ?? 0, queue.length)
          const repeat = value.repeat === undefined ? s.repeat : chooseRepeat(value.repeat)
          if (value.shuffle !== undefined && typeof value.shuffle !== 'boolean') throw bad('Некорректный shuffle')
          if (value.playing !== undefined && typeof value.playing !== 'boolean') throw bad('Некорректный режим воспроизведения')
          await setTrack(s, queue, i, number(value.position ?? 0, 0, 86400, 'position'), value.playing !== false)
          s.repeat = repeat
          s.shuffle = value.shuffle ?? s.shuffle
          canonicalize(s)
        } else {
          const i = typeof value === 'number' ? value : value?.index ?? s.queue.findIndex(t => t.key === (typeof value === 'string' ? value : value?.key))
          await setTrack(s, s.queue, index(i, s.queue.length), 0, true)
        }
        break
      }
      case 'pause':
        if (s.status === 'playing') {
          s.position = position(s)
          if (await s.engine.pause() === false) throw conflict('Не удалось приостановить воспроизведение')
          s.status = 'paused'
        }
        break
      case 'resume':
        if (s.status !== 'playing') {
          if (s.started && s.status === 'paused') {
            if (await s.engine.resume() === false) throw conflict('Не удалось продолжить воспроизведение')
            s.status = 'playing'
          } else {
            const at = s.status === 'ended' ? 0 : bounded(s.position, 0, Math.max(0, s.duration - 0.01))
            const prepared = s.prepared ? { descriptor: s.prepared, duration: s.duration } : null
            await setTrack(s, s.queue, s.currentIndex, at, true, prepared, false)
          }
          s.error = ''
        }
        break
      case 'seek': {
        const at = number(typeof value === 'object' ? value.position : value, 0, s.duration, 'position')
        if (at >= s.duration) throw bad('Позиция вне длительности трека')
        if (s.started) await s.engine.seek(at)
        s.position = at
        s.trackGeneration++
        break
      }
      case 'next': await advance(s, 1); break
      case 'previous': await advance(s, -1); break
      case 'volume': {
        const v = number(typeof value === 'object' ? value.volume : value, 0, 1, 'volume')
        await s.engine.setVolume(v)
        s.volume = v
        break
      }
      case 'repeat': s.repeat = chooseRepeat(typeof value === 'object' ? value.repeat : value); break
      case 'shuffle': {
        const v = typeof value === 'object' ? value.shuffle : value
        if (typeof v !== 'boolean') throw bad('Некорректный shuffle')
        if (v && !s.shuffle) { canonicalize(s); shuffleTail(s) }
        if (!v && s.shuffle) {
          const order = new Map(s.originalOrder.map((id, i) => [id, i]))
          const tail = s.queue.slice(s.currentIndex + 1).sort((a,b) => (order.get(a.entryId) ?? maxQueue) - (order.get(b.entryId) ?? maxQueue))
          s.queue.splice(s.currentIndex + 1, tail.length, ...tail)
        }
        s.shuffle = v
        break
      }
      case 'enqueue': {
        const track = normalizeSessionTrack(value?.track ?? value)
        if (s.queue.length >= maxQueue) throw bad('Очередь заполнена')
        if (!audio.canFetch?.(track)) await prepare(track, 0)
        const target = value?.next === true ? s.currentIndex + 1 : s.queue.length
        s.queue.splice(target, 0, track)
        s.originalOrder.push(track.entryId)
        break
      }
      case 'remove': {
        const i = typeof value === 'number' ? value : value?.index ?? s.queue.findIndex(t => t.entryId === value?.entryId || t.key === value?.key)
        index(i, s.queue.length)
        if (i === s.currentIndex) throw bad('Нельзя удалить текущий трек')
        const [removed] = s.queue.splice(i, 1)
        if (i < s.currentIndex) s.currentIndex--
        s.originalOrder = s.originalOrder.filter(id => id !== removed.entryId)
        break
      }
      case 'move': {
        const from = index(value?.from, s.queue.length), to = index(value?.to, s.queue.length)
        if (from <= s.currentIndex || to <= s.currentIndex) throw bad('Можно перемещать только предстоящие треки')
        const [item] = s.queue.splice(from, 1)
        s.queue.splice(to, 0, item)
        canonicalize(s)
        break
      }
      case 'move-channel': {
        const channelId = discordId(value?.channelId ?? value)
        if (channelId === s.channelId) break
        // Voice manager owns the single per-guild connection and its move semantics.
        const connection = await voice.connect({ guildId: s.guildId, channelId, discordUserId: actor.discordUserId, ...(s.idlePolicy?{idlePolicy:s.idlePolicy}:{}) })
        s.connection = connection
        s.channelId = channelId
        try { await connection.subscribe(s.engine.player) }
        catch (cause) {
          await terminate(s, 'move_failed')
          throw cause
        }
        break
      }
      default: throw bad('Неизвестная команда')
    }
  }
  async function command(userId, discordUserId, payload) {
    guardOpen()
    const actor = actorFor(userId, discordUserId)
    const op = payload?.op
    if (!OPS.has(op) && !(typeof op === 'string' && /^jam:[a-z-]{1,20}$/.test(op))) throw bad('Неизвестная команда')
    return once(actor, 'command', payload, async () => {
      guardOpen()
      const joining = op === 'jam:join'
      if (joining) {
        if (joiningUsers.has(actor.userId) || userGuild.has(actor.userId)) throw conflict('У вас уже есть активная Discord-сессия')
        joiningUsers.add(actor.userId)
      }
      try {
        const s = await sessionFor(actor, payload.sessionId, op)
        return await serialized(s.guildId, async () => {
          if (sessions.get(s.guildId) !== s) throw absent()
          if (!isOwner(s, actor) && !await jam?.authorize?.(plain(s), actor, op)) throw denied()
          verifyRevision(s, payload)
          if (op === 'disconnect') {
            if (!isOwner(s, actor)) throw denied()
            return terminate(s, 'requested')
          }
          // Moving an owned session validates the new destination in voice.connect.
          if (!['move-channel','jam:leave'].includes(op)) await checkVoice(s, actor)
          if (op === 'jam:join' && userGuild.has(actor.userId) && userGuild.get(actor.userId) !== s.guildId) throw conflict('У вас уже есть собственная Discord-сессия')
          if (op.startsWith('jam:')) {
            if (!jam?.command) throw error(501, 'JAM_UNAVAILABLE', 'Discord Jam недоступен')
            const result = await jam.command(plain(s), actor, op, payload.value ?? {})
            if (!result?.accepted) throw denied()
            if (result.action) {
              if (!['next','enqueue'].includes(result.action.op)) throw denied()
              await execute(s, result.action.op, result.action.value, actor)
            }
          } else {
            if (['move-channel','disconnect'].includes(op) && !isOwner(s, actor)) throw denied()
            await execute(s, op, payload.value, actor)
          }
          reconcilePreload(s)
          changed(s)
          if (op === 'jam:leave' && !isOwner(s, actor)) return null
          return snapshot(s, actor)
        })
      } finally {
        if (joining) joiningUsers.delete(actor.userId)
      }
    })
  }
  async function transfer(userId, discordUserId, payload) {
    guardOpen()
    const actor = actorFor(userId, discordUserId)
    return once(actor, 'transfer', payload, async () => {
      const s = await sessionFor(actor, payload.sessionId, 'transfer')
      return serialized(s.guildId, async () => {
        if (sessions.get(s.guildId) !== s) throw absent()
        if (!isOwner(s, actor)) throw denied()
        verifyRevision(s, payload)
        return terminate(s, 'transfer')
      })
    })
  }
  async function get(userId, discordUserId, sessionId) {
    if (closed || !userId) return null
    if (!discordUserId) {
      const s = sessions.get(userGuild.get(userId))
      return s && s.ownerId === userId && s.status !== 'connecting' ? snapshot(s, { userId, discordUserId: s.ownerDiscordId }) : null
    }
    const actor = actorFor(userId, discordUserId)
    try { return snapshot(await sessionFor(actor, sessionId, 'read'), actor) }
    catch (e) { if (e.status === 404) return null; throw e }
  }
  // Internal trusted integration only. Never return this snapshot in HTTP.
  async function updateIdlePolicy(userId,discordUserId,prefs){
    const actor=actorFor(userId,discordUserId)
    const s=sessions.get(userGuild.get(userId))
    if(!s||!isOwner(s,actor))return false
    return serialized(s.guildId,async()=>{
      if(sessions.get(s.guildId)!==s)return false
      const idlePolicy={autoLeave:prefs.autoLeave===true,idleTimeout:number(prefs.idleTimeout,10,3600,'idleTimeout')}
      s.idlePolicy=idlePolicy
      await voice.setIdlePolicy?.(s.guildId,idlePolicy)
      return true
    })
  }
  async function getOwnerSession(userId,discordUserId,sessionId) {
    const actor=actorFor(userId,discordUserId)
    const s=await sessionFor(actor,sessionId,'read')
    if(!isOwner(s,actor))throw denied()
    return {...plain(s),permissions:{owner:true,control:true},jam:jam?.snapshot?.(plain(s),actor)}
  }
  async function discover(userId, discordUserId) {
    if (closed || !jam?.snapshot || !jam?.authorize || !voice.isVoiceMember) return []
    const actor = actorFor(userId, discordUserId)
    if (userGuild.has(actor.userId)) return []
    const result = []
    for (const s of sessions.values()) {
      if (s.ownerId === actor.userId || s.status === 'connecting' || s.status === 'disconnected') continue
      const state = plain(s)
      const room = jam.snapshot(state, {userId:s.ownerId,discordUserId:s.ownerDiscordId})
      if (!room) continue
      // The room code is a display hint, never a capability. Only a verified
      // participant of this exact voice channel can discover the session ID.
      try {
        if (!await voice.isVoiceMember(s.guildId, s.channelId, actor.discordUserId)) continue
        if (!await jam.authorize(state, actor, 'jam:join')) continue
        if (sessions.get(s.guildId) !== s) continue
        const current = plain(s)
        if (current.channelId !== state.channelId) continue
        result.push({sessionId:s.sessionId,guildId:s.guildId,guildName:current.guildName,
          channelId:s.channelId,channelName:current.channelName,revision:s.revision,jamCode:room.code || ''})
      } catch {}
    }
    return result
  }
  function subscribe(userId, listener) {
    if (typeof listener !== 'function') throw new TypeError('listener')
    if (!listeners.has(userId)) listeners.set(userId, new Set())
    listeners.get(userId).add(listener)
    return () => {
      listeners.get(userId)?.delete(listener)
      if (!listeners.get(userId)?.size) listeners.delete(userId)
    }
  }
  function voiceGone(guildId, reason) {
    const s = sessions.get(guildId)
    if (!s) return Promise.resolve(null)
    return serialized(guildId, () => terminate(s, reason, false))
  }
  async function close() {
    closed = true
    await Promise.all([...serial.values()])
    await Promise.all([...sessions.values()].map(s => serialized(s.guildId, () => terminate(s, 'shutdown'))))
    listeners.clear()
    requests.clear()
    joiningUsers.clear()
  }
  return { connect, command, transfer, get, getOwnerSession, updateIdlePolicy, discover, subscribe,
    onEmpty: (guildId, reason = 'empty_channel') => voiceGone(guildId, reason),
    onDisconnect: (guildId, reason = 'voice_disconnected') => voiceGone(guildId, reason),
    close }
}
