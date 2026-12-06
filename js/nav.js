// Hauptnavigation: Jetzt lesen · Bibliothek · Entdecken · Suche
// Unten als Tab-Leiste (Handy), links als Seitenleiste (Desktop).
import { $ } from './ui.js'

export const TITLES = { home: 'Jetzt lesen', library: 'Bibliothek', discover: 'Entdecken', search: 'Suche' }
const hooks = {}
let prevTab = 'home'

export const currentTab = () => $('#library').dataset.tab

// Nur Anzeige umschalten (ohne Haken auszulösen)
export function markTab(t) {
  const lib = $('#library')
  if (lib.dataset.tab !== 'discover') prevTab = lib.dataset.tab
  lib.dataset.tab = t
  for (const b of document.querySelectorAll('#tabbar .tab')) {
    if (b.dataset.tab === t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current')
  }
  $('#lt-large').textContent = $('#lt-small').textContent = TITLES[t]
  if (t !== 'discover') { try { localStorage.setItem('tab', t) } catch {} }
}
export const previousTab = () => prevTab

export function setTab(t, { scroll = true } = {}) {
  if (!TITLES[t]) t = 'home'
  const was = currentTab()
  if (was === t) { if (scroll) scrollTo({ top: 0, behavior: 'smooth' }); return }
  markTab(t)
  if (t === 'discover') hooks.openDiscover?.()
  else if (was === 'discover') hooks.closeDiscover?.()
  hooks.render?.()
  if (scroll) scrollTo({ top: 0 })
  if (t === 'search') setTimeout(() => $('#lib-search').focus({ preventScroll: true }), 50)
}

export function initNav(h) {
  Object.assign(hooks, h)
  $('#tabbar').addEventListener('click', e => {
    const b = e.target.closest('.tab')
    if (b) setTab(b.dataset.tab)
  })
  // Große Überschrift schrumpft beim Scrollen in die Leiste
  const lib = $('#library')
  let ticking = false
  addEventListener('scroll', () => {
    if (ticking) return
    ticking = true
    requestAnimationFrame(() => { lib.classList.toggle('scrolled', scrollY > 44); ticking = false })
  }, { passive: true })
  let t = 'home'
  try { t = localStorage.getItem('tab') || 'home' } catch {}
  markTab(TITLES[t] && t !== 'discover' ? t : 'home')
}
