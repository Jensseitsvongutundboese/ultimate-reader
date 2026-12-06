# Lesezeichen – E-Book- & PDF-Reader

**App öffnen:** https://jensseitsvongutundboese.github.io/ultimate-reader/

**Version 2 mit „Schnitt“ (zum Vergleich):** https://jensseitsvongutundboese.github.io/ultimate-reader/v2/ – Quellcode im Branch `schnitt`, als eigenständige Kopie im Ordner `v2/`.

Ein schneller, offline-fähiger Reader für **EPUB, PDF, MOBI, AZW/AZW3, FB2, CBZ und TXT** als Progressive Web App.
Läuft im Browser auf Handy, Tablet und Computer und lässt sich dort als App installieren.

## Funktionen

- **Bibliothek** mit Covern, Regalen (Lese ich, Ungelesen, Gelesen, E-Books, PDFs, eigene Schlagwörter), Suche, Sortierung, „Weiterlesen“-Karte, Drag & Drop
- **Reader** für alle Formate (über [foliate-js](https://github.com/johnfactotum/foliate-js)): Seiten- oder Scrollmodus, zwei Spalten, Tippzonen, Wischen, Tastatur, Mausrad, Vollbild
- **Darstellung**: Themen im Aa-Menü mit Namen (Original, Papier, Ruhig, Abend, Nacht, dazu Automatisch und je nach Design Mitternacht/1-Bit), Schriftarten (u. a. Literata, Atkinson Hyperlegible), Größe, Zeilenabstand, Ränder, Textbreite, Blocksatz, Silbentrennung, Helligkeit
- **PDF**: Einzel-/Doppelseite, Zoom (Seite, Breite, 100–200 %), Invertieren im Dunkelmodus, Volltextsuche, Markierungen
- **Markierungen** in 4 Farben + Unterstreichen, **Notizen**, **Lesezeichen**, Export als Markdown
- **Volltextsuche** mit Kontext und Kapitel
- **Vorlesen** (Web Speech API) mit Wort-Hervorhebung, automatischem Umblättern, Stimmen- und Tempowahl
- **Wörterbuch** (Wiktionary) plus Links zu Duden, DWDS, Wikipedia; **Übersetzen** über DeepL
- **Fortschritt**: Prozent, Seite/Position, geschätzte Restlesezeit, Lesezeit-Statistik, Lesesträhne
- **Synchronisierung** über WebDAV (Nextcloud, ownCloud, eigener Server …) inkl. optionalem Upload der Buchdateien; alternativ Sicherungsdatei exportieren/importieren. Zusammenführung pro Datensatz, neuere Änderung gewinnt, Löschungen werden mitsynchronisiert.
- **6 App-Designs**: Leinen, Zeitung, Holzregal, Mitternacht, Bonbon und **1-Bit** (nur Schwarz und Weiß, Cover und Bilder werden live gerastert) (unter Einstellungen umschaltbar)
- **Rückblick**: täglich wechselnde Auswahl deiner Markierungen in der Bibliothek
- **Auto-Blättern**, **Einschlaf-Timer** fürs Vorlesen, **Blätter-Animation**, **Fußnoten-Popups**
- **Zitat als Bild** zum Teilen, **Listenansicht**, **Lese-Kalender**, **Tagesziel**
- **Entdecken**: kostenlose Bücher direkt in der App. Suche in über 70.000 Titeln von Project Gutenberg (Sprache, Thema, Beliebtheit) und beliebige **OPDS-Kataloge** (Calibre-Server, Kavita, Komga, Standard Ebooks, Feedbooks …) mit Anmeldung und Suche. Ein Klick legt das Buch in die Bibliothek. Blockt ein Server den Download (CORS), bietet die App den direkten Link an, optional lässt sich ein CORS-Proxy eintragen.
- **KI-Lesehilfe** (Taste K) mit eigenem Claude-API-Schlüssel: „Was bisher geschah“ genau bis zur aktuellen Stelle ohne Spoiler, Kapitel zusammenfassen, Fragen zum Buch stellen, markierte Stelle erklären lassen. Der Schlüssel bleibt auf dem Gerät, der Buchtext geht nur bei Nutzung direkt an Anthropic.
- **Texterkennung (OCR)** für eingescannte PDFs, offline auf dem Gerät (Tesseract, Deutsch und Englisch): danach kann man darin suchen, markieren, Notizen machen und die KI nutzen.
- **Fokus-Lesen** (Taste W): ein Wort nach dem anderen mit festem Blickpunkt, 150–900 Wörter pro Minute, längere Pausen an Satzzeichen, Satz vor/zurück. Startet an der aktuellen Seite und springt beim Beenden genau zum letzten Wort.
- **Vokabeltrainer**: Im Wörterbuch „Als Vokabel merken“ speichert Wort, Bedeutung und den Satz aus dem Buch. Üben mit Karteikarten und Wiederholung im richtigen Abstand (SM-2), Karte in der Bibliothek, Export für Anki, wird mitsynchronisiert.
- **Offline** dank Service Worker, alle Daten in IndexedDB auf dem Gerät
- **„Öffnen mit“** für installierte App (File Handling API)

## Starten

Keine Build-Schritte nötig, nur ein statischer Webserver:

```bash
npx http-server -c-1 .
# dann http://localhost:8080 öffnen
```

Zum Veröffentlichen genügt jedes statische Hosting (GitHub Pages, Netlify, Cloudflare Pages …). Für Service Worker und Installation ist HTTPS nötig.

## WebDAV-Sync einrichten

Unter „Sync“ in der Bibliothek Server-Adresse, Benutzer und (App-)Passwort eintragen. Die App legt dort den Ordner `lesezeichen/` mit `state.json` und optional `books/` an.
Der Server muss Browser-Zugriffe (CORS) für den Ursprung der App erlauben, inklusive der Methoden `GET, PUT, MKCOL` und der Header `Authorization, Content-Type`.

## Aufbau der Oberfläche

Unten (Handy) bzw. links (Desktop) sitzt die Navigation: **Jetzt lesen** (Weiterlesen, Regale, Tagesziel, Rückblick), **Bibliothek** (Sammlungen, Sortierung, Raster/Liste), **Entdecken** (kostenlose Bücher, OPDS) und **Suche**. Große Titel schrumpfen beim Scrollen in die Leiste. Menüs erscheinen auf dem Handy als Sheets von unten und lassen sich nach unten wegwischen. Das ⋯ am Cover öffnet ein Menü mit Buchdetails (eigenes Sheet), „Möchte ich lesen“ und mehr. Im Leser setzt Doppeltippen ein Lesezeichen; der Seitenwechsel (Gleiten, Sofort, Scrollen) steht im Aa-Menü.

## Tastenkürzel

| Taste | Aktion |
|---|---|
| ← → / Leertaste | Blättern |
| T | Inhalt & Notizen |
| N | Notizen |
| / | Suche |
| B | Lesezeichen |
| R | Vorlesen |
| A | Schrift & Thema (Aa) |
| F | Vollbild |
| P | Auto-Blättern |
| K | KI-Lesehilfe |
| W | Fokus-Lesen (darin: Leertaste Start/Pause, ←/→ Satz, ↑/↓ Tempo) |
| ? | Bedienung & Tastenkürzel |
| Esc | Menü schließen / Zurück |

## Aufbau

```
index.html          App-Gerüst
css/app.css         Gestaltung
js/app.js           Start, Routing, Drag & Drop, Statistik
js/library.js       Import, Metadaten, Cover, Regale
js/reader.js        Reader, Markierungen, Suche, Einstellungen
js/tts.js           Vorlesen
js/sync.js          Zusammenführen, WebDAV, Sicherung
js/convert.js       TXT → FB2, Beispielbuch
js/db.js            IndexedDB
sw.js               Offline-Cache
vendor/foliate/     foliate-js (MIT) inkl. pdf.js
```

## Lizenzen

foliate-js © John Factotum, MIT. pdf.js © Mozilla, Apache 2.0. tesseract.js und tesseract.js-core © Jerome Wu u. a., Apache 2.0, Sprachdaten von tesseract-ocr/tessdata (Apache 2.0).
