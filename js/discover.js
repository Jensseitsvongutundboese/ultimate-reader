// Entdecken: kostenlose Bücher aus Project Gutenberg (über Gutendex) und beliebigen OPDS-Katalogen.
import { db, getSetting, setSetting } from './db.js'
import { $, esc, toast, dialog, confirmDialog, coverColors, friendlyError } from './ui.js'
import { importFiles, isBit, renderLibrary } from './library.js'
import { ensureDitherFilter } from './dither.js'
import { currentTab, markTab, previousTab } from './nav.js'

const ls = (k, d) => { try { return localStorage.getItem(k) || d } catch { return d } }
const gutendexBase = () => ls('gutendexBase', 'https://gutendex.com').replace(/\/$/, '')
const proxied = url => {
  const p = ls('corsProxy', '')
  return p ? (p.includes('{url}') ? p.replace('{url}', encodeURIComponent(url)) : p + encodeURIComponent(url)) : url
}

const LANGS = [['', 'Alle Sprachen'], ['de', 'Deutsch'], ['en', 'Englisch'], ['fr', 'Französisch'], ['es', 'Spanisch'], ['it', 'Italienisch'], ['nl', 'Niederländisch'], ['pt', 'Portugiesisch'], ['fi', 'Finnisch']]
const TOPICS = [['', 'Alle Themen'], ['fiction', 'Romane'], ['poetry', 'Lyrik'], ['drama', 'Drama'], ['philosophy', 'Philosophie'], ['history', 'Geschichte'], ['science', 'Wissenschaft'], ['children', 'Kinderbücher'], ['adventure', 'Abenteuer'], ['detective', 'Krimis'], ['science fiction', 'Science-Fiction'], ['fairy tales', 'Märchen']]

export const SUGGESTED = [
  { title: 'Project Gutenberg (OPDS)', url: 'https://www.gutenberg.org/ebooks.opds/', note: 'Über 70.000 gemeinfreie Bücher' },
  { title: 'Standard Ebooks', url: 'https://standardebooks.org/feeds/opds', note: 'Liebevoll gesetzte Klassiker. Braucht einen kostenlosen Patrons-Circle-Zugang (E-Mail als Benutzername).' },
  { title: 'Feedbooks: Gemeinfrei', url: 'https://catalog.feedbooks.com/catalog/public_domain.atom', note: 'Klassiker in vielen Sprachen' },
]

// Reihenfolge, in der wir Formate bevorzugen
const FORMATS = [
  ['application/epub+zip', 'epub'], ['application/x-fictionbook+xml', 'fb2'], ['application/x-zip-compressed-fb2', 'fbz'],
  ['application/pdf', 'pdf'], ['application/vnd.comicbook+zip', 'cbz'], ['application/x-cbz', 'cbz'], ['application/x-mobipocket-ebook', 'mobi'],
  ['text/plain', 'txt'],
]
const extFor = type => FORMATS.find(([m]) => type?.toLowerCase().startsWith(m))?.[1]

const st = {
  tab: 'gutenberg', open: false,
  g: { q: '', lang: ls('dcLang', ''), topic: '', results: [], next: null, loading: false, error: null, loaded: false },
  feeds: [], // OPDS-Verlauf: [{ url, feed, title }]
  catalogs: null,
  sources: new Set(),
}

/* ---------- Öffnen & Schließen ---------- */
export function initDiscover() {
  $('#dc-back').addEventListener('click', () => {
    if (st.tab !== 'gutenberg' && st.feeds.length > 1) { st.feeds.pop(); renderFeed() }
    else closeDiscover()
  })
  $('#dc-tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]')
    if (!b) return
    if (b.dataset.tab === 'add') return addCatalogDialog()
    selectTab(b.dataset.tab)
  })
  $('#dc-body').addEventListener('click', onBodyClick)
  $('#dc-body').addEventListener('submit', onBodySubmit)
  $('#dc-body').addEventListener('change', e => {
    if (e.target.name === 'lang') { st.g.lang = e.target.value; try { localStorage.setItem('dcLang', st.g.lang) } catch {} ; searchGutenberg() }
    if (e.target.name === 'topic') { st.g.topic = e.target.value; searchGutenberg() }
  })
}

export async function openDiscover(tab) {
  st.open = true
  $('#library').classList.add('discovering')
  $('#discover').hidden = false
  if (currentTab() !== 'discover') markTab('discover')
  if (isBit()) ensureDitherFilter(document)
  await refreshSources()
  if (tab) st.tab = tab
  await renderTabs()
  if (st.tab === 'gutenberg') { if (!st.g.loaded) searchGutenberg(); else renderGutenberg() }
  else renderFeed()
  scrollTo({ top: 0 })
}

export function closeDiscover() {
  st.open = false
  $('#library').classList.remove('discovering')
  $('#discover').hidden = true
  if (currentTab() === 'discover') markTab(previousTab() || 'home')
  renderLibrary()
}

export const isDiscovering = () => st.open

async function refreshSources() {
  const books = await db.all('books')
  st.sources = new Set(books.filter(b => !b.deleted && b.source).map(b => b.source))
}

async function catalogs() {
  st.catalogs ??= await getSetting('catalogs', null) ?? SUGGESTED.slice(0, 1).map(c => ({ ...c, id: 'pg' }))
  return st.catalogs
}

async function renderTabs() {
  const cats = await catalogs()
  $('#dc-tabs').innerHTML = [['gutenberg', 'Gutenberg-Suche'], ...cats.map(c => [c.id, c.title])]
    .map(([id, label]) => `<button role="tab" data-tab="${esc(id)}" aria-selected="${st.tab === id}">${esc(label)}</button>`).join('')
    + '<button data-tab="add" title="OPDS-Katalog hinzufügen">＋ Katalog</button>'
}

async function selectTab(id) {
  st.tab = id
  await renderTabs()
  if (id === 'gutenberg') { if (!st.g.loaded) searchGutenberg(); else renderGutenberg(); return }
  const cat = (await catalogs()).find(c => c.id === id)
  if (!cat) return
  st.feeds = []
  loadFeed(cat.url)
}

/* ---------- Gutenberg über Gutendex ---------- */
const flipName = n => n?.includes(',') ? n.split(',').map(s => s.trim()).reverse().join(' ') : (n ?? '')
const gAuthors = b => b.authors?.map(a => flipName(a.name)).join(', ') || 'Unbekannt'
const gCover = b => b.formats?.['image/jpeg'] ?? ''

async function searchGutenberg(nextUrl) {
  const g = st.g
  if (!nextUrl) { g.results = []; g.next = null }
  g.loading = true; g.error = null
  renderGutenberg()
  const url = nextUrl ?? (() => {
    const u = new URL(gutendexBase() + '/books/')
    if (g.q) u.searchParams.set('search', g.q)
    if (g.lang) u.searchParams.set('languages', g.lang)
    if (g.topic) u.searchParams.set('topic', g.topic)
    u.searchParams.set('mime_type', 'application/epub')
    return u.href
  })()
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = await res.json()
    g.results.push(...(json.results ?? []))
    g.next = json.next
    g.count = json.count
    g.loaded = true
  } catch (e) {
    console.warn(e)
    g.error = friendlyError(e)
  }
  g.loading = false
  if (st.open && st.tab === 'gutenberg') renderGutenberg()
}

const syncBack = () => { $('#dc-back').hidden = !(st.tab !== 'gutenberg' && st.feeds.length > 1) }
function renderGutenberg() {
  syncBack()
  const g = st.g
  const sel = (name, opts, v) => `<select name="${name}" aria-label="${name === 'lang' ? 'Sprache' : 'Thema'}">${opts.map(([k, l]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`
  const focused = document.activeElement?.name === 'q'
  $('#dc-body').innerHTML = `
    <form class="dc-search" data-form="gutenberg" role="search">
      <input name="q" type="search" placeholder="Titel oder Autor, z. B. Kafka" value="${esc(g.q)}" aria-label="Gutenberg durchsuchen">
      ${sel('lang', LANGS, g.lang)} ${sel('topic', TOPICS, g.topic)}
      <button class="btn primary">Suchen</button>
    </form>
    <p class="dc-status">${g.error ? `Der Katalog ist gerade nicht erreichbar. ${esc(g.error)} <button class="btn outline" data-act="retry">Nochmal versuchen</button>`
      : g.loading && !g.results.length ? 'Lade …'
      : g.loaded ? (g.count ? `${g.count === 1 ? 'Ein Buch' : g.count.toLocaleString('de') + ' Bücher'}${g.q ? ` für „${esc(g.q)}“` : ', die beliebtesten zuerst'}` : 'Nichts gefunden. Versuch es mit einem anderen Wort oder einer anderen Sprache.') : ''}</p>
    <div class="dc-grid">${g.results.map((b, i) => card({
      key: `g${i}`, title: b.title, author: gAuthors(b), cover: gCover(b), have: st.sources.has(`gutenberg:${b.id}`),
    })).join('')}</div>
    ${g.next ? `<div class="dc-more"><button class="btn outline" data-act="gmore" ${g.loading ? 'disabled' : ''}>${g.loading ? 'Lade …' : 'Mehr laden'}</button></div>` : ''}`
  if (focused) { const i = $('#dc-body [name=q]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length) }
}

function card({ key, title, author, cover, have }) {
  const [c1, c2] = coverColors(title || '?')
  return `<button class="dc-card" data-key="${esc(key)}">
    <div class="cover">${cover ? `<img class="dc-img" src="${esc(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      ${cover ? '' : `<div class="ph" style="--c1:${c1};--c2:${c2}"><b>${esc(title)}</b></div>`}
      ${have ? '<span class="have">In der Bibliothek</span>' : ''}
    </div>
    <div class="t">${esc(title)}</div><div class="a">${esc(author)}</div>
  </button>`
}

function gutenbergItem(b) {
  const f = b.formats ?? {}
  const pick = (f['application/epub+zip'] && 'application/epub+zip')
    ?? Object.keys(f).find(k => extFor(k) && !/zip$/.test(k) || k === 'application/epub+zip')
  return {
    source: `gutenberg:${b.id}`,
    title: b.title, author: gAuthors(b), cover: gCover(b),
    meta: [b.languages?.map(l => LANGS.find(x => x[0] === l)?.[1] ?? l).join(', '), b.download_count ? `${b.download_count.toLocaleString('de')} Downloads im letzten Monat` : ''].filter(Boolean),
    summary: b.summaries?.[0]?.replace(/\s*\(This is an automatically generated summary\.\)\s*$/, '') ?? '',
    subjects: [...(b.subjects ?? []), ...(b.bookshelves ?? [])],
    downloads: pick ? [{ href: f[pick], type: pick.split(';')[0] }] : [],
    page: `https://www.gutenberg.org/ebooks/${b.id}`,
  }
}

/* ---------- OPDS ---------- */
let opds
const loadOPDS = async () => (opds ??= await import('../vendor/foliate/opds.js'))

async function authHeaders(url) {
  const cat = (await catalogs()).find(c => c.user && sameOrigin(c.url, url))
  return cat ? { Authorization: 'Basic ' + btoa(unescape(encodeURIComponent(`${cat.user}:${cat.pass ?? ''}`))) } : {}
}
const sameOrigin = (a, b) => { try { return new URL(a).origin === new URL(b).origin } catch { return false } }

async function fetchAny(url, opts = {}) {
  const headers = { ...(await authHeaders(url)), ...(opts.headers ?? {}) }
  try {
    const res = await fetch(url, { headers })
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status })
    return res
  } catch (e) {
    if (e.status || !ls('corsProxy', '')) throw e
    const res = await fetch(proxied(url), { headers })
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status })
    return res
  }
}

async function parseFeed(url) {
  const { getFeed, getOpenSearch } = await loadOPDS()
  const res = await fetchAny(url, { headers: { Accept: 'application/atom+xml, application/opds+json;q=0.9, */*;q=0.5' } })
  const type = res.headers.get('content-type') ?? ''
  const text = await res.text()
  if (/json/.test(type) || /^\s*\{/.test(text)) return { kind: 'feed', feed: JSON.parse(text) }
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('Kein gültiger Katalog (XML-Fehler)')
  const root = doc.documentElement.localName
  if (root === 'OpenSearchDescription') return { kind: 'opensearch', search: getOpenSearch(doc) }
  if (root === 'entry') {
    // Einzelner Eintrag als Feed verpacken
    const { getPublication } = await loadOPDS()
    return { kind: 'feed', feed: { metadata: { title: doc.documentElement.querySelector('title')?.textContent }, publications: [getPublication(doc.documentElement)], links: [] } }
  }
  if (root !== 'feed') throw new Error('Das ist kein OPDS-Katalog')
  return { kind: 'feed', feed: getFeed(doc) }
}

const abs = (href, base) => { try { return new URL(href, base).href } catch { return href } }
const relHas = (link, r) => [link.rel ?? []].flat().some(x => x === r || x?.startsWith?.(r))

async function loadFeed(url) {
  const entry = { url, feed: null, loading: true, error: null }
  st.feeds.push(entry)
  renderFeed()
  try {
    const out = await parseFeed(url)
    if (out.kind !== 'feed') throw new Error('Unerwartete Antwort')
    entry.feed = out.feed
  } catch (e) {
    console.warn(e)
    entry.error = e.status === 401 ? 'Dieser Katalog verlangt eine Anmeldung. Trag Benutzername und Passwort unter „Katalog bearbeiten“ ein.'
      : /failed to fetch/i.test(e.message) && navigator.onLine ? 'Der Katalog lässt sich vom Browser aus nicht laden. Meist erlaubt der Server keinen Zugriff von fremden Webseiten. Unter „Katalog bearbeiten“ kannst du einen CORS-Proxy eintragen.'
      : friendlyError(e)
  }
  entry.loading = false
  if (st.open && st.feeds.at(-1) === entry) renderFeed()
}

function feedItems(feed, base) {
  const pubs = [], navs = []
  const addPubs = arr => arr?.forEach(p => pubs.push(p))
  addPubs(feed.publications)
  navs.push(...(feed.navigation ?? []))
  const groups = (feed.groups ?? []).map(g => ({
    title: g.metadata?.title ?? '',
    href: g.links?.find(l => relHas(l, 'self'))?.href,
    pubs: g.publications ?? [], navs: g.navigation ?? [],
  }))
  return { pubs, navs, groups, base }
}

let pubIndex = []
function renderFeed() {
  syncBack()
  const entry = st.feeds.at(-1)
  const body = $('#dc-body')
  const cat = st.catalogs?.find(c => c.id === st.tab)
  const tools = `<div class="dc-search">
    ${entry?.feed && searchLink(entry) ? `<form class="dc-search" data-form="opds" role="search" style="flex:1 1 300px;margin:0"><input name="q" type="search" placeholder="Im Katalog suchen" aria-label="Im Katalog suchen"><button class="btn primary">Suchen</button></form>` : '<span style="flex:1"></span>'}
    <button class="btn ghost" data-act="editcat">Katalog bearbeiten</button>
  </div>`
  if (!entry) { body.innerHTML = tools; return }
  if (entry.loading) { body.innerHTML = tools + '<p class="dc-status">Lade Katalog …</p>'; return }
  if (entry.error) {
    body.innerHTML = tools + `<p class="dc-status">${esc(entry.error)}</p>
      <p><button class="btn outline" data-act="reload">Nochmal versuchen</button> ${cat ? `<a class="btn ghost" href="${esc(entry.url)}" target="_blank" rel="noopener">Im Browser öffnen</a>` : ''}</p>`
    return
  }
  const f = entry.feed
  const { pubs, navs, groups } = feedItems(f, entry.url)
  pubIndex = []
  const pubCards = list => list.map(p => {
    const i = pubIndex.push({ pub: p, base: entry.url }) - 1
    const m = p.metadata ?? {}
    const img = p.images?.find(x => relHas(x, 'http://opds-spec.org/image/thumbnail') || relHas(x, 'thumbnail')) ?? p.images?.[0]
    return card({ key: `p${i}`, title: m.title ?? '', author: authorsOf(m), cover: img ? abs(img.href, entry.url) : '', have: st.sources.has(sourceOf(p, entry.url)) })
  }).join('')
  const navList = list => list.length ? `<div class="dc-nav">${list.map(n => `<button data-nav="${esc(abs(n.href, entry.url))}">
    <span>${esc(n.title ?? n.href)}${n[Object.getOwnPropertySymbols(n).find(s => s.description === 'summary')] ? `<br><small>${esc(String(n[Object.getOwnPropertySymbols(n).find(s => s.description === 'summary')]).slice(0, 140))}</small>` : ''}</span><span aria-hidden="true">›</span></button>`).join('')}</div>` : ''
  const next = (f.links ?? []).find(l => relHas(l, 'next'))
  const facets = (f.facets ?? []).filter(x => x.links?.length)
  body.innerHTML = tools + `
    <h3 style="margin:4px 0 12px">${esc(f.metadata?.title ?? '')}</h3>
    ${facets.map(fc => `<div class="dc-tabs" aria-label="${esc(fc.metadata?.title ?? '')}">${fc.links.map(l =>
      `<button data-nav="${esc(abs(l.href, entry.url))}" aria-selected="${relHas(l, 'self')}">${esc(l.title ?? '')}</button>`).join('')}</div>`).join('')}
    ${navList(navs)}
    ${pubs.length ? `<div class="dc-grid">${pubCards(pubs)}</div>` : ''}
    ${groups.map(g => `<section style="margin-top:26px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px"><h3 style="margin:0 0 12px">${esc(g.title)}</h3>
      ${g.href ? `<button class="linkish" data-nav="${esc(abs(g.href, entry.url))}">Alle ›</button>` : ''}</div>
      ${navList(g.navs)}${g.pubs.length ? `<div class="dc-grid">${pubCards(g.pubs)}</div>` : ''}</section>`).join('')}
    ${!pubs.length && !navs.length && !groups.length ? '<p class="dc-status">Dieser Bereich ist leer.</p>' : ''}
    ${next ? `<div class="dc-more"><button class="btn outline" data-nav="${esc(abs(next.href, entry.url))}">Nächste Seite</button></div>` : ''}`
}

const authorsOf = m => [m.author ?? []].flat().map(a => typeof a === 'string' ? a : a?.name).filter(Boolean).join(', ') || 'Unbekannt'
const sourceOf = (p, base) => {
  const id = p.metadata?.identifier
  if (id) return `opds:${id}`
  const acq = acquisitions(p, base)[0]
  return acq ? `url:${acq.href}` : ''
}

function acquisitions(p, base) {
  return (p.links ?? [])
    .filter(l => relHas(l, 'http://opds-spec.org/acquisition') && !relHas(l, 'http://opds-spec.org/acquisition/buy'))
    .map(l => ({ href: abs(l.href, base), type: (l.properties?.indirectAcquisition?.at(-1)?.type ?? l.type ?? '').split(';')[0], title: l.title, direct: !(l.properties?.indirectAcquisition?.length) }))
    .filter(l => extFor(l.type))
    .sort((a, b) => FORMATS.findIndex(([m]) => a.type.startsWith(m)) - FORMATS.findIndex(([m]) => b.type.startsWith(m)))
}

function opdsItem({ pub, base }) {
  const m = pub.metadata ?? {}
  const contentSym = Object.getOwnPropertySymbols(m).find(s => s.description === 'content')
  const content = contentSym ? m[contentSym] : null
  const summary = typeof m.description === 'string' ? m.description : content?.value ?? ''
  const img = pub.images?.find(x => [x.rel].flat().some(r => r === 'http://opds-spec.org/image')) ?? pub.images?.[0]
  return {
    source: sourceOf(pub, base),
    title: m.title ?? '', author: authorsOf(m), cover: img ? abs(img.href, base) : '',
    meta: [m.publisher, m.published?.slice(0, 4), m.language].filter(Boolean),
    summary: summary.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    subjects: (m.subject ?? []).map(s => typeof s === 'string' ? s : s.name ?? s.code).filter(Boolean),
    downloads: acquisitions(pub, base),
    page: (pub.links ?? []).find(l => l.type === 'text/html' || relHas(l, 'alternate'))?.href,
  }
}

function searchLink(entry) {
  return (entry.feed.links ?? []).find(l => relHas(l, 'search'))
}

async function runOPDSSearch(q) {
  const entry = st.feeds.at(-1)
  const link = searchLink(entry)
  if (!link) return
  const { getSearch } = await loadOPDS()
  const href = abs(link.href, entry.url)
  try {
    let url
    if (link.type?.includes('opensearchdescription')) {
      const out = await parseFeed(href)
      const s = out.search
      const map = new Map([[null, new Map([['searchTerms', q]])]])
      url = abs(s.search(map), href)
    } else {
      // Vorlage erst ausfüllen, dann auflösen (URL() würde die geschweiften Klammern kodieren)
      const s = await getSearch(link)
      url = abs(s.search(new Map([[null, new Map([['query', q], ['searchTerms', q]])]])), entry.url)
    }
    loadFeed(url)
  } catch (e) {
    toast(`Suche fehlgeschlagen: ${friendlyError(e)}`)
  }
}

/* ---------- Detail & Herunterladen ---------- */
async function showDetail(item) {
  const [c1, c2] = coverColors(item.title || '?')
  const have = st.sources.has(item.source)
  const fmt = item.downloads[0]
  const { action } = await dialog(`
    <div class="dc-detail">
      ${item.cover ? `<img class="dc-img" src="${esc(item.cover)}" alt="" referrerpolicy="no-referrer">` : `<div class="ph" style="--c1:${c1};--c2:${c2}"></div>`}
      <div>
        <h2 style="margin:0 0 4px">${esc(item.title)}</h2>
        <p><strong>${esc(item.author)}</strong></p>
        ${item.meta.length ? `<p style="color:var(--muted);font-size:14px">${item.meta.map(esc).join(' · ')}</p>` : ''}
        ${fmt ? `<p style="color:var(--muted);font-size:14px">Format: ${esc(extFor(fmt.type)?.toUpperCase() ?? fmt.type)}</p>` : ''}
      </div>
    </div>
    ${item.summary ? `<p style="margin-top:14px">${esc(item.summary.slice(0, 1200))}${item.summary.length > 1200 ? ' …' : ''}</p>` : ''}
    ${item.subjects.length ? `<div class="dc-subjects">${item.subjects.slice(0, 12).map(esc).join(' · ')}</div>` : ''}
    <div class="acts" style="flex-wrap:wrap">
      ${item.page ? `<a class="btn ghost" href="${esc(item.page)}" target="_blank" rel="noopener">Webseite</a>` : ''}
      <button class="btn ghost" value="cancel">Schließen</button>
      ${fmt ? `<button class="btn primary" value="${have ? 'read' : 'add'}">${have ? 'Lesen' : 'Zur Bibliothek'}</button>` : '<span style="color:var(--muted)">Kein unterstütztes Format zum Herunterladen</span>'}
    </div>`, { onOpen: d => { if (isBit()) d.querySelectorAll('img').forEach(i => i.classList.add('bitimg')) } })
  if (action === 'add') return addToLibrary(item)
  if (action === 'read') return openBySource(item.source)
}

let openHandler = () => {}
export const setDiscoverOpen = fn => { openHandler = fn }

async function openBySource(source) {
  const b = (await db.all('books')).find(x => !x.deleted && x.source === source)
  if (b) { closeDiscover(); openHandler(b.id) }
}

const safeName = s => (s || 'Buch').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)

export async function addToLibrary(item) {
  const fmt = item.downloads[0]
  const ext = extFor(fmt.type)
  toast(`Lade „${item.title}“ …`, 60000)
  let blob
  try {
    const res = await fetchAny(fmt.href)
    blob = await res.blob()
    if (/text\/html/.test(res.headers.get('content-type') ?? '') && ext !== 'txt') throw new Error('Der Server hat eine Webseite statt eines Buchs geliefert')
  } catch (e) {
    console.warn(e)
    toast('', 1)
    return fallbackDialog(item, fmt, e)
  }
  const file = new File([blob], `${safeName(item.title)}.${ext}`, { type: fmt.type })
  const { added, lastId } = await importFiles([file], item.source ? { source: item.source } : {})
  // Auch wenn das Buch schon da war: Quelle nachtragen, damit „In der Bibliothek“ stimmt
  if (lastId && item.source) {
    const b = await db.get('books', lastId)
    if (b && !b.source) { b.source = item.source; await db.put('books', b) }
  }
  await refreshSources()
  if (st.open) st.tab === 'gutenberg' ? renderGutenberg() : renderFeed()
  if (lastId) {
    const go = await dialogReady(item.title, added)
    if (go) { closeDiscover(); openHandler(lastId) }
  }
  return lastId
}

async function dialogReady(title, added) {
  const { action } = await dialog(`<h2>${added ? 'In deiner Bibliothek' : 'Schon da'}</h2>
    <p>„${esc(title)}“ ${added ? 'ist jetzt in deiner Bibliothek.' : 'war schon in deiner Bibliothek.'}</p>
    <div class="acts"><button class="btn ghost" value="cancel">Weiter stöbern</button><button class="btn primary" value="read">Jetzt lesen</button></div>`)
  return action === 'read'
}

async function fallbackDialog(item, fmt, err) {
  await dialog(`<h2>Direkt laden klappt hier nicht</h2>
    <p>Der Server von „${esc(new URL(fmt.href).hostname)}“ lässt den Download aus der App heraus nicht zu (${esc(err.message === 'Failed to fetch' ? 'CORS' : err.message)}).</p>
    <p>So geht es trotzdem: Lade die Datei über den Knopf herunter und zieh sie danach einfach in die Bibliothek oder tippe dort auf „Hinzufügen“.</p>
    <div class="acts" style="flex-wrap:wrap"><button class="btn ghost" value="cancel">Schließen</button>
    <a class="btn primary" href="${esc(fmt.href)}" target="_blank" rel="noopener" download>Datei herunterladen</a></div>`)
}

/* ---------- Kataloge verwalten ---------- */
async function addCatalogDialog(existing) {
  const cats = await catalogs()
  const sugg = SUGGESTED.filter(s => !cats.some(c => c.url === s.url))
  const { action, data } = await dialog(`<h2>${existing ? 'Katalog bearbeiten' : 'Katalog hinzufügen'}</h2>
    ${!existing && sugg.length ? `<p style="margin-bottom:6px">Vorschläge:</p>${sugg.map((s, i) => `<div class="dc-cat-row"><div><strong>${esc(s.title)}</strong><small>${esc(s.note)}</small></div><button class="btn outline" value="sugg${i}">Hinzufügen</button></div>`).join('')}<p style="margin:16px 0 6px">Oder eigener OPDS-Katalog (z. B. Calibre-Server, Kavita, Komga):</p>` : ''}
    <label>Name<input name="title" value="${esc(existing?.title ?? '')}" placeholder="Meine Bücher"></label>
    <label>Adresse (URL)<input name="url" type="url" value="${esc(existing?.url ?? '')}" placeholder="https://…/opds" ${existing ? 'required' : ''}></label>
    <label>Benutzername (optional)<input name="user" value="${esc(existing?.user ?? '')}" autocomplete="username"></label>
    <label>Passwort (optional)<input name="pass" type="password" value="${esc(existing?.pass ?? '')}" autocomplete="current-password"></label>
    <label>CORS-Proxy für alle Kataloge (optional)<input name="proxy" value="${esc(ls('corsProxy', ''))}" placeholder="https://mein-proxy.example/?url="></label>
    <p style="font-size:13px;color:var(--muted)">Zugangsdaten bleiben nur auf diesem Gerät.</p>
    <div class="acts" style="flex-wrap:wrap">
      ${existing ? '<button class="btn ghost" value="delete" style="color:var(--danger);margin-inline-end:auto">Entfernen</button>' : ''}
      <button class="btn ghost" value="cancel" formnovalidate>Abbrechen</button><button class="btn primary" value="save">Speichern</button></div>`)
  if (action === 'cancel') return
  if (action === 'delete') {
    if (!await confirmDialog('Katalog entfernen?', `„${existing.title}“ wird aus der Liste entfernt. Deine Bücher bleiben.`, 'Entfernen', true)) return
    st.catalogs = cats.filter(c => c.id !== existing.id)
    await setSetting('catalogs', st.catalogs)
    st.tab = 'gutenberg'
    await renderTabs(); renderGutenberg(); if (!st.g.loaded) searchGutenberg()
    return
  }
  try { data.proxy ? localStorage.setItem('corsProxy', data.proxy.trim()) : localStorage.removeItem('corsProxy') } catch {}
  let cat
  if (action.startsWith('sugg')) {
    const s = sugg[+action.slice(4)]
    cat = { id: 'c' + Date.now().toString(36), title: s.title, url: s.url }
  } else {
    const url = (data.url ?? '').trim()
    if (!url) { if (existing) return; return addCatalogDialog() }
    cat = { ...(existing ?? { id: 'c' + Date.now().toString(36) }), title: data.title.trim() || new URL(url).hostname, url, user: data.user.trim(), pass: data.pass }
  }
  st.catalogs = existing ? cats.map(c => c.id === cat.id ? cat : c) : [...cats, cat]
  await setSetting('catalogs', st.catalogs)
  await selectTab(cat.id)
}

/* ---------- Ereignisse ---------- */
function onBodyClick(e) {
  const act = e.target.closest('[data-act]')?.dataset.act
  if (act === 'gmore') return searchGutenberg(st.g.next)
  if (act === 'retry') return searchGutenberg()
  if (act === 'reload') { const u = st.feeds.pop()?.url; if (u) loadFeed(u); return }
  if (act === 'editcat') { const c = st.catalogs?.find(x => x.id === st.tab); if (c) addCatalogDialog(c); return }
  const nav = e.target.closest('[data-nav]')
  if (nav) { loadFeed(nav.dataset.nav); scrollTo({ top: 0 }); return }
  const c = e.target.closest('.dc-card')
  if (!c) return
  const key = c.dataset.key
  if (key[0] === 'g') showDetail(gutenbergItem(st.g.results[+key.slice(1)]))
  else if (key[0] === 'p') showDetail(opdsItem(pubIndex[+key.slice(1)]))
}

function onBodySubmit(e) {
  e.preventDefault()
  const form = e.target
  const q = new FormData(form).get('q')?.toString().trim() ?? ''
  if (form.dataset.form === 'gutenberg') { st.g.q = q; searchGutenberg() }
  else if (form.dataset.form === 'opds' && q) runOPDSSearch(q)
}
