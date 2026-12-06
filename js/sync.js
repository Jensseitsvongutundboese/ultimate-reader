// Synchronisierung: Zusammenführen (Last-Writer-Wins pro Datensatz),
// Sicherungsdatei Export/Import und WebDAV (Nextcloud, ownCloud, eigener Server …).
import { db, getSetting, setSetting } from './db.js'
import { esc, dialog, toast, download, fmtDate, uid, friendlyError } from './ui.js'

const PROGRESS_KEYS = ['fraction', 'cfi', 'lastOpenedAt', 'finished']
const LOCAL_ONLY = ['cover', 'hasFile']

// Markiert einen Datensatz als geändert.
export function touch(rec, { progress = false } = {}) {
  const now = Date.now()
  if (progress) rec.progressAt = now
  else rec.updatedAt = now
  return rec
}

export async function deviceId() {
  let id = await getSetting('deviceId')
  if (!id) { id = uid(); await setSetting('deviceId', id) }
  return id
}

const strip = b => Object.fromEntries(Object.entries(b).filter(([k]) => !LOCAL_ONLY.includes(k)))

export async function snapshot() {
  const books = (await db.all('books')).map(strip)
  const annotations = await db.all('annotations')
  const vocab = (await getSetting('vocab', [])) ?? []
  return { app: 'lesezeichen', version: 1, deviceId: await deviceId(), exportedAt: Date.now(), books, annotations, vocab }
}

function mergeBook(local, remote) {
  if (!local) return { ...remote, cover: null, hasFile: false }
  const out = { ...local }
  if ((remote.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
    for (const [k, v] of Object.entries(remote)) if (!PROGRESS_KEYS.includes(k) && !LOCAL_ONLY.includes(k)) out[k] = v
  }
  if ((remote.progressAt ?? 0) > (local.progressAt ?? 0)) {
    for (const k of PROGRESS_KEYS) out[k] = remote[k]
    out.progressAt = remote.progressAt
  }
  out.readingSeconds = Math.max(local.readingSeconds ?? 0, remote.readingSeconds ?? 0)
  return out
}

// Führt einen entfernten Stand in die lokale DB ein. Gibt Statistik zurück.
export async function mergeSnapshot(snap) {
  if (snap?.app !== 'lesezeichen') throw new Error('Keine gültige Lesezeichen-Sicherung')
  let changed = 0
  for (const rb of snap.books ?? []) {
    const lb = await db.get('books', rb.id)
    const merged = mergeBook(lb, rb)
    if (JSON.stringify(strip(merged)) !== JSON.stringify(lb ? strip(lb) : null)) {
      if (merged.deleted && lb?.hasFile) { await db.del('files', rb.id); merged.hasFile = false; merged.cover = null }
      await db.put('books', merged); changed++
    }
  }
  for (const ra of snap.annotations ?? []) {
    const la = await db.get('annotations', ra.id)
    if (!la || (ra.updatedAt ?? 0) > (la.updatedAt ?? 0)) { await db.put('annotations', ra); changed++ }
  }
  if (snap.vocab) changed += await (await import('./vocab.js')).mergeVocab(snap.vocab)
  return changed
}

/* ---------- Sicherungsdatei ---------- */
export async function exportBackup() {
  const snap = await snapshot()
  download(new Blob([JSON.stringify(snap)], { type: 'application/json' }), `lesezeichen-sicherung-${new Date().toLocaleDateString('sv')}.json`)
  return snap
}

export async function importBackup(file) {
  const snap = JSON.parse(await file.text())
  return mergeSnapshot(snap)
}

/* ---------- WebDAV ---------- */
const extOf = b => (b.fileName?.split('.').pop() || b.format || 'bin').toLowerCase()

class WebDAV {
  constructor({ url, user, pass }) {
    this.base = url.replace(/\/+$/, '') + '/lesezeichen'
    this.auth = user ? 'Basic ' + btoa(unescape(encodeURIComponent(`${user}:${pass}`))) : null
  }
  async req(method, path, body, headers = {}) {
    const res = await fetch(this.base + path, {
      method, body,
      headers: { ...(this.auth ? { Authorization: this.auth } : {}), ...headers },
    })
    return res
  }
  async ensureDirs() {
    for (const p of ['', '/books']) {
      try { await this.req('MKCOL', p + '/') } catch (e) { console.warn('MKCOL', e) }
    }
  }
  // PUT; legt bei fehlendem Ordner (404/409) die Ordner an und versucht es erneut.
  async put(path, body, type) {
    let r = await this.req('PUT', path, body, { 'Content-Type': type })
    if (r.status === 404 || r.status === 409) { await this.ensureDirs(); r = await this.req('PUT', path, body, { 'Content-Type': type }) }
    return r
  }
  async getJSON(path) {
    const r = await this.req('GET', path)
    if (r.status === 404) return null
    if (!r.ok) throw new Error(`Laden fehlgeschlagen (${r.status})`)
    return r.json()
  }
  async putJSON(path, obj) {
    const r = await this.put(path, JSON.stringify(obj), 'application/json')
    if (!r.ok) throw new Error(`Speichern fehlgeschlagen (${r.status})`)
  }
  async putBlob(path, blob) {
    const r = await this.put(path, blob, blob.type || 'application/octet-stream')
    if (!r.ok) throw new Error(`Upload fehlgeschlagen (${r.status})`)
  }
  async getBlob(path) {
    const r = await this.req('GET', path)
    if (!r.ok) throw new Error(`Download fehlgeschlagen (${r.status})`)
    return r.blob()
  }
}

export async function syncConfig() { return getSetting('sync', null) }

let syncing = false
export async function syncNow({ quiet = false } = {}) {
  const cfg = await syncConfig()
  if (!cfg?.url || syncing) return null
  syncing = true
  try {
    const dav = new WebDAV(cfg)
    const remote = await dav.getJSON('/state.json')
    let changed = 0
    if (remote) changed = await mergeSnapshot(remote)
    const snap = await snapshot()
    snap.files = remote?.files ?? {}
    if (cfg.files) {
      for (const b of await db.all('books')) {
        if (b.deleted || !b.hasFile || snap.files[b.id]) continue
        const blob = await db.get('files', b.id)
        if (!blob) continue
        if (!quiet) toast(`Lade „${b.title}“ hoch …`, 60000)
        await dav.putBlob(`/books/${b.id}.${extOf(b)}`, blob)
        snap.files[b.id] = `${b.id}.${extOf(b)}`
      }
    }
    await dav.putJSON('/state.json', snap)
    await setSetting('lastSync', Date.now())
    if (!quiet) toast(changed ? `Synchronisiert · ${changed} Änderungen übernommen` : 'Synchronisiert · alles aktuell')
    return { changed }
  } catch (e) {
    console.error(e)
    if (!quiet) toast(`Sync fehlgeschlagen: ${friendlyError(e)}`, 7000)
    return null
  } finally { syncing = false }
}

// Lädt eine Buchdatei aus der Cloud, wenn sie lokal fehlt.
export async function fetchRemoteFile(book) {
  const cfg = await syncConfig()
  if (!cfg?.url) throw new Error('Kein Sync-Speicher verbunden')
  const dav = new WebDAV(cfg)
  const remote = await dav.getJSON('/state.json')
  const name = remote?.files?.[book.id]
  if (!name) throw new Error('Datei liegt nicht in der Cloud. Lade sie auf dem anderen Gerät mit „Buchdateien hochladen“ hoch.')
  const blob = await dav.getBlob(`/books/${name}`)
  return new File([blob], book.fileName || name, { type: blob.type })
}

/* ---------- Dialog ---------- */
export async function openSyncDialog(onChange) {
  const cfg = (await syncConfig()) ?? {}
  const last = await getSetting('lastSync', 0)
  const { action, data } = await dialog(`
    <h2>Sicherung &amp; Synchronisierung</h2>
    <p>Fortschritt, Markierungen, Notizen, Lesezeichen und Vokabeln auf ein anderes Gerät bringen. Die neuere Änderung gewinnt, nichts wird doppelt angelegt.</p>
    <h3>Einfach: mit einer Datei</h3>
    <p class="set-lead">Speichere eine Sicherung, schick sie dir selbst (z. B. per Mail oder Cloud-Ordner) und importiere sie auf dem anderen Gerät.</p>
    <div class="set-actions">
      <button class="btn primary" value="export" formnovalidate>Sicherung speichern</button>
      <button class="btn outline" value="import" formnovalidate>Sicherung importieren</button>
    </div>
    <details class="adv" ${cfg.url ? 'open' : ''}>
      <summary>Automatisch: mit Nextcloud oder WebDAV</summary>
      <p class="set-lead">Für alle, die einen eigenen Cloud-Speicher haben. In Nextcloud findest du die Adresse unter „Dateien → Einstellungen → WebDAV“. Nimm am besten ein App-Passwort.</p>
      <label>Server-Adresse <input type="url" name="url" value="${esc(cfg.url ?? '')}" placeholder="https://cloud.example.de/remote.php/dav/files/NAME"></label>
      <label>Benutzer <input type="text" name="user" value="${esc(cfg.user ?? '')}" autocomplete="username"></label>
      <label>Passwort oder App-Passwort <input type="password" name="pass" value="${esc(cfg.pass ?? '')}" autocomplete="current-password"></label>
      <label style="display:flex;align-items:center;gap:8px;font-weight:400"><input type="checkbox" name="files" ${cfg.files ? 'checked' : ''} style="width:20px;height:20px"> Buchdateien hochladen (damit andere Geräte sie herunterladen können)</label>
      <label style="display:flex;align-items:center;gap:8px;font-weight:400"><input type="checkbox" name="auto" ${cfg.auto !== false ? 'checked' : ''} style="width:20px;height:20px"> Automatisch beim Öffnen und Schließen eines Buchs</label>
      <p style="font-size:13px">${last ? `Zuletzt synchronisiert: ${fmtDate(last)}, ${new Date(last).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : 'Noch nie synchronisiert.'}</p>
      <div class="set-actions">
        <button class="btn primary" value="save">Speichern &amp; synchronisieren</button>
        ${cfg.url ? '<button class="btn ghost danger" value="disconnect" formnovalidate>Trennen</button>' : ''}
      </div>
    </details>
    <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Schließen</button></div>`)
  if (action === 'save') {
    await setSetting('sync', { url: data.url.trim(), user: data.user.trim(), pass: data.pass, files: !!data.files, auto: !!data.auto })
    if (data.url.trim()) { await syncNow(); onChange?.() }
  } else if (action === 'disconnect') {
    await setSetting('sync', null); toast('Sync-Speicher getrennt')
  } else if (action === 'export') {
    await exportBackup(); toast('Sicherung exportiert')
  } else if (action === 'import') {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' })
    input.onchange = async () => {
      try { const n = await importBackup(input.files[0]); toast(`${n} Änderungen übernommen`); onChange?.() }
      catch (e) { toast(`Import fehlgeschlagen: ${e.message}`, 6000) }
    }
    input.click()
  }
}
