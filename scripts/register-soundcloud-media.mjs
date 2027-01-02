import {constants} from 'node:fs'
import {open, realpath, stat, lstat, rename, unlink} from 'node:fs/promises'
import {dirname, extname, isAbsolute, posix, relative, resolve, sep, win32} from 'node:path'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'

const MAX_JSON=2*1024*1024,MAX_AUDIO=256*1024*1024,MAX_TRACKS=500
const extensions=new Set(['.wav','.mp3','.flac','.ogg','.opus','.aac'])
const bad=message=>new Error(message)
const within=(root,path)=>{const r=relative(root,path);return !!r&&!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep)}
const text=(x,max)=>typeof x==='string'&&x.trim()&&x.length<=max&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x)?x.trim():''
function object(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)}
function normalizedTrack(t) {
  if(!object(t)||typeof t.permalink_url!=='string')throw bad('Expected official SoundCloud track metadata.')
  let url
  try{url=new URL(t.permalink_url)}catch{throw bad('Invalid SoundCloud permalink.')}
  if(url.origin!=='https://soundcloud.com'||url.username||url.password||url.search||url.hash||!/^\/[\w-]+\/[\w-]+$/.test(url.pathname)||url.pathname.length>160)throw bad('Expected an exact public SoundCloud track permalink.')
  const name=text(t.title,160),artist=text(t.user?.username,160)
  if(!name||!artist||!Number.isFinite(t.duration)||t.duration<=0||t.duration>14400000)throw bad('Invalid SoundCloud title, uploader or duration.')
  return {key:'sc:'+url.pathname,name,artist,d:t.duration/1000,source:'SoundCloud',permalink:url.href}
}
async function readJson(path,label){
  let h
  try{
    h=await open(path,constants.O_RDONLY|constants.O_NONBLOCK|(constants.O_NOFOLLOW||0))
    const info=await h.stat()
    if(!info.isFile()||!info.size||info.size>MAX_JSON)throw bad(label+' is invalid or too large.')
    const bytes=Buffer.alloc(info.size+1)
    let offset=0
    while(offset<bytes.length){const {bytesRead}=await h.read(bytes,offset,bytes.length-offset,offset);if(!bytesRead)break;offset+=bytesRead}
    if(offset!==info.size)throw bad(label+' changed while reading.')
    return {value:JSON.parse(bytes.subarray(0,offset).toString('utf8')),info}
  }catch{throw bad(label+' cannot be read as a bounded JSON file.')}
  finally{await h?.close()}
}
async function approvedEntry(root,item){
  if(!object(item))throw bad('Invalid import entry.')
  const {key,...metadata}=normalizedTrack(item.track)
  const rightsReference=text(item.rightsReference,500)
  if(!rightsReference)throw bad('Each entry requires an explicit rights reference.')
  const file=item.file
  if(typeof file!=='string'||!file||file.length>2048||/[\0\r\n]/.test(file)||posix.isAbsolute(file)||win32.isAbsolute(file)||/^[\w+.-]+:/.test(file)||file.split(/[\\/]/).includes('..'))throw bad('Use a relative local file under the media root.')
  let target,info
  try{target=await realpath(resolve(root,file));info=await stat(target)}catch{throw bad('Local audio file is missing.')}
  if(!within(root,target)||!info.isFile()||!info.size||info.size>MAX_AUDIO||!extensions.has(extname(target).toLowerCase()))throw bad('Local audio is outside the root, unsupported, empty or too large.')
  return {key,entry:{file:relative(root,target).split(sep).join('/'),...metadata,rightsReference}}
}
const sameJSON=(a,b)=>object(a)&&Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(key=>a[key]===b[key])
export async function registerSoundCloudMedia({mediaRoot,manifestPath,inputPath,apply=false}){
  if(!mediaRoot||!manifestPath||!inputPath)throw bad('Media root, manifest and input are required.')
  const root=await realpath(mediaRoot)
  if(!(await stat(root)).isDirectory())throw bad('Media root is not a directory.')
  const source=(await readJson(inputPath,'Import input')).value
  if(!Array.isArray(source)||!source.length||source.length>MAX_TRACKS)throw bad('Expected a nonempty import array of at most 500 entries.')
  const prepared=new Map()
  for(const item of source){
    const {key,entry}=await approvedEntry(root,item)
    if(prepared.has(key)&&!sameJSON(prepared.get(key),entry))throw bad('Conflicting SoundCloud entries in input.')
    prepared.set(key,entry)
  }
  // Existing manifest only; operator creates it separately. The lock prevents
  // cooperating importers from overwriting unrelated entries concurrently.
  const path=resolve(manifestPath),lockPath=path+'.lock'
  let lock,temp
  try{
    if(apply)lock=await open(lockPath,'wx',0o600)
    const initial=await lstat(path)
    if(!initial.isFile()||initial.isSymbolicLink())throw bad('Manifest must be an existing regular file.')
    const {value:manifest,info}=await readJson(path,'Manifest')
    if(!object(manifest)||!object(manifest.tracks))throw bad('Manifest must contain a tracks object.')
    if(initial.dev!==info.dev||initial.ino!==info.ino)throw bad('Manifest changed while reading.')
    let added=0,unchanged=0
    for(const [key,entry] of prepared){
      if(Object.hasOwn(manifest.tracks,key)){
        if(!sameJSON(manifest.tracks[key],entry))throw bad('An existing SoundCloud entry differs; no records changed.')
        unchanged++
      }else{manifest.tracks[key]=entry;added++}
    }
    if(Object.keys(manifest.tracks).length>MAX_TRACKS)throw bad('Manifest would exceed 500 tracks.')
    const json=JSON.stringify(manifest,null,2)+'\n'
    if(Buffer.byteLength(json)>MAX_JSON)throw bad('Manifest would exceed its size limit.')
    if(apply&&added){
      temp=resolve(dirname(path),'.soundcloud-manifest-'+randomUUID()+'.tmp')
      const handle=await open(temp,'wx',0o600)
      try{await handle.writeFile(json,'utf8');await handle.sync()}finally{await handle.close()}
      const latest=await lstat(path)
      if(!latest.isFile()||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>latest[k]!==info[k]))throw bad('Manifest changed concurrently; retry.')
      await rename(temp,path);temp=null
    }
    return {applied:!!apply,added,unchanged}
  }finally{
    if(temp)await unlink(temp).catch(()=>{})
    if(lock){await lock.close();await unlink(lockPath).catch(()=>{})}
  }
}
function args(argv){
  const options={}
  const names={'--media-root':'mediaRoot','--manifest':'manifestPath','--input':'inputPath'}
  for(let i=0;i<argv.length;i++){
    const flag=argv[i]
    if(flag==='--apply'){options.apply=true;continue}
    const name=names[flag]
    if(!name||Object.hasOwn(options,name)||!argv[i+1]||argv[i+1].startsWith('--'))throw bad('Usage: register-soundcloud-media.mjs --media-root DIR --manifest JSON --input JSON [--apply]')
    options[name]=argv[++i]
  }
  return options
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{
    const result=await registerSoundCloudMedia(args(process.argv.slice(2)))
    console.log(JSON.stringify(result))
  }catch(error){
    // POSIX errors include filesystem paths; don't print them or input values.
    console.error(error?.code?'Local operation failed; verify paths, manifest lock and permissions.':error.message)
    process.exitCode=1
  }
}
