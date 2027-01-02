// Server-owned Discord Jam access. Traditional relay messages and display names
// are intentionally not authentication credentials and never reach this policy.
const TRACK_KEY = /^[A-Za-z0-9_-]{1,24}:[^\s<>"\\\x00-\x1f]{1,160}$/u
const MODES = new Set(['owner', 'djs', 'members', 'vote'])
const DJ_OPS = new Set(['play', 'pause', 'resume', 'seek', 'next', 'previous', 'volume', 'repeat', 'shuffle', 'enqueue', 'remove', 'move'])
const MEMBER_OPS = new Set(['read', 'jam:suggest', 'jam:vote', 'jam:skip', 'jam:leave'])
const OWNER_OPS = new Set(['jam:bind', 'jam:mode', 'jam:dj', 'jam:accept', 'jam:reject'])
const MAX_MEMBERS = 100
const MAX_SUGGESTIONS = 100
const MAX_HISTORY = 40
const MAX_AUTHORS = 200

function problem(message, status = 400) {
  return Object.assign(new Error(message), { status })
}
function actorValid(actor) {
  return typeof actor?.userId === 'string' && !!actor.userId &&
    typeof actor.discordUserId === 'string' && !!actor.discordUserId
}
function sameActor(member, actor) {
  return member?.userId === actor?.userId && member?.discordUserId === actor?.discordUserId
}
function owner(snapshot, actor) {
  return actorValid(actor) && actor.userId === snapshot.ownerId && actor.discordUserId === snapshot.ownerDiscordId
}
function metadata(track) {
  if (!track || typeof track.key !== 'string' || !TRACK_KEY.test(track.key)) {
    throw problem('Некорректный трек Jam')
  }
  // Only metadata/ID: this policy cannot accept a playable URL or file path.
  return {
    key: track.key,
    name: String(track.name || track.key).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 160) || track.key,
    artist: String(track.artist || '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 160),
    d: Math.max(0, Math.min(14400, Number(track.d) || 0)),
  }
}
function label(actor) { return String(actor.displayName || actor.userId).slice(0, 80) }

export function createJamPolicy({isVoiceMember, getVoiceMemberIds} = {}) {
  if (typeof isVoiceMember !== 'function') throw new TypeError('Jam requires fresh Discord membership validation')
  const sessions = new Map()
  const byUser = new Map()

  function updateGeneration(room, snapshot) {
    const generation = snapshot.trackGeneration
    if (room.generation === generation) return
    room.generation = generation
    room.skipVotes.clear()
    room.skipRequested = false
  }
  function queued(snapshot, key) {
    return snapshot.track?.key === key || (Array.isArray(snapshot.queue) && snapshot.queue.some(t => t?.key === key))
  }
  function pruneQueued(room, snapshot) {
    for (const [key, suggestion] of room.suggestions) if (queued(snapshot, key)) {
      room.authors.set(key, {by: suggestion.by, name: suggestion.name})
      if (room.authors.size > MAX_AUTHORS) room.authors.delete(room.authors.keys().next().value)
      room.suggestions.delete(key)
      for (const [userId, vote] of room.votes) if (vote === key) room.votes.delete(userId)
    }
  }
  async function inVoice(snapshot, actor) {
    try { return await isVoiceMember(snapshot.guildId, snapshot.channelId, actor.discordUserId) === true }
    catch { return false }
  }
  async function authorize(snapshot, actor, op) {
    if (!actorValid(actor)) return false
    if (owner(snapshot, actor)) return true
    const room = sessions.get(snapshot.sessionId)
    if (!room || OWNER_OPS.has(op)) return false
    if (op === 'jam:join') {
      // A linked ESLL user currently in this exact voice channel may join; no
      // access is granted by a legacy six-character room code on its own.
      return !(byUser.has(actor.userId) && byUser.get(actor.userId) !== snapshot.sessionId) && await inVoice(snapshot, actor)
    }
    const member = room.members.get(actor.userId)
    if (!sameActor(member, actor)) return false
    if (op === 'jam:leave') return true
    if (!await inVoice(snapshot, actor)) return false
    if (op === 'jam:skip') return room.mode === 'vote'
    if (MEMBER_OPS.has(op)) return true
    return DJ_OPS.has(op) && (room.mode === 'members' || room.mode === 'djs' && room.djs.has(actor.userId))
  }
  function removeMember(room, memberId) {
    room.members.delete(memberId)
    if (byUser.get(memberId) === room.sessionId) byUser.delete(memberId)
    room.djs.delete(memberId)
    room.votes.delete(memberId)
    room.skipVotes.delete(memberId)
  }
  function close(sessionId) {
    const room = sessions.get(sessionId)
    if (!room) return
    for (const id of room.members.keys()) if (byUser.get(id) === sessionId) byUser.delete(id)
    sessions.delete(sessionId)
  }
  function sessionFor(userId) { return byUser.get(userId) || null }
  function leaveUser(userId, discordUserId) {
    const room=sessions.get(byUser.get(userId))
    if (!room || !sameActor(room.members.get(userId), {userId,discordUserId})) return false
    if (room.ownerId===userId) close(room.sessionId)
    else removeMember(room,userId)
    return true
  }
  function voteCount(room, key) {
    let total = 0
    for (const v of room.votes.values()) if (v === key) total++
    return total
  }
  async function command(snapshot, actor, op, value = {}) {
    if (!await authorize(snapshot, actor, op)) throw problem('Недостаточно прав для управления Discord Jam', 403)
    let room = sessions.get(snapshot.sessionId)
    // Codes are a display-only bridge to the existing Jam UI. Session access is
    // always authorized using the server session ID plus Discord membership.
    if (op === 'jam:bind') {
      if (!owner(snapshot, actor)) throw problem('Только владелец может создать Jam', 403)
      const existing = byUser.get(actor.userId)
      if (existing && existing !== snapshot.sessionId) throw problem('Вы уже участвуете в другой Discord Jam', 409)
      const code = String(value?.code || '').toUpperCase()
      if (code && !/^[A-Z0-9]{6}$/.test(code)) throw problem('Некорректный код Jam')
      if (!room) {
        room = {sessionId: snapshot.sessionId, ownerId:snapshot.ownerId, code, mode: 'owner', members: new Map(), djs: new Set(),
          suggestions: new Map(), votes: new Map(), skipVotes: new Map(), authors: new Map(),
          generation: snapshot.trackGeneration,
          skipRequested: false}
        room.members.set(actor.userId, {...actor, name: label(actor)})
        sessions.set(snapshot.sessionId, room)
        byUser.set(actor.userId, snapshot.sessionId)
      } else if (code !== room.code) throw problem('Jam уже привязана к этой сессии', 409)
      return {accepted: true}
    }
    if (!room) throw problem('Discord Jam не создана', 404)
    updateGeneration(room, snapshot)
    pruneQueued(room, snapshot)
    switch (op) {
      case 'jam:join': {
        if (!await inVoice(snapshot, actor)) throw problem('Войдите в голосовой канал этой Jam', 403)
        if (byUser.has(actor.userId) && byUser.get(actor.userId) !== snapshot.sessionId) throw problem('Вы уже участвуете в другой Discord Jam',409)
        const existing = room.members.get(actor.userId)
        if (existing && !sameActor(existing, actor)) throw problem('Аккаунт Discord изменился', 403)
        if (!existing && room.members.size >= MAX_MEMBERS) throw problem('Discord Jam заполнена', 409)
        if ([...room.members.values()].some(m => m.discordUserId === actor.discordUserId && m.userId !== actor.userId)) {
          throw problem('Этот аккаунт Discord уже участвует в Jam', 409)
        }
        room.members.set(actor.userId, {...actor, name: label(actor)})
        byUser.set(actor.userId, snapshot.sessionId)
        break
      }
      case 'jam:leave':
        if (owner(snapshot, actor)) close(snapshot.sessionId)
        else removeMember(room, actor.userId)
        break
      case 'jam:mode':
        if (!MODES.has(value?.mode)) throw problem('Неизвестный режим управления Jam')
        room.mode = value.mode
        room.skipVotes.clear()
        room.skipRequested = false
        break
      case 'jam:dj': {
        const memberId = value?.userId
        if (!room.members.has(memberId) || memberId === snapshot.ownerId || typeof value.enabled !== 'boolean') {
          throw problem('Некорректный участник Jam')
        }
        if (value.enabled) room.djs.add(memberId)
        else room.djs.delete(memberId)
        break
      }
      case 'jam:suggest': {
        const track = metadata(value?.track)
        if (queued(snapshot, track.key) || room.suggestions.has(track.key)) throw problem('Трек уже в очереди или предложен', 409)
        if (room.suggestions.size >= MAX_SUGGESTIONS) throw problem('Слишком много предложений Jam', 409)
        room.suggestions.set(track.key, {track, by: actor.userId, name: label(actor), proposedAt: Date.now()})
        break
      }
      case 'jam:vote':
        if (!room.suggestions.has(value?.key)) throw problem('Предложение не найдено', 404)
        room.votes.set(actor.userId, value.key)
        break
      case 'jam:accept': {
        const suggestion = room.suggestions.get(value?.key)
        if (!suggestion) throw problem('Предложение не найдено', 404)
        // Coordinator validates the authorized media and enqueues it. Keep the
        // suggestion until it appears in the queue, so failed enqueue is reversible.
        return {accepted: true, action: {op: 'enqueue', value: {...suggestion.track}}}
      }
      case 'jam:reject':
        if (!room.suggestions.delete(value?.key)) throw problem('Предложение не найдено', 404)
        for (const [userId, key] of room.votes) if (key === value.key) room.votes.delete(userId)
        break
      case 'jam:skip': {
        if (room.mode !== 'vote') throw problem('Голосование за пропуск выключено', 403)
        if (!snapshot.track || value?.generation !== snapshot.trackGeneration) throw problem('Трек уже изменился', 409)
        if (!await inVoice(snapshot, actor)) throw problem('Войдите в голосовой канал этой Jam', 403)
        if (typeof getVoiceMemberIds !== 'function') throw problem('Список слушателей недоступен', 503)
        let ids
        try { ids = new Set(await getVoiceMemberIds(snapshot.guildId, snapshot.channelId)) }
        catch { throw problem('Список слушателей недоступен', 503) }
        if (!ids.size || !ids.has(actor.discordUserId)) throw problem('Список слушателей недоступен', 503)
        // Deduplicate by Discord ID, not user-supplied names, and expire votes
        // from disconnected listeners before comparing with the live denominator.
        for (const [discordId] of room.skipVotes) if (!ids.has(discordId)) room.skipVotes.delete(discordId)
        room.skipVotes.set(actor.discordUserId, actor.userId)
        if (!room.skipRequested && room.skipVotes.size > ids.size / 2) {
          room.skipRequested = true
          return {accepted: true, action: {op: 'next'}}
        }
        break
      }
      default: throw problem('Неизвестное действие Discord Jam')
    }
    return {accepted: true}
  }
  function snapshotState(snapshot, actor) {
    const room = sessions.get(snapshot.sessionId)
    if (!room || !owner(snapshot, actor) && !sameActor(room.members.get(actor?.userId), actor)) return null
    updateGeneration(room, snapshot)
    pruneQueued(room, snapshot)
    return {
      code: room.code, mode: room.mode, ownerId: snapshot.ownerId,
      members: [...room.members.values()].map(m => ({userId: m.userId, name: m.name,
        role: m.userId === snapshot.ownerId ? 'owner' : room.djs.has(m.userId) ? 'dj' : 'member'})),
      suggestions: [...room.suggestions.values()].map(s => ({track: {...s.track}, by: s.by, name: s.name,
        votes: voteCount(room, s.track.key), proposedAt: s.proposedAt})).sort((a,b) => b.votes-a.votes || a.proposedAt-b.proposedAt),
      history: (Array.isArray(snapshot.history) ? snapshot.history : []).slice(-MAX_HISTORY).reverse().map(h => ({...metadata(h), playedAt: h.playedAt, ...room.authors.get(h.key)})),
      queueAuthors: [...room.authors].filter(([key]) => queued(snapshot,key)).map(([key,author]) => ({key,...author})),
      canControl: owner(snapshot,actor) || room.mode === 'members' || room.mode === 'djs' && room.djs.has(actor.userId),
      skipVotes: room.skipVotes.size,
      trackGeneration: room.generation,
    }
  }
  return {authorize, command, snapshot: snapshotState, close, sessionFor, leaveUser}
}
