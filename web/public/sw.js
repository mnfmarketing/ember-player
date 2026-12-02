// Ember's helper in the browser:
// 1. Keeps the app itself so it opens without a connection.
// 2. Plays books: "ember-file/<ref>" answers the player's byte-range requests from a file saved in the
//    browser, or straight from Google Drive with your sign-in pass (which never leaves this browser).

const APP_CACHE = 'ember-app-v1'
const FILE_CACHE = 'ember-files'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('ember-app-') && k !== APP_CACHE) await caches.delete(k)
    await self.clients.claim()
  })())
})

function readToken() {
  return new Promise(resolve => {
    const req = indexedDB.open('ember')
    req.onerror = () => resolve(null)
    req.onupgradeneeded = () => { req.transaction.abort(); resolve(null) }
    req.onsuccess = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('kv')) { db.close(); return resolve(null) }
      const g = db.transaction('kv').objectStore('kv').get('driveToken')
      g.onsuccess = () => { db.close(); resolve(g.result || null) }
      g.onerror = () => { db.close(); resolve(null) }
    }
  })
}

function parseRange(h, size) {
  const m = /bytes=(\d*)-(\d*)/.exec(h || '')
  if (!m) return null
  let start, end
  if (m[1] === '') { start = Math.max(size - Number(m[2] || 0), 0); end = size - 1 }
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1 }
  if (start > end || start >= size) return null
  return [start, end]
}

async function fromSaved(key, range) {
  const c = await caches.open(FILE_CACHE)
  const hit = await c.match(key)
  if (!hit) return null
  const blob = await hit.blob()
  const type = hit.headers.get('Content-Type') || 'audio/mp4'
  const r = parseRange(range, blob.size)
  if (!r) {
    return new Response(blob, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(blob.size), 'Accept-Ranges': 'bytes' } })
  }
  const [s, e] = r
  return new Response(blob.slice(s, e + 1), {
    status: 206,
    headers: { 'Content-Type': type, 'Content-Length': String(e - s + 1), 'Content-Range': `bytes ${s}-${e}/${blob.size}`, 'Accept-Ranges': 'bytes' },
  })
}

const TYPES = { m4b: 'audio/mp4', m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav', aac: 'audio/aac', webm: 'audio/webm' }

async function fromDrive(id, name, range) {
  const t = await readToken()
  if (!t || !t.access) return new Response('Sign in to Google Drive', { status: 401 })
  const headers = { Authorization: 'Bearer ' + t.access }
  if (range) headers.Range = range
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, { headers })
  if (r.status === 401 || r.status === 403) {
    for (const c of await self.clients.matchAll()) c.postMessage({ type: 'drive-auth', status: r.status })
  }
  const ext = (name.split('.').pop() || '').toLowerCase()
  const out = new Headers()
  for (const h of ['Content-Length', 'Content-Range']) { const v = r.headers.get(h); if (v) out.set(h, v) }
  out.set('Accept-Ranges', 'bytes')
  out.set('Content-Type', TYPES[ext] || r.headers.get('Content-Type') || 'audio/mp4')
  return new Response(r.body, { status: r.status, headers: out })
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (url.origin !== location.origin) return
  const i = url.pathname.indexOf('/ember-file/')
  if (i >= 0) {
    const ref = decodeURIComponent(url.pathname.slice(i + 12))
    const range = e.request.headers.get('Range')
    const base = url.origin + url.pathname.slice(0, i + 12)
    e.respondWith((async () => {
      if (ref.startsWith('drive:')) {
        // "drive:<id>/<name>": saved under "drive:<id>".
        const rest = ref.slice(6)
        const slash = rest.indexOf('/')
        const id = slash >= 0 ? rest.slice(0, slash) : rest
        const saved = await fromSaved(base + encodeURIComponent('drive:' + id), range)
        if (saved) return saved
        return fromDrive(id, slash >= 0 ? rest.slice(slash + 1) : '', range)
      }
      const saved = await fromSaved(base + encodeURIComponent(ref), range)
      if (saved) return saved
      return new Response('Not saved in this browser', { status: 404 })
    })())
    return
  }
  if (e.request.method !== 'GET') return
  // The app: the newest from the network, the saved copy without a connection.
  e.respondWith((async () => {
    const cache = await caches.open(APP_CACHE)
    try {
      const r = await fetch(e.request)
      if (r.ok && (r.type === 'basic' || r.type === 'default')) cache.put(e.request, r.clone())
      return r
    } catch {
      const hit = await cache.match(e.request, { ignoreSearch: true })
      if (hit) return hit
      if (e.request.mode === 'navigate') {
        const index = await cache.match(new URL('./', self.registration.scope).href)
        if (index) return index
      }
      throw new Error('offline')
    }
  })())
})
