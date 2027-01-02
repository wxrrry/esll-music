import { randomBytes } from 'node:crypto'

const ID = /^\d{17,20}$/
const PREFIX = 'esllnp:'
const TEXT = 0
const PERMS = { view: 1024n, send: 2048n, embed: 16384n, history: 65536n }
const ACTIONS = new Set(['previous', 'pause', 'resume', 'next', 'queue', 'vote-skip'])
const STATUS = { playing: 'Воспроизводится', paused: 'Пауза', buffering: 'Буферизация',
  reconnecting: 'Переподключение', stopped: 'Остановлено', idle: 'Ожидание', error: 'Ошибка', connecting: 'Подключение' }
const denied = () => Object.assign(Error('Нет прав на управление карточкой Discord'), { status: 403 })
const unavailable = () => Object.assign(Error('Текстовый канал Discord недоступен'), { status: 503 })
const bounded = (n, min, max) => Math.min(max, Math.max(min, n))
const safe = (value, max = 160) => String(value ?? '')
  .replace(/[\x00-\x1f\x7f]/g, ' ')
  .replace(/https?:\/\/[^\s]+/gi, '[ссылка]')
  .replace(/@/g, '@\u200b')
  .replace(/[\\`*_~|\[\]<>]/g, '\\$&')
  .slice(0, max)
const duration = value => {
  const secs = Math.floor(bounded(Number(value) || 0, 0, 86400))
  return [Math.floor(secs / 60), String(secs % 60).padStart(2, '0')].join(':')
}
const title = track => safe(track?.name || 'Без названия')
const artist = track => safe(track?.artist || '')
const trackLabel = track => track ? [title(track), artist(track)].filter(Boolean).join(' — ') : 'Нет трека'
const button = (entry, action, generation, label, style = 2, disabled = false) => ({
  type: 2, style, custom_id: PREFIX + entry.nonce + ':' + generation + ':' + action, label, disabled,
})

function messageBody(entry, session) {
  const queue = Array.isArray(session.queue) ? session.queue : []
  const track = session.track ?? queue[session.currentIndex]
  const next = queue[Number(session.currentIndex) + 1]
  const dj = safe(session.jam?.djName || entry.djName || 'Владелец сессии')
  const generation = Number.isSafeInteger(session.trackGeneration) ? session.trackGeneration : 0
  const playing = session.playing === true || session.status === 'reconnecting'
  const body = {
    embeds: [{
      color: 0x5865f2, title: 'ESLL Music · Discord Connect',
      description: track ? '**' + title(track) + '**\n' + artist(track) : 'Нет трека',
      fields: [
        { name: 'Состояние', value: STATUS[session.status] || 'Ожидание', inline: true },
        { name: 'Длительность', value: duration(session.duration || track?.d), inline: true },
        { name: 'DJ', value: dj, inline: true },
        { name: 'Следующий трек', value: trackLabel(next) },
        { name: 'Треков в очереди', value: String(Math.max(0, queue.length)), inline: true },
      ],
      footer: { text: safe(session.channelName || 'Discord', 128) },
    }],
    components: [{ type: 1, components: [
      button(entry, 'previous', generation, 'Предыдущий'),
      button(entry, playing ? 'pause' : 'resume', generation, playing ? 'Пауза' : 'Продолжить', 1),
      button(entry, 'next', generation, 'Следующий'),
      button(entry, 'queue', generation, 'Очередь'),
      button(entry, 'vote-skip', generation, 'Голос за пропуск', 2, session.jam?.mode !== 'vote'),
    ] }],
    allowedMentions: { parse: [], repliedUser: false },
  }
  // No media fetch, thumbnail or arbitrary link. Metadata can originate from user tracks.
  return body
}

function formatQueue(session) {
  const queue = Array.isArray(session.queue) ? session.queue : []
  const from = Math.max(0, Number(session.currentIndex) || 0)
  const rows = queue.slice(from, from + 10).map((track, i) => (i === 0 ? '▶ ' : (from+i+1) + '. ') + trackLabel(track))
  if (queue.length - from > 10) rows.push('… и ещё ' + (queue.length - from - 10))
  return (rows.join('\n') || 'Очередь пуста').slice(0, 1900)
}

/**
 * Optional one-message-per-guild Now Playing card. Caller supplies trusted
 * sessions and central authorization/command adapters, never OAuth credentials.
 */
export function createNowPlaying({ client, getSession, authorize, command,
  intervalMs = 1500, maxEntries = 100, now = Date.now } = {}) {
  if (!client || typeof getSession !== 'function' || typeof authorize !== 'function' || typeof command !== 'function')
    throw new TypeError('Now Playing requires a bot client, session lookup, authorization and command')
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 100)
    throw new RangeError('maxEntries')
  const interval = bounded(Number(intervalMs) || 1500, 10, 60000)
  const entries = new Map()
  const configurationLocks = new Map()
  const limits = new Map()
  const seen = new Map()
  let closed = false

  function validSession(s) {
    return s && typeof s.sessionId === 'string' && s.sessionId.length <= 100 && s.sessionId &&
      ID.test(s.guildId) && ID.test(s.ownerDiscordId) && typeof s.ownerId === 'string' &&
      s.status !== 'disconnected'
  }

  async function live(s) {
    if (!validSession(s)) throw denied()
    const result = await getSession({ ownerId:s.ownerId, ownerDiscordId:s.ownerDiscordId, sessionId:s.sessionId, guildId:s.guildId })
    if (!validSession(result) || result.sessionId !== s.sessionId || result.guildId !== s.guildId ||
      result.ownerId !== s.ownerId || result.ownerDiscordId !== s.ownerDiscordId) throw denied()
    return result
  }

  async function membership(guildId, discordUserId) {
    if (closed || !client.isReady?.()) throw unavailable()
    if (!ID.test(guildId) || !ID.test(discordUserId)) throw denied()
    const guild = client.guilds.cache.get(guildId)
    if (!guild || guild.available === false) throw denied()
    try {
      const [member, bot] = await Promise.all([
        guild.members.fetch({ user:discordUserId, force:true }),
        guild.members.fetchMe({ force:true }),
      ])
      if (!member || member.user?.bot || !bot) throw denied()
      return {guild,member,bot}
    } catch (e) {
      if (e?.status === 404 || e?.status === 403 || e?.code === 10007) throw denied()
      throw unavailable()
    }
  }

  function canUse(channel, guild, member, bot, configure) {
    return channel?.type === TEXT && channel.guildId === guild.id &&
      channel.permissionsFor(member)?.has(configure ? [PERMS.view,PERMS.send] : [PERMS.view,PERMS.history]) &&
      channel.permissionsFor(bot)?.has([PERMS.view,PERMS.send,PERMS.embed,PERMS.history])
  }

  async function textChannel(guildId, channelId, discordUserId, configure = false) {
    if (!ID.test(channelId)) throw denied()
    const {guild,member,bot} = await membership(guildId, discordUserId)
    let channel
    try { channel = await guild.channels.fetch(channelId, {force:true}) }
    catch (e) { if (e?.status === 403 || e?.status === 404) throw denied(); throw unavailable() }
    if (!canUse(channel,guild,member,bot,configure)) throw denied()
    return {channel,member}
  }

  async function ownerSession(session, discordUserId) {
    const current = await live(session)
    if (current.ownerDiscordId !== discordUserId ||
      !await authorize({session:current, discordUserId, guildId:current.guildId, action:'configure'})) throw denied()
    return current
  }

  async function listChannels({ session, discordUserId }) {
    const current = await ownerSession(session,discordUserId)
    const {guild,member,bot} = await membership(current.guildId, discordUserId)
    return Array.from(guild.channels.cache.values()).filter(c => canUse(c,guild,member,bot,true))
      .map(c=>({id:c.id,name:c.name}))
  }

  function serialized(guildId, task) {
    const previous = configurationLocks.get(guildId) ?? Promise.resolve()
    const next = previous.catch(()=>{}).then(task)
    configurationLocks.set(guildId,next)
    return next.finally(()=>{ if(configurationLocks.get(guildId)===next)configurationLocks.delete(guildId) })
  }

  async function disableEntry(entry) {
    if (!entry || entries.get(entry.guildId) !== entry) return
    entries.delete(entry.guildId)
    clearTimeout(entry.timer)
    entry.timer = null
    entry.pending = null
    await entry.inFlight?.catch(()=>{})
    // Disable stale interactive components; don't delete historical message.
    try { await entry.message?.edit({components:[],allowedMentions:{parse:[]}}) } catch {}
  }

  async function setChannel({ session, discordUserId, channelId }) {
    if (closed || !validSession(session)) throw denied()
    return serialized(session.guildId, async () => {
      let current = await ownerSession(session,discordUserId)
      const {channel,member} = await textChannel(current.guildId,channelId,discordUserId,true)
      current = await ownerSession(current,discordUserId)
      const old = entries.get(current.guildId)
      if (old?.sessionId === current.sessionId && old.channelId === channelId && !old.failed) return getConfig(current.guildId)
      await disableEntry(old)
      // Permission REST checks and removal of the preceding message can overlap
      // termination of the session; recheck after all asynchronous work before installing.
      current = await ownerSession(current,discordUserId)
      if (entries.size >= maxEntries) throw Object.assign(Error('Слишком много карточек Discord'), {status:429})
      if (closed) throw unavailable()
      const entry = {
        guildId:current.guildId, channelId, channel, sessionId:current.sessionId,
        ownerId: current.ownerId, ownerDiscordId:current.ownerDiscordId,
        nonce:randomBytes(12).toString('base64url'), djName:member.displayName,
        lastAttempt:0, lastPayload:null, timer:null, pending:null, inFlight:null, message:null,
      }
      entries.set(current.guildId,entry)
      publish(current)
      return getConfig(current.guildId)
    })
  }

  function getConfig(guildId) {
    const entry = entries.get(guildId)
    return entry ? {enabled:true,channelId:entry.channelId,sessionId:entry.sessionId,failed:entry.failed===true} : {enabled:false}
  }

  // This method is an internal lifecycle hook. Public HTTP disable must call
  // ownerSession (or equivalent authorization) before invoking it.
  function disable(guildId) { return serialized(guildId, () => disableEntry(entries.get(guildId))) }

  async function disableFor({ session, discordUserId }) {
    if (!validSession(session)) throw denied()
    return serialized(session.guildId, async () => {
      const current = await ownerSession(session, discordUserId)
      const entry = entries.get(current.guildId)
      if (entry && entry.sessionId !== current.sessionId) throw denied()
      await disableEntry(entry)
      return getConfig(current.guildId)
    })
  }

  function schedule(entry) {
    if (closed || entries.get(entry.guildId)!==entry || entry.timer || entry.inFlight || !entry.pending) return
    const delay = Math.max(0, entry.lastAttempt + interval - now())
    entry.timer = setTimeout(()=>{
      entry.timer = null
      const snapshot = entry.pending
      entry.pending = null
      if (!snapshot || closed || entries.get(entry.guildId)!==entry) return
      entry.inFlight = (async ()=>{
        const candidate = JSON.stringify(messageBody(entry,snapshot))
        if (candidate === entry.lastPayload) return
        entry.lastAttempt = now()
        try {
          // Revalidate the owner's text permissions before every send/edit; never
          // continue posting to a private channel after access is revoked.
          const {channel} = await textChannel(entry.guildId,entry.channelId,entry.ownerDiscordId,true)
          let current
          try { current = await ownerSession(entry,entry.ownerDiscordId) }
          catch (e) {
            if (e?.status === 403 || e?.status === 404) {
              entry.failed = true
              serialized(entry.guildId,()=>disableEntry(entry)).catch(()=>{})
            }
            throw e
          }
          if (entries.get(entry.guildId)!==entry || closed) return
          const payload = messageBody(entry,current)
          const encoded = JSON.stringify(payload)
          if (encoded === entry.lastPayload) return
          if (!entry.message) entry.message = await channel.send(payload)
          else await entry.message.edit(payload)
          entry.lastPayload = encoded
        } catch (e) {
          // Only a definitive Unknown Message permits a later replacement.
          // Ambiguous Discord/network errors must not cause duplicate messages.
          if (e?.code === 10008) { entry.message=null; entry.lastPayload=null }
          else if (!entry.message || e?.status===403 || e?.status===404) {
            // No known message after send failure: no retries until owner opts in again.
            entry.failed=true
          }
        }
      })().finally(()=>{
        entry.inFlight=null
        if (!entry.failed) schedule(entry)
      })
    },delay)
    entry.timer.unref?.()
  }

  function publish(session) {
    if (!session || closed) return false
    const entry = entries.get(session.guildId)
    if (!entry) return false
    if (entry.sessionId !== session.sessionId || session.status === 'disconnected') {
      // Ignore old session events. New sessions require a fresh opt-in.
      if (entry.sessionId === session.sessionId) serialized(session.guildId,()=>disableEntry(entry)).catch(()=>{})
      return false
    }
    if (entry.failed || entry.ownerId!==session.ownerId || entry.ownerDiscordId!==session.ownerDiscordId) return false
    if (Number.isFinite(entry.revision) && Number.isFinite(session.revision) && session.revision<entry.revision) return false
    entry.revision=session.revision
    entry.pending=session
    schedule(entry)
    return true
  }

  function allowedInteraction(interaction) {
    const stamp = now(), id = interaction.id, key = interaction.guildId + ':' + interaction.user.id
    if (seen.has(id)) return false
    if (seen.size >= 4096) for (const [k,v] of seen) if(stamp-v>60000)seen.delete(k)
    if (seen.size>=4096) return false
    seen.set(id,stamp)
    let window=limits.get(key)
    if (!window || stamp-window.start>10000) {
      if (limits.size>=4096)for(const [k,v]of limits)if(stamp-v.start>10000)limits.delete(k)
      if(limits.size>=4096&&!limits.has(key))return false
      window={start:stamp,count:0};limits.set(key,window)
    }
    return ++window.count<=8
  }

  async function handleInteraction(interaction) {
    if (closed || !interaction.isButton?.() || !interaction.customId?.startsWith(PREFIX)) return
    try {
      // Acknowledge before REST permission checks. If Discord rejected the
      // acknowledgment, don't execute any command.
      await interaction.deferReply({ flags:64 })
    } catch { return }
    const respond = content => interaction.editReply({content,allowedMentions:{parse:[]}})
    try {
      const parts=interaction.customId.split(':')
      const [,nonce,generation,action] = parts
      const entry=entries.get(interaction.guildId)
      const discordUserId=interaction.user?.id
      if (parts.length!==4 || !/^\d+$/.test(generation||'') || !entry || entry.failed || entry.nonce!==nonce || !ACTIONS.has(action) ||
        entry.channelId!==interaction.channelId || entry.message?.id!==interaction.message?.id ||
        !ID.test(discordUserId) || interaction.user.bot || !allowedInteraction(interaction)) throw denied()
      await textChannel(entry.guildId,entry.channelId,discordUserId)
      const session=await live(entry)
      const actor=await authorize({session,discordUserId,guildId:entry.guildId,channelId:entry.channelId,action})
      if(!actor || entries.get(entry.guildId)!==entry)throw denied()
      if(action==='queue')return await respond(formatQueue(session))
      const currentGeneration=Number.isSafeInteger(session.trackGeneration)?session.trackGeneration:0
      const playing=session.playing===true||session.status==='reconnecting'
      if(Number(generation)!==currentGeneration || action==='vote-skip'&&session.jam?.mode!=='vote')throw denied()
      // A stale Pause button cannot become Resume (or vice versa).
      if(action==='pause'&&!playing || action==='resume'&&playing) return await respond('Состояние уже изменилось.')
      await command({actor, session, action, discordUserId, interactionId:interaction.id})
      await respond('Команда принята.')
    }catch{await respond('Команда недоступна или срок её действия истёк.').catch(()=>{})}
  }

  const interactionListener=interaction=>{handleInteraction(interaction).catch(()=>{})}
  client.on('interactionCreate',interactionListener)
  async function close() {
    closed=true
    client.off('interactionCreate',interactionListener)
    await Promise.allSettled([...configurationLocks.values()])
    await Promise.allSettled([...entries.values()].map(disableEntry))
    limits.clear();seen.clear()
  }
  return {setChannel,listChannels,disableFor,disable,getConfig,publish,handleInteraction,close}
}
