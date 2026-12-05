// Konvertierungen: TXT -> FB2 (damit Textdateien wie E-Books paginiert werden)
// und ein eingebautes Beispielbuch (Handbuch der App).

const xmlEsc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])

function decodeText(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) }
  catch { return new TextDecoder('windows-1252').decode(buf) }
}

// „Kapitel 3“, „Chapter IV“, aber auch „Erstes Kapitel“, „Sechsunddreißigstes Kapitel“, „Book the Second“
const CHAPTER_RE = /^\s*(\p{L}+(tes|stes|ter|ster|te|ste)\s+)?(kapitel|chapter|teil|part|buch|book|prolog|epilog|prologue|epilogue|vorwort|nachwort)\b.{0,60}$|^\s*([IVXLC]+|\d{1,3})\.?\s*$/iu

// Project-Gutenberg-Texte: Vorspann und Lizenz abtrennen, Titel und Autor übernehmen.
function stripGutenberg(text) {
  const start = text.match(/^\*{3}\s*START OF (THE|THIS) PROJECT GUTENBERG.*$/im)
  if (!start) return { text }
  const head = text.slice(0, start.index)
  const meta = k => head.match(new RegExp(`^${k}:\\s*(.+)$`, 'im'))?.[1].trim()
  let body = text.slice(start.index + start[0].length)
  const end = body.search(/^\*{3}\s*END OF (THE|THIS) PROJECT GUTENBERG|^End of (the )?Project Gutenberg/im)
  if (end > 0) body = body.slice(0, end)
  body = body.replace(/^\s*(Produced by|This eBook was prepared)[\s\S]*?\n\s*\n/i, '')
  return { text: body, title: meta('Title'), author: meta('Author'), lang: meta('Language') }
}
const LANGS = { german: 'de', deutsch: 'de', english: 'en', french: 'fr', italian: 'it', spanish: 'es', dutch: 'nl' }

export function buildFB2({ title, author = '', lang = 'de', sections }) {
  const [first, ...rest] = author.trim().split(/\s+/)
  const last = rest.pop() ?? ''
  const authorXML = author ? `<author><first-name>${xmlEsc([first, ...rest].join(' '))}</first-name><last-name>${xmlEsc(last)}</last-name></author>` : ''
  const body = sections.map(s => `<section>${s.title ? `<title><p>${xmlEsc(s.title)}</p></title>` : ''}${s.paras.map(p => `<p>${xmlEsc(p)}</p>`).join('')}</section>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info>${authorXML}<book-title>${xmlEsc(title)}</book-title><lang>${lang}</lang></title-info>
<document-info><program-used>Lesezeichen Reader</program-used></document-info></description>
<body><title><p>${xmlEsc(title)}</p></title>${body}</body></FictionBook>`
}

export async function txtToFB2(file) {
  const pg = stripGutenberg(decodeText(await file.arrayBuffer()).replace(/\r\n?/g, '\n'))
  const text = pg.text
  const title = pg.title || file.name.replace(/\.[^.]+$/, '')
  // Absätze: Leerzeilen trennen; gibt es keine, dann jede Zeile ein Absatz
  const blocks = /\n\s*\n/.test(text) ? text.split(/\n\s*\n/) : text.split('\n')
  const sections = [{ title: '', paras: [] }]
  for (let b of blocks) {
    b = b.replace(/\s*\n\s*/g, ' ').trim()
    if (!b) continue
    if (b.length < 70 && CHAPTER_RE.test(b)) sections.push({ title: b, paras: [] })
    else sections.at(-1).paras.push(b)
  }
  if (!sections[0].paras.length && sections.length > 1) sections.shift()
  const lang = LANGS[(pg.lang || '').toLowerCase()] || 'de'
  const xml = buildFB2({ title, author: pg.author || '', lang, sections })
  return new File([xml], `${title}.fb2`, { type: 'application/x-fictionbook+xml' })
}

export function sampleBook() {
  const sections = [
    { title: 'Willkommen', paras: [
      'Schön, dass du da bist. Dieses kleine Handbuch ist selbst ein E-Book: Du kannst hier alles ausprobieren, was die App kann, ohne erst eine eigene Datei zu suchen.',
      'Lesezeichen öffnet EPUB, PDF, MOBI, AZW3, FB2, CBZ-Comics und einfache Textdateien. Alles wird lokal auf deinem Gerät gespeichert und funktioniert auch ohne Internet.',
      'Zum Blättern tippst du auf den linken oder rechten Rand, wischst zur Seite oder nutzt die Pfeiltasten. Ein Tipp in die Mitte blendet die Leisten aus, damit nur noch der Text bleibt.',
    ] },
    { title: 'Markieren und Notizen', paras: [
      'Wähle ein paar Wörter aus, zum Beispiel diesen Satz. Es erscheint ein kleines Menü mit vier Farben, Unterstreichen und weiteren Aktionen.',
      'Mit „Notiz“ hängst du eigene Gedanken an eine Stelle. Alle Markierungen findest du im Inhaltsverzeichnis unter dem Reiter „Notizen“. Von dort springst du direkt zurück zur Stelle oder exportierst alles als Markdown.',
      'Ein Lesezeichen setzt du mit dem Band-Symbol oben rechts oder mit der Taste B.',
    ] },
    { title: 'Wörterbuch, Übersetzen und Suche', paras: [
      'Markiere ein einzelnes Wort und tippe auf „Wörterbuch“. Die App zeigt dir die Bedeutung aus dem Wiktionary an, sofern du online bist.',
      '„Übersetzen“ öffnet die markierte Stelle in einem Übersetzer. „Suchen“ findet alle Vorkommen im ganzen Buch, mit Kontext und Kapitelangabe.',
    ] },
    { title: 'Vorlesen', paras: [
      'Tippe auf das Lautsprecher-Symbol, und die App liest dir das Buch vor. Das aktuelle Wort wird dabei hervorgehoben und die Seiten blättern von allein um.',
      'Du kannst Stimme und Tempo wählen und mit „Vorlesen ab hier“ an einer markierten Stelle einsteigen. Die verfügbaren Stimmen hängen von deinem Gerät ab; auf dem iPhone, Android und unter Windows gibt es sehr natürliche Stimmen.',
    ] },
    { title: 'Darstellung', paras: [
      'Über das „Aa“-Symbol stellst du Schriftart, Schriftgröße, Zeilenabstand, Ränder, Blocksatz und Silbentrennung ein. Es gibt helle, sepiafarbene, dunkle und tiefschwarze Themen, die auf OLED-Bildschirmen Akku sparen.',
      'Du kannst zwischen Seitenansicht und Endlos-Scrollen wechseln und auf großen Bildschirmen zwei Spalten wie in einem aufgeschlagenen Buch nutzen. PDFs lassen sich zoomen und im Dunkelmodus invertieren.',
    ] },
    { title: 'Synchronisierung', paras: [
      'Fortschritt, Markierungen, Notizen und Lesezeichen lassen sich zwischen deinen Geräten abgleichen. Über „Sync“ in der Bibliothek verbindest du einen WebDAV-Speicher wie Nextcloud, ownCloud, Box oder einen eigenen Server. Wahlweise werden auch die Buchdateien selbst hochgeladen.',
      'Ohne Server geht es auch: Exportiere eine Sicherung als Datei und importiere sie auf einem anderen Gerät. Beim Zusammenführen gewinnt immer die neuere Änderung, nichts wird doppelt angelegt.',
    ] },
    { title: 'Tastenkürzel', paras: [
      'Pfeiltasten oder Leertaste: blättern. T: Inhalt und Notizen. Schrägstrich: suchen. B: Lesezeichen. R: vorlesen. A: Darstellung. F: Vollbild. Esc: zurück zur Bibliothek.',
      'Viel Freude beim Lesen!',
    ] },
  ]
  const xml = buildFB2({ title: 'Lesezeichen – Handbuch', author: 'Lesezeichen Team', sections })
  return new File([xml], 'Lesezeichen-Handbuch.fb2', { type: 'application/x-fictionbook+xml' })
}
