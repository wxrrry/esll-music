import fs from 'node:fs'
const assets={}
for(const f of fs.readdirSync('web'))assets['/'+f]=fs.readFileSync('web/'+f).toString('base64')
const serve=`
export default {async fetch(request,env){
 const path=new URL(request.url).pathname
 if(path==='/api/account')return account(request,env.DB,request.headers.get('oai-authenticated-user-id'))
 if(path==='/api/discord/status')return Response.json({enabled:false,account:null})
 if(path.startsWith('/api/discord/'))return Response.json({error:'Discord Connect недоступен'}, {status:503})
 if(path.startsWith('/api/'))return api(request,env)
 const name=path==='/'?'/index.html':path
 if(!Object.hasOwn(assets,name))return new Response('Not found',{status:404})
 const types={html:'text/html;charset=utf-8',js:'application/javascript',css:'text/css',mp3:'audio/mpeg',png:'image/png',woff2:'font/woff2',txt:'text/plain'}
 const raw=atob(assets[name]),buf=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)buf[i]=raw.charCodeAt(i)
 const headers={'Content-Type':types[name.split('.').pop()],'Accept-Ranges':'bytes'}
 const range=request.headers.get('Range')?.match(/^bytes=(\\d+)-(\\d*)$/)
 if(range){const from=+range[1],to=Math.min(buf.length-1,range[2]?+range[2]:buf.length-1)
 if(from>to)return new Response(null,{status:416})
 return new Response(buf.slice(from,to+1),{status:206,headers:{...headers,'Content-Range':'bytes '+from+'-'+to+'/'+buf.length}})}
 return new Response(buf,{headers})
}}
`
fs.mkdirSync('dist/server',{recursive:true})
fs.writeFileSync('dist/server/index.js',fs.readFileSync('social.mjs','utf8').replace('export async function','async function')+'\n'+fs.readFileSync('web/matching.js','utf8').replaceAll('export async function','async function').replaceAll('export function','function')+'\n'+fs.readFileSync('catalog.mjs','utf8').replace('export {mergeResults}','').replace(/^import .*matching.js'.*$/m,'').replaceAll('export async function','async function').replaceAll('export function','function')+'\nconst assets='+JSON.stringify(assets)+'\n'+serve)

fs.mkdirSync('dist/.openai',{recursive:true});fs.cpSync('drizzle','dist/.openai/drizzle',{recursive:true});fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json')
