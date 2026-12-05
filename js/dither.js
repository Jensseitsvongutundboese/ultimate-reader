// 1-Bit-Werkzeuge: Atkinson-Dithering für Cover (wie MacPaint 1984)
// und ein SVG-Filter mit geordnetem 8×8-Bayer-Raster für Lese- und PDF-Seiten.

const cache = new Map()

// Rechnet ein Bild in reines Schwarz/Weiß um. w = Breite in CSS-Pixeln.
export async function ditherBlob(blob, w, h) {
  const bmp = await createImageBitmap(blob)
  h ??= Math.round(bmp.height * w / bmp.width)
  const c = new OffscreenCanvas(w, h)
  const g = c.getContext('2d', { willReadFrequently: true })
  // „Cover“-Zuschnitt wie object-fit: cover
  const s = Math.max(w / bmp.width, h / bmp.height)
  const dw = bmp.width * s, dh = bmp.height * s
  g.fillStyle = '#fff'
  g.fillRect(0, 0, w, h)
  g.drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh)
  const img = g.getImageData(0, 0, w, h)
  const d = img.data
  const lum = new Float32Array(w * h)
  // Luminanz mit leichter Kontrastanhebung, damit Cover nicht im Grau versinken
  for (let i = 0; i < w * h; i++) {
    const l = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]
    lum[i] = Math.min(255, Math.max(0, (l - 128) * 1.25 + 128))
  }
  const spread = (x, y, e) => { if (x >= 0 && x < w && y < h) lum[y * w + x] += e }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const old = lum[i]
      const v = old < 128 ? 0 : 255
      const e = (old - v) / 8 // Atkinson verteilt nur 6/8 des Fehlers: kräftigere Kontraste
      spread(x + 1, y, e); spread(x + 2, y, e)
      spread(x - 1, y + 1, e); spread(x, y + 1, e); spread(x + 1, y + 1, e)
      spread(x, y + 2, e)
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v
      d[i * 4 + 3] = 255
    }
  }
  g.putImageData(img, 0, 0)
  return c.convertToBlob({ type: 'image/png' })
}

export async function ditherURL(key, blob, w, h) {
  const k = `${key}@${w}x${h}`
  if (!cache.has(k)) cache.set(k, ditherBlob(blob, w, h).then(b => URL.createObjectURL(b)))
  return cache.get(k)
}

// 8×8-Bayer-Matrix als Graustufen-PNG (Schwellwerte 0–1)
const BAYER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAAAAADhZOFXAAAAU0lEQVR4nAFIALf/AAGBIaEJiSmpAMFB4WHJSelpADGxEZE5uRmZAPFx0VH5edlZAA2NLa0FhSWlAM1N7W3FReVlAD29HZ01tRWVAP193V31ddVVOIQfwYatBHAAAAAASUVORK5CYII='

// Fügt den SVG-Filter #ur-dither einmalig ins Dokument ein:
// Graustufen − Bayer-Schwelle + 1 (Alpha bleibt 1) → steile Stufe auf 0 oder 1.
export function ensureDitherFilter(doc = document) {
  if (!doc.body || doc.getElementById('ur-dither')) return
  const div = doc.createElement('div')
  div.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
    <filter id="ur-dither" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 1 0" result="gray"/>
      <feImage href="${BAYER}" x="0" y="0" width="8" height="8" preserveAspectRatio="none" style="image-rendering:pixelated" result="cell"/>
      <feTile in="cell" result="bayer"/>
      <feComposite in="gray" in2="bayer" operator="arithmetic" k1="0" k2="1" k3="-1" k4="1" result="diff"/>
      <feComponentTransfer in="diff">
        <feFuncR type="linear" slope="255" intercept="-254"/><feFuncG type="linear" slope="255" intercept="-254"/>
        <feFuncB type="linear" slope="255" intercept="-254"/>
      </feComponentTransfer>
    </filter></svg>`
  doc.body.append(div.firstElementChild)
}
