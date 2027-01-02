import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { posix, win32, extname, isAbsolute, relative, resolve, sep } from 'node:path'

const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const MAX_TRACKS = 500
const MAX_AUDIO_BYTES = 256 * 1024 * 1024
const AUDIO_EXTENSIONS = new Set(['.wav','.mp3','.flac','.ogg','.opus','.aac'])
const KEY = /^[A-Za-z0-9_-]{1,24}:[^\s<>"\\\x00-\x1f]{1,160}$/u
const SCHEME = /^(?:https?|file|ftp|data|blob|javascript|smb):/i
const unavailable = () => Object.assign(Error('Реестр разрешённых записей недоступен'), { status: 503, code: 'LIBRARY_UNAVAILABLE' })
const clean = (value, limit) => {
  if (typeof value !== 'string') return ''
  const s = value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, limit)
  return SCHEME.test(s) || /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(s) || posix.isAbsolute(s) || win32.isAbsolute(s) ? '' : s
}
function validKey(key) {
  if (!KEY.test(key) || SCHEME.test(key) || key.includes('://')) return false
  const prefix = key.slice(0, key.indexOf(':')), ref = key.slice(prefix.length + 1)
  if (ref.includes('\\') || /(?:^|\/)\.\.(?:\/|$)/.test(ref)) return false
  // Existing SoundCloud metadata keys use /artist/track or /tracks/id.
  // Other providers and synthetic IDs are never absolute filesystem paths.
  if (ref.startsWith('/')) return prefix === 'sc' && /^\/[\w-]+\/[\w-]+$/u.test(ref)
  return !win32.isAbsolute(ref)
}
function validEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !Object.hasOwn(entry, 'file')) return false
  const file = entry.file
  return typeof file === 'string' && !!file.trim() && file.length <= 2048 &&
    !/[\0\r\n]/.test(file) && !posix.isAbsolute(file) && !win32.isAbsolute(file) &&
    !SCHEME.test(file) && !file.split(/[\\/]/).includes('..')
}
// Only stat metadata for a statically approved path; no audio is read.
async function permittedFile(root, entry) {
  if (!root || !validEntry(entry)) return false
  try {
    const path = await realpath(resolve(root, entry.file))
    const rel = relative(root, path)
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || !AUDIO_EXTENSIONS.has(extname(path).toLowerCase())) return false
    const info = await stat(path)
    return info.isFile() && info.size > 0 && info.size <= MAX_AUDIO_BYTES
  } catch { return false }
}
async function readManifest(path) {
  let handle
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
    const stat = await handle.stat()
    if (!stat.isFile() || !stat.size || stat.size > MAX_MANIFEST_BYTES) throw unavailable()
    // Limit the read even if the configured file changes after the size check.
    const bytes = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const {bytesRead} = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== stat.size) throw unavailable()
    const parsed = JSON.parse(bytes.subarray(0, offset).toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || !Object.hasOwn(parsed, 'tracks') ||
      !parsed.tracks || typeof parsed.tracks !== 'object' || Array.isArray(parsed.tracks)) throw unavailable()
    return parsed.tracks
  } catch {
    // Do not leak local file names, OS errors, manifest contents, or paths.
    throw unavailable()
  } finally { await handle?.close().catch(() => {}) }
}

/**
 * Metadata-only view of the administrator's exact retransmission manifest.
 * The actual audio engine still validates the selected entry and file at play
 * time. This module never lists a directory, opens any audio, or fetches URLs.
 */
export function createAuthorizedLibrary({ manifestPath, mediaRoot, limit = 200, enableAudius = false } = {}) {
  if (typeof manifestPath !== 'string' || !manifestPath) throw unavailable()
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TRACKS) throw new RangeError('Invalid authorized library limit')
  return {
    // Classify only explicit registry entries and native Audius identifiers.
    // Exact local files also need a safe path and basic stat checks, but this
    // is not a codec probe, independent rights verification or live guarantee.
    async eligibility(keys) {
      const entries = await readManifest(manifestPath)
      const root = mediaRoot ? await realpath(mediaRoot).catch(()=>null) : null
      const result = []
      for (const key of new Set(keys)) {
        let status = 'unavailable'
        if (validKey(key)) {
          if (Object.hasOwn(entries, key) && await permittedFile(root, entries[key])) status = 'manifest'
          else if (enableAudius && /^au:[A-Za-z0-9_-]{1,80}$/.test(key)) status = 'candidate'
        }
        result.push({key,status})
      }
      return result
    },
    async list() {
      const entries = await readManifest(manifestPath)
      const result = []
      for (const [key, entry] of Object.entries(entries)) {
        if (!validKey(key) || !validEntry(entry)) continue
        const title = clean(entry.name ?? entry.title, 160)
        const artist = clean(entry.artist, 160)
        const d = entry.d ?? entry.duration ?? 0
        result.push({key, name:title || key, artist, d:typeof d === 'number' && Number.isFinite(d) && d >= 0 && d <= 14400 ? d : 0})
        if (result.length >= limit) break
      }
      return result
    }
  }
}
