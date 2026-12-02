import { google, SCOPE_READ } from './google'
import { naturalCompare } from './names'

// Books in Google Drive (read-only): browse folders, read files, stream and save audio.

export interface DriveFile {
  id: string
  name: string
  mimeType: string
  size: number
}

export const isFolder = (f: DriveFile) => f.mimeType === 'application/vnd.google-apps.folder'
export const extOf = (name: string) => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : '' }
export const baseOf = (name: string) => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(0, i) : name }

export const AUDIO_EXT = new Set(['mp3', 'm4a', 'm4b', 'aac', 'ogg', 'opus', 'flac', 'wav', 'mp4', 'caf', 'aiff', 'webm'])
export const CONTAINER_EXT = new Set(['m4b', 'm4a', 'mp4'])
export const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp'])

export const isAudio = (f: DriveFile) => !isFolder(f) && (f.mimeType.startsWith('audio/') || AUDIO_EXT.has(extOf(f.name)))
export const isImage = (f: DriveFile) => !isFolder(f) && (f.mimeType.startsWith('image/') || IMAGE_EXT.has(extOf(f.name)))
export const isPdf = (f: DriveFile) => !isFolder(f) && (f.mimeType === 'application/pdf' || extOf(f.name) === 'pdf')

export class DriveError extends Error {
  constructor(public code: number, msg: string) { super(msg) }
}

const API = 'https://www.googleapis.com/drive/v3/files'

export const mediaURL = (id: string) => `${API}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`

async function token(): Promise<string> {
  const t = await google.accessToken()
  if (!t) throw new DriveError(401, 'Google Drive needs reconnecting.')
  return t
}

export async function driveGet(url: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(url, { ...init, headers: { ...(init.headers as any), Authorization: `Bearer ${await token()}` } })
  if (r.status === 401) throw new DriveError(401, 'Google Drive needs reconnecting.')
  if (!r.ok && r.status !== 206) throw new DriveError(r.status, `Google Drive returned ${r.status}.`)
  return r
}

export const connected = () => google.has(SCOPE_READ)

/** A folder's contents ("root" is My Drive; "shared" is what's shared with you). */
export async function list(folderId: string, foldersOnly = false): Promise<DriveFile[]> {
  let q = folderId === 'shared' ? 'sharedWithMe and trashed = false' : `'${folderId}' in parents and trashed = false`
  if (foldersOnly) q += " and mimeType = 'application/vnd.google-apps.folder'"
  const out: DriveFile[] = []
  let page = ''
  do {
    const p = new URLSearchParams({
      q, fields: 'nextPageToken, files(id, name, mimeType, size)', pageSize: '1000', orderBy: 'folder, name',
      supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    })
    if (page) p.set('pageToken', page)
    const j = await (await driveGet(`${API}?${p}`)).json()
    for (const f of j.files ?? []) out.push({ id: f.id, name: f.name, mimeType: f.mimeType, size: Number(f.size ?? 0) })
    page = j.nextPageToken ?? ''
  } while (page)
  return out.sort((a, b) => (isFolder(a) === isFolder(b) ? naturalCompare(a.name, b.name) : isFolder(a) ? -1 : 1))
}

export async function fileInfo(id: string): Promise<DriveFile & { parents?: string[] }> {
  const j = await (await driveGet(`${API}/${id}?fields=id,name,mimeType,size,parents&supportsAllDrives=true`)).json()
  return { id: j.id, name: j.name, mimeType: j.mimeType, size: Number(j.size ?? 0), parents: j.parents }
}

export async function download(id: string): Promise<Blob> {
  return (await driveGet(mediaURL(id))).blob()
}

// Saved files live in the browser's cache, where the player's helper (the service worker) finds them.

export const FILE_CACHE = 'ember-files'
export const fileKey = (ref: string) => new URL(`./ember-file/${encodeURIComponent(ref)}`, location.href).href

export async function isSaved(ref: string): Promise<boolean> {
  if (!('caches' in window)) return false
  const c = await caches.open(FILE_CACHE)
  return !!(await c.match(fileKey(ref)))
}

export async function removeSaved(ref: string) {
  if (!('caches' in window)) return
  const c = await caches.open(FILE_CACHE)
  await c.delete(fileKey(ref))
}

const saving = new Map<string, Promise<boolean>>()

/** Saves a Drive file into the browser (for offline listening, and so long books outlast the sign-in pass). */
export function saveDriveFile(id: string, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<boolean> {
  const ref = `drive:${id}`
  const running = saving.get(ref)
  if (running) return running
  const p = (async () => {
    try {
      if (await isSaved(ref)) return true
      const r = await driveGet(mediaURL(id), { signal })
      const total = Number(r.headers.get('Content-Length') || 0)
      let done = 0
      const counter = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctl) { done += chunk.length; onProgress?.(done, total); ctl.enqueue(chunk) },
      })
      const body = r.body!.pipeThrough(counter)
      const c = await caches.open(FILE_CACHE)
      await c.put(fileKey(ref), new Response(body, {
        headers: { 'Content-Type': r.headers.get('Content-Type') || 'audio/mp4', 'X-Ember-Size': String(total), 'X-Ember-Saved': String(Date.now()) },
      }))
      return true
    } catch {
      return false
    } finally {
      saving.delete(ref)
    }
  })()
  saving.set(ref, p)
  return p
}

/** Puts a file you added (dragged in) into the browser's saved files. */
export async function saveBlob(ref: string, blob: Blob) {
  const c = await caches.open(FILE_CACHE)
  await c.put(fileKey(ref), new Response(blob, { headers: { 'Content-Type': blob.type || 'audio/mpeg', 'X-Ember-Size': String(blob.size), 'X-Ember-Saved': String(Date.now()) } }))
}

export async function savedBlob(ref: string): Promise<Blob | null> {
  if (!('caches' in window)) return null
  const r = await (await caches.open(FILE_CACHE)).match(fileKey(ref))
  return r ? r.blob() : null
}

/** How much the saved files take. */
export async function savedSize(): Promise<{ count: number; bytes: number }> {
  if (!('caches' in window)) return { count: 0, bytes: 0 }
  const c = await caches.open(FILE_CACHE)
  let bytes = 0
  const keys = await c.keys()
  for (const k of keys) {
    const r = await c.match(k)
    bytes += Number(r?.headers.get('X-Ember-Size') || 0)
  }
  return { count: keys.length, bytes }
}

// The hidden app folder for sync (the same one the phones use).

export interface SyncRemote {
  list(): Promise<Record<string, string>>
  read(name: string): Promise<string | null>
  write(name: string, text: string): Promise<string | null>
  stamp(name: string): Promise<string | null>
}

export class DriveAppDataRemote implements SyncRemote {
  private ids = new Map<string, string>()
  static UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'

  private async send(method: string, url: string, body?: BodyInit, type?: string): Promise<Response | null> {
    const r = await fetch(url, {
      method,
      body,
      headers: { Authorization: `Bearer ${await token()}`, ...(body ? { 'Content-Type': type ?? 'application/json' } : {}) },
    })
    if (r.status === 404) return null
    if (!r.ok) throw new DriveError(r.status, r.status === 401 || r.status === 403 ? `Google Drive turned sync down (${r.status}). Reconnect Google Drive.` : `Google Drive returned ${r.status}`)
    return r
  }

  async list(): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    const newest: Record<string, string> = {}
    let page = ''
    do {
      const p = new URLSearchParams({ spaces: 'appDataFolder', pageSize: '1000', fields: 'nextPageToken,files(id,name,version,modifiedTime)' })
      if (page) p.set('pageToken', page)
      const r = await this.send('GET', `${API}?${p}`)
      if (!r) break
      const j = await r.json()
      for (const f of j.files ?? []) {
        const mod = f.modifiedTime ?? ''
        if (newest[f.name] === undefined || mod > newest[f.name]) {
          newest[f.name] = mod
          this.ids.set(f.name, f.id)
          out[f.name] = String(f.version ?? '')
        }
      }
      page = j.nextPageToken ?? ''
    } while (page)
    return out
  }

  private async id(name: string): Promise<string | undefined> {
    if (this.ids.has(name)) return this.ids.get(name)
    await this.list()
    return this.ids.get(name)
  }

  async read(name: string): Promise<string | null> {
    const i = await this.id(name)
    if (!i) return null
    const r = await this.send('GET', `${API}/${i}?alt=media`)
    if (!r) { this.ids.delete(name); return null }
    return r.text()
  }

  async stamp(name: string): Promise<string | null> {
    const i = await this.id(name)
    if (!i) return null
    const r = await this.send('GET', `${API}/${i}?fields=version`)
    return r ? String((await r.json()).version ?? '') : null
  }

  async write(name: string, text: string): Promise<string | null> {
    const i = await this.id(name)
    if (i) {
      const r = await this.send('PATCH', `${DriveAppDataRemote.UPLOAD}/${i}?uploadType=media&fields=version`, text)
      if (r) return String((await r.json()).version ?? '')
      this.ids.delete(name)
    }
    const boundary = 'ember' + Math.random().toString(36).slice(2)
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name, parents: ['appDataFolder'] }) +
      `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` + text + `\r\n--${boundary}--\r\n`
    const r = await this.send('POST', `${DriveAppDataRemote.UPLOAD}?uploadType=multipart&fields=id,version`, body, `multipart/related; boundary=${boundary}`)
    if (!r) return null
    const j = await r.json()
    this.ids.set(name, j.id)
    return String(j.version ?? '')
  }
}

/** A stand-in for Drive kept in this browser (the demo and the checks). */
export class MemoryRemote implements SyncRemote {
  files = new Map<string, { text: string; v: number }>()
  async list() { const o: Record<string, string> = {}; this.files.forEach((f, k) => (o[k] = String(f.v))); return o }
  async read(n: string) { return this.files.get(n)?.text ?? null }
  async write(n: string, text: string) { const v = (this.files.get(n)?.v ?? 0) + 1; this.files.set(n, { text, v }); return String(v) }
  async stamp(n: string) { const f = this.files.get(n); return f ? String(f.v) : null }
}
