import {test} from 'node:test'
import assert from 'node:assert/strict'
import {isPublicAudiusAddress,validateAudiusRedirect,downloadAudius} from './audius-source.mjs'
test('Audius redirects reject unsafe protocols, credentials, ports and IP literals',()=>{
 for(const url of ['http://example.org/a','https://u:p@example.org/a','https://example.org:8443/a','https://127.0.0.1/a','https://[::1]/a','file:///etc/passwd'])assert.throws(()=>validateAudiusRedirect(url))
 assert.equal(validateAudiusRedirect('https://node.example.org/audio').hostname,'node.example.org')
})
test('DNS response is restricted to public addresses',()=>{
 for(const ip of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.1.1','100.64.0.1','::1','::ffff:127.0.0.1','fc00::1','fe80::1','2001:db8::1','2002::1','not-an-ip']) assert.equal(isPublicAudiusAddress(ip),false,ip)
 for(const ip of ['1.1.1.1','104.18.24.162','2606:4700::1111'])assert.equal(isPublicAudiusAddress(ip),true,ip)
})
test('Audius adapter refuses client URLs and malformed IDs without network access',async()=>{
 for(const key of ['au:https://example.org','au:../../etc/passwd','yt:abc','au:']) await assert.rejects(downloadAudius({key},{path:'/not-used',maxBytes:100}),{code:'SOURCE_UNAVAILABLE'})
})
