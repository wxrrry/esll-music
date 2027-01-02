import { mkdtemp, rm, stat, readdir, lstat, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// Clean only abandoned directories owned by this OS user, and never a live
// process's cache. A normal shutdown removes its own directory immediately.
async function reapAbandoned() {
  const base=tmpdir(), now=Date.now()
  for (const name of await readdir(base).catch(() => [])) {
    const match=/^esll-discord-cache-(\d+)-[A-Za-z0-9]+$/.exec(name)
    if (!match) continue
    const path=join(base,name), info=await lstat(path).catch(() => null)
    if (!info?.isDirectory() || (process.getuid && info.uid !== process.getuid()) || now-info.mtimeMs < 6*60*60*1000) continue
    try { process.kill(Number(match[1]),0); continue } catch (e) { if (e.code!=='ESRCH') continue }
    await rm(path,{recursive:true,force:true}).catch(() => {})
  }
}

// Each session owns its files; no browser-provided path or URL is ever used.
export async function createPreloader({ audio, onChange = () => {}, maxBytes = 256 * 1024 * 1024, ttlMs = 60 * 60 * 1000 } = {}) {
  await reapAbandoned()
  // Canonicalize Windows junctions and short-name aliases before deriving paths.
  const root = await realpath(await mkdtemp(join(tmpdir(), `esll-discord-cache-${process.pid}-`)))
  const entries = new Map(), retired = new Set()
  let closed = false, chain = Promise.resolve(), currentId = null, lastNotice = 0
  const publish = () => { if (!closed) { try { onChange() } catch {} } }
  const clean = async e => { await rm(e.path, { force:true, maxRetries:5, retryDelay:100 }).catch(() => {}) }
  function drop(id) {
    const e = entries.get(id)
    if (!e) return
    entries.delete(id); e.abort.abort(); clearTimeout(e.timer)
    // Wait for the copy to stop before unlinking, including on Windows.
    retired.add(e)
    e.cleanup = e.promise.catch(() => {}).then(() => clean(e)).finally(() => retired.delete(e))
  }
  function schedule(tracks, current = null) {
    if (closed) return
    currentId = current
    const wanted = new Set(tracks.slice(0, 3).map(t => t.entryId))
    if (currentId) wanted.add(currentId)
    for (const id of entries.keys()) if (!wanted.has(id)) drop(id)
    for (const track of tracks.slice(0, 3)) {
      if (entries.has(track.entryId)) continue
      const e = { track, path:join(root, randomUUID()), abort:new AbortController(), state:'waiting', bytes:0, total:null, error:'' }
      entries.set(track.entryId, e)
      e.promise = chain = chain.catch(() => {}).then(async () => {
        if (closed || e.abort.signal.aborted) return null
        e.state = 'buffering'; publish()
        try {
          const used = [...entries.values(), ...retired].filter(x => x !== e).reduce((n,x) => n + x.bytes, 0)
          const descriptor = await audio.copyToCache(track, { root, path:e.path, signal:e.abort.signal, maxBytes:Math.max(0,maxBytes-used), onProgress(bytes,total) {
            e.bytes=bytes; e.total=total; if (Date.now()-lastNotice>250) { lastNotice=Date.now(); publish() }
          } })
          if (closed || e.abort.signal.aborted || entries.get(track.entryId)!==e) return null
          e.bytes = (await stat(e.path)).size; e.total=e.bytes; e.state='ready'
          e.timer=setTimeout(() => { if (entries.get(track.entryId)===e && currentId!==track.entryId) { drop(track.entryId); publish() } },ttlMs)
          e.timer.unref?.(); publish()
          return descriptor
        } catch (err) {
          await clean(e)
          if (!e.abort.signal.aborted && entries.get(track.entryId)===e) { e.state='error'; e.error=err?.publicMessage || ({SOURCE_UNAVAILABLE:'Не найден разрешённый аудиоисточник',AUDIO_BUSY:'Подготовка аудио занята',CACHE_LIMIT:'Превышен лимит кеша',AUDIO_FAILED:'Ошибка подготовки аудио'})[err?.code] || 'Ошибка чтения аудиоисточника'; publish() }
          return null
        }
      })
    }
    publish()
  }
  async function get(track) {
    const e=entries.get(track.entryId)
    if (!e) return null
    return e.state === 'ready' ? await e.promise : null
  }
  async function ensure(track) {
    // A manual selection supersedes queued lookahead work. Keep only the
    // selected item and the currently playing cached item until it starts.
    if (entries.get(track.entryId)?.state !== 'ready') schedule([track],currentId)
    const e=entries.get(track.entryId), descriptor=e && await e.promise
    if (!descriptor) throw Object.assign(Error(e?.error || 'Аудиоисточник не ответил'),{code:'SOURCE_UNAVAILABLE'})
    return descriptor
  }
  function snapshot() {
    return [...entries.values()].filter(e => e.track.entryId !== currentId).map(e => ({ entryId:e.track.entryId, key:e.track.key, state:e.state, bytes:e.bytes, total:e.total, ...(e.error ? {error:e.error}: {}) }))
  }
  async function close() {
    if (closed) return
    closed=true
    for (const id of [...entries.keys()]) drop(id)
    await chain.catch(() => {})
    await Promise.all([...retired].map(e => e.cleanup))
    await rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:100}).catch(() => {})
  }
  return { schedule, get, ensure, snapshot, close }
}
