import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdirSync, openSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const API = 'https://discord.com/api/v10'
const OAUTH = 'https://discord.com/oauth2/authorize'
const SCOPES = ['identify', 'guilds']
const STATE_TTL = 10 * 60 * 1000
const ID_RE = /^\d{17,20}$/
const FLOW_RE = /^[a-zA-Z0-9_-]{43}$/
const MAX_FLOWS = 10000
const MAX_GUILD_PAGES = 10
const INVITE_PERMISSIONS = String((1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 16n) | (1n << 20n) | (1n << 21n))
const error = (status, message) => Object.assign(new Error(message), { status })
const stateDigest = value => createHash('sha256').update(value).digest('hex')

const DEFAULT_SETTINGS = Object.freeze({ defaultVolume: 0.5, idleTimeout: 60, autoLeave: true, autoCurrent: true })
const VALID_SETTING = Object.freeze({
  defaultVolume: value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1,
  idleTimeout: value => Number.isInteger(value) && value >= 10 && value <= 3600,
  autoLeave: value => typeof value === 'boolean',
  autoCurrent: value => typeof value === 'boolean',
})

function validatedSettingsPatch(patch) {
  if (!patch || typeof patch !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(patch))) {
    throw error(400, 'Некорректные настройки Discord')
  }
  const clean = {}
  for (const name of Reflect.ownKeys(patch)) {
    if (!Object.hasOwn(VALID_SETTING, name)) throw error(400, 'Неизвестная настройка Discord')
    const entry = Object.getOwnPropertyDescriptor(patch, name)
    if (!entry || !Object.hasOwn(entry, 'value') || !VALID_SETTING[name](entry.value)) {
      throw error(400, 'Некорректное значение настройки Discord: ' + name)
    }
    clean[name] = entry.value
  }
  return clean
}


function requireString(value, name, maxLength = 256) {
  if (typeof value !== 'string' || !value || value.length > maxLength) throw error(400, `Invalid ${name}`)
  return value
}

function keyBytes(input) {
  const key = Buffer.isBuffer(input) ? Buffer.from(input)
    : typeof input === 'string' && /^[a-fA-F0-9]{64}$/.test(input)
      ? Buffer.from(input, 'hex')
      : typeof input === 'string' && /^[A-Za-z0-9+/_-]{43}=?$/.test(input)
        ? Buffer.from(input, 'base64') : Buffer.alloc(0)
  if (key.length !== 32) throw new Error('DISCORD_TOKEN_KEY must be a 32-byte key (hex or base64)')
  return key
}

function seal(key, userId, data) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from('esll-discord-v1:' + userId))
  return Buffer.concat([iv, cipher.update(JSON.stringify(data), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url')
}

function open(key, userId, encoded) {
  try {
    const bytes = Buffer.from(encoded, 'base64url')
    if (bytes.length < 29) throw Error()
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
    decipher.setAAD(Buffer.from('esll-discord-v1:' + userId))
    decipher.setAuthTag(bytes.subarray(-16))
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8'))
  } catch {
    throw error(503, 'Не удалось прочитать авторизацию Discord. Проверьте конфигурацию сервера.')
  }
}

function avatarUrl(id, hash) {
  return typeof hash === 'string' && /^(?:a_)?[0-9a-f]{32}$/i.test(hash)
    ? `https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=128` : null
}

function profile(user) {
  if (!ID_RE.test(user?.id || '') || typeof user?.username !== 'string') throw error(502, 'Discord вернул недоступный профиль')
  return {
    id: user.id,
    username: user.username.slice(0, 80),
    globalName: typeof user.global_name === 'string' ? user.global_name.slice(0, 80) : null,
    avatar: typeof user.avatar === 'string' && /^(?:a_)?[a-f0-9]{32}$/i.test(user.avatar) ? user.avatar : null,
    avatarUrl: avatarUrl(user.id, user.avatar),
  }
}

function publicGuild(guild) {
  if (!ID_RE.test(guild?.id || '') || typeof guild?.name !== 'string') throw error(502, 'Discord вернул недоступный сервер')
  const icon = typeof guild.icon === 'string' && /^(?:a_)?[0-9a-f]{32}$/i.test(guild.icon) ? guild.icon : null
  return {
    id: guild.id,
    name: guild.name.slice(0, 100),
    icon,
    iconUrl: icon ? `https://cdn.discordapp.com/icons/${guild.id}/${icon}.png?size=128` : null,
    owner: guild.owner === true,
    permissions: typeof guild.permissions === 'string' && /^\d{1,32}$/.test(guild.permissions) ? guild.permissions : '0',
  }
}

/**
 * Server-only Discord OAuth account service. All identity arguments MUST be supplied
 * by an authenticated ESLL ID session (never trust request JSON for userId or sid).
 * Keep one instance per web server. Tokens are never returned by public methods.
 * fetchImpl and now are injectable for deterministic offline tests.
 */
export function createDiscordAuth({
  dataDir, clientId, clientSecret, redirectUri, tokenKey,
  fetchImpl = globalThis.fetch, now = Date.now, defaults = {},
}) {
  const settingsDefaults = Object.freeze({ ...DEFAULT_SETTINGS, ...validatedSettingsPatch(defaults) })
  if (!ID_RE.test(clientId || '') || typeof clientSecret !== 'string' || !clientSecret) {
    throw new Error('Set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET')
  }
  const redirect = new URL(redirectUri)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname)
  if ((redirect.protocol !== 'https:' && !(local && redirect.protocol === 'http:')) ||
      redirect.username || redirect.password || redirect.search || redirect.hash ||
      redirect.pathname !== '/api/discord/callback') {
    throw new Error('DISCORD_REDIRECT_URI must be an HTTPS /api/discord/callback URL (HTTP allowed only on loopback)')
  }
  const key = keyBytes(tokenKey)
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const file = join(dataDir, 'discord-auth.sqlite')
  // SQLite creates auxiliary files with the database's permission mode.
  closeSync(openSync(file, 'a', 0o600))
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS discord_links (
      user_id TEXT PRIMARY KEY,
      discord_id TEXT NOT NULL UNIQUE,
      profile_json TEXT NOT NULL,
      encrypted_tokens TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS discord_oauth_flows (
      state_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      sid TEXT NOT NULL,
      encrypted_verifier TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS discord_flow_expiration ON discord_oauth_flows(expires_at);
    CREATE INDEX IF NOT EXISTS discord_flow_owner ON discord_oauth_flows(user_id, sid);
    CREATE TABLE IF NOT EXISTS discord_preferences (
      user_id TEXT PRIMARY KEY,
      default_volume REAL CHECK (default_volume BETWEEN 0.0 AND 1.0),
      idle_timeout INTEGER CHECK (typeof(idle_timeout) = 'integer' AND idle_timeout BETWEEN 10 AND 3600 OR idle_timeout IS NULL),
      auto_leave INTEGER CHECK (auto_leave IN (0, 1)),
      auto_current INTEGER CHECK (auto_current IN (0, 1))
    );
  `)
  const selectSettings = db.prepare('SELECT default_volume, idle_timeout, auto_leave, auto_current FROM discord_preferences WHERE user_id = ?')
  const upsertSettings = db.prepare(`
    INSERT INTO discord_preferences (user_id, default_volume, idle_timeout, auto_leave, auto_current)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      default_volume = COALESCE(excluded.default_volume, discord_preferences.default_volume),
      idle_timeout = COALESCE(excluded.idle_timeout, discord_preferences.idle_timeout),
      auto_leave = COALESCE(excluded.auto_leave, discord_preferences.auto_leave),
      auto_current = COALESCE(excluded.auto_current, discord_preferences.auto_current)
  `)
  const getLink = db.prepare('SELECT * FROM discord_links WHERE user_id = ?')
  const byDiscordId = db.prepare('SELECT user_id FROM discord_links WHERE discord_id = ?')
  const putLink = db.prepare(`
    INSERT INTO discord_links (user_id, discord_id, profile_json, encrypted_tokens, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET discord_id=excluded.discord_id,
      profile_json=excluded.profile_json, encrypted_tokens=excluded.encrypted_tokens, updated_at=excluded.updated_at
  `)
  const removeLink = db.prepare('DELETE FROM discord_links WHERE user_id = ?')
  const deleteExpired = db.prepare('DELETE FROM discord_oauth_flows WHERE expires_at <= ?')
  const deleteOwnerFlows = db.prepare('DELETE FROM discord_oauth_flows WHERE user_id = ?')
  const deleteSessionFlows = db.prepare('DELETE FROM discord_oauth_flows WHERE user_id = ? AND sid = ?')
  const addFlow = db.prepare('INSERT INTO discord_oauth_flows VALUES (?, ?, ?, ?, ?)')
  const takeFlow = db.prepare('DELETE FROM discord_oauth_flows WHERE state_hash = ? AND user_id = ? AND sid = ? AND expires_at > ? RETURNING encrypted_verifier')
  const countFlows = db.prepare('SELECT count(*) AS n FROM discord_oauth_flows')
  const locks = new Map()

  function locked(userId, fn) {
    const prev = locks.get(userId) || Promise.resolve()
    const task = prev.catch(() => {}).then(fn)
    locks.set(userId, task)
    return task.finally(() => { if (locks.get(userId) === task) locks.delete(userId) })
  }

  async function request(url, init) {
    let resp
    try {
      resp = await fetchImpl(url, {
        ...init, redirect: 'error', signal: AbortSignal.timeout(12000),
      })
    } catch { throw error(502, 'Нет связи с Discord') }
    if (resp.status === 401) throw error(401, 'Авторизация Discord истекла')
    if (resp.status === 429) throw error(429, 'Discord временно ограничил запросы. Повторите позже.')
    if (!resp.ok) throw error(resp.status === 400 ? 400 : 502, 'Discord отклонил запрос')
    return resp
  }

  async function tokenRequest(form) {
    const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')
    const resp = await request(API + '/oauth2/token', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
    })
    let token
    try { token = await resp.json() } catch { throw error(502, 'Некорректный ответ Discord') }
    return token
  }

  function normalizeToken(raw, previous = null) {
    const scope = typeof raw?.scope === 'string' ? raw.scope.split(/\s+/) : previous?.scope
    const refreshToken = raw?.refresh_token || previous?.refreshToken
    const expiresIn = Number(raw?.expires_in)
    if (typeof raw?.access_token !== 'string' || !raw.access_token || typeof refreshToken !== 'string' ||
      !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0 ||
      !Array.isArray(scope) || !SCOPES.every(s => scope.includes(s)) ||
      (raw.token_type !== undefined && String(raw.token_type).toLowerCase() !== 'bearer')) {
      throw error(502, 'Discord не предоставил необходимую авторизацию')
    }
    return { accessToken: raw.access_token, refreshToken, expiresAt: now() + expiresIn * 1000, scope }
  }

  async function apiGet(path, accessToken) {
    const response = await request(API + path, { method: 'GET', headers: { Authorization: 'Bearer ' + accessToken } })
    try { return await response.json() } catch { throw error(502, 'Некорректный ответ Discord') }
  }

  function start({ userId, sid }) {
    requireString(userId, 'userId')
    requireString(sid, 'sid')
    deleteExpired.run(now())
    deleteSessionFlows.run(userId, sid)
    if (countFlows.get().n >= MAX_FLOWS) throw error(429, 'Слишком много попыток авторизации')
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    addFlow.run(stateDigest(state), userId, sid, seal(key, userId, { verifier }), now() + STATE_TTL)
    const params = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirect.href,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      scope: SCOPES.join(' '), state, prompt: 'consent',
    })
    return { authUrl: OAUTH + '?' + params }
  }

  async function callback({ code, state, userId, sid }) {
    requireString(userId, 'userId')
    requireString(sid, 'sid')
    requireString(code, 'code', 2048)
    if (typeof state !== 'string' || !FLOW_RE.test(state)) throw error(400, 'Сессия авторизации Discord недействительна')
    return locked(userId, async () => {
      // Atomic, one-time consumption. Invalid session attempts cannot burn the valid flow.
      const flow = takeFlow.get(stateDigest(state), userId, sid, now())
      if (!flow) throw error(400, 'Сессия авторизации Discord истекла или не совпадает')
      const { verifier } = open(key, userId, flow.encrypted_verifier)
      const token = normalizeToken(await tokenRequest({
        grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect.href,
      }))
      const identity = profile(await apiGet('/users/@me', token.accessToken))
      const owner = byDiscordId.get(identity.id)
      if (owner && owner.user_id !== userId) throw error(409, 'Этот аккаунт Discord уже связан с другим ESLL ID')
      const previous = getLink.get(userId)
      if (previous && previous.discord_id !== identity.id) throw error(409, 'Сначала отключите прежний аккаунт Discord')
      // A separate user may finish linking the same Discord ID concurrently.
      // The UNIQUE constraint is enforced independently of the in-memory locks.
      try {
        putLink.run(userId, identity.id, JSON.stringify(identity), seal(key, userId, token), now())
      } catch (e) {
        if (e.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint/.test(e.message)) throw error(409, 'Этот аккаунт Discord уже связан')
        throw e
      }
      return identity
    })
  }

  function me(userId) {
    const row = getLink.get(requireString(userId, 'userId'))
    return row ? JSON.parse(row.profile_json) : null
  }

  async function refresh(row, previous) {
    let token
    try {
      token = normalizeToken(await tokenRequest({grant_type: 'refresh_token', refresh_token: previous.refreshToken}), previous)
    } catch (e) {
      if (e.status === 400 || e.status === 401) throw error(401, 'Подключите Discord заново')
      throw e
    }
    putLink.run(row.user_id, row.discord_id, row.profile_json, seal(key, row.user_id, token), now())
    return token
  }

  async function authorized(userId, work) {
    requireString(userId, 'userId')
    return locked(userId, async () => {
      const row = getLink.get(userId)
      if (!row) throw error(401, 'Сначала подключите Discord')
      let t = open(key, userId, row.encrypted_tokens)
      if (t.expiresAt <= now() + 30000) t = await refresh(row, t)
      try { return await work(t.accessToken) } catch (e) {
        if (e.status !== 401) throw e
        t = await refresh(row, t)
        return work(t.accessToken)
      }
    })
  }

  async function guilds(userId) {
    return authorized(userId, async token => {
      const result = []
      const seen = new Set()
      let after
      for (let i = 0; i < MAX_GUILD_PAGES; i++) {
        const query = new URLSearchParams({ limit: '200', ...(after ? { after } : {}) })
        const page = await apiGet('/users/@me/guilds?' + query, token)
        if (!Array.isArray(page) || page.length > 200) throw error(502, 'Некорректный список серверов Discord')
        for (const raw of page) {
          const g = publicGuild(raw)
          if (!seen.has(g.id)) { result.push(g); seen.add(g.id) }
        }
        if (page.length < 200) return result
        const next = page.reduce((max, g) => BigInt(g.id) > BigInt(max) ? g.id : max, '0')
        if (after && BigInt(next) <= BigInt(after)) throw error(502, 'Некорректная пагинация Discord')
        after = next
      }
      throw error(502, 'Получен слишком большой список серверов Discord')
    })
  }

  async function unlink(userId) {
    requireString(userId, 'userId')
    return locked(userId, async () => {
      deleteOwnerFlows.run(userId)
      const row = getLink.get(userId)
      if (!row) return { ok: true, revoked: true }
      const t = open(key, userId, row.encrypted_tokens)
      const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')
      let revoked = false
      try {
        await request(API + '/oauth2/token/revoke', {
          method: 'POST',
          headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: t.refreshToken, token_type_hint: 'refresh_token' }),
        })
        revoked = true
      } catch (e) {
        // Explicit local disconnection remains possible if Discord is offline. The
        // caller should tell the user to revoke consent in Discord when revoked=false.
      }
      removeLink.run(userId)
      return { ok: true, revoked }
    })
  }

  // Preferences belong to the authenticated ESLL user, not to an arbitrary
  // Discord account or browser. Unset values track the operator's defaults.
  function getSettings(userId) {
    const row = selectSettings.get(requireString(userId, 'userId'))
    return {
      defaultVolume: row?.default_volume ?? settingsDefaults.defaultVolume,
      idleTimeout: row?.idle_timeout ?? settingsDefaults.idleTimeout,
      autoLeave: row?.auto_leave == null ? settingsDefaults.autoLeave : row.auto_leave === 1,
      autoCurrent: row?.auto_current == null ? settingsDefaults.autoCurrent : row.auto_current === 1,
    }
  }

  function setSettings(userId, patch) {
    requireString(userId, 'userId')
    const clean = validatedSettingsPatch(patch)
    if (Object.keys(clean).length) {
      upsertSettings.run(userId, clean.defaultVolume ?? null, clean.idleTimeout ?? null,
        clean.autoLeave === undefined ? null : Number(clean.autoLeave),
        clean.autoCurrent === undefined ? null : Number(clean.autoCurrent))
    }
    return getSettings(userId)
  }

  // Internal only: map authenticated Discord interaction actors to their ESLL account.
  function ownerForDiscordId(discordId) {
    if (typeof discordId !== 'string' || !ID_RE.test(discordId)) return null
    return byDiscordId.get(discordId)?.user_id || null
  }

  function invite() {
    return OAUTH + '?' + new URLSearchParams({
      client_id: clientId, scope: 'bot', permissions: INVITE_PERMISSIONS, integration_type: '0',
    })
  }

  return { start, callback, me, guilds, unlink, invite, ownerForDiscordId, getSettings, setSettings, close: () => db.close() }
}
