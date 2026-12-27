import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync,statSync,createReadStream} from 'node:fs'
import {join} from 'node:path'

const DEFAULT_DIR=new URL('./private-data/offline',import.meta.url).pathname
const MAX_BYTES=40*1024*1024
const SAFE_ID=/^[a-f0-9]{16}$/

export function isTrustedAudioUrl(raw){
 if(typeof raw!=='string'||raw.length>1024)return false
 let u
 try{u=new URL(raw)}catch{return false}
 if(u.protocol!=='https:')return false
 const h=u.hostname.toLowerCase()
 if(!h||h==='localhost'||h.endsWith('.local')||/^(\d{1,3}\.){3}\d{1,3}$/.test(h)||h.includes(':'))return false
 return true
}

function normalizeDir(dir){
 // On Windows file URL pathname can start with /C:/
 if(process.platform==='win32'&&/^\/[a-zA-Z]:\//.test(dir))return dir.slice(1)
 return dir
}

function ensureDir(dir=DEFAULT_DIR){
 const target=normalizeDir(dir)
 mkdirSync(target,{recursive:true})
 return target
}

function indexPath(dir){return join(ensureDir(dir),'index.json')}

function readIndex(dir){
 const p=indexPath(dir)
 if(!existsSync(p))return []
 try{
  const parsed=JSON.parse(readFileSync(p,'utf8'))
  return Array.isArray(parsed)?parsed:[]
 }catch{return []}
}

function writeIndex(dir,items){
 writeFileSync(indexPath(dir),JSON.stringify(items,null,2))
}

export function offlineIdForKey(key){
 return createHash('sha256').update(String(key||'')).digest('hex').slice(0,16)
}

export function listOffline(dir=DEFAULT_DIR){
 const base=ensureDir(dir)
 return readIndex(dir).filter(it=>SAFE_ID.test(it.id)&&existsSync(join(base,it.id+'.bin')))
}

export async function saveOffline(meta,dir=DEFAULT_DIR){
 const key=String(meta?.key||'').trim().slice(0,256)
 const url=String(meta?.url||'').trim()
 if(!key)throw Error('Не указан ключ трека')
 if(!isTrustedAudioUrl(url))throw Error('Этот источник нельзя сохранить офлайн напрямую')
 const id=offlineIdForKey(key)
 const base=ensureDir(dir)
 const r=await fetch(url,{
  headers:{'User-Agent':'esll-music/0.6.0'},
  signal:AbortSignal.timeout(30000)
 })
 if(!r.ok)throw Error('Не удалось скачать аудио ('+r.status+')')
 const len=Number(r.headers.get('content-length')||0)
 if(len>MAX_BYTES)throw Error('Файл слишком большой (макс. 40 МБ)')
 const buf=Buffer.from(await r.arrayBuffer())
 if(buf.length<2048)throw Error('Некорректный аудиофайл')
 if(buf.length>MAX_BYTES)throw Error('Файл слишком большой (макс. 40 МБ)')
 const file=join(base,id+'.bin')
 writeFileSync(file,buf)
 const mime=String(r.headers.get('content-type')||'audio/mpeg').split(';')[0].trim()
 const entry={
  id,
  key,
  name:String(meta?.name||'Трек').slice(0,160),
  artist:String(meta?.artist||'').slice(0,160),
  album:String(meta?.album||'').slice(0,160),
  cover:typeof meta?.cover==='string'&&meta.cover.startsWith('https://')?meta.cover.slice(0,512):'',
  d:Math.max(0,Math.floor(Number(meta?.d)||0)),
  size:buf.length,
  mime:mime.startsWith('audio/')?mime:'audio/mpeg',
  savedAt:Date.now()
 }
 const items=readIndex(dir).filter(it=>it.id!==id)
 items.unshift(entry)
 writeIndex(dir,items)
 return entry
}

export function removeOffline(id,dir=DEFAULT_DIR){
 if(!SAFE_ID.test(String(id||'')))return false
 const base=ensureDir(dir)
 const file=join(base,id+'.bin')
 if(existsSync(file))try{unlinkSync(file)}catch{}
 const items=readIndex(dir)
 const next=items.filter(it=>it.id!==id)
 writeIndex(dir,next)
 return next.length!==items.length
}

export function getOfflineFile(id,dir=DEFAULT_DIR){
 if(!SAFE_ID.test(String(id||'')))return null
 const base=ensureDir(dir)
 const file=join(base,id+'.bin')
 if(!existsSync(file))return null
 const item=readIndex(dir).find(it=>it.id===id)
 const size=statSync(file).size
 return {file,size,mime:item?.mime||'audio/mpeg',stream:(opts)=>createReadStream(file,opts)}
}
