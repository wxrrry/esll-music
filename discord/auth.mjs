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
const MAX_DETACHED_FLOWS = 1000
const MAX_SWEEP_REVOKES = 8
const MAX_GRANT_OPS = 32
const MAX_GUILD_PAGES = 10
const INVITE_PERMISSIONS = String((1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 16n) | (1n << 20n) | (1n << 21n))
const error = (status, message) => Object.assign(new Error(message), { status })
const stateDigest = value => createHash('sha256').update(value).digest('hex')

// Only these fixed diagnostics may leave the grant service. Never surface OAuth
// response bodies, provider error descriptions, callback parameters or fetch causes.
const AUTH_FAILURE_MESSAGES = Object.freeze({
  declined: 'Вы отменили разрешение в Discord. Начните привязку заново.',
  token_timeout: 'Сервер ESLL не дождался ответа Discord при обмене кода авторизации.',
  token_network: 'Сервер ESLL не смог установить соединение с Discord для обмена кода.',
  token_client_rejected: 'Discord отклонил учётные данные OAuth-приложения. Проверьте Client ID и Client Secret на сервере.',
  token_grant_rejected: 'Discord отклонил код авторизации. Проверьте Redirect URI и начните привязку заново.',
  token_rejected: 'Discord отказал в обмене кода авторизации.',
  token_invalid: 'Discord вернул неполные или некорректные данные авторизации.',
  profile_timeout: 'Сервер ESLL не дождался ответа Discord при получении профиля.',
  profile_network: 'Сервер ESLL не смог соединиться с Discord для получения профиля.',
  profile_rejected: 'Discord отклонил запрос профиля авторизованного аккаунта.',
  profile_invalid: 'Discord вернул некорректные данные профиля.',
  account_conflict: 'Этот аккаунт Discord или ESLL ID уже привязан.',
  busy: 'Discord или сервер ESLL временно ограничил запросы. Повторите попытку позднее.',
  server_error: 'Сервер ESLL не смог завершить привязку Discord.',
})

export function publicDiscordAuthFailure(errorOrReason) {
  const candidate = typeof errorOrReason === 'string' ? errorOrReason : errorOrReason?.authFailure
  const reason = typeof candidate === 'string' && Object.hasOwn(AUTH_FAILURE_MESSAGES, candidate)
    ? candidate : 'server_error'
  return { reason, message: AUTH_FAILURE_MESSAGES[reason] }
}

function authFailure(reason, status = 502) {
  const diagnostic = publicDiscordAuthFailure(reason)
  return Object.assign(error(status, diagnostic.message), { authFailure: diagnostic.reason })
}

function isTimeout(err) {
  return ['TimeoutError', 'AbortError'].includes(err?.name) ||
    ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(err?.code) ||
    ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(err?.cause?.code)
}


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
  if (typeof user?.id !== 'string' || !ID_RE.test(user.id) || typeof user?.username !== 'string' || !user.username.trim()) throw authFailure('profile_invalid')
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
    CREATE TABLE IF NOT EXISTS discord_detached_flows (
      flow_hash TEXT PRIMARY KEY,
      state_hash TEXT UNIQUE,
      user_id TEXT NOT NULL UNIQUE,
      phase TEXT NOT NULL CHECK (phase IN ('authorizing', 'exchanging', 'ready')),
      encrypted_verifier TEXT,
      discord_id TEXT UNIQUE,
      encrypted_grant TEXT,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS discord_detached_expiration ON discord_detached_flows(expires_at);

    -- Failure tombstones contain only a hashed flow handle, its ESLL owner,
    -- a fixed diagnostic enum and the original transaction expiry; no grant.
    CREATE TABLE IF NOT EXISTS discord_detached_failures (
      flow_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      reason TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS discord_detached_failure_expiration ON discord_detached_failures(expires_at);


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
  const webFlowMode = db.prepare('SELECT 1 FROM discord_oauth_flows WHERE state_hash = ? AND expires_at > ?')
  const detachedFlowMode = db.prepare("SELECT 1 FROM discord_detached_flows WHERE state_hash = ? AND phase = 'authorizing' AND expires_at > ?")
  const detachedForUser = db.prepare('SELECT * FROM discord_detached_flows WHERE user_id = ?')
  const detachedByDiscord = db.prepare('SELECT flow_hash FROM discord_detached_flows WHERE discord_id = ?')
  const detachedGet = db.prepare('SELECT * FROM discord_detached_flows WHERE flow_hash = ? AND user_id = ?')
  const detachedCount = db.prepare('SELECT count(*) AS n FROM discord_detached_flows')
  const detachedAdd = db.prepare(`
    INSERT INTO discord_detached_flows (flow_hash, state_hash, user_id, phase, encrypted_verifier, expires_at)
    VALUES (?, ?, ?, 'authorizing', ?, ?)
  `)
  const detachedClaim = db.prepare(`
    UPDATE discord_detached_flows SET phase = 'exchanging', state_hash = NULL
    WHERE state_hash = ? AND phase = 'authorizing' AND expires_at > ?
    RETURNING *
  `)
  const detachedStage = db.prepare(`
    UPDATE discord_detached_flows SET phase = 'ready', encrypted_verifier = NULL, discord_id = ?, encrypted_grant = ?
    WHERE flow_hash = ? AND user_id = ? AND phase = 'exchanging' AND expires_at > ?
  `)
  const detachedTake = db.prepare('DELETE FROM discord_detached_flows WHERE flow_hash = ? AND user_id = ? RETURNING *')
  const detachedTakeUser = db.prepare('DELETE FROM discord_detached_flows WHERE user_id = ? RETURNING *')
  const failureGet = db.prepare('SELECT reason FROM discord_detached_failures WHERE flow_hash = ? AND user_id = ? AND expires_at > ?')
  const failureDelete = db.prepare('DELETE FROM discord_detached_failures WHERE flow_hash = ? AND user_id = ?')
  const failureDeleteUser = db.prepare('DELETE FROM discord_detached_failures WHERE user_id = ?')
  const failureExpire = db.prepare('DELETE FROM discord_detached_failures WHERE expires_at <= ?')
  const failureCount = db.prepare('SELECT count(*) AS n FROM discord_detached_failures')
  const failureEvict = db.prepare('DELETE FROM discord_detached_failures WHERE flow_hash = (SELECT flow_hash FROM discord_detached_failures ORDER BY expires_at LIMIT 1)')
  const failureAdd = db.prepare(`
    INSERT INTO discord_detached_failures (flow_hash,user_id,reason,expires_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET flow_hash=excluded.flow_hash,reason=excluded.reason,expires_at=excluded.expires_at
  `)

  const detachedExpireUnstaged = db.prepare("DELETE FROM discord_detached_flows WHERE expires_at <= ? AND phase <> 'ready'")
  const detachedExpiredReady = db.prepare("SELECT flow_hash FROM discord_detached_flows WHERE expires_at <= ? AND phase = 'ready' ORDER BY expires_at LIMIT ?")
  const detachedTakeExpired = db.prepare("DELETE FROM discord_detached_flows WHERE flow_hash = ? AND expires_at <= ? AND phase = 'ready' RETURNING *")
  const insertLink = db.prepare('INSERT INTO discord_links (user_id, discord_id, profile_json, encrypted_tokens, updated_at) VALUES (?, ?, ?, ?, ?)')
  const detachedAad = (row) => JSON.stringify(['detached-v1', row.user_id, row.flow_hash])
  let sweepRevokes = 0

  const locks = new Map()
  // Identity is unknown before a code exchange. Serialize grant issuance and
  // revocation, with a bounded queue, to ensure a delayed revoke cannot invalidate
  // a subsequently issued authorization for the same Discord user/app.
  let grantTail = Promise.resolve(), grantCount = 0
  function grantOperation(fn) {
    if (grantCount >= MAX_GRANT_OPS) return Promise.reject(authFailure('busy',429))
    grantCount++
    const task = grantTail.then(fn)
    grantTail = task.catch(() => {})
    return task.finally(() => { grantCount-- })
  }


  function locked(userId, fn) {
    const prev = locks.get(userId) || Promise.resolve()
    const task = prev.catch(() => {}).then(fn)
    locks.set(userId, task)
    return task.finally(() => { if (locks.get(userId) === task) locks.delete(userId) })
  }

  async function request(url, init, stage = '') {
    let resp
    try {
      resp = await fetchImpl(url, {
        ...init, redirect: 'error', signal: AbortSignal.timeout(12000),
      })
    } catch (e) {
      if (stage === 'token' || stage === 'profile') throw authFailure(stage + (isTimeout(e) ? '_timeout' : '_network'))
      throw error(502, 'Нет связи с Discord')
    }
    if (resp.status === 429) throw authFailure('busy',429)
    if (!resp.ok && stage === 'token') {
      // Only map well-known OAuth codes to our own fixed enums. Never include a
      // provider body, description, arbitrary code or response header in output.
      let providerCode = null
      try {
        const data = await resp.json()
        if (typeof data?.error === 'string') providerCode = data.error
      } catch {}
      const reason = providerCode === 'invalid_client' ? 'token_client_rejected'
        : providerCode === 'invalid_grant' ? 'token_grant_rejected'
          : resp.status === 401 ? 'token_client_rejected' : 'token_rejected'
      throw authFailure(reason, resp.status === 400 || resp.status === 401 ? resp.status : 502)
    }
    if (!resp.ok && stage === 'profile') throw authFailure('profile_rejected', resp.status === 401 ? 401 : 502)
    if (resp.status === 401) throw error(401, 'Авторизация Discord истекла')
    if (!resp.ok) throw error(resp.status === 400 ? 400 : 502, 'Discord отклонил запрос')
    return resp
  }

  async function tokenRequest(form) {
    const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')
    const resp = await request(API + '/oauth2/token', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
    }, 'token')
    let token
    try { token = await resp.json() } catch (e) { throw authFailure(isTimeout(e) ? 'token_timeout' : 'token_invalid') }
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
      throw authFailure('token_invalid')
    }
    return { accessToken: raw.access_token, refreshToken, expiresAt: now() + expiresIn * 1000, scope }
  }

  async function apiGet(path, accessToken) {
    const isProfile = path === '/users/@me'
    const response = await request(API + path, { method: 'GET', headers: { Authorization: 'Bearer ' + accessToken } }, isProfile ? 'profile' : '')
    try { return await response.json() } catch (e) {
      if (isProfile) throw authFailure(isTimeout(e) ? 'profile_timeout' : 'profile_invalid')
      throw error(502, 'Некорректный ответ Discord')
    }
  }

  function authorizeUrl(state, verifier) {
    const params = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirect.href,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      scope: SCOPES.join(' '), state, prompt: 'consent',
    })
    return OAUTH + '?' + params
  }

  async function revokeToken(refreshToken) {
    if (typeof refreshToken !== 'string' || !refreshToken) return false
    const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')
    try {
      await request(API + '/oauth2/token/revoke', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken, token_type_hint: 'refresh_token' }),
      })
      return true
    } catch { return false }
  }

  async function revokeStaged(row) {
    if (!row?.encrypted_grant || row.phase !== 'ready') return true
    try {
      const { identity, token } = open(key, detachedAad(row), row.encrypted_grant)
      // A newer attempt may be underway on the original ESLL subject. Check
      // again inside the grant queue, and never revoke an extant linked/staged grant.
      return await grantOperation(async () => {
        if (detachedForUser.get(row.user_id) || byDiscordId.get(identity.id) || detachedByDiscord.get(identity.id)) return false
        return revokeToken(token.refreshToken)
      })
    } catch { return false }
  }

  function sweepDetached() {
    failureExpire.run(now())
    detachedExpireUnstaged.run(now())
    const capacity = MAX_SWEEP_REVOKES - sweepRevokes
    if (capacity <= 0) return
    for (const { flow_hash } of detachedExpiredReady.all(now(), capacity)) {
      const row = detachedTakeExpired.get(flow_hash, now())
      if (!row) continue
      sweepRevokes++
      // Never retain an expired grant indefinitely or trigger an unbounded
      // request burst. Best-effort remote revocation, with no logging of tokens.
      void revokeStaged(row).finally(() => { sweepRevokes-- }).catch(() => {})
    }
  }

  function startDetached(userId) {
    if (getLink.get(userId)) throw error(409, 'Сначала отключите прежний аккаунт Discord')
    sweepDetached()
    if (detachedForUser.get(userId)) throw error(409, 'Завершите или отмените предыдущую привязку Discord')
    if (detachedCount.get().n >= MAX_DETACHED_FLOWS) throw error(429, 'Слишком много попыток авторизации')
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const flowId = randomBytes(32).toString('base64url')
    const row = { flow_hash: stateDigest(flowId), user_id: userId }
    try {
      detachedAdd.run(row.flow_hash, stateDigest(state), userId, seal(key, detachedAad(row), { verifier }), now() + STATE_TTL)
    } catch (e) {
      if (e.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint/.test(e.message)) throw error(409, 'Завершите или отмените предыдущую привязку Discord')
      throw e
    }
    failureDeleteUser.run(userId)
    return { authUrl: authorizeUrl(state, verifier), flowId }
  }

  function start({ userId, sid, mode = 'web', restart = false }) {
    requireString(userId, 'userId')
    if (mode === 'detached') {
      if (sid !== undefined && sid !== null && sid !== '' || typeof restart !== 'boolean') {
        throw error(400, 'Недопустимый способ авторизации Discord')
      }
      if (!restart) return startDetached(userId)
      // Explicit native retry after process restart/lost handle, never from poll.
      // Supersede only this verified subject's transaction. A late old callback
      // still cannot write to the new random handle and will discard its grant.
      return locked(userId, async () => {
        if (getLink.get(userId)) throw error(409, 'Сначала отключите прежний аккаунт Discord')
        const previous = detachedTakeUser.get(userId)
        await revokeStaged(previous)
        return startDetached(userId)
      })
    }
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    if (mode !== 'web') throw error(400, 'Недопустимый способ авторизации Discord')
    requireString(sid, 'sid')
    deleteExpired.run(now())
    deleteSessionFlows.run(userId, sid)
    if (countFlows.get().n >= MAX_FLOWS) throw error(429, 'Слишком много попыток авторизации')
    addFlow.run(stateDigest(state), userId, sid, seal(key, userId, { verifier }), now() + STATE_TTL)
    return { authUrl: authorizeUrl(state, verifier) }
  }

  // Server-only dispatcher: a detached callback is not granted an ESLL identity.
  // It can stage a grant; only the separately authenticated local app can link it.
  function callbackMode(state) {
    if (typeof state !== 'string' || !FLOW_RE.test(state)) return null
    const hash = stateDigest(state)
    if (detachedFlowMode.get(hash, now())) return 'detached'
    if (webFlowMode.get(hash, now())) return 'web'
    return null
  }

  function recordDetachedFailure(flow, errorOrReason) {
    const row = detachedTake.get(flow.flow_hash, flow.user_id)
    if (!row || row.expires_at <= now() || detachedForUser.get(flow.user_id)) return
    const { reason } = publicDiscordAuthFailure(errorOrReason)
    failureExpire.run(now())
    // Keep an explicit bound even if many distinct authenticated users fail in
    // a short window. Each user may retain at most one diagnostic.
    if (failureCount.get().n >= MAX_DETACHED_FLOWS) failureEvict.run()
    failureAdd.run(row.flow_hash, row.user_id, reason, row.expires_at)
  }

  async function detachedCallback({ code, state, userId, sid, error: oauthError }) {
    if (userId || sid) throw error(400, 'Недопустимый способ авторизации Discord')
    if (typeof state !== 'string' || !FLOW_RE.test(state)) throw error(400, 'Сессия авторизации Discord недействительна')
    // Claim exactly once, independently of browser cookies or caller-controlled ESLL identity.
    const flow = detachedClaim.get(stateDigest(state), now())
    if (!flow) throw error(400, 'Сессия авторизации Discord истекла или не совпадает')
    if (oauthError) {
      const reason = oauthError === 'access_denied' ? 'declined' : 'server_error'
      recordDetachedFailure(flow, reason)
      return { status: 'failed', reason }
    }
    if (typeof code !== 'string' || !code || code.length > 2048) {
      recordDetachedFailure(flow, 'token_invalid')
      throw authFailure('token_invalid',400)
    }
    try {
      return await grantOperation(async () => {
        let token, identity
        try {
          const active = detachedGet.get(flow.flow_hash, flow.user_id)
          if (!active || active.phase !== 'exchanging' || active.expires_at <= now()) {
            throw error(400, 'Сессия авторизации Discord истекла или была отменена')
          }
          const { verifier } = open(key, detachedAad(flow), flow.encrypted_verifier)
          token = normalizeToken(await tokenRequest({
            grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect.href,
          }))
          identity = profile(await apiGet('/users/@me', token.accessToken))
          if (getLink.get(flow.user_id) || byDiscordId.get(identity.id) || detachedByDiscord.get(identity.id)) {
            throw authFailure('account_conflict',409)
          }
          const grant = seal(key, detachedAad(flow), { identity, token })
          let changed
          try {
            changed = detachedStage.run(identity.id, grant, flow.flow_hash, flow.user_id, now()).changes
          } catch (e) {
            if (e.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint/.test(e.message)) throw authFailure('account_conflict',409)
            throw e
          }
          if (!changed) throw error(400, 'Сессия авторизации Discord истекла или была отменена')
          return { status: 'ready' }
        } catch (e) {
          recordDetachedFailure(flow, e)
          // If the app already restarted, discard this stale grant locally
          // instead of revoking the user's new authorization. Also never revoke
          // another user's linked or staged grant for the same Discord account.
          if (token && identity && !detachedForUser.get(flow.user_id) &&
              !byDiscordId.get(identity.id) && !detachedByDiscord.get(identity.id)) {
            await revokeToken(token.refreshToken)
          }
          throw e
        }
      })
    } catch (e) {
      // If the bounded grant queue rejected admission, the state is still spent.
      recordDetachedFailure(flow, e)
      throw e
    }
  }

  function pending(userId, flowId) {
    requireString(userId, 'userId')
    if (typeof flowId !== 'string' || !FLOW_RE.test(flowId)) throw error(400, 'Некорректная сессия Discord')
    const hash = stateDigest(flowId)
    const row = detachedGet.get(hash, userId)
    if (!row) {
      const failure = failureGet.get(hash, userId, now())
      if (failure) return { status: 'failed', reason: publicDiscordAuthFailure(failure.reason).reason }
      return { status: 'expired' }
    }
    if (row.expires_at <= now()) {
      sweepDetached()
      return { status: 'expired' }
    }
    if (row.phase !== 'ready') return { status: 'authorizing' }
    const { identity } = open(key, detachedAad(row), row.encrypted_grant)
    // Only the authenticated initiating ESLL subject can see candidate identity.
    return { status: 'ready', account: identity }
  }

  async function confirm(userId, flowId, discordId) {
    requireString(userId, 'userId')
    if (typeof flowId !== 'string' || !FLOW_RE.test(flowId) || typeof discordId !== 'string' || !ID_RE.test(discordId)) {
      throw error(400, 'Некорректная сессия или аккаунт Discord')
    }
    return locked(userId, () => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const row = detachedGet.get(stateDigest(flowId), userId)
        if (!row || row.phase !== 'ready' || row.expires_at <= now()) throw error(409, 'Привязка Discord не готова или истекла')
        const { identity, token } = open(key, detachedAad(row), row.encrypted_grant)
        if (identity.id !== discordId || row.discord_id !== discordId) throw error(400, 'Не совпадает подтверждаемый аккаунт Discord')
        if (getLink.get(userId) || byDiscordId.get(discordId)) throw error(409, 'Привязка Discord уже существует')
        insertLink.run(userId, discordId, JSON.stringify(identity), seal(key, userId, token), now())
        detachedTake.get(row.flow_hash, userId)
        db.exec('COMMIT')
        return identity
      } catch (e) {
        db.exec('ROLLBACK')
        if (e.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint/.test(e.message)) throw error(409, 'Привязка Discord уже существует')
        throw e
      }
    })
  }

  async function cancel(userId, flowId) {
    requireString(userId, 'userId')
    if (typeof flowId !== 'string' || !FLOW_RE.test(flowId)) throw error(400, 'Некорректная сессия Discord')
    return locked(userId, async () => {
      const hash = stateDigest(flowId)
      failureDelete.run(hash,userId)
      const row = detachedTake.get(hash, userId)
      if (!row) return { ok: true, revoked: true } // no staged grant belonging to this user
      return { ok: true, revoked: await revokeStaged(row) }
    })
  }

  async function callback(args) {
    const { code, state, userId, sid, mode = 'web' } = args
    if (mode === 'detached') return detachedCallback(args)
    if (mode !== 'web') throw error(400, 'Недопустимый способ авторизации Discord')
    requireString(userId, 'userId')
    requireString(sid, 'sid')
    requireString(code, 'code', 2048)
    if (typeof state !== 'string' || !FLOW_RE.test(state)) throw error(400, 'Сессия авторизации Discord недействительна')
    return locked(userId, () => grantOperation(async () => {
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
    }))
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
      failureDeleteUser.run(userId)
      const pendingFlow = detachedTakeUser.get(userId)
      const row = getLink.get(userId)
      if (!row) return { ok: true, revoked: await revokeStaged(pendingFlow) }
      const t = open(key, userId, row.encrypted_tokens)
      // Explicit local disconnection remains possible if Discord is offline.
      const revoked = await grantOperation(() => revokeToken(t.refreshToken)).catch(() => false)
      // If staged identity is the linked account, the linked grant was just revoked.
      const stagedRevoked = pendingFlow?.discord_id === row.discord_id ? true : await revokeStaged(pendingFlow)
      removeLink.run(userId)
      return { ok: true, revoked: revoked && stagedRevoked }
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

  const cleanup = setInterval(() => { try { sweepDetached() } catch {} }, 30000)
  cleanup.unref?.()
  // Also expire persisted transactions after restart, in bounded batches.
  sweepDetached()
  return { start, callback, callbackMode, pending, confirm, cancel, me, guilds, unlink, invite, ownerForDiscordId, getSettings, setSettings,
    close: () => { clearInterval(cleanup); db.close() } }
}
