// Fixed-port integration acceptance test; run after (not concurrently
// with) npm test, whose desktop tests also bind the two local dev ports.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { request } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, cpSync, readdirSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createEsllIdClient } from '../esll-id.mjs'

const repo = resolve(fileURLToPath(new URL('../', import.meta.url)))
const base = 'http://127.0.0.1:8080'
const makeFixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'esll-host-'))
  const app = join(root, 'app'), media = join(root, 'authorized-media')
  mkdirSync(app); mkdirSync(join(app, 'scripts'))
  for (const name of readdirSync(repo).filter(name => name.endsWith('.mjs') && !name.endsWith('.test.mjs'))) {
    cpSync(join(repo, name), join(app, name))
  }
  for (const name of ['discord', 'web', 'drizzle']) cpSync(join(repo, name), join(app, name), { recursive: true })
  cpSync(join(repo, 'package.json'), join(app, 'package.json'))
  cpSync(join(repo, 'scripts', 'local-discord-host.mjs'), join(app, 'scripts', 'local-discord-host.mjs'))
  mkdirSync(join(root, 'private-config')); mkdirSync(join(root, 'server-data'))
  const desktop=join(root,'desktop-data')
  mkdirSync(desktop)
  writeFileSync(join(desktop,'discord-desktop.json'),JSON.stringify({mode:'local-test',origin:base}))
  writeFileSync(join(desktop,'esll-id-session.json'),JSON.stringify({accessToken:'fixture-desktop-access',refreshToken:'fixture-only',expiresAt:Date.now()+3600000}))
  writeFileSync(join(root,'fixture-no-network.mjs'),`
    globalThis.fetch=async (url,init)=>{
      if(String(url)==='https://id.esllstudio.ru/oauth/userinfo'&&init?.headers?.Authorization==='Bearer fixture-desktop-access'){
        return Response.json({sub:'fixture-desktop'})
      }
      throw Error('External network blocked by fixture')
    }
  `)
  mkdirSync(media); writeFileSync(join(media, 'manifest.json'), '{"tracks":{}}')
  // Merely existence-checked during startup: never invoked by these tests.
  const suffix = process.platform === 'win32' ? '.exe' : ''
  writeFileSync(join(root, 'ffmpeg' + suffix), '')
  writeFileSync(join(root, 'ffprobe' + suffix), '')
  const cfg = {
    SESSION_SECRET: 'synthetic-only-session-secret-never-live',
    DISCORD_ENABLED: 'true', DISCORD_BOT_TOKEN: 'synthetic-not-a-live-token',
    DISCORD_CLIENT_ID: '123456789012345678', DISCORD_CLIENT_SECRET: 'synthetic-client-secret',
    DISCORD_REDIRECT_URI: base + '/api/discord/callback',
    DISCORD_TOKEN_KEY: 'aa'.repeat(32), DISCORD_MEDIA_ROOT: media,
    DISCORD_MEDIA_MANIFEST: join(media, 'manifest.json'),
    DISCORD_AUDIUS_ENABLED: 'false', DISCORD_AUDIUS_MATCHING: 'false',
    // Not whitelisted; must never cause execution or change the address.
    HOST: '0.0.0.0', PORT: '9876', NODE_OPTIONS: '--bad-untrusted-option',
  }
  writeFileSync(join(root, 'private-config', '.env'), '\uFEFF' + Object.entries(cfg).map(([k, v]) => k + '="' + v + '"').join('\n'))
  return root
}
// Only predefined, non-secret diagnostics from this synthetic fixture may be
// included in assertion messages. Do not expose child stderr or paths verbatim.
const safeStartupErrors = [
  'Local Discord host port is occupied by another process.',
  'Private Discord host configuration missing or invalid.',
  'Private Discord host configuration incomplete or callback is not the fixed local address.',
  'Private Discord host encryption key invalid.',
  'Private media manifest or directory missing.',
  'Discord host FFmpeg tools missing.',
  'Discord host data directory missing.',
  'Local Discord host identity mismatch.',
  'Local Discord host readiness timeout.',
  'Local Discord host startup failed.',
  'ERR_UNSUPPORTED_ESM_URL_SCHEME', 'ERR_MODULE_NOT_FOUND', 'EADDRINUSE', 'EACCES',
]
const childDiagnostic = child => safeStartupErrors.find(message => child.fixtureStderr.includes(message)) || 'No recognized startup diagnostic'
const launch = root => {
  // Node's --import accepts ESM specifiers. Use a file URL everywhere.
  const child = spawn(process.execPath, ['--import',pathToFileURL(join(root,'fixture-no-network.mjs')).href,join(root, 'app', 'scripts', 'local-discord-host.mjs')], {
    cwd: join(root, 'app'), stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '0.0.0.0', PORT: '9999', DISCORD_ENABLED: 'false', ESLL_LOCAL_HOST_PROOF_KEY: 'ff'.repeat(32) },
    windowsHide: true,
  })
  child.fixtureStderr = ''
  child.stderr.on('data', chunk => {
    if (child.fixtureStderr.length < 8192) child.fixtureStderr += String(chunk).slice(0, 8192-child.fixtureStderr.length)
  })
  child.fixtureClosed = new Promise(resolve => child.once('close', resolve))
  return child
}
const waitForExit = async child => {
  let timeout
  try {
    return await Promise.race([
      child.fixtureClosed,
      new Promise((ok, reject) => {
        timeout = setTimeout(() => { child.kill(); reject(Error('Local host did not stop')) }, 12000)
      }),
    ])
  } finally { clearTimeout(timeout) }
}
const waitForReady = child => new Promise((ok, reject) => {
  let payload = ''
  const timeout = setTimeout(() => { child.kill(); reject(Error('Host did not become ready')) }, 15000)
  const finish = (err, value) => {
    clearTimeout(timeout)
    child.stdout.off('data', data)
    child.off('close', exit)
    err ? reject(err) : ok(value)
  }
  const exit = () => finish(Error('Host stopped before readiness: ' + childDiagnostic(child)))
  const data = chunk => {
    payload += chunk
    if (payload.length > 1024) return finish(Error('Invalid startup handshake'))
    if (!payload.includes('\n')) return
    try { finish(null, JSON.parse(payload.split('\n')[0])) }
    catch { finish(Error('Invalid startup handshake')) }
  }
  child.stdout.on('data', data)
  child.once('close', exit)
})
const call = (path, headers = {}, method = 'GET') => new Promise((ok, reject) => {
  const req = request(base + path, { method, headers, agent: false }, res => {
    let body = ''
    res.on('data', c => { body += c })
    res.on('end', () => ok({ status: res.statusCode, data: JSON.parse(body) }))
    res.on('error', reject)
  })
  req.on('error', reject)
  req.setTimeout(3000, () => req.destroy(Error('Local host timeout')))
  req.end()
})
const checkProof = async ready => {
  assert.equal(ready.type, 'esll-local-host-ready')
  assert.equal(ready.origin, base)
  assert.ok(/^[0-9a-f]{64}$/.test(ready.proofKey), 'Ephemeral key missing')
  const nonce = randomBytes(32).toString('hex')
  const path = '/api/discord/local-proof?nonce=' + nonce
  const proof = await call(path)
  assert.equal(proof.status, 200)
  const expected = createHmac('sha256', Buffer.from(ready.proofKey, 'hex')).update(nonce, 'ascii').digest('hex')
  assert.ok(proof.data.proof === expected, 'Proof did not match owning child')
  assert.equal((await call(path + '&nonce=' + nonce)).status, 404)
  assert.equal((await call(path, { Host: 'untrusted.invalid' })).status, 404)
  assert.equal((await call(path, {}, 'POST')).status, 404)
  assert.equal((await call('/api/discord/local-proof?nonce=bad')).status, 404)
  assert.deepEqual((await call('/healthz')).data, { ok: true, mode: 'web' })
}
test('app-owned sidecar proves identity, refuses foreign listener and preserves data on close', { timeout: 50000 }, async t => {
  // Do not probe a pre-existing service or displace it. Test requires isolated
  // environment and a free fixed port. CI runs this after npm test.
  const occupied = createServer()
  occupied.listen({ port: 8080, host: '127.0.0.1', exclusive: true })
  try { await once(occupied, 'listening') }
  catch { throw Error('Fixed local test port unavailable; stop only your own test server and rerun') }
  const root = makeFixture()
  const children = new Set()
  t.after(async () => {
    for (const c of children) { c.stdin.destroy(); if (c.exitCode === null && c.signalCode === null) c.kill(); await waitForExit(c).catch(() => {}) }
    if (occupied.listening) await new Promise(ok => occupied.close(ok))
    rmSync(root, { force: true, recursive: true })
  })
  const busy = launch(root); busy.stderr.resume(); busy.stdout.resume(); children.add(busy)
  assert.equal(await waitForExit(busy), 1)
  assert.ok(busy.fixtureStderr.includes('Local Discord host port is occupied by another process.'), childDiagnostic(busy))
  assert.equal(occupied.listening, true, 'An unrelated listener was touched')
  await new Promise(ok => occupied.close(ok))
  const configPath = join(root, 'private-config', '.env')
  const configBytes = readFileSync(configPath)
  try {
    writeFileSync(configPath, 'DISCORD_ENABLED=true\nDISCORD_BOT_TOKEN=synthetic-secret-never-print')
    const invalid = launch(root); children.add(invalid); invalid.stdout.resume()
    assert.equal(await waitForExit(invalid), 1)
    assert.ok(invalid.fixtureStderr.includes('Private Discord host configuration incomplete or callback is not the fixed local address.'), childDiagnostic(invalid))
    assert.ok(!invalid.fixtureStderr.includes('synthetic-secret-never-print'), 'Private config values were emitted')
  } finally { writeFileSync(configPath, configBytes) }
  const first = launch(root); first.stderr.resume(); children.add(first)
  const ready = await waitForReady(first)
  first.stdout.destroy() // native readiness reader closes its private stdout pipe
  await checkProof(ready)
  const previousServer=process.env.DISCORD_SERVER_URL
  delete process.env.DISCORD_SERVER_URL
  t.after(()=>{if(previousServer===undefined)delete process.env.DISCORD_SERVER_URL;else process.env.DISCORD_SERVER_URL=previousServer})
  const desktop=createEsllIdClient({dataDir:join(root,'desktop-data'),desktopProofKey:ready.proofKey})
  const status=await desktop.discordCall('/api/discord/status')
  assert.equal(status.status,200)
  assert.equal(status.data.enabled,true)
  assert.equal(status.data.authenticated,true)
  const start=await desktop.discordCall('/api/discord/auth/start',{method:'POST'})
  assert.equal(start.status,200)
  assert.match(start.data.authUrl,/^https:\/\/discord\.com\/oauth2\/authorize/)
  assert.equal((await desktop.discordCall('/api/discord/auth/pending',{flowId:start.data.flowId})).status,200)
  assert.equal((await desktop.discordCall('/api/discord/auth/cancel',{method:'POST',body:{flowId:start.data.flowId}})).status,200)
  const sentinel = join(root, 'server-data', 'preserve.txt')
  writeFileSync(sentinel, 'existing state')
  assert.ok(existsSync(join(root, 'server-data', 'web-sessions.sqlite')))
  first.stdin.end()
  assert.equal(await waitForExit(first), 0)
  const second = launch(root); second.stderr.resume(); children.add(second)
  const ready2 = await waitForReady(second)
  second.stdout.destroy()
  assert.ok(ready.proofKey !== ready2.proofKey, 'Proof key must be fresh per launch')
  await checkProof(ready2)
  await assert.rejects(()=>desktop.discordCall('/api/discord/status'),{status:502})
  const fresh=createEsllIdClient({dataDir:join(root,'desktop-data'),desktopProofKey:ready2.proofKey})
  assert.equal((await fresh.discordCall('/api/discord/status')).data.authenticated,true)
  assert.ok(existsSync(sentinel), 'Existing server data was replaced')
  second.stdin.end()
  assert.equal(await waitForExit(second), 0)
})
