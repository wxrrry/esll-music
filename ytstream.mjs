import {execFile, spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {Readable} from 'node:stream'

const SAFE_YT_ID=/^[\w-]{11}$/
const CACHE_TTL=20*60*1000
const VISITOR_TTL=30*60*1000
// YouTube googlevideo throttles unbounded/non-ranged downloads to ~7-25 KB/s;
// bounded 512 KB range chunks stream at full CDN speed.
const STREAM_CHUNK_BYTES=512*1024
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'
const VISIONOS_UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
const streamCache=new Map()
const inFlight=new Map()
let visitorCache={value:'',expires:0}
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

async function postJson(url,headers,payload,proxy,timeoutMs=6000){
 const body=JSON.stringify(payload)
 if(!proxy){
  const r=await fetch(url,{method:'POST',headers,body,signal:AbortSignal.timeout(timeoutMs)})
  if(!r.ok)return null
  return r.json().catch(()=>null)
 }
 return new Promise(resolve=>{
  const args=['-sS','--max-time',String(Math.max(2,Math.ceil(timeoutMs/1000))),'--proxy',proxy,'-X','POST']
  for(const [k,v] of Object.entries(headers))args.push('-H',`${k}: ${v}`)
  args.push('--data-binary','@-',url)
  const child=spawn('curl',args,{stdio:['pipe','pipe','ignore']})
  const chunks=[]
  let total=0
  const timer=setTimeout(()=>{try{child.kill('SIGKILL')}catch{};resolve(null)},timeoutMs+1500)
  child.stdout.on('data',c=>{
   total+=c.length
   if(total<=2*1024*1024)chunks.push(c)
  })
  child.on('error',()=>{clearTimeout(timer);resolve(null)})
  child.on('close',code=>{
   clearTimeout(timer)
   if(code!==0)return resolve(null)
   try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))}catch{resolve(null)}
  })
  try{child.stdin.end(body)}catch{clearTimeout(timer);resolve(null)}
 })
}

async function getText(url,ua,proxy,timeoutMs=5000){
 if(!proxy){
  const r=await fetch(url,{headers:{'User-Agent':ua},signal:AbortSignal.timeout(timeoutMs)})
  return r.ok?r.text():''
 }
 return new Promise(resolve=>{
  const args=['-sS','--max-time',String(Math.max(2,Math.ceil(timeoutMs/1000))),'--proxy',proxy,'-A',ua,url]
  execFile('curl',args,{timeout:timeoutMs+1500,maxBuffer:2*1024*1024,windowsHide:true},(err,stdout)=>{
   if(err)return resolve('')
   resolve(String(stdout||''))
  })
 })
}

async function getVisitorData(force=false,proxy=''){
 if(!force&&visitorCache.value&&visitorCache.expires>Date.now())return visitorCache.value
 try{
  const sw=await getText('https://www.youtube.com/sw.js_data',VISIONOS_UA,proxy,5000)
  const m=sw.match(/"(Cg[A-Za-z0-9%_-]{20,})"/)
  let value=m?decodeURIComponent(m[1]):''
  if(!value){
   const data=await postJson(
    'https://www.youtube.com/youtubei/v1/guide?prettyPrint=false',
    {'Content-Type':'application/json','User-Agent':VISIONOS_UA},
    {context:{client:{clientName:'WEB',clientVersion:'2.20261201.00.00'}}},
    proxy,
    5000
   )
   value=String(data?.responseContext?.visitorData||'')
  }
  if(value)visitorCache={value,expires:Date.now()+VISITOR_TTL}
  return value
 }catch{return ''}
}

async function resolveViaVisionOS(videoId,retry=false,proxy=''){
 const vis=await getVisitorData(retry,proxy)
 if(!vis)return null
 try{
  const data=await postJson(
   'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
   {
    'Content-Type':'application/json',
    'User-Agent':VISIONOS_UA,
    'X-YouTube-Client-Name':'101',
    'X-YouTube-Client-Version':'1.02',
    'X-Goog-Visitor-Id':vis
   },
   {
    videoId,
    context:{
     client:{
      clientName:'VISIONOS',
      clientVersion:'1.02',
      deviceMake:'Apple',
      deviceModel:'RealityDevice17,1',
      userAgent:VISIONOS_UA,
      osName:'visionOS',
      osVersion:'26.5.23O471',
      visitorData:vis,
      hl:'en',
      gl:'DE'
     }
    },
    contentCheckOk:true,
    racyCheckOk:true
   },
   proxy,
   6000
  )
  const status=data?.playabilityStatus?.status
  if(status!=='OK'){
   if(!retry&&(status==='LOGIN_REQUIRED'||status==='UNPLAYABLE')){
    visitorCache={value:'',expires:0}
    return resolveViaVisionOS(videoId,true,proxy)
   }
   return null
  }
  const fmts=(data?.streamingData?.adaptiveFormats||[])
   .filter(f=>typeof f?.url==='string'&&f.url.startsWith('https://')&&/^audio\//i.test(f.mimeType||''))
  if(!fmts.length)return null
  const pick=
   fmts.find(f=>f.itag===140)||
   fmts.filter(f=>/^audio\/mp4/i.test(f.mimeType||'')).sort((a,b)=>(b.bitrate||0)-(a.bitrate||0))[0]||
   fmts.sort((a,b)=>(b.bitrate||0)-(a.bitrate||0))[0]
  if(!pick)return null
  const mime=/^audio\/webm/i.test(pick.mimeType||'')?'audio/webm':guessMime(pick.url)
  return {url:pick.url,mime,ua:VISIONOS_UA}
 }catch{return null}
}

export async function resolveYoutubeAudio(videoId){
 if(!SAFE_YT_ID.test(String(videoId||'')))return null
 const hit=streamCache.get(videoId)
 if(hit&&hit.expires>Date.now())return hit.data
 if(inFlight.has(videoId))return inFlight.get(videoId)
 const task=(async()=>{
  const proxy=getProxy()
  // Direct VISIONOS InnerTube resolves in ~60-200ms (including via SOCKS5/HTTP proxy).
  let data=await resolveViaVisionOS(videoId,false,proxy)
  if(!data){
   const bin=findYtDlp()
   if(bin){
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
    if(url)data={url,mime:guessMime(url),ua:UA}
   }
  }
  if(!data)return null
  if(streamCache.size>=120)streamCache.delete(streamCache.keys().next().value)
  streamCache.set(videoId,{data,expires:Date.now()+CACHE_TTL})
  return data
 })().finally(()=>{inFlight.delete(videoId)})
 inFlight.set(videoId,task)
 return task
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
    'Cache-Control':'private, max-age=300',
    'Access-Control-Allow-Origin':'*',
    'Access-Control-Expose-Headers':'Content-Range, Content-Length, Accept-Ranges'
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

function parseRangeHeader(raw){
 const m=String(raw||'').trim().match(/^bytes=(\d+)-(\d*)$/i)
 if(!m)return null
 const start=Number(m[1])
 const end=m[2]!==''?Number(m[2]):null
 if(!Number.isFinite(start)||start<0)return null
 if(end!==null&&(!Number.isFinite(end)||end<start))return null
 return {start,end}
}

function parseTotalFromContentRange(cr){
 const m=String(cr||'').match(/\/(\d+)$/)
 return m?Number(m[1]):0
}

function fetchCurlChunk(url,ua,from,to,proxy,isClosed){
 return new Promise(resolve=>{
  const args=['-sS','-i','--no-buffer','--max-time','15','--proxy',proxy,'-A',ua,'-H',`Range: bytes=${from}-${to}`,url]
  const child=spawn('curl',args,{stdio:['ignore','pipe','ignore']})
  let buf=Buffer.alloc(0)
  let headersDone=false
  let settled=false
  const finish=val=>{if(!settled){settled=true;resolve(val)}}
  const kill=()=>{try{if(!child.killed)child.kill('SIGKILL')}catch{}}
  const bodyChunks=[]
  let status=0
  let headers={}
  child.stdout.on('data',chunk=>{
   if(isClosed()){kill();return finish(null)}
   if(headersDone){bodyChunks.push(chunk);return}
   buf=Buffer.concat([buf,chunk])
   while(!headersDone){
    const sep=buf.indexOf('\r\n\r\n')
    if(sep===-1){
     if(buf.length>65536){kill();return finish(null)}
     return
    }
    const rawBlock=buf.subarray(0,sep).toString('latin1')
    buf=buf.subarray(sep+4)
    const parsed=parseHttpHeaderBlock(rawBlock)
    if(/connection established/i.test(rawBlock.split('\r\n')[0]||'')||(parsed.status>=100&&parsed.status<200)){
     continue
    }
    status=parsed.status
    headers=parsed.headers
    headersDone=true
    if(buf.length>0){bodyChunks.push(buf);buf=Buffer.alloc(0)}
   }
  })
  child.on('error',()=>finish(null))
  child.on('close',()=>{
   if(!headersDone)return finish(null)
   finish({status,headers,bodyBuffer:Buffer.concat(bodyChunks)})
  })
 })
}

export async function streamYoutubeAudio(req,res,videoId){
 if(!SAFE_YT_ID.test(String(videoId||''))){res.writeHead(400);return res.end()}
 let info=await resolveYoutubeAudio(videoId)
 if(!info){res.writeHead(404);return res.end()}
 const proxy=getProxy()
 let closed=false
 const onClose=()=>{closed=true}
 res.on('close',onClose)
 const parsed=parseRangeHeader(req.headers.range)
 const start=parsed?parsed.start:0
 const requestedEnd=parsed?parsed.end:null
 const fetchChunk=async(from,to)=>{
  if(proxy){
   let r=await fetchCurlChunk(info.url,info.ua||UA,from,to,proxy,()=>closed)
   if(r?.status===403&&!closed){
    streamCache.delete(videoId)
    const next=await resolveYoutubeAudio(videoId)
    if(!next)return null
    info=next
    r=await fetchCurlChunk(info.url,info.ua||UA,from,to,proxy,()=>closed)
   }
   if(!r)return null
   return {
    status:r.status,
    ok:r.status>=200&&r.status<300,
    headers:{get:k=>r.headers[String(k).toLowerCase()]||null},
    bodyBuffer:r.bodyBuffer
   }
  }
  const headers={'User-Agent':info.ua||UA,'Range':`bytes=${from}-${to}`}
  let upstream=await fetch(info.url,{headers,signal:AbortSignal.timeout(15000)})
  if(upstream.status===403){
   streamCache.delete(videoId)
   const next=await resolveYoutubeAudio(videoId)
   if(!next)return null
   info=next
   headers['User-Agent']=info.ua||UA
   upstream=await fetch(info.url,{headers,signal:AbortSignal.timeout(15000)})
  }
  return upstream
 }
 try{
  let pos=start
  let finalEnd=requestedEnd
  let total=0
  let firstChunk=true
  let refCount=0
  while(!closed){
   const chunkEnd=finalEnd!==null?Math.min(pos+STREAM_CHUNK_BYTES-1,finalEnd):pos+STREAM_CHUNK_BYTES-1
   const upstream=await fetchChunk(pos,chunkEnd)
   if(!upstream||(!upstream.ok&&upstream.status!==206)){
    if(!res.headersSent)res.writeHead(upstream?.status===416?416:502)
    return res.end()
   }
   const cr=upstream.headers.get('content-range')
   if(firstChunk){
    firstChunk=false
    total=parseTotalFromContentRange(cr)
    if(!total){
     const cl=Number(upstream.headers.get('content-length')||0)
     if(upstream.status===200&&cl>0)total=cl
    }
    if(total>0){
     if(start>=total){res.writeHead(416,{'Content-Range':`bytes */${total}`});return res.end()}
     finalEnd=requestedEnd!==null?Math.min(requestedEnd,total-1):total-1
    }
    const outHeaders={
     'Content-Type':upstream.headers.get('content-type')||info.mime,
     'Accept-Ranges':'bytes',
     'Cache-Control':'private, max-age=300',
     'Access-Control-Allow-Origin':'*',
     'Access-Control-Expose-Headers':'Content-Range, Content-Length, Accept-Ranges'
    }
    if(parsed&&total>0){
     outHeaders['Content-Range']=`bytes ${start}-${finalEnd}/${total}`
     outHeaders['Content-Length']=String(finalEnd-start+1)
     res.writeHead(206,outHeaders)
    }else if(!parsed&&total>0){
     outHeaders['Content-Length']=String(total)
     res.writeHead(200,outHeaders)
    }else{
     const cl=upstream.headers.get('content-length')
     if(cl)outHeaders['Content-Length']=cl
     if(cr)outHeaders['Content-Range']=cr
     res.writeHead(upstream.status===206?206:200,outHeaders)
    }
   }
   let chunkBytes=0
   if(upstream.bodyBuffer){
    if(upstream.bodyBuffer.length>0&&!closed){
     chunkBytes=upstream.bodyBuffer.length
     if(!res.write(upstream.bodyBuffer)){
      await new Promise(resolve=>{
       const doneWait=()=>{res.off('drain',doneWait);res.off('close',doneWait);resolve()}
       res.once('drain',doneWait)
       res.once('close',doneWait)
      })
     }
    }
   }else{
    if(!upstream.body)break
    const reader=upstream.body.getReader()
    try{
     while(!closed){
      const {done,value}=await reader.read()
      if(done)break
      if(!value?.byteLength)continue
      chunkBytes+=value.byteLength
      if(!res.write(value)){
       await new Promise(resolve=>{
        const doneWait=()=>{res.off('drain',doneWait);res.off('close',doneWait);resolve()}
        res.once('drain',doneWait)
        res.once('close',doneWait)
       })
      }
     }
    }finally{
     try{reader.cancel()}catch{}
    }
   }
   pos+=chunkBytes
   refCount+=1
   if(finalEnd!==null&&pos>finalEnd)break
   if(chunkBytes===0||upstream.status===200)break
   if(refCount>256)break
  }
  if(!closed)res.end()
 }catch{
  if(!res.headersSent)res.writeHead(502)
  if(!closed)res.end()
 }finally{
  res.off('close',onClose)
 }
}
