import { openDB, type IDBPDatabase } from 'idb'

// Everything Ember keeps in this browser. Nothing leaves it except your own Drive sync files.

export type StoreName =
  | 'books' | 'tracks' | 'chapters' | 'bookmarks' | 'clips' | 'events' | 'days' | 'shelves'
  | 'folders' | 'podcasts' | 'episodes' | 'kv' | 'covers' | 'notes'

let dbp: Promise<IDBPDatabase> | null = null
let dbName = 'ember'

/** The demo (and the screenshot checks) use their own database, so they never touch your library. */
export function useDemoDatabase() { dbName = 'ember-demo' }

export function db(): Promise<IDBPDatabase> {
  if (!dbp) {
    dbp = openDB(dbName, 2, {
      upgrade(d, oldVersion) {
        // 2: highlights and bookmarks in ebooks.
        if (oldVersion < 2) d.createObjectStore('notes', { keyPath: 'createdAt' })
        if (oldVersion >= 1) return
        d.createObjectStore('books', { keyPath: 'id' })
        d.createObjectStore('tracks', { keyPath: ['bookId', 'idx'] }).createIndex('bookId', 'bookId')
        d.createObjectStore('chapters', { keyPath: ['bookId', 'idx'] }).createIndex('bookId', 'bookId')
        d.createObjectStore('bookmarks', { keyPath: 'createdAt' })
        d.createObjectStore('clips', { keyPath: 'createdAt' })
        d.createObjectStore('events', { keyPath: 'uid' }).createIndex('bookId', 'bookId')
        d.createObjectStore('days', { keyPath: 'day' })
        d.createObjectStore('shelves', { keyPath: 'name' })
        d.createObjectStore('folders', { keyPath: 'id' })
        d.createObjectStore('podcasts', { keyPath: 'id' })
        d.createObjectStore('episodes', { keyPath: 'id' }).createIndex('podcastId', 'podcastId')
        d.createObjectStore('kv')
        d.createObjectStore('covers')
      },
    })
  }
  return dbp
}

export async function all<T>(store: StoreName): Promise<T[]> {
  return (await db()).getAll(store) as Promise<T[]>
}

export async function put(store: StoreName, value: unknown, key?: IDBValidKey) {
  return (await db()).put(store, value, key)
}

export async function del(store: StoreName, key: IDBValidKey) {
  return (await db()).delete(store, key)
}

export async function getKV<T>(key: string): Promise<T | undefined> {
  return (await db()).get('kv', key) as Promise<T | undefined>
}

export async function setKV(key: string, value: unknown) {
  return (await db()).put('kv', value, key)
}

export async function delKV(key: string) {
  return (await db()).delete('kv', key)
}

/** Replaces a book's tracks or chapters in one go. */
export async function replaceRows(store: 'tracks' | 'chapters', bookId: string, rows: unknown[]) {
  const d = await db()
  const tx = d.transaction(store, 'readwrite')
  const idx = tx.store.index('bookId')
  for (const k of await idx.getAllKeys(bookId)) await tx.store.delete(k)
  for (const r of rows) await tx.store.put(r)
  await tx.done
}

export async function putMany(store: StoreName, rows: unknown[]) {
  const d = await db()
  const tx = d.transaction(store, 'readwrite')
  for (const r of rows) await tx.store.put(r)
  await tx.done
}

export async function deleteMany(store: StoreName, keys: IDBValidKey[]) {
  if (!keys.length) return
  const d = await db()
  const tx = d.transaction(store, 'readwrite')
  for (const k of keys) await tx.store.delete(k)
  await tx.done
}

export async function clearAll() {
  const d = await db()
  for (const s of d.objectStoreNames) await d.clear(s as StoreName)
}

// Covers: kept as images in the browser, shown through object URLs.
const coverURLs = new Map<string, string>()

export async function putCover(id: string, blob: Blob) {
  await put('covers', blob, id)
  const old = coverURLs.get(id)
  if (old) URL.revokeObjectURL(old)
  coverURLs.delete(id)
}

export function coverURLSync(id: string | null): string | null {
  if (!id) return null
  if (id.startsWith('data:') || id.startsWith('http') || id.startsWith('./')) return id
  return coverURLs.get(id) ?? null
}

export async function loadCover(id: string): Promise<string | null> {
  if (coverURLs.has(id)) return coverURLs.get(id)!
  const b = (await (await db()).get('covers', id)) as Blob | undefined
  if (!b) return null
  const u = URL.createObjectURL(b)
  coverURLs.set(id, u)
  return u
}

export async function getCoverBlob(id: string): Promise<Blob | undefined> {
  return (await db()).get('covers', id) as Promise<Blob | undefined>
}
