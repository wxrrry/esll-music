// Official Audius stream endpoint. Community node redirects are HTTPS-only;
// DNS is pinned to a public address and queue entries cannot supply a URL.
import { request } from 'node:https'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { open, unlink } from 'node:fs/promises'
const denied4 = new BlockList(), denied6 = new BlockList()
for (const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) denied4.addSubnet(ip,bits,'ipv4')
for (const [ip,bits] of [['::',3],['4000::',2],['8000::',1],['2001:db8::',32],['2001::',32],['2002::',16]]) denied6.addSubnet(ip,bits,'ipv6')
const issue = (message, code='SOURCE_UNAVAILABLE') => Object.assign(Error(message),{code, publicMessage:message})
export function validateAudiusRedirect(value) {
  let url
  try { url=new URL(value) } catch { throw issue('Некорректный адрес Audius') }
  if (url.protocol!=='https:' || url.username || url.password || (url.port && url.port!=='443') || isIP(url.hostname.replace(/^\[|\]$/g,''))) throw issue('Поток Audius перенаправлен на неподдерживаемый адрес')
  return url
}
export function isPublicAudiusAddress(address) {
  const family=isIP(address)
  return !!family && !(family===6 ? denied6.check(address,'ipv6') : denied4.check(address,'ipv4'))
}
async function response(url,signal) {
  url=validateAudiusRedirect(url)
  const addresses=await lookup(url.hostname,{all:true,verbatim:true})
  const ip=addresses.filter(x=>isPublicAudiusAddress(x.address)).sort((a,b)=>a.family-b.family)[0]
  if (!ip) throw issue('Сервер Audius недоступен')
  return await new Promise((resolve,reject)=>{
    const req=request(url,{method:'GET',signal,family:ip.family,autoSelectFamily:false,headers:{'User-Agent':'ESLL-Music-Discord/1'},lookup(_hostname,opts,cb){process.nextTick(()=>opts.all?cb(null,[ip]):cb(null,ip.address,ip.family))}},resolve)
    req.setTimeout(12000,()=>req.destroy(issue('Превышено время ответа Audius')))
    req.once('error',reject);req.end()
  })
}
export async function downloadAudius(track, {path, signal, maxBytes, onProgress=()=>{}}) {
  const match=/^au:([A-Za-z0-9_-]{1,80})$/.exec(track?.key || '')
  if (!match) throw issue('Неизвестный идентификатор Audius')
  const timeout=AbortSignal.timeout(45000)
  const combined=signal ? AbortSignal.any([signal,timeout]) : timeout
  let url=`https://api.audius.co/v1/tracks/${encodeURIComponent(match[1])}/stream?app_name=esll-music`, res, handle
  try {
    for (let i=0;i<=4;i++) {
      res=await response(url,combined)
      if ([301,302,303,307,308].includes(res.statusCode)) {
        const next=res.headers.location;res.resume()
        if (!next || i===4) throw issue('Слишком много перенаправлений Audius')
        url=validateAudiusRedirect(new URL(next,url).href).href;continue
      }
      break
    }
    if (res.statusCode!==200) {res.resume();throw issue(`Audius вернул HTTP ${res.statusCode}`)}
    const raw=Number(res.headers['content-length']),total=Number.isSafeInteger(raw)&&raw>0?raw:null
    if (total!==null && total>maxBytes) {res.resume();throw issue('Превышен лимит временного кеша','CACHE_LIMIT')}
    handle=await open(path,'wx',0o600)
    let size=0
    for await (const chunk of res) {
      if (combined.aborted) throw issue('Загрузка Audius отменена','AUDIO_CANCELLED')
      if (size+chunk.length>maxBytes) throw issue('Превышен лимит временного кеша','CACHE_LIMIT')
      let written=0
      while(written<chunk.length){const part=await handle.write(chunk,written,chunk.length-written,size+written);if(!part.bytesWritten)throw issue('Ошибка записи кеша','AUDIO_FAILED');written+=part.bytesWritten}
      size+=chunk.length;onProgress(size,total)
    }
    if (!size || (total!==null && size!==total)) throw issue('Поток Audius оборвался','AUDIO_FAILED')
    await handle.close();handle=null
  } catch (e) { res?.destroy();await handle?.close().catch(()=>{});await unlink(path).catch(()=>{});throw e }
}
