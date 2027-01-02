import crypto from 'node:crypto'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { api, autoResolve, mergeResults } from './catalog.mjs'
import { openDB } from './db.mjs'
import { account } from './social.mjs'
import { exchangeChannel, publishProfileCard, fetchProfileCard } from './friends.mjs'
import { DEFAULT_ESLL_ID_URL, ESLL_MUSIC_CLIENT_ID, pkcePair, resilientFetch } from './esll-id.mjs'
import { createRoomRelay, joinRoomRelay, syncRoomRelay, getRoomRelay, leaveRoomRelay } from './party.mjs'
import { resolveYoutubeAudio, streamYoutubeAudio } from './ytstream.mjs'
import { createDiscordRuntime } from './discord/runtime.mjs'
import { verifyTelegramInitData, createSessionCookie, readSessionCookie } from './telegram-auth.mjs'

const HOST = process.env.HOST || '0.0.0.0'
const PORT = Number(process.env.PORT || 8080)
const DATA_DIR = process.env.DATA_DIR || 'private-data'
const ESLL_ID_URL = String(process.env.ESLL_ID_URL || DEFAULT_ESLL_ID_URL).replace(/\/+$/, '')
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex')
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || ''
const TELEGRAM_WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || ''
const TELEGRAM_API_BASE = String(process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '')
const CATALOG_UPSTREAM = String(process.env.CATALOG_UPSTREAM || '').replace(/\/+$/, '')
// The ephemeral local proof key is needed only by this host. Do not retain it
// in the process environment inherited by FFmpeg or other child processes.
const LOCAL_HOST_PROOF_KEY = process.env.ESLL_LOCAL_HOST_PROOF_KEY || ''
delete process.env.ESLL_LOCAL_HOST_PROOF_KEY
const APP_VERSION = (() => {
  try { return String(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '3.1.8') } catch { return '3.1.8' }
})()
// Feature branch assets differ from the last published version; keep the
// existing release number but invalidate immutable HTTP assets by content.
const assetHash=crypto.createHash('sha256')
for(const name of readdirSync(new URL('./web/',import.meta.url)).filter(n=>/\.(?:js|css|html)$/.test(n)).sort()){
  assetHash.update(name).update(readFileSync(new URL('./web/'+name,import.meta.url)))
}
const ASSET_REV=assetHash.digest('hex').slice(0,12)
const staticAssetCache = new Map()
const avatarCache = new Map()
const AVATAR_CACHE_TTL = 30 * 60 * 1000
const AVATAR_CACHE_MAX = 64

if(process.env.NODE_ENV==='production'){
  if(!process.env.SESSION_SECRET||SESSION_SECRET.length<32)throw Error('Set a persistent SESSION_SECRET of at least 32 characters')
  const origin=new URL(process.env.PUBLIC_URL)
  if(origin.protocol!=='https:'||origin.origin+'/'!==origin.href||origin.username||origin.password)throw Error('PUBLIC_URL must be an HTTPS origin')
  if(CATALOG_UPSTREAM&&new URL(CATALOG_UPSTREAM).origin===origin.origin)throw Error('CATALOG_UPSTREAM must not point to this site')
}

const JAM_RELAY_TTL = 2 * 60 * 60 * 1000
const JAM_RELAY_MAX_EVENTS = 120
const JAM_TOPIC_RE = /^(?:esll-music-jam-v1-[A-Z0-9]{6}|esll-friends-[a-f0-9]{64}|esll-p-[a-f0-9]{32}|esll-v2-[a-f0-9]{40})$/
const jamRelaySubs = new Map()
let jamDb = null

function getJamDb() {
  if (jamDb) return jamDb
  jamDb = new DatabaseSync(join(DATA_DIR, 'jam-relay.sqlite'))
  jamDb.exec(`
    CREATE TABLE IF NOT EXISTS jam_events (
      id TEXT PRIMARY KEY,
      topic TEXT NOT NULL,
      time INTEGER NOT NULL,
      message TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_jam_events_topic_at ON jam_events(topic, at);
  `)
  return jamDb
}

function parseSinceMs(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return 0
  const m = s.match(/^(\d+)([smhd])$/)
  if (m) {
    const mult = m[2] === 's' ? 1000 : m[2] === 'm' ? 60000 : m[2] === 'h' ? 3600000 : 86400000
    return Date.now() - Number(m[1]) * mult
  }
  const n = Number(s)
  if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n
  return 0
}

function pruneJamRelay(topic, sinceMs = 0) {
  const db = getJamDb()
  const cutoff = Date.now() - JAM_RELAY_TTL
  if (topic) {
    db.prepare('DELETE FROM jam_events WHERE topic = ? AND at < ?').run(topic, cutoff)
    const rows = db.prepare('SELECT id, time, topic, message, at FROM jam_events WHERE topic = ? ORDER BY at ASC, rowid ASC').all(topic)
    const isJamRoom = topic.startsWith('esll-music-jam-v1-')
    let latestStateIdx = -1
    if (isJamRoom) {
      for (let i = rows.length - 1; i >= 0; i--) {
        try {
          if (JSON.parse(rows[i].message)?.type === 'state') {
            latestStateIdx = i
            break
          }
        } catch {}
      }
    }
    const filtered = []
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      if (isJamRoom) {
        let type = ''
        try { type = JSON.parse(r.message)?.type || '' } catch {}
        // Collapse obsolete state heartbeats so responses stay tiny (<1 KB) even after hours.
        if (type === 'state' && i !== latestStateIdx) continue
        if (sinceMs > 0 && r.at < sinceMs && type !== 'state' && type !== 'create' && type !== 'close') continue
      } else if (sinceMs > 0 && r.at < sinceMs) {
        continue
      }
      filtered.push({ id: r.id, time: r.time, event: 'message', topic: r.topic, message: r.message })
    }
    return filtered
  }
  db.prepare('DELETE FROM jam_events WHERE at < ?').run(cutoff)
  return []
}

function readRawBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(Object.assign(Error('Payload too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function checkLocalHost(targetUrl, timeoutMs = 5000) {
  try {
    const r = await fetch(targetUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; esll-music/1.8)' },
      signal: AbortSignal.timeout(timeoutMs),
    })
    await r.body?.cancel()
    if (r.status === 451) return 'недоступен в регионе (HTTP 451)'
    if (r.status >= 500) return 'ошибка сервера (HTTP ' + r.status + ')'
    return null
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'таймаут'
    return 'нет ответа'
  }
}

function buildTgReply(text, webUrl) {
  const cmd = String(text || '').trim().split(/\s+/)[0].split('@')[0].toLowerCase()
  const replyMarkup = {
    inline_keyboard: [
      [{ text: '▶ Открыть ESLL // MUSIC', web_app: { url: webUrl } }],
      [{ text: 'ESLL ID — аккаунт', url: `${ESLL_ID_URL}/` }],
    ],
  }
  let reply = 'Нажмите кнопку ниже, чтобы открыть музыкальный плеер ESLL // MUSIC.'
  if (cmd === '/start') {
    reply = 'Добро пожаловать в *ESLL // MUSIC*.\n\nОткрывайте плеер прямо в Telegram или на телефоне. Лайки, плейлисты, друзья и параметры волны синхронизируются через *ESLL ID*.'
  } else if (cmd === '/id') {
    reply = `Единый аккаунт ESLL ID: ${ESLL_ID_URL}/`
  } else if (cmd === '/help') {
    reply = 'Команды:\n/start — открыть плеер\n/id — управление аккаунтом ESLL ID\n/help — справка'
  }
  return { text: reply, parse_mode: 'Markdown', reply_markup: replyMarkup }
}

async function tgCall(method, body, timeoutMs = 30000) {
  const r = await fetch(`${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok || !data.ok) throw Error(data.description || `TG HTTP ${r.status}`)
  return data.result
}

function startTelegramPolling() {
  if (!TELEGRAM_BOT_TOKEN || TELEGRAM_WEBHOOK_SECRET) return
  const webUrl = `${String(process.env.PUBLIC_URL || 'https://music.esllstudio.ru').replace(/\/+$/, '')}/?tg=1`
  let offset = 0
  ;(async () => {
    try {
      await tgCall('deleteWebhook', { drop_pending_updates: false }, 10000)
      console.log(`[tg-bot] polling started via ${TELEGRAM_API_BASE}`)
    } catch (e) {
      console.error('[tg-bot] deleteWebhook warning:', e.message)
    }
    while (true) {
      try {
        const updates = await tgCall('getUpdates', {
          offset,
          timeout: 25,
          allowed_updates: ['message'],
        }, 35000)
        for (const u of updates || []) {
          offset = Math.max(offset, u.update_id + 1)
          const chatId = u.message?.chat?.id
          const text = String(u.message?.text || '').trim()
          if (chatId && text) {
            await tgCall('sendMessage', { chat_id: chatId, ...buildTgReply(text, webUrl) }, 10000)
              .catch((err) => console.error('[tg-bot] sendMessage failed:', err.message))
          }
        }
      } catch (e) {
        console.error('[tg-bot] polling error:', e.message)
        await new Promise((r) => setTimeout(r, 3000))
      }
    }
  })()
}

const types = {
  html: 'text/html; charset=utf-8',
  js: 'application/javascript',
  css: 'text/css',
  mp3: 'audio/mpeg',
  png: 'image/png',
  woff2: 'font/woff2',
  webmanifest: 'application/manifest+json; charset=utf-8',
  txt: 'text/plain',
}

mkdirSync(DATA_DIR, { recursive: true })
const sessionDb = new DatabaseSync(join(DATA_DIR, 'web-sessions.sqlite'))
sessionDb.exec(`
  CREATE TABLE IF NOT EXISTS web_sessions (
    sid TEXT PRIMARY KEY,
    tg_id TEXT,
    tg_user TEXT,
    esll_session TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS esll_flows (
    state TEXT PRIMARY KEY,
    sid TEXT NOT NULL,
    verifier TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`)

const appDb = openDB(false,DATA_DIR)

function publicBase(req) {
  if (process.env.PUBLIC_URL) return String(process.env.PUBLIC_URL).replace(/\/+$/, '')
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim()
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${PORT}`).split(',')[0].trim()
  return `${proto}://${host}`
}

function isSecureBase(base) {
  return base.startsWith('https://')
}

async function readJson(req, limit = 16000) {
  let body = ''
  for await (const part of req) {
    body += part
    if (body.length > limit) throw Object.assign(Error('Too large'), { status: 413 })
  }
  return JSON.parse(body || '{}')
}

function getSid(req) {
  const parsed = readSessionCookie(req.headers.cookie, SESSION_SECRET)
  return parsed?.sid || ''
}

function getSessionRow(sid) {
  if (!sid) return null
  const row = sessionDb.prepare('SELECT sid, tg_id, tg_user, esll_session, updated_at FROM web_sessions WHERE sid = ?').get(sid)
  if (!row) return null
  return {
    sid: row.sid,
    tgId: row.tg_id || '',
    tgUser: row.tg_user ? JSON.parse(row.tg_user) : null,
    esll: row.esll_session ? JSON.parse(row.esll_session) : null,
    updatedAt: row.updated_at,
  }
}

function ensureSession(req, res) {
  const existing = getSid(req)
  if (existing && getSessionRow(existing)) return existing
  const sid = crypto.randomBytes(24).toString('base64url')
  sessionDb.prepare('INSERT INTO web_sessions(sid, tg_id, tg_user, esll_session, updated_at) VALUES(?, ?, ?, ?, ?)').run(sid, null, null, null, Date.now())
  res.setHeader('Set-Cookie', createSessionCookie({ sid }, SESSION_SECRET, { secure: isSecureBase(publicBase(req)) }))
  return sid
}

function setEsllSession(sid, esll) {
  sessionDb.prepare('UPDATE web_sessions SET esll_session = ?, updated_at = ? WHERE sid = ?').run(esll ? JSON.stringify(esll) : null, Date.now(), sid)
}

async function exchangeEsllToken(body) {
  const form = new URLSearchParams(body)
  const r = await resilientFetch(`${ESLL_ID_URL}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    timeoutMs: 12000,
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(Error(data.error_description || data.error || 'Ошибка обмена токена'), { status: r.status })
  return data
}

const refreshLocks = new Map()
async function ensureUserEsllToken(sid, forceRefresh = false) {
  const row = getSessionRow(sid)
  const s = row?.esll
  if (!s) throw Object.assign(Error('Требуется вход через ESLL ID'), { status: 401 })
  if (!forceRefresh && s.accessToken && s.expiresAt && Date.now() < s.expiresAt) return s.accessToken
  if (!s.refreshToken) {
    setEsllSession(sid, null)
    throw Object.assign(Error('Сессия ESLL ID истекла'), { status: 401 })
  }
  if (refreshLocks.has(sid)) return refreshLocks.get(sid)
  const task = (async () => {
    try {
      const tokens = await exchangeEsllToken({
        grant_type: 'refresh_token',
        client_id: ESLL_MUSIC_CLIENT_ID,
        refresh_token: s.refreshToken,
      })
      const next = {
        ...s,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token || s.refreshToken,
        expiresAt: Date.now() + Math.max(60, (Number(tokens.expires_in) || 900) - 30) * 1000,
      }
      setEsllSession(sid, next)
      return next.accessToken
    } catch (e) {
      if (e.status === 400 || e.status === 401) {
        setEsllSession(sid, null)
        throw Object.assign(Error('Сессия ESLL ID завершена. Войдите снова.'), { status: 401 })
      }
      throw Object.assign(Error(e.message || 'Нет связи с сервером ESLL ID'), { status: e.status || 502 })
    } finally {
      refreshLocks.delete(sid)
    }
  })()
  refreshLocks.set(sid, task)
  return task
}

async function esllApiCall(sid, path, opts = {}) {
  let token = await ensureUserEsllToken(sid, false)
  let r = await resilientFetch(`${ESLL_ID_URL}${path}`, {
    method: opts.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    timeoutMs: 12000,
  })
  if (r.status === 401) {
    token = await ensureUserEsllToken(sid, true)
    r = await resilientFetch(`${ESLL_ID_URL}${path}`, {
      method: opts.method || 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      timeoutMs: 12000,
    })
  }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) {
    if (r.status === 401 && (data.error === 'connection_revoked' || data.error === 'invalid_token')) setEsllSession(sid, null)
    throw Object.assign(Error(data.message || data.error || 'Ошибка синхронизации с ESLL ID'), { status: r.status, data })
  }
  return data
}

function callbackHtml({ ok, title, message }) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — ESLL ID</title>
<style>body{margin:0;min-height:100svh;display:grid;place-items:center;background:#050505;color:#fafafa;font:16px/1.5 Arial,sans-serif;padding:24px}
.card{max-width:440px;width:100%;background:#101010;border:1px solid #2b2b2b;border-radius:24px;padding:34px;text-align:center}
h1{font-size:26px;letter-spacing:-.04em;margin:0 0 12px}p{color:#aaa;margin:0 0 20px}
.badge{display:inline-block;padding:6px 12px;border-radius:999px;font:12px monospace;letter-spacing:1px;margin-bottom:18px;background:${ok ? '#17301d' : '#301717'};color:${ok ? '#b7ecc2' : '#ffb8b8'}}
small{color:#666;font-size:13px}</style>
<div class="card"><div class="badge">${ok ? 'УСПЕШНО' : 'ОШИБКА'}</div><h1>${title}</h1><p>${message}</p><small>Можете закрыть эту вкладку и вернуться в esll // music.</small></div></html>`
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

const discordRuntime=createDiscordRuntime({dataDir:DATA_DIR,getSid,ensureToken:ensureUserEsllToken,issuer:ESLL_ID_URL})
const httpServer=createServer(async (req, res) => {
  try {
    if ((!['GET', 'POST', 'HEAD', 'OPTIONS'].includes(req.method) && !(req.method==='DELETE' && req.url.startsWith('/api/discord/'))) || !req.url.startsWith('/') || req.url.startsWith('//')) {
      res.writeHead(400)
      return res.end()
    }
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin')
    res.setHeader('Cache-Control','no-store')
    const base = publicBase(req)
    const url = new URL(req.url, base)

    if (req.method === 'OPTIONS') {
      if (url.pathname === '/api/yt-audio' || url.pathname === '/api/yt-stream') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range',
          'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges'
        })
        return res.end()
      }
      res.writeHead(400)
      return res.end()
    }

    if (req.method==='POST' && req.headers.origin && req.headers.origin!==new URL(base).origin && req.headers.cookie) {
      return sendJson(res,{error:'Origin mismatch'},403)
    }
    if (url.pathname === '/api/discord/local-proof') {
      // Only the explicit app-owned same-machine sidecar can prove its
      // identity. Never expose a proof oracle on a shared/public server.
      const key = LOCAL_HOST_PROOF_KEY
      const nonce = url.searchParams.get('nonce') || ''
      if (HOST !== '127.0.0.1' || PORT !== 8080 || process.env.NODE_ENV === 'production' ||
          process.env.PUBLIC_URL !== 'http://127.0.0.1:8080' ||
          req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== '127.0.0.1:8080' ||
          req.method !== 'GET' || !/^[0-9a-f]{64}$/.test(key) ||
          !/^[0-9a-f]{64}$/.test(nonce) || url.searchParams.size !== 1) {
        return sendJson(res, {error:'Not found'},404)
      }
      return sendJson(res, {proof:crypto.createHmac('sha256',Buffer.from(key,'hex')).update(nonce,'ascii').digest('hex')})
    }
    if (url.pathname.startsWith('/api/discord/')) return discordRuntime.handle(req,res,url)
    if (url.pathname === '/healthz') {
      return sendJson(res, { ok: true, mode: 'web' })
    }

    if (url.pathname === '/auth/callback' && req.method === 'GET') {
      const errParam = url.searchParams.get('error')
      if (errParam) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        return res.end(callbackHtml({ ok: false, title: 'Вход отменён', message: `Ошибка авторизации: ${errParam}` }))
      }
      const code = url.searchParams.get('code') || ''
      const state = url.searchParams.get('state') || ''
      const flow = state ? sessionDb.prepare('SELECT state, sid, verifier, redirect_uri, expires_at FROM esll_flows WHERE state = ?').get(state) : null
      if (state) sessionDb.prepare('DELETE FROM esll_flows WHERE state = ?').run(state)
      if (!flow || !code || Date.now() > flow.expires_at) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        return res.end(callbackHtml({ ok: false, title: 'Сессия устарела', message: 'Нажмите «Войти через ESLL ID» снова.' }))
      }
      try {
        const tokens = await exchangeEsllToken({
          grant_type: 'authorization_code',
          client_id: ESLL_MUSIC_CLIENT_ID,
          code,
          redirect_uri: flow.redirect_uri,
          code_verifier: flow.verifier,
        })
        let user = null
        try {
          const uiRes = await resilientFetch(`${ESLL_ID_URL}/oauth/userinfo`, {
            headers: { Authorization: `Bearer ${tokens.access_token}` },
            timeoutMs: 8000,
          }, 1)
          if (uiRes.ok) user = await uiRes.json()
        } catch {}
        setEsllSession(flow.sid, {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token || '',
          expiresAt: Date.now() + Math.max(60, (Number(tokens.expires_in) || 900) - 30) * 1000,
          user: user ? {
            id: user.sub,
            email: user.email || '',
            displayName: user.given_name || user.name || 'Слушатель',
            surname: user.family_name || '',
            avatarUrl: user.picture || null,
            coverUrl: user.cover_url || user.coverUrl || null,
          } : null,
          savedAt: Date.now(),
        })
        res.setHeader('Set-Cookie', createSessionCookie({ sid: flow.sid }, SESSION_SECRET, { secure: isSecureBase(base) }))
        res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' })
        return res.end()
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        return res.end(callbackHtml({ ok: false, title: 'Ошибка входа', message: e.message || 'Не удалось завершить вход через ESLL ID.' }))
      }
    }

    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/tg-webhook' && req.method === 'POST') {
        if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_WEBHOOK_SECRET) return sendJson(res, { error: 'not_configured' }, 404)
        if (req.headers['x-telegram-bot-api-secret-token'] !== TELEGRAM_WEBHOOK_SECRET) {
          return sendJson(res, { error: 'forbidden' }, 403)
        }
        const update = await readJson(req, 64000)
        const msg = update?.message
        const chatId = msg?.chat?.id
        const text = String(msg?.text || '').trim()
        if (chatId && text) {
          return sendJson(res, { method: 'sendMessage', chat_id: chatId, ...buildTgReply(text, `${base}/?tg=1`) })
        }
        return sendJson(res, { ok: true })
      }
      if(url.pathname==='/api/channel'){
        if(req.method!=='POST'||req.headers['content-type']!=='application/json'||!getSessionRow(getSid(req)))return sendJson(res,{error:'Сначала войдите в профиль'},403)
        try{return sendJson(res,await exchangeChannel(await readJson(req,45000)))}
        catch(e){return sendJson(res,{error:e.message},400)}
      }
      if (url.pathname === '/api/telegram/auth' && req.method === 'POST') {
        if (!TELEGRAM_BOT_TOKEN) return sendJson(res, { error: 'TELEGRAM_BOT_TOKEN не настроен на сервере' }, 503)
        const body = await readJson(req, 16000)
        const verified = verifyTelegramInitData(body.initData, TELEGRAM_BOT_TOKEN)
        if (!verified.ok) return sendJson(res, { error: verified.error }, 401)
        const tgId = verified.user?.id ? String(verified.user.id) : ''
        let sid = getSid(req)
        let row = sid ? getSessionRow(sid) : null
        if (!row && tgId) {
          const prev = sessionDb.prepare('SELECT sid FROM web_sessions WHERE tg_id = ? ORDER BY updated_at DESC LIMIT 1').get(tgId)
          if (prev?.sid) {
            sid = prev.sid
            row = getSessionRow(sid)
          }
        }
        if (!row) {
          sid = crypto.randomBytes(24).toString('base64url')
          sessionDb.prepare('INSERT INTO web_sessions(sid, tg_id, tg_user, esll_session, updated_at) VALUES(?, ?, ?, ?, ?)').run(sid, tgId || null, verified.user ? JSON.stringify(verified.user) : null, null, Date.now())
        } else {
          sessionDb.prepare('UPDATE web_sessions SET tg_id = ?, tg_user = ?, updated_at = ? WHERE sid = ?').run(tgId || row.tgId || null, verified.user ? JSON.stringify(verified.user) : null, Date.now(), sid)
        }
        res.setHeader('Set-Cookie', createSessionCookie({ sid }, SESSION_SECRET, { secure: isSecureBase(base) }))
        const fresh = getSessionRow(sid)
        if (fresh?.esll && body?.initData) {
          esllApiCall(sid, '/api/telegram/link-by-bearer', {
            method: 'POST',
            body: { initData: body.initData },
          }).catch(() => {})
        }
        return sendJson(res, {
          ok: true,
          user: verified.user,
          startParam: verified.startParam,
          esllLinked: Boolean(fresh?.esll),
        })
      }

      if (url.pathname === '/api/telegram/send-audio' && req.method === 'POST') {
        if (!TELEGRAM_BOT_TOKEN) return sendJson(res, { error: 'TELEGRAM_BOT_TOKEN не настроен на сервере' }, 503)
        const row = getSessionRow(getSid(req))
        if (!row?.tgId) {
          return sendJson(res, { error: 'Откройте плеер через Telegram, чтобы отправлять треки в чат' }, 401)
        }
        const body = await readJson(req, 8192)
        const name = String(body?.name || '').trim().slice(0, 140)
        const artist = String(body?.artist || '').trim().slice(0, 140)
        const dRaw = Number(body?.d)
        const duration = Number.isFinite(dRaw) && dRaw > 0 ? Math.min(Math.round(dRaw), 36000) : 0
        const source = String(body?.source || '').trim().slice(0, 16)
        const ref = String(body?.ref || '').trim().slice(0, 128)
        const clip = String(body?.clip || '').trim()
        const rawLink = String(body?.link || '').trim()
        let link = ''
        try {
          if (rawLink) {
            const parsed = new URL(rawLink)
            if (parsed.protocol === 'https:') link = parsed.toString().slice(0, 500)
          }
        } catch {}
        if (!name) return sendJson(res, { error: 'Не указано название трека' }, 400)

        let audioUrl = ''
        let isPreview = false
        if (source === 'au' && /^[a-zA-Z0-9_-]{3,64}$/.test(ref)) {
          audioUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(ref)}/stream?app_name=esll-music`
          isPreview = false
        } else if (/^\d{1,20}$/.test(clip)) {
          try {
            const r = await fetch(`https://api.deezer.com/track/${clip}`, { signal: AbortSignal.timeout(6000) })
            const data = await r.json().catch(() => ({}))
            if (typeof data?.preview === 'string' && data.preview.startsWith('https://')) {
              audioUrl = data.preview
              isPreview = true
            }
          } catch {}
        }
        if (!audioUrl) {
          try {
            const q = `${artist} ${name}`.trim()
            const r = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=3`, { signal: AbortSignal.timeout(6000) })
            const data = await r.json().catch(() => ({}))
            const hit = (data?.data || []).find(item => typeof item?.preview === 'string' && item.preview.startsWith('https://'))
            if (hit) {
              audioUrl = hit.preview
              isPreview = true
            }
          } catch {}
        }

        const replyMarkup = {
          inline_keyboard: [[{ text: '▶ Открыть в ESLL // MUSIC', web_app: { url: `${base}/` } }]],
        }
        if (audioUrl) {
          try {
            await tgCall('sendAudio', {
              chat_id: row.tgId,
              audio: audioUrl,
              title: name,
              performer: artist || 'ESLL // MUSIC',
              duration: isPreview ? 30 : (duration || undefined),
              caption: isPreview ? 'Фрагмент 30 сек · полная версия в плеере ESLL // MUSIC' : 'Отправлено из ESLL // MUSIC',
              reply_markup: replyMarkup,
            }, 20000)
            return sendJson(res, {
              ok: true,
              mode: isPreview ? 'preview' : 'full',
              message: isPreview ? 'Отправлен фрагмент (30 сек) в чат Telegram' : 'Трек отправлен в чат Telegram',
            })
          } catch (e) {
            console.error('[tg-send-audio] sendAudio failed, falling back to sendMessage:', e.message)
          }
        }
        try {
          const text = `🎵 ${artist ? artist + ' — ' : ''}${name}${link ? '\n' + link : ''}`
          await tgCall('sendMessage', {
            chat_id: row.tgId,
            text,
            reply_markup: replyMarkup,
          }, 10000)
          return sendJson(res, { ok: true, mode: 'link', message: 'Карточка трека отправлена в чат Telegram' })
        } catch (e) {
          return sendJson(res, { error: e.message || 'Не удалось отправить трек в Telegram' }, 502)
        }
      }

      if (url.pathname === '/api/telegram/me') {
        const sid = getSid(req)
        const row = getSessionRow(sid)
        return sendJson(res, {
          authenticated: Boolean(row?.tgUser),
          user: row?.tgUser || null,
          esllLinked: Boolean(row?.esll),
        })
      }

      if (url.pathname === '/api/esll-id/status') {
        const row = getSessionRow(getSid(req))
        const esll = row?.esll
        if (!esll) {
          return sendJson(res, {
            authenticated: false,
            pending: false,
            issuer: ESLL_ID_URL,
            registerUrl: `${ESLL_ID_URL}/?mode=new`,
            error: '',
          })
        }
        return sendJson(res, {
          authenticated: true,
          pending: false,
          issuer: ESLL_ID_URL,
          registerUrl: `${ESLL_ID_URL}/?mode=new`,
          user: esll.user || null,
          savedAt: esll.savedAt || null,
          error: '',
        })
      }

      if (url.pathname === '/api/esll-id/start' && req.method === 'POST') {
        const sid = ensureSession(req, res)
        const { verifier, challenge } = pkcePair()
        const state = crypto.randomBytes(18).toString('base64url')
        const nonce = crypto.randomBytes(16).toString('base64url')
        const redirectUri = `${base}/auth/callback`
        sessionDb.prepare('INSERT INTO esll_flows(state, sid, verifier, redirect_uri, expires_at) VALUES(?, ?, ?, ?, ?)').run(state, sid, verifier, redirectUri, Date.now() + 10 * 60 * 1000)
        const params = new URLSearchParams({
          client_id: ESLL_MUSIC_CLIENT_ID,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: 'openid profile email offline_access',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
          nonce,
        })
        return sendJson(res, { authUrl: `${ESLL_ID_URL}/oauth/authorize?${params.toString()}`, opened: false })
      }

      if (url.pathname === '/api/esll-id/open-register' && req.method === 'POST') {
        return sendJson(res, { url: `${ESLL_ID_URL}/?mode=new`, opened: false })
      }

      if (url.pathname === '/api/esll-id/open-account' && req.method === 'POST') {
        return sendJson(res, { url: ESLL_ID_URL, opened: false })
      }

      if (url.pathname === '/api/esll-id/sync') {
        const sid = getSid(req)
        if (!sid) return sendJson(res, { error: 'Требуется вход через ESLL ID' }, 401)
        if (req.method === 'POST') {
          const body = await readJson(req, 2100000)
          try {
            const payload = { state: body.state || {} }
            if (Number.isInteger(body.baseVersion)) payload.baseVersion = body.baseVersion
            if (body.allowShrink === true) payload.allowShrink = true
            return sendJson(res, await esllApiCall(sid, '/api/apps/esll-music/sync', { method: 'PUT', body: payload }))
          } catch (e) {
            if (e.status === 409 && e.data) return sendJson(res, e.data, 409)
            return sendJson(res, { error: e.message }, e.status || 502)
          }
        }
        try {
          const bundle = await esllApiCall(sid, '/api/apps/esll-music/sync')
          const row = getSessionRow(sid)
          if (row?.esll && bundle?.user) setEsllSession(sid, { ...row.esll, user: bundle.user, savedAt: Date.now() })
          return sendJson(res, bundle)
        } catch (e) {
          return sendJson(res, { error: e.message }, e.status || 502)
        }
      }

      if (url.pathname === '/api/friend/card') {
        if (req.method === 'POST') {
          const body = await readJson(req, 64000)
          try {
            return sendJson(res, await publishProfileCard(String(body.code || '').trim().toLowerCase(), body.card))
          } catch (e) {
            return sendJson(res, { error: e.message }, e.status || 400)
          }
        }
        const code = String(url.searchParams.get('code') || '').trim().toLowerCase()
        const force = url.searchParams.get('force') === '1'
        const sid = getSid(req)
        const [relayCard, esllCard] = await Promise.all([
          fetchProfileCard(code, force).catch(() => null),
          sid && /^[a-f0-9]{12}$/.test(code) ? esllApiCall(sid, '/api/apps/esll-music/friends/' + encodeURIComponent(code)).catch(() => null) : Promise.resolve(null),
        ])
        const card = esllCard ? {
          ...(relayCard || {}),
          ...(esllCard.profile || {}),
          name: esllCard.profile?.name || esllCard.name || relayCard?.name || '',
          bio: esllCard.profile?.bio ?? esllCard.bio ?? relayCard?.bio ?? '',
          avatarUrl: esllCard.profile?.avatarUrl || esllCard.avatarUrl || esllCard.avatar || relayCard?.avatarUrl || '',
          coverUrl: esllCard.profile?.coverUrl || esllCard.coverUrl || relayCard?.coverUrl || '',
          waveMood: esllCard.waveMood || relayCard?.waveMood || '',
          stats: relayCard?.stats || esllCard.stats || null,
          nowPlaying: relayCard ? relayCard.nowPlaying : esllCard.nowPlaying || esllCard.currentTrack || null,
          topTracks: relayCard?.topTracks?.length ? relayCard.topTracks : (Array.isArray(esllCard.topTracks) ? esllCard.topTracks : []),
          topArtists: relayCard?.topArtists?.length ? relayCard.topArtists : (Array.isArray(esllCard.topArtists) ? esllCard.topArtists : []),
          favTracks: relayCard?.favTracks?.length ? relayCard.favTracks : (Array.isArray(esllCard.favTracks) ? esllCard.favTracks : []),
          playlists: relayCard?.playlists?.length ? relayCard.playlists : (Array.isArray(esllCard.playlists) ? esllCard.playlists : []),
        } : relayCard
        return card ? sendJson(res, { card }) : sendJson(res, { error: 'Карточка профиля не найдена' }, 404)
      }

      if (url.pathname === '/api/esll-id/friend' && req.method === 'GET') {
        const sid = getSid(req)
        if (!sid) return sendJson(res, { error: 'Требуется вход через ESLL ID' }, 401)
        const clean = String(url.searchParams.get('code') || '').trim().toLowerCase()
        if (!/^[a-f0-9]{12}$/.test(clean)) return sendJson(res, { error: 'Invalid friend code' }, 400)
        try {
          return sendJson(res, await esllApiCall(sid, '/api/apps/esll-music/friends/' + encodeURIComponent(clean)))
        } catch (e) {
          return sendJson(res, { error: e.message }, e.status || 404)
        }
      }

      if (url.pathname === '/api/esll-id/friends' && req.method === 'POST') {
        const sid = getSid(req)
        if (!sid) return sendJson(res, { error: 'Требуется вход через ESLL ID' }, 401)
        const body = await readJson(req, 1000)
        try {
          return sendJson(res, await esllApiCall(sid, '/api/apps/esll-music/friends', { method: 'POST', body }))
        } catch (e) {
          return sendJson(res, { error: e.message }, e.status || 400)
        }
      }

      if (url.pathname === '/api/esll-id/profile' && req.method === 'POST') {
        const sid = getSid(req)
        if (!sid) return sendJson(res, { error: 'Требуется вход через ESLL ID' }, 401)
        const body = await readJson(req, 2000)
        try {
          const r = await esllApiCall(sid, '/api/apps/esll-music/profile', { method: 'PATCH', body })
          const row = getSessionRow(sid)
          if (row?.esll && r?.user) setEsllSession(sid, { ...row.esll, user: r.user, savedAt: Date.now() })
          return sendJson(res, r)
        } catch (e) {
          return sendJson(res, { error: e.message }, e.status || 400)
        }
      }

      if (url.pathname === '/api/esll-id/avatar' && req.method === 'GET') {
        try {
          const issuerUrl = new URL(ESLL_ID_URL)
          const raw = String(url.searchParams.get('url') || '').trim()
          if (!raw) { res.writeHead(400); return res.end() }
          const target = new URL(raw, issuerUrl.origin + '/')
          if (target.origin !== issuerUrl.origin) { res.writeHead(403); return res.end() }
          const cacheKey = target.toString()
          const hit = avatarCache.get(cacheKey)
          if (hit && hit.expires > Date.now()) {
            res.setHeader('Cache-Control', 'private, max-age=3600')
            res.setHeader('ETag', hit.etag)
            if (req.headers['if-none-match'] === hit.etag) {
              res.writeHead(304)
              return res.end()
            }
            res.writeHead(200, { 'Content-Type': hit.ct })
            return res.end(hit.buf)
          }
          const headers = {}
          const sid = getSid(req)
          if (sid) {
            try { headers.Authorization = `Bearer ${await ensureUserEsllToken(sid, false)}` } catch {}
          }
          const r = await resilientFetch(cacheKey, { headers, timeoutMs: 8000 }, 1)
          const ct = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
          if (!r.ok || !ct.startsWith('image/')) { res.writeHead(404); return res.end() }
          const buf = Buffer.from(await r.arrayBuffer())
          if (!buf.length || buf.length > 5 * 1024 * 1024) { res.writeHead(413); return res.end() }
          const etag = `W/"${buf.length}-${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12)}"`
          if (avatarCache.size >= AVATAR_CACHE_MAX) avatarCache.delete(avatarCache.keys().next().value)
          avatarCache.set(cacheKey, { buf, ct, etag, expires: Date.now() + AVATAR_CACHE_TTL })
          res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'private, max-age=3600', 'ETag': etag })
          return res.end(buf)
        } catch {
          res.writeHead(404)
          return res.end()
        }
      }

      if (url.pathname === '/api/esll-id/logout' && req.method === 'POST') {
        const sid = getSid(req)
        const row = getSessionRow(sid)
        if (row?.esll?.refreshToken) {
          await resilientFetch(`${ESLL_ID_URL}/oauth/revoke`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: row.esll.refreshToken }),
            timeoutMs: 4000,
          }, 1).catch(() => {})
        }
        if (sid) setEsllSession(sid, null)
        return sendJson(res, { ok: true })
      }

      if (url.pathname.startsWith('/api/jam-relay/')) {
        const rest = url.pathname.slice('/api/jam-relay/'.length)
        const parts = rest.split('/')
        const topic = parts[0] || ''
        if (!JAM_TOPIC_RE.test(topic)) {
          return sendJson(res, { error: 'Invalid Jam topic' }, 400)
        }
        if (req.method === 'POST' && parts.length === 1) {
          let message = ''
          try {
            message = await readRawBody(req, 65536)
          } catch (e) {
            return sendJson(res, { error: e.message }, e.status || 400)
          }
          pruneJamRelay()
          const db = getJamDb()
          const now = Date.now()
          const pub = {
            id: crypto.randomBytes(6).toString('base64url'),
            time: Math.floor(now / 1000),
            event: 'message',
            topic,
            message,
          }
          db.prepare('INSERT INTO jam_events(id, topic, time, message, at) VALUES(?, ?, ?, ?, ?)').run(
            pub.id, pub.topic, pub.time, pub.message, now
          )
          // Keep only the latest JAM_RELAY_MAX_EVENTS events per topic
          db.prepare(`
            DELETE FROM jam_events
            WHERE topic = ? AND rowid NOT IN (
              SELECT rowid FROM jam_events WHERE topic = ? ORDER BY at DESC, rowid DESC LIMIT ?
            )
          `).run(topic, topic, JAM_RELAY_MAX_EVENTS)
          const subs = jamRelaySubs.get(topic)
          if (subs?.size) {
            const line = JSON.stringify(pub) + '\n'
            for (const subRes of [...subs]) {
              try { subRes.write(line) } catch { subs.delete(subRes) }
            }
          }
          return sendJson(res, pub, 200)
        }
        if (req.method === 'GET' && parts.length === 2 && parts[1] === 'json') {
          const sinceMs = parseSinceMs(url.searchParams.get('since'))
          const list = pruneJamRelay(topic, sinceMs)
          const body = list.map((pub) => JSON.stringify(pub)).join('\n')
          const raw = body ? body + '\n' : ''
          if (url.searchParams.get('poll') === '1') {
            const wantsGzip = raw.length > 512 && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
            if (wantsGzip) {
              const gz = gzipSync(Buffer.from(raw, 'utf8'))
              res.writeHead(200, {
                'Content-Type': 'application/x-ndjson; charset=utf-8',
                'Content-Encoding': 'gzip',
                'Vary': 'Accept-Encoding',
                'Cache-Control': 'no-store',
                'X-Accel-Buffering': 'no',
                'Content-Length': String(gz.length),
              })
              return res.end(gz)
            }
            res.writeHead(200, {
              'Content-Type': 'application/x-ndjson; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Accel-Buffering': 'no',
            })
            return res.end(raw)
          }
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Accel-Buffering': 'no',
          })
          res.write(raw || JSON.stringify({ event: 'open', topic }) + '\n')
          let subs = jamRelaySubs.get(topic)
          if (!subs) { subs = new Set(); jamRelaySubs.set(topic, subs) }
          subs.add(res)
          const keepAlive = setInterval(() => {
            try { res.write(JSON.stringify({ event: 'keepalive', topic }) + '\n') } catch { cleanup() }
          }, 25000)
          keepAlive.unref()
          const cleanup = () => {
            clearInterval(keepAlive)
            subs.delete(res)
            if (!subs.size) jamRelaySubs.delete(topic)
          }
          req.on('close', cleanup)
          res.on('close', cleanup)
          return
        }
        return sendJson(res, { error: 'Not found' }, 404)
      }

      if (url.pathname === '/api/party/create' && req.method === 'POST') {
        const { name } = await readJson(req, 500)
        try { return sendJson(res, { room: await createRoomRelay(name) }) }
        catch (e) { return sendJson(res, { error: e.message }, e.status || 503) }
      }
      if (url.pathname === '/api/party/join' && req.method === 'POST') {
        const { code, name } = await readJson(req, 500)
        try { return sendJson(res, { room: await joinRoomRelay(code, name) }) }
        catch (e) { return sendJson(res, { error: e.message }, e.status || 404) }
      }
      if (url.pathname === '/api/party/sync' && req.method === 'POST') {
        const payload = await readJson(req, 4000)
        try { return sendJson(res, { room: await syncRoomRelay(payload.code, payload) }) }
        catch (e) { return sendJson(res, { error: e.message }, e.status || 404) }
      }
      if (url.pathname === '/api/party/leave' && req.method === 'POST') {
        const { code, name } = await readJson(req, 500)
        return sendJson(res, { ok: await leaveRoomRelay(code, name) })
      }
      if (url.pathname === '/api/party') {
        const room = await getRoomRelay(url.searchParams.get('code'))
        return room ? sendJson(res, { room }) : sendJson(res, { error: 'Комната не найдена' }, 404)
      }

      if (url.pathname === '/api/yt-audio' || url.pathname === '/api/yt-stream') {
        res.setHeader('Access-Control-Allow-Origin', '*')
        res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges')
      }
      if (url.pathname === '/api/yt-audio') {
        const vid = url.searchParams.get('id') || ''
        const info = await resolveYoutubeAudio(vid)
        return sendJson(res, info ? { ok: true, url: '/api/yt-stream?id=' + encodeURIComponent(vid) } : { ok: false })
      }
      if (url.pathname === '/api/yt-stream') {
        return streamYoutubeAudio(req, res, url.searchParams.get('id') || '')
      }

      if (url.pathname === '/api/account') {
        const sid = ensureSession(req, res)
        const row = getSessionRow(sid)
        const owner = row?.tgId ? `tg:${row.tgId}` : `web:${sid}`
        let body = ''
        req.setEncoding('utf8')
        for await (const part of req) {
          body += part
          if (body.length > 900000) {
            res.writeHead(413)
            return res.end()
          }
        }
        const headers = new Headers()
        if (req.headers['content-type']) headers.set('content-type', String(req.headers['content-type']))
        const result = await account(new Request(url, { method: req.method, headers, body: body || undefined }), appDb, owner)
        res.writeHead(result.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        return res.end(await result.text())
      }

      const srcParam = url.searchParams.get('src') || ''
      const qParam = (url.searchParams.get('q') || '').trim()
      const isYandexOnly =
        (url.pathname === '/api/search' && srcParam === 'ya') ||
        (url.pathname === '/api/import' && /music\.yandex\./i.test(qParam))

      if (CATALOG_UPSTREAM && req.method === 'GET' && !isYandexOnly) {
        if (url.pathname === '/api/health') {
          try {
            const [upRes, yaReason, idReason] = await Promise.all([
              fetch(`${CATALOG_UPSTREAM}/api/health`, {
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(15000),
              }),
              checkLocalHost('https://api.music.yandex.net/search?text=music&type=track&page=0'),
              checkLocalHost(`${ESLL_ID_URL}/healthz`),
            ])
            if (!upRes.ok) throw Error('upstream HTTP ' + upRes.status)
            const upData = await upRes.json()
            const rawIssues = Array.isArray(upData?.issues) && upData.issues.length
              ? upData.issues
              : (upData?.failed || []).map(name => ({ name, reason: 'нет ответа' }))
            const issues = rawIssues.filter(x => {
              if (x?.name === 'Яндекс Музыка') return false
              if (x?.name === 'ESLL ID' && !idReason) return false
              return true
            })
            if (yaReason) issues.push({ name: 'Яндекс Музыка', reason: yaReason })
            const failed = issues.map(x => x.name)
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            return res.end(JSON.stringify({ failed, issues }))
          } catch (e) {
            console.error('[catalog-upstream] health fallback to local:', e.message)
          }
        } else if (url.pathname === '/api/search' && (!srcParam || srcParam === 'all') && qParam.length >= 2) {
          try {
            const yaUrl = new URL(url.toString())
            yaUrl.searchParams.set('src', 'ya')
            const [upRes, yaRes] = await Promise.all([
              fetch(`${CATALOG_UPSTREAM}${url.pathname}${url.search}`, {
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(15000),
              }),
              api(new Request(yaUrl, { method: 'GET' })),
            ])
            const upBody = await upRes.text()
            if (upRes.status === 200 && yaRes.status === 200) {
              try {
                const upJson = JSON.parse(upBody)
                const yaJson = await yaRes.json()
                const yaFailed = Array.isArray(yaJson?.failed) && yaJson.failed.includes('Яндекс Музыка')
                if (!yaFailed) {
                  const items = mergeResults([upJson.items || [], yaJson.items || []], qParam)
                  const failed = (upJson.failed || []).filter(n => n !== 'Яндекс Музыка')
                  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
                  return res.end(JSON.stringify({ ...upJson, items, failed, region: false }))
                }
              } catch {}
            }
            res.writeHead(upRes.status, {
              'Content-Type': upRes.headers.get('content-type') || 'application/json',
              'Cache-Control': 'no-store',
            })
            return res.end(upBody)
          } catch (e) {
            console.error('[catalog-upstream] search fallback to local:', e.message)
          }
        } else {
          try {
            const up = await fetch(`${CATALOG_UPSTREAM}${url.pathname}${url.search}`, {
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(15000),
            })
            const body = await up.text()
            res.writeHead(up.status, {
              'Content-Type': up.headers.get('content-type') || 'application/json',
              'Cache-Control': 'no-store',
            })
            return res.end(body)
          } catch (e) {
            console.error('[catalog-upstream] fallback to local:', e.message)
          }
        }
      }
      const result = await api(new Request(url, { method: req.method }))
      res.writeHead(result.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(await result.text())
    }

    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    if (!/^[a-z0-9_-]+\.[a-z0-9]+$/i.test(name)) throw Error()
    const fileUrl = new URL('./web/' + name, import.meta.url)
    const st = await stat(fileUrl)
    const cached = staticAssetCache.get(name)
    let buf
    let etag
    if (cached && cached.mtimeMs === st.mtimeMs) {
      buf = cached.buf
      etag = cached.etag
    } else {
      buf = await readFile(fileUrl)
      etag = `W/"${buf.length}-${Math.trunc(st.mtimeMs)}"`
      if (buf.length <= 512 * 1024) {
        if (staticAssetCache.size >= 80) staticAssetCache.delete(staticAssetCache.keys().next().value)
        staticAssetCache.set(name, { buf, mtimeMs: st.mtimeMs, etag })
      }
    }
    const ct = types[name.split('.').pop()] || 'application/octet-stream'
    if (name === 'index.html') {
      const sdk = url.searchParams.get('tg') === '1' ? '<script src="https://telegram.org/js/telegram-web-app.js"></script>' : ''
      const html = buf.toString()
        .replace('<html lang="ru">', '<html lang="ru" data-web>')
        .replace('<!--telegram-sdk-->', sdk)
        .replace(/href="([a-z0-9_-]+\.css)"/gi, `href="$1?v=${APP_VERSION}-${ASSET_REV}"`)
        .replace(/src="([a-z0-9_-]+\.js)"/gi, `src="$1?v=${APP_VERSION}-${ASSET_REV}"`)
      buf = Buffer.from(html)
      res.setHeader('Cache-Control', 'no-store')
    } else if (name === 'sw.js') {
      res.setHeader('Cache-Control', 'no-cache')
    } else {
      const cacheControl = url.searchParams.has('v')
        ? 'public, max-age=31536000, immutable'
        : /\.(woff2|png)$/.test(name)
          ? 'public, max-age=86400'
          : 'public, max-age=0, must-revalidate'
      res.setHeader('Cache-Control', cacheControl)
      res.setHeader('ETag', etag)
      if (name !== 'manifest.webmanifest' && req.headers['if-none-match'] === etag) {
        res.writeHead(304)
        return res.end()
      }
    }
    res.setHeader('Content-Type', ct)
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
    if (range) {
      const from = +range[1]
      const to = Math.min(buf.length - 1, range[2] ? +range[2] : buf.length - 1)
      if (from > to) {
        res.writeHead(416,{'Content-Range':'bytes */'+buf.length})
        return res.end()
      }
      res.writeHead(206, { 'Content-Range': 'bytes ' + from + '-' + to + '/' + buf.length, 'Content-Length': to - from + 1 })
      return res.end(buf.subarray(from, to + 1))
    }
    res.setHeader('Accept-Ranges', 'bytes')
    res.end(buf)
  } catch (e) {
    res.writeHead(e?.status || 404)
    res.end()
  }
}).listen(PORT, HOST, () => {
  console.log(`esll-music web server listening on http://${HOST}:${PORT}`)
  startTelegramPolling()
})

let stopping=false
export async function stopServer(){
  if(stopping)return
  stopping=true
  const deadline=setTimeout(()=>process.exit(1),10000)
  deadline.unref()
  httpServer.close()
  try{await discordRuntime.close()}finally{clearTimeout(deadline);process.exit(0)}
}
if(process.env.DISCORD_ENABLED==='true'){
  process.once('SIGINT',stopServer)
  process.once('SIGTERM',stopServer)
}
