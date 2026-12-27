import {presence} from './presence.mjs'
import {account} from './social.mjs'
import {openDB} from './db.mjs'
import {checkUpdate,downloadAndInstall} from './update.mjs'
import {listOffline,saveOffline,removeOffline,getOfflineFile} from './offline.mjs'
const database=openDB()
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {api,autoResolve} from './catalog.mjs'
const port=Number(process.env.PORT||5195),host='127.0.0.1:'+port
const types={html:'text/html; charset=utf-8',js:'application/javascript',css:'text/css',mp3:'audio/mpeg',png:'image/png',woff2:'font/woff2',txt:'text/plain'}
createServer(async(req,res)=>{
 try{
 if(req.headers.host!==host||!['GET','POST'].includes(req.method)||!req.url.startsWith('/')||req.url.startsWith('//')){res.writeHead(400);return res.end()}
 const url=new URL(req.url,'http://'+host)
 if(url.pathname.startsWith('/api/')){
  let result
  if(url.pathname==='/api/activity'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'||!process.env.ESLL_ENGINE){res.writeHead(403);return res.end()}
   let body=''
   for await(const part of req){body+=part;if(body.length>6000){res.writeHead(413);return res.end()}}
   const m=JSON.parse(body),meta={
    title:String(m.title||'').slice(0,128),
    artist:String(m.artist||'').slice(0,128),
    album:String(m.album||'').slice(0,128),
    source:String(m.source||'').slice(0,48),
    playing:!!m.playing,
    showPaused:!!m.showPaused,
    position:Math.max(0,Math.min(86400,Number(m.position)||0)),
    duration:Math.max(0,Math.min(86400,Number(m.duration)||0)),
    discordId:String(m.discordId||''),
    cover:/^https:\/\/[\w.-]+\//.test(m.cover)?m.cover.slice(0,512):'',
    url:/^https:\/\/[\w.-]+\//.test(m.url)?m.url.slice(0,512):''
   }
   const status=presence(meta)
   if(meta.title)await fetch('http://'+process.env.ESLL_ENGINE+'/media',{method:'POST',headers:{'X-Engine':process.env.ESLL_TOKEN},body:JSON.stringify(meta),signal:AbortSignal.timeout(2000)}).catch(()=>{})
   result=Response.json({status})
  }else if(url.pathname==='/api/window'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'||!process.env.ESLL_ENGINE){res.writeHead(403);return res.end()}
   let body=''
   for await(const part of req){body+=part;if(body.length>500){res.writeHead(413);return res.end()}}
   const {action}=JSON.parse(body||'{}')
   if(['minimize','maximize','close','drag'].includes(action)){
    await fetch('http://'+process.env.ESLL_ENGINE+'/window',{method:'POST',headers:{'X-Engine':process.env.ESLL_TOKEN},body:JSON.stringify({action}),signal:AbortSignal.timeout(1500)}).catch(()=>{})
   }
   result=Response.json({ok:true})
  }else if(url.pathname==='/api/update'){
   result=Response.json(await checkUpdate(url.searchParams.get('force')==='1'))
  }else if(url.pathname==='/api/update/install'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   let body=''
   for await(const part of req){body+=part;if(body.length>2000){res.writeHead(413);return res.end()}}
   const payload=JSON.parse(body||'{}')
   result=Response.json(await downloadAndInstall(payload.downloadUrl,payload.releaseUrl))
  }else if(url.pathname==='/api/offline'){
   result=Response.json({items:listOffline()})
  }else if(url.pathname==='/api/offline/save'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   let body=''
   for await(const part of req){body+=part;if(body.length>8000){res.writeHead(413);return res.end()}}
   try{result=Response.json({item:await saveOffline(JSON.parse(body||'{}'))})}
   catch(e){result=Response.json({error:e.message||'Ошибка сохранения'},{status:422})}
  }else if(url.pathname==='/api/offline/remove'){
   if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
   let body=''
   for await(const part of req){body+=part;if(body.length>500){res.writeHead(413);return res.end()}}
   const {id}=JSON.parse(body||'{}')
   result=Response.json({removed:removeOffline(id)})
  }else if(url.pathname.startsWith('/api/offline/file/')){
   const fileId=url.pathname.slice('/api/offline/file/'.length)
   const found=getOfflineFile(fileId)
   if(!found){res.writeHead(404);return res.end()}
   const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
   res.setHeader('Content-Type',found.mime)
   res.setHeader('Accept-Ranges','bytes')
   res.setHeader('Cache-Control','private, max-age=3600')
   if(range){
    const from=+range[1],to=Math.min(found.size-1,range[2]?+range[2]:found.size-1)
    if(from>to){res.writeHead(416);return res.end()}
    res.writeHead(206,{'Content-Range':'bytes '+from+'-'+to+'/'+found.size,'Content-Length':to-from+1})
    return found.stream({start:from,end:to}).pipe(res)
   }
   res.writeHead(200,{'Content-Length':found.size})
   return found.stream().pipe(res)
  }else if(url.pathname==='/api/resolve'&&process.env.ESLL_ENGINE){
   const engine=async data=>{
    try{
     const r=await fetch('http://'+process.env.ESLL_ENGINE+'/resolve',{method:'POST',headers:{'X-Engine':process.env.ESLL_TOKEN},body:JSON.stringify(data),signal:AbortSignal.timeout(1500)})
     return await r.json()
    }catch{return null}
   }
   result=Response.json(await autoResolve(url,engine))
  }else if(url.pathname==='/api/account'){
   let body=''
   req.setEncoding('utf8')
   for await(const part of req){body+=part;if(body.length>900000){res.writeHead(413);return res.end()}}
   const key=req.headers['x-local-profile']
   result=await account(new Request(url,{method:req.method,headers:req.headers,body:body||undefined}),database,/^[a-f0-9-]{36}$/.test(key)?key:null)
  }else result=await api(new Request(url,{method:req.method}))
  res.writeHead(result.status,{'Content-Type':'application/json','Cache-Control':'no-store'})
  return res.end(await result.text())
 }
 const name=url.pathname==='/'?'index.html':url.pathname.slice(1)
 if(!/^[a-z0-9_-]+\.[a-z0-9]+$/i.test(name))throw Error()
 let buf=await readFile(new URL('./web/'+name,import.meta.url))
 if(name==='index.html'&&process.env.ESLL_ENGINE)buf=Buffer.from(buf.toString().replace('<html lang="ru">','<html lang="ru" data-desktop>'))
 res.setHeader('Content-Type',types[name.split('.').pop()]||'application/octet-stream')
 const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
 if(range){
 const from=+range[1],to=Math.min(buf.length-1,range[2]?+range[2]:buf.length-1)
 if(from>to){res.writeHead(416);return res.end()}
 res.writeHead(206,{'Content-Range':'bytes '+from+'-'+to+'/'+buf.length,'Content-Length':to-from+1})
 return res.end(buf.subarray(from,to+1))
 }
 res.setHeader('Accept-Ranges','bytes');res.end(buf)
 }catch{res.writeHead(404);res.end()}
}).listen(port,'127.0.0.1',()=>console.log('http://'+host))

if(process.env.ESLL_ENGINE){process.stdin.resume();process.stdin.on('end',()=>process.exit())}
