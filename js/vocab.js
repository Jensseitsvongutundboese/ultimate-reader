// Vokabeltrainer: nachgeschlagene Wörter mit Satz aus dem Buch, Wiederholung im richtigen Abstand.
// Karten liegen in kv 'vocab' und werden mitsynchronisiert (neuere Änderung gewinnt, Löschen als Grabstein).
import { getSetting, setSetting } from './db.js'
import { $, esc, toast, dialog, download, uid } from './ui.js'

const DAY = 86400000
const tick = () => new Promise(r => setTimeout(r, 30))
export const loadVocab = async () => (await getSetting('vocab', [])) ?? []
const saveVocab = list => setSetting('vocab', list)
const live = list => list.filter(c => !c.deleted)
export const dueCards = (list, now = Date.now()) => live(list).filter(c => (c.due ?? 0) <= now)

export async function addCard({ word, lang, def, sentence, bookId, bookTitle, cfi }) {
  const list = await loadVocab()
  const key = word.toLowerCase()
  const existing = list.find(c => !c.deleted && c.word.toLowerCase() === key && c.lang === lang)
  const now = Date.now()
  if (existing) {
    // Neuer Satz/Definition ergänzt die vorhandene Karte
    if (sentence && !existing.sentence) existing.sentence = sentence
    if (def && !existing.def) existing.def = def
    existing.updatedAt = now
    await saveVocab(list)
    return { card: existing, isNew: false }
  }
  const card = { id: uid(), word, lang, def: def || '', sentence: sentence || '', bookId, bookTitle, cfi, createdAt: now, updatedAt: now, due: now, ivl: 0, ease: 2.5, reps: 0, lapses: 0 }
  list.push(card)
  await saveVocab(list)
  return { card, isNew: true }
}

// SM-2 (vereinfacht). grade: 0 nochmal, 1 schwer, 2 gut, 3 leicht
export function schedule(card, grade, now = Date.now()) {
  const c = { ...card }
  if (grade === 0) {
    c.lapses = (c.lapses ?? 0) + 1
    c.ease = Math.max(1.3, (c.ease ?? 2.5) - 0.2)
    c.ivl = 0
    c.due = now + 10 * 60000 // in 10 Minuten nochmal
  } else {
    const ivl = c.ivl ?? 0
    if (ivl === 0) c.ivl = grade === 1 ? 1 : grade === 2 ? 1 : 4
    else if (grade === 1) c.ivl = Math.max(ivl + 1, Math.round(ivl * 1.2))
    else if (grade === 2) c.ivl = Math.max(ivl + 1, Math.round(ivl * c.ease))
    else c.ivl = Math.max(ivl + 2, Math.round(ivl * c.ease * 1.3))
    c.ease = Math.max(1.3, (c.ease ?? 2.5) + (grade === 1 ? -0.15 : grade === 3 ? 0.15 : 0))
    c.due = now + c.ivl * DAY
  }
  c.reps = (c.reps ?? 0) + 1
  c.updatedAt = now
  return c
}

export const nextLabel = (card, grade) => {
  const c = schedule(card, grade)
  if (grade === 0) return '10 Min.'
  return c.ivl === 1 ? '1 Tag' : c.ivl < 31 ? `${c.ivl} Tage` : c.ivl < 365 ? `${Math.round(c.ivl / 30)} Mon.` : `${(c.ivl / 365).toFixed(1).replace('.', ',')} J.`
}

// Sync-Zusammenführung
export async function mergeVocab(remote) {
  if (!Array.isArray(remote)) return 0
  const list = await loadVocab()
  const byId = new Map(list.map(c => [c.id, c]))
  let changed = 0
  for (const rc of remote) {
    const lc = byId.get(rc.id)
    if (!lc || (rc.updatedAt ?? 0) > (lc.updatedAt ?? 0)) { byId.set(rc.id, rc); changed++ }
  }
  if (changed) await saveVocab([...byId.values()])
  return changed
}

/* ---------- Satz um die Auswahl ---------- */
export function sentenceAround(range) {
  try {
    const block = range.startContainer.parentElement?.closest('p, li, blockquote, td, div') ?? range.startContainer.parentElement
    const text = block.textContent.replace(/\s+/g, ' ')
    const pre = block.ownerDocument.createRange()
    pre.setStart(block, 0); pre.setEnd(range.startContainer, range.startOffset)
    const pos = pre.toString().replace(/\s+/g, ' ').length
    const start = Math.max(text.lastIndexOf('. ', pos), text.lastIndexOf('! ', pos), text.lastIndexOf('? ', pos))
    const ends = ['. ', '! ', '? '].map(x => text.indexOf(x, pos)).filter(x => x >= 0)
    const end = ends.length ? Math.min(...ends) + 1 : text.length
    return text.slice(start >= 0 ? start + 2 : 0, end).trim().slice(0, 400)
  } catch { return '' }
}

/* ---------- Bibliothekskarte ---------- */
export async function renderVocabCard() {
  const el = $('#vocab')
  if (!el) return
  const list = await loadVocab()
  const all = live(list), due = dueCards(list)
  el.hidden = !all.length
  if (el.hidden) return
  el.innerHTML = `<div><small>Vokabeln</small><strong>${due.length ? `${due.length} ${due.length === 1 ? 'Wort wartet' : 'Wörter warten'} auf dich` : 'Alles gelernt für heute'}</strong>
    <span>${all.length} ${all.length === 1 ? 'Wort' : 'Wörter'} aus deinen Büchern</span></div>
    <div class="row">${due.length ? '<button class="btn primary" data-vc="learn">Üben</button>' : ''}<button class="btn ghost" data-vc="list">Alle ansehen</button></div>`
}

export function initVocab() {
  $('#vocab')?.addEventListener('click', e => {
    const a = e.target.closest('[data-vc]')?.dataset.vc
    if (a === 'learn') learn()
    if (a === 'list') showList()
  })
}

/* ---------- Üben ---------- */
export async function learn() {
  let list = await loadVocab()
  let queue = dueCards(list).sort((a, b) => (a.due ?? 0) - (b.due ?? 0))
  let done = 0
  while (queue.length) {
    const card = queue.shift()
    const re = new RegExp(`(${card.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
    const ctx = card.sentence ? esc(card.sentence).replace(re, '<mark>$1</mark>') : ''
    // Vorderseite (erst das close-Ereignis des vorigen Dialogs abwarten)
    await tick()
    let { action } = await dialog(`<div class="vc-card"><small>${done + 1} von ${done + queue.length + 1}</small>
      <h2 class="vc-word">${esc(card.word)}</h2>${ctx ? `<p class="vc-ctx">${ctx}</p>` : ''}
      <div class="acts"><button class="btn ghost" value="cancel">Beenden</button><button class="btn primary" value="show" autofocus>Bedeutung zeigen</button></div></div>`)
    if (action !== 'show') break
    // Rückseite
    await tick()
    ;({ action } = await dialog(`<div class="vc-card"><small>${done + 1} von ${done + queue.length + 1}</small>
      <h2 class="vc-word">${esc(card.word)}</h2>${ctx ? `<p class="vc-ctx">${ctx}</p>` : ''}
      <div class="vc-def">${card.def ? esc(card.def) : '<em>Keine Bedeutung gespeichert.</em>'}</div>
      <p class="vc-src">${esc(card.bookTitle || '')}</p>
      <div class="vc-grades">${['Nochmal', 'Schwer', 'Gut', 'Leicht'].map((l, g) => `<button class="btn ${g === 2 ? 'primary' : 'outline'}" value="g${g}"><span>${l}</span><small>${nextLabel(card, g)}</small></button>`).join('')}</div>
      <div class="acts"><button class="btn ghost" value="cancel">Beenden</button></div></div>`))
    if (!action.startsWith('g')) break
    const grade = +action[1]
    const next = schedule(card, grade)
    list = await loadVocab()
    const i = list.findIndex(c => c.id === card.id)
    if (i >= 0) list[i] = next
    await saveVocab(list)
    if (grade === 0) queue.push(next)
    done++
  }
  if (done) toast(`${done} ${done === 1 ? 'Karte' : 'Karten'} geübt`)
  renderVocabCard()
}

/* ---------- Liste & Export ---------- */
async function showList() {
  const list = live(await loadVocab()).sort((a, b) => b.createdAt - a.createdAt)
  const fmtDue = c => { const d = Math.ceil(((c.due ?? 0) - Date.now()) / DAY); return d <= 0 ? 'fällig' : d === 1 ? 'morgen' : `in ${d} Tagen` }
  const { action } = await dialog(`<h2>Vokabeln (${list.length})</h2>
    <div class="vc-list">${list.map(c => `<label class="vc-row"><input type="checkbox" name="del" value="${esc(c.id)}">
      <span><strong>${esc(c.word)}</strong> ${c.def ? `· ${esc(c.def.slice(0, 90))}` : ''}<small>${esc(c.bookTitle || '')} · ${fmtDue(c)}</small></span></label>`).join('')}</div>
    <div class="acts" style="flex-wrap:wrap"><button class="btn ghost" value="delete" style="margin-inline-end:auto;color:var(--danger)">Markierte löschen</button>
    <button class="btn ghost" value="export">Für Anki exportieren</button><button class="btn primary" value="ok">Fertig</button></div>`)
  if (action === 'export') {
    const clean = s => (s || '').replace(/[\t\n\r]+/g, ' ')
    const tsv = '#separator:tab\n#html:false\n#columns:Wort\tBedeutung\tSatz\tBuch\n' + list.map(c => [c.word, c.def, c.sentence, c.bookTitle].map(clean).join('\t')).join('\n')
    download(new Blob([tsv], { type: 'text/tab-separated-values' }), 'Lesezeichen-Vokabeln.txt')
  }
  if (action === 'delete') {
    const ids = new Set([...document.querySelectorAll('#dlg input[name=del]:checked')].map(i => i.value))
    if (ids.size) {
      const all = await loadVocab()
      const now = Date.now()
      for (const c of all) if (ids.has(c.id)) { c.deleted = true; c.updatedAt = now }
      await saveVocab(all)
      toast(`${ids.size} gelöscht`)
    }
  }
  renderVocabCard()
}
