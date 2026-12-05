// Fokus-Lesen (RSVP): ein Wort nach dem anderen, mit festem Blickpunkt (ORP).
// Das Auge bleibt stehen, die Wörter kommen zu ihm. Startet an der aktuellen Stelle
// und setzt beim Beenden den Reader genau auf das zuletzt gezeigte Wort.

const ls = (k, d) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const WORD = /\S+/g

// Optimal Recognition Point: etwas links der Wortmitte
const orp = w => { const n = w.replace(/[^\p{L}\p{N}]/gu, '').length; return n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4 }

function delayFor(w, base) {
  let f = 1
  if (/[.!?…»«"“”]$/.test(w)) f = 2.2
  else if (/[,;:–—)]$/.test(w)) f = 1.5
  const len = w.length
  if (len > 8) f += (len - 8) * 0.06
  return base * f
}

// Wörter mit Rückverweis auf Textknoten sammeln (für die Rücksprung-Position)
function wordsFromDoc(doc, startRange) {
  const out = []
  const root = doc.body ?? doc.documentElement
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.parentElement?.closest('script, style, rt, [hidden]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  let started = !startRange
  let lastBlock = null
  for (let n; (n = walker.nextNode());) {
    if (!started) {
      // ab dem Anfang der sichtbaren Seite
      const cmp = startRange.comparePoint(n, n.length)
      if (cmp < 0) continue
      started = true
    }
    const block = n.parentElement?.closest('p, div, li, h1, h2, h3, h4, h5, h6, blockquote, td')
    let m
    WORD.lastIndex = 0
    while ((m = WORD.exec(n.data))) {
      if (startRange && n === startRange.startContainer && m.index + m[0].length <= startRange.startOffset) continue
      const w = { t: m[0], node: n, s: m.index, e: m.index + m[0].length }
      if (block !== lastBlock && out.length) out[out.length - 1].para = true
      lastBlock = block
      out.push(w)
    }
  }
  return out
}

export class FocusReader {
  constructor({ view, loc, isPDF, ocrText, onExit }) {
    Object.assign(this, { view, loc, isPDF, ocrText, onExit })
    this.words = []
    this.i = 0
    this.wpm = +ls('rsvpWpm', 300)
    this.playing = false
    this.nextSection = null
    this.el = document.getElementById('rsvp')
  }

  async start() {
    const book = this.view.book
    const cur = this.loc?.section?.current ?? this.loc?.index ?? 0
    if (this.isPDF) {
      this.nextSection = cur
      await this.loadMore()
    } else {
      const range = this.loc?.range
      const doc = range?.startContainer?.ownerDocument
      if (doc) {
        this.pushWords(wordsFromDoc(doc, range), cur)
        this.nextSection = cur + 1
      } else this.nextSection = cur
      while (this.words.length < 50 && this.nextSection < book.sections.length) await this.loadMore()
    }
    if (!this.words.length) return false
    this.render()
    this.bind()
    this.el.hidden = false
    this.show()
    return true
  }

  pushWords(list, section) { for (const w of list) { w.sec = section; this.words.push(w) } }

  async loadMore() {
    const book = this.view.book
    if (this.loading || this.nextSection == null) return
    this.loading = true
    try {
      if (this.isPDF) {
        if (this.nextSection >= book.pdf.numPages) { this.nextSection = null; return }
        const n = this.nextSection + 1
        const tc = await (await book.pdf.getPage(n)).getTextContent()
        let text = tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('')
        if (text.trim().length < 20 && this.ocrText?.[n - 1]) text = this.ocrText[n - 1]
        const list = []
        for (const block of text.split(/\n\s*\n/)) {
          const ws = [...block.matchAll(WORD)].map(m => ({ t: m[0] }))
          if (ws.length) ws[ws.length - 1].para = true
          list.push(...ws)
        }
        this.pushWords(list, this.nextSection)
        this.nextSection++
      } else {
        if (this.nextSection >= book.sections.length) { this.nextSection = null; return }
        const sec = book.sections[this.nextSection]
        if (sec.linear !== 'no' && sec.createDocument) {
          const doc = await sec.createDocument()
          const list = wordsFromDoc(doc, null)
          if (list.length) list[list.length - 1].para = true
          this.pushWords(list, this.nextSection)
        }
        this.nextSection++
      }
    } catch (e) { console.warn(e); this.nextSection++ } finally { this.loading = false }
  }

  render() {
    this.el.innerHTML = `
      <div class="rsvp-top"><span class="rsvp-title">Fokus-Lesen</span><span class="rsvp-left" id="rsvp-left"></span>
        <button class="btn ghost icon" data-r="close" title="Beenden (Esc)"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="rsvp-stage" data-r="toggle">
        <div class="rsvp-guide"></div>
        <div class="rsvp-word" id="rsvp-word" aria-live="off"><span class="a"></span><span class="o"></span><span class="b"></span></div>
        <div class="rsvp-guide b"></div>
        <p class="rsvp-ctx" id="rsvp-ctx"></p>
      </div>
      <div class="rsvp-bar">
        <button class="btn ghost icon" data-r="back" title="Satz zurück (←)"><svg viewBox="0 0 24 24"><path d="M11 6l-6 6 6 6M19 6l-6 6 6 6"/></svg></button>
        <button class="btn primary icon rsvp-play" data-r="toggle" title="Start/Pause (Leertaste)"></button>
        <button class="btn ghost icon" data-r="fwd" title="Satz vor (→)"><svg viewBox="0 0 24 24"><path d="M13 6l6 6-6 6M5 6l6 6-6 6"/></svg></button>
        <label class="rsvp-wpm"><input type="range" id="rsvp-wpm" min="150" max="900" step="25" value="${this.wpm}"><output id="rsvp-wpm-v">${this.wpm} W/min</output></label>
      </div>
      <div class="rsvp-progress"><i id="rsvp-prog"></i></div>`
    this.$w = this.el.querySelector('#rsvp-word')
    this.$ctx = this.el.querySelector('#rsvp-ctx')
    this.updatePlay()
  }

  bind() {
    this.onClick = e => {
      const a = e.target.closest('[data-r]')?.dataset.r
      if (a === 'close') this.exit()
      else if (a === 'toggle') this.toggle()
      else if (a === 'back') this.jumpSentence(-1)
      else if (a === 'fwd') this.jumpSentence(1)
    }
    this.onInput = e => {
      if (e.target.id !== 'rsvp-wpm') return
      this.wpm = +e.target.value
      this.el.querySelector('#rsvp-wpm-v').textContent = `${this.wpm} W/min`
      try { localStorage.setItem('rsvpWpm', this.wpm) } catch {}
      this.showLeft()
    }
    this.onKey = e => {
      if (this.el.hidden) return
      if (e.target.matches?.('input[type=range]') && /Arrow/.test(e.key)) return
      const k = e.key
      if (k === ' ' || k === 'Enter') { e.preventDefault(); this.toggle() }
      else if (k === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.exit() }
      else if (k === 'ArrowLeft') { e.preventDefault(); this.jumpSentence(-1) }
      else if (k === 'ArrowRight') { e.preventDefault(); this.jumpSentence(1) }
      else if (k === 'ArrowUp' || k === '+') { e.preventDefault(); this.setWpm(this.wpm + 25) }
      else if (k === 'ArrowDown' || k === '-') { e.preventDefault(); this.setWpm(this.wpm - 25) }
      else return
      e.stopPropagation()
    }
    this.el.addEventListener('click', this.onClick)
    this.el.addEventListener('input', this.onInput)
    document.addEventListener('keydown', this.onKey, true)
  }

  setWpm(v) {
    this.wpm = Math.max(150, Math.min(900, v))
    const inp = this.el.querySelector('#rsvp-wpm')
    inp.value = this.wpm
    inp.dispatchEvent(new Event('input', { bubbles: true }))
  }

  show() {
    const w = this.words[this.i]
    if (!w) return
    const t = w.t, p = Math.min(orp(t) + (t.match(/^[^\p{L}\p{N}]*/u)[0].length), t.length - 1)
    const [a, o, b] = this.$w.children
    a.textContent = t.slice(0, p); o.textContent = t[p] ?? ''; b.textContent = t.slice(p + 1)
    // Satz als Kontext unter dem Wort, nur in der Pause
    if (!this.playing) {
      const [s, e] = this.sentenceBounds(this.i)
      this.$ctx.innerHTML = this.words.slice(s, e + 1).map((x, j) => s + j === this.i ? `<mark>${escapeHTML(x.t)}</mark>` : escapeHTML(x.t)).join(' ')
    } else this.$ctx.textContent = ''
    this.el.querySelector('#rsvp-prog').style.width = `${(this.i / Math.max(1, this.words.length - 1)) * 100}%`
    this.showLeft()
  }

  showLeft() {
    const left = this.words.length - this.i
    const min = Math.round(left / this.wpm)
    this.el.querySelector('#rsvp-left').textContent = this.nextSection == null || this.isPDF
      ? `noch ${min < 1 ? 'unter 1' : min} Min.` : `${this.words.length - this.i} Wörter geladen`
  }

  sentenceBounds(i) {
    const end = w => /[.!?…]["»«“”)]*$/.test(w.t) || w.para
    let s = i
    while (s > 0 && !end(this.words[s - 1]) && i - s < 60) s--
    let e = i
    while (e < this.words.length - 1 && !end(this.words[e]) && e - i < 60) e++
    return [s, e]
  }

  jumpSentence(dir) {
    const [s, e] = this.sentenceBounds(this.i)
    if (dir < 0) this.i = this.i > s ? s : this.sentenceBounds(Math.max(0, s - 1))[0]
    else this.i = Math.min(this.words.length - 1, e + 1)
    this.show()
    if (this.playing) { clearTimeout(this.timer); this.schedule() }
  }

  toggle() { this.playing ? this.pause() : this.play() }
  play() {
    if (this.i >= this.words.length - 1 && this.nextSection == null) this.i = 0
    this.playing = true
    this.updatePlay()
    this.el.classList.add('playing')
    this.show()
    this.schedule()
  }
  pause() {
    this.playing = false
    clearTimeout(this.timer)
    this.updatePlay()
    this.el.classList.remove('playing')
    this.show()
  }
  updatePlay() {
    const btn = this.el.querySelector('.rsvp-play')
    if (btn) btn.innerHTML = this.playing ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>'
  }
  schedule() {
    const w = this.words[this.i]
    let d = delayFor(w.t, 60000 / this.wpm)
    if (w.para) d *= 1.4
    this.timer = setTimeout(async () => {
      if (!this.playing) return
      if (this.words.length - this.i < 200 && this.nextSection != null) this.loadMore()
      if (this.i < this.words.length - 1) { this.i++; this.show(); this.schedule() }
      else if (this.nextSection != null) { await this.loadMore(); this.schedule() }
      else { this.pause() }
    }, d)
  }

  // Position des aktuellen Worts für den Reader
  target() {
    const w = this.words[this.i]
    if (!w) return null
    if (this.isPDF) return w.sec
    if (!w.node) return null
    const doc = w.node.ownerDocument
    const range = doc.createRange()
    range.setStart(w.node, w.s); range.setEnd(w.node, w.e)
    try { return this.view.getCFI(w.sec, range) } catch (e) { console.warn(e); return w.sec }
  }

  exit() {
    this.pause()
    const t = this.target()
    this.el.hidden = true
    this.el.classList.remove('playing')
    this.el.removeEventListener('click', this.onClick)
    this.el.removeEventListener('input', this.onInput)
    document.removeEventListener('keydown', this.onKey, true)
    this.el.innerHTML = ''
    this.onExit?.(t)
  }
}

const escapeHTML = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
