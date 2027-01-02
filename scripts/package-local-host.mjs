// Local, offline assembly of an optional Windows self-host sidecar.
// Run on Windows x64 after npm ci --omit=dev. It does NOT download binaries,
// install/configure the service, or include any operator credentials or data.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const repo = resolve(fileURLToPath(new URL('../', import.meta.url)))
const { values } = parseArgs({ options: {
  out: {type:'string'}, node:{type:'string'}, ffmpeg:{type:'string'}, ffprobe:{type:'string'},
}, strict: true })
const die = text => { throw Error(text) }
if (process.platform !== 'win32' || process.arch !== 'x64') die('Assemble the x64 Windows host kit on x64 Windows.')
const out = values.out
if (!out || !isAbsolute(out) || existsSync(out) || !existsSync(dirname(out))) {
  die('Choose a new absolute output directory whose parent exists.')
}
const insideRepo = relative(repo, out)
if (!insideRepo || (insideRepo !== '..' && !insideRepo.startsWith('..'+sep) && !isAbsolute(insideRepo))) die('Choose an output directory outside the source checkout.')
for (const name of ['node', 'ffmpeg', 'ffprobe']) {
  const path = values[name]
  if (!path || !isAbsolute(path) || basename(path).toLowerCase() !== name+'.exe' || !statSync(path).isFile()) {
    die('Supply an absolute path to the separately verified '+name+'.exe.')
  }
}
const lock = JSON.parse(readFileSync(join(repo,'package-lock.json'),'utf8'))
const deps = Object.entries(lock.packages).filter(([name,pkg])=>name.startsWith('node_modules/')&&!pkg.dev)
const present = deps.filter(([name,pkg]) => {
  const path=join(repo,name,'package.json')
  if (!existsSync(path)) {
    if (pkg.optional) return false
    die('Missing runtime dependency. Run npm ci --omit=dev first.')
  }
  if (JSON.parse(readFileSync(path,'utf8')).version !== pkg.version || lstatSync(join(repo,name)).isSymbolicLink()) {
    die('Runtime dependency differs from the lockfile. Run npm ci --omit=dev.')
  }
  return true
})
if (!present.some(([name])=>name==='node_modules/@snazzah/davey-win32-x64-msvc')) {
  die('Missing Windows x64 DAVE native dependency. Run npm ci on Windows x64 without omitting optional dependencies.')
}
const sourceFiles = [
  'server.mjs','catalog.mjs','esll-id.mjs','telegram-auth.mjs','friends.mjs','social.mjs','db.mjs',
  'party.mjs','ytstream.mjs','package.json','package-lock.json','web','drizzle',
  ...['audio','audius-match','audius-source','auth','jam','library','now-playing','preload',
      'router','runtime','session','voice'].map(name=>'discord/'+name+'.mjs'),
  'scripts/local-discord-host.mjs','scripts/register-soundcloud-media.mjs','DISCORD-LOCAL-HOST.md','DISCORD.md',
]
const excludePrivate = source => {
  const name = basename(source).toLowerCase()
  if (lstatSync(source).isSymbolicLink()) die('Unexpected symlink in kit inputs.')
  return name !== '.env' && !name.startsWith('.env.') &&
    name !== 'private-data' && name !== 'server-data' && name !== 'private-config' &&
    !/\.sqlite(?:3)?(?:-|$)/.test(name) && !/\.log$/.test(name) && name !== '.npmrc'
}
mkdirSync(out)
try {
  const app = join(out,'app')
  mkdirSync(app)
  for(const name of ['node','ffmpeg','ffprobe'])cpSync(values[name],join(out,name+'.exe'))
  for(const name of sourceFiles)cpSync(join(repo,name),join(app,name),{recursive:true,filter:excludePrivate})
  // Copy only lockfile entries, never unrelated top-level node_modules files.
  // Nested package subtrees are copied as part of their containing dependency.
  const top = present.filter(([name])=>!name.slice('node_modules/'.length).includes('/node_modules/'))
  for(const [name] of top)cpSync(join(repo,name),join(app,name),{recursive:true,filter:excludePrivate})
  mkdirSync(join(out,'private-config'))
  mkdirSync(join(out,'server-data'))
  for(const name of ['DISCORD-LOCAL-HOST.md','DISCORD.md'])cpSync(join(repo,name),join(out,name))
  if(readdirSync(join(out,'private-config')).length||readdirSync(join(out,'server-data')).length)die('Private data was unexpectedly staged.')
  console.log('Offline local host kit assembled; configure privately before installation.')
} catch(e) {
  // The new directory is ours. Never overwrite/remove an existing host.
  rmSync(out,{force:true,recursive:true})
  throw e
}
