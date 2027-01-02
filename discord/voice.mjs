/**
 * Discord voice transport. No audio resolution or ESLL authorization here:
 * callers must authorize the ESLL session, then pass the linked Discord ID.
 * One connection per guild; no user tokens, voice receiving or privileged intents.
 */
const SNOWFLAKE = /^\d{17,20}$/
const ACCESS = { ViewChannel: 1024n, Connect: 1048576n, Speak: 2097152n }
const GUILD_VOICE = 2
const SAFE_TIMEOUT = 15_000
const issue = (status, code, message) => Object.assign(new Error(message), { status, code })
const unavailable = () => issue(503, 'discord_unavailable', 'Discord-бот недоступен')
const invalid = () => issue(400, 'invalid_discord_id', 'Некорректный идентификатор Discord')
const forbidden = () => issue(403, 'discord_forbidden', 'Нет доступа к голосовому каналу Discord')
const validateId = id => typeof id === 'string' && SNOWFLAKE.test(id)
const has = (channel, member, flags) => {
  const perms = channel.permissionsFor(member)
  return Boolean(perms?.has(flags))
}
const members = channel => Array.from(channel.members?.values?.() ?? [])
const humanCount = channel => members(channel).filter(m => !m.user?.bot).length

export function createVoiceManager({
  token, idleTimeout = 60, maxSessions = 10, onEmpty, onDisconnect,
  client: injectedClient, voice: injectedVoice,
  readyTimeoutMs = SAFE_TIMEOUT,
} = {}) {
  if (!Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 100)
    throw issue(400, 'invalid_config', 'DISCORD_MAX_SESSIONS должен быть от 1 до 100')
  if (!Number.isFinite(idleTimeout) || idleTimeout < 0 || idleTimeout > 3600)
    throw issue(400, 'invalid_config', 'DISCORD_IDLE_TIMEOUT должен быть от 0 до 3600')
  // Constructor defaults retain the short idle values accepted by existing
  // gateway fixtures. Explicit session preferences are bounded to 10–3600 s.
  const defaultIdlePolicy = { autoLeave: idleTimeout > 0, idleTimeout }
  function normalizeIdlePolicy(policy) {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy) ||
      typeof policy.autoLeave !== 'boolean' || !Number.isInteger(policy.idleTimeout) ||
      policy.idleTimeout < 10 || policy.idleTimeout > 3600)
      throw issue(400, 'invalid_idle_policy', 'Некорректная настройка выхода из пустого канала')
    return { autoLeave: policy.autoLeave, idleTimeout: policy.idleTimeout }
  }
  let client = injectedClient
  let voice = injectedVoice
  let starting
  let closed = false
  let lastReady = false
  const connections = new Map()
  const pending = new Map()

  function ensureReady() {
    if (closed || !client?.isReady?.() || !voice) throw unavailable()
  }

  async function getGuild(guildId) {
    ensureReady()
    if (!validateId(guildId)) throw invalid()
    const guild = client.guilds.cache.get(guildId)
    if (!guild || guild.available === false) throw forbidden()
    return guild
  }

  async function getMembers(guild, discordUserId) {
    if (!validateId(discordUserId)) throw invalid()
    try {
      // REST Get Guild Member for one known ID; no GuildMembers privileged intent.
      const [member, botMember] = await Promise.all([
        guild.members.fetch({ user: discordUserId, force: true }),
        guild.members.fetchMe({ force: true }),
      ])
      if (!member || !botMember || member.user?.bot) throw forbidden()
      return { member, botMember }
    } catch (e) {
      if (e?.status === 404 || e?.status === 403 || e?.code === 10007 || e?.code === 50001)
        throw forbidden()
      if (e?.code === 'discord_forbidden') throw e
      throw unavailable()
    }
  }

  function channelAccess(channel, member, botMember, guild) {
    if (!channel || channel.type !== GUILD_VOICE || channel.guildId !== guild.id ||
      !has(channel, member, [ACCESS.ViewChannel, ACCESS.Connect]))
      return { available: false, reason: 'Нет доступа к голосовому каналу', hidden: true }
    if (!has(channel, botMember, [ACCESS.ViewChannel, ACCESS.Connect, ACCESS.Speak]))
      return { available: false, reason: 'Боту нужны права View Channel, Connect и Speak' }
    const botInChannel = guild.voiceStates.cache.get(botMember.id)?.channelId === channel.id
    if (channel.userLimit > 0 && members(channel).length >= channel.userLimit && !botInChannel)
      return { available: false, reason: 'Голосовой канал заполнен' }
    if (botInChannel && guild.voiceStates.cache.get(botMember.id)?.serverMute)
      return { available: false, reason: 'Бот заглушён на сервере' }
    return { available: true, reason: null }
  }

  async function checkAccess({ guildId, channelId, discordUserId }) {
    if (!validateId(channelId)) throw invalid()
    const guild = await getGuild(guildId)
    const { member, botMember } = await getMembers(guild, discordUserId)
    let channel
    try { channel = await guild.channels.fetch(channelId, { force: true }) }
    catch (e) {
      if (e?.status === 404 || e?.status === 403 || e?.code === 10003 || e?.code === 50001)
        throw forbidden()
      throw unavailable()
    }
    const access = channelAccess(channel, member, botMember, guild)
    if (!access.available) throw issue(403, 'discord_channel_unavailable', access.reason)
    return { guild, channel, member, botMember }
  }

  async function listGuilds(discordUserId, oauthGuilds = []) {
    ensureReady()
    if (!validateId(discordUserId)) throw invalid()
    if (!Array.isArray(oauthGuilds)) throw issue(400, 'invalid_guilds', 'Некорректный список серверов')
    const result = []
    const seen = new Set()
    for (const oauth of oauthGuilds.slice(0, 200)) {
      if (!validateId(oauth?.id) || seen.has(oauth.id)) continue
      seen.add(oauth.id)
      const guild = client.guilds.cache.get(oauth.id)
      if (!guild || guild.available === false) {
        result.push({ id: oauth.id, name: String(oauth.name ?? ''), icon: oauth.icon ?? null,
          botPresent: false, channels: [], currentChannelId: null })
        continue
      }
      let member, botMember
      try { ({ member, botMember } = await getMembers(guild, discordUserId)) }
      catch (e) { if (e?.status === 403) continue; throw e }
      const channels = []
      for (const channel of guild.channels.cache.values()) {
        const access = channelAccess(channel, member, botMember, guild)
        if (access.hidden) continue
        channels.push({ id: channel.id, name: channel.name, memberCount: humanCount(channel),
          available: access.available, reason: access.reason, position: channel.rawPosition ?? 0 })
      }
      channels.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
      const current = guild.voiceStates.cache.get(discordUserId)?.channelId
      result.push({ id: guild.id, name: guild.name, icon: guild.icon ?? null, botPresent: true,
        channels: channels.map(({position, ...channel}) => channel),
        currentChannelId: channels.some(c => c.id === current && c.available) ? current : null })
    }
    return result
  }

  function notify(fn, guildId, reason) {
    // Callbacks must not make a gateway event rejection unhandled.
    try { Promise.resolve(fn?.(guildId, reason)).catch(() => {}) } catch {}
  }

  function clearIdle(state) {
    clearTimeout(state.idleTimer)
    state.idleTimer = null
  }

  function teardown(state, { callback, reason } = {}) {
    if (!state || connections.get(state.guildId) !== state) return
    connections.delete(state.guildId)
    clearIdle(state)
    state.active = false
    state.subscription?.unsubscribe?.()
    state.subscription = null
    if (state.connection) {
      if (state.onState) state.connection.off('stateChange', state.onState)
      // Keep error listener attached until destroyed to avoid late unhandled errors.
      if (state.connection.state.status !== voice.VoiceConnectionStatus.Destroyed)
        state.connection.destroy()
    }
    if (callback) notify(callback, state.guildId, reason)
  }

  function refreshIdle(state) {
    if (!state.idlePolicy.autoLeave || !state.idlePolicy.idleTimeout || !state.active || state.moving) {
      clearIdle(state)
      return
    }
    const guild = client.guilds.cache.get(state.guildId)
    const channel = guild?.channels.cache.get(state.channelId)
    if (!channel || humanCount(channel) > 0) {
      clearIdle(state)
      return
    }
    // Count continuous emptiness; repeated bot-only voice state updates cannot
    // postpone an otherwise valid idle timeout indefinitely.
    if (state.idleTimer) return
    const timer = setTimeout(() => {
      if (state.idleTimer !== timer) return
      state.idleTimer = null
      if (!state.idlePolicy.autoLeave || !state.active || state.moving || connections.get(state.guildId) !== state) return
      const fresh = client.guilds.cache.get(state.guildId)?.channels.cache.get(state.channelId)
      if (fresh && humanCount(fresh) === 0)
        teardown(state, { callback: onEmpty, reason: 'empty_channel' })
    }, state.idlePolicy.idleTimeout * 1000)
    state.idleTimer = timer
    timer.unref?.()
  }

  function applyIdlePolicy(state, policy) {
    if (state.idlePolicy.autoLeave !== policy.autoLeave || state.idlePolicy.idleTimeout !== policy.idleTimeout) {
      clearIdle(state)
      state.idlePolicy = policy
    }
    refreshIdle(state)
  }

  // Internal trusted caller only: the session coordinator checks ownership.
  function setIdlePolicy(guildId, policy) {
    if (!validateId(guildId)) throw invalid()
    const normalized = normalizeIdlePolicy(policy)
    const state = connections.get(guildId)
    if (!state?.active || closed) return false
    applyIdlePolicy(state, normalized)
    return true
  }

  function scheduleRecovery(state) {
    if (!state.active || state.moving || state.recovering) return
    state.recovering = true
    const connection = state.connection
    ;(async () => {
      // Allow the library to handle spontaneous reconnect or server movement first.
      const wait = status => voice.entersState(connection, status, readyTimeoutMs)
      try {
        try {
          await Promise.race([
            voice.entersState(connection, voice.VoiceConnectionStatus.Signalling, 3000),
            voice.entersState(connection, voice.VoiceConnectionStatus.Connecting, 3000),
            voice.entersState(connection, voice.VoiceConnectionStatus.Ready, 3000),
          ])
          await wait(voice.VoiceConnectionStatus.Ready)
          return
        } catch {}
        for (let n = 0; n < 3 && state.active && !state.moving; n++) {
          if (connection.state.status === voice.VoiceConnectionStatus.Ready) return
          if (connection.state.status === voice.VoiceConnectionStatus.Destroyed) break
          const guild = client.guilds.cache.get(state.guildId)
          if (guild?.voiceStates.cache.get(client.user.id)?.channelId !== state.channelId) break
          connection.rejoin({ channelId: state.channelId })
          try { await wait(voice.VoiceConnectionStatus.Ready); return } catch {}
        }
        if (state.active && !state.moving)
          teardown(state, { callback: onDisconnect, reason: 'voice_reconnect_failed' })
      } finally { state.recovering = false }
    })().catch(() => teardown(state, { callback: onDisconnect, reason: 'voice_error' }))
  }

  function onVoiceState(oldState, newState) {
    const state = connections.get(newState.guild.id)
    if (!state || state.moving || !state.active) return
    if (newState.id === client.user.id && newState.channelId !== state.channelId) {
      teardown(state, { callback: onDisconnect, reason: 'voice_channel_changed' })
      return
    }
    if (oldState.channelId === state.channelId || newState.channelId === state.channelId)
      refreshIdle(state)
  }

  function onGuildDelete(guild) {
    teardown(connections.get(guild.id), { callback: onDisconnect, reason: 'guild_removed' })
  }

  function onChannelDelete(channel) {
    const state = connections.get(channel.guildId)
    if (state?.channelId === channel.id)
      teardown(state, { callback: onDisconnect, reason: 'channel_removed' })
  }

  async function start() {
    if (closed) throw unavailable()
    if (starting) return starting
    starting = (async () => {
      if (!voice) voice = await import('@discordjs/voice')
      if (!client) {
        if (!token) throw unavailable()
        const { Client, GatewayIntentBits } = await import('discord.js')
        client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] })
      }
      client.on('voiceStateUpdate', onVoiceState)
      client.on('guildDelete', onGuildDelete)
      client.on('channelDelete', onChannelDelete)
      // Do not log gateway errors; may contain credentials or full URLs.
      client.on('error', () => {})
      try {
        if (!client.isReady()) {
          await new Promise((resolve, reject) => {
            const done = (error) => {
              clearTimeout(timer)
              client.off('clientReady', ready)
              if (error) reject(unavailable()); else resolve()
            }
            const ready = () => done()
            const timer = setTimeout(() => done(true), readyTimeoutMs)
            client.once('clientReady', ready)
            Promise.resolve().then(() => client.login(token)).catch(() => done(true))
          })
        }
        if (closed || !client.isReady()) throw unavailable()
        lastReady = true
      } catch (e) {
        client.off('voiceStateUpdate', onVoiceState)
        client.off('guildDelete', onGuildDelete)
        client.off('channelDelete', onChannelDelete)
        client.destroy()
        throw unavailable()
      }
    })()
    try { await starting } catch (e) { starting = null; throw e }
  }

  function makeWrapper(state) {
    return {
      get guildId() { return state.guildId },
      get channelId() { return state.channelId },
      subscribe(player) {
        if (!state.active || connections.get(state.guildId) !== state) throw unavailable()
        const subscription = state.connection.subscribe(player)
        if (!subscription) throw unavailable()
        state.subscription = subscription
        return subscription
      },
      checkAccess(discordUserId) { return checkAccess({ guildId: state.guildId, channelId: state.channelId, discordUserId }) },
      disconnect() { teardown(state) },
      destroy() { teardown(state) },
    }
  }

  async function connect({ guildId, channelId, discordUserId, idlePolicy }) {
    ensureReady()
    if (!validateId(guildId) || !validateId(channelId) || !validateId(discordUserId)) throw invalid()
    const requestedIdlePolicy = idlePolicy === undefined ? undefined : normalizeIdlePolicy(idlePolicy)
    if (pending.has(guildId)) throw issue(409, 'discord_busy', 'Подключение уже выполняется')
    let state = connections.get(guildId)
    if (state && state.discordUserId !== discordUserId)
      throw issue(409, 'discord_busy', 'Сервер уже занят другой музыкальной сессией')
    if (!state && connections.size + [...pending.keys()].filter(id => !connections.has(id)).length >= maxSessions)
      throw issue(429, 'discord_capacity', 'Достигнут предел голосовых сессий')
    const operation = { cancelled: false }
    pending.set(guildId, operation)
    try {
      const { guild } = await checkAccess({ guildId, channelId, discordUserId })
      if (closed || operation.cancelled) throw unavailable()
      if (state?.active && state.channelId === channelId &&
        state.connection.state.status === voice.VoiceConnectionStatus.Ready) {
        if (requestedIdlePolicy) applyIdlePolicy(state, requestedIdlePolicy)
        return makeWrapper(state)
      }
      if (state && !state.active) throw unavailable()
      const previousChannelId = state?.channelId
      if (state) { clearIdle(state); state.moving = true }
      else {
        state = { guildId, channelId, discordUserId, active: true, moving: true, recovering: false,
          idlePolicy: requestedIdlePolicy || {...defaultIdlePolicy} }
        connections.set(guildId, state)
      }
      try {
        if (state.connection) {
          if (!state.connection.rejoin({ channelId, selfDeaf: true, selfMute: false })) throw unavailable()
        } else {
          state.connection = voice.joinVoiceChannel({ guildId, channelId,
            adapterCreator: guild.voiceAdapterCreator, selfDeaf: true, selfMute: false, daveEncryption: true })
          state.onState = (_old, next) => {
            if (next.status === voice.VoiceConnectionStatus.Disconnected) scheduleRecovery(state)
            else if (next.status === voice.VoiceConnectionStatus.Destroyed && state.active)
              teardown(state, { callback: onDisconnect, reason: 'voice_destroyed' })
          }
          state.connection.on('stateChange', state.onState)
          state.connection.on('error', () => scheduleRecovery(state))
        }
        await voice.entersState(state.connection, voice.VoiceConnectionStatus.Ready, readyTimeoutMs)
        if (closed || operation.cancelled || !state.active) throw unavailable()
        state.channelId = channelId
        state.moving = false
        if (requestedIdlePolicy) applyIdlePolicy(state, requestedIdlePolicy)
        else refreshIdle(state)
        return makeWrapper(state)
      } catch {
        if (previousChannelId && previousChannelId !== channelId && state.active && !closed && !operation.cancelled) {
          try {
            if (!state.connection.rejoin({ channelId: previousChannelId, selfDeaf: true, selfMute: false })) throw unavailable()
            await voice.entersState(state.connection, voice.VoiceConnectionStatus.Ready, readyTimeoutMs)
            if (closed || operation.cancelled || !state.active) throw unavailable()
            state.moving = false
            refreshIdle(state)
          } catch { teardown(state, { callback: onDisconnect, reason: 'move_rollback_failed' }) }
        } else teardown(state)
        throw issue(503, 'discord_connect_failed', 'Не удалось подключиться к голосовому каналу')
      }
    } finally { pending.delete(guildId) }
  }

  async function isVoiceMember(guildId, channelId, discordUserId) {
    try {
      const { guild } = await checkAccess({guildId, channelId, discordUserId})
      return guild.voiceStates.cache.get(discordUserId)?.channelId === channelId
    } catch (e) {
      if (e?.status === 403 || e?.status === 400) return false
      throw e
    }
  }

  // Internal only, used for authorized Jam vote quorum; never expose this roster publicly.
  function getVoiceMemberIds(guildId, channelId) {
    ensureReady()
    const channel = client.guilds.cache.get(guildId)?.channels.cache.get(channelId)
    if (!channel || channel.type !== GUILD_VOICE) return []
    return members(channel).filter(m => m.user?.bot === false && validateId(m.id)).map(m => m.id)
  }

  function disconnect(guildId) {
    const op = pending.get(guildId)
    if (op) op.cancelled = true
    teardown(connections.get(guildId))
  }

  function getState(guildId) {
    const state = connections.get(guildId)
    if (!state?.active) return null
    const guild = client.guilds.cache.get(guildId)
    const channel = guild?.channels.cache.get(state.channelId)
    return { guildId, channelId: state.channelId, guildName: guild?.name ?? '', channelName: channel?.name ?? '',
      status: state.recovering || (!state.moving && state.connection?.state.status !== voice.VoiceConnectionStatus.Ready)
        ? 'reconnecting' : (state.connection?.state.status ?? 'signalling'),
      memberCount: channel ? humanCount(channel) : 0, idlePolicy: {...state.idlePolicy} }
  }

  async function close() {
    closed = true
    for (const op of pending.values()) op.cancelled = true
    for (const state of [...connections.values()]) teardown(state)
    if (client) {
      client.off('voiceStateUpdate', onVoiceState)
      client.off('guildDelete', onGuildDelete)
      client.off('channelDelete', onChannelDelete)
      if (lastReady || starting) client.destroy()
    }
  }

  return { start, listGuilds, connect, checkAccess, disconnect, getState, setIdlePolicy, isVoiceMember, getVoiceMemberIds,
    isReady: () => !closed && Boolean(client?.isReady?.()), getClient() { ensureReady(); return client }, close }
}
