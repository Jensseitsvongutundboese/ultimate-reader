// Einstiegspunkt: Bibliothek, Reader, Drag & Drop, Routing, Service Worker, Sync.
import { db, getSetting, setSetting } from './db.js'
import { $, toast, dialog, esc, fmtDuration, fmtSize, cssColor, initSheetDrag } from './ui.js'
import { initLibrary, renderLibrary, importFiles, importSample, getBooks } from './library.js'
import { initNav, setTab } from './nav.js'
import { initVocab } from './vocab.js'
import { initDiscover, openDiscover, closeDiscover, setDiscoverOpen } from './discover.js'
import { initReader, openBook, closeBook, isReading } from './reader.js'
import { openSyncDialog, syncNow, syncConfig } from './sync.js'

async function open(id, goTo) {
  history.replaceState(null, '', `#b-${id}`)
  await openBook(id, { onClose: onReaderClosed, goTo })
  autoSync()
}
async function onReaderClosed() {
  history.replaceState(null, '', location.pathname + location.search)
  await renderLibrary()
  renderGoal()
  autoSync()
}

async function autoSync() {
  const cfg = await syncConfig()
  if (cfg?.url && cfg.auto !== false && navigator.onLine) {
    const res = await syncNow({ quiet: true })
    if (res?.changed && !isReading()) renderLibrary()
  }
}

/* ---------- Designs ---------- */
export const SKINS = {
  klar: { label: 'Klar', desc: 'Hell und ruhig: große Cover, viel Weißraum (Standard)', bg: '#ffffff', c: ['#111114', '#d9600f', '#f2f2f4'] },
  leinen: { label: 'Leinen', desc: 'Ruhiges Flaschengrün mit Goldband', bg: '#f5f4f0', c: ['#1f5c50', '#2f6f8f', '#e3a338'] },
  zeitung: { label: 'Zeitung', desc: 'Schwarz-Weiß, Signalrot, harte Kanten', bg: '#ffffff', c: ['#0d0d0d', '#e4002b', '#0d0d0d'] },
  holzregal: { label: 'Holzregal', desc: 'Bücher stehen auf Nussbaum-Brettern', bg: '#3a2416', c: ['#c8913a', '#8e5a2e', '#f6e9d4'] },
  mitternacht: { label: 'Mitternacht', desc: 'Polarlicht, Glas und leuchtende Cover', bg: '#070b1a', c: ['#5ef2c2', '#7a7cff', '#3b1d6b'] },
  bonbon: { label: 'Bonbon', desc: 'Pastell, rund und verspielt', bg: '#fff1e8', c: ['#ff4f8b', '#7c5cff', '#2bb8a3'] },
  einbit: { label: '1-Bit', desc: 'Nur Schwarz und Weiß. Jeder Grauton ist ein Punktraster.', bg: '#ffffff',
    c: ['repeating-conic-gradient(#000 0 25%, #fff 0 50%) 0 0/2px 2px', 'conic-gradient(#000 0 25%, #fff 0) 0 0/2px 2px', '#000'], border: true },
}
function applySkin(name) {
  if (!SKINS[name]) name = 'klar'
  if (name === 'leinen') delete document.documentElement.dataset.skin
  else document.documentElement.dataset.skin = name
  try { localStorage.setItem('skin', name) } catch {}
  setSetting('skin', name)
  if (!isReading()) renderLibrary()
  if (!isReading()) document.querySelector('meta[name=theme-color]').content = cssColor()
}
const currentSkin = () => document.documentElement.dataset.skin || 'leinen'
const skinPicker = () => `<div class="skins">${Object.entries(SKINS).map(([k, sk]) => `
  <button type="button" class="skin-card" data-skin="${k}" aria-pressed="${currentSkin() === k}">
    <span class="pv" style="background:${sk.bg}${sk.border ? ';outline:2px solid #000;outline-offset:-2px' : ''}">${sk.c.map((c, i) => `<i style="background:${c};height:${[44, 34, 50][i]}px${sk.border ? ';outline:1px solid #000' : ''}"></i>`).join('')}</span>
    ${sk.label}<small>${sk.desc}</small></button>`).join('')}</div>`

/* ---------- Lese-Kalender ---------- */
function heatmap(sessions) {
  const perDay = new Map()
  for (const x of sessions) { const k = new Date(x.start).toDateString(); perDay.set(k, (perDay.get(k) || 0) + x.seconds) }
  const start = new Date(); start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - 7 * 17)
  let cells = ''
  for (let d = new Date(start); d <= new Date(); d.setDate(d.getDate() + 1)) {
    const m = (perDay.get(d.toDateString()) || 0) / 60
    const l = m === 0 ? 0 : m < 10 ? 1 : m < 30 ? 2 : m < 60 ? 3 : 4
    cells += `<i data-l="${l}" title="${d.toLocaleDateString('de-DE')}: ${Math.round(m)} Min."></i>`
  }
  return `<div class="heat" aria-label="Lesezeit der letzten 18 Wochen">${cells}</div>`
}

/* ---------- Tagesziel ---------- */
async function todaySeconds() {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  return (await db.all('sessions')).filter(s => s.start >= start.getTime()).reduce((a, s) => a + s.seconds, 0)
}
async function renderGoal() {
  const goal = await getSetting('goal', 20)
  const min = Math.floor((await todaySeconds()) / 60)
  $('#goal-txt').textContent = `${min}/${goal} Min.`
  $('#goal-arc').style.strokeDashoffset = 94.25 * (1 - Math.min(1, min / goal))
  const gc = $('#home-goal')
  gc.hidden = !(await db.all('books')).some(b => !b.deleted)
  gc.innerHTML = `<svg viewBox="0 0 36 36" class="ring"><circle cx="18" cy="18" r="15" class="bg"/><circle cx="18" cy="18" r="15" class="fg" style="stroke-dashoffset:${94.25 * (1 - Math.min(1, min / goal))}"/></svg>
    <div><small>Tagesziel</small><strong>${min >= goal ? 'Geschafft!' : `Noch ${goal - min} Min. heute`}</strong><span>${min} von ${goal} Minuten gelesen</span></div>`
  $('#lib-goal').title = min >= goal ? 'Tagesziel erreicht!' : `Tagesziel: noch ${goal - min} Min.`
}

/* ---------- Statistik & Einstellungen ---------- */
async function openAppSettings() {
  const books = await getBooks()
  const sessions = await db.all('sessions')
  const total = books.reduce((s, b) => s + (b.readingSeconds || 0), 0)
  const finished = books.filter(b => b.finished || b.fraction >= 0.995).length
  const annotations = (await db.all('annotations')).filter(a => !a.deleted)
  const days = new Set(sessions.map(s => new Date(s.start).toDateString()))
  let streak = 0
  for (let d = new Date(); days.has(d.toDateString()); d.setDate(d.getDate() - 1)) streak++
  const week = sessions.filter(s => s.start > Date.now() - 7 * 864e5).reduce((s, x) => s + x.seconds, 0)
  let storage = ''
  try { const e = await navigator.storage.estimate(); storage = `${fmtSize(e.usage)} belegt` } catch {}
  const persistent = await db.isPersistent()
  const goalNow = await getSetting('goal', 20)
  const { action, data } = await dialog(`
    <div class="set-tabs" role="tablist">
      <button type="button" role="tab" data-st="design" aria-selected="true">Design</button>
      <button type="button" role="tab" data-st="read" aria-selected="false">Lesen</button>
      <button type="button" role="tab" data-st="stats" aria-selected="false">Statistik</button>
      <button type="button" role="tab" data-st="data" aria-selected="false">Daten &amp; Sync</button>
    </div>
    <section data-sp="design">
      <p class="set-lead">Das Design färbt Bibliothek und Leisten. Im Reader passt sich das Lese-Thema „Automatisch“ daran an.</p>
      ${skinPicker()}
    </section>
    <section data-sp="read" hidden>
      <h3>Tagesziel</h3>
      <p class="set-lead">Der Ring oben in der Bibliothek zeigt, wie viele Minuten du heute schon gelesen hast.</p>
      <label>Minuten pro Tag <input type="text" inputmode="numeric" name="goal" value="${goalNow}"></label>
      <h3>Im Buch</h3>
      <p class="set-lead">Schrift, Größe und Lese-Thema stellst du im geöffneten Buch über „Aa“ ein. Tippe dort auf „⋯“ für Vorlesen, Fokus-Lesen, Auto-Blättern und die KI-Lesehilfe.</p>
    </section>
    <section data-sp="stats" hidden>
      <div class="stat-grid">
        <div class="stat"><b>${books.length}</b><span>Bücher</span></div>
        <div class="stat"><b>${finished}</b><span>gelesen</span></div>
        <div class="stat"><b>${esc(fmtDuration(total))}</b><span>Lesezeit gesamt</span></div>
        <div class="stat"><b>${esc(fmtDuration(week))}</b><span>letzte 7 Tage</span></div>
        <div class="stat"><b>${streak}</b><span>Tage in Folge</span></div>
        <div class="stat"><b>${annotations.length}</b><span>Notizen &amp; Markierungen</span></div>
      </div>
      <p style="font-size:13px;margin-top:4px">Lese-Kalender, letzte 18 Wochen</p>
      ${heatmap(sessions)}
    </section>
    <section data-sp="data" hidden>
      <p class="set-lead">${persistent ? `Alle Daten liegen offline auf diesem Gerät${storage ? ` (${storage})` : ''}.` : 'Achtung: Dieser Browser erlaubt hier keinen dauerhaften Speicher. Öffne die App direkt oder installiere sie.'}</p>
      <div class="set-actions">
        <button class="btn outline" value="sync">Sicherung &amp; Synchronisierung …</button>
        <button class="btn outline" value="persist">Speicher dauerhaft sichern</button>
      </div>
      <p class="set-lead">Tipp: Über „Zum Startbildschirm hinzufügen“ bzw. „App installieren“ im Browser-Menü wird Lesezeichen zur App auf Handy, Tablet und Computer.</p>
    </section>
    <div class="acts"><button class="btn primary" value="ok">Fertig</button></div>`, { onOpen: dlg => {
      dlg.querySelector('.skins').addEventListener('click', e => {
        const b = e.target.closest('[data-skin]')
        if (!b) return
        applySkin(b.dataset.skin)
        for (const x of dlg.querySelectorAll('.skin-card')) x.setAttribute('aria-pressed', x === b)
      })
      dlg.querySelector('.set-tabs').addEventListener('click', e => {
        const t = e.target.closest('[data-st]')
        if (!t) return
        for (const b of dlg.querySelectorAll('[data-st]')) b.setAttribute('aria-selected', b === t)
        for (const sec of dlg.querySelectorAll('[data-sp]')) sec.hidden = sec.dataset.sp !== t.dataset.st
      })
    } })
  const g = parseInt(data?.goal, 10)
  if (g > 0 && g < 1440) { await setSetting('goal', g); renderGoal() }
  if (action === 'sync') return openSyncDialog(renderLibrary)
  if (action === 'persist') {
    const ok = await navigator.storage?.persist?.()
    toast(ok ? 'Speicher ist jetzt geschützt' : 'Der Browser hat die Anfrage abgelehnt')
  }
}

/* ---------- Drag & Drop ---------- */
function initDrop() {
  let depth = 0
  const drop = $('#drop')
  addEventListener('dragenter', e => { if (isReading() || !e.dataTransfer?.types.includes('Files')) return; depth++; drop.hidden = false })
  addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; drop.hidden = true } })
  addEventListener('dragover', e => e.preventDefault())
  addEventListener('drop', async e => {
    e.preventDefault()
    depth = 0; drop.hidden = true
    if (isReading()) return
    const files = [...(e.dataTransfer?.files ?? [])]
    if (files.length) await importFiles(files)
  })
}

/* ---------- Start ---------- */
async function main() {
  initSheetDrag()
  initNav({ openDiscover: () => openDiscover(), closeDiscover, render: renderLibrary })
  initLibrary({ open, openDiscoverTab: () => setTab('discover') })
  initVocab()
  initReader()
  initDrop()
  initDiscover()
  setDiscoverOpen(open)
  $('#lib-add').onclick = () => $('#file-input').click()
  $('#file-input').onchange = async e => {
    const { added, lastId } = await importFiles(e.target.files)
    e.target.value = ''
    if (added === 1 && e.target.files?.length <= 1 && lastId) open(lastId)
  }
  $('#empty').addEventListener('click', async e => {
    const act = e.target.closest('[data-act]')?.dataset.act
    if (act === 'add') $('#file-input').click()
    if (act === 'discover') setTab('discover')
    if (act === 'sample') { const { lastId } = await importSample(); if (lastId) open(lastId) }
  })
  $('#lib-sync').onclick = () => openSyncDialog(renderLibrary)
  $('#lib-settings').onclick = openAppSettings
  $('#lib-goal').onclick = openAppSettings
  $('#home-goal').onclick = openAppSettings
  $('#home-goal').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') openAppSettings() }

  // Dateien über "Öffnen mit" (installierte PWA, File Handling API)
  if ('launchQueue' in window) {
    launchQueue.setConsumer(async params => {
      const files = await Promise.all((params.files ?? []).map(h => h.getFile()))
      if (files.length) { const { lastId } = await importFiles(files); if (lastId) open(lastId) }
    })
  }

  const skin = await getSetting('skin', null)
  if (skin && skin !== currentSkin()) applySkin(skin)
  await renderLibrary()
  renderGoal()
  const m = location.hash.match(/^#b-([\w-]+)$/)
  if (m && await db.get('books', m[1])) open(m[1])
  autoSync()
  addEventListener('online', autoSync)

  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
    const sw = navigator.serviceWorker
    if (sw) {
      // Neue Version übernimmt: einmal neu laden, damit Änderungen sofort sichtbar sind.
      const hadController = !!sw.controller
      let reloaded = false
      sw.addEventListener('controllerchange', () => { if (hadController && !reloaded && !document.querySelector('#reader:not([hidden])')) { reloaded = true; location.reload() } })
      sw.register('sw.js').then(r => r.update?.()).catch(() => {})
    }
  }
}

main().catch(e => { console.error(e); toast(`Fehler beim Start: ${e.message}`, 8000) })
