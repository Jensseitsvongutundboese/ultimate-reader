// Reader: rendert alle Formate über foliate-js, mit Markierungen, Notizen,
// Lesezeichen, Suche, Wörterbuch, Vorlesen und Fortschrittsspeicherung.
import { db, getSetting, setSetting } from './db.js'
import { $, $$, esc, fmtPct, fmtDuration, fmtDate, toast, dialog, openPanel, closePanel, panelOpen, uid, download, confirmDialog, cssColor } from './ui.js'
import { loadFoliate } from './library.js'
import { touch, fetchRemoteFile } from './sync.js'
import { ReadAloud } from './tts.js'
import { ensureDitherFilter } from './dither.js'

const isBit = () => document.documentElement.dataset.skin === 'einbit'

const DEFAULTS = {
  theme: 'auto', font: 'original', fontSize: 18, lineHeight: 1.5, margin: 6, maxWidth: 720,
  justify: true, hyphenate: true, flow: 'paginated', columns: 2, pdfZoom: 'fit-page', pdfInvert: true, pdfSpread: 'none', animated: true, raster: 'auto',
  brightness: 100,
}
export const THEMES = {
  light: { label: 'Original', bg: '#ffffff', fg: '#1b1b1b', link: '#1f5c50', dark: false },
  sepia: { label: 'Papier', bg: '#f4ecdb', fg: '#3b2f22', link: '#8a4b14', dark: false },
  gray: { label: 'Ruhig', bg: '#e4e2dc', fg: '#262624', link: '#1f5c50', dark: false },
  dark: { label: 'Abend', bg: '#1d2120', fg: '#d6dbd8', link: '#7cc4b2', dark: true },
  black: { label: 'Nacht', bg: '#000000', fg: '#bfbfbf', link: '#7cc4b2', dark: true },
  midnight: { label: 'Mitternacht', bg: '#0b1024', fg: '#d9ddf2', link: '#5ef2c2', dark: true, skin: 'mitternacht' },
  bit: { label: '1-Bit', bg: '#ffffff', fg: '#000000', link: '#000000', dark: false, bit: true, skin: 'einbit' },
  bitdark: { label: '1-Bit dunkel', bg: '#000000', fg: '#ffffff', link: '#ffffff', dark: true, bit: true, skin: 'einbit' },
}
// „Automatisch“ folgt dem App-Design und dem Hell/Dunkel des Systems
const isDarkUI = () => matchMedia('(prefers-color-scheme: dark)').matches
const skinOf = () => document.documentElement.dataset.skin || 'leinen'
const autoTheme = () => {
  const dark = isDarkUI(), skin = skinOf()
  if (skin === 'einbit') return dark ? 'bitdark' : 'bit'
  if (skin === 'mitternacht') return 'midnight'
  if (skin === 'holzregal') return dark ? 'dark' : 'sepia'
  return dark ? 'dark' : 'light'
}
const FONTS = {
  original: { label: 'Original', css: null },
  serif: { label: 'Serif', css: 'Charter, "Iowan Old Style", "Palatino Linotype", Georgia, serif' },
  literata: { label: 'Literata', css: '"Literata", Georgia, serif', gf: 'Literata:ital,opsz,wght@0,7..72,400;0,7..72,700;1,7..72,400' },
  sans: { label: 'Sans', css: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  atkinson: { label: 'Atkinson (gut lesbar)', css: '"Atkinson Hyperlegible", Verdana, sans-serif', gf: 'Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400' },
  mono: { label: 'Mono', css: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
}
export const COLORS = { yellow: '#f7d84a', green: '#8fd694', blue: '#8cc3f5', pink: '#f59ac2', underline: '#e3a338' }

const r = {} // aktueller Reader-Zustand
globalThis.__reader = r // zum Debuggen in der Konsole
let settings = { ...DEFAULTS }
let overlayerMod, cfiMod

const pageTurn = () => settings.flow === 'scrolled' ? 'scroll' : settings.animated ? 'slide' : 'instant'
const themeOf = () => THEMES[settings.theme === 'auto' ? autoTheme() : settings.theme] ?? THEMES.light

function bookCSS() {
  const t = themeOf()
  const f = FONTS[settings.font]
  const forceColors = (settings.theme === 'auto' ? autoTheme() : settings.theme) !== 'light'
  return `
    ${f?.gf ? `@import url("https://fonts.googleapis.com/css2?family=${f.gf}&display=swap");` : ''}
    @namespace epub "http://www.idpf.org/2007/ops";
    html { color-scheme: ${t.dark ? 'dark' : 'light'}; background: ${t.bg} !important; color: ${t.fg} !important; font-size: ${settings.fontSize}px !important; }
    body { background: transparent !important; color: inherit !important; ${f?.css ? `font-family: ${f.css} !important;` : ''} }
    ${f?.css ? `body *:not(code):not(pre):not(kbd) { font-family: inherit !important; }` : ''}
    ${forceColors ? `body *:not(a):not(img):not(svg):not(image) { color: inherit !important; background-color: transparent !important; border-color: color-mix(in srgb, currentColor 30%, transparent) !important; }` : ''}
    a:link, a:visited { color: ${t.link} !important; }
    p, li, blockquote, dd, div { line-height: ${settings.lineHeight} !important; }
    p, li, blockquote, dd {
      text-align: ${settings.justify ? 'justify' : 'start'};
      -webkit-hyphens: ${settings.hyphenate ? 'auto' : 'manual'}; hyphens: ${settings.hyphenate ? 'auto' : 'manual'};
      hanging-punctuation: allow-end last; widows: 2; orphans: 2;
    }
    [align="left"] { text-align: left; } [align="right"] { text-align: right; } [align="center"] { text-align: center; }
    pre { white-space: pre-wrap !important; }
    img, svg, image { max-width: 100%; ${t.bit ? '' : t.dark ? 'filter: brightness(.85);' : ''} }
    ${t.bit ? `img, image, video, picture, canvas { filter: url(#ur-dither) !important; image-rendering: pixelated; }
      a:link, a:visited { text-decoration: underline 2px !important; }
      hr { border: 0 !important; border-top: 2px dashed currentColor !important; }` : ''}
    aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
    ::selection { ${t.bit ? `background: ${t.fg}; color: ${t.bg};` : `background: color-mix(in srgb, ${COLORS.yellow} 55%, transparent);`} }
    .tts-word { background: color-mix(in srgb, ${COLORS.blue} 60%, transparent); border-radius: 3px; }
  `
}

export async function loadSettings() {
  settings = { ...DEFAULTS, ...(await getSetting('reader', {})) }
  return settings
}
async function saveSettings() { await setSetting('reader', settings) }

function applyChrome() {
  const t = themeOf()
  const el = $('#reader')
  el.style.setProperty('--rbg', t.bg)
  el.style.setProperty('--rfg', t.fg)
  el.classList.toggle('pdf-invert', r.fixed && t.dark && settings.pdfInvert)
  const raster = isBit() && (settings.raster === 'on' || (settings.raster === 'auto' && r.fixed))
  if (raster) ensureDitherFilter()
  $('#viewer').classList.toggle('raster', raster)
  el.style.filter = settings.brightness < 100 ? `brightness(${settings.brightness}%)` : ''
  document.querySelector('meta[name=theme-color]').content = t.bg
}

function applySettings() {
  if (!r.view) return
  const R = r.view.renderer
  applyChrome()
  if (r.fixed) {
    R.setAttribute('zoom', settings.pdfZoom)
    return
  }
  R.toggleAttribute('animated', !!settings.animated && !isBit())
  R.setAttribute('flow', settings.flow)
  R.setAttribute('gap', `${settings.margin}%`)
  R.setAttribute('margin', '40px')
  R.setAttribute('max-inline-size', `${settings.maxWidth}px`)
  R.setAttribute('max-column-count', settings.columns)
  R.setStyles?.(bookCSS())
}

/* ---------------- Öffnen / Schließen ---------------- */
export async function openBook(id, { onClose, goTo }) {
  await closeBook({ silent: true })
  const book = await db.get('books', id)
  if (!book) return toast('Buch nicht gefunden')
  let file = await db.get('files', id)
  if (!file) {
    try {
      toast('Lade Buch aus der Cloud …', 60000)
      file = await fetchRemoteFile(book)
      await db.put('files', file, id)
      book.hasFile = true
      await db.put('books', book)
      toast('Heruntergeladen')
    } catch (e) { return toast(e.message, 6000) }
  }
  await loadSettings()
  const [{ Overlayer }, CFI] = await Promise.all([
    import('../vendor/foliate/overlayer.js'), import('../vendor/foliate/epubcfi.js'), loadFoliate()])
  overlayerMod = Overlayer; cfiMod = CFI

  Object.assign(r, { id, book, onClose, fixedDocs: new Map(), annotations: [], session: { start: Date.now(), from: book.fraction, seconds: 0 }, lastActive: Date.now() })
  $('#library').hidden = true
  $('#reader').hidden = false
  $('#reader').classList.remove('immersive')
  $('#r-title').textContent = book.title
  $('#r-chapter').textContent = book.author || ''
  document.title = `${book.title} – Lesezeichen`
  const viewer = $('#viewer')
  viewer.innerHTML = '<div class="loading">Öffne Buch …</div>'

  const view = document.createElement('foliate-view')
  r.view = view
  try {
    const f = file instanceof File ? file : new File([file], book.fileName || `book.${book.format.toLowerCase()}`, { type: file.type })
    const { makeBook } = await loadFoliate()
    const parsed = await makeBook(f)
    if (parsed.rendition?.layout === 'pre-paginated' && parsed.pdf) parsed.rendition.spread = settings.pdfSpread
    if (parsed.pdf) {
      ocrMod = await import('./ocr.js')
      r.ocr = await ocrMod.loadOCR(id)
      globalThis.__lesezeichenOCR = (i, doc) => { if (r.ocr?.pages?.[i]) ocrMod.injectOCR(doc, r.ocr.pages[i]) }
    }
    await view.open(parsed)
  } catch (e) {
    console.error(e)
    viewer.innerHTML = `<div class="loading">Dieses Buch konnte nicht geöffnet werden: ${esc(e.message)}</div>`
    return
  }
  viewer.innerHTML = ''
  viewer.append(view)
  r.fixed = view.book.rendition?.layout === 'pre-paginated'
  if (!book.cover) ensureCover(id, view.book)
  r.isPDF = !!view.book.pdf

  r.annotations = (await db.byIndex('annotations', 'bookId', id)).filter(a => !a.deleted)
  view.addEventListener('relocate', onRelocate)
  view.addEventListener('load', onLoad)
  view.addEventListener('create-overlay', onCreateOverlay)
  view.addEventListener('draw-annotation', onDrawAnnotation)
  view.addEventListener('show-annotation', onShowAnnotation)
  view.addEventListener('link', onLink)
  view.addEventListener('external-link', e => { e.preventDefault(); window.open(e.detail.a.href, '_blank', 'noopener') })
  view.book.transformTarget?.addEventListener('data', ({ detail }) => {
    detail.data = Promise.resolve(detail.data).catch(e => { console.error(e); return '' })
  })
  applySettings()
  await view.init({ lastLocation: goTo || book.cfi || null, showTextStart: !goTo && !book.cfi })

  book.lastOpenedAt = Date.now()
  touch(book, { progress: true })
  await db.put('books', book)

  if (r.isPDF) offerOCR(id)
  showCoach()
  r.timer = setInterval(tick, 5000)
  r.tts = new ReadAloud(view, {
    onState: s => { $('#tts-bar').hidden = s === 'stopped'; $('[data-tts=toggle]').innerHTML = s === 'playing' ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>' },
  })
}

export async function closeBook({ silent } = {}) {
  if (!r.view) return
  stopAuto()
  r.tts?.stop()
  clearInterval(r.timer)
  r.ocrAbort?.abort(); r.ocrAbort = null; r.ocr = null
  if (r.focus) { const f = r.focus; r.focus = null; f.onExit = null; f.exit() }
  await saveProgress(true)
  await saveSession()
  hideSelPop()
  hideFootnote()
  closePanel()
  r.view.close?.()
  r.view.remove()
  r.view = null
  $('#viewer').innerHTML = ''
  $('#reader').hidden = true
  $('#library').hidden = false
  document.title = 'Lesezeichen – Reader'
  document.querySelector('meta[name=theme-color]').content = cssColor()
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  const cb = r.onClose
  r.onClose = null
  if (!silent) cb?.()
}

async function ensureCover(id, parsed) {
  try {
    const { makeCover } = await import('./library.js')
    const cover = await makeCover(parsed)
    if (!cover) return
    const b = await db.get('books', id)
    if (b && !b.cover) { b.cover = cover; await db.put('books', b) }
  } catch (e) { console.warn('Cover', e) }
}

/* ---------------- Fortschritt & Statistik ---------------- */
let saveTimer
function onRelocate({ detail }) {
  const { fraction, location, tocItem, pageItem, cfi } = detail
  detail.index = detail.section?.current ?? 0
  r.loc = detail
  r.lastActive = Date.now()
  if (r.auto) r.auto.last = Date.now()
  $('#r-progress').value = fraction
  $('#r-pct').textContent = fmtPct(fraction)
  $('#r-chapter').textContent = tocItem?.label?.trim() || r.book.author || ''
  let loc = ''
  if (r.fixed) loc = `Seite ${(detail.index ?? 0) + 1} von ${r.view.book.sections.length}`
  else if (pageItem) loc = `Seite ${pageItem.label}`
  else if (location) loc = `Pos. ${location.current + 1} / ${location.total}`
  const left = timeLeft(fraction)
  $('#r-loc').textContent = left ? `${loc} · ${left}` : loc
  r.book.fraction = fraction
  r.book.cfi = cfi
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => saveProgress(), 1200)
  updateBookmarkButton()
  if (r.fixed) setTimeout(drawFixedAnnotations, 300)
  if (panelOpen() && r.panelTab === 'toc') markCurrentTOC()
}

function timeLeft(fraction) {
  const s = r.session
  const sec = s.seconds
  const delta = fraction - s.from
  if (sec < 120 || delta <= 0.002) return ''
  const rest = ((1 - fraction) / delta) * sec
  return `noch ca. ${fmtDuration(rest)}`
}

async function saveProgress(final) {
  if (!r.book) return
  const b = await db.get('books', r.id)
  if (!b) return
  b.fraction = r.book.fraction
  b.cfi = r.book.cfi
  b.lastOpenedAt = Date.now()
  b.readingSeconds = (b.readingSeconds || 0) + (r.pendingSeconds || 0)
  if (b.fraction >= 0.995) b.finished = true
  r.pendingSeconds = 0
  touch(b, { progress: true })
  await db.put('books', b)
  if (final) r.book = b
}

function tick() {
  const active = document.visibilityState === 'visible' && (Date.now() - r.lastActive < 3 * 60 * 1000 || r.tts?.state === 'playing')
  if (!active) return
  r.session.seconds += 5
  r.pendingSeconds = (r.pendingSeconds || 0) + 5
}

async function saveSession() {
  const s = r.session
  if (!s || s.seconds < 30) return
  await db.put('sessions', { id: uid(), bookId: r.id, start: s.start, end: Date.now(), seconds: s.seconds, from: s.from, to: r.book.fraction })
}

/* ---------------- Dokument-Ereignisse ---------------- */
function onLoad({ detail: { doc, index } }) {
  if (themeOf().bit) ensureDitherFilter(doc)
  doc.addEventListener('keydown', onKey)
  doc.addEventListener('pointerdown', () => coachOff?.(), { passive: true })
  doc.addEventListener('wheel', onWheel, { passive: true })
  doc.addEventListener('pointerup', () => setTimeout(() => checkSelection(doc, index), 10))
  doc.addEventListener('keyup', e => { if (e.shiftKey) checkSelection(doc, index) })
  doc.addEventListener('selectionchange', () => {
    clearTimeout(r.selTimer)
    r.selTimer = setTimeout(() => checkSelection(doc, index), 400)
  })
  doc.addEventListener('click', e => {
    r.lastActive = Date.now()
    if (e.target.closest('a[href]')) return
    setTimeout(() => {
      if (Date.now() - (r.annotationClick || 0) < 300) return
      if (!doc.getSelection().isCollapsed) return
      if (!$('#sel-pop').hidden) return hideSelPop()
      const frame = doc.defaultView.frameElement?.getBoundingClientRect()
      const x = (frame?.left ?? 0) + e.clientX
      const w = innerWidth
      if (settings.flow === 'paginated' || r.fixed) {
        if (x < w * 0.28) return r.view.goLeft()
        if (x > w * 0.72) return r.view.goRight()
      }
      // Doppeltippen (Touch) setzt oder löscht ein Lesezeichen
      const now = Date.now()
      if (matchMedia('(pointer: coarse)').matches && now - (r.lastCenterTap || 0) < 330) {
        r.lastCenterTap = 0
        $('#reader').classList.toggle('immersive') // erstes Tippen rückgängig
        doc.getSelection().removeAllRanges()
        return toggleBookmark()
      }
      r.lastCenterTap = now
      $('#reader').classList.toggle('immersive')
      try { if ($('#reader').classList.contains('immersive') && !localStorage.getItem('immHint')) { localStorage.setItem('immHint', '1'); toast('In die Mitte tippen, um die Leisten wieder einzublenden', 4500) } } catch {}
    }, 30)
  })
  if (r.fixed) {
    (r.fixedDocs ??= new Map()).set(index, doc)
    setTimeout(drawFixedAnnotations, 400)
  }
}

function onCreateOverlay({ detail: { index } }) {
  for (const a of r.annotations) if (a.type !== 'bookmark' && indexOf(a) === index) r.view.addAnnotation(toOverlay(a))
}
function indexOf(a) {
  if (a._index == null) { try { a._index = r.view.resolveNavigation(a.cfi)?.index } catch { a._index = -1 } }
  return a._index
}
const toOverlay = a => ({ value: a.cfi, color: a.color })
function onDrawAnnotation({ detail: { draw, annotation } }) {
  const c = annotation.color
  // 1-Bit: Markierung = Invertierung (weiß + Differenz-Mischung), Unterstreichung in Tintenfarbe
  if (isBit()) {
    if (c === 'underline') return draw(overlayerMod.underline, { color: themeOf().fg, width: 3 })
    return draw(overlayerMod.highlight, { color: '#ffffff' })
  }
  if (c === 'underline') draw(overlayerMod.underline, { color: COLORS.underline, width: 3 })
  else draw(overlayerMod.highlight, { color: COLORS[c] ?? c })
}
function onShowAnnotation({ detail: { value, range } }) {
  r.annotationClick = Date.now()
  const a = r.annotations.find(x => x.cfi === value)
  if (a) showSelPop(range, a)
}

// PDFs: Markierungen selbst zeichnen, da das Fixed-Layout keinen Overlayer hat.
function drawFixedAnnotations() {
  if (!r.view) return
  for (const [index, doc] of r.fixedDocs ?? []) {
    if (!doc.defaultView?.frameElement?.isConnected) { r.fixedDocs.delete(index); continue }
    doc.querySelector('#ur-hl')?.remove()
    const list = r.annotations.filter(a => a.type !== 'bookmark' && indexOf(a) === index)
    if (!list.length) continue
    const layer = doc.createElement('div')
    layer.id = 'ur-hl'
    layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3'
    const dpr = doc.defaultView.devicePixelRatio || 1
    for (const a of list) {
      try {
        const range = r.view.resolveNavigation(a.cfi).anchor(doc)
        for (const rect of range.getClientRects()) {
          const d = doc.createElement('div')
          const ul = a.color === 'underline'
          const bit = isBit()
          const bg = bit ? (ul ? '#000' : '#fff') : (COLORS[a.color] ?? a.color)
          d.style.cssText = `position:absolute;left:${rect.left * dpr}px;top:${(ul ? rect.bottom - 3 : rect.top) * dpr}px;width:${rect.width * dpr}px;height:${(ul ? 3 : rect.height) * dpr}px;background:${bg};opacity:${ul || bit ? 1 : .35};mix-blend-mode:${bit && !ul ? 'difference' : 'multiply'};border-radius:${bit ? 0 : 2}px`
          layer.append(d)
        }
      } catch (e) { console.warn(e) }
    }
    doc.body.append(layer)
  }
}

/* ---------------- Fußnoten ---------------- */
let footnotes
async function onLink(e) {
  if (!footnotes) {
    const { FootnoteHandler } = await import('../vendor/foliate/footnotes.js')
    footnotes = new FootnoteHandler()
    footnotes.addEventListener('before-render', ({ detail: { view } }) => {
      $('#fn-body').replaceChildren(view)
      $('#fn-pop').hidden = false
      view.renderer.setAttribute('flow', 'scrolled')
      view.renderer.setAttribute('margin', '0px')
      view.renderer.setAttribute('gap', '5%')
      view.renderer.setStyles?.(bookCSS())
    })
    footnotes.addEventListener('render', ({ detail: { view, href, type } }) => {
      $('#fn-title').textContent = type === 'endnote' ? 'Endnote' : 'Fußnote'
      $('#fn-go').onclick = () => { hideFootnote(); r.view.goTo(href) }
    })
  }
  footnotes.handle(r.view.book, e)?.catch(err => { console.warn(err); r.view.goTo(e.detail.href) })
}
function hideFootnote() { $('#fn-pop').hidden = true; $('#fn-body').replaceChildren() }

/* ---------------- Auswahl-Popup ---------------- */
function checkSelection(doc, index) {
  if (r.tts?.state === 'playing') return
  const sel = doc.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return
  const range = sel.getRangeAt(0)
  r.selection = { doc, index, range: range.cloneRange(), text: sel.toString().trim() }
  showSelPop(range, null)
}

function showSelPop(range, annotation) {
  const pop = $('#sel-pop')
  r.selAnnotation = annotation
  if (annotation) r.selection = { text: annotation.text, cfi: annotation.cfi }
  $('[data-sel=delete]', pop).hidden = !annotation
  $('[data-sel=note]', pop).textContent = annotation?.note ? 'Notiz bearbeiten' : 'Notiz'
  pop.hidden = false
  const doc = range.startContainer.ownerDocument
  const frame = doc.defaultView.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
  const rects = [...range.getClientRects()]
  const rr = rects[0] ?? range.getBoundingClientRect()
  const last = rects.at(-1) ?? rr
  const p = pop.getBoundingClientRect()
  let top = frame.top + rr.top - p.height - 10
  if (top < 60) top = frame.top + last.bottom + 10
  let left = frame.left + rr.left + rr.width / 2 - p.width / 2
  left = Math.max(8, Math.min(left, innerWidth - p.width - 8))
  pop.style.top = `${Math.max(8, Math.min(top, innerHeight - p.height - 8))}px`
  pop.style.left = `${left}px`
}
function hideSelPop() { $('#sel-pop').hidden = true; r.selAnnotation = null }

function currentCFI() {
  const s = r.selection
  if (!s) return null
  if (s.cfi) return s.cfi
  return r.view.getCFI(s.index, s.range)
}

async function addHighlight(color, note) {
  const existing = r.selAnnotation
  if (existing) {
    if (color) {
      r.view.deleteAnnotation(toOverlay(existing))
      existing.color = color
    }
    if (note !== undefined) existing.note = note
    touch(existing)
    await db.put('annotations', strip(existing))
    if (!r.fixed) r.view.addAnnotation(toOverlay(existing)); else drawFixedAnnotations()
    return existing
  }
  const cfi = currentCFI()
  if (!cfi) return
  const a = {
    id: uid(), bookId: r.id, type: 'highlight', cfi, color: color || 'yellow', text: r.selection.text.slice(0, 4000),
    note: note || '', chapter: r.loc?.tocItem?.label?.trim() || '', fraction: r.loc?.fraction ?? 0, createdAt: Date.now(),
  }
  touch(a)
  r.annotations.push(a)
  await db.put('annotations', strip(a))
  r.view.deselect()
  if (!r.fixed) r.view.addAnnotation(toOverlay(a)); else drawFixedAnnotations()
  return a
}
const strip = a => Object.fromEntries(Object.entries(a).filter(([k]) => !k.startsWith('_')))

async function deleteAnnotation(a) {
  a.deleted = true
  touch(a)
  await db.put('annotations', strip(a))
  r.annotations = r.annotations.filter(x => x !== a)
  if (a.type !== 'bookmark') { if (r.fixed) drawFixedAnnotations(); else r.view.deleteAnnotation(toOverlay(a)) }
  updateBookmarkButton()
}

async function editNote(a) {
  const { action, data } = await dialog(`
    <h2>Notiz</h2>
    <blockquote style="margin:0;padding-inline-start:10px;border-inline-start:4px solid ${COLORS[a?.color] ?? COLORS.yellow};color:var(--muted)">${esc((a?.text ?? r.selection?.text ?? '').slice(0, 400))}</blockquote>
    <textarea name="note" placeholder="Deine Gedanken …" autofocus>${esc(a?.note ?? '')}</textarea>
    <div class="acts"><button class="btn ghost" value="cancel">Abbrechen</button><button class="btn primary" value="save">Speichern</button></div>`,
  { onOpen: d => d.querySelector('textarea').focus() })
  return action === 'save' ? data.note : null
}

async function onSelAction(act) {
  const s = r.selection
  const text = s?.text ?? ''
  switch (act) {
    case 'note': {
      const a = r.selAnnotation
      hideSelPop()
      const note = await editNote(a)
      if (note === null) return
      r.selAnnotation = a
      await addHighlight(a ? null : 'yellow', note)
      toast('Notiz gespeichert')
      break
    }
    case 'copy':
      try { await navigator.clipboard.writeText(text); toast('Kopiert') } catch { toast('Kopieren nicht erlaubt') }
      break
    case 'define': lookup(text); break
    case 'explain': hideSelPop(); openAIPanel({ tab: 'ask', ask: `Erkläre mir diese Stelle im Zusammenhang der Geschichte: »${text.slice(0, 1200)}«` }); break
    case 'translate':
      openExternal(`https://www.deepl.com/translator#auto/de/${encodeURIComponent(text.slice(0, 1500))}`)
      break
    case 'search': openSearch(text); break
    case 'quote': quoteImage(text); break
    case 'speak':
      if (s?.range) r.tts.start(s.range); else r.tts.start()
      break
    case 'delete': if (r.selAnnotation) await deleteAnnotation(r.selAnnotation); toast('Markierung gelöscht'); break
  }
  if (act !== 'note') { hideSelPop(); if (act !== 'speak') r.view?.deselect() }
}

function openExternal(url) {
  const a = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener' })
  document.body.append(a); a.click(); a.remove()
}

/* ---------------- Wörterbuch ---------------- */
async function lookup(text) {
  const word = text.split(/\s+/).slice(0, 3).join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  const lang = (r.book.language || 'de').slice(0, 2)
  // Satz und Stelle jetzt merken, bevor sich die Auswahl ändert
  const sel = r.selection
  const sentence = sel?.range ? (await import('./vocab.js')).sentenceAround(sel.range) : ''
  let cfi = null
  try { cfi = sel?.range ? r.view.getCFI(sel.index, sel.range) : sel?.cfi ?? null } catch {}
  let def = ''
  const links = `<p style="font-size:14px">Mehr: <a href="https://${lang}.wiktionary.org/wiki/${encodeURIComponent(word)}" target="_blank" rel="noopener">Wiktionary</a> ·
    <a href="https://www.duden.de/suchen/dudenonline/${encodeURIComponent(word)}" target="_blank" rel="noopener">Duden</a> ·
    <a href="https://www.dwds.de/wb/${encodeURIComponent(word)}" target="_blank" rel="noopener">DWDS</a> ·
    <a href="https://${lang}.wikipedia.org/w/index.php?search=${encodeURIComponent(word)}" target="_blank" rel="noopener">Wikipedia</a></p>`
  const done = dialog(`<h2>${esc(word)}</h2><div class="def" id="def-body"><p>Suche Bedeutung …</p></div>${links}
    <div class="acts"><button class="btn ghost" value="ok">Schließen</button><button class="btn primary" value="vocab">Als Vokabel merken</button></div>`)
  const body = document.getElementById('def-body')
  try {
    const res = await fetch(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}?redirect=true`)
    if (!res.ok) throw new Error(res.status)
    const json = await res.json()
    const plain = h => new DOMParser().parseFromString(h, 'text/html').body.textContent
    const langs = Object.keys(json).sort((a, b) => (b === lang) - (a === lang) || (b === 'en') - (a === 'en'))
    def = langs.length ? json[langs[0]].flatMap(e => e.definitions.filter(d => d.definition).slice(0, 2).map(d => plain(d.definition).trim())).slice(0, 2).join('; ') : ''
    if (body) body.innerHTML = langs.slice(0, 3).map(l => json[l].map(e => `
      <p><strong>${esc(e.language)}</strong> · <em>${esc(e.partOfSpeech)}</em></p>
      <ol>${e.definitions.filter(d => d.definition).slice(0, 5).map(d => `<li>${esc(plain(d.definition))}</li>`).join('')}</ol>`).join('')).join('') || '<p>Keine Bedeutung gefunden.</p>'
  } catch {
    if (body) body.innerHTML = `<p>Keine Bedeutung gefunden oder offline. Nutze die Links unten.</p>`
  }
  const { action } = await done
  if (action === 'vocab') {
    const { addCard } = await import('./vocab.js')
    const { isNew } = await addCard({ word, lang, def, sentence, bookId: r.id, bookTitle: r.book.title, cfi })
    toast(isNew ? `„${word}“ ist jetzt in deinen Vokabeln` : `„${word}“ war schon in deinen Vokabeln`)
  }
}

/* ---------------- Lesezeichen ---------------- */
function bookmarkOnPage() {
  const loc = r.loc
  if (!loc) return null
  if (r.fixed) return r.annotations.find(a => a.type === 'bookmark' && indexOf(a) === loc.index)
  if (!loc.range) return null
  let start, end
  try {
    const a = loc.range.cloneRange(); a.collapse(true)
    const b = loc.range.cloneRange(); b.collapse(false)
    start = r.view.getCFI(loc.index, a); end = r.view.getCFI(loc.index, b)
  } catch { return null }
  return r.annotations.find(a => {
    if (a.type !== 'bookmark') return false
    try { return cfiMod.compare(a.cfi, start) >= 0 && cfiMod.compare(a.cfi, end) <= 0 } catch { return false }
  })
}
function updateBookmarkButton() { $('#r-bookmark').classList.toggle('on', !!bookmarkOnPage()) }

async function toggleBookmark() {
  const bm = bookmarkOnPage()
  if (bm) { await deleteAnnotation(bm); return toast('Lesezeichen entfernt') }
  const loc = r.loc
  if (!loc) return
  let cfi = loc.cfi
  try { cfi = cfiMod.collapse(loc.cfi) } catch {}
  const text = (loc.range?.toString() ?? '').trim().slice(0, 160)
  const a = { id: uid(), bookId: r.id, type: 'bookmark', cfi, text, note: '', chapter: loc.tocItem?.label?.trim() || '', fraction: loc.fraction, createdAt: Date.now() }
  if (r.fixed) a._index = loc.index
  touch(a)
  r.annotations.push(a)
  await db.put('annotations', strip(a))
  updateBookmarkButton()
  toast('Lesezeichen gesetzt')
}

/* ---------------- Panels ---------------- */
function renderTOC(body) {
  const toc = r.view.book.toc ?? []
  if (!toc.length) { body.innerHTML = '<p style="color:var(--muted)">Dieses Buch hat kein Inhaltsverzeichnis.</p>'; return }
  const walk = items => `<ul class="toc">${items.map(i => `<li><a href="#" data-href="${esc(i.href)}">${esc(i.label?.trim() || '–')}</a>${i.subitems?.length ? walk(i.subitems) : ''}</li>`).join('')}</ul>`
  body.innerHTML = walk(toc)
  body.onclick = e => {
    const a = e.target.closest('a[data-href]')
    if (!a) return
    e.preventDefault()
    r.view.goTo(a.dataset.href)
    closePanel()
  }
  markCurrentTOC()
}
function markCurrentTOC() {
  const href = r.loc?.tocItem?.href
  for (const a of $$('#panel-body a[data-href]')) {
    const cur = a.dataset.href === href
    a.classList.toggle('cur', cur)
    if (cur) a.scrollIntoView({ block: 'nearest' })
  }
}

function sortByPos(list) {
  return [...list].sort((a, b) => {
    try { return cfiMod.compare(a.cfi, b.cfi) } catch { return (a.fraction ?? 0) - (b.fraction ?? 0) }
  })
}

function renderNotes(body, type) {
  const list = sortByPos(r.annotations.filter(a => type === 'bookmark' ? a.type === 'bookmark' : a.type !== 'bookmark'))
  const head = type === 'bookmark' ? '' : `<div class="mini-row">
      <button class="btn outline" data-x="md">Als Markdown exportieren</button>
      <button class="btn ghost" data-x="copy">Alle kopieren</button></div>`
  body.innerHTML = head + (list.map(a => `
    <div class="note-item" data-id="${esc(a.id)}" style="--c:${COLORS[a.color] ?? 'var(--accent)'}">
      ${a.text ? `<blockquote>${esc(a.text.slice(0, 600))}</blockquote>` : ''}
      ${a.note ? `<p>${esc(a.note)}</p>` : ''}
      <small>${esc(a.chapter || '')}${a.chapter ? ' · ' : ''}${fmtPct(a.fraction)} · ${fmtDate(a.createdAt)}</small>
      <div class="mini-row">
        ${type !== 'bookmark' ? '<button class="btn ghost" data-a="note">Notiz</button>' : ''}
        <button class="btn ghost danger" data-a="del">Löschen</button>
      </div>
    </div>`).join('') || `<p style="color:var(--muted)">${type === 'bookmark' ? 'Noch keine Lesezeichen. Tippe oben auf das Band-Symbol oder drücke B.' : 'Noch keine Markierungen. Wähle Text aus, um ihn farbig zu markieren oder eine Notiz zu schreiben.'}</p>`)
  body.onclick = async e => {
    const x = e.target.closest('[data-x]')?.dataset.x
    if (x) {
      const md = notesMarkdown()
      if (x === 'md') download(new Blob([md], { type: 'text/markdown' }), `${r.book.title} – Notizen.md`)
      else try { await navigator.clipboard.writeText(md); toast('Kopiert') } catch { toast('Kopieren nicht erlaubt') }
      return
    }
    const item = e.target.closest('.note-item')
    if (!item) return
    const a = r.annotations.find(n => n.id === item.dataset.id)
    const act = e.target.closest('[data-a]')?.dataset.a
    if (act === 'del') {
      if (await confirmDialog('Löschen?', 'Diese Markierung wird entfernt.', 'Löschen', true)) { await deleteAnnotation(a); renderNotes(body, type) }
    } else if (act === 'note') {
      const note = await editNote(a)
      if (note !== null) { r.selAnnotation = a; await addHighlight(null, note); r.selAnnotation = null; renderNotes(body, type) }
    } else {
      r.view.goTo(a.cfi)
      closePanel()
    }
  }
}

function notesMarkdown() {
  const list = sortByPos(r.annotations.filter(a => a.type !== 'bookmark'))
  let md = `# ${r.book.title}\n${r.book.author ? `*${r.book.author}*\n` : ''}\n`
  let chapter
  for (const a of list) {
    if (a.chapter && a.chapter !== chapter) { chapter = a.chapter; md += `\n## ${chapter}\n\n` }
    md += `> ${a.text.replace(/\n+/g, ' ')}\n\n`
    if (a.note) md += `${a.note}\n\n`
  }
  return md
}

function openContents(tab = 'toc') {
  r.panelTab = tab
  openPanel([
    { id: 'toc', label: 'Inhalt', render: b => { r.panelTab = 'toc'; renderTOC(b) } },
    { id: 'notes', label: `Notizen (${r.annotations.filter(a => a.type !== 'bookmark').length})`, render: b => { r.panelTab = 'notes'; renderNotes(b, 'note') } },
    { id: 'bookmarks', label: 'Lesezeichen', render: b => { r.panelTab = 'bm'; renderNotes(b, 'bookmark') } },
  ], { active: tab })
}

/* ---------- Suche ---------- */
function openSearch(query = '') {
  openPanel([{ id: 'search', label: 'Suche im Buch', render: b => renderSearch(b, query) }], {
    side: 'right', onClose: () => { r.searchAbort = true; try { r.view?.clearSearch() } catch {} },
  })
}

function renderSearch(body, initial) {
  body.innerHTML = `<form id="s-form" style="display:flex;gap:8px;margin-bottom:8px">
      <input type="search" name="q" value="${esc(initial)}" placeholder="Wort oder Satz" style="flex:1" autofocus>
      <button class="btn primary">Suchen</button></form>
    <div id="s-status" style="font-size:13px;color:var(--muted)"></div><div id="s-res"></div>`
  const form = body.querySelector('#s-form')
  form.onsubmit = e => { e.preventDefault(); runSearch(form.q.value.trim()) }
  form.q.focus()
  if (initial) runSearch(initial)
  body.querySelector('#s-res').onclick = e => {
    const el = e.target.closest('[data-cfi]')
    if (!el) return
    const t = el.dataset.cfi
    r.view.goTo(/^\d+$/.test(t) ? Number(t) : t)
    if (innerWidth < 900) closePanel()
  }
}

async function runSearch(q) {
  const res = $('#s-res'), status = $('#s-status')
  if (!q) return
  res.innerHTML = ''
  r.searchAbort = false
  let count = 0
  const item = (cfi, ex, label) => `<div class="search-res" data-cfi="${esc(cfi)}">${esc(ex.pre)}<mark>${esc(ex.match)}</mark>${esc(ex.post)}${label ? `<small>${esc(label)}</small>` : ''}</div>`
  status.textContent = 'Suche …'
  if (r.isPDF) {
    const pdf = r.view.book.pdf
    const needle = q.toLocaleLowerCase()
    for (let i = 1; i <= pdf.numPages && !r.searchAbort; i++) {
      let text = (await (await pdf.getPage(i)).getTextContent()).items.map(t => t.str).join(' ')
      if (text.trim().length < 20 && r.ocr?.pages?.[i - 1]?.text) text = r.ocr.pages[i - 1].text.replace(/\s+/g, ' ')
      const low = text.toLocaleLowerCase()
      let pos = low.indexOf(needle), html = ''
      while (pos !== -1 && count < 500) {
        count++
        html += item(String(i - 1), { pre: '…' + text.slice(Math.max(0, pos - 50), pos), match: text.slice(pos, pos + q.length), post: text.slice(pos + q.length, pos + q.length + 60) + '…' }, `Seite ${i}`)
        pos = low.indexOf(needle, pos + needle.length)
      }
      if (html) res.insertAdjacentHTML('beforeend', html)
      if (i % 10 === 0) status.textContent = `Suche … Seite ${i} von ${pdf.numPages}`
    }
  } else {
    try {
      for await (const result of r.view.search({ query: q })) {
        if (r.searchAbort) break
        if (result === 'done') break
        if (result.progress != null) { status.textContent = `Suche … ${fmtPct(result.progress)}`; continue }
        if (result.subitems) {
          count += result.subitems.length
          res.insertAdjacentHTML('beforeend', result.subitems.map(s => item(s.cfi, s.excerpt, result.label)).join(''))
        }
      }
    } catch (e) { console.error(e); status.textContent = 'Suche fehlgeschlagen' }
  }
  status.textContent = count ? `${count} Treffer` : 'Keine Treffer'
}

/* ---------- Darstellung ---------- */
function openSettings() {
  openPanel([{ id: 'look', label: 'Schrift & Thema', render: renderSettings }], { side: 'right' })
}
function renderSettings(body) {
  const seg = (key, opts) => `<div class="seg" data-key="${key}">${opts.map(([v, l]) => `<button data-v="${esc(v)}" aria-pressed="${String(settings[key]) === String(v)}">${esc(l)}</button>`).join('')}</div>`
  const range = (key, min, max, step, unit = '') => `<div style="display:flex;gap:10px;align-items:center"><input type="range" data-key="${key}" min="${min}" max="${max}" step="${step}" value="${settings[key]}"><output style="min-width:4.5em;white-space:nowrap;text-align:end">${settings[key]}${unit}</output></div>`
  const at = THEMES[autoTheme()]
  const themeBtns = [['auto', 'Automatisch', `linear-gradient(135deg,${at.bg} 50%,${at.dark ? '#ffffff' : '#1d2120'} 50%)`, at.fg],
    ...Object.entries(THEMES).filter(([, t]) => !t.skin || t.skin === skinOf()).map(([k, t]) => [k, t.label, t.bg, t.fg])]
  body.innerHTML = `<div class="set-grid">
    ${r.fixed ? '' : `<div class="aa-size" role="group" aria-label="Schriftgröße"><button data-size="-1" aria-label="Kleiner">A</button><span>${settings.fontSize} px</span><button data-size="1" aria-label="Größer">A</button></div>`}
    <h3>Thema</h3>
    <div class="seg themes" data-key="theme">${themeBtns.map(([k, l, bg, fg]) => `<button class="theme-card" data-v="${k}" title="${l}" aria-pressed="${settings.theme === k}"><i class="swatch${k === 'auto' ? ' auto' : ''}" style="background:${bg};color:${fg}">Aa</i><span>${l}</span></button>`).join('')}</div>
    ${settings.theme === 'auto' ? `<p class="set-hint">Automatisch passt sich deinem App-Design und dem Hell-/Dunkelmodus an (gerade: ${at.label}).</p>` : ''}
    <div class="set-row"><span>Helligkeit</span>${range('brightness', 40, 100, 5, ' %')}</div>
    ${r.fixed ? `
      <h3>PDF</h3>
      <div class="set-row"><span>Zoom</span>${seg('pdfZoom', [['fit-page', 'Ganze Seite'], ['fit-width', 'Breite'], ['1', '100 %'], ['1.5', '150 %'], ['2', '200 %']])}</div>
      <div class="set-row"><span>Seiten</span>${seg('pdfSpread', [['none', 'Einzelseite'], ['auto', 'Doppelseite']])}</div>
      ${isBit() ? `<div class="set-row"><span>1-Bit-Raster</span>${seg('raster', [['auto', 'An'], ['off', 'Aus']])}</div>` : ''}
      <div class="set-row"><span>Dunkelmodus</span>${seg('pdfInvert', [['true', 'Seiten invertieren'], ['false', 'Original']])}</div>
      ${r.isPDF ? `<div class="set-row"><span>Texterkennung</span><div><button class="btn outline" id="ocr-run" ${r.ocrAbort ? 'disabled' : ''}>${r.ocrAbort ? 'Läuft …' : r.ocr?.done ? 'Erneut erkennen' : 'Text erkennen (OCR)'}</button>
        <p style="font-size:12px;color:var(--muted);margin:6px 0 0">Macht eingescannte Seiten durchsuchbar und markierbar. Läuft offline auf deinem Gerät.</p></div></div>` : ''}
    ` : `
      <h3>Schrift</h3>
      <div class="set-row"><span>Schriftart</span><select data-key="font">${Object.entries(FONTS).map(([k, f]) => `<option value="${k}" ${settings.font === k ? 'selected' : ''}>${f.label}</option>`).join('')}</select></div>
      <div class="set-row"><span>Größe</span>${range('fontSize', 12, 36, 1, ' px')}</div>
      <div class="set-row"><span>Zeilenabstand</span>${range('lineHeight', 1, 2.4, 0.05)}</div>
      <div class="set-row"><span>Blocksatz</span>${seg('justify', [['true', 'An'], ['false', 'Aus']])}</div>
      <div class="set-row"><span>Silbentrennung</span>${seg('hyphenate', [['true', 'An'], ['false', 'Aus']])}</div>
      <h3>Layout</h3>
      <div class="set-row"><span>Seitenwechsel</span><div class="seg" data-pt>${[['slide', 'Gleiten'], ['instant', 'Sofort'], ['scroll', 'Scrollen']].map(([v, l]) => `<button data-pt="${v}" aria-pressed="${pageTurn() === v}">${l}</button>`).join('')}</div></div>
      ${isBit() ? `<div class="set-row"><span>1-Bit-Raster</span>${seg('raster', [['auto', 'Nur Bilder'], ['on', 'Ganze Seite']])}</div>` : ''}
      <div class="set-row"><span>Spalten</span>${seg('columns', [['1', 'Eine'], ['2', 'Zwei, wenn Platz ist']])}</div>
      <div class="set-row"><span>Seitenrand</span>${range('margin', 0, 20, 1, ' %')}</div>
      <div class="set-row"><span>Textbreite</span>${range('maxWidth', 400, 1400, 20, ' px')}</div>
    `}
    <div class="mini-row" style="margin-top:12px"><button class="btn outline" data-reset>Zurücksetzen</button></div>
  </div>`
  const coerce = (key, v) => typeof DEFAULTS[key] === 'number' && key !== 'pdfZoom' ? Number(v) : typeof DEFAULTS[key] === 'boolean' ? v === 'true' : v
  body.onclick = e => {
    const sz = e.target.closest('[data-size]')
    if (sz) { settings.fontSize = Math.max(12, Math.min(36, settings.fontSize + Number(sz.dataset.size))); saveSettings(); applySettings(); renderSettings(body); return }
    if (e.target.closest('[data-reset]')) { settings = { ...DEFAULTS }; saveSettings(); applySettings(); renderSettings(body); return }
    if (e.target.closest('#ocr-run')) { const b = e.target.closest('#ocr-run'); b.disabled = true; b.textContent = 'Läuft …'; startOCR({ fresh: !!r.ocr?.done }); return }
    const pt = e.target.closest('[data-pt]')
    if (pt?.dataset.pt) {
      const v = pt.dataset.pt
      settings.flow = v === 'scroll' ? 'scrolled' : 'paginated'
      settings.animated = v === 'slide'
      for (const x of pt.parentElement.children) x.setAttribute('aria-pressed', x === pt)
      saveSettings(); applySettings(); return
    }
    const b = e.target.closest('.seg button')
    if (!b) return
    const key = b.parentElement.dataset.key
    settings[key] = coerce(key, b.dataset.v)
    for (const x of b.parentElement.children) x.setAttribute('aria-pressed', x === b)
    saveSettings(); applySettings()
    if (key === 'pdfSpread') { const id = r.id, cb = r.onClose; closeBook({ silent: true }).then(() => openBook(id, { onClose: cb })) }
  }
  body.oninput = e => {
    const key = e.target.dataset.key
    if (!key) return
    settings[key] = coerce(key, e.target.value)
    const out = e.target.nextElementSibling
    if (out?.tagName === 'OUTPUT') out.textContent = out.textContent.replace(/^[\d.,]+/, e.target.value)
    clearTimeout(r.setTimer)
    r.setTimer = setTimeout(() => { saveSettings(); applySettings() }, 120)
  }
}

/* ---------------- Auto-Blättern ---------------- */
function toggleAuto() { r.auto ? stopAuto() : startAuto() }
function startAuto() {
  if (!r.view) return
  r.auto = { last: Date.now() }
  r.auto.timer = setInterval(() => {
    if (!r.view || document.visibilityState !== 'visible' || !$('#sel-pop').hidden || panelOpen()) { if (r.auto) r.auto.last = Date.now(); return }
    const sec = Number($('#auto-sec').value) || 30
    if (Date.now() - r.auto.last < sec * 1000) return
    if ((r.loc?.fraction ?? 0) >= 0.999) { stopAuto(); return toast('Ende des Buchs erreicht') }
    r.auto.last = Date.now()
    r.view.next()
  }, 500)
  $('#auto-bar').hidden = false
  $('#r-auto').classList.add('on')
  toast('Auto-Blättern an. Jede manuelle Seite setzt den Zähler zurück.')
}
function stopAuto() {
  if (!r.auto) return
  clearInterval(r.auto.timer)
  r.auto = null
  $('#auto-bar').hidden = true
  $('#r-auto').classList.remove('on')
}

/* ---------------- Zitat als Bild ---------------- */
async function quoteImage(text) {
  if (isBit()) return quoteImageBit(text)
  const W = 1080, H = 1350, pad = 96
  const cs = getComputedStyle(document.documentElement)
  const v = n => cs.getPropertyValue(n).trim()
  const display = v('--display') || 'Georgia, serif'
  const bg = cssColor('var(--brand)'), accent = cssColor('var(--accent)')
  try { await document.fonts.ready } catch {}
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const g = c.getContext('2d')
  const grad = g.createLinearGradient(0, 0, W, H)
  grad.addColorStop(0, bg)
  grad.addColorStop(1, '#0b0f0e')
  g.fillStyle = grad
  g.fillRect(0, 0, W, H)
  g.fillStyle = accent
  g.beginPath(); g.moveTo(W - 210, 0); g.lineTo(W - 130, 0); g.lineTo(W - 130, 170); g.lineTo(W - 170, 140); g.lineTo(W - 210, 170); g.closePath(); g.fill()
  g.font = `700 260px ${display}`
  g.fillStyle = 'rgba(255,255,255,.18)'
  g.fillText('„', pad - 20, 300)
  const quote = text.replace(/\s+/g, ' ').trim().slice(0, 700)
  const wrap = size => {
    g.font = `500 ${size}px ${display}`
    const words = quote.split(' '), lines = []
    let line = ''
    for (const w of words) {
      const t = line ? `${line} ${w}` : w
      if (g.measureText(t).width > W - pad * 2 && line) { lines.push(line); line = w } else line = t
    }
    if (line) lines.push(line)
    return lines
  }
  let size = 72, lines = wrap(size)
  while (size > 30 && lines.length * size * 1.3 > H - 560) lines = wrap(size -= 4)
  g.fillStyle = '#ffffff'
  g.textBaseline = 'top'
  const top = 330 + Math.max(0, (H - 560 - lines.length * size * 1.3) / 2)
  lines.forEach((l, i) => g.fillText(l, pad, top + i * size * 1.3))
  g.fillStyle = accent
  g.fillRect(pad, H - 230, 90, 8)
  g.fillStyle = '#ffffff'
  g.font = `700 40px ${display}`
  g.fillText(r.book.title.slice(0, 48), pad, H - 196)
  g.font = `400 32px ${display}`
  g.fillStyle = 'rgba(255,255,255,.75)'
  if (r.book.author) g.fillText(r.book.author.slice(0, 60), pad, H - 140)
  g.font = `600 26px ${display}`
  g.fillStyle = 'rgba(255,255,255,.5)'
  g.fillText('Lesezeichen', pad, H - 80)
  return showQuote(c)
}

// 1-Bit-Zitat: Fenster mit Streifen-Titelleiste, Pixelschrift, danach hart auf Schwarz/Weiß geschwellt.
async function quoteImageBit(text) {
  const W = 1080, H = 1350, S = 4 // S = Größe eines „Pixels“
  try { await document.fonts.load('700 40px "Pixelify Sans"'); await document.fonts.load('400 40px "IBM Plex Mono"') } catch {}
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const g = c.getContext('2d')
  // Schreibtisch-Raster
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H)
  g.fillStyle = '#000'
  for (let y = 0; y < H; y += S * 3) for (let x = 0; x < W; x += S * 3) g.fillRect(x, y, S, S)
  // Fenster + harter Schatten
  const x0 = 72, y0 = 96, w = W - 144, h = H - 230
  g.fillRect(x0 + 16, y0 + 16, w, h)
  g.fillStyle = '#fff'; g.fillRect(x0, y0, w, h)
  g.fillStyle = '#000'
  g.lineWidth = 6; g.strokeRect(x0 + 3, y0 + 3, w - 6, h - 6)
  // Titelleiste mit Streifen
  for (let y = y0 + 22; y < y0 + 78; y += 10) g.fillRect(x0 + 18, y, w - 36, 4)
  g.fillRect(x0, y0 + 96, w, 6)
  const label = r.book.title.slice(0, 34)
  g.font = '700 40px "Pixelify Sans", monospace'
  const lw = g.measureText(label).width + 48
  g.fillStyle = '#fff'; g.fillRect(W / 2 - lw / 2, y0 + 14, lw, 72)
  g.fillStyle = '#000'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(label, W / 2, y0 + 52)
  // Zitat
  g.textAlign = 'left'; g.textBaseline = 'top'
  const quote = `„${text.replace(/\s+/g, ' ').trim().slice(0, 600)}“`
  const maxW = w - 120
  const wrap = size => {
    g.font = `400 ${size}px "IBM Plex Mono", monospace`
    const lines = []; let line = ''
    for (const word of quote.split(' ')) {
      const t = line ? `${line} ${word}` : word
      if (g.measureText(t).width > maxW && line) { lines.push(line); line = word } else line = t
    }
    if (line) lines.push(line)
    return lines
  }
  let size = 56, lines = wrap(size)
  while (size > 26 && lines.length * size * 1.4 > h - 330) lines = wrap(size -= 2)
  lines.forEach((l, i) => g.fillText(l, x0 + 60, y0 + 150 + i * size * 1.4))
  // Fußzeile im Fenster
  g.fillRect(x0 + 60, y0 + h - 150, w - 120, 4)
  g.font = '700 38px "Pixelify Sans", monospace'
  g.fillText(r.book.author ? r.book.author.slice(0, 40) : 'Unbekannt', x0 + 60, y0 + h - 120)
  g.font = '400 28px "IBM Plex Mono", monospace'
  g.fillText(`${fmtPct(r.loc?.fraction ?? 0)} gelesen`, x0 + 60, y0 + h - 70)
  g.font = '700 34px "Pixelify Sans", monospace'
  g.fillStyle = '#fff'; g.fillRect(x0, H - 104, 290, 56)
  g.fillStyle = '#000'; g.fillText('Lesezeichen', x0 + 16, H - 96)
  // Alles hart schwellen: kein einziges Graupixel
  const img = g.getImageData(0, 0, W, H), d = img.data
  for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2] < 382 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255 }
  g.putImageData(img, 0, 0)
  return showQuote(c)
}

async function showQuote(c) {
  const blob = await new Promise(res => c.toBlob(res, 'image/png'))
  const url = URL.createObjectURL(blob)
  const file = new File([blob], `Zitat – ${r.book.title}.png`.replace(/[\\/:*?"<>|]/g, ''), { type: 'image/png' })
  const canShare = navigator.canShare?.({ files: [file] })
  const { action } = await dialog(`<h2>Zitat als Bild</h2>
    <img src="${url}" alt="Vorschau des Zitat-Bilds" style="width:100%;border-radius:var(--card-r,12px)">
    <div class="acts"><button class="btn ghost" value="cancel">Schließen</button>
    ${canShare ? '<button class="btn outline" value="share">Teilen</button>' : ''}
    <button class="btn primary" value="save">Herunterladen</button></div>`)
  if (action === 'save') download(blob, file.name)
  if (action === 'share') navigator.share({ files: [file], title: r.book.title }).catch(() => {})
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/* ---------------- Tastatur & Bedienelemente ---------------- */
function onKey(e) {
  if (!r.view || r.focus || e.target.closest?.('input, textarea, select, dialog')) return
  if (document.querySelector('#dlg[open]') || Date.now() - (globalThis.__dlgClosedAt || 0) < 400) return
  if (!$('#r-menu').hidden && e.key === 'Escape') { $('#r-menu').hidden = true; $('#r-more').setAttribute('aria-expanded', 'false'); return }
  r.lastActive = Date.now()
  const k = e.key
  if (k === 'ArrowLeft' || k === 'PageUp' || (k === ' ' && e.shiftKey)) { e.preventDefault(); r.view.goLeft() }
  else if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') { e.preventDefault(); r.view.goRight() }
  else if (k === 'Escape') { if (!$('#fn-pop').hidden) hideFootnote(); else if (!$('#sel-pop').hidden) hideSelPop(); else if (panelOpen()) closePanel(); else closeBook() }
  else if (e.ctrlKey || e.metaKey || e.altKey) return
  else if (k === 't' || k === 'T') openContents()
  else if (k === '/') { e.preventDefault(); openSearch() }
  else if (k === 'b' || k === 'B') toggleBookmark()
  else if (k === 'r' || k === 'R') r.tts.toggle()
  else if (k === 'a' || k === 'A') openSettings()
  else if (k === 'f' || k === 'F') toggleFullscreen()
  else if (k === 'n' || k === 'N') openContents('notes')
  else if (k === 'p' || k === 'P') toggleAuto()
  else if (k === 'k' || k === 'K') openAIPanel()
  else if (k === 'w' || k === 'W') openFocus()
  else if (k === '?') showHelp()
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  else document.documentElement.requestFullscreen?.().catch(() => toast('Vollbild nicht verfügbar'))
}

export function initReader() {
  $('#r-back').onclick = () => closeBook()
  $('#fn-close').onclick = hideFootnote
  $('#r-toc').onclick = () => openContents()
  $('#r-ai').onclick = () => openAIPanel()
  // ⋯-Menü
  const menuEl = $('#r-menu'), moreBtn = $('#r-more')
  const setMenu = open => { menuEl.hidden = !open; moreBtn.setAttribute('aria-expanded', open) }
  moreBtn.onclick = e => { e.stopPropagation(); setMenu(menuEl.hidden); if (!menuEl.hidden) { $('#r-tts').classList.toggle('on', r.tts?.state === 'playing'); $('#r-auto').classList.toggle('on', !!r.auto) } }
  menuEl.addEventListener('click', () => setMenu(false))
  document.addEventListener('pointerdown', e => { if (!menuEl.hidden && !e.target.closest('#r-menu, #r-more')) setMenu(false) })
  $('#r-help').onclick = () => showHelp()
  $('#r-rsvp').onclick = () => openFocus()
  $('#r-search').onclick = () => openSearch()
  $('#r-bookmark').onclick = toggleBookmark
  $('#r-settings').onclick = openSettings
  $('#r-tts').onclick = () => r.tts?.toggle()
  $('#r-auto').onclick = toggleAuto
  $('#auto-stop').onclick = stopAuto
  const sec = $('#auto-sec'), secV = $('#auto-sec-v')
  try { sec.value = localStorage.getItem('autoSec') || 30 } catch {}
  secV.textContent = `${sec.value} s`
  sec.oninput = () => { secV.textContent = `${sec.value} s`; try { localStorage.setItem('autoSec', sec.value) } catch {} }
  $('#tap-left').onclick = () => r.view?.goLeft()
  $('#tap-right').onclick = () => r.view?.goRight()
  $('#r-progress').addEventListener('input', e => {
    clearTimeout(r.slideTimer)
    r.slideTimer = setTimeout(() => r.view?.goToFraction(parseFloat(e.target.value)), 60)
  })
  $('#sel-pop').addEventListener('click', e => {
    const c = e.target.closest('[data-color]')?.dataset.color
    if (c) { addHighlight(c).then(() => hideSelPop()); return }
    const act = e.target.closest('[data-sel]')?.dataset.sel
    if (act) onSelAction(act)
  })
  $('#tts-bar').addEventListener('click', e => {
    const a = e.target.closest('[data-tts]')?.dataset.tts
    if (a === 'opts') { const bar = $('#tts-bar'); bar.classList.toggle('opts-open'); e.target.closest('[data-tts]').setAttribute('aria-expanded', bar.classList.contains('opts-open')); return }
    if (a) r.tts?.[a]()
  })
  document.addEventListener('keydown', e => { if (!$('#reader').hidden) onKey(e) })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => settings.theme === 'auto' && applySettings())
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && r.view) saveProgress() })
  $('#viewer').addEventListener('wheel', onWheel, { passive: true })
}

// Mausrad blättert im Seitenmodus
function onWheel(e) {
  if (!r.view || settings.flow !== 'paginated' || r.fixed) return
  if (Math.abs(e.deltaY) < 20 || r.wheelLock) return
  r.wheelLock = true
  setTimeout(() => (r.wheelLock = false), 350)
  e.deltaY > 0 ? r.view.next() : r.view.prev()
}

/* ---------- Texterkennung (OCR) ---------- */
let ocrMod
async function offerOCR(id) {
  if (r.ocr?.done || !r.view?.book?.pdf) return
  if (r.ocr?.pages?.length) return startOCR() // angefangen: still weitermachen
  if (await getSetting('ocrAsked:' + id, false)) return
  if (!await ocrMod.looksScanned(r.view.book.pdf)) return
  await setSetting('ocrAsked:' + id, true)
  if (r.id !== id) return
  const ok = await confirmDialog('Eingescanntes PDF', 'Dieses PDF besteht aus Bildern, deshalb kannst du darin nicht suchen oder markieren. Soll Lesezeichen den Text erkennen? Das läuft auf deinem Gerät im Hintergrund, du kannst dabei weiterlesen.', 'Text erkennen')
  if (ok && r.id === id) startOCR()
}

async function startOCR({ fresh = false } = {}) {
  if (!r.view?.book?.pdf || r.ocrAbort) return
  ocrMod ??= await import('./ocr.js')
  const id = r.id, ac = new AbortController()
  r.ocrAbort = ac
  if (fresh) { await setSetting(ocrMod.ocrKey(id), null); r.ocr = null }
  const lang = ocrMod.langFor(r.book)
  try {
    const state = await ocrMod.runOCR({
      id, pdf: r.view.book.pdf, lang, signal: ac.signal,
      onStatus: msg => { if (r.id === id) toast(msg, 60000) },
      onPage: (i, page, done, total) => {
        if (r.id !== id) return
        r.ocr ??= { lang, pages: [] }
        r.ocr.pages[i] = page
        toast(`Texterkennung: ${done} von ${total} Seiten`, 60000)
        const doc = r.fixedDocs?.get(i)
        if (doc && ocrMod.injectOCR(doc, page)) drawFixedAnnotations()
      },
    })
    if (r.id === id && !ac.signal.aborted) {
      r.ocr = state
      toast('Text erkannt. Du kannst jetzt suchen und markieren.', 4000)
    }
  } catch (e) {
    console.error(e)
    if (r.id === id) toast('Texterkennung fehlgeschlagen: ' + e.message, 6000)
  } finally {
    if (r.ocrAbort === ac) r.ocrAbort = null
  }
}

/* ---------- Bedienung erklären ---------- */
function showHelp() {
  const row = (k, t) => `<tr><td><kbd>${k}</kbd></td><td>${t}</td></tr>`
  dialog(`<h2>Bedienung</h2>
    <div class="help-touch">
      <div><b>Links tippen</b><span>zurückblättern</span></div>
      <div><b>Mitte tippen</b><span>Leisten ein- und ausblenden</span></div>
      <div><b>Rechts tippen</b><span>weiterblättern</span></div>
    </div>
    <p style="color:var(--muted);font-size:14px">Wischen blättert ebenfalls. Text lange drücken oder markieren öffnet Farben, Notiz, Wörterbuch und mehr.</p>
    <h3>Tastatur</h3>
    <table class="help-keys">${row('← →', 'Blättern')}${row('Leertaste', 'Weiterblättern')}${row('T', 'Inhalt')}${row('N', 'Notizen')}${row('/', 'Suchen')}${row('B', 'Lesezeichen')}${row('A', 'Schrift und Thema')}${row('R', 'Vorlesen')}${row('W', 'Fokus-Lesen')}${row('P', 'Auto-Blättern')}${row('K', 'KI-Lesehilfe')}${row('F', 'Vollbild')}${row('Esc', 'Zur Bibliothek')}</table>
    <div class="acts"><button class="btn primary" value="ok">Verstanden</button></div>`)
}

// Einmaliger, nicht blockierender Hinweis beim ersten Buch
let coachOff = null
function showCoach() {
  try { if (localStorage.getItem('coachDone')) return; localStorage.setItem('coachDone', '1') } catch { return }
  const el = document.createElement('div')
  el.className = 'coach'
  el.innerHTML = `<div class="cc" role="note"><strong>So liest du</strong><p><b>Links oder rechts tippen</b> blättert um.</p><p><b>In die Mitte tippen</b> blendet die Leisten ein und aus.</p><button type="button">Verstanden</button></div>`
  el.querySelector('button').onclick = () => off()
  $('#reader').append(el)
  const off = () => { coachOff = null; el.classList.add('out'); setTimeout(() => el.remove(), 400); removeEventListener('keydown', off, true); }
  coachOff = off
  setTimeout(off, 14000)
  addEventListener('keydown', off, true)
}

/* ---------- Fokus-Lesen ---------- */
async function openFocus() {
  if (!r.view || r.focus) return
  stopAuto(); r.tts?.stop(); hideSelPop(); closePanel()
  const { FocusReader } = await import('./rsvp.js')
  const id = r.id
  r.focus = new FocusReader({
    view: r.view, loc: r.loc, isPDF: r.isPDF, ocrText: r.ocr?.pages?.map(p => p?.text ?? ''),
    onExit: async target => {
      r.focus = null
      globalThis.__dlgClosedAt = Date.now()
      if (target != null && r.id === id && r.view) await r.view.goTo(target)
    },
  })
  if (!await r.focus.start()) { r.focus = null; toast('Hier gibt es keinen Text zum Fokus-Lesen.') }
}

/* ---------- KI ---------- */
const aiContext = () => ({ id: r.id, view: r.view, book: r.book, loc: r.loc, isPDF: r.isPDF, ocrText: r.ocr?.pages?.map(p => p?.text ?? '') })
async function openAIPanel(opts) {
  if (!r.view) return
  const { openAI } = await import('./ai.js')
  return openAI(aiContext(), opts)
}

export const isReading = () => !!r.view
