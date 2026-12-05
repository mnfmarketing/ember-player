import * as D from './db'
import { Observable } from './signal'
import {
  type Book, type Track, type Chapter, type Bookmark, type Clip, type ListenEvent, type DayListening, type Shelf,
  type LibraryFolder, type EbookNote, STATUS_FINISHED, STATUS_IN_PROGRESS, STATUS_NEW, EBOOK_SCALE, epochDay, isExternal, isEbookOnly,
} from './model'

/** The library, kept in memory and saved to the browser as it changes. */
class Library extends Observable {
  private bookMap = new Map<string, Book>()
  private trackMap = new Map<string, Track[]>()
  private chapterMap = new Map<string, Chapter[]>()
  private marks = new Map<number, Bookmark>()
  private clipMap = new Map<number, Clip>()
  private events = new Map<string, ListenEvent>()
  private dayMap = new Map<number, number>()
  private shelfMap = new Map<string, Shelf>()
  private folderMap = new Map<string, LibraryFolder>()
  private noteMap = new Map<number, EbookNote>()
  loaded = false

  async load() {
    const [books, tracks, chapters, marks, clips, events, days, shelves, folders, notes] = await Promise.all([
      D.all<Book>('books'), D.all<Track>('tracks'), D.all<Chapter>('chapters'), D.all<Bookmark>('bookmarks'),
      D.all<Clip>('clips'), D.all<ListenEvent>('events'), D.all<DayListening>('days'), D.all<Shelf>('shelves'),
      D.all<LibraryFolder>('folders'), D.all<EbookNote>('notes'),
    ])
    this.noteMap = new Map(notes.map(n => [n.createdAt, n]))
    this.bookMap = new Map(books.map(b => [b.id, b]))
    this.trackMap = group(tracks)
    this.chapterMap = group(chapters)
    this.marks = new Map(marks.map(m => [m.createdAt, m]))
    this.clipMap = new Map(clips.map(c => [c.createdAt, c]))
    this.events = new Map(events.map(e => [e.uid, e]))
    this.dayMap = new Map(days.map(d => [d.day, d.ms]))
    this.shelfMap = new Map(shelves.map(s => [s.name, s]))
    this.folderMap = new Map(folders.map(f => [f.id, f]))
    await Promise.all(books.filter(b => b.cover).map(b => D.loadCover(b.cover!)))
    this.loaded = true
    this.changed()
  }

  // Books

  books(): Book[] { return [...this.bookMap.values()] }
  book(id: string | null | undefined): Book | undefined { return id ? this.bookMap.get(id) : undefined }
  tracks(id: string): Track[] { return this.trackMap.get(id) ?? [] }
  chapters(id: string): Chapter[] { return this.chapterMap.get(id) ?? [] }

  async putBook(b: Book) {
    this.bookMap.set(b.id, b)
    await D.put('books', b)
    this.changed()
  }

  async updateBook(id: string, patch: Partial<Book>) {
    const b = this.bookMap.get(id)
    if (!b) return
    Object.assign(b, patch)
    await D.put('books', b)
    this.changed()
  }

  async setTracks(id: string, rows: Track[]) {
    this.trackMap.set(id, [...rows].sort((a, b) => a.idx - b.idx))
    await D.replaceRows('tracks', id, rows)
  }

  async setChapters(id: string, rows: Omit<Chapter, 'bookId' | 'idx'>[], edited?: boolean) {
    const list = rows.map((c, idx) => ({ ...c, bookId: id, idx }))
    this.chapterMap.set(id, list)
    await D.replaceRows('chapters', id, list)
    if (edited !== undefined) await this.updateBook(id, { chaptersEdited: edited })
    else this.changed()
  }

  async deleteBook(id: string) {
    this.bookMap.delete(id)
    this.trackMap.delete(id)
    this.chapterMap.delete(id)
    await D.del('books', id)
    await D.replaceRows('tracks', id, [])
    await D.replaceRows('chapters', id, [])
    const marks = [...this.marks.values()].filter(m => m.bookId === id)
    marks.forEach(m => this.marks.delete(m.createdAt))
    await D.deleteMany('bookmarks', marks.map(m => m.createdAt))
    const notes = [...this.noteMap.values()].filter(n => n.bookId === id)
    notes.forEach(n => this.noteMap.delete(n.createdAt))
    await D.deleteMany('notes', notes.map(n => n.createdAt))
    for (const s of this.shelfMap.values()) {
      if (s.books.includes(id)) { s.books = s.books.filter(x => x !== id); await D.put('shelves', s) }
    }
    this.changed()
  }

  async setProgress(id: string, positionMs: number, playedAt = Date.now(), status: number | null = STATUS_IN_PROGRESS) {
    const b = this.bookMap.get(id)
    if (!b) return
    b.positionMs = positionMs
    b.lastPlayedAt = playedAt
    if (status !== null && (b.status !== STATUS_FINISHED || status === STATUS_FINISHED)) b.status = status
    await D.put('books', b)
    this.changed()
  }

  async markFinished(id: string) {
    const b = this.bookMap.get(id)
    if (!b) return
    b.status = STATUS_FINISHED
    if (!b.finishedAt) b.finishedAt = Date.now()
    b.positionMs = isExternal(b) ? 100 : b.durationMs
    if (isEbookOnly(b)) b.readFraction = 1
    await D.put('books', b)
    this.changed()
  }

  async resetProgress(id: string) {
    const b = this.bookMap.get(id)
    if (b && isEbookOnly(b)) await this.updateBook(id, { status: STATUS_NEW, positionMs: 0, finishedAt: 0, readCfi: '', readFraction: 0 })
    else await this.updateBook(id, { status: STATUS_NEW, positionMs: 0, finishedAt: 0 })
  }

  // Ebooks: where you are, highlights and bookmarks

  /** Remembers where you are in a book's ebook. A book that's only an ebook shows it as its progress too. */
  async setReadPlace(id: string, cfi: string, fraction: number, at = Date.now()) {
    const b = this.bookMap.get(id)
    if (!b) return
    b.readCfi = cfi
    b.readFraction = Math.min(Math.max(fraction, 0), 1)
    b.lastReadAt = at
    if (isEbookOnly(b)) {
      b.positionMs = Math.round(b.readFraction * EBOOK_SCALE)
      if (b.status !== STATUS_FINISHED) {
        b.status = fraction >= 0.995 ? STATUS_FINISHED : STATUS_IN_PROGRESS
        if (b.status === STATUS_FINISHED && !b.finishedAt) b.finishedAt = at
      }
    }
    await D.put('books', b)
    this.changed()
  }

  notes(bookId: string): EbookNote[] {
    return [...this.noteMap.values()].filter(n => n.bookId === bookId).sort((a, b) => a.fraction - b.fraction || a.createdAt - b.createdAt)
  }
  allNotes(): EbookNote[] { return [...this.noteMap.values()] }

  async putNote(n: EbookNote) {
    this.noteMap.set(n.createdAt, n)
    await D.put('notes', n)
    this.changed()
  }

  async deleteNote(createdAt: number) {
    this.noteMap.delete(createdAt)
    await D.del('notes', createdAt)
    this.changed()
  }

  /** The reader sends its whole list each time: keep what's new or changed, drop what's gone. */
  async replaceNotes(bookId: string, list: EbookNote[]) {
    const keep = new Set(list.map(n => n.createdAt))
    const gone = [...this.noteMap.values()].filter(n => n.bookId === bookId && !keep.has(n.createdAt))
    gone.forEach(n => this.noteMap.delete(n.createdAt))
    await D.deleteMany('notes', gone.map(n => n.createdAt))
    const changed = list.filter(n => JSON.stringify(this.noteMap.get(n.createdAt)) !== JSON.stringify(n))
    changed.forEach(n => this.noteMap.set(n.createdAt, n))
    await D.putMany('notes', changed)
    this.changed()
  }

  async markStarted(id: string) {
    const b = this.bookMap.get(id)
    if (!b) return
    await this.updateBook(id, { status: STATUS_IN_PROGRESS, finishedAt: 0, positionMs: b.status === STATUS_FINISHED ? 0 : b.positionMs })
  }

  // Bookmarks and clips

  bookmarks(bookId: string): Bookmark[] {
    return [...this.marks.values()].filter(m => m.bookId === bookId).sort((a, b) => a.positionMs - b.positionMs)
  }
  allBookmarks(): Bookmark[] { return [...this.marks.values()] }

  async addBookmark(bookId: string, positionMs: number, chapterTitle: string, note = '', createdAt = Date.now()) {
    while (this.marks.has(createdAt)) createdAt++
    const m: Bookmark = { bookId, positionMs, note, chapterTitle, createdAt }
    this.marks.set(createdAt, m)
    await D.put('bookmarks', m)
    this.changed()
    return m
  }

  async putBookmark(m: Bookmark) {
    this.marks.set(m.createdAt, m)
    await D.put('bookmarks', m)
    this.changed()
  }

  async deleteBookmark(createdAt: number) {
    this.marks.delete(createdAt)
    await D.del('bookmarks', createdAt)
    this.changed()
  }

  clips(mediaId?: string): Clip[] {
    const l = [...this.clipMap.values()]
    return (mediaId ? l.filter(c => c.mediaId === mediaId) : l).sort((a, b) => b.createdAt - a.createdAt)
  }

  async putClip(c: Clip) {
    this.clipMap.set(c.createdAt, c)
    await D.put('clips', c)
    this.changed()
  }

  async deleteClip(createdAt: number) {
    this.clipMap.delete(createdAt)
    await D.del('clips', createdAt)
    this.changed()
  }

  // Listening log and minutes

  listenLog(bookId: string): ListenEvent[] {
    return [...this.events.values()].filter(e => e.bookId === bookId).sort((a, b) => b.at - a.at || (b.uid > a.uid ? 1 : -1))
  }
  allEvents(): ListenEvent[] { return [...this.events.values()] }

  async putEvent(e: ListenEvent) {
    this.events.set(e.uid, e)
    await D.put('events', e)
    this.changed()
  }

  async putEvents(list: ListenEvent[]) {
    list.forEach(e => this.events.set(e.uid, e))
    await D.putMany('events', list)
    this.changed()
  }

  async deleteEvents(uids: string[]) {
    uids.forEach(u => this.events.delete(u))
    await D.deleteMany('events', uids)
    this.changed()
  }

  /** Real time spent listening, from the log on every device: each Play up to the Pause after it
   *  (a play with no pause after it is left out, except the one playing here now). */
  listenedMs(bookId: string, me: string, playingHere: boolean): number {
    const byDevice = new Map<string, ListenEvent[]>()
    for (const e of this.events.values()) {
      if (e.bookId !== bookId) continue
      const l = byDevice.get(e.device)
      if (l) l.push(e)
      else byDevice.set(e.device, [e])
    }
    let sum = 0
    const cap = 12 * 3_600_000
    for (const [device, list] of byDevice) {
      let start = -1
      for (const e of list.sort((a, b) => a.at - b.at)) {
        if (e.kind === 1) start = e.at
        else if (e.kind === 2) {
          const d = e.at - start
          if (start >= 0 && d > 0 && d <= cap) sum += d
          start = -1
        }
      }
      const d = Date.now() - start
      if (start >= 0 && device === me && playingHere && d > 0 && d <= cap) sum += d
    }
    return sum
  }

  days(): DayListening[] { return [...this.dayMap.entries()].map(([day, ms]) => ({ day, ms })) }
  dayMs(day: number): number { return this.dayMap.get(day) ?? 0 }

  async addListening(ms: number, day = epochDay()) {
    if (ms <= 0) return
    const v = (this.dayMap.get(day) ?? 0) + ms
    this.dayMap.set(day, v)
    await D.put('days', { day, ms: v })
    this.changed()
  }

  async setDay(day: number, ms: number) {
    this.dayMap.set(day, ms)
    await D.put('days', { day, ms })
  }

  // Shelves

  shelves(): Shelf[] { return [...this.shelfMap.values()].sort((a, b) => a.createdAt - b.createdAt) }

  async putShelf(s: Shelf) {
    this.shelfMap.set(s.name, s)
    await D.put('shelves', s)
    this.changed()
  }

  async deleteShelf(name: string) {
    this.shelfMap.delete(name)
    await D.del('shelves', name)
    this.changed()
  }

  async toggleShelf(name: string, bookId: string) {
    const s = this.shelfMap.get(name) ?? { name, createdAt: Date.now(), books: [] }
    s.books = s.books.includes(bookId) ? s.books.filter(x => x !== bookId) : [...s.books, bookId]
    await this.putShelf(s)
  }

  // Library folders

  folders(): LibraryFolder[] { return [...this.folderMap.values()] }
  folder(id: string | null | undefined) { return id ? this.folderMap.get(id) : undefined }

  async putFolder(f: LibraryFolder) {
    this.folderMap.set(f.id, f)
    await D.put('folders', f)
    this.changed()
  }

  async deleteFolder(id: string) {
    this.folderMap.delete(id)
    await D.del('folders', id)
    for (const b of this.books().filter(b => b.folderId === id)) await this.deleteBook(b.id)
    this.changed()
  }

  /** Wipes this browser's library (Settings › Start over, and the demo). */
  async clear() {
    await D.clearAll()
    this.bookMap.clear(); this.trackMap.clear(); this.chapterMap.clear(); this.marks.clear(); this.clipMap.clear()
    this.events.clear(); this.dayMap.clear(); this.shelfMap.clear(); this.folderMap.clear(); this.noteMap.clear()
    this.changed()
  }
}

function group<T extends { bookId: string; idx: number }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const l = m.get(r.bookId)
    if (l) l.push(r)
    else m.set(r.bookId, [r])
  }
  for (const l of m.values()) l.sort((a, b) => a.idx - b.idx)
  return m
}

export const library = new Library()
