const names={video:'Клипы',yt:'YouTube Music',sc:'SoundCloud',sp:'Spotify',ap:'Apple Music',dz:'Deezer'}
const clean=s=>String(s||'').replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi,x=>x[1]==='#'?String.fromCodePoint(parseInt(x.slice(2).replace(/^x/,'0x'))):({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' '})[x]||' ').trim()
const duration=s=>String(s||'').replace(/PT|S/g,'').replace(/[HM]/g,':').split(':').reduce((n,t)=>n*60+Number(t),0)||0
function* nodes(x){
 if(!x||typeof x!=='object')return
 yield x
 for(const value of Object.values(x))yield* nodes(value)
}
async function request(url,options={}){
 const r=await fetch(url,{...options,signal:AbortSignal.timeout(12000),redirect:'error'})
 if(!r.ok)throw Error('Сервис ответил кодом '+r.status)
 return r
}
const memo=new Map()
async function cached(key,load){
 const hit=memo.get(key)
 if(hit&&Date.now()-hit.at<300000)return hit.result
 if(memo.size>=100)memo.delete(memo.keys().next().value)
 let result=load()
 memo.set(key,{at:Date.now(),result})
 try{return await result}catch(e){memo.delete(key);throw e}
}
const unique=items=>Array.from(new Map(items.filter(t=>t.name&&t.key).map(t=>[t.key,t])).values())
async function youtube(query,playlist=false,video=false){
 const album=playlist&&query.startsWith('MPRE')
 const cmd=playlist?'browse':'search'
 const context={client:{clientName:'WEB_REMIX',clientVersion:'1.'+new Date().toISOString().slice(0,10).replaceAll('-','')+'.01.00',hl:'en'}}
 const body=playlist?{browseId:album?query:'VL'+query}:{query,params:video?'EgWKAQIQAWoMEA4QChADEAQQCRAF':'EgWKAQIIAWoMEA4QChADEAQQCRAF'}
 const r=await request('https://music.youtube.com/youtubei/v1/'+cmd+'?prettyPrint=false',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://music.youtube.com'},body:JSON.stringify({context,...body})})
 const data=await r.json(),items=[]
 let title='',partial=false
 for(const o of nodes(data.contents)){
  if(o.musicResponsiveHeaderRenderer)title=o.musicResponsiveHeaderRenderer.title?.runs?.[0]?.text
  if(o.nextContinuationData||o.continuationItemRenderer)partial=true
  const row=o.musicResponsiveListItemRenderer,ref=row?.playlistItemData?.videoId
  if(!ref||!/^[\w-]{11}$/.test(ref))continue
  const cols=row.flexColumns.map(c=>c.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map(r=>r.text).join('')||'')
  const name=cols[0],artist=cols[1]?.split(' • ')[0],album=playlist?cols[2]:cols[1]?.split(' • ')[1]
  const d=duration(row.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text||cols[1]?.split(' • ').pop())
  const albumRef=Array.from(nodes(row.flexColumns)).find(v=>v.browseId?.startsWith('MPRE'))?.browseId
  items.push({name,artist,album,albumRef,d,ref,video,source:'yt',key:'yt:'+ref,cover:'https://i.ytimg.com/vi/'+ref+'/mqdefault.jpg'})
 }
 return {title:title||'YouTube Music',items:unique(items),partial:playlist&&partial}
}
const scTrack=(ref,name,artist,d=0)=>({name:clean(name),artist:clean(artist)||ref.split('/')[1],d,ref,source:'sc',key:'sc:'+ref})
async function soundcloud(q,playlist=false){
 const html=await (await request('https://soundcloud.com'+(playlist?q:'/search/sounds?q='+encodeURIComponent(q)))).text()
 if(!playlist){
  const items=Array.from(html.matchAll(/<h2><a href="(\/[\w-]+\/[\w-]+)">([^<]+)<\/a>/g),m=>scTrack(m[1],m[2]))
  return {items:unique(items)}
 }
 const title=clean(html.match(/<h1[^>]*><a[^>]*>([^<]+)/)?.[1])||'SoundCloud'
 const items=Array.from(html.matchAll(/<article itemprop="track"[^>]*>([\s\S]*?)<\/article>/g),m=>{
  const parts=m[1].match(/href="(\/[\w-]+\/[\w-]+)">([^<]+)<\/a>\s*by <a[^>]*>([^<]+)/)
  return parts&&scTrack(parts[1],parts[2],parts[3],duration(m[1].match(/itemprop="duration" content="([^"]+)/)?.[1]))
 }).filter(Boolean)
 const raw=html.match(/window\.__sc_hydration\s*=\s*(\[.*?\]);<\/script>/s)
 if(raw&&q.includes('/sets/')){
  const data=JSON.parse(raw[1]).find(x=>x.hydratable==='playlist')?.data
  const rest=(data?.tracks||[]).slice(items.length,items.length+32).filter(t=>Number.isSafeInteger(t.id))
  while(rest.length){
   const rows=await Promise.allSettled(rest.splice(0,4).map(async t=>{
    const ref='/tracks/'+t.id
    const j=await (await request('https://soundcloud.com/oembed?format=json&url='+encodeURIComponent('https://api.soundcloud.com'+ref))).json()
    return {...scTrack(ref,j.title.split(' by '+j.author_name)[0],j.author_name),cover:j.thumbnail_url}
   }))
   items.push(...rows.filter(r=>r.status==='fulfilled').map(r=>r.value))
  }
 }
 if(!q.includes('/sets/')&&!items.length&&html.includes('MusicRecording'))items.push(scTrack(q,title,q.split('/')[1]))
 return {title,items:unique(items),partial:Number(html.match(/itemprop="numTracks" content="(\d+)/)?.[1])>items.length}
}
export function identify(value){
 const u=new URL(value),host=u.hostname.replace(/^(www|m)\./,''),path=u.pathname.replace(/\/$/,'')
 if(u.protocol!=='https:'||u.port||u.username||u.password)throw Error('Нужна публичная HTTPS-ссылка')
 let m
 if(host==='soundcloud.com'&&/^\/[\w-]+\/(?:sets\/)?[\w-]+$/.test(path))return ['sc',path]
 if(['youtube.com','music.youtube.com','youtu.be'].includes(host)){
  if(/^\/browse\/MPRE[\w-]+$/.test(path))return ['yt',path.slice(8)]
  const list=u.searchParams.get('list')
  if(list&&/^[\w-]{10,100}$/.test(list))return ['yt',list]
  const video=host==='youtu.be'?path.slice(1):u.searchParams.get('v')
  if(video&&/^[\w-]{11}$/.test(video))return ['video',video]
 }
 if(host==='open.spotify.com'&&(m=path.match(/^(?:\/intl-[a-z]+)?\/(?:embed\/)?playlist\/([a-zA-Z0-9]{22})$/)))return ['sp',m[1]]
 if(host==='deezer.com'&&(m=path.match(/^(?:\/[a-z]{2})?\/playlist\/(\d+)$/)))return ['dz',m[1]]
 if(host==='music.apple.com'&&/^\/[a-z]{2}\/playlist\/(?:[^/]+\/)?pl\.[\w.-]+$/.test(path))return ['ap',path]
 throw Error('Вставьте полную ссылку на открытый плейлист. Короткие ссылки нужно сначала открыть в браузере.')
}
function record(source,ref,name,artist,d){return {source,key:source+':'+ref,name,artist,d:Math.round(d||0)}}
async function loadList(source,ref){
 if(source==='yt')return youtube(ref,true)
 if(source==='sc')return soundcloud(ref,true)
 if(source==='video'){
  const j=await (await request('https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+ref))).json()
  return {title:j.title,items:[{...record('yt',ref,j.title,j.author_name),ref,cover:j.thumbnail_url}]}
 }
 if(source==='dz'){
  const j=await (await request('https://api.deezer.com/playlist/'+ref)).json()
  return {title:j.title,items:(j.tracks?.data||[]).map(t=>record('dz',t.id,t.title,t.artist.name,t.duration)),partial:j.nb_tracks>j.tracks?.data?.length}
 }
 if(source==='sp'){
  const html=await (await request('https://open.spotify.com/embed/playlist/'+ref)).text()
  const e=JSON.parse(html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1]||'{}').props?.pageProps?.state?.data?.entity
  return {title:e?.name,items:(e?.trackList||[]).map(t=>record('sp',t.uri,t.title,t.subtitle,t.duration/1000)),partial:true}
 }
 const html=await (await request('https://music.apple.com'+ref)).text()
 const data=JSON.parse(html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/)?.[1]||'[]')
 const schema=JSON.parse(html.match(/<script[^>]*id="?schema:music-playlist"?[^>]*>([\s\S]*?)<\/script>/)?.[1]||'{}')
 const items=[]
 for(const t of nodes(data))if(typeof t.id==='string'&&t.id.startsWith('track-lockup')&&t.title&&t.artistName)items.push(record('ap',t.id.split(' - ').pop(),t.title,t.artistName,t.duration/1000))
 return {title:schema.name||'Apple Music',items:unique(items),partial:items.length<schema.numTracks}
}
export async function playlist(value){
 const [src,ref]=identify(value)
 const result=await cached(src+':list:'+ref,()=>loadList(src,ref))
 if(!result.items.length)throw Error('Нет доступных треков. Проверьте ссылку и публичность плейлиста.')
 return {...result,source:names[src]||'YouTube',items:unique(result.items)}
}
export async function search(q,provider='all'){
 if(q.length<2||q.length>180)throw Error('Введите от 2 до 180 символов')
 const keys=['yt','sc','video'].includes(provider)?[provider]:provider==='match'?['yt','sc']:['yt','sc','video']
 const results=await Promise.allSettled(keys.map(k=>cached(k+':q:'+q,()=>k==='sc'?soundcloud(q):youtube(q,false,k==='video'))))
 const failed=keys.filter((k,i)=>results[i].status==='rejected').map(k=>names[k])
 const items=unique(results.flatMap(r=>r.value?.items||[]))
 if(failed.length===keys.length)throw Error('Недоступны '+failed.join(', ')+'. Повторите позже.')
 return {items,failed}
}
export async function api(request){
 const u=new URL(request.url),q=(u.searchParams.get('q')||'').trim(),src=u.searchParams.get('src')
 try{
  if(request.method!=='GET'||q.length>1000)return new Response(null,{status:400})
  if(u.pathname==='/api/search')return Response.json(await search(q,src))
  if(u.pathname==='/api/import')return Response.json(await playlist(q))
  if(u.pathname==='/api/lyrics'){
   const artist=(u.searchParams.get('artist')||'').slice(0,160)
   const r=await (await requestLyrics(artist,q)).json()
   return Response.json({text:r.plainLyrics||'',instrumental:r.instrumental})
  }
  return new Response(null,{status:404})
 }catch(e){return Response.json({error:e.message==='Invalid URL'?'Проверьте ссылку':e.message},{status:422})}
}
function requestLyrics(artist,q){return request('https://lrclib.net/api/get?'+new URLSearchParams({artist_name:artist,track_name:q}),{headers:{'User-Agent':'esll-music/1.0'}})}
