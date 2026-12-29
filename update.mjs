import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'

const REPO='wxrrry/esll-music'
const RELEASE_API=`https://api.github.com/repos/${REPO}/releases/latest`
const DOWNLOAD_PREFIX=`https://github.com/${REPO}/releases/download/`
const CACHE_TTL=5*60*1000

let cache={at:0,data:null}

export function currentVersion(){
 try{return JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8')).version||'0.0.0'}
 catch{return '0.0.0'}
}

export function parseSemver(v){
 const clean=String(v||'').trim().replace(/^v/i,'').split('-')[0]
 const parts=clean.split('.').map(n=>Number(n))
 if(parts.length<1||parts.some(n=>!Number.isFinite(n)||n<0))return [0,0,0]
 return [parts[0]||0,parts[1]||0,parts[2]||0]
}

export function compareSemver(a,b){
 const pa=parseSemver(a),pb=parseSemver(b)
 for(let i=0;i<3;i++){
  if(pa[i]!==pb[i])return pa[i]>pb[i]?1:-1
 }
 return 0
}

export function pickSetupAsset(assets){
 if(!Array.isArray(assets))return null
 return assets.find(a=>typeof a?.name==='string'&&/-Setup\.exe$/i.test(a.name)&&typeof a?.browser_download_url==='string'&&a.browser_download_url.startsWith(DOWNLOAD_PREFIX))||null
}

export function isTrustedSetupUrl(url){
 return typeof url==='string'&&url.startsWith(DOWNLOAD_PREFIX)&&/-Setup\.exe$/i.test(url)&&!url.includes('..')
}

export function shapeUpdate(release,current=currentVersion()){
 const latest=String(release?.tag_name||'').trim().replace(/^v/i,'')
 const stable=/^\d+\.\d+\.\d+$/.test(latest)&&!release?.prerelease&&!release?.draft
 const name='esll-music-'+latest+'-Setup.exe'
 const asset=stable&&release?.assets?.find(a=>a?.name===name&&a.browser_download_url===DOWNLOAD_PREFIX+'v'+latest+'/'+name)
 const releaseUrl=typeof release?.html_url==='string'&&release.html_url.startsWith(`https://github.com/${REPO}/`)
  ?release.html_url
  :`https://github.com/${REPO}/releases/latest`
 return {
  current,
  latest:latest||current,
  available:stable&&compareSemver(latest,current)>0,
  releaseUrl,
  downloadUrl:asset?.browser_download_url||'',
  digest:asset?.digest||'',
  size:asset?.size||0,
  assetName:asset?.name||'',
  notes:typeof release?.body==='string'?release.body.slice(0,1200):''
 }
}

async function latestTag(current){
 const url='https://github.com/'+REPO+'/releases/latest'
 const response=await fetch(url,{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(4500)})
 const target=new URL(response.headers.get('location')||'',url)
 const prefix=url.slice(0,-6)+'tag/v'
 if(!target.href.startsWith(prefix)||!/^\d+\.\d+\.\d+$/.test(target.href.slice(prefix.length)))return null
 // Without a signed-in API response or asset digest only offer the release page.
 return shapeUpdate({tag_name:target.href.slice(prefix.length),html_url:target.href},current)
}
export async function checkUpdate(force=false){
 const current=currentVersion()
 if(!force&&cache.data&&Date.now()-cache.at<CACHE_TTL)return cache.data
 try{
  const r=await fetch(RELEASE_API,{
   headers:{'User-Agent':'esll-music/'+current,'Accept':'application/vnd.github+json'},
   signal:AbortSignal.timeout(5000)
  })
  if(!r.ok){
   if([403,429,502,503].includes(r.status)){
    const info=await latestTag(current).catch(()=>null)
    if(info){cache={at:Date.now(),data:info};return info}
   }
   return {current,latest:current,available:false,releaseUrl:`https://github.com/${REPO}/releases/latest`,downloadUrl:'',assetName:'',notes:'',error:r.status===404?'Релизы пока не опубликованы':`GitHub ответил ${r.status}`}
  }
  const shaped=shapeUpdate(await r.json(),current)
  cache={at:Date.now(),data:shaped}
  return shaped
 }catch{
  return {current,latest:current,available:false,releaseUrl:`https://github.com/${REPO}/releases/latest`,downloadUrl:'',assetName:'',notes:'',error:'Не удалось подключиться к GitHub'}
 }
}

export function verifySetup(bytes,release){
 return bytes.length===release.size&&release.digest==='sha256:'+createHash('sha256').update(bytes).digest('hex')
}

export function previousStable(releases,current=currentVersion()){
 if(!Array.isArray(releases))return null
 return releases.map(r=>shapeUpdate(r,current)).filter(r=>r.downloadUrl&&/^sha256:[a-f0-9]{64}$/.test(r.digest)&&r.size>0&&compareSemver(r.latest,current)<0)
 .sort((a,b)=>compareSemver(b.latest,a.latest))[0]||null
}
export async function rollbackCandidate(){
 const response=await fetch('https://api.github.com/repos/'+REPO+'/releases?per_page=20',{headers:{'User-Agent':'esll-music/'+currentVersion()},signal:AbortSignal.timeout(6000)})
 if(!response.ok)throw Error('Не удалось получить предыдущий выпуск')
 return previousStable(await response.json())
}
export async function downloadAndInstall(version,rollback=false){
 const releaseUrl='https://github.com/'+REPO+'/releases/latest'
 if(process.platform!=='win32'||!process.env.ESLL_ENGINE)return {started:false,releaseUrl}
 const release=rollback?await rollbackCandidate():await checkUpdate(true)
 if(!release||(!rollback&&!release.available)||release.latest!==version||!release.downloadUrl||!release.digest)
  return {started:false,releaseUrl,error:'Не удалось подтвердить версию или контрольную сумму обновления'}
 const r=await fetch(release.downloadUrl,{
  headers:{'User-Agent':'esll-music/'+currentVersion()},
  signal:AbortSignal.timeout(120000)
 })
 if(!r.ok)throw Error('Не удалось скачать установщик')
 const buf=Buffer.from(await r.arrayBuffer())
 if(!verifySetup(buf,release))return {started:false,releaseUrl,error:'Контрольная сумма не совпала. Установка отменена'}
 const dest=join(mkdtempSync(join(tmpdir(),'esll-')),release.assetName)
 writeFileSync(dest,buf,{flag:'wx'})
 const child=spawn(dest,['/CLOSEAPPLICATIONS'],{detached:true,stdio:'ignore',windowsHide:false})
 await once(child,'spawn')
 child.unref()
 setTimeout(()=>{
  if(process.env.ESLL_ENGINE&&process.env.ESLL_TOKEN){
   fetch('http://'+process.env.ESLL_ENGINE+'/window',{
    method:'POST',
    headers:{'X-Engine':process.env.ESLL_TOKEN},
    body:JSON.stringify({action:'close'}),
    signal:AbortSignal.timeout(1000)
   }).catch(()=>{}).finally(()=>process.exit(0))
  }else process.exit(0)
 },700)
 return {started:true,file:dest}
}
