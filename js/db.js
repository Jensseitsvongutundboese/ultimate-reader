// Kleiner Promise-Wrapper um IndexedDB, mit In-Memory-Fallback,
// falls IndexedDB nicht verfügbar ist (z. B. in manchen Sandbox-Frames).

const DB_NAME = 'ultimate-reader'
const VERSION = 1
const STORES = ['books', 'files', 'annotations', 'kv', 'sessions']

let dbPromise
let memory = null

function openDB() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    let req
    try { req = indexedDB.open(DB_NAME, VERSION) } catch (e) { return reject(e) }
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files')
      if (!db.objectStoreNames.contains('annotations')) {
        const s = db.createObjectStore('annotations', { keyPath: 'id' })
        s.createIndex('bookId', 'bookId')
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
      if (!db.objectStoreNames.contains('sessions')) {
        const s = db.createObjectStore('sessions', { keyPath: 'id' })
        s.createIndex('bookId', 'bookId')
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('IndexedDB blockiert'))
  }).catch(e => {
    console.warn('IndexedDB nicht verfügbar, nutze Arbeitsspeicher', e)
    memory = Object.fromEntries(STORES.map(s => [s, new Map()]))
    return null
  })
  return dbPromise
}

const keyOf = (store, value, key) => key ?? value?.id

async function run(store, mode, fn) {
  const db = await openDB()
  if (!db) return fn(null)
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = fn(tx.objectStore(store))
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export const db = {
  async get(store, key) {
    const r = await run(store, 'readonly', s => s ? s.get(key) : null)
    return memory ? memory[store].get(key) : r
  },
  async put(store, value, key) {
    if ((await openDB()) === null) { memory[store].set(keyOf(store, value, key), value); return }
    return run(store, 'readwrite', s => key === undefined ? s.put(value) : s.put(value, key))
  },
  async del(store, key) {
    if ((await openDB()) === null) { memory[store].delete(key); return }
    return run(store, 'readwrite', s => s.delete(key))
  },
  async all(store) {
    if ((await openDB()) === null) return [...memory[store].values()]
    return run(store, 'readonly', s => s.getAll())
  },
  async byIndex(store, index, value) {
    if ((await openDB()) === null) return [...memory[store].values()].filter(v => v[index] === value)
    return run(store, 'readonly', s => s.index(index).getAll(value))
  },
  async isPersistent() {
    return (await openDB()) !== null
  },
}

export async function getSetting(key, fallback) {
  const v = await db.get('kv', key)
  return v === undefined ? fallback : v
}
export const setSetting = (key, value) => db.put('kv', value, key)
