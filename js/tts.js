// Vorlesen mit der Web Speech API. foliate-js liefert SSML mit <mark>-Elementen
// pro Wort; wir sprechen den Text und setzen die Marken über onboundary,
// damit das aktuelle Wort hervorgehoben wird und die Seiten mitblättern.
import { $, toast } from './ui.js'
import { getSetting, setSetting } from './db.js'

function parseSSML(ssml) {
  const doc = new DOMParser().parseFromString(ssml, 'application/xml')
  let text = ''
  const marks = []
  const lang = doc.documentElement.getAttribute('xml:lang') || doc.documentElement.getAttributeNS?.('http://www.w3.org/XML/1998/namespace', 'lang')
  const walk = node => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3 || n.nodeType === 4) text += n.nodeValue
      else if (n.nodeType === 1) {
        if (n.localName === 'mark') marks.push({ offset: text.length, name: n.getAttribute('name') })
        else if (n.localName === 'break') text += ' '
        else walk(n)
      }
    }
  }
  walk(doc.documentElement)
  return { text, marks, lang }
}

export class ReadAloud {
  state = 'stopped'
  #view
  #onState
  #utter
  #token = 0
  constructor(view, { onState }) {
    this.#view = view
    this.#onState = onState
    this.supported = 'speechSynthesis' in globalThis
    this.#initControls()
  }
  async #initControls() {
    if (!this.supported) return
    const cfg = await getSetting('tts', { rate: 1, voice: '' })
    this.rate = cfg.rate
    this.voiceURI = cfg.voice
    const sel = $('#tts-voice'), rate = $('#tts-rate'), out = $('#tts-rate-v')
    rate.value = this.rate
    out.textContent = `${Number(this.rate).toFixed(1).replace('.', ',')}×`
    const fill = () => {
      const lang = (this.#view.language?.canonical || document.documentElement.lang || 'de').slice(0, 2)
      const voices = speechSynthesis.getVoices()
      const sorted = [...voices].sort((a, b) => (b.lang.startsWith(lang) - a.lang.startsWith(lang)) || (b.localService - a.localService) || a.name.localeCompare(b.name))
      sel.innerHTML = '<option value="">Standardstimme</option>' + sorted.map(v =>
        `<option value="${v.voiceURI.replace(/"/g, '&quot;')}" ${v.voiceURI === this.voiceURI ? 'selected' : ''}>${v.name.replace(/</g, '&lt;')} (${v.lang})</option>`).join('')
      if (!this.voiceURI) {
        const best = sorted.find(v => v.lang.startsWith(lang) && /natural|neural|premium|enhanced|google/i.test(v.name)) ?? sorted.find(v => v.lang.startsWith(lang))
        if (best) { this.voiceURI = best.voiceURI; sel.value = best.voiceURI }
      }
    }
    fill()
    speechSynthesis.onvoiceschanged = fill
    const save = () => setSetting('tts', { rate: this.rate, voice: this.voiceURI })
    sel.onchange = () => { this.voiceURI = sel.value; save(); this.#restart() }
    rate.oninput = () => { this.rate = Number(rate.value); out.textContent = `${this.rate.toFixed(1).replace('.', ',')}×` }
    rate.onchange = () => { save(); this.#restart() }
    const sleep = $('#tts-sleep')
    sleep.onchange = () => this.setSleep(sleep.value)
  }
  #setState(s) { this.state = s; this.#onState?.(s) }
  #fastEnds = 0
  #fail(msg) {
    this.#token++
    this.#fastEnds = 0
    try { speechSynthesis.cancel() } catch {}
    this.#setState('paused')
    toast(msg, 6000)
  }

  async #ensure() {
    await this.#view.initTTS('word')
  }
  async start(range) {
    if (!this.supported) return toast('Dein Browser unterstützt kein Vorlesen')
    speechSynthesis.cancel()
    await this.#ensure()
    const ssml = range ? this.#view.tts.from(range) : this.#view.tts.start()
    this.#setState('playing')
    this.#speak(ssml)
  }
  toggle() {
    if (this.state === 'playing') this.pause()
    else if (this.state === 'paused') this.resume()
    else this.start()
  }
  pause() {
    this.#token++
    speechSynthesis.cancel()
    this.#setState('paused')
  }
  async resume() {
    await this.#ensure()
    this.#setState('playing')
    this.#speak(this.#view.tts.resume())
  }
  setSleep(value) {
    clearTimeout(this.sleepTimer)
    this.sleepChapter = value === 'chapter'
    const min = Number(value)
    if (min > 0) {
      this.sleepTimer = setTimeout(() => { this.stop(); toast('Einschlaf-Timer: Vorlesen beendet') }, min * 60000)
      toast(`Vorlesen stoppt in ${min} Minuten`)
    } else if (this.sleepChapter) toast('Vorlesen stoppt am Ende des Kapitels')
  }
  #resetSleep() {
    clearTimeout(this.sleepTimer)
    this.sleepChapter = false
    const sel = document.getElementById('tts-sleep')
    if (sel) sel.value = '0'
  }
  stop() {
    this.#resetSleep()
    this.#token++
    if (this.supported) speechSynthesis.cancel()
    this.#setState('stopped')
  }
  async next() {
    this.#token++
    speechSynthesis.cancel()
    await this.#ensure()
    const paused = this.state !== 'playing'
    const ssml = this.#view.tts.next(paused)
    if (!ssml) return this.#nextSection()
    if (!paused) this.#speak(ssml)
  }
  async prev() {
    this.#token++
    speechSynthesis.cancel()
    await this.#ensure()
    const paused = this.state !== 'playing'
    const ssml = this.#view.tts.prev(paused)
    if (ssml && !paused) this.#speak(ssml)
  }
  toggleState() { return this.toggle() }
  #restart() { if (this.state === 'playing') { this.#token++; speechSynthesis.cancel(); this.resume() } }

  async #nextSection() {
    if (this.sleepChapter) { this.stop(); return toast('Kapitelende: Vorlesen beendet') }
    const R = this.#view.renderer
    if (!R.nextSection) return this.stop()
    await R.nextSection()
    await this.#ensure()
    const ssml = this.#view.tts.start()
    if (!ssml) return this.stop()
    if (this.state === 'playing') this.#speak(ssml)
  }

  #speak(ssml) {
    if (!ssml) return this.#nextSection()
    const token = ++this.#token
    const { text, marks, lang } = parseSSML(ssml)
    if (!text.trim()) return this.#continue(token)
    const u = new SpeechSynthesisUtterance(text)
    const voice = speechSynthesis.getVoices().find(v => v.voiceURI === this.voiceURI)
    if (voice) u.voice = voice
    u.lang = voice?.lang || lang || this.#view.language?.canonical || 'de-DE'
    u.rate = this.rate || 1
    let mi = 0
    u.onboundary = e => {
      if (token !== this.#token) return
      while (mi < marks.length - 1 && marks[mi + 1].offset <= e.charIndex) mi++
      if (marks[mi] && marks[mi].offset <= e.charIndex + 1) this.#view.tts.setMark(marks[mi].name)
    }
    const t0 = performance.now()
    u.onend = () => {
      // Endet ein längerer Absatz sofort, spricht in Wahrheit keine Stimme: anhalten statt durchs Buch zu rasen
      if (text.length > 30 && performance.now() - t0 < 120) { if (++this.#fastEnds >= 2) return this.#fail('Es ist keine Stimme verfügbar. Prüf die Sprachausgabe deines Geräts oder wähle eine andere Stimme.') }
      else this.#fastEnds = 0
      this.#continue(token)
    }
    u.onerror = e => {
      if (e.error === 'interrupted' || e.error === 'canceled' || token !== this.#token) return
      console.warn(e)
      this.#fail(e.error === 'language-unavailable' || e.error === 'voice-unavailable' ? 'Für diese Sprache ist keine Stimme installiert. Wähle unten eine andere Stimme.' : 'Die Sprachausgabe hat einen Fehler gemeldet. Vorlesen ist angehalten.')
    }
    this.#utter = u // Referenz halten (Chrome-Garbage-Collection-Bug)
    if (marks[0]) this.#view.tts.setMark(marks[0].name)
    speechSynthesis.speak(u)
  }
  #continue(token) {
    if (token !== this.#token || this.state !== 'playing') return
    const ssml = this.#view.tts.next()
    if (ssml) this.#speak(ssml)
    else this.#nextSection()
  }
}
