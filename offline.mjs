import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync,statSync,createReadStream} from 'node:fs'
import {join} from 'node:path'

const DEFAULT_DIR=new URL('./private-data/offline',import.meta.url).pathname
const MAX_BYTES=40*1024*1024
const MAX_LOCAL_BYTES=80*1024*1024
const MAX_COVER_BYTES=5*1024*1024
const SAFE_ID=/^[a-f0-9]{16}$/

export function defaultOfflineDir(){
 if(process.platform==='win32'&&process.env.LOCALAPPDATA){
  return join(process.env.LOCALAPPDATA,'esll-music','offline')
 }
 return DEFAULT_DIR
}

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
 if(process.platform==='win32'&&/^\/[a-zA-Z]:\//.test(dir))return dir.slice(1)
 return dir
}

function ensureDir(dir=defaultOfflineDir()){
 const target=normalizeDir(dir)
 mkdirSync(target,{recursive:true})
 return target
}

function indexPath(dir=defaultOfflineDir()){return join(ensureDir(dir),'index.json')}

function readIndex(dir=defaultOfflineDir()){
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

export function listOffline(dir=defaultOfflineDir()){
 const base=ensureDir(dir)
 return readIndex(dir).filter(it=>SAFE_ID.test(it.id)&&existsSync(join(base,it.id+'.bin'))).map(it=>({
  ...it,
  hasCover:existsSync(join(base,it.id+'.img')),
  hasLyrics:existsSync(join(base,it.id+'.lrc.json'))
 }))
}

export async function saveOffline(meta,dir=defaultOfflineDir()){
 const key=String(meta?.key||'').trim().slice(0,256)
 const url=String(meta?.url||'').trim()
 if(!key)throw Error('Не указан ключ трека')
 if(!isTrustedAudioUrl(url))throw Error('Этот источник нельзя сохранить офлайн напрямую')
 const id=offlineIdForKey(key)
 const base=ensureDir(dir)
 const r=await fetch(url,{
  headers:{'User-Agent':'esll-music/0.7.0'},
  signal:AbortSignal.timeout(30000)
 })
 if(!r.ok)throw Error('Не удалось скачать аудио ('+r.status+')')
 const len=Number(r.headers.get('content-length')||0)
 if(len>MAX_BYTES)throw Error('Файл слишком большой (макс. 40 МБ)')
 const buf=Buffer.from(await r.arrayBuffer())
 if(buf.length<2048)throw Error('Некорректный аудиофайл')
 if(buf.length>MAX_BYTES)throw Error('Файл слишком большой (макс. 40 МБ)')
 writeFileSync(join(base,id+'.bin'),buf)

 // Best-effort cover download
 let hasCover=false,coverMime='image/jpeg'
 const coverUrl=typeof meta?.cover==='string'&&isTrustedAudioUrl(meta.cover)?meta.cover:''
 if(coverUrl){
  try{
   const cr=await fetch(coverUrl,{headers:{'User-Agent':'esll-music/0.7.0'},signal:AbortSignal.timeout(8000)})
   if(cr.ok){
    const cbuf=Buffer.from(await cr.arrayBuffer())
    const ct=String(cr.headers.get('content-type')||'image/jpeg').split(';')[0].trim()
    if(cbuf.length>256&&cbuf.length<=MAX_COVER_BYTES&&ct.startsWith('image/')){
     writeFileSync(join(base,id+'.img'),cbuf)
     hasCover=true;coverMime=ct
    }
   }
  }catch{}
 }

 // Best-effort lyrics save
 let hasLyrics=false
 if(meta?.lyrics&&(meta.lyrics.synced||meta.lyrics.text)){
  try{
   const payload={
    synced:String(meta.lyrics.synced||'').slice(0,120000),
    text:String(meta.lyrics.text||'').slice(0,120000),
    source:String(meta.lyrics.source||'Офлайн-текст').slice(0,64)
   }
   writeFileSync(join(base,id+'.lrc.json'),JSON.stringify(payload))
   hasLyrics=true
  }catch{}
 }

 const mime=String(r.headers.get('content-type')||'audio/mpeg').split(';')[0].trim()
 const entry={
  id,
  key,
  name:String(meta?.name||'Трек').slice(0,160),
  artist:String(meta?.artist||'').slice(0,160),
  album:String(meta?.album||'').slice(0,160),
  cover:coverUrl.slice(0,512),
  coverMime:hasCover?coverMime:'',
  hasCover,
  hasLyrics,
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

export function saveLocalUpload(meta,audioBuf,cover=null,dir=defaultOfflineDir()){
 if(!Buffer.isBuffer(audioBuf)||audioBuf.length<256)throw Error('Некорректный аудиофайл')
 if(audioBuf.length>MAX_LOCAL_BYTES)throw Error('Файл слишком большой (макс. 80 МБ)')
 const id=createHash('sha256').update(audioBuf).digest('hex').slice(0,16)
 const key='local:'+id
 const base=ensureDir(dir)
 writeFileSync(join(base,id+'.bin'),audioBuf)
 let hasCover=false,coverMime=''
 if(cover?.buf&&Buffer.isBuffer(cover.buf)&&cover.buf.length>128&&cover.buf.length<=MAX_COVER_BYTES){
  const ct=String(cover.mime||'image/jpeg').split(';')[0].trim().toLowerCase()
  if(ct.startsWith('image/')){
   writeFileSync(join(base,id+'.img'),cover.buf)
   hasCover=true;coverMime=ct
  }
 }else if(existsSync(join(base,id+'.img'))){
  hasCover=true
  coverMime=readIndex(dir).find(it=>it.id===id)?.coverMime||'image/jpeg'
 }
 const rawMime=String(meta?.mime||'audio/mpeg').split(';')[0].trim().toLowerCase()
 const entry={
  id,
  key,
  local:true,
  name:String(meta?.name||'Трек').trim().slice(0,160)||'Трек',
  artist:String(meta?.artist||'Локальный файл').trim().slice(0,160)||'Локальный файл',
  album:String(meta?.album||'').trim().slice(0,160),
  cover:'',
  coverMime:hasCover?coverMime:'',
  hasCover,
  hasLyrics:existsSync(join(base,id+'.lrc.json')),
  d:Math.max(0,Math.floor(Number(meta?.d)||0)),
  size:audioBuf.length,
  mime:rawMime.startsWith('audio/')?rawMime:'audio/mpeg',
  fxKey:String(meta?.fxKey||key).slice(0,200),
  savedAt:Date.now()
 }
 const items=readIndex(dir).filter(it=>it.id!==id)
 items.unshift(entry)
 writeIndex(dir,items)
 return entry
}

export function updateOfflineCover(id,coverBuf,coverMime,dir=defaultOfflineDir()){
 if(!SAFE_ID.test(String(id||'')))return false
 const ct=String(coverMime||'image/jpeg').split(';')[0].trim().toLowerCase()
 if(!ct.startsWith('image/')||!Buffer.isBuffer(coverBuf)||coverBuf.length<=128||coverBuf.length>MAX_COVER_BYTES)return false
 const base=ensureDir(dir)
 if(!existsSync(join(base,id+'.bin')))return false
 writeFileSync(join(base,id+'.img'),coverBuf)
 const items=readIndex(dir)
 const idx=items.findIndex(it=>it.id===id)
 if(idx>=0){
  items[idx]={...items[idx],hasCover:true,coverMime:ct}
  writeIndex(dir,items)
 }
 return true
}

export function removeOffline(id,dir=defaultOfflineDir()){
 if(!SAFE_ID.test(String(id||'')))return false
 const base=ensureDir(dir)
 for(const ext of ['.bin','.img','.lrc.json']){
  const file=join(base,id+ext)
  if(existsSync(file))try{unlinkSync(file)}catch{}
 }
 const items=readIndex(dir)
 const next=items.filter(it=>it.id!==id)
 writeIndex(dir,next)
 return next.length!==items.length
}

export function getOfflineFile(id,dir=defaultOfflineDir()){
 if(!SAFE_ID.test(String(id||'')))return null
 const base=ensureDir(dir)
 const file=join(base,id+'.bin')
 if(!existsSync(file))return null
 const item=readIndex(dir).find(it=>it.id===id)
 const size=statSync(file).size
 return {file,size,mime:item?.mime||'audio/mpeg',stream:(opts)=>createReadStream(file,opts)}
}

export function getOfflineCover(id,dir=defaultOfflineDir()){
 if(!SAFE_ID.test(String(id||'')))return null
 const base=ensureDir(dir)
 const file=join(base,id+'.img')
 if(!existsSync(file))return null
 const item=readIndex(dir).find(it=>it.id===id)
 return {buf:readFileSync(file),mime:item?.coverMime||'image/jpeg'}
}

export function getOfflineLyrics(id,dir=defaultOfflineDir()){
 if(!SAFE_ID.test(String(id||'')))return null
 const base=ensureDir(dir)
 const file=join(base,id+'.lrc.json')
 if(!existsSync(file))return null
 try{return JSON.parse(readFileSync(file,'utf8'))}catch{return null}
}
