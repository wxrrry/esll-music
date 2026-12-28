import {execFile, spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {Readable} from 'node:stream'

const SAFE_YT_ID=/^[\w-]{11}$/
const CACHE_TTL=20*60*1000
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'
const streamCache=new Map()
let cachedBin=undefined

export function findYtDlp(){
 if(cachedBin!==undefined)return cachedBin
 const candidates=[
  join(process.cwd(),'yt-dlp.exe'),
  join(process.cwd(),'yt-dlp'),
  '/usr/local/bin/yt-dlp',
  'yt-dlp'
 ]
 for(const c of candidates){
  if(c==='yt-dlp'){cachedBin=c;return c}
  if(existsSync(c)){cachedBin=c;return c}
 }
 cachedBin=null
 return null
}

function getProxy(){
 return String(process.env.YTDLP_PROXY||'').trim()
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
 const proxy=getProxy()
 const args=[
  '--no-playlist',
  '--no-warnings',
  '--no-check-certificates',
  ...(proxy?['--proxy',proxy]:[]),
  '-f','bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best',
  '-g',
  'https://www.youtube.com/watch?v='+videoId
 ]
 const url=await new Promise(resolve=>{
  execFile(bin,args,{timeout:20000,windowsHide:true},(err,stdout)=>{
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

function parseHttpHeaderBlock(raw){
 const lines=raw.split('\r\n')
 const statusMatch=(lines[0]||'').match(/^HTTP\/[\d.]+\s+(\d{3})/i)
 const status=statusMatch?Number(statusMatch[1]):0
 const headers={}
 for(let i=1;i<lines.length;i++){
  const idx=lines[i].indexOf(':')
  if(idx<=0)continue
  headers[lines[i].slice(0,idx).trim().toLowerCase()]=lines[i].slice(idx+1).trim()
 }
 return {status,headers}
}

async function streamViaCurlProxy(req,res,videoId,info,proxy,retried=false){
 const args=['-sS','-i','--no-buffer','--max-time','25','--proxy',proxy,'-A',UA]
 if(req.headers.range)args.push('-H','Range: '+req.headers.range)
 args.push(info.url)

 const child=spawn('curl',args,{stdio:['ignore','pipe','pipe']})
 let buf=Buffer.alloc(0)
 let headersDone=false
 let finished=false
 const cleanup=()=>{
  if(finished)return
  finished=true
  try{if(!child.killed)child.kill('SIGKILL')}catch{}
 }
 res.on('close',cleanup)

 child.stdout.on('data',chunk=>{
  if(finished)return
  if(headersDone){
   res.write(chunk)
   return
  }
  buf=Buffer.concat([buf,chunk])
  while(!headersDone){
   const sep=buf.indexOf('\r\n\r\n')
   if(sep===-1){
    if(buf.length>65536){
     cleanup()
     if(!res.headersSent)res.writeHead(502)
     res.end()
    }
    return
   }
   const rawBlock=buf.subarray(0,sep).toString('latin1')
   buf=buf.subarray(sep+4)
   const {status,headers}=parseHttpHeaderBlock(rawBlock)
   // Skip CONNECT tunnel / 1xx preambles
   if(/connection established/i.test(rawBlock.split('\r\n')[0]||'')||(status>=100&&status<200)){
    continue
   }
   if(status===403&&!retried){
    cleanup()
    res.off('close',cleanup)
    streamCache.delete(videoId)
    resolveYoutubeAudio(videoId).then(next=>{
     if(!next){if(!res.headersSent)res.writeHead(502);return res.end()}
     streamViaCurlProxy(req,res,videoId,next,proxy,true)
    }).catch(()=>{if(!res.headersSent)res.writeHead(502);res.end()})
    return
   }
   headersDone=true
   const outHeaders={
    'Content-Type':headers['content-type']||info.mime,
    'Accept-Ranges':'bytes',
    'Cache-Control':'private, max-age=300'
   }
   if(headers['content-length'])outHeaders['Content-Length']=headers['content-length']
   if(headers['content-range'])outHeaders['Content-Range']=headers['content-range']
   res.writeHead(status===206?206:(status>=200&&status<300)?200:502,outHeaders)
   if(buf.length>0){
    res.write(buf)
    buf=Buffer.alloc(0)
   }
  }
 })

 child.stdout.on('end',()=>{
  if(finished)return
  finished=true
  if(!headersDone&&!res.headersSent)res.writeHead(502)
  res.end()
 })
 child.on('error',()=>{
  if(finished)return
  finished=true
  if(!res.headersSent)res.writeHead(502)
  res.end()
 })
 child.stderr.on('data',()=>{})
}

export async function streamYoutubeAudio(req,res,videoId){
 if(!SAFE_YT_ID.test(String(videoId||''))){res.writeHead(400);return res.end()}
 let info=await resolveYoutubeAudio(videoId)
 if(!info){res.writeHead(404);return res.end()}
 const proxy=getProxy()
 if(proxy){
  return streamViaCurlProxy(req,res,videoId,info,proxy,false)
 }
 const headers={'User-Agent':UA}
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
