import test from 'node:test'
import assert from 'node:assert/strict'
import { createSessionManager } from './session.mjs'

const A = '110000000000000001', B = '110000000000000002', G = '120000000000000001', G2 = '120000000000000002', C = '130000000000000001', C2 = '130000000000000002'
const track = n => ({key:'test:'+n,name:'Original test '+n,artist:'Test',d:100})
function fixture(opts={}) {
  const engines = [], connections = new Map(), blocked = new Set(), denied = new Set(), failPlay = new Set()
  let calls = 0, lastState
  const voice = {
    async checkAccess({discordUserId}) {
      if (denied.has(discordUserId)) throw Object.assign(Error('no access'),{status:403})
      return true
    },
    async connect({guildId,channelId,discordUserId}) {
      calls++
      await this.checkAccess({discordUserId})
      if(opts.connectWait) await opts.connectWait
      const c={guildId,channelId,discordUserId,subscribe(player){this.player=player},disconnect(){connections.delete(guildId)}}
      connections.set(guildId,c)
      return c
    },
    getState(guildId) {
      const c=connections.get(guildId)
      return c?{guildName:'Test guild',channelName:'Test channel',status:'ready',memberCount:1}:null
    }
  }
  const audio = {
    async prepare(t,position) {
      if (blocked.has(t.key)) throw Object.assign(Error('unsupported'),{code:'SOURCE_UNAVAILABLE',status:422})
      if(position>=100)throw Object.assign(Error('position'),{code:'INVALID_POSITION',status:422})
      return {duration:100,key:t.key,path:'/never/expose'}
    },
    async createSession({onEnded,onError}) {
      const s={player:{},plays:[],pos:0,volume:0,playing:false,closed:false,
        async play(t,at){if(failPlay.has(t.key))throw Object.assign(Error('failed'),{code:'AUDIO_FAILED'});this.plays.push(t.key);this.pos=at;this.playing=true},
        pause(){this.playing=false;return true},resume(){this.playing=true;return true},
        seek(at){this.pos=at;return at},position(){return this.pos},setVolume(v){this.volume=v},
        stop(){this.playing=false;this.pos=0},
        close(){this.closed=true;this.playing=false},
        end(){this.playing=false;this.pos=0;onEnded()},fail(){onError()}}
      engines.push(s);return s
    }
  }
  const manager=createSessionManager({voice,audio,...opts,onChange:s=>{lastState=s}})
  const body=(requestId='connect',extras={})=>({requestId,guildId:G,channelId:C,queue:[track(1),track(2),track(3)],position:12,currentIndex:0,playing:false,repeat:'off',shuffle:false,volume:.7,...extras})
  const connect=(extras={})=>manager.connect('alice',A,body('connect',extras))
  let commandCounter=0
  const command=(state,op,value,extra={})=>manager.command('alice',A,{requestId:'cmd'+(++commandCounter),sessionId:state.sessionId,expectedRevision:state.revision,op,value,...extra})
  return {manager,body,connect,command,engines,connections,blocked,denied,failPlay,voice,calls:()=>calls,last:()=>lastState}
}

test('paused transfer prepares before any playback, resumes, seeks, changes volume, returns final state and queue',async()=>{
  const f=fixture()
  const s=await f.connect()
  assert.equal(s.status,'paused');assert.equal(s.position,12);assert.equal(s.queue.length,3);assert.equal(f.engines[0].plays.length,0)
  assert.equal(JSON.stringify(s).includes('/never/expose'),false)
  let state=await f.command(s,'resume')
  assert.equal(state.playing,true);assert.equal(f.engines[0].pos,12)
  state=await f.command(state,'seek',36)
  state=await f.command(state,'volume',.4)
  assert.equal(state.position,36);assert.equal(state.volume,.4)
  state=await f.command(state,'pause')
  assert.equal(state.playing,false)
  state=await f.command(state,'resume')
  assert.equal(state.playing,true)
  const payload={sessionId:state.sessionId,expectedRevision:state.revision,requestId:'transfer'}
  const x=await f.manager.transfer('alice',A,payload)
  assert.equal(x.wasPlaying,true);assert.equal(x.playing,false);assert.equal(x.position,36);assert.equal(x.queue.length,3)
  assert.equal(x.status,'disconnected');assert.equal(f.engines[0].closed,true);assert.equal(f.connections.size,0)
  assert.deepEqual(await f.manager.transfer('alice',A,payload),x)
  assert.equal(await f.manager.get('alice'),null)
})

test('inaccessible audio fails before joining voice, slot remains reusable',async()=>{
  const f=fixture();f.blocked.add('test:1')
  await assert.rejects(f.connect(),{code:'SOURCE_UNAVAILABLE'})
  assert.equal(f.calls(),0);assert.equal(await f.manager.get('alice'),null)
  f.blocked.clear()
  const s=await f.manager.connect('alice',A,f.body('retry'))
  assert.equal(s.track.key,'test:1');await f.manager.close()
})

test('guild isolation and one active user; lost channel access does not prevent owner transfer',async()=>{
  const f=fixture()
  const a=await f.connect({playing:true})
  await assert.rejects(f.manager.connect('bob',B,f.body('other')),{status:409})
  assert.equal(await f.manager.get('bob'),null)
  const b=await f.manager.connect('bob',B,f.body('other2',{guildId:G2,channelId:C2}))
  assert.notEqual(a.sessionId,b.sessionId)
  await assert.rejects(f.manager.connect('alice',A,f.body('duplicate',{guildId:G2,channelId:C2})),{status:409})
  await assert.rejects(f.manager.command('bob',B,{requestId:'hijack',sessionId:a.sessionId,expectedRevision:a.revision,op:'pause'}),{status:403})
  f.denied.add(A)
  await assert.rejects(f.command(a,'pause'),{status:403})
  const result=await f.manager.transfer('alice',A,{requestId:'transfer',sessionId:a.sessionId,expectedRevision:a.revision})
  assert.equal(result.wasPlaying,true)
  assert.equal((await f.manager.get('bob')).sessionId,b.sessionId)
  await f.manager.close()
})

test('same request id is idempotent; competing revisions serialize; foreign owners cannot read',async()=>{
  const f=fixture()
  const s=await f.connect()
  assert.deepEqual((await f.connect()),s);assert.equal(f.calls(),1)
  await assert.rejects(f.connect({volume:.1}),{status:409})
  const body={requestId:'command1',expectedRevision:s.revision,sessionId:s.sessionId,op:'volume',value:.2}
  const [a,b]=await Promise.all([f.manager.command('alice',A,body),f.manager.command('alice',A,body)])
  assert.deepEqual(a,b);assert.equal(a.revision,s.revision+1)
  await assert.rejects(f.manager.command('alice',A,{...body,value:.5}),{status:409})
  const results=await Promise.allSettled([f.command(a,'volume',.3),f.command(a,'repeat','one')])
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
  assert.equal(results.find(x=>x.status==='rejected').reason.code,'STALE_REVISION')
  await assert.rejects(f.manager.get('bob',B,s.sessionId),{status:403})
  await f.manager.close()
})

test('queue edits, play new playlist configuration, channel move, repeat, end and empty channel cleanup',async()=>{
  const f=fixture({random:()=>0})
  let s=await f.connect({playing:true})
  s=await f.command(s,'enqueue',{track:track(4),next:true})
  assert.equal(s.queue[1].key,'test:4')
  s=await f.command(s,'remove',{index:1})
  s=await f.command(s,'move',{from:1,to:2})
  assert.deepEqual(s.queue.map(t=>t.key),['test:1','test:3','test:2'])
  s=await f.command(s,'shuffle',true)
  s=await f.command(s,'shuffle',false)
  assert.deepEqual(s.queue.map(t=>t.key),['test:1','test:3','test:2'])
  s=await f.command(s,'next');assert.equal(s.track.key,'test:3')
  s=await f.command(s,'previous');assert.equal(s.track.key,'test:1')
  s=await f.command(s,'play',{queue:[track(5),track(6)],currentIndex:1,position:30,repeat:'one',shuffle:true})
  assert.equal(s.repeat,'one');assert.equal(s.shuffle,true);assert.equal(s.track.key,'test:6')
  s=await f.command(s,'move-channel',{channelId:C2});assert.equal(s.channelId,C2)
  f.engines[0].end()
  await new Promise(resolve=>setImmediate(resolve))
  s=await f.manager.get('alice')
  assert.equal(s.track.key,'test:6');assert.equal(s.position,0);assert.equal(s.playing,true)
  s=await f.command(s,'repeat','off')
  f.engines[0].end()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal((await f.manager.get('alice')).status,'ended')
  await f.manager.onEmpty(G)
  assert.equal(await f.manager.get('alice'),null);assert.equal(f.engines[0].closed,true)
})

test('natural end skips unsupported next track without replaying ended track; failed manual change restores previous track',async()=>{
  const f=fixture();let s=await f.connect({playing:true});f.blocked.add('test:2')
  f.engines[0].end();await new Promise(resolve=>setImmediate(resolve))
  s=await f.manager.get('alice')
  assert.equal(s.track.key,'test:3');assert.deepEqual(f.engines[0].plays,['test:1','test:3'])
  f.failPlay.add('test:1');f.engines[0].pos=17
  await assert.rejects(f.command(s,'play',{index:0}),{code:'AUDIO_FAILED'})
  assert.equal((await f.manager.get('alice')).track.key,'test:3')
  assert.equal(f.engines[0].pos,17);assert.equal(f.engines[0].playing,true)
  f.engines[0].fail();await new Promise(resolve=>setImmediate(resolve))
  s=await f.manager.get('alice');assert.equal(s.status,'error');assert.equal(s.position,17)
  await f.manager.close()
})

test('concurrent connects protect capacity and never expose reservation to another owner',async()=>{
  let resolve
  const gate=new Promise(r=>resolve=r)
  const f=fixture({maxSessions:1,connectWait:gate})
  const a=f.connect()
  await new Promise(r=>setImmediate(r))
  assert.equal(await f.manager.get('alice'),null)
  const same=f.manager.connect('bob',B,f.body('sameGuild'))
  const capacity=f.manager.connect('carol',B,f.body('otherGuild',{guildId:G2}))
  await assert.rejects(capacity,{code:'SESSION_LIMIT'})
  assert.equal(await f.manager.get('bob'),null)
  resolve();await a;await assert.rejects(same,{status:409})
  assert.equal(await f.manager.get('bob'),null)
  await f.manager.close()
})

test('queue and command validation, empty channel and shutdown reject new work',async()=>{
  const f=fixture()
  await assert.rejects(f.connect({position:-1}),{status:400})
  const s=await f.manager.connect('alice',A,f.body('new'))
  await assert.rejects(f.command(s,'volume',2),{status:400})
  await assert.rejects(f.command(s,'unknown'),{status:400})
  await assert.rejects(f.command(s,'seek',100),{status:400})
  await assert.rejects(f.command(s,'remove',0),{status:400})
  await f.manager.close()
  await assert.rejects(f.manager.connect('alice',A,f.body('closed')),{status:503})
})

test('Jam bind and discovery expose only eligible voice members and enforce DJ policy',async()=>{
  const rooms=new Map(), participants=new Map()
  const jam={
    sessionFor(user){return participants.get(user)||null},
    snapshot(s,a){const r=rooms.get(s.sessionId);return r&&(s.ownerId===a.userId||participants.get(a.userId)===s.sessionId)?{code:r,canControl:a.userId==='bob'}:null},
    async authorize(s,a,op){return a.userId==='bob'&&a.discordUserId===B&&(op==='jam:join'||participants.get(a.userId)===s.sessionId)},
    async command(s,a,op,value){if(op==='jam:bind')rooms.set(s.sessionId,value.code);if(op==='jam:join')participants.set(a.userId,s.sessionId);return {accepted:true}},
    close(sessionId){rooms.delete(sessionId)}
  }
  const f=fixture({jam})
  f.voice.isVoiceMember=async(g,c,id)=>g===G&&c===C&&id===B
  let s=await f.connect({jamCode:'ABC123'})
  assert.equal(s.jam.code,'ABC123')
  assert.equal((await f.manager.discover('carol',A)).length,0)
  const [found]=await f.manager.discover('bob',B)
  assert.equal(found.sessionId,s.sessionId);assert.equal(found.jamCode,'ABC123')
  const joined=await f.manager.command('bob',B,{sessionId:found.sessionId,expectedRevision:found.revision,requestId:'join',op:'jam:join'})
  assert.equal(joined.permissions.control,true);assert.equal(joined.ownerDiscordId,undefined)
  assert.equal((await f.manager.get('bob',B)).sessionId,s.sessionId)
  const next=await f.manager.command('bob',B,{sessionId:s.sessionId,expectedRevision:joined.revision,requestId:'djnext',op:'next'})
  assert.equal(next.track.key,'test:2')
  await assert.rejects(f.manager.transfer('bob',B,{sessionId:s.sessionId,expectedRevision:next.revision,requestId:'steal'}),{status:403})
  await f.manager.close()
})

test('pending Jam join and own voice connection cannot race for same ESLL user',async()=>{
  let release, reached
  const gate = new Promise(r=>release=r), entered=new Promise(r=>reached=r)
  let bound = false
  const jam={
    sessionFor(){return null},
    snapshot(){return bound?{code:'ABC123'}:null},
    async authorize(){return true},
    async command(_s,_a,op){if(op==='jam:bind')bound=true;if(op==='jam:join'){reached();await gate}return {accepted:true}},
  }
  const f=fixture({jam})
  const owner=await f.connect({jamCode:'ABC123'})
  const join=f.manager.command('bob',B,{sessionId:owner.sessionId,expectedRevision:owner.revision,requestId:'join',op:'jam:join'})
  await entered
  await assert.rejects(f.manager.connect('bob',B,f.body('race',{guildId:G2,channelId:C2})),{status:409})
  await assert.rejects(f.manager.command('bob',B,{sessionId:owner.sessionId,expectedRevision:owner.revision,requestId:'join2',op:'jam:join'}),{status:409})
  release();await join;await f.manager.close()
})
