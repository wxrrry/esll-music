// Run from the container to measure the actual egress IP and configured credentials.
const base = new URL(process.argv[2] || 'http://127.0.0.1:8080')
async function probe(path) {
  const response = await fetch(new URL(path,base), {signal: AbortSignal.timeout(30000)})
  if(!response.ok) throw Error('HTTP '+response.status)
  return response.json()
}
const status=await probe('/healthz')
if(status.mode!=='web'||!status.ok)throw Error('Missing ESLL web server')
const access=await probe('/api/sources')
console.log('Search credentials', access)
const health=await probe('/api/health')
console.log('Service issues', health.issues||health.failed||[])
let usable=0
for(const src of ['ya','yt','sc','au','dz','sp']){
  if(src==='sp'&&!access.spotify){console.log('sp: credentials not configured');continue}
  try{
    const start=Date.now()
    const result=await probe('/api/search?'+new URLSearchParams({src,q:'Daft Punk'}))
    const count=result.items?.length||0
    if(count)usable++
    console.log(src,count,'results',Date.now()-start,'ms',result.region?'region restricted':'',result.failed||[])
  }catch(e){console.warn(src,e.message)}
}
console.log('Search only. Verify streaming on a real phone separately.')
if(!usable)process.exitCode=1
