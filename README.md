# Lesezeichen – E-Book- & PDF-Reader

**App öffnen:** https://jensseitsvongutundboese.github.io/ultimate-reader/

Ein schneller, offline-fähiger Reader für **EPUB, PDF, MOBI, AZW/AZW3, FB2, CBZ und TXT** als Progressive Web App.
Läuft im Browser auf Handy, Tablet und Computer und lässt sich dort als App installieren.

## Schnitt: ein Buch entlang eines Fadens neu lesen

Tippe im Reader auf die Schere (oder **S**) und wähle eine Figur, einen Ort oder irgendein Wort. Lesezeichen setzt aus allen Stellen, an denen dieser Faden vorkommt, ein neues, durchgehend lesbares Buch zusammen: nur Crampas. Nur das Meer. Mit zwei Fäden und „Nur Begegnungen“ nur die Stellen, an denen sie zusammenkommen.

- Die **Partitur** zeigt, wo jeder Faden durchs Buch läuft; Überfahren zeigt die Stelle, Klicken springt im Schnitt dorthin.
- **Spoiler-Schutz:** Was hinter deiner Lesefront liegt, bleibt verhüllt, bis du es ausdrücklich aufdeckst.
- **„Hier liest du gerade“** markiert im Schnitt deine Stelle. Ideal, wenn du nach einer Pause nicht mehr weißt, wer jemand war.
- **Im Buch öffnen** springt an die Originalstelle, ohne deine Leseposition zu verschieben. „Zurück zum Schnitt“, „Zu meiner Stelle“ oder „Hier weiterlesen“.
- Figuren und Orte werden lokal aus dem Text erkannt, ohne Internet und ohne Dienst. Gezogene Fäden erscheinen auch im Fortschrittsbalken.
- Ein Wort im Text markieren → **Faden ziehen**.

## Funktionen

- **Bibliothek** mit Covern, Regalen (Lese ich, Ungelesen, Gelesen, E-Books, PDFs, eigene Schlagwörter), Suche, Sortierung, „Weiterlesen“-Karte, Drag & Drop
- **Reader** für alle Formate (über [foliate-js](https://github.com/johnfactotum/foliate-js)): Seiten- oder Scrollmodus, zwei Spalten, Tippzonen, Wischen, Tastatur, Mausrad, Vollbild
- **Darstellung**: 5 Themen + Auto (Hell, Sepia, Grau, Dunkel, OLED-Schwarz), Schriftarten (u. a. Literata, Atkinson Hyperlegible), Größe, Zeilenabstand, Ränder, Textbreite, Blocksatz, Silbentrennung, Helligkeit
- **PDF**: Einzel-/Doppelseite, Zoom (Seite, Breite, 100–200 %), Invertieren im Dunkelmodus, Volltextsuche, Markierungen
- **Markierungen** in 4 Farben + Unterstreichen, **Notizen**, **Lesezeichen**, Export als Markdown
- **Volltextsuche** mit Kontext und Kapitel
- **Vorlesen** (Web Speech API) mit Wort-Hervorhebung, automatischem Umblättern, Stimmen- und Tempowahl
- **Wörterbuch** (Wiktionary) plus Links zu Duden, DWDS, Wikipedia; **Übersetzen** über DeepL
- **Fortschritt**: Prozent, Seite/Position, geschätzte Restlesezeit, Lesezeit-Statistik, Lesesträhne
- **Synchronisierung** über WebDAV (Nextcloud, ownCloud, eigener Server …) inkl. optionalem Upload der Buchdateien; alternativ Sicherungsdatei exportieren/importieren. Zusammenführung pro Datensatz, neuere Änderung gewinnt, Löschungen werden mitsynchronisiert.
- **5 App-Designs**: Leinen, Zeitung, Holzregal, Mitternacht, Bonbon (unter Einstellungen umschaltbar)
- **Rückblick**: täglich wechselnde Auswahl deiner Markierungen in der Bibliothek
- **Auto-Blättern**, **Einschlaf-Timer** fürs Vorlesen, **Blätter-Animation**, **Fußnoten-Popups**
- **Zitat als Bild** zum Teilen, **Listenansicht**, **Lese-Kalender**, **Tagesziel**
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

## Tastenkürzel

| Taste | Aktion |
|---|---|
| ← → / Leertaste | Blättern |
| T | Inhalt & Notizen |
| N | Notizen |
| / | Suche |
| B | Lesezeichen |
| R | Vorlesen |
| A | Darstellung |
| F | Vollbild |
| P | Auto-Blättern |
| S | Schnitt (Faden ziehen) |
| Esc | Zurück |

## Aufbau

```
index.html          App-Gerüst
css/app.css         Gestaltung
js/app.js           Start, Routing, Drag & Drop, Statistik
js/library.js       Import, Metadaten, Cover, Regale
js/reader.js        Reader, Markierungen, Suche, Einstellungen
js/tts.js           Vorlesen
js/sync.js          Zusammenführen, WebDAV, Sicherung
js/schnitt.js       Schnitt: Buch-Index, Namenserkennung, Fäden, Partitur
js/convert.js       TXT → FB2 (inkl. Gutenberg-Texte), Beispielbuch
js/db.js            IndexedDB
sw.js               Offline-Cache
vendor/foliate/     foliate-js (MIT) inkl. pdf.js
```

## Lizenzen

foliate-js © John Factotum, MIT. pdf.js © Mozilla, Apache 2.0.
