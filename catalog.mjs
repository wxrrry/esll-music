import {primary,matchQuality,mergeResults} from './web/matching.js'
export {mergeResults}
const names={au:'Audius',ya:'Яндекс Музыка','ya-list':'Яндекс Музыка','ya-uuid':'Яндекс Музыка','ya-album':'Яндекс Музыка','ya-track':'Яндекс Музыка',video:'Клипы',yt:'YouTube Music',sc:'SoundCloud',sp:'Spotify',ap:'Apple Music','ap-album':'Apple Music',dz:'Deezer'}
const clean=s=>String(s||'').replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi,x=>x[1]==='#'?String.fromCodePoint(parseInt(x.slice(2).replace(/^x/,'0x'))):({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' '})[x]||' ').trim()
const duration=s=>String(s||'').replace(/PT|S/g,'').replace(/[HM]/g,':').split(':').reduce((n,t)=>n*60+Number(t),0)||0
function* nodes(x){
 if(!x||typeof x!=='object')return
 yield x
 for(const value of Object.values(x))yield* nodes(value)
}
async function request(url,{timeout=12000,...options}={}){
 const r=await fetch(url,{...options,signal:AbortSignal.timeout(timeout),redirect:'error'})
 if(!r.ok)throw Error('Сервис ответил кодом '+r.status)
 return r
}
const memo=new Map()
async function cached(key,load,shouldCache=()=>true){
 const hit=memo.get(key)
 if(hit&&Date.now()-hit.at<300000)return hit.result
 if(memo.size>=100)memo.delete(memo.keys().next().value)
 const result=await load()
 if(shouldCache(result))memo.set(key,{at:Date.now(),result})
 return result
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
  for(const [k,t] of items.entries()){const meta=data?.tracks?.[k];if(meta?.artwork_url)t.cover=meta.artwork_url.replace('-large.','-t500x500.');if(meta?.policy)t.access=meta.policy}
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
 if(host==='open.spotify.com'&&(m=path.match(/^(?:\/intl-[a-z]+)?\/(?:embed\/)?track\/([a-zA-Z0-9]{22})$/)))return ['sp',m[1],true]
 if(host==='open.spotify.com'&&(m=path.match(/^(?:\/intl-[a-z]+)?\/(?:embed\/)?playlist\/([a-zA-Z0-9]{22})$/)))return ['sp',m[1]]
 if(host==='open.spotify.com'&&(m=path.match(/^(?:\/intl-[a-z]+)?\/(?:embed\/)?artist\/([a-zA-Z0-9]{22})$/)))return ['sp-artist',m[1]]
 if(host==='deezer.com'&&(m=path.match(/^(?:\/[a-z]{2})?\/playlist\/(\d+)$/)))return ['dz',m[1]]
 if(host==='music.apple.com'&&/^\/[a-z]{2}\/playlist\/(?:[^/]+\/)?pl\.[\w.-]+$/.test(path))return ['ap',path]
 if(host==='music.apple.com'&&(m=path.match(/^\/([a-z]{2})\/album\/(?:[^/]+\/)?(\d+)$/)))return ['ap-album',m[2],m[1]]
 if(/^music\.yandex\.(?:ru|com|by|kz|uz)$/.test(host)){
  if((m=path.match(/^\/users\/([^/]+)\/playlists\/(\d+)$/)))return ['ya-list',m[1]+'/'+m[2]]
  if((m=path.match(/^\/playlists\/([a-zA-Z0-9._-]+)$/)))return ['ya-uuid',m[1]]
  if((m=path.match(/^\/(?:album\/\d+\/)?track\/(\d+)$/)))return ['ya-track',m[1]]
  if((m=path.match(/^\/album\/(\d+)$/)))return ['ya-album',m[1]]
 }
 throw Error('Вставьте полную ссылку на открытый плейлист. Короткие ссылки нужно сначала открыть в браузере.')
}
function record(source,ref,name,artist,d){return {source,key:source+':'+ref,name,artist,d:Math.round(d||0)}}
export async function loadAppleAlbum(albumId,country='ru'){
 const id=String(albumId||'').replace(/\D/g,'')
 const cc=/^[a-z]{2}$/i.test(String(country||''))?String(country).toLowerCase():'ru'
 if(!id)throw Error('Неверный ID альбома')
 const r=await request('https://itunes.apple.com/lookup?'+new URLSearchParams({id,entity:'song',country:cc,limit:200}))
 const data=await r.json()
 const results=data?.results||[]
 const col=results.find(x=>x.wrapperType==='collection')||results[0]
 if(!col)throw Error('Альбом не найден')
 const title=col.collectionName||'Альбом'
 const artist=col.artistName||''
 const cover=String(col.artworkUrl100||'').replace(/\/\d+x\d+bb\./,'/500x500bb.')
 const releaseDate=String(col.releaseDate||'').slice(0,10)
 const items=results.filter(x=>x.wrapperType==='track'&&x.trackName).map(t=>({
  ...record('ap',String(t.trackId),t.trackName,t.artistName||artist,(t.trackTimeMillis||0)/1000),
  album:title,
  cover:String(t.artworkUrl100||cover||'').replace(/\/\d+x\d+bb\./,'/500x500bb.'),
  link:t.trackViewUrl||col.collectionViewUrl||''
 }))
 return {
  title,
  artist,
  cover,
  releaseDate,
  url:col.collectionViewUrl||'',
  items:unique(items),
  total:col.trackCount||items.length,partial:items.length<col.trackCount
 }
}
function mapYandexTrack(raw){
 const t=raw?.track||raw
 if(!t?.id||!t?.title)return null
 const album=t.albums?.[0]
 const coverUri=t.coverUri||album?.coverUri||''
 const cover=coverUri?'https://'+coverUri.replace('%%','400x400'):''
 return {
  ...record('ya',String(t.id),t.title,(t.artists||[]).map(a=>a.name).filter(Boolean).join(', '),(t.durationMs||0)/1000),
  album:album?.title||'',
  cover,
  link:album?.id?'https://music.yandex.ru/album/'+album.id+'/track/'+t.id:'https://music.yandex.ru/track/'+t.id
 }
}
export async function loadYandexImport(kind,ref){
 const headers={'User-Agent':'esll-music/0.8.2'}
 if(kind==='ya-list'){
  const [owner,plKind]=String(ref||'').split('/')
  if(!owner||!/^\d+$/.test(plKind||''))throw Error('Неверная ссылка на плейлист Яндекс Музыки')
  const r=await request('https://api.music.yandex.net/users/'+encodeURIComponent(owner)+'/playlists/'+plKind,{headers})
  const data=(await r.json())?.result||{}
  const items=(data.tracks||[]).map(mapYandexTrack).filter(Boolean)
  return {title:data.title||'Яндекс Музыка',items:unique(items),partial:Number(data.trackCount||0)>items.length}
 }
 if(kind==='ya-uuid'){
  const r=await request('https://api.music.yandex.net/playlists/'+encodeURIComponent(ref),{headers})
  const data=(await r.json())?.result||{}
  const items=(data.tracks||[]).map(mapYandexTrack).filter(Boolean)
  return {title:data.title||'Яндекс Музыка',items:unique(items),partial:Number(data.trackCount||0)>items.length}
 }
 if(kind==='ya-album'){
  const r=await request('https://api.music.yandex.net/albums/'+encodeURIComponent(ref)+'/with-tracks',{headers})
  const data=(await r.json())?.result||{}
  const items=(data.volumes||[]).flat().map(mapYandexTrack).filter(Boolean)
  return {title:data.title||'Альбом Яндекс Музыки',items:unique(items),partial:false}
 }
 if(kind==='ya-track'){
  const r=await request('https://api.music.yandex.net/tracks/'+encodeURIComponent(ref),{headers})
  const arr=(await r.json())?.result||[]
  const items=arr.map(mapYandexTrack).filter(Boolean)
  return {title:items[0]?.name||'Яндекс Музыка',items:unique(items),partial:false}
 }
 throw Error('Неизвестный тип ссылки Яндекс Музыки')
}
async function loadList(source,ref,single){
 if(source.startsWith('ya-'))return loadYandexImport(source,ref)
 if(source==='ap-album')return loadAppleAlbum(ref,typeof single==='string'?single:'ru')
 if(source==='yt')return youtube(ref,true)
 if(source==='sc')return soundcloud(ref,true)
 if(source==='video'){
  const j=await (await request('https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+ref))).json()
  return {title:j.title,items:[{...record('yt',ref,j.title,j.author_name),ref,cover:j.thumbnail_url}]}
 }
 if(source==='dz'){
  const j=await (await request('https://api.deezer.com/playlist/'+ref)).json()
  return {title:j.title,items:(j.tracks?.data||[]).map(t=>({...record('dz',t.id,t.title,t.artist.name,t.duration),cover:t.album?.cover_medium,link:t.link})),partial:j.nb_tracks>j.tracks?.data?.length}
 }
 if(source==='sp'){
  const html=await (await request('https://open.spotify.com/embed/'+(single?'track/':'playlist/')+ref)).text()
  const e=JSON.parse(html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1]||'{}').props?.pageProps?.state?.data?.entity
  if(single){
   if(!e?.title||!e.artists?.length||e.id!==ref)throw Error('Spotify не вернул данные трека')
   const artist=e.artists.map(a=>a.name).join(', ')
   const cover=e.visualIdentity?.image?.find(x=>x.maxWidth>=300)?.url||e.visualIdentity?.image?.[0]?.url
   return {title:e.title,items:[{...record('sp',ref,e.title,artist,e.duration/1000),link:'https://open.spotify.com/track/'+ref,cover}]}
  }
  return {title:e?.name,items:(e?.trackList||[]).map(t=>record('sp',t.uri,t.title,t.subtitle,t.duration/1000)),partial:true}
 }
 const html=await (await request('https://music.apple.com'+ref)).text()
 const data=JSON.parse(html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/)?.[1]||'[]')
 const schema=JSON.parse(html.match(/<script[^>]*id="?schema:music-playlist"?[^>]*>([\s\S]*?)<\/script>/)?.[1]||'{}')
 const items=[]
 for(const t of nodes(data))if(typeof t.id==='string'&&t.id.startsWith('track-lockup')&&t.title&&t.artistName)items.push({...record('ap',t.id.split(' - ').pop(),t.title,t.artistName,t.duration/1000),cover:t.artwork?.dictionary?.url?.replace('{w}','400').replace('{h}','400').replace('{f}','jpg')})
 return {title:schema.name||'Apple Music',items:unique(items),partial:items.length<schema.numTracks}
}
export async function playlist(value){
 const [src,ref,single]=identify(value)
 const result=await cached(src+(single?':track:':':list:')+ref,()=>loadList(src,ref,single))
 if(!result.items.length)throw Error('Нет доступных треков. Проверьте ссылку и публичность плейлиста.')
 return {...result,source:names[src]||'YouTube',items:unique(result.items)}
}
export function parseYandex(payload){
 const rows=payload?.result?.tracks?.results
 if(!Array.isArray(rows))throw Error('Не удалось получить каталог Яндекс Музыки')
 return {items:rows.filter(t=>/^\d+$/.test(t.id)&&t.title).slice(0,20).map(t=>{
  const album=t.albums?.[0]
  const link='https://music.yandex.ru/'+(album&&/^\d+$/.test(album.id)?'album/'+album.id+'/':'')+'track/'+t.id
  const cover=t.coverUri?'https://'+t.coverUri.replace('%%','100x100'):null
  return {...record('ya',t.id,t.title+(t.version?' ('+t.version+')':''),t.artists?.map(a=>a.name).join(', ')||'Неизвестный исполнитель',t.durationMs/1000),link,cover,album:album?.title,genre:album?.genre||''}
 })}
}
async function yandex(q){
 const r=await fetch('https://api.music.yandex.net/search?'+new URLSearchParams({text:q,type:'track',page:'0'}),{redirect:'error',signal:AbortSignal.timeout(4500)})
 if(r.status===451)throw Error('region')
 if(!r.ok)throw Error('unavailable')
 return parseYandex(await r.json())
}
const serviceTokens=new Map()
function configured(env,src){
 const prefix=src==='sp'?'SPOTIFY':'SOUNDCLOUD'
 const id=env[prefix+'_CLIENT_ID'],secret=env[prefix+'_CLIENT_SECRET']
 return id&&secret?{id,secret}:null
}
async function catalogueSearch(src,q,credentials){
 const spotify=src==='sp'
 const {id,secret}=credentials
 let token=serviceTokens.get(src)
 if(!token||token.id!==id||token.until<Date.now()){
  const endpoint=spotify?'https://accounts.spotify.com/api/token':'https://secure.soundcloud.com/oauth/token'
  const r=await request(endpoint,{method:'POST',headers:{Authorization:'Basic '+btoa(id+':'+secret),'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'})
  const data=await r.json()
  if(!data.access_token)throw Error('Сервис не выдал токен')
  token={id,value:data.access_token,until:Date.now()+1000*(Number(data.expires_in||3600)-90)}
  serviceTokens.set(src,token)
 }
 const url=spotify?'https://api.spotify.com/v1/search?'+new URLSearchParams({q,type:'track',limit:10}):'https://api.soundcloud.com/tracks?'+new URLSearchParams({q,limit:30,access:'playable'})
 const response=await request(url,{headers:{Authorization:(spotify?'Bearer ':'OAuth ')+token.value}})
 const data=await response.json()
 if(spotify){
  const items=(data.tracks?.items||[]).filter(t=>t?.name&&t.artists?.length&&/^[a-zA-Z0-9]{22}$/.test(t.id)).map(t=>({
   ...record('sp',t.id,t.name,t.artists.map(a=>a.name).join(', '),t.duration_ms/1000),
   album:t.album?.name,cover:t.album?.images?.[0]?.url,link:'https://open.spotify.com/track/'+t.id
  }))
  return {items}
 }
 const items=[]
 for(const t of data.collection||data){
  const ref=t.permalink_url?.match(/^https:\/\/soundcloud\.com(\/[\w-]+\/[\w-]+)$/)?.[1]
  if(!ref||!t.title||t.streamable===false||t.access&&t.access!=='playable')continue
  items.push({...scTrack(ref,t.title,t.user?.username,Math.round(t.duration/1000)),cover:t.artwork_url,access:'ALLOW'})
 }
 return {items}
}
async function publicVideos(q){
 const html=await (await request('https://www.youtube.com/results?search_query='+encodeURIComponent(q))).text()
 const raw=html.match(/var ytInitialData = (.+?);<\/script>/)?.[1]
 if(!raw)throw Error('Поиск видео недоступен')
 const items=[]
 for(const {videoRenderer:v} of nodes(JSON.parse(raw).contents)){
  if(!v||!/^[\w-]{11}$/.test(v.videoId))continue
  const name=v.title?.runs?.map(r=>r.text).join(''),artist=v.ownerText?.runs?.[0]?.text
  const d=duration(v.lengthText?.simpleText),ref=v.videoId
  if(name&&artist&&d>0&&d<=1200)items.push({source:'yt',ref,key:'yt:'+ref,name,artist,d,video:true,cover:'https://i.ytimg.com/vi/'+ref+'/mqdefault.jpg'})
 }
 return {items:unique(items)}
}
async function sourceSearch(src,q,env){
 if(src==='sp'||src==='sc'){
  const credentials=configured(env,src)
  if(credentials){
   try{return await cached(src+':api:'+credentials.id+':'+q,()=>catalogueSearch(src,q,credentials))}
   catch(e){if(src==='sp')throw e}
  }
  if(src==='sp')return {items:[],setup:true}
 }
 return cached(src+':q:'+q,()=>{
  switch(src){
   case 'sc':return soundcloud(q)
   case 'ya':return yandex(q)
   case 'dz':return deezerSearch(q)
   case 'au':return audius(q)
   case 'video':{
    const term=/^[а-яё]+$/i.test(q)?'песня '+q:q
    if(env.DB)return publicVideos(term).catch(()=>youtube(q,false,true))
    return youtube(q,false,true).catch(()=>publicVideos(term))
   }
   default:return youtube(q)
  }
 })
}


const localEnv=typeof process==='undefined'?{}:process.env
export async function search(q,provider='all',env=localEnv){
 if(q.length<2||q.length>180)throw Error('Введите от 2 до 180 символов')
 const keys=['yt','sc','video','ya','au','dz','sp'].includes(provider)?[provider]:provider==='match'?['yt','sc']:provider==='versions'?['sc','yt','video']:['sc','ya','yt','video','au','sp']
 const results=await Promise.allSettled(keys.map(k=>sourceSearch(k,q,env)))
 const failed=keys.filter((k,i)=>results[i].status==='rejected').map(k=>names[k])
 const items=mergeResults(results.map(r=>r.value?.items||[]),q)
 const region=results[keys.indexOf('ya')]?.reason?.message==='region'
 if(failed.length===keys.length&&!region&&keys.length>1)throw Error('Недоступны '+failed.join(', ')+'. Повторите позже.')
 return {items,failed,region,setup:results.some(r=>r.value?.setup)}
}
export async function api(request,env=localEnv){
 const u=new URL(request.url),q=(u.searchParams.get('q')||'').trim(),src=u.searchParams.get('src')
 try{
  if(request.method!=='GET'||q.length>1000)return new Response(null,{status:400})
  if(u.pathname==='/api/sources')return Response.json({spotify:!!configured(env,'sp'),soundcloud:!!configured(env,'sc')})
  if(u.pathname==='/api/cover')return Response.json(await findCover(u))
  if(u.pathname==='/api/resolve')return Response.json(await autoResolve(u,undefined,env))
  if(u.pathname==='/api/versions'&&q.length<=180)return Response.json(await versionSearch(q,u.searchParams.get('extra'),u.searchParams.get('alt')))
  if(u.pathname==='/api/clip')return Response.json(await clipLink(q))
  if(u.pathname==='/api/wave')return Response.json(await buildWave(u.searchParams.getAll('ref'),u.searchParams.getAll('artist').map(v=>v.slice(0,90)),q,u.searchParams.has('radio')?{name:(u.searchParams.get('track')||'').slice(0,140)}:null,u.searchParams.getAll('seed').slice(0,3)))
  if(u.pathname==='/api/releases')return Response.json(await cached('releases',fetchFridayReleases))
  if(u.pathname==='/api/album'){
   const aid=(u.searchParams.get('id')||'').replace(/\D/g,'')
   const cc=(u.searchParams.get('country')||'ru').slice(0,2)
   if(!aid)throw Error('Не указан альбом')
   if(src==='dz')return Response.json(await cached('dz-album:'+aid,()=>loadDeezerAlbum(aid)))
   return Response.json(await cached('ap-album:'+cc+':'+aid,()=>loadAppleAlbum(aid,cc)))
  }
  if(u.pathname==='/api/artists'){
   if(q.length<2)return Response.json({artists:[]})
   return Response.json(await cached('artists:'+q.toLowerCase(),()=>searchArtists(q,env)))
  }
  if(u.pathname==='/api/artist'){
   const id=(u.searchParams.get('id')||'').slice(0,64)
   const source=(u.searchParams.get('source')||'dz').slice(0,16)
   const name=(u.searchParams.get('name')||'').slice(0,160)
   if(!id&&!name)throw Error('Не указан исполнитель')
   return Response.json(await cached('artist:'+JSON.stringify([source,id,name.toLowerCase()]),()=>loadArtistProfile({id,source,name},env),r=>r?.tracks?.length>=12))
  }
  if(u.pathname==='/api/search')return Response.json(await search(q,src,env))
  if(u.pathname==='/api/import')return Response.json(await playlist(q))
  if(u.pathname==='/api/health')return Response.json(await cached('health',checkServices,r=>!r?.failed?.length))
  if(u.pathname==='/api/lyrics'||u.pathname==='/api/genius'){
   const artist=(u.searchParams.get('artist')||'').slice(0,160)
   const t=primary({artist,name:q.slice(0,180),video:u.searchParams.get('video')==='1',d:Number(u.searchParams.get('d'))||0})
   if(!t.name||!t.artist)throw Error('Не хватает метаданных')
   return Response.json(await cached(u.pathname+JSON.stringify(t),()=>u.pathname==='/api/lyrics'?songWords(t):genius(t)))
  }
  return new Response(null,{status:404})
 }catch(e){return Response.json({error:e.message==='Invalid URL'?'Проверьте ссылку':e.message},{status:422})}
}
export function lastFridayDate(now=new Date()){
 const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()))
 const day=d.getUTCDay()
 const diff=(day+2)%7
 d.setUTCDate(d.getUTCDate()-diff)
 return d.toISOString().slice(0,10)
}
export function shapeReleases(albumsRaw=[],tracksRaw=[],now=new Date()){
 const friday=lastFridayDate(now)
 const cutoffDate=new Date(friday+'T00:00:00Z')
 cutoffDate.setUTCDate(cutoffDate.getUTCDate()-2)
 const cutoff=cutoffDate.toISOString().slice(0,10)
 const mapItem=(x,kind)=>{
  const name=String(x?.name||'').trim()
  const artist=String(x?.artistName||'').trim()
  const releaseDate=String(x?.releaseDate||'').slice(0,10)
  const rawCover=String(x?.artworkUrl100||'')
  const cover=rawCover?rawCover.replace(/\/\d+x\d+bb\./,'/500x500bb.'):''
  const url=typeof x?.url==='string'&&x.url.startsWith('https://music.apple.com/')?x.url:''
  if(!name||!artist)return null
  return {
   id:String(x?.id||''),
   key:'ap:'+kind+':'+String(x?.id||name+':'+artist),
   source:'ap',
   name,
   artist,
   cover,
   releaseDate,
   url,
   fresh:!!releaseDate&&releaseDate>=cutoff
  }
 }
 const sortList=arr=>arr.filter(Boolean).sort((a,b)=>{
  if(a.fresh!==b.fresh)return a.fresh?-1:1
  return (b.releaseDate||'').localeCompare(a.releaseDate||'')
 }).slice(0,10)
 return {
  friday,
  albums:sortList(albumsRaw.map(x=>mapItem(x,'album'))),
  tracks:sortList(tracksRaw.map(x=>mapItem(x,'song')))
 }
}
export async function fetchFridayReleases(){
 const get=async url=>{
  const r=await fetch(url,{headers:{'User-Agent':'esll-music/0.8.0'},signal:AbortSignal.timeout(5000)})
  if(!r.ok)return []
  const data=await r.json()
  return data?.feed?.results||[]
 }
 const [albums,tracks]=await Promise.all([
  get('https://rss.marketingtools.apple.com/api/v2/ru/music/most-played/50/albums.json').catch(()=>[]),
  get('https://rss.marketingtools.apple.com/api/v2/ru/music/most-played/50/songs.json').catch(()=>[])
 ])
 return shapeReleases(albums,tracks)
}
async function spotifyToken(credentials){
 const {id,secret}=credentials
 let token=serviceTokens.get('sp')
 if(!token||token.id!==id||token.until<Date.now()){
  const r=await request('https://accounts.spotify.com/api/token',{method:'POST',headers:{Authorization:'Basic '+btoa(id+':'+secret),'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'})
  const data=await r.json()
  if(!data.access_token)throw Error('Spotify не выдал токен')
  token={id,value:data.access_token,until:Date.now()+1000*(Number(data.expires_in||3600)-90)}
  serviceTokens.set('sp',token)
 }
 return token.value
}
export async function loadDeezerAlbum(id){
 if(!/^\d+$/.test(id))throw Error('Неверный ID альбома')
 const root='https://api.deezer.com/album/'+id
 const album=await (await request(root)).json()
 if(!album.title||String(album.id)!==String(id))throw Error('Альбом недоступен')
 const items=[],cover=album.cover_big||album.cover_medium||'',artist=album.artist?.name||''
 let total=Number(album.nb_tracks)||0,partial=false
 for(let page=0;page<50;page++){
  try{
   const list=await (await request(root+'/tracks?index='+items.length+'&limit=100')).json()
   if(!Array.isArray(list.data)||!list.data.length){partial=true;break}
   total=Math.max(total,Number(list.total)||0)
   for(const t of list.data){
    if(!t.id||!t.title)throw Error('Нет метаданных трека')
    items.push({...record('dz',t.id,t.title,t.artist?.name||artist,t.duration),album:album.title,cover,link:t.link||'',clip:t.preview?t.id:null})
   }
   if(total?items.length>=total:!list.next)break
  }catch{
   if(!items.length&&album.tracks?.data?.length){
    for(const t of album.tracks.data)if(t.id&&t.title)items.push({...record('dz',t.id,t.title,t.artist?.name||artist,t.duration),album:album.title,cover,link:t.link||'',clip:t.preview?t.id:null})
   }
   if(!items.length)throw Error('Не удалось получить треклист')
   partial=!total||items.length<total
   break
  }
 }
 return {title:album.title,cover,artist,releaseDate:album.release_date,url:album.link||'https://www.deezer.com/album/'+id,items,total:total||items.length,partial:partial||items.length<total}
}
function artistKey(name){
 return String(name||'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,'')
}
export function rankArtists(artists,query){
 const key=artistKey(query)
 if(!key)return []
 const rank=a=>artistKey(a.name)===key?3:artistKey(a.name).startsWith(key)?2:1
 const sorted=artists.filter(a=>artistKey(a.name).includes(key)).sort((a,b)=>rank(b)-rank(a)||b.fans-a.fans)
 return sorted.filter((a,i)=>!sorted.slice(0,i).some(b=>b.source!==a.source&&artistKey(b.name)===artistKey(a.name))).slice(0,8)
}
export async function searchArtists(q,env=localEnv){
 const query=String(q||'').trim().slice(0,120)
 if(query.length<2)return {artists:[]}
 const spotify=(async()=>{
 const creds=configured(env,'sp')
 if(creds){
  try{
   const tok=await spotifyToken(creds)
   const r=await request('https://api.spotify.com/v1/search?'+new URLSearchParams({q:query,type:'artist',limit:6}),{headers:{Authorization:'Bearer '+tok}})
   const data=await r.json()
   const artists=(data.artists?.items||[]).filter(a=>a?.id&&a?.name).map(a=>({
    id:a.id,
    source:'sp',
    name:a.name,
    image:a.images?.[0]?.url||'',
    fans:Number(a.followers?.total)||0,
    genres:(a.genres||[]).slice(0,3),
    url:'https://open.spotify.com/artist/'+a.id,
    spotifyUrl:'https://open.spotify.com/artist/'+a.id
   }))
   return artists
  }catch{}
 }
 return []
 })()
 let deezer=[]
 try{
  const r=await request('https://api.deezer.com/search/artist?'+new URLSearchParams({q:query,limit:6}))
  const data=await r.json()
  const artists=(data.data||[]).filter(a=>a?.id&&a?.name).map(a=>({
   id:String(a.id),
   source:'dz',
   name:a.name,
   image:a.picture_xl||a.picture_big||a.picture_medium||'',
   fans:Number(a.nb_fan)||0,
   genres:[],
   url:a.link||'https://open.spotify.com/search/'+encodeURIComponent(a.name),
   spotifyUrl:'https://open.spotify.com/search/'+encodeURIComponent(a.name)
  }))
  deezer=artists
 }catch{}
 return {artists:rankArtists([...deezer,...await spotify],query)}
}
function primaryArtistName(raw){
 return String(raw||'').split(/\s*(?:,|;|\/|\bfeat\.?|\bft\.?|&|×)\s*/i)[0].trim()
}
function artistMatches(candidate,target){
 const ck=artistKey(candidate),tk=artistKey(target)
 if(!ck||!tk)return false
 return ck===tk||String(candidate).split(/\s*(?:,|;|\bfeat\.?|\bft\.?| × | & )\s*/i).some(a=>artistKey(a)===tk)
}
export async function loadArtistProfile({id='',source='dz',name=''}={},env=localEnv){
 let artist=null,tracks=[],albums=[]
 if(source==='sp'&&/^[a-zA-Z0-9]{22}$/.test(String(id))){
  try{
   const html=await (await request('https://open.spotify.com/embed/artist/'+id,{timeout:4500})).text()
   const e=JSON.parse(html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1]||'{}').props?.pageProps?.state?.data?.entity
   if(e?.name){
    const imgs=e.visualIdentity?.image||[]
    const img=imgs.sort((a,b)=>(b.maxWidth||0)-(a.maxWidth||0))[0]?.url||''
    artist={
     id,
     source:'sp',
     name:e.name,
     image:img,
     fans:0,
     genres:[],
     url:'https://open.spotify.com/artist/'+id,
     spotifyUrl:'https://open.spotify.com/artist/'+id
    }
    tracks=(e.trackList||[]).map(t=>({
     ...record('sp',String(t.uri||t.title).replace(/^spotify:track:/,''),t.title,t.subtitle||e.name,(t.duration||0)/1000),
     cover:img,
     link:t.uri?.startsWith('spotify:track:')?'https://open.spotify.com/track/'+t.uri.slice(14):''
    }))
    name=e.name
   }
  }catch{}
 }
 const addDz=(list,album={})=>{
  for(const t of list||[]){
   if(!t?.title||!t.id)continue
   const target=artist?.name||name
   if(t.artist?.id?String(t.artist.id)!==dzId:t.artist?.name&&target&&!artistMatches(t.artist.name,target))continue
   tracks.push({...record('dz',t.id,t.title,t.artist?.name||target,t.duration),
    album:t.album?.title||album.title||'',cover:t.album?.cover_big||t.album?.cover_medium||album.cover||artist?.image||'',
    clip:t.preview?t.id:null,link:t.link||'https://www.deezer.com/track/'+t.id})
  }
 }
 const distinct=()=>{
  const seen=new Set()
  tracks=unique(tracks).filter(t=>{
   const key=artistKey(t.name)
   if(!key)return true
   if(seen.has(key))return false
   seen.add(key);return true
  }).slice(0,60)
 }
 let dzId=source==='dz'&&/^\d+$/.test(String(id))?String(id):''
 if(!dzId&&name){
  const primary=primaryArtistName(name)
  const queries=primary&&primary!==name?[name,primary]:[name]
  for(const q of queries){
   if(dzId)break
   try{
    const sd=await jsonTimed('https://api.deezer.com/search/artist?'+new URLSearchParams({q,limit:12}),3000)
    const key=artistKey(q)
    const list=Array.isArray(sd.data)?sd.data:[]
    const match=list.find(a=>artistKey(a.name)===key)
    if(match?.id)dzId=String(match.id)
   }catch{}
  }
 }
 if(dzId){
  const [infoRes,topRes,albRes]=await Promise.allSettled([
   jsonTimed('https://api.deezer.com/artist/'+dzId),
   jsonTimed('https://api.deezer.com/artist/'+dzId+'/top?limit=50'),
   jsonTimed('https://api.deezer.com/artist/'+dzId+'/albums?limit=100')
  ])
  const info=infoRes.status==='fulfilled'?infoRes.value:null
  if(!artist&&info?.name){
   artist={
    id:dzId,
    source:'dz',
    name:info.name,
    image:info.picture_xl||info.picture_big||info.picture_medium||'',
    fans:Number(info.nb_fan)||0,
    genres:[],
    url:info.link||'https://open.spotify.com/search/'+encodeURIComponent(info.name),
    spotifyUrl:'https://open.spotify.com/search/'+encodeURIComponent(info.name)
   }
  }else if(artist&&info){
   if(!artist.fans)artist.fans=Number(info.nb_fan)||0
   if(!artist.image)artist.image=info.picture_xl||info.picture_big||info.picture_medium||''
  }
  if(topRes.status==='fulfilled')addDz(topRes.value?.data)
  if(albRes.status==='fulfilled'){
   albums=(albRes.value?.data||[]).filter(a=>a?.title).map(a=>({
    id:String(a.id),source:'dz',
    title:a.title,
    cover:a.cover_big||a.cover_medium||'',
    year:String(a.release_date||'').slice(0,4),
    type:a.record_type||'album',
    link:a.link||''
   }))
  }
 }
 const lookupName=String(artist?.name||name||'').trim()
 distinct()
 if(tracks.length<20&&lookupName){
  const apple=jsonTimed('https://itunes.apple.com/search?'+new URLSearchParams({term:lookupName,entity:'song',country:'ru',limit:60}))
  const dz=dzId?jsonTimed('https://api.deezer.com/search?'+new URLSearchParams({q:'artist:"'+lookupName+'"',limit:60})):Promise.resolve(null)
  const [found,songs]=await Promise.allSettled([dz,apple])
  addDz(found.value?.data)
  for(const r of songs.value?.results||[]){
   if(!r?.trackId||!r.trackName||!artistMatches(r.artistName,lookupName))continue
   tracks.push({...record('ap',r.trackId,r.trackName,r.artistName,(r.trackTimeMillis||0)/1000),
    album:r.collectionName||'',genre:r.primaryGenreName||'',
    cover:String(r.artworkUrl100||'').replace(/\/\d+x\d+bb\./,'/500x500bb.'),link:r.trackViewUrl||''})
  }
  distinct()
 }
 if(tracks.length<20&&albums.length){
  const picks=albums.filter(a=>/^\d+$/.test(a.id)).sort((a,b)=>Number(a.type==='single')-Number(b.type==='single')).slice(0,4)
  const lists=await Promise.allSettled(picks.map(a=>jsonTimed('https://api.deezer.com/album/'+a.id+'/tracks?limit=100')))
  lists.forEach((list,k)=>addDz(list.value?.data,picks[k]))
  distinct()
 }
 if(tracks.length<6&&lookupName.length>=2){
  try{
   const found=await search(lookupName,'all',env)
   tracks.push(...found.items.filter(t=>artistMatches(t.artist,lookupName)&&(!t.video||artistMatches(primary(t).artist,lookupName))))
   distinct()
  }catch{}
 }
 if(!artist){
  artist={
   id:id||name,
   source,
   name:name||'Исполнитель',
   image:'',
   fans:0,
   genres:[],
   url:'https://open.spotify.com/search/'+encodeURIComponent(name||''),
   spotifyUrl:'https://open.spotify.com/search/'+encodeURIComponent(name||'')
  }
 }
 if(!artist.image&&tracks[0]?.cover)artist.image=tracks[0].cover
 return {artist,tracks:unique(tracks),albums}
}
function requestLyrics(artist,q){return request('https://lrclib.net/api/get?'+new URLSearchParams({artist_name:artist,track_name:q}),{headers:{'User-Agent':'esll-music/1.0'}})}
const scPath=/^\/[\w-]+(?:\/[\w-]+)?$/
export function readRecommendations(html){
 const items=[]
 for(const m of html.matchAll(/<h2 itemprop="name"><a itemprop="url" href="(\/[\w-]+\/[\w-]+)">([^<]+)<\/a>\s*by <a[^>]*>([^<]+)<\/a><\/h2>([\s\S]*?)<\/article>/g)){
  const value=duration(m[4].match(/itemprop="duration" content="([^"]+)/)?.[1])
  if(value>900)continue
  items.push(scTrack(m[1],m[2],m[3],value))
 }
 return unique(items)
}
async function trackDetail(ref){
 if(!scPath.test(ref)||ref.split('/').length!==3)throw Error('Неверный трек')
 return cached('detail:'+ref,async()=>{
  const html=await (await request('https://soundcloud.com'+ref)).text()
  const cover=html.match(/property="og:image" content="(https:\/\/i\d+\.sndcdn\.com\/[^"]+)"/)?.[1]
  const d=duration(html.match(/itemprop="duration" content="([^"]+)/)?.[1])
  const genre=clean(html.match(/itemprop="genre" content="([^"]+)/)?.[1])
  const plays=Number(html.match(/property="soundcloud:play_count" content="(\d+)"/)?.[1]||0)
  const raw=html.match(/window\.__sc_hydration\s*=\s*(\[.*?\]);<\/script>/s)
  let meta
  try{meta=raw&&JSON.parse(raw[1]).find(x=>x.hydratable==='sound')?.data}catch{}
  return {ref,cover,d:Math.round((meta?.full_duration||0)/1000)||d,genre:meta?.genre||genre,bpm:Number(meta?.bpm)||0,plays,access:meta?.policy,by:meta?.user?.username}
 })
}
async function feed(ref){
 if(!scPath.test(ref))throw Error('Неверная ссылка')
 return cached('feed:'+ref,async()=>{
  const related=ref.split('/').length===3
  const html=await (await request('https://soundcloud.com'+ref+(related?'/recommended':''))).text()
  return readRecommendations(html).filter(t=>t.ref!==ref)
 })
}
function roundRobin(groups){
 const items=[]
 for(let i=0;i<Math.max(0,...groups.map(g=>g.length));i++)for(const g of groups)if(g[i])items.push(g[i])
 return unique(items)
}
async function songNeighbors(seed){
 let id=seed.key?.match(/^ya:(\d+)$/)?.[1]
 if(!id&&seed.name){
  const q=(seed.artist+' '+seed.name).slice(0,180)
  const list=await cached('ya:q:'+q,()=>yandex(q))
  id=list.items.find(t=>matchQuality(seed,t)>=.86)?.key?.slice(3)
 }
 if(!id)return []
 const result=await cached('similar:'+id,()=>jsonTimed('https://api.music.yandex.net/tracks/'+id+'/similar',3500))
 const rows=result.result?.similarTracks||[]
 return parseYandex({result:{tracks:{results:rows.filter(t=>t.available!==false)}}}).items.map(t=>({...t,related:true,reason:'song',basedOn:seed.key}))
}
async function artistNeighbors(artist){
 const key=artistKey(artist)
 if(!key)return []
 const data=await cached('artist-id:'+key,()=>jsonTimed('https://api.deezer.com/search/artist?'+new URLSearchParams({q:artist,limit:8}),3000))
 const id=data.data?.find(a=>artistKey(a.name)===key)?.id
 if(!id)return []
 const path='https://api.deezer.com/artist/'+id
 const radio=await cached('radio:'+id,()=>jsonTimed(path+'/radio?limit=50',3500))
 const tracks=(radio.data||[]).filter(t=>t.id&&t.title&&t.artist?.name&&t.readable!==false)
 return tracks.map(t=>({...record('dz',t.id,t.title,t.artist.name,t.duration),album:t.album?.title,link:t.link||'https://www.deezer.com/track/'+t.id,cover:t.album?.cover_medium,related:true,reason:'artist',basedArtist:artist}))
}
export async function waveNeighbors(raw,artists,round){
 const seeds=[]
 for(const value of raw.slice(0,3)){
  try{
   const [key,artist,name]=JSON.parse(value)
   if([key,artist,name].every(v=>typeof v==='string'&&v.length<=180)&&artist&&name)seeds.push({key,artist,name})
  }catch{}
 }
 const batches=await Promise.allSettled([...seeds.map(songNeighbors),...artists.slice(0,2).map(a=>artistNeighbors(a))])
 return roundRobin(batches.map(b=>{
  const list=b.value||[],n=round*11%(list.length||1)
  return [...list.slice(n),...list.slice(0,n)]
 })).filter(t=>t.d>=45&&t.d<=720).slice(0,70)
}
export async function buildWave(refs,artists,seed=0,radio=null,raw=[]){
 const page=Math.abs(parseInt(seed,10)||0)
 const neighbors=raw.length||artists.length?await waveNeighbors(raw,artists,page):[]
 if(neighbors.length>=16)return {items:neighbors}
 if(!neighbors.length&&!refs.length&&!artists.length&&!String(seed).includes(' '))return {items:[]}

 const sources=Array.from(new Set(refs.filter(x=>scPath.test(x)&&!x.startsWith('/tracks/')))).slice(0,5)
 if(radio?.name&&artists[0]&&!sources.length){
  const q=(artists[0]+' '+radio.name).slice(0,180)
  const result=await cached('sc:q:'+q,()=>soundcloud(q)).catch(()=>null)
  const match=result?.items.find(t=>matchQuality({name:radio.name,artist:artists[0]},t)>=.85)
  if(match?.ref)sources.push(match.ref)
 }
 const profiles=Array.from(new Set(sources.map(x=>'/'+x.split('/')[1])))
 const [num,...terms]=String(seed).split(/\s+/)
 const round=Math.abs(parseInt(num,10)||0)
 let hints=terms.join(' ').slice(0,80)
 let seedGenre=''
 if(radio&&!hints){
  if(sources.length)seedGenre=(await trackDetail(sources[0]).catch(()=>null))?.genre||''
  if(!seedGenre&&artists[0]&&radio.name){
   const query=new URLSearchParams({term:artists[0]+' '+radio.name,entity:'song',limit:8})
   const songs=await cached('style:'+query,()=>jsonTimed('https://itunes.apple.com/search?'+query,2800)).catch(()=>null)
   const hit=songs?.results?.find(x=>x.trackName&&x.artistName&&matchQuality({name:radio.name,artist:artists[0]},{name:x.trackName,artist:x.artistName})>=.85)
   seedGenre=hit?.primaryGenreName||''
  }
  hints=seedGenre.slice(0,60)
 }
 const tasks=sources.map(feed)
 for(const profile of profiles.slice(0,3))tasks.push(feed(profile))
 for(const artist of artists.slice(0,2))tasks.push(cached('sc:q:'+artist,()=>soundcloud(artist)).then(x=>x.items))
 const discovery=hints||artists[round%artists.length]||''
 if(hints)tasks.push(cached('sc:q:'+hints,()=>soundcloud(hints)).then(x=>x.items))
 const extra=!discovery?[]:cached('au:q:'+discovery,()=>audius(discovery)).then(x=>x.items,()=>[])
 const settled=await Promise.allSettled(tasks)
 const relatedKeys=new Set(settled.slice(0,sources.length).flatMap(r=>(r.value||[]).map(t=>t.key)))
 const groups=settled.map(r=>r.value||[]).map(group=>{
  const k=round*7%(group.length||1)
  return [...group.slice(k),...group.slice(0,k)]
 })
 const items=roundRobin(groups).filter(t=>!sources.includes(t.ref))
 const checked=[]
 for(let i=0;i<Math.min(32,items.length)&&checked.length<14;i+=8){
  const batch=await Promise.allSettled(items.slice(i,i+8).map(async t=>{
   const meta=await trackDetail(t.ref)
   return {...t,cover:meta.cover||t.cover,d:meta.d||t.d,genre:meta.genre,bpm:meta.bpm,related:relatedKeys.has(t.key),plays:meta.plays,access:meta.access}
  }))
  for(const {value:t} of batch)if(t?.access&&!['BLOCK','SNIP'].includes(t.access))checked.push(t)
 }
 const results=unique([...neighbors,...checked,...await extra]).filter(t=>!t.d||t.d>=35&&t.d<=900)
 if(!results.length)throw Error('Каталог временно недоступен')
 return {items:results,seedGenre}
}

async function deezerSearch(q){
 const r=await (await request('https://api.deezer.com/search?limit=8&q='+encodeURIComponent(q))).json()
 return {items:(r.data||[]).map(t=>({...record('dz',t.id,t.title,t.artist.name,t.duration),album:t.album.title,cover:t.album.cover_medium,clip:t.preview?t.id:null,link:'https://www.deezer.com/track/'+t.id}))}
}
export async function versionSearch(q,alternative,extra){
 const queries=Array.from(new Set([q,alternative,extra].map(v=>v?.trim()).filter(v=>v&&v.length>=2&&v.length<=180)))
 if(!queries.length)throw Error('Введите название песни')
 const lookups=queries.map(key=>cached('sc:q:'+key,()=>soundcloud(key)))
 lookups.push(cached('au:q:'+q,()=>audius(q)))
 lookups.push(cached('dz:q:'+q,()=>deezerSearch(q)),cached('yt:q:'+q,()=>youtube(q)),cached('video:q:'+q,()=>youtube(q,false,true)),cached('ya:q:'+q,()=>yandex(q)))
 const lists=await Promise.allSettled(lookups)
 const items=roundRobin(lists.map(r=>r.value?.items||[]))
 if(lists.every(x=>x.status==='rejected'))throw Error('Каталоги недоступны. Повторите поиск позже.')
 const selected=items.filter(t=>t.source==='sc').slice(0,5)
 const details=await Promise.allSettled(selected.map(t=>trackDetail(t.ref)))
 const meta=new Map()
 details.forEach((v,k)=>{if(v.value)meta.set(selected[k].ref,v.value)})
 return {items:items.map(t=>meta.has(t.ref)?{...t,...meta.get(t.ref),artist:meta.get(t.ref).by||t.artist}:t)}
}
async function clipLink(q){
 if(!/^\d+$/.test(q))throw Error('Неизвестный фрагмент')
 const t=await (await request('https://api.deezer.com/track/'+q)).json()
 if(!/^https:\/\/[\w-]+\.dzcdn\.net\//.test(t.preview))throw Error('Фрагмент недоступен')
 return {url:t.preview}
}

function coverSimilarity(a,b){
 const words=s=>new Set(s.toLowerCase().replace(/ё/g,'е').replace(/[(\[].*?[)\]]/g,'').match(/[\p{L}\d]+/gu)||[])
 const x=words(a),y=words(b)
 return 2*[...x].filter(w=>y.has(w)).length/Math.max(1,x.size+y.size)
}
export async function findCover(u){
 const title=u.searchParams.get('q')?.slice(0,140)||'',artist=u.searchParams.get('artist')?.split(/,| & | feat\.? /i)[0].slice(0,90)||''
 const key=u.searchParams.get('key')||'',skip=u.searchParams.get('skip')||''
 const ref=key.match(/^sc:(\/[\w-]+\/[\w-]+)$/)?.[1],sp=key.match(/^sp:spotify:track:([a-zA-Z0-9]{22})$/)?.[1]
 const available=url=>url&&new URL(url).hostname!==skip
 if(ref&&!ref.startsWith('/tracks/')){
  try{const item=await trackDetail(ref)
   if(available(item.cover))return item
  }catch{}
 }
 if(sp&&!skip.includes('spotify')&&!skip.includes('scdn')){
  try{const data=await cached('spotify:art:'+sp,async()=>request('https://open.spotify.com/oembed?url='+encodeURIComponent('https://open.spotify.com/track/'+sp)).then(r=>r.json()))
  if(data.thumbnail_url)return {cover:data.thumbnail_url}}catch{}
 }
 if(key.startsWith('dz:')&&/^dz:\d+$/.test(key)&&!skip.includes('dzcdn')){
  try{const item=await (await request('https://api.deezer.com/track/'+key.slice(3))).json()
   if(item.album?.cover_medium)return {cover:item.album.cover_medium}
  }catch{}
 }
 if(!title)return {}
 const term=(artist+' '+title).trim()
 const pick=rows=>rows.map(x=>({...x,rank:coverSimilarity(x.name,title)*.68+(artist?coverSimilarity(x.artist,artist):1)*.32})).filter(x=>x.rank>=.74&&available(x.cover)).sort((a,b)=>b.rank-a.rank)[0]
 if(!skip.includes('dzcdn')){
  try{
   const r=await cached('dz:q:'+term,()=>deezerSearch(term))
   const match=pick(r.items)
   if(match)return {cover:match.cover}
  }catch{}
 }
 if(!skip.includes('mzstatic')){
  try{
   const r=await cached('apple:art:'+term,async()=>request('https://itunes.apple.com/search?'+new URLSearchParams({term,entity:'song',limit:'6'})).then(x=>x.json()))
   const match=pick(r.results.map(t=>({name:t.trackName||'',artist:t.artistName||'',cover:t.artworkUrl100?.replace('100x100bb','400x400bb')})))
   if(match)return {cover:match.cover}
  }catch{}
 }
 return {}
}

export async function isEmbeddableYouTube(id){
 if(!/^[\w-]{11}$/.test(String(id||'')))return false
 try{
  return await cached('embed:'+id,async()=>{
   const r=await fetch('https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+id),{signal:AbortSignal.timeout(2500)})
   return ![401,403,404,410].includes(r.status)
  })
 }catch{return true}
}
export async function autoResolve(url,engine=async()=>null,env=localEnv){
 const get=k=>(url.searchParams.get(k)||'').trim().slice(0,160)
 const t=primary({name:get('q'),artist:get('artist'),d:Number(get('d'))||0,video:get('video')==='1'})
 if(!t.name||!t.artist)return {items:[]}
 const key=JSON.stringify(['full-v5',t.artist,t.name,t.d,get('clips')])
 if(!get('refresh')){
  const hit=await engine({key})
  if(hit)return hit
 }
 const q=(t.artist+' '+t.name).slice(0,180)
 const [sc,music,video,dz,au]=await Promise.allSettled([
  sourceSearch('sc',q,env),sourceSearch('yt',q,env),
  sourceSearch('video',q,env),
  get('clips')==='1'?cached('dz:q:'+q,()=>deezerSearch(q)):Promise.resolve({items:[]}),cached('au:q:'+q,()=>audius(q))
 ])
 if(!sc.value&&!music.value&&!video.value&&!au.value&&!dz.value?.items?.length)return {items:[],offline:true}
 const ranked=pool=>pool.map(x=>({...x,rank:matchQuality(t,x)})).sort((a,b)=>b.rank-a.rank)
 const records=await Promise.all(ranked(sc.value?.items||[]).slice(0,3).map(async x=>{
  const meta=await trackDetail(x.ref).catch(()=>null)
  return meta?{...x,...meta,artist:meta.by||x.artist}:x
 }))
 const yt=unique([music,video].flatMap(r=>ranked(r.value?.items||[]).filter(x=>x.rank>=.86).slice(0,3)))
 const checked=await Promise.all(yt.map(async x=>(await isEmbeddableYouTube(x.ref))?x:null))
 const rawPool=ranked([...records,...(au.value?.items||[]),...checked.filter(Boolean),...(dz.value?.items||[]).filter(x=>x.clip)])
  .filter(x=>x.access!=='BLOCK'&&(get('clips')==='1'||x.access!=='SNIP'))
 let items=rawPool.filter(x=>x.rank>=.86)
 if(!items.length)items=rawPool.filter(x=>x.rank>=.68).slice(0,4)
 items.sort((a,b)=>recordPriority(b)-recordPriority(a))
 return (sc.value&&music.value&&video.value&&dz.value&&await engine({key,items}))||{items}
}
export function recordPriority(x){
 const bonus=x.source==='au'?4.5:x.source==='dz'?0:x.access==='SNIP'?1:x.source==='yt'?(x.video?2:3):['ALLOW','MONETIZE'].includes(x.access)?5:4
 const studio=/\b(?:cover|karaoke|remix|slowed|nightcore|live|sped up|instrumental)\b|кавер|ремикс|караоке/i.test(x.name||'')?0:.25
 return x.rank+bonus+studio
}

export async function audius(q){
 const r=await fetch('https://api.audius.co/v1/tracks/search?'+new URLSearchParams({query:q,limit:'12',app_name:'esll-music'}),{signal:AbortSignal.timeout(4200)})
 if(!r.ok)throw Error('Audius недоступен')
 const list=(await r.json()).data||[]
 return {items:list.filter(t=>t.is_streamable&&!t.is_stream_gated&&!t.is_delete&&!t.is_unlisted&&/^[a-zA-Z0-9_-]+$/.test(t.id)&&t.user?.name&&t.title).map(t=>({
 source:'au',key:'au:'+t.id,ref:t.id,artist:t.user.name,name:t.title,d:t.duration,genre:t.genre||t.mood||'',bpm:Number(t.bpm)||0,cover:t.artwork?.['480x480'],link:'https://audius.co'+t.permalink
 }))}
}

async function jsonTimed(url,ms=4000,headers={}){
 const r=await fetch(url,{headers,signal:AbortSignal.timeout(ms)})
 if(!r.ok)throw Error(String(r.status))
 return r.json()
}
async function songWords(t){
 const artist=t.artist,name=t.name,term=artist+' '+name
 const params=new URLSearchParams({artist_name:artist,track_name:name})
 const lrc=async()=>{
  let found=await jsonTimed('https://lrclib.net/api/get?'+params,2700).catch(()=>null)
  if(found&&matchQuality(t,{name:found.trackName,artist:found.artistName,d:found.duration})<.86)found=null
  if(!found||(!found.syncedLyrics&&!found.instrumental)){
   const all=await jsonTimed('https://lrclib.net/api/search?'+params,2900).catch(()=>[])
   const valid=all.filter(x=>matchQuality(t,{name:x.trackName,artist:x.artistName,d:x.duration})>=.86)
   found=valid.find(x=>x.syncedLyrics)||found||valid[0]
  }
  if(!found||(!found.instrumental&&!found.syncedLyrics&&!found.plainLyrics))throw Error()
  return {source:'LRCLIB',text:found.plainLyrics||'',synced:found.syncedLyrics||'',instrumental:found.instrumental}
 }
 try{return await lrc()}catch{}
 const alt=await jsonTimed('https://api.lyrics.ovh/v1/'+encodeURIComponent(artist)+'/'+encodeURIComponent(name)).catch(()=>null)
 return alt?.lyrics?{source:'Lyrics.ovh',text:alt.lyrics}:{source:'Текст не найден'}
}
async function genius(t){
 const q=new URLSearchParams({q:t.artist+' '+t.name})
 const key=typeof process!=='undefined'&&process.env?.GENIUS_ACCESS_TOKEN
 const r=await jsonTimed((key?'https://api.genius.com/search?':'https://genius.com/api/search/song?')+q,3500,key?{Authorization:'Bearer '+key}:{}).catch(()=>null)
 const hits=r?.response?.hits||r?.response?.sections?.flatMap(s=>s.hits)||[]
 const song=hits.map(h=>h.result).find(x=>x?.title&&x.primary_artist?.name&&/^https:\/\/genius\.com\/[\w-]+-lyrics$/i.test(x.url)&&matchQuality(t,{artist:x.primary_artist.name,name:x.title})>=.86)
 return {url:song?.url||'https://genius.com/search?'+q,direct:!!song}
}
export async function checkServices(){
 const hosts={
  'YouTube Music':'https://music.youtube.com',
  'YouTube':'https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ&format=json',
  'SoundCloud':'https://soundcloud.com',
  'Яндекс Музыка':'https://api.music.yandex.net/search?text=music&type=track&page=0',
  'Audius':'https://api.audius.co/v1/tracks/search?query=music&limit=1',
  'Deezer':'https://api.deezer.com/track/3135556',
  'Spotify':'https://open.spotify.com',
  'Apple Music':'https://itunes.apple.com/search?term=music&limit=1',
  'Тексты (LRCLIB)':'https://lrclib.net/api/get?artist_name=test&track_name=test',
  'Genius':'https://genius.com',
  'ESLL ID':'https://id.esllstudio.ru',
  'Jam':'https://music.esllstudio.ru/healthz'
 }
 const issues=[]
 await Promise.all(Object.entries(hosts).map(async([name,url])=>{
  try{
   const r=await fetch(url,{
    headers:{'User-Agent':'Mozilla/5.0 (compatible; esll-music/1.8)'},
    signal:AbortSignal.timeout(6000)
   })
   await r.body?.cancel()
   if(r.status===451)issues.push({name,reason:'недоступен в регионе (HTTP 451)'})
   else if(r.status>=500)issues.push({name,reason:'ошибка сервера (HTTP '+r.status+')'})
  }catch(e){
   const code=e?.cause?.code||''
   let reason='нет ответа'
   if(e?.name==='TimeoutError'||e?.name==='AbortError')reason='таймаут'
   else if(code==='ENOTFOUND'||code==='EAI_AGAIN')reason='не найден адрес (DNS)'
   else if(code==='ECONNRESET'||code==='ECONNREFUSED')reason='соединение сброшено'
   issues.push({name,reason})
  }
 }))
 return {failed:issues.map(x=>x.name),issues}
}
