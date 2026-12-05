// KI-Lesehilfe: Rückblick ohne Spoiler, Kapitelzusammenfassung, Fragen zum Buch, Stelle erklären.
// Läuft direkt im Browser gegen die Claude-API mit dem eigenen API-Schlüssel der Person.
// Der Schlüssel bleibt in IndexedDB auf diesem Gerät und wird nicht synchronisiert.
import { getSetting, setSetting } from './db.js'
import { $, esc, toast, openPanel } from './ui.js'

const ls = (k, d) => { try { return localStorage.getItem(k) || d } catch { return d } }
const apiBase = () => ls('aiBase', 'https://api.anthropic.com').replace(/\/$/, '')

export const MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5 (beste Qualität)', 4],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (schnell, günstiger)', 2],
  ['claude-haiku-5-5', 'Claude Haiku 5.5 (sehr günstig)', 0.1],
]
const MAX_CHARS = 3_000_000 // ≈ 750.000 Tokens, passt sicher ins 1M-Kontextfenster

export async function aiConfig() { return getSetting('ai', { key: '', model: MODELS[0][0] }) }

/* ---------- Text aus dem Buch holen ---------- */
const clean = s => s.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

async function sectionText(book, i) {
  const s = book.sections[i]
  if (!s?.createDocument) return ''
  try {
    const doc = await s.createDocument()
    doc.querySelectorAll('script, style').forEach(n => n.remove())
    const body = doc.body ?? doc.documentElement
    // Blockelemente mit Zeilenumbruch trennen, damit Absätze erhalten bleiben
    body.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, li, br, tr, blockquote').forEach(n => n.append(doc.createTextNode('\n')))
    return clean(body.textContent ?? '')
  } catch (e) { console.warn('Abschnitt', i, e); return '' }
}

async function pdfPageText(pdf, n) {
  const page = await pdf.getPage(n)
  const tc = await page.getTextContent()
  return clean(tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join(''))
}

// Text bis zur aktuellen Stelle (inklusive der sichtbaren Seite) oder des ganzen Buchs
export async function collectText(ctx, { upTo = true, onProgress } = {}) {
  const { view, loc, isPDF, ocrText } = ctx
  const book = view.book
  const cur = loc?.section?.current ?? loc?.index ?? 0
  const parts = []
  if (isPDF) {
    const last = upTo ? cur + 1 : book.pdf.numPages
    for (let n = 1; n <= last; n++) {
      let t = await pdfPageText(book.pdf, n)
      if (t.length < 20 && ocrText?.[n - 1]) t = ocrText[n - 1]
      parts.push(`[Seite ${n}]\n${t}`)
      if (n % 20 === 0) onProgress?.(n / last)
    }
  } else {
    const last = upTo ? cur : book.sections.length - 1
    for (let i = 0; i <= last; i++) {
      if (book.sections[i]?.linear === 'no' && i !== cur) continue
      let t
      if (upTo && i === cur && loc?.range) {
        // aktuelle Seite: nur bis zum Ende des sichtbaren Bereichs
        try {
          const doc = loc.range.endContainer.ownerDocument
          const pre = doc.createRange()
          pre.setStart(doc.body, 0)
          pre.setEnd(loc.range.endContainer, loc.range.endOffset)
          t = clean(pre.toString())
        } catch { t = await sectionText(book, i) }
      } else t = await sectionText(book, i)
      if (t) parts.push(t)
      if (i % 5 === 0) onProgress?.(i / Math.max(1, last))
    }
  }
  let text = parts.join('\n\n')
  let cut = false
  if (text.length > MAX_CHARS) { text = text.slice(-MAX_CHARS); cut = true }
  return { text, cut }
}

export async function chapterText(ctx) {
  const { view, loc, isPDF, ocrText } = ctx
  const cur = loc?.section?.current ?? loc?.index ?? 0
  if (isPDF) {
    // Bei PDFs: aktuelle Seite plus die vier davor
    const out = []
    for (let n = Math.max(1, cur - 3); n <= cur + 1; n++) {
      let t = await pdfPageText(view.book.pdf, n)
      if (t.length < 20 && ocrText?.[n - 1]) t = ocrText[n - 1]
      out.push(`[Seite ${n}]\n${t}`)
    }
    return out.join('\n\n')
  }
  return sectionText(view.book, cur)
}

/* ---------- Claude-API ---------- */
const SYSTEM = `Du bist eine kluge, warmherzige Lesebegleitung in einer E-Book-App. Du antwortest auf Deutsch, außer die Person schreibt in einer anderen Sprache.
Grundregeln:
- Stütze dich nur auf den mitgelieferten Buchtext. Wenn etwas nicht im Text steht, sag das offen.
- Verrate nichts, was nach der aktuellen Lesestelle passiert. Der Text endet an der Stelle, bis zu der gelesen wurde. Nutze auch kein Vorwissen über das Buch, das über diese Stelle hinausgeht.
- Schreib klar und lesbar, mit kurzen Absätzen. Markdown für Überschriften, Listen und **Hervorhebungen** ist erlaubt.
- Nenne Figuren beim Namen und erinnere kurz, wer sie sind.`

export async function* streamClaude({ key, model, messages, maxTokens = 16000, signal }) {
  const fallback = !model.startsWith('claude-haiku')
  const res = await fetch(apiBase() + '/v1/messages', {
    method: 'POST', signal,
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    },
    body: JSON.stringify({
      model, max_tokens: maxTokens, stream: true,
      output_config: { effort: 'low' },
      ...(fallback ? { fallbacks: 'default' } : {}),
      system: SYSTEM, messages,
    }),
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try { msg = (await res.json()).error?.message ?? msg } catch {}
    throw Object.assign(new Error(msg), { status: res.status })
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += value
    let i
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2)
      const data = chunk.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('')
      if (!data) continue
      let ev
      try { ev = JSON.parse(data) } catch { continue }
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') yield { text: ev.delta.text }
      else if (ev.type === 'message_delta' && ev.delta?.stop_reason) yield { stop: ev.delta.stop_reason }
      else if (ev.type === 'message_start') yield { usage: ev.message?.usage }
      else if (ev.type === 'error') throw new Error(ev.error?.message ?? 'Fehler der KI')
    }
  }
}

/* ---------- Mini-Markdown (sicher: erst escapen, dann formatieren) ---------- */
export function md(src) {
  const lines = esc(src).split('\n')
  let html = '', list = null
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
  const close = () => { if (list) { html += `</${list}>`; list = null } }
  for (const l of lines) {
    let m
    if ((m = l.match(/^#{1,4}\s+(.*)/))) { close(); html += `<h4>${inline(m[1])}</h4>` }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); html += '<ul>'; list = 'ul' } html += `<li>${inline(m[1])}</li>` }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); html += '<ol>'; list = 'ol' } html += `<li>${inline(m[1])}</li>` }
    else if (!l.trim()) close()
    else { close(); html += `<p>${inline(l)}</p>` }
  }
  close()
  return html
}

/* ---------- Oberfläche ---------- */
const sessions = new Map() // pro Buch: Chatverlauf + Rückblick-Cache

const estTokens = chars => Math.round(chars / 3.6)
const fmtUSD = x => x < 0.01 ? 'unter 0,01 $' : 'etwa ' + x.toLocaleString('de', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $'

export async function openAI(ctx, { tab = 'recap', ask } = {}) {
  const cfg = await aiConfig()
  if (!cfg.key) tab = 'setup'
  const s = sessions.get(ctx.id) ?? { chat: [], book: null, bookKey: null }
  sessions.set(ctx.id, s)
  const ref = {}
  const p = openPanel([
    { id: 'recap', label: 'Rückblick', render: b => renderRecap(b, ctx, s) },
    { id: 'chapter', label: 'Kapitel', render: b => renderChapter(b, ctx) },
    { id: 'ask', label: 'Fragen', render: b => renderAsk(b, ctx, s, ask) },
    { id: 'setup', label: 'Zugang', render: b => renderSetup(b, ctx, ref) },
  ], { side: 'right', active: tab, onClose: () => s.abort?.abort() })
  ref.select = p.select
  return p
}

function needKey(body, ctx) {
  body.innerHTML = `<p>Für die KI-Funktionen brauchst du einen eigenen Claude-API-Schlüssel.</p>
    <button class="btn primary" data-go="setup">KI einrichten</button>`
  body.querySelector('[data-go]').onclick = () => openAI(ctx, { tab: 'setup' })
}

async function runInto(out, { messages, onDone, s }) {
  const cfg = await aiConfig()
  s.abort?.abort()
  const ac = new AbortController()
  s.abort = ac
  let text = '', stop = null
  out.innerHTML = '<p class="ai-wait">Denke nach …</p>'
  try {
    for await (const ev of streamClaude({ key: cfg.key, model: cfg.model, messages, signal: ac.signal })) {
      if (ev.text) { text += ev.text; out.innerHTML = md(text) + '<span class="ai-caret"></span>' }
      if (ev.stop) stop = ev.stop
    }
    if (stop === 'refusal') text += '\n\n*Die KI hat diese Anfrage abgelehnt.*'
    else if (stop === 'max_tokens') text += '\n\n*(Antwort wurde wegen der Länge abgeschnitten.)*'
    out.innerHTML = md(text)
    onDone?.(text)
  } catch (e) {
    if (e.name === 'AbortError') return
    console.warn(e)
    out.innerHTML = `<p class="ai-err">${esc(e.status === 401 ? 'Der API-Schlüssel wurde abgelehnt. Prüf ihn unter „KI-Zugang“.'
      : e.status === 429 ? 'Zu viele Anfragen oder Guthaben aufgebraucht. Versuch es gleich noch einmal.'
      : e.message === 'Failed to fetch' ? 'Keine Verbindung zur KI. Bist du online?' : e.message)}</p>`
  }
  return text
}

// Buchtext einmal pro Sitzung holen; als erster, gecachter Block jeder Anfrage
async function bookBlock(ctx, s, upTo, status) {
  const key = `${upTo ? 'upto' : 'all'}:${ctx.loc?.cfi ?? ctx.loc?.index}`
  if (s.bookKey !== key) {
    status.textContent = 'Lese das Buch …'
    const { text, cut } = await collectText(ctx, { upTo, onProgress: f => { status.textContent = `Lese das Buch … ${Math.round(f * 100)} %` } })
    s.book = { text, cut }
    s.bookKey = key
    s.chat = []
  }
  return s.book
}

const bookMsg = (ctx, { text, cut }, upTo) => ({
  type: 'text',
  text: `<buch titel="${ctx.book.title.replace(/"/g, "'")}" autor="${(ctx.book.author || 'unbekannt').replace(/"/g, "'")}" umfang="${upTo ? 'bis zur aktuellen Lesestelle' : 'ganzes Buch'}"${cut ? ' hinweis="Der Anfang fehlt, weil das Buch sehr lang ist."' : ''}>\n${text}\n</buch>`,
  cache_control: { type: 'ephemeral' },
})

function costLine(chars, model) {
  const price = MODELS.find(m => m[0] === model)?.[2] ?? 4
  const t = estTokens(chars)
  return `ca. ${t.toLocaleString('de')} Tokens Buchtext, ${fmtUSD(t / 1e6 * price)} pro Anfrage (Folgefragen sind dank Zwischenspeicher deutlich günstiger)`
}

async function renderRecap(body, ctx, s) {
  const cfg = await aiConfig()
  if (!cfg.key) return needKey(body, ctx)
  const pct = Math.round((ctx.book.fraction ?? 0) * 100)
  body.innerHTML = `<div class="ai-intro"><h3>Was bisher geschah</h3>
    <p>Eine Zusammenfassung bis genau zu deiner Stelle (${pct} %). Ohne Spoiler: Die KI bekommt nur den Text, den du schon gelesen hast.</p>
    <div class="seg ai-len" role="radiogroup"><button data-len="kurz" aria-pressed="true">Kurz</button><button data-len="ausführlich" aria-pressed="false">Ausführlich</button></div>
    <button class="btn primary" id="ai-go">Rückblick erstellen</button>
    <p class="ai-status" id="ai-status"></p></div><div class="ai-out" id="ai-out">${s.recap ? md(s.recap) : ''}</div>`
  let len = 'kurz'
  body.querySelector('.ai-len').onclick = e => {
    const b = e.target.closest('[data-len]'); if (!b) return
    len = b.dataset.len
    body.querySelectorAll('.ai-len button').forEach(x => x.setAttribute('aria-pressed', x === b))
  }
  body.querySelector('#ai-go').onclick = async () => {
    const status = body.querySelector('#ai-status')
    const book = await bookBlock(ctx, s, true, status)
    status.textContent = costLine(book.text.length, cfg.model)
    const task = len === 'kurz'
      ? 'Fasse zusammen, was bis zu dieser Stelle passiert ist: höchstens 200 Wörter. Danach eine Liste der wichtigsten Figuren mit je einem Satz, und zum Schluss in einem Satz, wo die Handlung gerade steht.'
      : 'Schreib einen ausführlichen Rückblick auf alles bis zu dieser Stelle: die Handlung nach Abschnitten gegliedert, die wichtigsten Figuren und ihre Beziehungen, offene Fragen und Spannungen. Zum Schluss: wo die Handlung gerade steht.'
    s.recap = await runInto(body.querySelector('#ai-out'), { s, messages: [{ role: 'user', content: [bookMsg(ctx, book, true), { type: 'text', text: task }] }] })
  }
}

async function renderChapter(body, ctx) {
  const cfg = await aiConfig()
  if (!cfg.key) return needKey(body, ctx)
  const label = ctx.loc?.tocItem?.label?.trim()
  body.innerHTML = `<div class="ai-intro"><h3>${ctx.isPDF ? 'Diese Seiten' : 'Dieses Kapitel'}</h3>
    <p>${label ? `„${esc(label)}“: ` : ''}Kernaussagen, Figuren, wichtige Stellen. Enthält das ganze Kapitel, also auch, was nach deiner Stelle kommt.</p>
    <button class="btn primary" id="ai-go">Zusammenfassen</button></div><div class="ai-out" id="ai-out"></div>`
  body.querySelector('#ai-go').onclick = async () => {
    const out = body.querySelector('#ai-out')
    out.innerHTML = '<p class="ai-wait">Lese das Kapitel …</p>'
    const text = await chapterText(ctx)
    if (text.replace(/\[Seite \d+\]/g, '').trim().length < 40) {
      out.innerHTML = `<p class="ai-err">Hier ist kaum Text zu finden.${ctx.isPDF ? ' Vielleicht ist das PDF eingescannt. Mit „Text erkennen (OCR)“ in den Einstellungen wird es lesbar.' : ''}</p>`
      return
    }
    await runInto(out, { s: sessions.get(ctx.id), messages: [{ role: 'user', content: [
      { type: 'text', text: `<kapitel buch="${ctx.book.title.replace(/"/g, "'")}">\n${text}\n</kapitel>` },
      { type: 'text', text: 'Fasse dieses Kapitel zusammen: zuerst drei bis fünf Kernpunkte als Liste, dann ein kurzer Absatz zur Bedeutung für das Buch. Spoiler über dieses Kapitel hinaus sind tabu.' },
    ] }] })
  }
}

async function renderAsk(body, ctx, s, initial) {
  const cfg = await aiConfig()
  if (!cfg.key) return needKey(body, ctx)
  body.innerHTML = `<div class="ai-chat" id="ai-chat"></div>
    <form class="ai-ask" id="ai-form">
      <textarea name="q" rows="2" placeholder="Frag etwas zum Buch, z. B. „Wer ist Gregor?“"></textarea>
      <div class="ai-ask-row"><label class="ai-scope"><input type="checkbox" name="all"> Ganzes Buch (kann spoilern)</label>
      <button class="btn primary">Fragen</button></div>
      <p class="ai-status" id="ai-status"></p>
    </form>`
  const chat = body.querySelector('#ai-chat'), form = body.querySelector('#ai-form'), status = body.querySelector('#ai-status')
  const draw = () => {
    chat.innerHTML = s.chat.map(m => m.role === 'user'
      ? `<div class="ai-q">${esc(m.shown)}</div>` : `<div class="ai-a ai-out">${md(m.text)}</div>`).join('')
  }
  draw()
  form.q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit() } }
  form.onsubmit = async e => {
    e.preventDefault()
    const q = form.q.value.trim()
    if (!q) return
    form.q.value = ''
    const upTo = !form.all.checked
    const book = await bookBlock(ctx, s, upTo, status)
    if (!s.chat.length) status.textContent = costLine(book.text.length, cfg.model)
    s.chat.push({ role: 'user', shown: q })
    draw()
    const out = document.createElement('div')
    out.className = 'ai-a ai-out'
    chat.append(out)
    out.scrollIntoView({ block: 'end' })
    // Verlauf: erste Nachricht trägt den (gecachten) Buchtext
    const messages = []
    s.chat.forEach((m, i) => {
      if (m.role === 'user') messages.push({ role: 'user', content: i === 0 ? [bookMsg(ctx, book, upTo), { type: 'text', text: m.shown }] : m.shown })
      else messages.push({ role: 'assistant', content: m.text })
    })
    const text = await runInto(out, { s, messages })
    if (text) s.chat.push({ role: 'assistant', text })
    else s.chat.pop()
    draw()
    chat.lastElementChild?.scrollIntoView({ block: 'end' })
  }
  if (initial) { form.q.value = initial; form.requestSubmit() }
  else form.q.focus()
}

async function renderSetup(body, ctx, ref) {
  const cfg = await aiConfig()
  body.innerHTML = `<form class="ai-setup" id="ai-setup">
    <h3>KI-Lesehilfe einrichten</h3>
    <p>Rückblick, Kapitelzusammenfassung und Fragen laufen über Claude von Anthropic. Dafür brauchst du einen eigenen API-Schlüssel. Du bezahlst nur, was du nutzt, meist wenige Cent pro Anfrage.</p>
    <ol><li>Auf <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a> anmelden und einen Schlüssel erstellen.</li><li>Hier einfügen und speichern.</li></ol>
    <label>API-Schlüssel<input name="key" type="password" autocomplete="off" value="${esc(cfg.key)}" placeholder="sk-ant-…"></label>
    <label>Modell<select name="model">${MODELS.map(([id, l]) => `<option value="${id}" ${id === cfg.model ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <p class="ai-note">Datenschutz: Der Schlüssel bleibt nur auf diesem Gerät und wird nicht synchronisiert. Wenn du eine KI-Funktion nutzt, schickt die App den nötigen Buchtext direkt an Anthropic, sonst nichts.</p>
    <div class="acts">${cfg.key ? '<button class="btn ghost" type="button" id="ai-del">Schlüssel löschen</button>' : ''}<button class="btn primary">Speichern</button></div>
  </form>`
  const form = body.querySelector('#ai-setup')
  form.onsubmit = async e => {
    e.preventDefault()
    const key = form.key.value.trim()
    await setSetting('ai', { key, model: form.model.value })
    toast(key ? 'KI ist bereit' : 'Gespeichert')
    if (key) ref.select?.('recap')
  }
  body.querySelector('#ai-del')?.addEventListener('click', async () => {
    await setSetting('ai', { key: '', model: form.model.value })
    toast('Schlüssel gelöscht')
    renderSetup(body, ctx, ref)
  })
}
