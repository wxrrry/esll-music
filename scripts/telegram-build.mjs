import {mkdirSync,cpSync,readFileSync,writeFileSync,existsSync,mkdtempSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import assert from 'node:assert/strict'

const root=resolve('artifacts')
mkdirSync(root,{recursive:true})
const stage=mkdtempSync(join(tmpdir(),'esll-web-'))
const files=['server.mjs','catalog.mjs','telegram-auth.mjs','friends.mjs','esll-id.mjs','party.mjs','social.mjs','db.mjs','ytstream.mjs','web','drizzle','package.json','Dockerfile','docker-compose.yml','.dockerignore','TELEGRAM.md']
for(const f of files)cpSync(f,join(stage,f),{recursive:true})
const archive=join(root,'esll-telegram.zip')
if(process.platform==='win32')execFileSync('tar.exe',['-acf',archive,...files],{cwd:stage})
else{
 const out=join(stage,'bundle.zip')
 execFileSync('zip',['-qr',out,...files],{cwd:stage})
 cpSync(out,archive)
}
const probe=createServer()
probe.listen(0,'127.0.0.1')
await once(probe,'listening')
const port=probe.address().port
probe.close()
await once(probe,'close')
const child=spawn(process.execPath,['server.mjs'],{cwd:stage,env:{...process.env,PORT:String(port),HOST:'127.0.0.1',DATA_DIR:join(stage,'test-data'),TELEGRAM_BOT_TOKEN:'',PUBLIC_URL:''},stdio:['ignore','pipe','inherit']})
try{
 await new Promise((ok,fail)=>{
  const timer=setTimeout(()=>fail(Error('Web startup timeout')),10000)
  child.once('exit',()=>{clearTimeout(timer);fail(Error('Server stopped'))})
  child.stdout.once('data',()=>{clearTimeout(timer);ok()})
 })
 const get=(path,init)=>fetch('http://127.0.0.1:'+port+path,init)
 assert.equal((await(await get('/healthz')).json()).ok,true)
 const html=await(await get('/?tg=1')).text()
 assert.match(html,/data-web/)
 assert.match(html,/telegram-web-app\.js/)
 for(const [,asset] of html.matchAll(/(?:src|href)="([\w.-]+)"/g))assert.equal((await get('/'+asset)).status,200,asset)
 assert.equal((await get('/api/account')).status,200)
 assert.equal((await get('/api/telegram/auth',{method:'POST'})).status,503)
 assert.equal((await get('/icon.png',{headers:{range:'bytes=0-9'}})).status,206)
}finally{child.kill()}
const sums=join(root,'SHA256SUMS.txt')
const prev=existsSync(sums)?readFileSync(sums,'utf8').split(/\r?\n/).filter(x=>x&&!x.includes('esll-telegram.zip')):[]
const hash=createHash('sha256').update(readFileSync(archive)).digest('hex').toUpperCase()
writeFileSync(sums,[...prev,hash+'  esll-telegram.zip',''].join('\n'))
console.log('Telegram smoke OK',archive,hash)
