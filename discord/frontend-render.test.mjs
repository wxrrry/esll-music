import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'

// Deterministic markup smoke only, not a browser/layout or live Discord test.
const source = readFileSync(new URL('../web/discord-connect.js', import.meta.url), 'utf8')
const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
function view() {
  const context = createContext({
    setInterval() {}, setTimeout, clearTimeout, performance, AbortSignal, URL,
    window: { addEventListener() {} }, document: {},
    ic: name => `<i data-lucide="${name}"></i>`,
    deviceList: () => '<button>Сохранённое устройство</button>',
    pop: { open: false }, mode: '', partyState: null, tracks: []
  })
  // Use the real escaping implementation, not a second implementation.
  const escape = app.match(/^const esc=.*$/m)?.[0]
  assert.ok(escape)
  runInContext(escape + '\n' + source, context)
  return { context, eval: code => runInContext(code, context) }
}

test('device chooser keeps legacy devices and disables Discord gracefully when unconfigured', () => {
  const v = view()
  assert.match(v.eval('discordMenuHtml()'),/Проверяем доступность Discord Connect/)
  v.eval('dc.statusChecked=true')
  const disabled = v.eval('discordMenuHtml()')
  assert.match(disabled, /Это устройство/)
  assert.match(disabled, /Сохранённое устройство/)
  assert.match(disabled, /ESLL Connect/)
  assert.match(disabled, /Discord Connect не настроен/)
  assert.doesNotMatch(disabled, /onclick="discordLink\(\)"/)
  v.eval('dc.enabled=true')
  const unlinked = v.eval('discordMenuHtml()')
  assert.match(unlinked, /Привязать Discord/)
  assert.match(unlinked, /Привяжите Discord через ESLL ID/)
  assert.match(v.eval('discordSettingsPane()'), /Привязать Discord/)
})

test('guild menu renders quick join, safe labels, channel counts, and disabled permission state', () => {
  const v = view()
  v.context.fixture = [
    { id: '123456789012345678', name: '<img src=x onerror=alert(1)>', icon: 'icon_bad" onclick="alert(1)', currentChannelId: '223456789012345678', botPresent: true,
      channels: [{id:'223456789012345678',name:'Общий',memberCount:4,available:true}, {id:'223456789012345679',name:'<script>blocked</script>',memberCount:0,available:false,reason:'Нет <прав>'}] },
    { id: '123456789012345679', name: 'Без бота', botPresent: false, channels: [] }
  ]
  v.eval("dc.enabled=true;dc.account={id:'323456789012345678'};dc.guilds=fixture;dc.opened.add(fixture[0].id);dc.opened.add(fixture[1].id)")
  const html = v.eval('discordMenuHtml()')
  assert.match(html, /Подключиться к моему каналу/)
  assert.match(html, /Общий/); assert.match(html, /4 чел\./)
  assert.match(html, /class="dcChannel" disabled /)
  assert.match(html, /Нет &lt;прав&gt;/)
  assert.match(html, /Бот не добавлен на сервер/)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html, /&lt;script&gt;blocked&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<img src=x|<script>|icon_bad/)
  v.eval('discordToggleGuild(0)')
  assert.doesNotMatch(v.eval('discordGuildHtml()'), /class="dcChannel"/)
  assert.match(v.eval('discordGuildHtml()'), /aria-expanded="false"/)
})

test('active session menu differentiates owner and guest without leaking privilege controls', () => {
  const v = view()
  v.context.fixture = { sessionId:'mock',guildId:'123456789012345678',channelId:'223456789012345678',guildName:'Группа <QA>',channelName:'Музыка',status:'paused',queue:[{key:'au:fixture',name:'Fixture',artist:'QA',d:20}],memberCount:4,djName:'DJ <demo>',permissions:{owner:true,control:true} }
  v.eval("dc.enabled=true;dc.account={username:'demo'};dc.session=fixture")
  let html = v.eval('discordMenuHtml()')
  assert.match(html, /Группа &lt;QA&gt; · Музыка/)
  assert.match(html, /Пауза/)
  assert.match(html, /Слушателей: 4/)
  assert.match(html, /DJ: DJ &lt;demo&gt;/)
  assert.match(html, /Отключить бота/)
  assert.match(html, /Now Playing в Discord/)
  assert.match(html, /Создать Discord Jam/)
  v.eval('dc.session.permissions={owner:false,control:false}')
  html = v.eval('discordMenuHtml()')
  assert.match(html, /Покинуть Discord Jam/)
  assert.doesNotMatch(html, /Отключить бота|Now Playing в Discord|Создать Discord Jam/)
})

test('actual player HTML and mobile CSS retain labelled Discord device entry point', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../web/discord-connect.css', import.meta.url), 'utf8')
  assert.match(html, /id="discordDeviceBtn"[^>]+onclick="openDiscordConnect\(\)"[^>]+aria-label="Устройство воспроизведения"/)
  assert.match(html, /id="discordMobileBtn"[^>]+onclick="openDiscordConnect\(\)"[^>]+aria-label="Устройство воспроизведения"/)
  assert.ok(html.indexOf('discord-connect.js') < html.indexOf('<script src="app.js"'))
  assert.match(css, /@media[^\{]+max-width:820px/)
  assert.match(css, /#discordMobileBtn:not\(\[hidden\]\)\{[^}]*display:grid/)
})

test('configured but unreachable Discord remains discoverable with a retry action, never a false disabled state',()=>{
  const v=view()
  v.eval('dc.configured=true;dc.enabled=false;dc.statusUnavailable=true')
  const html=v.eval('discordMenuHtml()')
  assert.match(html,/Это устройство/)
  assert.match(html,/Сохранённое устройство/)
  assert.match(html,/Повторить подключение/)
  assert.doesNotMatch(html,/не настроен|onclick="discordLink\(\)"/)
  assert.match(v.eval('discordSettingsPane()'),/Повторить подключение/)
})

test('SoundCloud library provenance is labelled local, not a direct catalogue stream',()=>{
 const v=view()
 v.context.fixture=[{key:'sc:/artist/approved',name:'<Approved>',artist:'Original artist',d:20},{key:'owned:fixture',name:'Local recording',artist:'Fixture',d:20}]
 v.eval('dc.library=fixture')
 const html=v.eval('discordLibraryHtml()')
 assert.match(html,/&lt;Approved&gt; · Original artist · SoundCloud \(серверная запись\)/)
 assert.doesNotMatch(html,/<Approved>/)
 assert.equal((html.match(/SoundCloud \(серверная запись\)/g)||[]).length,1)
})
