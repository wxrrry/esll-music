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
