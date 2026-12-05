// Schnitt: Das Buch entlang eines Fadens neu schneiden.
//
// Ein Faden ist eine Figur, ein Ort oder irgendein Wort. Lesezeichen liest das
// ganze Buch lokal (ohne Dienst, ohne Schlüssel), findet die Namen darin und
// setzt aus allen Stellen eines Fadens ein neues, durchgehend lesbares Buch
// zusammen: nur Crampas. Nur das Meer. Nur da, wo Effi und Crampas sich begegnen.
// Die Partitur oben zeigt, wo der Faden durchs Buch läuft; alles jenseits der
// eigenen Lesefront bleibt verhüllt, bis man es ausdrücklich aufdeckt.
import { db, getSetting, setSetting } from './db.js'
import { $, esc, toast } from './ui.js'

const IDX_VERSION = 2
const PALETTE = ['#d9962b', '#2f9a8c', '#c8507a', '#5b6fd6', '#7f9a2a', '#b5643a']
const BLOCK = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,dd,dt,pre,td,th,figcaption'
const HEAD = 'h1,h2,h3,h4,h5,h6'
const CHARS_PER_PAGE = 1800
const CHARS_PER_MIN = 1300
const BINS = 140

const S = {
  api: null, idx: null, building: null, id: null,
  threads: [], mode: 'any', spoilers: false, front: 0, names: null,
  hits: new Map(), // Faden-Wort -> Set von Einheiten
}
globalThis.__schnitt = S

const norm = s => s.replace(/\s+/g, ' ').trim()
const yieldUI = () => new Promise(r => setTimeout(r))

/* ---------------- Index: das ganze Buch als Folge von Absätzen ---------------- */
async function buildIndex(onProgress) {
  const { view, id } = S.api
  const cached = await getSetting(`schnitt:${id}`, null)
  if (cached?.v === IDX_VERSION) return cached
  const book = view.book
  const units = []
  if (book.pdf) {
    const pdf = book.pdf, n = pdf.numPages
    for (let p = 1; p <= n; p++) {
      const text = norm((await (await pdf.getPage(p)).getTextContent()).items.map(t => t.str).join(' '))
      // Seiten in satzweise Häppchen teilen, damit der Schnitt lesbar bleibt
      const parts = text.match(/[^.!?]+[.!?»«"“”]*\s*/g) ?? []
      let chunk = '', off = 0
      const flush = () => {
        if (!chunk.trim()) return
        units.push({ s: p - 1, t: chunk.trim(), c: String(p - 1), f: (p - 1 + off / Math.max(1, text.length)) / n, ch: `Seite ${p}` })
        off += chunk.length; chunk = ''
      }
      for (const part of parts) { chunk += part; if (chunk.length > 420) flush() }
      flush()
      onProgress?.(p / n)
      if (p % 5 === 0) await yieldUI()
    }
  } else {
    const fr = view.getSectionFractions()
    const sections = book.sections
    for (const [i, sec] of sections.entries()) {
      onProgress?.(i / sections.length)
      if (!sec.createDocument || sec.linear === 'no') continue
      let doc
      try { doc = await sec.createDocument() } catch (e) { console.warn('Schnitt', e); continue }
      const body = doc.body ?? doc.documentElement
      let blocks = [...body.querySelectorAll(BLOCK)].filter(el => !el.querySelector(BLOCK))
      if (!blocks.length) blocks = [body]
      const texts = blocks.map(el => norm(el.textContent ?? ''))
      const total = texts.reduce((a, t) => a + t.length, 0) || 1
      const f0 = fr[i] ?? i / sections.length, f1 = fr[i + 1] ?? (i + 1) / sections.length
      let off = 0
      for (const [k, el] of blocks.entries()) {
        const t = texts[k]
        if (!t) continue
        const range = doc.createRange()
        range.selectNodeContents(el)
        let c = null, ch = ''
        try { c = view.getCFI(i, range) } catch {}
        try { ch = norm(view.getProgressOf(i, range)?.tocItem?.label ?? '') } catch {}
        if (c) units.push({ s: i, t, c, f: f0 + (f1 - f0) * (off / total), ch, h: el.matches?.(HEAD) ? 1 : 0 })
        off += t.length
      }
      await yieldUI()
    }
  }
  const idx = { v: IDX_VERSION, units, lang: (S.api.book.language || 'de').slice(0, 2) }
  idx.names = suggestNames(idx)
  setSetting(`schnitt:${id}`, idx).catch(() => {})
  return idx
}

async function ensureIndex(onProgress) {
  if (S.idx && S.id === S.api.id) return S.idx
  if (S.building && S.id === S.api.id) return S.building
  S.id = S.api.id
  S.building = buildIndex(onProgress).then(idx => { if (S.id === S.api.id) S.idx = idx; S.building = null; return idx })
  return S.building
}

/* ---------------- Namen finden, rein aus dem Text ---------------- */
// Eigennamen stehen groß mitten im Satz, kommen nie klein vor und haben selten
// einen Artikel direkt davor („die Hand“, aber nur „Effi“). Das reicht, um in
// deutschen Romanen Figuren und Orte von gewöhnlichen Substantiven zu trennen.
const DET = new Set(`der die das den dem des ein eine einen einem einer eines kein keine keinen keinem keiner mein meine meinen meinem meiner dein deine sein seine seinen seinem seiner ihr ihre ihren ihrem ihrer unser unsere euer eure dieser diese dieses diesen diesem jener jene jenes jeden jeder jedes jedem alle allen aller viele vielen vom zum zur im am beim ins ans aufs welche welcher welches solche solcher manche mancher etwas nichts viel wenig wenige wenigen einige einigen paar zwei drei vier fünf sechs sieben acht neun zehn zwölf zwanzig hundert gott guter guten bester besten großer großen
the a an my his her their its our your this that these those some any no every each two three four five six seven eight nine ten`.split(/\s+/))
const STOP = new Set(`Sie Ihnen Ihr Ihre Ihrer Ihrem Ihren Ihres Du Dich Dir Dein Deine Euch Euer Herr Herrn Frau Fräulein Gott Ja Nein Und Aber Ach So Nun Da Was Wie Wer Wo Ich Er Es Wir Ihr Das Die Der Den Dem Des In Im Mit Als Auf Für Nicht Ein Eine Doch Na Gut Freilich Also Oh Kapitel Teil Buch Dank Laune Gnaden
I Mr Mrs Miss Ms Sir Lady Lord Dr St Chapter Book Part The A An And But Oh Yes No God`.split(/\s+/))
const TOKEN = /[\p{Lu}\p{Ll}][\p{L}\p{M}'’-]*|[.!?»«„“"”:;—–()]/gu

function suggestNames(idx) {
  const cap = new Map(), det = new Map(), start = new Map(), low = new Map(), spread = new Map()
  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1)
  const units = idx.units
  for (const [ui, u] of units.entries()) {
    if (u.h) continue
    const toks = u.t.match(TOKEN) ?? []
    let prev = '.'
    for (const w of toks) {
      if (!/\p{L}/u.test(w[0])) { prev = w; continue }
      if (w[0] === w[0].toLowerCase()) { inc(low, w[0].toUpperCase() + w.slice(1)); prev = w; continue }
      inc(cap, w)
      if ('.!?»«„“"”:;—–('.includes(prev)) inc(start, w)
      if (DET.has(prev.toLowerCase())) inc(det, w)
      const sp = spread.get(w) ?? new Set(); sp.add(Math.floor(u.f * 20)); spread.set(w, sp)
      prev = w
    }
  }
  const out = []
  for (const [w, n] of cap) {
    if (n < 5 || STOP.has(w) || w.length < 2) continue
    if ((low.get(w) || 0) > n * 0.05) continue
    if ((start.get(w) || 0) > n * 0.6) continue
    if ((det.get(w) || 0) / n >= 0.15) continue
    out.push({ w, n })
  }
  // Genitive zusammenfassen: „Effis“ zählt für „Effi“
  const byW = new Map(out.map(x => [x.w, x]))
  for (const x of out) {
    const base = x.w.replace(/(s|’s|'s)$/, '')
    if (base !== x.w && byW.has(base)) { byW.get(base).n += x.n; x.merged = true }
  }
  return out.filter(x => !x.merged).sort((a, b) => b.n - a.n).slice(0, 40)
}

/* ---------------- Fäden ---------------- */
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function matcher(word) {
  const w = reEsc(word.trim())
  const isName = /^\p{Lu}/u.test(word)
  const suffix = isName ? "(?:s|'s|’s)?" : '(?:e|en|er|ern|es|n|s)?'
  return new RegExp(`(?<![\\p{L}\\p{N}])${w}${suffix}(?![\\p{L}\\p{N}])`, isName ? 'gu' : 'giu')
}
function hitsOf(word) {
  if (S.hits.has(word)) return S.hits.get(word)
  const re = matcher(word)
  const set = new Set()
  for (const [i, u] of S.idx.units.entries()) { re.lastIndex = 0; if (re.test(u.t)) set.add(i) }
  S.hits.set(word, set)
  return set
}

async function loadThreads() {
  const saved = await getSetting(`faeden:${S.api.id}`, null)
  S.threads = saved?.threads ?? []
  S.mode = saved?.mode ?? 'any'
  S.spoilers = false
}
const saveThreads = () => setSetting(`faeden:${S.api.id}`, { threads: S.threads, mode: S.mode })

function addThread(word) {
  word = norm(word).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  if (!word || word.length > 40) return false
  if (S.threads.some(t => t.w.toLowerCase() === word.toLowerCase())) return true
  const used = new Set(S.threads.map(t => t.c))
  const c = PALETTE.find(p => !used.has(p)) ?? PALETTE[S.threads.length % PALETTE.length]
  if (S.threads.length >= 6) S.threads.shift()
  S.threads.push({ w: word, c })
  saveThreads()
  return true
}
function removeThread(word) {
  S.threads = S.threads.filter(t => t.w !== word)
  if (S.threads.length < 2) S.mode = 'any'
  saveThreads()
}

// Welche Absätze gehören in den Schnitt?
function cut() {
  const units = S.idx.units
  const sets = S.threads.map(t => hitsOf(t.w))
  if (!sets.length) return []
  const union = new Set(sets.flatMap(s => [...s]))
  let list = [...union].sort((a, b) => a - b)
  if (S.mode === 'all' && sets.length > 1) {
    // Begegnung: alle Fäden innerhalb von ±2 Absätzen desselben Abschnitts
    const W = 2
    list = list.filter(i => sets.every(set => {
      for (let j = i - W; j <= i + W; j++) if (set.has(j) && units[j]?.s === units[i].s) return true
      return false
    }))
  }
  return list.filter(i => !units[i].h)
}

/* ---------------- Oberfläche ---------------- */
let root
function el() {
  if (root) return root
  root = document.createElement('section')
  root.id = 'schnitt'
  root.className = 'schnitt'
  root.hidden = true
  root.setAttribute('aria-label', 'Schnitt')
  root.innerHTML = `
    <header class="sn-head">
      <button class="btn ghost icon" data-sn="close" title="Zurück zum Buch (Esc)"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg></button>
      <div class="sn-title"><strong>Schnitt</strong><span id="sn-sub"></span></div>
      <label class="sn-spoil" title="Auch zeigen, was du noch nicht gelesen hast"><input type="checkbox" id="sn-spoil"> Ungelesenes aufdecken</label>
    </header>
    <div class="sn-desk">
      <div class="sn-threads" id="sn-threads"></div>
      <div class="sn-score" id="sn-score"></div>
      <div class="sn-suggest" id="sn-suggest"></div>
    </div>
    <div class="sn-scroll" id="sn-scroll"><article class="sn-cut" id="sn-cut"></article></div>
    <div class="sn-tip" id="sn-tip" hidden></div>`
  $('#reader').append(root)
  root.addEventListener('click', onClick)
  root.querySelector('#sn-spoil').addEventListener('change', e => { S.spoilers = e.target.checked; render({ keepScroll: true }) })
  root.querySelector('#sn-score').addEventListener('pointermove', onScoreHover)
  root.querySelector('#sn-score').addEventListener('pointerleave', () => { $('#sn-tip').hidden = true })
  // Auf kleinen Bildschirmen klappt die Werkbank beim Lesen zusammen
  root.querySelector('#sn-scroll').addEventListener('scroll', e => {
    const y = e.target.scrollTop
    if (y > 60) root.classList.add('compact'); else if (y < 8) root.classList.remove('compact')
  }, { passive: true })
  root.addEventListener('submit', e => {
    e.preventDefault()
    const input = e.target.querySelector('input')
    if (addThread(input.value)) { input.value = ''; render() }
  })
  return root
}

export const schnittOpen = () => !!root && !root.hidden

export async function openSchnitt({ word, scrollToNow = true } = {}) {
  if (!S.api?.view) return
  el().hidden = false
  root.classList.add('loading')
  $('#sn-cut').innerHTML = '<p class="sn-wait">Lese das Buch <b id="sn-pct">0 %</b> …</p>'
  $('#sn-threads').innerHTML = ''; $('#sn-score').innerHTML = ''; $('#sn-suggest').innerHTML = ''
  S.front = await S.api.front()
  await ensureIndex(p => { const x = $('#sn-pct'); if (x) x.textContent = `${Math.round(p * 100)} %` })
  root.classList.remove('loading')
  if (word) addThread(word)
  $('#sn-spoil').checked = S.spoilers
  render({ scrollToNow })
}
export function closeSchnitt() { if (root) root.hidden = true; $('#sn-tip') && ($('#sn-tip').hidden = true) }

function sparkline(set, w = 64, h = 14) {
  const bins = new Array(24).fill(0), units = S.idx.units
  for (const i of set) bins[Math.min(23, Math.floor(units[i].f * 24))]++
  const max = Math.max(1, ...bins)
  const fb = S.spoilers ? 24 : Math.ceil(S.front * 24)
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true">${bins.map((v, b) => b < fb
    ? `<rect x="${b * w / 24}" y="${h - Math.max(1, v / max * h)}" width="${w / 24 - .6}" height="${Math.max(1, v / max * h)}"/>`
    : `<rect class="veil" x="${b * w / 24}" y="${h - 2}" width="${w / 24 - .6}" height="2"/>`).join('')}</svg>`
}

function render({ keepScroll, scrollToNow } = {}) {
  const idx = S.idx, units = idx.units
  const title = S.api.book.title
  root.style.setProperty('--book-font', S.api.look().font || 'Georgia, "Iowan Old Style", serif')
  // Fäden
  $('#sn-threads').innerHTML = S.threads.map(t => `
    <span class="sn-chip on" style="--c:${t.c}"><i></i>${esc(t.w)}<small>${countVisible(hitsOf(t.w))}</small>
      <button data-sn="rm" data-w="${esc(t.w)}" aria-label="${esc(t.w)} entfernen">×</button></span>`).join('') +
    `<form class="sn-add"><input type="text" placeholder="${S.threads.length ? '+ Faden' : 'Figur, Ort oder Wort …'}" aria-label="Faden hinzufügen" list="sn-names" autocomplete="off"></form>
     <datalist id="sn-names">${(idx.names ?? []).map(n => `<option value="${esc(n.w)}">`).join('')}</datalist>` +
    (S.threads.length > 1 ? `<div class="seg sn-mode" role="group" aria-label="Schnittart">
      <button data-sn="mode" data-v="any" aria-pressed="${S.mode === 'any'}">Jeder Faden</button>
      <button data-sn="mode" data-v="all" aria-pressed="${S.mode === 'all'}">Nur Begegnungen</button></div>` : '')

  // Vorschläge: ohne Faden groß, mit Faden als eine Zeile
  root.querySelector('.sn-desk').classList.toggle('has', S.threads.length > 0)
  const taken = new Set(S.threads.map(t => t.w))
  const names = (idx.names ?? []).filter(n => !taken.has(n.w)).filter(n => S.spoilers || [...hitsOf(n.w)].some(i => units[i].f <= S.front + 1e-6))
  $('#sn-suggest').innerHTML = names.length ? `<span class="sn-lbl">${S.threads.length ? 'Weitere Fäden' : 'Figuren und Orte in diesem Buch'}</span>` +
    names.slice(0, S.threads.length ? 12 : 24).map(n => `<button class="sn-chip" data-sn="add" data-w="${esc(n.w)}">${esc(n.w)}${sparkline(hitsOf(n.w))}</button>`).join('') : ''

  renderScore()

  const cutEl = $('#sn-cut'), scroller = $('#sn-scroll')
  const prevTop = scroller.scrollTop
  if (!S.threads.length) {
    $('#sn-sub').textContent = title
    cutEl.innerHTML = `<div class="sn-empty">
      <h2>Zieh einen Faden aus diesem Buch.</h2>
      <p>Wähle oben eine Figur, einen Ort oder tippe ein beliebiges Wort. Lesezeichen schneidet dir daraus ein neues Buch: nur die Stellen, an denen dieser Faden vorkommt, durchgehend lesbar, in der Reihenfolge des Romans.</p>
      <p>Zwei Fäden zusammen zeigen, wo sie sich begegnen. Alles, was du noch nicht gelesen hast, bleibt verhüllt.</p></div>`
    return
  }
  const list = cut()
  const shown = S.spoilers ? list : list.filter(i => units[i].f <= S.front + 1e-6)
  const hidden = list.length - shown.length
  const chars = shown.reduce((a, i) => a + units[i].t.length, 0)
  const bookChars = units.reduce((a, u) => a + u.t.length, 0)
  $('#sn-sub').textContent = `${title} · ${shown.length} Stellen · ≈ ${Math.max(1, Math.round(chars / CHARS_PER_PAGE))} von ${Math.round(bookChars / CHARS_PER_PAGE)} Seiten · ${Math.max(1, Math.round(chars / CHARS_PER_MIN))} Min.`

  const res = S.threads.map(t => ({ re: matcher(t.w), c: t.c }))
  const mark = text => {
    const spans = []
    for (const { re, c } of res) { re.lastIndex = 0; let m; while ((m = re.exec(text))) spans.push([m.index, m.index + m[0].length, c]) }
    spans.sort((a, b) => a[0] - b[0])
    let html = '', pos = 0
    for (const [a, b, c] of spans) { if (a < pos) continue; html += esc(text.slice(pos, a)) + `<mark style="--c:${c}">${esc(text.slice(a, b))}</mark>`; pos = b }
    return html + esc(text.slice(pos))
  }
  const now = S.api.loc?.fraction ?? 0
  let html = '', prev = null, nowPlaced = false, lastCh = null
  const nowMark = () => `<div class="sn-now" id="sn-now"><span>Hier liest du gerade</span></div>`
  for (const i of shown) {
    const u = units[i]
    if (!nowPlaced && u.f > now + 1e-6) { html += nowMark(); nowPlaced = true; prev = null }
    if (prev !== null && i !== prev + 1) {
      const skipped = units.slice(prev + 1, i).reduce((a, x) => a + x.t.length, 0)
      const pages = Math.round(skipped / CHARS_PER_PAGE)
      html += `<div class="sn-gap"><span>${pages >= 1 ? `${pages} ${pages === 1 ? 'Seite' : 'Seiten'} später` : 'kurz darauf'}</span></div>`
    }
    if (u.ch && u.ch !== lastCh) { html += `<h3 class="sn-ch">${esc(u.ch)}</h3>`; lastCh = u.ch }
    html += `<div class="sn-frag" data-u="${i}"><p>${mark(u.t)}</p><button class="sn-go" data-sn="go" data-u="${i}" title="An dieser Stelle im Buch öffnen">im Buch <svg viewBox="0 0 24 24"><path d="M7 17L17 7M9 7h8v8"/></svg></button></div>`
    prev = i
  }
  if (!nowPlaced) html += nowMark()
  if (hidden) html += `<div class="sn-veil"><p>${hidden} weitere ${hidden === 1 ? 'Stelle liegt' : 'Stellen liegen'} in dem Teil, den du noch nicht gelesen hast.</p>
      <button class="btn outline" data-sn="spoil">Trotzdem aufdecken</button></div>`
  if (!shown.length && !hidden) html = `<p class="sn-wait">${S.mode === 'all' ? 'Diese Fäden begegnen sich nirgends.' : 'Dieses Wort kommt im Buch nicht vor.'}</p>`
  else if (!shown.length) html = `<p class="sn-wait">Bis zu deiner Stelle kommt das noch nicht vor.</p>` + html
  cutEl.innerHTML = html
  if (keepScroll) scroller.scrollTop = prevTop
  else if (scrollToNow) {
    const n = $('#sn-now')
    scroller.scrollTop = n ? Math.max(0, n.offsetTop - scroller.clientHeight * 0.72) : 0
  } else scroller.scrollTop = 0
}
const countVisible = set => S.spoilers ? set.size : [...set].filter(i => S.idx.units[i].f <= S.front + 1e-6).length

// Partitur: je Faden eine Spur über das ganze Buch
function renderScore() {
  const score = $('#sn-score')
  if (!S.threads.length) { score.innerHTML = ''; return }
  const units = S.idx.units
  const now = S.api.loc?.fraction ?? 0
  const lanes = S.threads.map(t => {
    const bins = new Array(BINS).fill(0)
    for (const i of hitsOf(t.w)) bins[Math.min(BINS - 1, Math.floor(units[i].f * BINS))]++
    return { t, bins, max: Math.max(1, ...bins) }
  })
  if (S.mode === 'all' && S.threads.length > 1) {
    const bins = new Array(BINS).fill(0)
    for (const i of cut()) bins[Math.min(BINS - 1, Math.floor(units[i].f * BINS))]++
    lanes.push({ t: { w: 'Begegnungen', c: 'var(--sn-ink)' }, bins, max: Math.max(1, ...bins), meet: true })
  }
  const chapters = []
  let last = null
  for (const u of units) if (u.ch && u.ch !== last) { chapters.push(u.f); last = u.ch }
  const fb = S.spoilers ? 1 : S.front
  const W = 1000, LH = 22
  const H = lanes.length * LH + 6
  const lane = (l, k) => {
    const y = k * LH + 3
    return `<g class="${l.meet ? 'meet' : ''}" style="--c:${l.t.c}">` + l.bins.map((v, b) => {
      const x = b * W / BINS, bw = W / BINS - 1
      if (b / BINS >= fb) return `<rect class="veil" x="${x}" y="${y + LH - 8}" width="${bw}" height="2"/>`
      if (!v) return ''
      const h = Math.max(2, Math.sqrt(v / l.max) * (LH - 6))
      return `<rect x="${x}" y="${y + LH - 6 - h}" width="${bw}" height="${h}"/>`
    }).join('') + '</g>'
  }
  score.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Wo die Fäden durchs Buch laufen">
    ${(chapters.length > 90 ? [] : chapters).map(f => `<line class="chap" x1="${f * W}" x2="${f * W}" y1="0" y2="${H}"/>`).join('')}
    ${fb < 1 ? `<rect class="fog" x="${fb * W}" y="0" width="${(1 - fb) * W}" height="${H}"/>` : ''}
    ${lanes.map(lane).join('')}
    <line class="now" x1="${now * W}" x2="${now * W}" y1="0" y2="${H}"/>
  </svg><div class="sn-legend">${lanes.map(l => `<span style="--c:${l.t.c}">${esc(l.t.w)}</span>`).join('')}</div>`
  score.dataset.lanes = lanes.length
}

function onScoreHover(e) {
  const svg = $('#sn-score svg')
  if (!svg || !S.idx) return
  const r = svg.getBoundingClientRect()
  const f = (e.clientX - r.left) / r.width
  const tip = $('#sn-tip')
  if (f < 0 || f > 1) { tip.hidden = true; return }
  if (!S.spoilers && f > S.front) { tip.hidden = false; tip.innerHTML = '<em>Noch nicht gelesen</em>'; placeTip(tip, e); return }
  const units = S.idx.units
  const list = cut()
  let best = null
  for (const i of list) { if (Math.abs(units[i].f - f) < (best == null ? 0.02 : Math.abs(units[best].f - f))) best = i }
  if (best == null) { tip.hidden = true; return }
  const u = units[best]
  tip.hidden = false
  tip.innerHTML = `<small>${esc(u.ch || '')}</small>${esc(u.t.slice(0, 180))}${u.t.length > 180 ? ' …' : ''}`
  placeTip(tip, e)
}
function placeTip(tip, e) {
  const w = Math.min(320, innerWidth - 24)
  tip.style.left = `${Math.max(12, Math.min(e.clientX - w / 2, innerWidth - w - 12))}px`
  tip.style.top = `${e.clientY + 18}px`
  tip.style.width = `${w}px`
}

function scrollToFraction(f) {
  const frags = [...root.querySelectorAll('.sn-frag')]
  const units = S.idx.units
  const target = frags.find(x => units[x.dataset.u].f >= f - 0.004) ?? frags.at(-1)
  if (!target) return
  $('#sn-scroll').scrollTo({ top: target.offsetTop - 80, behavior: 'smooth' })
  target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash')
}

function onClick(e) {
  const b = e.target.closest('[data-sn]')
  if (!b) {
    const svg = e.target.closest('#sn-score svg')
    if (svg) {
      const r = svg.getBoundingClientRect()
      const f = (e.clientX - r.left) / r.width
      if (!S.spoilers && f > S.front) return toast('Dieser Teil ist noch verhüllt. „Ungelesenes aufdecken“ zeigt ihn.')
      scrollToFraction(f)
    }
    return
  }
  const act = b.dataset.sn
  if (act === 'close') return closeSchnitt()
  if (act === 'add') { addThread(b.dataset.w); render({ scrollToNow: true }) }
  if (act === 'rm') { removeThread(b.dataset.w); render({ scrollToNow: true }) }
  if (act === 'mode') { S.mode = b.dataset.v; saveThreads(); render({ scrollToNow: true }) }
  if (act === 'spoil') { S.spoilers = true; $('#sn-spoil').checked = true; render({ keepScroll: true }) }
  if (act === 'go') {
    const u = S.idx.units[b.dataset.u]
    S.returnTo = $('#sn-scroll').scrollTop
    closeSchnitt()
    S.api.jump(S.api.view.book.pdf ? Number(u.c) : u.c)
  }
}

// Nach einem Ausflug ins Buch genau dorthin zurück, wo man im Schnitt war
export async function returnToSchnitt() {
  if (!S.idx) return openSchnitt()
  el().hidden = false
  S.front = await S.api.front()
  render({ keepScroll: true })
  if (S.returnTo != null) $('#sn-scroll').scrollTop = S.returnTo
}

/* ---------------- Faden im Fortschrittsbalken ---------------- */
// Wer Fäden gezogen hat, sieht sie auch beim normalen Lesen: der Balken unten
// wird zur Landkarte des Buchs.
export async function drawStrip() {
  const canvas = $('#r-strip')
  if (!canvas || !S.api?.view) return
  const ctx = canvas.getContext('2d')
  const w = canvas.clientWidth, h = canvas.clientHeight
  const dpr = devicePixelRatio || 1
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const fr = S.api.view.getSectionFractions?.() ?? []
  ctx.fillStyle = getComputedStyle(canvas).color
  ctx.globalAlpha = .28
  for (const f of fr.slice(1, -1)) ctx.fillRect(Math.round(f * w), h - 5, 1, 5)
  ctx.globalAlpha = 1
  if (!S.threads.length || !S.idx || S.id !== S.api.id) return
  const units = S.idx.units
  const fb = S.front
  S.threads.forEach((t, k) => {
    ctx.fillStyle = t.c
    const y = k % 3
    for (const i of hitsOf(t.w)) {
      const f = units[i].f
      if (f > fb) continue
      ctx.fillRect(Math.round(f * w), y * 2, 1.5, 2)
    }
  })
}

/* ---------------- Lebenszyklus ---------------- */
export async function schnittBookOpened() {
  S.idx = null; S.building = null; S.id = null; S.hits = new Map(); S.returnTo = null
  await loadThreads()
  S.front = await S.api.front()
  drawStrip()
  if (S.threads.length) {
    // Index im Hintergrund (beim zweiten Mal aus dem Speicher), dann Fäden zeigen
    ensureIndex().then(() => drawStrip()).catch(e => console.warn('Schnitt', e))
  }
}
export function schnittBookClosed() { closeSchnitt(); S.idx = null; S.building = null; S.id = null; S.hits = new Map() }
export async function schnittRelocate() {
  const f = S.api.loc?.fraction ?? 0
  if (f > S.front && !S.api.excursion()) { S.front = f; drawStrip() }
}
export function pullThread(word) { openSchnitt({ word }) }

export function initSchnitt(api) {
  S.api = api
  addEventListener('resize', () => { clearTimeout(S.rt); S.rt = setTimeout(drawStrip, 150) })
  document.addEventListener('keydown', e => {
    if (!schnittOpen() || e.key !== 'Escape') return
    const t = e.target.closest?.('input[type=text], textarea')
    e.preventDefault(); e.stopImmediatePropagation()
    if (t && t.value) { t.value = ''; return }
    closeSchnitt()
  }, true)
}
