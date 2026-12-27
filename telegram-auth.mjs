import crypto from 'node:crypto'

export function verifyTelegramInitData(initData, botToken, maxAgeSec = 86400) {
  if (!initData || typeof initData !== 'string') {
    return { ok: false, error: 'Missing initData' }
  }
  if (!botToken || typeof botToken !== 'string') {
    return { ok: false, error: 'Missing bot token' }
  }
  const params = new URLSearchParams(initData)
  const hash = params.get('hash') || ''
  if (!/^[a-f0-9]{64}$/i.test(hash)) {
    return { ok: false, error: 'Invalid hash' }
  }
  const authDate = Number(params.get('auth_date') || 0)
  if (!Number.isFinite(authDate) || authDate <= 0) {
    return { ok: false, error: 'Invalid auth_date' }
  }
  if (maxAgeSec > 0) {
    const age = Math.floor(Date.now() / 1000) - authDate
    if (age > maxAgeSec || age < -300) {
      return { ok: false, error: 'Expired initData' }
    }
  }
  const pairs = []
  for (const [k, v] of params.entries()) {
    if (k !== 'hash') pairs.push(`${k}=${v}`)
  }
  pairs.sort()
  const dataCheckString = pairs.join('\n')
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest()
  const expected = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest()
  const actual = Buffer.from(hash, 'hex')
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { ok: false, error: 'Hash mismatch' }
  }
  let user = null
  const rawUser = params.get('user')
  if (rawUser) {
    try {
      user = JSON.parse(rawUser)
    } catch {
      return { ok: false, error: 'Invalid user JSON' }
    }
  }
  return {
    ok: true,
    user,
    startParam: params.get('start_param') || '',
    authDate,
  }
}

function signValue(encoded, secret) {
  return crypto.createHmac('sha256', String(secret)).update(encoded).digest('base64url')
}

export function createSessionCookie(payload, secret, opts = {}) {
  const { name = 'esll_sid', maxAge = 2592000, secure = false } = opts
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = signValue(encoded, secret)
  const parts = [
    `${name}=${encoded}.${sig}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`,
  ]
  if (secure) {
    parts.push('SameSite=None', 'Secure')
  } else {
    parts.push('SameSite=Lax')
  }
  return parts.join('; ')
}

export function readSessionCookie(cookieHeader, secret, name = 'esll_sid') {
  if (!cookieHeader || !secret) return null
  const items = String(cookieHeader).split(';')
  let raw = ''
  for (const item of items) {
    const eq = item.indexOf('=')
    if (eq < 0) continue
    const k = item.slice(0, eq).trim()
    if (k === name) {
      raw = item.slice(eq + 1).trim()
      break
    }
  }
  if (!raw) return null
  const dot = raw.indexOf('.')
  if (dot <= 0) return null
  const encoded = raw.slice(0, dot)
  const sig = raw.slice(dot + 1)
  const expected = signValue(encoded, secret)
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  } catch {
    return null
  }
}
