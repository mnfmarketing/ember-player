import * as Drive from './drive'
import { AUDIO_EXT, CONTAINER_EXT, IMAGE_EXT, extOf, baseOf } from './drive'
import * as Local from './localfs'
import { BlobSource, RangeSource, mp4Info, type ByteSource, type MediaInfo, type Tags } from './mp4'
import { id3Info } from './id3'
import { naturalCompare, isDiscName, stripDisc, chapterName, cleanChapterTitle } from './names'
import { library } from './library'
import { putCover, loadCover } from './db'
import { dominantColor } from './colors'
import { google } from './google'
import { newBook, type Book, type LibraryFolder, type Track, KIND_EBOOK, EBOOK_SCALE } from './model'
import { Observable } from './signal'
import { readerInfo } from './ebook'
import { matchTitle, lastName, matchScore } from './ebookmatch'
import { isPlayable } from './model'

/** An ebook you just added that may go with an audiobook: Ember asks. */
export interface EbookOffer { ebookId: string; matches: Book[]; alone: boolean }

// Finds the books in a folder (the same rules as the phones): a folder of audio files is one book; a
// folder of M4Bs (or the top level) has one book per file; CD1/CD2/CD3 folders become one book.

interface Node {
  name: string
  isDir: boolean
  /** Drive file id, or the path within the picked folder. */
  id: string
  /** Where the player finds it. */
  ref: string
  file?: File
  handle?: FileSystemHandle
  /** Bytes (-1 when not known without opening it). */
  size?: number
}

interface Found {
  key: string
  files: Node[]
  fallbackTitle: string
  cover: Node | null
  pdf: Node | null
  parts: number[]
  /** The book's ebook (beside the audio), or the book itself when it's only an ebook. */
  ebook?: Node | null
  ebookOnly?: boolean
}

// Ebooks (the same rules as the phones). Best first: with the same book as an EPUB and a MOBI, the EPUB is used.
const EBOOK_RANK = ['epub', 'kepub', 'azw3', 'mobi', 'azw', 'prc', 'fb2', 'fbz', 'docx', 'md', 'markdown', 'html', 'htm', 'xhtml', 'txt', 'cbz', 'pdf']
/** Formats that go with an audiobook in its folder (text files there are usually notes; PDFs are extras). */
const COMPANION_EXT = new Set(['epub', 'kepub', 'azw3', 'mobi', 'azw', 'prc', 'fb2', 'fbz'])
const TEXTY = new Set(['txt', 'md', 'markdown', 'html', 'htm', 'xhtml', 'docx'])
const NOT_BOOKS = /^(readme|read me|license|licence|changelog|info|notes?|description|desc|index|toc|contents|nfo|metadata|cover)\b/i
const EXTRAS_FOLDER = /^(extras?|bonus( material)?|supplements?|supplementary|maps?|pdfs?|artwork|art|scans?|booklets?|covers?|images?)$/i
const EXTRA_PDF = /\b(maps?|bonus|supplement(al|ary)?|booklet|extras?|companion|appendix|artwork|glossary|family tree|chart|illustrations?)\b/i

export function ebookExt(name: string): string {
  const n = name.toLowerCase()
  if (n.endsWith('.fb2.zip')) return 'fbz'
  if (n.endsWith('.kepub.epub')) return 'kepub'
  return extOf(n)
}
const ebookBase = (name: string) => name.toLowerCase().replace(/\.fb2\.zip$/, '').replace(/\.kepub\.epub$/, '').replace(/\.[^.]*$/, '')
const ebookRank = (n: Node) => { const i = EBOOK_RANK.indexOf(ebookExt(n.name)); return i < 0 ? 99 : i }
const byRank = (a: Node, b: Node) => ebookRank(a) - ebookRank(b) || naturalCompare(a.name, b.name)

function isEbookFile(n: Node): boolean {
  if (n.isDir) return false
  const ext = ebookExt(n.name)
  if (!EBOOK_RANK.includes(ext)) return false
  const base = baseOf(n.name).trim()
  if (ext === 'pdf' && EXTRA_PDF.test(base)) return false
  if (TEXTY.has(ext)) {
    if (NOT_BOOKS.test(base)) return false
    if (n.size !== undefined && n.size >= 0 && n.size < 30_000) return false
  }
  return true
}
const isCompanion = (n: Node) => !n.isDir && COMPANION_EXT.has(ebookExt(n.name))
export const EBOOK_FORMATS = EBOOK_RANK

const isAudio = (n: Node) => !n.isDir && AUDIO_EXT.has(extOf(n.name))
const isImage = (n: Node) => !n.isDir && IMAGE_EXT.has(extOf(n.name))
const isPdf = (n: Node) => !n.isDir && extOf(n.name) === 'pdf'
const byName = (a: Node, b: Node) => naturalCompare(a.name, b.name)

function pickCover(images: Node[]): Node | null {
  const preferred = ['cover', 'folder', 'front', 'art', 'poster']
  const rank = (n: Node) => { const i = preferred.findIndex(p => baseOf(n.name).toLowerCase().includes(p)); return i < 0 ? 99 : i }
  return images.length ? [...images].sort((a, b) => rank(a) - rank(b))[0] : null
}

type Lister = (dir: Node) => Promise<Node[]>

async function walk(list: Lister, dir: Node, depth: number, out: Found[], keyOf: (n: Node) => string) {
  if (depth > 8) return
  const kids = await list(dir)
  const audio = kids.filter(isAudio).sort(byName)
  const images = kids.filter(isImage)
  const pdfs = kids.filter(isPdf).sort(byName)
  const dirs = kids.filter(k => k.isDir).sort(byName)
  const folderCover = pickCover(images)
  const companions = kids.filter(isCompanion).sort(byRank)

  if (!audio.length && dirs.length >= 2 && dirs.every(d => isDiscName(d.name))) {
    const discs = await Promise.all(dirs.map(async d => [d, await list(d)] as const))
    if (discs.every(([, k]) => !k.some(x => x.isDir) && k.some(isAudio))) {
      const parts = discs.map(([, k]) => k.filter(isAudio).sort(byName))
      const discCover = discs.map(([, k]) => pickCover(k.filter(isImage))).find(Boolean) ?? null
      out.push({ key: keyOf(dir), files: parts.flat(), fallbackTitle: dir.name, cover: folderCover ?? discCover, pdf: pdfs[0] ?? null, parts: parts.map(p => p.length), ebook: companions[0] ?? null })
      return
    }
  }
  if (audio.length) {
    const allContainers = audio.every(a => CONTAINER_EXT.has(extOf(a.name)))
    const loose = (depth === 0 && (dirs.length > 0 || allContainers)) || (allContainers && audio.length > 1)
    if (loose) {
      for (const f of audio) {
        const base = baseOf(f.name).toLowerCase()
        const cover = images.find(i => baseOf(i.name).toLowerCase() === base) ?? (audio.length === 1 ? folderCover : null)
        const pdf = pdfs.find(p => baseOf(p.name).toLowerCase() === base) ?? (audio.length === 1 ? pdfs[0] ?? null : null)
        const ebook = companions.find(e => ebookBase(e.name) === base) ?? (audio.length === 1 ? companions[0] ?? null : null)
        out.push({ key: keyOf(f), files: [f], fallbackTitle: baseOf(f.name), cover, pdf, parts: [], ebook })
      }
    } else {
      out.push({ key: keyOf(dir), files: audio, fallbackTitle: dir.name, cover: folderCover, pdf: pdfs[0] ?? null, parts: [], ebook: companions[0] ?? null })
    }
  } else if (!EXTRAS_FOLDER.test(dir.name.trim())) {
    // No audio here: each ebook is a book of its own (one per title, in the best format there is).
    const ebooks = kids.filter(isEbookFile)
    const groups = new Map<string, Node[]>()
    for (const e of ebooks) groups.set(ebookBase(e.name), [...(groups.get(ebookBase(e.name)) ?? []), e])
    for (const [base, group] of groups) {
      const best = [...group].sort(byRank)[0]
      const cover = images.find(i => baseOf(i.name).toLowerCase() === base) ?? (groups.size === 1 ? folderCover : null)
      const title = baseOf(best.name).replace(/\.kepub$/i, '').replace(/\.fb2$/i, '')
      out.push({ key: keyOf(best), files: [], fallbackTitle: title, cover, pdf: null, parts: [], ebook: best, ebookOnly: true })
    }
  }
  for (const d of dirs) await walk(list, d, depth + 1, out, keyOf)
}

// Reading a book's files

async function sourceOf(n: Node): Promise<ByteSource | null> {
  if (n.file) return new BlobSource(n.file)
  if (n.handle) return new BlobSource(await (n.handle as FileSystemFileHandle).getFile())
  if (n.ref.startsWith('drive:')) {
    const t = await google.accessToken()
    if (!t) return null
    return RangeSource.open(Drive.mediaURL(n.id), { Authorization: `Bearer ${t}` })
  }
  return null
}

async function infoOf(n: Node): Promise<MediaInfo> {
  const empty: MediaInfo = { chapters: [], durationMs: 0, tags: {} }
  const src = await sourceOf(n)
  if (!src) return empty
  const ext = extOf(n.name)
  try {
    if (CONTAINER_EXT.has(ext)) return await mp4Info(src)
    if (ext === 'mp3') return await id3Info(src)
  } catch { /* unreadable index: fall back to the browser */ }
  return empty
}

/** The browser's own idea of a file's length (for formats Ember doesn't read itself). */
export function probeDuration(url: string): Promise<number> {
  return new Promise(resolve => {
    const a = new Audio()
    a.preload = 'metadata'
    const done = (v: number) => { a.removeAttribute('src'); a.load(); resolve(v) }
    a.onloadedmetadata = () => done(isFinite(a.duration) ? Math.round(a.duration * 1000) : 0)
    a.onerror = () => done(0)
    setTimeout(() => done(0), 20_000)
    a.src = url
  })
}

async function playableURL(n: Node): Promise<string | null> {
  if (n.file) return URL.createObjectURL(n.file)
  if (n.handle) return URL.createObjectURL(await (n.handle as FileSystemFileHandle).getFile())
  return Drive.fileKey(n.ref)
}

interface Scanned {
  title: string; author: string; narrator: string; desc: string; series: string; seriesIndex: number | null
  durationMs: number; tracks: { ref: string; title: string; durationMs: number }[]
  chapters: { title: string; startMs: number; endMs: number }[]; cover: Blob | null
}

async function read(f: Found): Promise<Scanned> {
  let tags: Tags = {}
  const tracks: { ref: string; title: string; durationMs: number }[] = []
  const chapters: { title: string; startMs: number; endMs: number }[] = []
  let offset = 0
  for (let i = 0; i < f.files.length; i++) {
    const n = f.files[i]
    const info = await infoOf(n)
    let duration = info.durationMs
    if (duration <= 0) {
      const u = await playableURL(n)
      if (u) {
        duration = await probeDuration(u)
        if (u.startsWith('blob:')) URL.revokeObjectURL(u)
      }
    }
    if (i === 0) tags = info.tags
    const fileTitle = baseOf(n.name)
    const trackTitle = info.tags.title
    tracks.push({ ref: n.ref, title: trackTitle || fileTitle, durationMs: duration })
    if (f.files.length === 1) {
      const found = info.chapters
      if (!found.length) chapters.push({ title: tags.album || tags.title || f.fallbackTitle, startMs: 0, endMs: duration })
      else found.forEach((c, ci) => {
        const end = ci + 1 < found.length ? found[ci + 1].startMs : duration
        chapters.push({ title: c.title || `Chapter ${ci + 1}`, startMs: c.startMs, endMs: Math.max(end, c.startMs) })
      })
    } else {
      chapters.push({ title: cleanChapterTitle(trackTitle, fileTitle), startMs: offset, endMs: offset + duration })
    }
    offset += duration
  }
  let title = f.fallbackTitle
  const album = (tags.album || (f.files.length === 1 ? tags.title : '') || '').trim()
  if (album) title = f.parts.length ? stripDisc(album) : album
  if (f.parts.length) renumber(chapters, tracks, title)
  let cover = tags.cover ?? null
  if (!cover && f.cover) {
    try {
      if (f.cover.file) cover = f.cover.file
      else if (f.cover.handle) cover = await (f.cover.handle as FileSystemFileHandle).getFile()
      else if (f.cover.ref.startsWith('drive:')) cover = await Drive.download(f.cover.id)
    } catch { /* no cover */ }
  }
  return {
    title,
    author: (tags.albumArtist || tags.artist || '').trim(),
    narrator: (tags.composer || '').trim(),
    desc: (tags.desc || tags.comment || '').trim(),
    series: (tags.series || '').trim(),
    seriesIndex: tags.seriesIndex ?? null,
    durationMs: offset,
    tracks: tracks.map(t => ({ ...t, title: chapterName(t.title, title, 0) })),
    chapters: chapters.map((c, i) => ({ ...c, title: chapterName(c.title, title, i) })),
    cover,
  }
}

/** Disc 2's "Track 01" would read "Chapter 1" again: number straight through when numbers restart. */
function renumber(chapters: { title: string }[], tracks: { title: string }[], bookTitle: string) {
  const numbers = (titles: string[]) => titles.map((t, i) => {
    const m = /^(Chapter|Part) (\d+)$/.exec(chapterName(t, bookTitle, i))
    return m ? ([m[1], parseInt(m[2], 10)] as const) : null
  })
  const nums = numbers(chapters.map(c => c.title))
  const seq = nums.filter(Boolean).map(n => n![1])
  if (seq.every((v, i) => i === 0 || v > seq[i - 1])) return
  chapters.forEach((c, i) => { const n = nums[i]; if (n) c.title = `${n[0]} ${i + 1}` })
  const tn = numbers(tracks.map(t => t.title))
  tracks.forEach((t, i) => { const n = tn[i]; if (n) t.title = `${n[0]} ${i + 1}` })
}

async function hashId(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s))
  return 'b-' + [...new Uint8Array(d)].slice(0, 10).map(x => x.toString(16).padStart(2, '0')).join('')
}

// Scanning folders

class Scans extends Observable {
  running: string | null = null
  status = ''
  errors: string[] = []
  /** Ebooks just added on their own that look like an audiobook you have (or the single one you added). */
  offers: EbookOffer[] = []

  dismissOffer() { this.offers = this.offers.slice(1); this.changed() }

  /** Audiobooks an ebook looks like, best first. */
  matchesFor(b: Book): Book[] {
    const t = matchTitle(b.title)
    const a = lastName(b.author)
    return library.books().filter(x => isPlayable(x))
      .map(x => [x, matchScore(t, a, matchTitle(x.title), lastName(x.author))] as const)
      .filter(([, s]) => s >= 2).sort((p, q) => q[1] - p[1]).slice(0, 3).map(([x]) => x)
  }

  /** Puts an ebook-only book's file with an audiobook, and drops the separate book. */
  async attach(ebookId: string, bookId: string) {
    const e = library.book(ebookId)
    if (!e?.ebook) return
    await library.updateBook(bookId, { ebook: e.ebook, readCfi: '', readFraction: 0, lastReadAt: 0 })
    await library.deleteBook(ebookId)
    this.offers = this.offers.filter(o => o.ebookId !== ebookId)
    this.changed()
  }

  private set(s: string) { this.status = s; this.changed() }

  async scan(folder: LibraryFolder): Promise<number> {
    if (this.running || folder.kind === 'added') return 0
    this.running = folder.id
    this.errors = []
    this.set(`Looking through ${folder.name}…`)
    try {
      const found: Found[] = []
      let ok = true
      if (folder.kind === 'drive') {
        const list: Lister = async d => (await Drive.list(d.id)).map(f => ({
          name: f.name, isDir: Drive.isFolder(f), id: f.id, ref: Drive.isFolder(f) ? '' : `drive:${f.id}/${f.name}`, size: f.size ?? -1,
        }))
        await walk(list, { name: folder.name, isDir: true, id: folder.driveId!, ref: '' }, 0, found, n => n.id)
      } else {
        const h = await Local.handleOf(folder.id)
        if (!h || !(await Local.allowed(h))) throw new Error(`Ember needs your OK to read ${folder.name} again.`)
        const list: Lister = async d => {
          const entries = await Local.listDir(d.handle as FileSystemDirectoryHandle, d.id)
          return Promise.all(entries.map(async e => {
            // Text files need their size (a short one is a note, not a book).
            const size = !e.isDir && TEXTY.has(ebookExt(e.name)) ? await (e.handle as FileSystemFileHandle).getFile().then(f => f.size, () => -1) : -1
            return { name: e.name, isDir: e.isDir, id: e.path, ref: e.isDir ? '' : `local:${folder.id}/${e.path}`, handle: e.handle, size }
          }))
        }
        await walk(list, { name: folder.name, isDir: true, id: '', ref: '', handle: h }, 0, found, n => n.id || '.')
      }
      const keep = new Set<string>()
      let i = 0
      for (const f of found) {
        i++
        this.set(`Reading ${f.fallbackTitle} (${i} of ${found.length})`)
        try {
          keep.add(await this.upsert(folder, f))
        } catch (e: any) {
          ok = false
          this.errors.push(`${f.fallbackTitle}: ${e?.message ?? e}`)
        }
      }
      if (ok) {
        for (const b of library.books()) if (b.folderId === folder.id && !keep.has(b.id)) await library.deleteBook(b.id)
      }
      await library.putFolder({ ...folder, lastScanAt: Date.now() })
      this.set(found.length ? `Found ${found.length} ${found.length === 1 ? 'book' : 'books'} in ${folder.name}` : `No books found in ${folder.name}`)
      return found.length
    } catch (e: any) {
      this.errors.push(e?.message ?? String(e))
      this.set(e?.message ?? String(e))
      return 0
    } finally {
      this.running = null
      this.changed()
    }
  }

  private async upsert(folder: LibraryFolder, f: Found): Promise<string> {
    const id = await hashId(`${folder.id}|${f.key}`)
    if (f.ebookOnly && f.ebook) return this.upsertEbook(folder, f, id)
    const existing = library.book(id)
    // Its ebook, unless you took it off (then it stays off).
    if (existing && existing.ebook == null && f.ebook) await library.updateBook(id, { ebook: refOf(folder, f.ebook) })
    const fileCount = f.files.length
    // A book already read with the same files keeps what it has (rescans are quick).
    if (existing && library.tracks(id).length === fileCount && library.tracks(id).every((t, i) => t.ref === f.files[i].ref) && existing.durationMs > 0) {
      return id
    }
    const s = await read(f)
    const b: Book = existing ?? newBook(id, s.title)
    b.source = folder.kind === 'drive' ? 'drive' : 'local'
    b.folderId = folder.id
    b.path = f.key
    b.durationMs = s.durationMs
    if (!b.userEdited || !existing) {
      b.title = s.title
      b.author = s.author
      b.narrator = s.narrator
      if (s.desc) b.desc = s.desc
      if (s.series) { b.series = s.series; b.seriesIndex = s.seriesIndex }
    }
    if (f.pdf) b.pdf = f.pdf.ref.startsWith('drive:') ? `drive:${f.pdf.id}` : `local:${folder.id}/${f.pdf.id}`
    if (f.ebook && b.ebook == null) b.ebook = refOf(folder, f.ebook)
    if (s.cover && (!b.cover || !existing)) {
      const coverId = `c-${id}`
      await putCover(coverId, s.cover)
      b.cover = coverId
      b.coverColor = await dominantColor(s.cover)
    }
    const tracks: Track[] = s.tracks.map((t, idx) => ({ bookId: id, idx, ref: t.ref, title: t.title, durationMs: t.durationMs }))
    await library.setTracks(id, tracks)
    if (!b.chaptersEdited) await library.setChapters(id, s.chapters)
    await library.putBook(b)
    if (b.cover) await loadCover(b.cover)
    return id
  }

  /** A book that's only an ebook: its details and cover come from the file itself. */
  private async upsertEbook(folder: LibraryFolder, f: Found, id: string): Promise<string> {
    const node = f.ebook!
    const ref = refOf(folder, node)
    const existing = library.book(id)
    if (existing && existing.ebook === ref && existing.title) return id
    const b: Book = existing ?? { ...newBook(id, f.fallbackTitle), kind: KIND_EBOOK, durationMs: EBOOK_SCALE }
    b.source = folder.kind === 'drive' ? 'drive' : 'local'
    b.folderId = folder.id
    b.path = f.key
    b.kind = KIND_EBOOK
    b.durationMs = EBOOK_SCALE
    b.ebook = ref
    let info: Awaited<ReturnType<typeof readerInfo>> = null
    try {
      const size = node.size ?? -1
      // Big Drive files are read when you first open them instead.
      const file = node.file ?? (node.handle ? await (node.handle as FileSystemFileHandle).getFile() : size >= 0 && size <= 40_000_000 ? await Drive.download(node.id) : null)
      if (file) info = await readerInfo(file, node.name)
    } catch { /* details come when it's opened */ }
    if (!b.userEdited || !existing) {
      b.title = info?.title || f.fallbackTitle
      b.author = info?.author || ''
      if (info?.description) b.desc = info.description
      if (info?.series) { b.series = info.series; b.seriesIndex = info.seriesIndex }
    }
    let cover: Blob | null = info?.cover ?? null
    if (!cover && f.cover) {
      try {
        if (f.cover.file) cover = f.cover.file
        else if (f.cover.handle) cover = await (f.cover.handle as FileSystemFileHandle).getFile()
        else if (f.cover.ref.startsWith('drive:')) cover = await Drive.download(f.cover.id)
      } catch { /* no cover */ }
    }
    if (cover && (!b.cover || !existing)) {
      const coverId = `c-${id}`
      await putCover(coverId, cover)
      b.cover = coverId
      b.coverColor = await dominantColor(cover)
    }
    await library.putBook(b)
    if (b.cover) await loadCover(b.cover)
    return id
  }

  /** Books you drop onto Ember: saved in the browser, read like a folder. */
  async addFiles(files: File[]): Promise<number> {
    const audio = files.filter(f => AUDIO_EXT.has(extOf(f.name)))
    const ebooks = files.filter(f => EBOOK_RANK.includes(ebookExt(f.name)))
    if (!audio.length && !ebooks.length) return 0
    this.running = 'files'
    this.set('Adding your files…')
    try {
      let folder = library.folder('added')
      if (!folder) {
        folder = { id: 'added', name: 'Added to this browser', kind: 'added' }
        await library.putFolder(folder)
      }
      // Files dropped together from one folder are one book; separate M4Bs are a book each.
      const groups = new Map<string, File[]>()
      for (const f of audio) {
        const rel = (f as any).webkitRelativePath as string | undefined
        const dir = rel && rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
        const key = dir || (CONTAINER_EXT.has(extOf(f.name)) ? f.name : '(loose)')
        groups.set(key, [...(groups.get(key) ?? []), f])
      }
      const images = files.filter(f => IMAGE_EXT.has(extOf(f.name)))
      let n = 0
      for (const [key, list] of groups) {
        list.sort((a, b) => naturalCompare(a.name, b.name))
        const nodes: Node[] = []
        for (const f of list) {
          const ref = `file:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${f.name}`
          await Drive.saveBlob(ref, f)
          nodes.push({ name: f.name, isDir: false, id: ref, ref, file: f })
        }
        const cover = pickCover(images.map(f => ({ name: f.name, isDir: false, id: f.name, ref: '', file: f })))
        const title = key === '(loose)' ? baseOf(list[0].name) : key.includes('/') ? key.slice(key.lastIndexOf('/') + 1) : baseOf(key)
        // An ebook dropped with the audio goes with it.
        const ebookFile = ebooks.filter(e => COMPANION_EXT.has(ebookExt(e.name))).sort((a, b) => EBOOK_RANK.indexOf(ebookExt(a.name)) - EBOOK_RANK.indexOf(ebookExt(b.name)))[0]
        let ebook: Node | null = null
        if (ebookFile && groups.size === 1) {
          const ref = `file:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${ebookFile.name}`
          await Drive.saveBlob(ref, ebookFile)
          ebook = { name: ebookFile.name, isDir: false, id: ref, ref, file: ebookFile }
          ebooks.splice(ebooks.indexOf(ebookFile), 1)
        }
        await this.upsert(folder, { key: `${key}|${Date.now()}`, files: nodes, fallbackTitle: title, cover, pdf: null, parts: [], ebook })
        n++
      }
      // Ebooks dropped without audio: a book each (one per title, in the best format).
      if (!audio.length) {
        const byBase = new Map<string, File[]>()
        for (const e of ebooks) byBase.set(ebookBase(e.name), [...(byBase.get(ebookBase(e.name)) ?? []), e])
        for (const list of byBase.values()) {
          const e = [...list].sort((a, b) => EBOOK_RANK.indexOf(ebookExt(a.name)) - EBOOK_RANK.indexOf(ebookExt(b.name)))[0]
          const ref = `file:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${e.name}`
          await Drive.saveBlob(ref, e)
          const node: Node = { name: e.name, isDir: false, id: ref, ref, file: e, size: e.size }
          const newId = await this.upsert(folder, { key: ref, files: [], fallbackTitle: baseOf(e.name), cover: null, pdf: null, parts: [], ebook: node, ebookOnly: true })
          n++
          const added = library.book(newId)
          const matches = added ? this.matchesFor(added) : []
          if (added && (matches.length || byBase.size === 1)) this.offers = [...this.offers, { ebookId: newId, matches, alone: !matches.length }]
        }
      }
      this.set(`Added ${n} ${n === 1 ? 'book' : 'books'}`)
      return n
    } finally {
      this.running = null
      this.changed()
    }
  }
}

export const scans = new Scans()

/** Where Ember finds an ebook again: in Drive, in a picked folder, or saved in this browser. */
function refOf(folder: LibraryFolder, n: Node): string {
  if (n.ref.startsWith('drive:')) return n.ref
  if (n.ref.startsWith('file:')) return n.ref
  return `local:${folder.id}/${n.id}`
}
