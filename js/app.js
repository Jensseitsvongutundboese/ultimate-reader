// Einstiegspunkt: Bibliothek, Reader, Drag & Drop, Routing, Service Worker, Sync.
import { db, getSetting, setSetting } from './db.js'
import { $, toast, dialog, esc, fmtDuration, fmtSize } from './ui.js'
import { initLibrary, renderLibrary, importFiles, importSample, getBooks } from './library.js'
import { initReader, openBook, closeBook, isReading } from './reader.js'
import { openSyncDialog, syncNow, syncConfig } from './sync.js'

async function open(id) {
  history.replaceState(null, '', `#b-${id}`)
  await openBook(id, { onClose: onReaderClosed })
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
  const { action, data } = await dialog(`
    <h2>Statistik & Einstellungen</h2>
    <div class="stat-grid">
      <div class="stat"><b>${books.length}</b><span>Bücher</span></div>
      <div class="stat"><b>${finished}</b><span>gelesen</span></div>
      <div class="stat"><b>${esc(fmtDuration(total))}</b><span>Lesezeit gesamt</span></div>
      <div class="stat"><b>${esc(fmtDuration(week))}</b><span>letzte 7 Tage</span></div>
      <div class="stat"><b>${streak}</b><span>Tage in Folge</span></div>
      <div class="stat"><b>${annotations.length}</b><span>Notizen & Markierungen</span></div>
    </div>
    <p>${persistent ? `Alle Daten liegen offline auf diesem Gerät${storage ? ` (${storage})` : ''}.` : 'Achtung: Dieser Browser erlaubt hier keinen dauerhaften Speicher. Bücher gehen beim Schließen verloren. Öffne die App direkt oder installiere sie.'}</p>
    <p style="font-size:14px">Tipp: Über das Browser-Menü „Zum Startbildschirm hinzufügen“ bzw. „App installieren“ wird Lesezeichen zur App auf Handy, Tablet und Computer.</p>
    <label>Tagesziel in Minuten <input type="text" inputmode="numeric" name="goal" value="${await getSetting('goal', 20)}"></label>
    <div class="acts">
      <button class="btn outline" value="persist">Speicher dauerhaft sichern</button>
      <button class="btn primary" value="ok">Schließen</button>
    </div>`)
  const g = parseInt(data?.goal, 10)
  if (g > 0 && g < 1440) { await setSetting('goal', g); renderGoal() }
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
  initLibrary({ open })
  initReader()
  initDrop()
  $('#lib-add').onclick = () => $('#file-input').click()
  $('#file-input').onchange = async e => {
    const { added, lastId } = await importFiles(e.target.files)
    e.target.value = ''
    if (added === 1 && e.target.files?.length <= 1 && lastId) open(lastId)
  }
  $('#empty').addEventListener('click', async e => {
    const act = e.target.closest('[data-act]')?.dataset.act
    if (act === 'add') $('#file-input').click()
    if (act === 'sample') { const { lastId } = await importSample(); if (lastId) open(lastId) }
  })
  $('#lib-sync').onclick = () => openSyncDialog(renderLibrary)
  $('#lib-settings').onclick = openAppSettings
  $('#lib-goal').onclick = openAppSettings

  // Dateien über "Öffnen mit" (installierte PWA, File Handling API)
  if ('launchQueue' in window) {
    launchQueue.setConsumer(async params => {
      const files = await Promise.all((params.files ?? []).map(h => h.getFile()))
      if (files.length) { const { lastId } = await importFiles(files); if (lastId) open(lastId) }
    })
  }

  await renderLibrary()
  renderGoal()
  const m = location.hash.match(/^#b-([\w-]+)$/)
  if (m && await db.get('books', m[1])) open(m[1])
  autoSync()
  addEventListener('online', autoSync)

  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
    navigator.serviceWorker?.register('sw.js').catch(() => {})
  }
}

main().catch(e => { console.error(e); toast(`Fehler beim Start: ${e.message}`, 8000) })
