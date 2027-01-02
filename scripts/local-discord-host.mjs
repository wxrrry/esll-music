// Explicit, app-owned Windows development sidecar. Launched by the native
// desktop executable, never from arbitrary command/path configuration.
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { get } from 'node:http'
import { resolve, join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'

const ORIGIN = 'http://127.0.0.1:8080'
const CONFIG_KEYS = [
  'SESSION_SECRET', 'DISCORD_ENABLED', 'DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_ID',
  'DISCORD_CLIENT_SECRET', 'DISCORD_REDIRECT_URI', 'DISCORD_TOKEN_KEY',
  'DISCORD_MEDIA_ROOT', 'DISCORD_MEDIA_MANIFEST', 'DISCORD_DEFAULT_VOLUME',
  'DISCORD_IDLE_TIMEOUT', 'DISCORD_MAX_SESSIONS', 'DISCORD_AUDIUS_ENABLED',
  'DISCORD_AUDIUS_MATCHING',
]
const REQUIRED = CONFIG_KEYS.slice(0, 9)
const CLEAR_KEYS = [
  ...CONFIG_KEYS, 'HOST', 'PORT', 'PUBLIC_URL', 'DATA_DIR', 'NODE_ENV',
  'ESLL_ID_URL', 'DISCORD_SERVER_URL', 'ESLL_LOCAL_HOST_PROOF_KEY',
  'TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_API_BASE',
  'CATALOG_UPSTREAM', 'ESLL_PARTY_RELAY', 'YTDLP_PROXY',
  'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET', 'SOUNDCLOUD_CLIENT_ID',
  'SOUNDCLOUD_CLIENT_SECRET', 'GENIUS_ACCESS_TOKEN',
  'FFMPEG_PATH', 'FFPROBE_PATH', 'NODE_OPTIONS', 'NODE_PATH',
]
const fail = message => Object.assign(Error(message), { localHostPublic: true })
const isFile = path => { try { return statSync(path).isFile() } catch { return false } }
const isDirectory = path => { try { return statSync(path).isDirectory() } catch { return false } }

// Do not use Node --env-file here: inherited variables win and it can load
// interpreter options. Copy only expected server configuration into the host
// process. Paths to binaries, the issuer, bind/address and data root are fixed.
function loadConfig(root) {
  const configPath = join(root, 'private-config', '.env')
  if (!isFile(configPath) || statSync(configPath).size > 65536) throw fail('Private Discord host configuration missing or invalid.')
  const cfg = parseEnv(readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''))
  if (!REQUIRED.every(key => typeof cfg[key] === 'string' && cfg[key].trim()) ||
      cfg.DISCORD_ENABLED !== 'true' || cfg.SESSION_SECRET.length < 32 ||
      cfg.DISCORD_REDIRECT_URI !== ORIGIN + '/api/discord/callback') {
    throw fail('Private Discord host configuration incomplete or callback is not the fixed local address.')
  }
  const key = cfg.DISCORD_TOKEN_KEY
  if (!/^[0-9a-f]{64}$/i.test(key) &&
      !(/^[A-Za-z0-9+/]{43}=?$/.test(key) && Buffer.from(key, 'base64').length === 32)) {
    throw fail('Private Discord host encryption key invalid.')
  }
  if (!isAbsolute(cfg.DISCORD_MEDIA_ROOT) || !isDirectory(cfg.DISCORD_MEDIA_ROOT) ||
      !isAbsolute(cfg.DISCORD_MEDIA_MANIFEST) || !isFile(cfg.DISCORD_MEDIA_MANIFEST)) {
    throw fail('Private media manifest or directory missing.')
  }
  const suffix = process.platform === 'win32' ? '.exe' : ''
  const ffmpeg = join(root, 'ffmpeg' + suffix), ffprobe = join(root, 'ffprobe' + suffix)
  if (!isFile(ffmpeg) || !isFile(ffprobe)) throw fail('Discord host FFmpeg tools missing.')
  const dataDir = join(root, 'server-data')
  // Refuse to silently create a new empty database during migration. The
  // deliberate initial setup creates this directory on a new installation.
  if (!isDirectory(dataDir)) throw fail('Discord host data directory missing.')
  for (const k of CLEAR_KEYS) delete process.env[k]
  for (const k of CONFIG_KEYS) if (Object.hasOwn(cfg, k)) process.env[k] = cfg[k]
  Object.assign(process.env, {
    HOST: '127.0.0.1', PORT: '8080', PUBLIC_URL: ORIGIN,
    NODE_ENV: 'development', DATA_DIR: dataDir,
    FFMPEG_PATH: ffmpeg, FFPROBE_PATH: ffprobe,
  })
}

async function ensurePortFree() {
  const sock = createServer()
  await new Promise((ok, reject) => {
    sock.once('error', () => reject(fail('Local Discord host port is occupied by another process.')))
    sock.listen({ port: 8080, host: '127.0.0.1', exclusive: true }, () => sock.close(ok))
  })
}
function localJson(path) {
  return new Promise((ok, reject) => {
    const req = get(ORIGIN + path, { agent: false, headers: { Connection: 'close' } }, res => {
      if (res.statusCode !== 200) { res.resume(); reject(Error('Local host unavailable')); return }
      let bytes = 0, body = ''
      res.setEncoding('utf8')
      res.on('data', chunk => {
        bytes += Buffer.byteLength(chunk)
        if (bytes > 2048) { req.destroy(Error('Local response oversized')); return }
        body += chunk
      })
      res.once('end', () => { try { ok(JSON.parse(body)) } catch (e) { reject(e) } })
      res.once('error', reject)
    })
    req.setTimeout(1000, () => req.destroy(Error('Local host timeout')))
    req.once('error', reject)
  })
}
async function proveReady(key) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    try {
      const nonce = randomBytes(32).toString('hex')
      const expected = createHmac('sha256', key).update(nonce, 'ascii').digest()
      const response = await localJson('/api/discord/local-proof?nonce=' + nonce)
      if (!/^[0-9a-f]{64}$/.test(response.proof || '') ||
          !timingSafeEqual(expected, Buffer.from(response.proof, 'hex'))) {
        throw fail('Local Discord host identity mismatch.')
      }
      const health = await localJson('/healthz')
      if (health.ok === true && health.mode === 'web') return
    } catch (e) {
      if (e.localHostPublic) throw e
    }
    await sleep(100)
  }
  throw fail('Local Discord host readiness timeout.')
}

async function main() {
  const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
  loadConfig(root)
  await ensurePortFree()
  const key = randomBytes(32)
  process.env.ESLL_LOCAL_HOST_PROOF_KEY = key.toString('hex')
  let stopServer
  let parentClosed = false
  const stop = () => {
    parentClosed = true
    if (stopServer) void stopServer()
  }
  process.stdin.once('end', stop)
  process.stdin.once('error', stop)
  process.stdin.once('close', stop)
  process.stdin.resume()
  // The only stdout payload is the ephemeral private handshake to the owning
  // native process. The web server's ordinary log goes to stderr instead.
  console.log = (...args) => console.error(...args)
  ;({ stopServer } = await import('../server.mjs'))
  if (parentClosed) { await stopServer(); return }
  await proveReady(key)
  if (parentClosed) { await stopServer(); return }
  process.stdout.write(JSON.stringify({
    type: 'esll-local-host-ready', origin: ORIGIN, proofKey: key.toString('hex'),
  }) + '\n')
}
main().catch(e => {
  // Never print .env values, private paths, or exception stacks here.
  console.error(e.localHostPublic ? e.message : 'Local Discord host startup failed.')
  process.exit(1)
})
