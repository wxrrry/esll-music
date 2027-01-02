import {createDiscordRouter,createIdentityResolver} from './router.mjs'
import {createAuthorizedLibrary} from './library.mjs'
import {randomUUID} from 'node:crypto'

export function createDiscordRuntime({env=process.env,dataDir,getSid,ensureToken,issuer}) {
  const requested=env.DISCORD_ENABLED==='true'
  const required=['DISCORD_BOT_TOKEN','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','DISCORD_REDIRECT_URI','DISCORD_TOKEN_KEY','DISCORD_MEDIA_ROOT','DISCORD_MEDIA_MANIFEST']
  const enabled=requested&&required.every(k=>Boolean(env[k]))
  let origin
  try {origin=new URL(env.PUBLIC_URL||env.DISCORD_REDIRECT_URI).origin}catch{}
  if(requested&&!enabled)console.warn('Discord Connect: configuration incomplete; feature disabled.')
  const rawVolume=Number(env.DISCORD_DEFAULT_VOLUME??50)
  const defaultVolume=Number.isFinite(rawVolume)?Math.min(1,Math.max(0,rawVolume/100)):0.5
  const idleTimeout=Math.round(Math.min(3600,Math.max(10,Number(env.DISCORD_IDLE_TIMEOUT)||60)))
  const library=enabled?createAuthorizedLibrary({manifestPath:env.DISCORD_MEDIA_MANIFEST,mediaRoot:env.DISCORD_MEDIA_ROOT,enableAudius:env.DISCORD_AUDIUS_ENABLED!=='false'}):null
  return createDiscordRouter({enabled,library,config:{origin,defaultVolume,idleTimeout},identity:createIdentityResolver({getSid,ensureToken,issuer}),initializeAuth:async()=>{
    const {createDiscordAuth}=await import('./auth.mjs')
    return createDiscordAuth({dataDir,clientId:env.DISCORD_CLIENT_ID,clientSecret:env.DISCORD_CLIENT_SECRET,redirectUri:env.DISCORD_REDIRECT_URI,tokenKey:env.DISCORD_TOKEN_KEY,defaults:{defaultVolume,idleTimeout,autoLeave:true,autoCurrent:true}})
  },initialize:async auth=>{
    const [{createVoiceManager},{createAudioEngine},{createSessionManager},{createJamPolicy},{createNowPlaying}]=await Promise.all([
      import('./voice.mjs'),import('./audio.mjs'),import('./session.mjs'),import('./jam.mjs'),import('./now-playing.mjs')
    ])
    const audio=createAudioEngine({mediaRoot:env.DISCORD_MEDIA_ROOT,manifestPath:env.DISCORD_MEDIA_MANIFEST,ffmpegPath:env.FFMPEG_PATH||'ffmpeg',ffprobePath:env.FFPROBE_PATH||'ffprobe',enableAudius:env.DISCORD_AUDIUS_ENABLED!=='false',matchAlternatives:env.DISCORD_AUDIUS_MATCHING!=='false'})
    let sessions,nowPlaying
    const maxSessions=Math.floor(Math.min(100,Math.max(1,Number(env.DISCORD_MAX_SESSIONS)||10)))
    const voice=createVoiceManager({token:env.DISCORD_BOT_TOKEN,idleTimeout,maxSessions,onEmpty:(g,reason)=>sessions?.onEmpty(g,reason),onDisconnect:(g,reason)=>sessions?.onDisconnect(g,reason)})
    const jam=createJamPolicy({isVoiceMember:(...args)=>voice.isVoiceMember(...args),getVoiceMemberIds:(...args)=>voice.getVoiceMemberIds(...args)})
    sessions=createSessionManager({voice,audio,jam,defaultVolume,maxSessions,onChange:(snapshot,ownerDiscordId)=>nowPlaying?.publish({...snapshot,ownerDiscordId})})
    try {
      await voice.start()
      nowPlaying=createNowPlaying({client:voice.getClient(),
        getSession:({ownerId,ownerDiscordId,sessionId})=>sessions.getOwnerSession(ownerId,ownerDiscordId,sessionId),
        authorize:async({session,discordUserId,action})=>{
          const userId=auth.ownerForDiscordId(discordUserId)
          if(!userId)return false
          const actor={userId,discordUserId}
          const isOwner=userId===session.ownerId&&discordUserId===session.ownerDiscordId
          if(action==='configure')return isOwner?actor:false
          const op=action==='vote-skip'?'jam:skip':action==='queue'?'read':action
          if(!isOwner&&!await jam.authorize(session,actor,op))return false
          return actor
        },
        command:({actor,session,action})=>sessions.command(actor.userId,actor.discordUserId,{sessionId:session.sessionId,expectedRevision:session.revision,requestId:randomUUID(),op:action==='vote-skip'?'jam:skip':action,...(action==='vote-skip'?{value:{generation:session.trackGeneration}}:{})})
      })
    }catch(e){await sessions.close();await voice.close();throw e}
    return {auth,voice,sessions,jam,nowPlaying}
  }})
}
