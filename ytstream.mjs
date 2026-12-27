import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {Readable} from 'node:stream'

const SAFE_YT_ID=/^[\w-]{11}$/
const CACHE_TTL=20*60*1000
const streamCache=new Map()
let cachedBin=undefined

export function findYtDlp(){
 if(cachedBin!==undefined)return cachedBin
 const candidates=[
  join(process.cwd(),'yt-dlp.exe'),
  join(process.cwd(),'yt-dlp'),
  'yt-dlp'
 ]
 for(const c of candidates){
  if(c==='yt-dlp'){cachedBin=c;return c}
  if(existsSync(c)){cachedBin=c;return c}
 }
 cachedBin=null
 return null
}

function guessMime(url){
 if(/mime=audio(?:%2F|\/)webm/i.test(url))return 'audio/webm'
 if(/mime=audio(?:%2F|\/)mp4/i.test(url))return 'audio/mp4'
 return 'audio/mp4'
}

export async function resolveYoutubeAudio(videoId){
 if(!SAFE_YT_ID.test(String(videoId||'')))return null
 const hit=streamCache.get(videoId)
 if(hit&&hit.expires>Date.now())return hit.data
 const bin=findYtDlp()
 if(!bin)return null
 const url=await new Promise(resolve=>{
  execFile(bin,[
   '--no-playlist',
   '--no-warnings',
   '--no-check-certificates',
   '-f','bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best',
   '-g',
   'https://www.youtube.com/watch?v='+videoId
  ],{timeout:15000,windowsHide:true},(err,stdout)=>{
   if(err)return resolve('')
   const first=String(stdout||'').split(/\r?\n/).map(s=>s.trim()).find(s=>s.startsWith('https://'))
   resolve(first||'')
  })
 })
 if(!url)return null
 const data={url,mime:guessMime(url)}
 if(streamCache.size>=80)streamCache.delete(streamCache.keys().next().value)
 streamCache.set(videoId,{data,expires:Date.now()+CACHE_TTL})
 return data
}

export async function streamYoutubeAudio(req,res,videoId){
 if(!SAFE_YT_ID.test(String(videoId||''))){res.writeHead(400);return res.end()}
 let info=await resolveYoutubeAudio(videoId)
 if(!info){res.writeHead(404);return res.end()}
 const headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'}
 if(req.headers.range)headers.Range=req.headers.range
 try{
  let upstream=await fetch(info.url,{headers,signal:AbortSignal.timeout(20000)})
  if(upstream.status===403){
   streamCache.delete(videoId)
   info=await resolveYoutubeAudio(videoId)
   if(!info){res.writeHead(502);return res.end()}
   upstream=await fetch(info.url,{headers,signal:AbortSignal.timeout(20000)})
  }
  const outHeaders={
   'Content-Type':upstream.headers.get('content-type')||info.mime,
   'Accept-Ranges':'bytes',
   'Cache-Control':'private, max-age=300'
  }
  const len=upstream.headers.get('content-length')
  const cr=upstream.headers.get('content-range')
  if(len)outHeaders['Content-Length']=len
  if(cr)outHeaders['Content-Range']=cr
  res.writeHead(upstream.status===206?206:upstream.ok?200:502,outHeaders)
  if(!upstream.body)return res.end()
  const stream=Readable.fromWeb(upstream.body)
  stream.on('error',()=>res.destroy())
  res.on('close',()=>stream.destroy())
  stream.pipe(res)
 }catch{
  if(!res.headersSent)res.writeHead(502)
  res.end()
 }
}
