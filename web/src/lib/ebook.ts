import * as Drive from './drive'
import * as Local from './localfs'
import type { Book } from './model'

// Ebooks: reading what a book file says about itself, and getting the file to open in the reader.
// The reader itself is in public/reader (the same one the phones use).

export interface ReaderInfo {
  title: string
  author: string
  description: string
  series: string
  seriesIndex: number | null
  cover: Blob | null
}

let formats: Promise<any> | null = null

/** The reader's own format code, loaded only when an ebook needs reading. */
function readerFormats(): Promise<any> {
  if (!formats) {
    const url = new URL('./reader/formats.js', location.href).href
    formats = import(/* @vite-ignore */ url).catch(e => { formats = null; throw e })
  }
  return formats
}

/** Title, author, cover… from the ebook file (null if it can't be read). */
export async function readerInfo(file: Blob, name: string): Promise<ReaderInfo | null> {
  try {
    const f = await readerFormats()
    const i = await f.bookInfo(file, name)
    return {
      title: (i.title || '').trim(), author: (i.author || '').trim(), description: (i.description || '').trim(),
      series: (i.series || '').trim(), seriesIndex: i.seriesIndex ?? null, cover: i.cover ?? null,
    }
  } catch {
    return null
  }
}

/** The ebook's file name. */
export function ebookName(ref: string): string {
  const rest = ref.startsWith('drive:') ? ref.slice(6) : ref.startsWith('local:') ? ref.slice(6) : ref.startsWith('file:') ? ref.slice(5) : ref
  const name = rest.slice(rest.lastIndexOf('/') + 1)
  // Files added to this browser are saved as "<time>-<random>-<name>".
  return ref.startsWith('file:') ? name.replace(/^[a-z0-9]+-[a-z0-9]+-/, '') : name
}

/**
 * The ebook file: from your folder, from this browser, or from Google Drive (downloaded once and
 * kept in the browser, so it opens offline next time).
 */
export async function ebookFile(b: Book, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const ref = b.ebook
  if (!ref) throw new Error('There’s no ebook for this book.')
  if (ref.startsWith('demo:')) {
    const r = await fetch(new URL(`./demo/${ref.slice(5)}`, location.href).href)
    if (!r.ok) throw new Error('The sample ebook is missing.')
    return r.blob()
  }
  if (ref.startsWith('file:')) {
    const blob = await Drive.savedBlob(ref)
    if (!blob) throw new Error('This ebook isn’t saved in this browser any more. Add the file again.')
    return blob
  }
  if (ref.startsWith('local:')) {
    const rest = ref.slice(6)
    const folderId = rest.slice(0, rest.indexOf('/'))
    const file = await Local.fileAt(folderId, rest.slice(rest.indexOf('/') + 1))
    if (!file) throw new Error('Ember needs your OK to read that folder again (Settings › Library), or the file was moved.')
    return file
  }
  if (ref.startsWith('drive:')) {
    const id = ref.slice(6, ref.indexOf('/') > 0 ? ref.indexOf('/') : undefined)
    const key = `drive:${id}`
    const saved = await Drive.savedBlob(key)
    if (saved) return saved
    const ok = await Drive.saveDriveFile(id, onProgress)
    const blob = ok ? await Drive.savedBlob(key) : null
    if (blob) return blob
    return Drive.download(id)
  }
  throw new Error('Ember doesn’t know where this ebook is.')
}
