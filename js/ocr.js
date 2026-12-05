// Texterkennung (OCR) für eingescannte PDFs, komplett auf dem Gerät mit Tesseract (WebAssembly).
// Ergebnis pro Buch in kv 'ocr:<id>': { lang, done, pages: [{ text, words: [[x0,y0,x1,y1,'Wort'], …] }] }
// Koordinaten sind relativ (0..1) zur Seite, damit sie bei jeder Zoomstufe passen.
import { getSetting, setSetting } from './db.js'

const V = new URL('../vendor/tesseract/', import.meta.url).href

let simd
async function hasSIMD() {
  // kleinstes Modul mit einer v128-Instruktion
  simd ??= WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]))
  return simd
}

export const ocrKey = id => `ocr:${id}`
export const loadOCR = id => getSetting(ocrKey(id), null)

export function langFor(book) {
  const l = (book?.language || '').slice(0, 2).toLowerCase()
  return l === 'en' ? 'eng+deu' : 'deu+eng'
}

// Liefert, ob die ersten Seiten kaum echten Text haben (eingescannt)
export async function looksScanned(pdf) {
  const n = Math.min(pdf.numPages, 3)
  let chars = 0
  for (let i = 1; i <= n; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent()
    chars += tc.items.reduce((s, it) => s + it.str.trim().length, 0)
  }
  return chars < 30 * n
}

async function makeWorker(lang, onLog) {
  const { default: Tesseract } = await import('../vendor/tesseract/tesseract.esm.min.js')
  const corePath = V + 'core/' + (await hasSIMD() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js')
  return Tesseract.createWorker(lang, 1 /* LSTM */, {
    workerPath: V + 'worker.min.js', corePath, langPath: V + 'lang', gzip: true,
    workerBlobURL: false, cacheMethod: 'none', logger: onLog,
  })
}

async function renderPage(pdf, n) {
  const page = await pdf.getPage(n)
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(3, 2200 / Math.max(base.width, base.height))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport }).promise
  page.cleanup?.()
  return canvas
}

// Wandelt das Tesseract-Ergebnis in Text + relative Wortboxen
function toPage(data, w, h) {
  const words = []
  const lines = []
  for (const block of data.blocks ?? []) for (const par of block.paragraphs ?? []) {
    for (const line of par.lines ?? []) {
      const ws = (line.words ?? []).filter(x => x.text?.trim() && x.confidence > 20)
      if (!ws.length) continue
      for (const x of ws) words.push([x.bbox.x0 / w, x.bbox.y0 / h, x.bbox.x1 / w, x.bbox.y1 / h, x.text.trim()].map((v, i) => i < 4 ? Math.round(v * 1e4) / 1e4 : v))
      lines.push(ws.map(x => x.text.trim()).join(' '))
    }
    lines.push('')
  }
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), words }
}

/**
 * Erkennt alle Seiten ohne Text. Läuft im Hintergrund weiter, speichert nach jeder Seite.
 * onPage(index, pageResult, doneCount, total) wird nach jeder Seite gerufen.
 */
export async function runOCR({ id, pdf, lang, signal, onPage, onStatus }) {
  const saved = await loadOCR(id)
  const state = saved?.lang === lang ? saved : { lang, done: false, pages: [] }
  const todo = []
  for (let n = 1; n <= pdf.numPages; n++) {
    if (state.pages[n - 1]) continue
    const tc = await (await pdf.getPage(n)).getTextContent()
    const chars = tc.items.reduce((s, it) => s + it.str.trim().length, 0)
    if (chars > 40) state.pages[n - 1] = { text: '', words: [], native: true }
    else todo.push(n)
  }
  const total = pdf.numPages
  let count = total - todo.length
  if (!todo.length) { state.done = true; await setSetting(ocrKey(id), state); return state }
  onStatus?.('Lade Texterkennung …')
  const worker = await makeWorker(lang, m => {
    if (m.status?.startsWith('loading') && m.progress < 1) onStatus?.(`Lade Sprachdaten … ${Math.round(m.progress * 100)} %`)
  })
  try {
    for (const n of todo) {
      if (signal?.aborted) break
      const canvas = await renderPage(pdf, n)
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: true })
      state.pages[n - 1] = toPage(data, canvas.width, canvas.height)
      count++
      await setSetting(ocrKey(id), state)
      onPage?.(n - 1, state.pages[n - 1], count, total)
    }
  } finally {
    await worker.terminate().catch(() => {})
  }
  state.done = state.pages.filter(Boolean).length >= total
  await setSetting(ocrKey(id), state)
  return state
}

// Legt unsichtbare, auswählbare Wörter über das Seitenbild (wie die echte PDF-Textschicht)
const measure = (() => { let c; return (text, px) => { c ??= document.createElement('canvas').getContext('2d'); c.font = `${px}px sans-serif`; return c.measureText(text).width } })()

export function injectOCR(doc, page) {
  const layer = doc?.querySelector('.textLayer')
  if (!layer || !page?.words?.length) return false
  if (layer.textContent.replace(/\s+/g, '').length > 40) return false // echte Textschicht vorhanden
  layer.querySelector('.ocr')?.remove()
  const H = layer.offsetHeight, W = layer.offsetWidth
  if (!H || !W) return false
  const box = doc.createElement('div')
  box.className = 'ocr'
  box.style.cssText = 'position:absolute;inset:0'
  for (const [x0, y0, x1, y1, str] of page.words) {
    const s = doc.createElement('span')
    const px = Math.max(4, (y1 - y0) * H)
    s.textContent = str + ' '
    s.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;font-size:${px}px;font-family:sans-serif;transform:scaleX(${((x1 - x0) * W) / measure(str, px) || 1})`
    box.append(s)
  }
  layer.prepend(box)
  return true
}
