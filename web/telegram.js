window.telegramUser = null

function isTelegramApp() {
  try {
    if (window.Telegram?.WebApp?.initData) return true
    return new URLSearchParams(location.search).get('tg') === '1'
  } catch {
    return false
  }
}

function isWebMode() {
  return document.documentElement.hasAttribute('data-web') || isTelegramApp()
}

function tgHaptic(kind = 'light') {
  try {
    const h = window.Telegram?.WebApp?.HapticFeedback
    if (!h) return
    if (kind === 'selection') h.selectionChanged()
    else if (kind === 'success' || kind === 'warning' || kind === 'error') h.notificationOccurred(kind)
    else h.impactOccurred(kind)
  } catch {}
}

function syncTelegramInsets() {
  try {
    const tg = window.Telegram?.WebApp
    if (!tg) return
    const top = Math.max(tg.safeAreaInset?.top || 0, tg.contentSafeAreaInset?.top || 0)
    const bottom = Math.max(tg.safeAreaInset?.bottom || 0, tg.contentSafeAreaInset?.bottom || 0)
    document.body.style.setProperty('--tg-safe-top', top + 'px')
    document.body.style.setProperty('--tg-safe-bottom', bottom + 'px')
  } catch {}
}

function syncTelegramBackButton() {
  try {
    const bb = window.Telegram?.WebApp?.BackButton
    if (!bb || !isTelegramApp()) return
    const show = (typeof queueDrawerOpen!=='undefined' && queueDrawerOpen) || (typeof pop !== 'undefined' && pop.open) ||
      (typeof results !== 'undefined' && !results.hidden) ||
      (typeof page !== 'undefined' && page !== 'home')
    if (show) bb.show()
    else bb.hide()
  } catch {}
}

function handleTelegramStartParam(raw) {
  const param = String(raw || '').trim()
  const m = param.match(/^party_([A-Za-z0-9]{6})$/)
  if (m && typeof joinParty === 'function') {
    setTimeout(() => joinParty(m[1].toUpperCase()), 900)
  }
}

async function initTelegramApp() {
  // Existing Telegram launchers may still use / with signed data in the fragment.
  if(isWebMode()&&!window.Telegram?.WebApp&&new URLSearchParams(location.hash.slice(1)).has('tgWebAppData')){
    await new Promise(done=>{
      const sdk=document.createElement('script')
      sdk.onload=sdk.onerror=done
      sdk.src='https://telegram.org/js/telegram-web-app.js'
      document.head.append(sdk)
    })
  }
  if (!isTelegramApp()) return
  document.body.classList.add('tma')
  const tg = window.Telegram?.WebApp
  if (tg) {
    try {
      tg.ready()
      tg.expand()
      if(tg.isVersionAtLeast?.("7.7"))tg.disableVerticalSwipes?.()
      tg.setHeaderColor?.('#070709')
      tg.setBackgroundColor?.('#070709')
      syncTelegramInsets()
      tg.onEvent?.('viewportChanged', syncTelegramInsets)
      tg.onEvent?.('safeAreaChanged', syncTelegramInsets)
      tg.onEvent?.('contentSafeAreaChanged', syncTelegramInsets)
      tg.BackButton?.onClick?.(() => {
        if (typeof pop !== 'undefined' && pop.open) pop.close()
        else if (typeof queueDrawerOpen!=='undefined' && queueDrawerOpen) toggleQueueDrawer(false)
        else if (typeof results !== 'undefined' && !results.hidden && typeof hideFinder === 'function') hideFinder()
        else if (typeof page !== 'undefined' && page === 'words' && typeof go === 'function') go(typeof previousPage === 'string' ? previousPage : 'home')
        else if (typeof page!=='undefined' && page==='friend') {profilePane='friends';go('profile')}
        else if (typeof navBack==='function' && navIndex>0) navBack()
        else if (typeof go === 'function') go('home')
        syncTelegramBackButton()
      })
    } catch {}
  }

  syncTelegramBackButton()
  document.getElementById('pop')?.addEventListener('close',syncTelegramBackButton)
  try {
    const startParam = tg?.initDataUnsafe?.start_param || new URLSearchParams(location.search).get('tgWebAppStartParam') || ''
    if (tg?.initData) {
      const r = await fetch('/api/telegram/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: tg.initData }),
      })
      const data = await r.json().catch(() => ({}))
      if (r.ok && data.user) {
        window.telegramUser = data.user
        const tgName = [data.user.first_name, data.user.last_name].filter(Boolean).join(' ').trim() || data.user.username
        if (tgName && typeof state === 'object' && (!state.user || state.user === 'Слушатель')) {
          state.user = tgName
          if (typeof save === 'function') save()
        }
        if (typeof renderAvatar === 'function') renderAvatar()
        if (typeof draw === 'function') draw()
        handleTelegramStartParam(data.startParam || startParam)
        return
      }
    }
    if (startParam) handleTelegramStartParam(startParam)
  } catch {}
}

window._pwaInstallPrompt = null
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    window._pwaInstallPrompt = e
  })
  window.addEventListener('load', () => {
    if ('serviceWorker' in navigator && isWebMode() && !isTelegramApp()) {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }
  })
}

function isStandalonePwa() {
  try {
    return Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true)
  } catch {
    return false
  }
}

async function openExternalPlayer() {
  const tg = window.Telegram?.WebApp
  const targetUrl = `${location.origin}/`
  if (isTelegramApp() && tg?.openLink) {
    try {
      tg.openLink(targetUrl)
      return
    } catch {}
  }
  if (window._pwaInstallPrompt) {
    try {
      const promptEvent = window._pwaInstallPrompt
      window._pwaInstallPrompt = null
      promptEvent.prompt()
      await promptEvent.userChoice
      if (typeof draw === 'function') draw()
      return
    } catch {}
  }
  if (typeof modal === 'function') {
    modal(
      'Установка на экран телефона',
      '<div class="editor">' +
        '<p><b>iPhone (Safari):</b> нажмите «Поделиться» → «На экран «Домой»» → «Добавить».</p>' +
        '<p><b>Android (Chrome):</b> откройте меню <b>⋮</b> → «Установить приложение» или «Добавить на главный экран».</p>' +
        '<p><small>Запустите трек в установленном плеере и сверните его. При полном закрытии звук остановится. Встроенные плееры и аудиоэффекты могут ограничивать фоновую работу.</small></p>' +
        '<button type="button" class="cta" onclick="pop.close()">Понятно</button>' +
      '</div>'
    )
  } else {
    window.open(targetUrl, '_blank', 'noopener,noreferrer')
  }
}

async function sendTrackToTelegram(trackIdx) {
  const idx = typeof trackIdx === 'number' ? trackIdx : (typeof id === 'number' ? id : -1)
  const t = typeof tracks !== 'undefined' && idx >= 0 ? tracks[idx] : null
  if (!t || !t.name) {
    if (typeof notice === 'function') notice('Сначала выберите трек')
    return
  }
  const ver = typeof resolved === 'function' ? (resolved(idx) || t) : t
  const payload = {
    name: t.name,
    artist: t.artist || '',
    d: Math.round(Number(ver?.d || t.d) || 0),
    source: ver?.source || t.source || '',
    ref: ver?.ref || t.ref || '',
    clip: ver?.clip || t.clip || '',
    link: ver?.link || t.link || '',
  }
  if (typeof notice === 'function') notice('Отправляем трек в чат Telegram…')
  try {
    const r = await fetch('/api/telegram/send-audio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok || data.error) throw Error(data.error || 'Не удалось отправить трек')
    tgHaptic('success')
    if (typeof notice === 'function') notice(data.message || 'Трек отправлен в чат с ботом')
  } catch (e) {
    tgHaptic('error')
    if (typeof notice === 'function') notice(e.message || 'Не удалось отправить трек в Telegram')
  }
}
