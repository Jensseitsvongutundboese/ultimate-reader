// Bibliothek: Import, Metadaten, Cover, Regale, Raster.
import { db } from './db.js'
import { $, hashStr, esc, fmtPct, fmtDate, fmtSize, toast, menu, dialog, confirmDialog, coverColors, download } from './ui.js'
import { txtToFB2, sampleBook } from './convert.js'
import { touch } from './sync.js'
import { ditherURL } from './dither.js'
import { renderVocabCard } from './vocab.js'
import { setTab } from './nav.js'

export const isBit = () => document.documentElement.dataset.skin === 'einbit'
const coverBlobs = new Map()

const FOLIATE = '../vendor/foliate/view.js'
let foliate
export const loadFoliate = async () => (foliate ??= await import(FOLIATE))

const EXT_FORMAT = { epub: 'EPUB', pdf: 'PDF', mobi: 'MOBI', azw: 'AZW', azw3: 'AZW3', kf8: 'AZW3', prc: 'MOBI', fb2: 'FB2', fbz: 'FB2', cbz: 'CBZ', txt: 'TXT' }
const MIME = { EPUB: 'application/epub+zip', PDF: 'application/pdf', CBZ: 'application/vnd.comicbook+zip', FB2: 'application/x-fictionbook+xml' }

export const langMap = x => !x ? '' : typeof x === 'string' ? x : Object.values(x)[0] ?? ''
const contributor = c => Array.isArray(c) ? c.map(contributor).filter(Boolean).join(', ')
  : typeof c === 'string' ? c : langMap(c?.name)

async function hashBuffer(buf) {
  try {
    const d = await crypto.subtle.digest('SHA-256', buf)
    return [...new Uint8Array(d).slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('')
  } catch {
    // Fallback ohne SubtleCrypto: FNV-1a über Stichproben + Größe
    const u = new Uint8Array(buf)
    let h = 0x811c9dc5
    const step = Math.max(1, Math.floor(u.length / 65536))
    for (let i = 0; i < u.length; i += step) h = Math.imul(h ^ u[i], 16777619) >>> 0
    return `f${h.toString(16)}${u.length.toString(16)}`
  }
}

async function shrinkImage(blob, maxW = 420) {
  try {
    const bmp = await createImageBitmap(blob)
    const scale = Math.min(1, maxW / bmp.width)
    const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale))
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    return await c.convertToBlob({ type: 'image/jpeg', quality: 0.82 })
  } catch { return blob }
}

// Erste Seite wie ein Buchumschlag zugeschnitten: Format 2:3, Seite füllt die Fläche, oben bündig
async function pdfCover(pdf) {
  const page = await pdf.getPage(1)
  const vp1 = page.getViewport({ scale: 1 })
  // Reiner Fließtext ohne große Überschrift sieht als Vorschau wie ein winziger Scan aus: dann lieber ein gesetztes Cover
  try {
    const items = (await page.getTextContent()).items.filter(i => i.str?.trim())
    const tallest = Math.max(0, ...items.map(i => i.height || 0))
    if (items.length > 5 && tallest / vp1.height < 0.035) return null
  } catch {}
  const W = 520, H = 780
  const scale = Math.max(W / vp1.width, H / vp1.height)
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, W, H)
  const dx = (W - viewport.width) / 2
  await page.render({ canvasContext: ctx, viewport, transform: [1, 0, 0, 1, dx, 0] }).promise
  return new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.86))
}
export async function makeCover(book) {
  let cover = book.pdf ? await pdfCover(book.pdf) : await book.getCover?.()
  if (cover?.size === 0) cover = null
  return cover ? shrinkImage(cover) : null
}

const niceTitle = name => {
  const t = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t.charAt(0).toLocaleUpperCase('de') + t.slice(1)
}

export async function importFiles(fileList, extra = {}) {
  const files = [...fileList]
  if (!files.length) return 0
  let added = 0, lastId
  for (const [i, original] of files.entries()) {
    const ext = original.name.split('.').pop().toLowerCase()
    let format = EXT_FORMAT[ext]
    if (!format) { toast(`„${original.name}“: Format wird nicht unterstützt`); continue }
    toast(`Importiere ${i + 1}/${files.length}: ${original.name}`, 60000)
    try {
      let file = original
      if (format === 'TXT') file = await txtToFB2(original)
      const buf = await file.arrayBuffer()
      const id = await hashBuffer(buf)
      const existing = await db.get('books', id)
      if (existing && !existing.deleted) { toast(`„${existing.title}“ ist schon in der Bibliothek`); lastId = id; continue }
      const blob = new File([buf], file.name, { type: MIME[format] || file.type || 'application/octet-stream' })
      const { makeBook } = await loadFoliate()
      const book = await makeBook(blob)
      const m = book.metadata ?? {}
      let cover = null
      try {
        cover = await makeCover(book)
      } catch (e) { console.warn('Cover', e) }
      const now = Date.now()
      const record = {
        ...(existing ?? {}),
        id, format,
        title: (t => t && !/^(about:blank|untitled|unbenannt|document)$/i.test(t.trim()) ? t : '')(langMap(m.title)) || niceTitle(original.name),
        author: contributor(m.author) || '',
        language: Array.isArray(m.language) ? m.language[0] : (m.language || ''),
        publisher: contributor(m.publisher) || '',
        description: langMap(m.description)?.replace(/<[^>]+>/g, '').slice(0, 2000) || '',
        fileName: original.name,
        size: buf.byteLength,
        pages: book.pdf?.numPages ?? null,
        cover,
        addedAt: existing?.addedAt ?? now,
        lastOpenedAt: existing?.lastOpenedAt ?? 0,
        fraction: existing?.fraction ?? 0,
        cfi: existing?.cfi ?? null,
        readingSeconds: existing?.readingSeconds ?? 0,
        tags: existing?.tags ?? [],
        finished: existing?.finished ?? false,
        deleted: false,
        hasFile: true,
        ...extra,
      }
      touch(record)
      await db.put('files', blob, id)
      await db.put('books', record)
      book.destroy?.()
      added++
      lastId = id
    } catch (e) {
      console.error(e)
      toast(`„${original.name}“ konnte nicht geöffnet werden: ${e.message}`, 6000)
    }
  }
  if (added) toast(added === 1 ? 'Buch hinzugefügt' : `${added} Bücher hinzugefügt`)
  await renderLibrary()
  return { added, lastId }
}

export async function importSample() {
  return importFiles([sampleBook()])
}

/* ---------- Rendering ---------- */
const ls = (k, d) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const state = { shelf: 'all', query: '', sort: ls('sort', 'recent'), view: ls('view', 'grid'), reviewIdx: 0 }
let coverUrls = []

const statusOf = b => b.finished || b.fraction >= 0.995 ? 'done' : b.fraction > 0 ? 'reading' : 'new'
const SHELVES = [
  ['all', 'Alle', () => true],
  ['reading', 'Lese ich', b => statusOf(b) === 'reading'],
  ['want', 'Möchte ich lesen', b => !!b.wish],
  ['new', 'Ungelesen', b => statusOf(b) === 'new'],
  ['done', 'Gelesen', b => statusOf(b) === 'done'],
  ['ebook', 'E-Books', b => b.format !== 'PDF'],
  ['pdf', 'PDFs', b => b.format === 'PDF'],
  ['cloud', 'Nur in der Cloud', b => !b.hasFile],
]

export async function getBooks() {
  return (await db.all('books')).filter(b => !b.deleted)
}

function coverHTML(b) {
  if (b.cover instanceof Blob && isBit()) {
    coverBlobs.set(b.id, b.cover)
    return `<img data-dz="${esc(b.id)}" alt="">`
  }
  if (b.cover instanceof Blob) {
    const url = URL.createObjectURL(b.cover)
    coverUrls.push(url)
    return `<img src="${url}" alt="" loading="lazy">`
  }
  const [c1] = coverColors(b.title)
  const paper = (hashStr(b.title + '|p') >>> 9) % 4 === 0 // jedes vierte Buch im Papierton
  return `<div class="ph${paper ? ' ph-p' : ''}" style="--c1:${c1}"><b>${esc(b.title)}</b><span>${esc(b.author)}</span></div>`
}

export async function renderLibrary() {
  const books = await getBooks()
  coverUrls.forEach(URL.revokeObjectURL)
  coverUrls = []
  coverBlobs.clear()

  // Regale
  $('#shelves').innerHTML = SHELVES.map(([id, label, f]) => {
    const n = books.filter(f).length
    if ((id === 'cloud' || id === 'want') && !n && state.shelf !== id) return ''
    return `<button data-shelf="${id}" aria-pressed="${state.shelf === id}">${label}<span class="count">${n}</span></button>`
  }).join('')
  const tags = [...new Set(books.flatMap(b => b.tags ?? []))].sort((a, b) => a.localeCompare(b, 'de'))
  $('#shelves').insertAdjacentHTML('beforeend', tags.map(t =>
    `<button data-shelf="tag:${esc(t)}" aria-pressed="${state.shelf === 'tag:' + t}">#${esc(t)}<span class="count">${books.filter(b => b.tags?.includes(t)).length}</span></button>`).join(''))

  // Weiterlesen
  const cont = books.filter(b => statusOf(b) === 'reading' && b.hasFile).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0]
  const contEl = $('#continue')
  contEl.hidden = true // Apple-Stil: Weiterlesen ist ein Regal, keine Hero-Karte
  if (cont) {
    contEl.dataset.id = cont.id
    const [c1, c2] = coverColors(cont.title)
    contEl.innerHTML = `${cont.cover ? coverHTML(cont) : `<div class="ph ph-mini" style="--c1:${c1};--c2:${c2}"><b>${esc(cont.title)}</b></div>`}
      <div><small>Weiterlesen</small><h2>${esc(cont.title)}</h2>
      <div class="bar"><i style="width:${(cont.fraction * 100).toFixed(1)}%"></i></div>
      <small style="margin-top:6px">${fmtPct(cont.fraction)} gelesen${cont.author ? ' · ' + esc(cont.author) : ''}</small></div>
      <button class="btn">Weiterlesen</button>`
  }

  // Filtern & sortieren
  const shelfFilter = state.shelf.startsWith('tag:')
    ? (b => b.tags?.includes(state.shelf.slice(4)))
    : (SHELVES.find(s => s[0] === state.shelf)?.[2] ?? (() => true))
  const q = state.query.trim().toLowerCase()
  const sorters = {
    recent: (a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt),
    added: (a, b) => b.addedAt - a.addedAt,
    title: (a, b) => a.title.localeCompare(b.title, 'de'),
    author: (a, b) => (a.author || '~').localeCompare(b.author || '~', 'de'),
    progress: (a, b) => b.fraction - a.fraction,
  }
  const list = books.filter(shelfFilter)
    .sort(sorters[state.sort])

  $('#empty').hidden = books.length > 0
  $('#grid').classList.toggle('list', state.view === 'list')
  $('#lib-view').innerHTML = state.view === 'list'
    ? '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6" height="7" rx="1"/><rect x="14" y="4" width="6" height="7" rx="1"/><rect x="4" y="14" width="6" height="7" rx="1"/><rect x="14" y="14" width="6" height="7" rx="1"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>'
  $('#lib-view').title = state.view === 'list' ? 'Rasteransicht' : 'Listenansicht'
  renderHome(books)
  renderSearch(books)
  await renderReview(books)
  await renderVocabCard()
  $('#grid').innerHTML = list.map(b => `
    <div class="book" data-id="${esc(b.id)}" tabindex="0" role="button" aria-label="${esc(b.title)} öffnen">
      <div class="cover">${coverHTML(b)}
        ${b.format !== 'EPUB' || !b.hasFile ? `<span class="badge">${esc(b.format)}${b.hasFile ? '' : ' · ☁'}</span>` : ''}
        ${statusOf(b) === 'done' ? '<span class="done-badge"><svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg></span>' : ''}
      </div>
      <span class="st">${esc(subline(b))}</span>
      <button class="more" data-more aria-label="Optionen"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg></button>
      <div class="pbar"><i style="width:${(b.fraction * 100).toFixed(1)}%"></i></div>
      <div class="t">${esc(b.title)}</div>
      <div class="a">${esc(b.author || 'Unbekannt')}</div>
    </div>`).join('') || (books.length ? `<p style="grid-column:1/-1;color:var(--muted)">Keine Treffer.</p>` : '')
  ditherCovers()
}

/* ---------- Jetzt lesen: waagerechte Regale ---------- */
const subline = b => [b.author, b.format !== 'EPUB' ? b.format : '', statusOf(b) === 'done' ? 'Gelesen' : statusOf(b) === 'reading' ? fmtPct(b.fraction) : 'Neu'].filter(Boolean).join(' · ')
const hcard = b => `
  <div class="hbook" data-id="${esc(b.id)}" tabindex="0" role="button" aria-label="${esc(b.title)} öffnen">
    <div class="cover">${coverHTML(b)}
      ${b.format !== 'EPUB' || !b.hasFile ? `<span class="badge">${esc(b.format)}${b.hasFile ? '' : ' · ☁'}</span>` : ''}
    </div>
    <button class="more" data-more aria-label="Optionen"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg></button>
    <div class="t">${esc(b.title)}</div>
    <div class="a">${esc(subline(b))}</div>
  </div>`

function renderHome(books) {
  $('#home-links').hidden = !books.length
  const reading = books.filter(b => statusOf(b) === 'reading' && b.hasFile).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
  const heroId = reading[0]?.id
  const shelves = [
    ['Weiterlesen', reading, 'reading'],
    ['Möchte ich lesen', books.filter(b => b.wish && statusOf(b) !== 'done').sort((a, b) => (b.wishAt || 0) - (a.wishAt || 0)), 'want'],
    ['Als Nächstes', books.filter(b => statusOf(b) === 'new' && !b.wish).sort((a, b) => b.addedAt - a.addedAt), 'new'],
    ['Gelesen', books.filter(b => statusOf(b) === 'done').sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0)), 'done'],
  ].filter(([, list]) => list.length)
  $('#home-shelves').innerHTML = shelves.map(([title, list, id]) => `
    <section class="hshelf" aria-label="${title}">
      <h2><button data-goshelf="${id}">${title}</button></h2>
      <div class="hrow">${list.slice(0, 20).map(hcard).join('')}</div>
    </section>`).join('')
  ditherCovers()
}

/* ---------- Suche ---------- */
const recents = () => { try { return JSON.parse(localStorage.getItem('recentSearches') || '[]') } catch { return [] } }
const saveRecent = q => {
  q = q.trim()
  if (q.length < 2) return
  try { localStorage.setItem('recentSearches', JSON.stringify([q, ...recents().filter(x => x !== q)].slice(0, 6))) } catch {}
}
function renderSearch(books) {
  const q = state.query.trim().toLowerCase()
  const el = $('#search-results')
  if (!q) {
    const rec = recents()
    el.innerHTML = (rec.length ? `<div class="s-recent"><h2>Zuletzt gesucht <button class="linkish" data-clear-recent>Löschen</button></h2>${rec.map(x => `<button class="s-rec" data-q="${esc(x)}"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>${esc(x)}</button>`).join('')}</div>` : '')
      + (books.length ? `<p class="s-hint">Suche in deiner Bibliothek nach Titel, Autor oder Schlagwort. Kostenlose Bücher findest du unter <button class="linkish" data-act="discover">Entdecken</button>.</p>` : '')
    return
  }
  const list = books.filter(b => `${b.title} ${b.author} ${(b.tags ?? []).join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) => a.title.localeCompare(b.title, 'de'))
  el.innerHTML = list.map(b => `
    <div class="srow" data-id="${esc(b.id)}" tabindex="0" role="button">
      <div class="cover">${coverHTML(b)}</div>
      <div class="si"><div class="t">${esc(b.title)}</div><div class="a">${esc(b.author || 'Unbekannt')}</div>
        <div class="p">${statusOf(b) === 'done' ? 'Gelesen' : statusOf(b) === 'reading' ? `${fmtPct(b.fraction)} gelesen` : esc(b.format)}</div></div>
    </div>`).join('') || `<p class="s-hint">Keine Treffer für „${esc(state.query.trim())}“. Im Katalog nach <button class="linkish" data-act="discover">kostenlosen Büchern</button> suchen.</p>`
  ditherCovers()
}

// 1-Bit: Cover in genau der angezeigten Größe (CSS-Pixel) rastern, damit jeder Punkt scharf bleibt.
let ditherRun = 0
export async function ditherCovers() {
  if (!isBit()) return
  const run = ++ditherRun
  for (const img of document.querySelectorAll('img[data-dz]')) {
    const blob = coverBlobs.get(img.dataset.dz)
    const w = Math.round(img.clientWidth || img.parentElement.clientWidth)
    if (!blob || !w) continue
    const h = Math.round(w * 1.5)
    try {
      const url = await ditherURL(img.dataset.dz, blob, w, h)
      if (run !== ditherRun) return
      img.width = w; img.height = h
      img.src = url
      img.classList.add('dz')
    } catch (e) { console.warn('Raster', e) }
  }
}
let resizeTimer
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(ditherCovers, 250) })

/* ---------- Rückblick: tägliche Auswahl deiner Markierungen ---------- */
let reviewList = []
const dayHash = str => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h }
async function renderReview(books) {
  const el = $('#review')
  const byId = new Map(books.map(b => [b.id, b]))
  const today = new Date().toDateString()
  reviewList = (await db.all('annotations'))
    .filter(a => !a.deleted && a.type !== 'bookmark' && a.text && byId.has(a.bookId))
    .sort((a, b) => dayHash(today + a.id) - dayHash(today + b.id))
  el.hidden = !reviewList.length
  if (el.hidden) return
  const i = state.reviewIdx % reviewList.length
  const a = reviewList[i]
  const b = byId.get(a.bookId)
  el.innerHTML = `<small>Rückblick · ${i + 1} von ${reviewList.length}</small>
    <blockquote>„${esc(a.text.slice(0, 500))}“</blockquote>
    ${a.note ? `<div class="note">${esc(a.note.slice(0, 300))}</div>` : ''}
    <div class="src">${esc(b.title)}${b.author ? ` · ${esc(b.author)}` : ''}</div>
    <div class="row">
      <button class="btn outline" data-rv="next">Nächste</button>
      ${b.hasFile ? `<button class="btn ghost" data-rv="open" data-id="${esc(b.id)}" data-cfi="${esc(a.cfi)}">Im Buch zeigen</button>` : ''}
    </div>`
}

export function initLibrary({ open, openDiscoverTab = () => {} }) {
  $('#review').addEventListener('click', e => {
    const btn = e.target.closest('[data-rv]')
    if (!btn) return
    if (btn.dataset.rv === 'next') { state.reviewIdx++; getBooks().then(renderReview) }
    else open(btn.dataset.id, btn.dataset.cfi)
  })
  $('#lib-view').addEventListener('click', () => {
    state.view = state.view === 'list' ? 'grid' : 'list'
    try { localStorage.setItem('view', state.view) } catch {}
    renderLibrary()
  })
  $('#lib-sort').value = state.sort
  $('#lib-search').addEventListener('input', e => { state.query = e.target.value; renderLibrary() })
  $('#lib-sort').addEventListener('change', e => { state.sort = e.target.value; try { localStorage.setItem('sort', state.sort) } catch {} ; renderLibrary() })
  $('#shelves').addEventListener('click', e => {
    const b = e.target.closest('[data-shelf]')
    if (b) { state.shelf = b.dataset.shelf; renderLibrary() }
  })
  $('#continue').addEventListener('click', e => open(e.currentTarget.dataset.id))
  // Regale (Jetzt lesen) und Suchergebnisse
  for (const root of [$('#home'), $('#search-results')]) {
    root.addEventListener('click', e => {
      const gs = e.target.closest('[data-goshelf]')
      if (gs) { state.shelf = gs.dataset.goshelf; setTab('library'); return renderLibrary() }
      const el = e.target.closest('.hbook, .srow')
      if (e.target.closest('[data-act=discover], #home-disc')) return openDiscoverTab()
      const rq = e.target.closest('[data-q]')
      if (rq) { $('#lib-search').value = state.query = rq.dataset.q; return renderLibrary() }
      if (e.target.closest('[data-clear-recent]')) { try { localStorage.removeItem('recentSearches') } catch {} ; return renderLibrary() }
      if (el) saveRecent(state.query)
      if (!el) return
      if (e.target.closest('[data-more]')) {
        const r = e.target.closest('[data-more]').getBoundingClientRect()
        return bookMenu(el.dataset.id, r.left, r.bottom + 4, open)
      }
      open(el.dataset.id)
    })
    root.addEventListener('keydown', e => {
      const el = e.target.closest('.hbook, .srow')
      if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(el.dataset.id) }
    })
    root.addEventListener('contextmenu', e => {
      const el = e.target.closest('.hbook, .srow')
      if (el) { e.preventDefault(); bookMenu(el.dataset.id, e.clientX, e.clientY, open) }
    })
  }
  const grid = $('#grid')
  grid.addEventListener('click', e => {
    const el = e.target.closest('.book')
    if (!el) return
    if (e.target.closest('[data-more]')) {
      const r = e.target.closest('[data-more]').getBoundingClientRect()
      return bookMenu(el.dataset.id, r.left, r.bottom + 4, open)
    }
    open(el.dataset.id)
  })
  grid.addEventListener('keydown', e => {
    const el = e.target.closest('.book')
    if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(el.dataset.id) }
  })
  grid.addEventListener('contextmenu', e => {
    const el = e.target.closest('.book')
    if (el) { e.preventDefault(); bookMenu(el.dataset.id, e.clientX, e.clientY, open) }
  })
}

async function bookMenu(id, x, y, open) {
  const b = await db.get('books', id)
  if (!b) return
  menu(x, y, [
    { label: b.hasFile ? 'Lesen' : 'Aus der Cloud laden & lesen', action: () => open(id) },
    { label: 'Buchdetails', action: () => showBookDetail(id, open) },
    { label: b.wish ? 'Aus „Möchte ich lesen“ entfernen' : 'Möchte ich lesen', action: () => toggleWish(id) },
    { label: statusOf(b) === 'done' ? 'Als ungelesen markieren' : 'Als gelesen markieren', action: () => toggleDone(id) },
    ...(b.hasFile ? [{ label: 'Datei herunterladen', action: async () => download(await db.get('files', id), b.fileName || `${b.title}.${b.format.toLowerCase()}`) }] : []),
    { label: 'Löschen', danger: true, action: () => removeBook(id) },
  ], { header: { cover: b.cover instanceof Blob ? URL.createObjectURL(b.cover) : null, title: b.title, sub: b.author || b.format } })
}

async function toggleWish(id) {
  const b = await db.get('books', id)
  b.wish = !b.wish; b.wishAt = Date.now()
  touch(b); await db.put('books', b)
  toast(b.wish ? 'Zu „Möchte ich lesen“ hinzugefügt' : 'Aus „Möchte ich lesen“ entfernt')
  renderLibrary()
}
async function toggleDone(id) {
  const b = await db.get('books', id)
  const done = statusOf(b) === 'done'
  b.finished = !done
  if (done && b.fraction >= 0.995) b.fraction = 0
  touch(b); await db.put('books', b); renderLibrary()
}

/* ---------- Buchdetails als Sheet ---------- */
export async function showBookDetail(id, open) {
  const b = await db.get('books', id)
  if (!b) return
  const notes = (await db.byIndex('annotations', 'bookId', id)).filter(a => !a.deleted)
  const [c1, c2] = coverColors(b.title)
  let coverUrl = null
  if (b.cover instanceof Blob && !isBit()) coverUrl = URL.createObjectURL(b.cover)
  const st = statusOf(b)
  const row = (k, v) => v ? `<div class="bd-row"><span>${k}</span><strong>${v}</strong></div>` : ''
  const { action } = await dialog(`
    <div class="bd">
      <div class="bd-cover">${coverUrl ? `<img src="${coverUrl}" alt="">` : `<div class="ph" style="--c1:${c1};--c2:${c2}"><b>${esc(b.title)}</b><span>${esc(b.author)}</span></div>`}</div>
      <h2>${esc(b.title)}</h2>
      <p class="bd-author">${esc(b.author || 'Unbekannt')}</p>
      <div class="bd-acts">
        <button class="btn primary" value="read">${st === 'reading' ? 'Weiterlesen' : st === 'done' ? 'Noch einmal lesen' : 'Lesen'}</button>
        <button class="btn outline" value="wish" aria-pressed="${!!b.wish}">${b.wish ? '✓ Auf der Liste' : '+ Möchte ich lesen'}</button>
      </div>
      ${b.description ? `<h3>Beschreibung</h3><p class="bd-desc">${esc(b.description)}</p>` : ''}
      <h3>Informationen</h3>
      <div class="bd-info">
        ${row('Format', esc(b.format))}${row('Seiten', b.pages || '')}${row('Größe', fmtSize(b.size || 0))}
        ${row('Fortschritt', fmtPct(b.fraction))}${row('Lesezeit', `${Math.round((b.readingSeconds || 0) / 60)} Min.`)}
        ${row('Markierungen & Notizen', notes.length)}${row('Hinzugefügt', fmtDate(b.addedAt))}
        ${b.tags?.length ? row('Schlagwörter', esc(b.tags.join(', '))) : ''}
      </div>
      <div class="bd-list">
        <button value="edit">Titel, Autor & Schlagwörter bearbeiten</button>
        <button value="done">${st === 'done' ? 'Als ungelesen markieren' : 'Als gelesen markieren'}</button>
        <button value="delete" class="danger-text">Buch löschen</button>
      </div>
    </div>`, { cls: 'sheet' })
  if (coverUrl) URL.revokeObjectURL(coverUrl)
  if (action === 'read') open(id)
  else if (action === 'wish') toggleWish(id)
  else if (action === 'edit' || action === 'delete') { await new Promise(r => setTimeout(r, 60)); action === 'edit' ? editBook(id) : removeBook(id) }
  else if (action === 'done') toggleDone(id)
}

export async function editBook(id) {
  const b = await db.get('books', id)
  const notes = (await db.byIndex('annotations', 'bookId', id)).filter(a => !a.deleted)
  const { action, data } = await dialog(`
    <h2>Buchdetails</h2>
    <label>Titel <input type="text" name="title" value="${esc(b.title)}" required></label>
    <label>Autor <input type="text" name="author" value="${esc(b.author)}"></label>
    <label>Schlagwörter (mit Komma getrennt) <input type="text" name="tags" value="${esc((b.tags ?? []).join(', '))}" placeholder="z. B. Fachbuch, Urlaub"></label>
    <p>${esc(b.format)} · ${fmtSize(b.size)}${b.pages ? ` · ${b.pages} Seiten` : ''} · hinzugefügt am ${fmtDate(b.addedAt)}<br>
    ${fmtPct(b.fraction)} gelesen · ${notes.length} Markierungen/Notizen · Lesezeit ${Math.round((b.readingSeconds || 0) / 60)} Min.</p>
    ${b.description ? `<p style="max-height:140px;overflow:auto">${esc(b.description)}</p>` : ''}
    <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Abbrechen</button><button class="btn primary" value="save">Speichern</button></div>`)
  if (action !== 'save') return
  b.title = data.title.trim() || b.title
  b.author = data.author.trim()
  b.tags = data.tags.split(',').map(t => t.trim()).filter(Boolean)
  touch(b)
  await db.put('books', b)
  renderLibrary()
}

async function removeBook(id) {
  const b = await db.get('books', id)
  if (!await confirmDialog('Buch löschen?', `„${b.title}“ wird von diesem Gerät entfernt. Markierungen bleiben für die Synchronisierung als gelöscht vermerkt.`, 'Löschen', true)) return
  await db.del('files', id)
  // Tombstone für Sync behalten, Datei und Cover entfernen
  Object.assign(b, { deleted: true, cover: null, hasFile: false })
  touch(b)
  await db.put('books', b)
  for (const a of await db.byIndex('annotations', 'bookId', id)) { a.deleted = true; touch(a); await db.put('annotations', a) }
  toast('Buch gelöscht')
  renderLibrary()
}
