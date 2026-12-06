// Gemeinsame UI-Helfer: Escaping, Toast, Dialoge, Menüs, Panel, Formatierung.

export const $ = (sel, root = document) => root.querySelector(sel)
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

export const fmtPct = f => `${Math.round((f || 0) * 100)} %`
export const fmtDate = ts => ts ? new Date(ts).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' }) : ''
export const fmtDuration = sec => {
  sec = Math.round(sec || 0)
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60)
  return h ? `${h} Std. ${m} Min.` : `${m} Min.`
}
export const fmtSize = b => b > 1e6 ? `${(b / 1e6).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`
export const uid = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)

let toastTimer
export function toast(msg, ms = 2800) {
  const t = $('#toast')
  t.textContent = msg
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (t.hidden = true), ms)
}

// Dialog: html ist vertrauenswürdiges Markup der App; Nutzerdaten vorher esc()-en.
export function dialog(html, { onOpen, cls = '' } = {}) {
  const dlg = $('#dlg')
  dlg.className = `dlg ${cls}`.trim()
  dlg.style.transform = ''
  dlg.innerHTML = `<div class="grab"></div><form method="dialog">${html}</form>`
  return new Promise(resolve => {
    const form = dlg.querySelector('form')
    form.addEventListener('submit', e => {
      e.preventDefault()
      const value = e.submitter?.value ?? 'ok'
      const data = Object.fromEntries(new FormData(form))
      dlg.close()
      resolve({ action: value, data })
    })
    dlg.addEventListener('close', () => { globalThis.__dlgClosedAt = Date.now(); resolve({ action: 'cancel', data: {} }) }, { once: true })
    dlg.showModal()
    onOpen?.(dlg)
  })
}

export async function confirmDialog(title, text, okLabel = 'OK', danger = false) {
  const { action } = await dialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p>
    <div class="acts"><button class="btn ghost" value="cancel">Abbrechen</button>
    <button class="btn ${danger ? 'primary danger-bg' : 'primary'}" value="ok" ${danger ? 'style="background:var(--danger)"' : ''}>${esc(okLabel)}</button></div>`)
  return action === 'ok'
}

export function menu(x, y, items, { header } = {}) {
  closeMenu()
  const m = document.createElement('div')
  m.className = 'menu'
  m.id = 'ctx-menu'
  if (header) {
    const h = document.createElement('div')
    h.className = 'menu-head'
    h.innerHTML = `${header.cover ? `<img src="${header.cover}" alt="">` : `<i style="--c1:${coverColors(header.title)[0]};--c2:${coverColors(header.title)[1]}"></i>`}<div><strong>${esc(header.title)}</strong><small>${esc(header.sub || '')}</small></div>`
    m.append(h)
  }
  for (const it of items) {
    const b = document.createElement('button')
    b.textContent = it.label
    if (it.danger) b.className = 'danger'
    b.addEventListener('click', () => { closeMenu(); it.action() })
    m.append(b)
  }
  document.body.append(m)
  const r = m.getBoundingClientRect()
  m.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`
  m.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`
  setTimeout(() => document.addEventListener('pointerdown', onDocDown), 0)
  m.querySelector('button')?.focus()
}
function onDocDown(e) { if (!e.target.closest('#ctx-menu')) closeMenu() }
export function closeMenu() {
  document.getElementById('ctx-menu')?.remove()
  document.removeEventListener('pointerdown', onDocDown)
}

// Seitenpanel mit Tabs. tabs: [{id, label, render(body)}]
let panelOnClose
export function openPanel(tabs, { side = 'left', active, onClose } = {}) {
  const panel = $('#panel'), scrim = $('#scrim')
  panel.classList.toggle('right', side === 'right')
  const tabsEl = $('#panel-tabs')
  tabsEl.innerHTML = ''
  const body = $('#panel-body')
  const select = id => {
    for (const b of tabsEl.children) b.setAttribute('aria-selected', b.dataset.id === id)
    body.innerHTML = ''
    body.scrollTop = 0
    tabs.find(t => t.id === id)?.render(body)
  }
  for (const t of tabs) {
    const b = document.createElement('button')
    b.role = 'tab'
    b.dataset.id = t.id
    b.textContent = t.label
    b.addEventListener('click', () => select(t.id))
    tabsEl.append(b)
  }
  panel.hidden = false
  scrim.hidden = false
  panelOnClose = onClose
  select(active ?? tabs[0].id)
  return { select, body }
}
export function closePanel() {
  $('#panel').hidden = true
  $('#scrim').hidden = true
  panelOnClose?.()
  panelOnClose = null
}
export const panelOpen = () => !$('#panel').hidden
document.addEventListener('click', e => {
  if (e.target.closest('#scrim') || e.target.closest('#panel [data-close]')) closePanel()
})

// Deterministische Coverfarben für Bücher ohne Cover
const PALETTES = [['#2c5d4a'], ['#2d5575'], ['#7d3a2c'], ['#45446f'], ['#6e5c2c'], ['#3f6a46'], ['#74304f'], ['#8a5a2b'], ['#2b2b30'], ['#a8432f'], ['#3a6b6e'], ['#5b4a78'],
  ['#1f4e5f'], ['#6b2d3a'], ['#4d5d2a'], ['#8b6f3d'], ['#334a7a'], ['#5c3d2e'], ['#2f6b5f'], ['#7a4f6d'], ['#3d3d52'], ['#9a5b3c'], ['#285b3b'], ['#59314a']]
// FNV-1a: gleichmäßig verteilt, damit Nachbarn sich unterscheiden
export const hashStr = str => { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return h }
export function coverColors(str) {
  const h = hashStr(str)
  const c = PALETTES[h % PALETTES.length][0]
  return [c, c]
}

export function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.append(a)
  a.click()
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1000)
}

// Löst eine CSS-Farbe (z. B. var(--bg) mit light-dark()) in einen echten Farbwert auf.
export function cssColor(value = 'var(--bg)') {
  const el = document.createElement('i')
  el.style.cssText = `position:absolute;visibility:hidden;color:${value}`
  document.body.append(el)
  const c = getComputedStyle(el).color
  el.remove()
  return c
}

// Technische Fehler in verständliche Sätze übersetzen
export function friendlyError(e) {
  const m = String(e?.message ?? e ?? '')
  if (!navigator.onLine) return 'Du bist offline.'
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(m)) return 'Der Server antwortet nicht oder erlaubt keinen Zugriff aus dem Browser.'
  const code = Number(e?.status ?? m.match(/HTTP (\d{3})/)?.[1])
  if (code === 401 || code === 403) return 'Die Anmeldung wurde abgelehnt. Prüf Benutzername und Passwort.'
  if (code === 404) return 'Die Adresse wurde nicht gefunden.'
  if (code === 429) return 'Zu viele Anfragen. Versuch es gleich noch einmal.'
  if (code >= 500) return 'Der Server hat gerade ein Problem. Versuch es später noch einmal.'
  return m || 'Unbekannter Fehler.'
}

// Sheets auf dem Handy lassen sich nach unten wegwischen
function dragToClose(el, handle, onClose) {
  let y0 = null, dy = 0
  el.addEventListener('pointerdown', e => {
    if (!e.target.closest(handle) || e.target.closest('button, a, input, select')) return
    y0 = e.clientY; dy = 0
    e.target.setPointerCapture?.(e.pointerId)
  })
  el.addEventListener('pointermove', e => {
    if (y0 == null) return
    dy = Math.max(0, e.clientY - y0)
    el.style.transition = 'none'
    el.style.transform = `translateY(${dy}px)`
  })
  const end = () => {
    if (y0 == null) return
    y0 = null
    el.style.transition = 'transform .22s ease-out'
    if (dy > 100) { el.style.transform = 'translateY(100%)'; setTimeout(() => { onClose(); el.style.transform = ''; el.style.transition = '' }, 200) }
    else { el.style.transform = ''; setTimeout(() => (el.style.transition = ''), 240) }
  }
  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)
}
export function initSheetDrag() {
  const dlg = $('#dlg')
  dragToClose(dlg, '.grab', () => dlg.close())
  dragToClose($('#panel'), '.panel-head', closePanel)
}
