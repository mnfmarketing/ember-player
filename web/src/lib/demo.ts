import { lsKey } from './env'
import { library } from './library'
import { settings } from './settings'
import { podcasts } from './podcasts'
import { put, putMany, setKV } from './db'
import { device } from './device'
import { newBook, epochDay, STATUS_FINISHED, STATUS_IN_PROGRESS, KIND_EBOOK, EBOOK_SCALE, type Book, type Podcast, type Episode, type ListenEvent } from './model'
import { hexCss } from './colors'

// A made-up library to try Ember without signing in (and for the screenshot checks): a few books with
// short real audio, covers, progress, bookmarks, clips, stats and a podcast. Kept apart from your own.

interface DemoBook { title: string; author: string; narrator: string; color: number; ink: number; series?: string; index?: number; desc: string }

const BOOKS: DemoBook[] = [
  { title: 'The Lantern Thief of Vell', author: 'Ada Wren', narrator: 'Sam Okafor', color: 0x0e4a47, ink: 0xf3d9a4, series: 'The Vell Cycle', index: 2,
    desc: 'In a harbor city where every light is rationed, a thief who steals lanterns finds one that was never meant to go out. The second book of the Vell Cycle.' },
  { title: 'Saltglass', author: 'Corin Hale', narrator: 'Elise Marr', color: 0x233a66, ink: 0xe8eef7,
    desc: 'A glassblower on a drowned coast learns to read the sea in the bubbles of her work.' },
  { title: 'Moth & Meridian', author: 'Mara Ellison', narrator: 'Tom Okafor', color: 0x6b2a1f, ink: 0xf5e6d3,
    desc: 'Two cartographers, one map, and the line neither of them will cross.' },
  { title: 'The Ninth Orchard', author: 'Theo Vance', narrator: 'Priya Das', color: 0x2f4a2a, ink: 0xe9e2c8,
    desc: 'Eight orchards burned. The ninth is still growing, and someone wants to know why.' },
  { title: 'Ironbloom', author: 'Lio Park', narrator: 'Elise Marr', color: 0x1e1e22, ink: 0xff8a3d, series: 'Ironbloom', index: 1,
    desc: 'A foundry town, a flower made of iron, and the girl who made it bloom.' },
  { title: 'A Hymn for Low Tide', author: 'June Halvorsen', narrator: 'Tom Okafor', color: 0xc9b79a, ink: 0x2b2620,
    desc: 'Letters between a lighthouse keeper and the choir she left behind.' },
  { title: 'The Glass Ferry', author: 'Ada Wren', narrator: 'Sam Okafor', color: 0x1f3f5c, ink: 0xe6f0f5, series: 'The Vell Cycle', index: 1,
    desc: 'The first book of the Vell Cycle: a ferry that only crosses at night, and the debts it carries.' },
  { title: 'The Drowned Bell', author: 'Ada Wren', narrator: 'Sam Okafor', color: 0x3b2a52, ink: 0xeadff5, series: 'The Vell Cycle', index: 3,
    desc: 'The third book of the Vell Cycle. The bell under the harbor rings once a century, and it is early.' },
  { title: 'Ashfall', author: 'Lio Park', narrator: 'Elise Marr', color: 0x4a2418, ink: 0xffc48a, series: 'Ironbloom', index: 2,
    desc: 'The second Ironbloom book: the foundry is cold, and the iron flowers are spreading.' },
]

const CHAPTERS = ['The Night Market', 'Lanterns', 'A Borrowed Key', 'The Tide Gate', 'Salt and Brass', 'What the Ferryman Kept']
const TRACK_SECONDS = [75, 90, 105]

function esc(s: string) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;') }

/** A cover like the phones' demo: a ring, the title in a serif face, the author in capitals. */
export function demoCover(title: string, author: string, color: number, ink: number): string {
  const words = title.split(' ')
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > 14 && cur) { lines.push(cur); cur = w } else cur = (cur + ' ' + w).trim()
  }
  if (cur) lines.push(cur)
  const fs = lines.length > 2 ? 64 : 74
  const y0 = 400 - ((lines.length - 1) * fs * 1.1) / 2 + 20
  const text = lines.map((l, i) => `<text x="400" y="${y0 + i * fs * 1.1}" font-size="${fs}">${esc(l)}</text>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800"><rect width="800" height="800" fill="${hexCss(color)}"/>` +
    `<circle cx="400" cy="210" r="56" fill="none" stroke="${hexCss(ink)}" stroke-width="12"/>` +
    `<g fill="${hexCss(ink)}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="600">${text}</g>` +
    `<text x="400" y="680" fill="${hexCss(ink)}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="30" font-weight="500" letter-spacing="6">${esc(author.toUpperCase())}</text></svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

export async function seedDemo() {
  if (library.book('demo-0')) return
  const now = Date.now()
  await library.putFolder({ id: 'demo', name: 'Demo library', kind: 'added' })
  for (let i = 0; i < BOOKS.length; i++) {
    const d = BOOKS[i]
    const id = `demo-${i}`
    const b: Book = newBook(id, d.title)
    Object.assign(b, {
      author: d.author, narrator: d.narrator, series: d.series ?? '', seriesIndex: d.index ?? null, desc: d.desc, source: 'demo',
      folderId: 'demo', path: d.title, addedAt: now - 86_400_000 * (12 - i), cover: demoCover(d.title, d.author, d.color, d.ink), coverColor: d.color,
    })
    let offset = 0
    const tracks = TRACK_SECONDS.map((s, f) => ({ bookId: id, idx: f, ref: `demo:tone${f + 1}.m4a`, title: `Chapter ${f + 1}`, durationMs: s * 1000 }))
    const chapters = TRACK_SECONDS.map((s, f) => {
      const c = { title: CHAPTERS[(f + i) % CHAPTERS.length], startMs: offset, endMs: offset + s * 1000 }
      offset += s * 1000
      return c
    })
    b.durationMs = offset
    const progress: Record<number, Partial<Book>> = {
      0: { positionMs: Math.round(offset * 0.47), status: STATUS_IN_PROGRESS, lastPlayedAt: now - 60_000, rating: 4, speed: 1.2 },
      2: { status: STATUS_FINISHED, positionMs: offset, finishedAt: now - 3 * 86_400_000, lastPlayedAt: now - 3 * 86_400_000, rating: 5 },
      3: { positionMs: Math.round(offset * 0.12), status: STATUS_IN_PROGRESS, lastPlayedAt: now - 2 * 86_400_000 },
      4: { status: STATUS_FINISHED, positionMs: offset, finishedAt: now - 9 * 86_400_000, lastPlayedAt: now - 9 * 86_400_000, rating: 4 },
      5: { positionMs: Math.round(offset * 0.64), status: STATUS_IN_PROGRESS, lastPlayedAt: now - 5 * 86_400_000 },
      6: { status: STATUS_FINISHED, positionMs: offset, finishedAt: now - 30 * 86_400_000, lastPlayedAt: now - 30 * 86_400_000, rating: 5 },
    }
    Object.assign(b, progress[i] ?? {})
    await library.setTracks(id, tracks)
    await library.setChapters(id, chapters)
    await library.putBook(b)
  }
  const ext = newBook('demo-ext', 'The Quiet Engine')
  Object.assign(ext, { author: 'Priya Natarajan', source: 'external', externalApp: 'AUDIBLE', durationMs: 100, positionMs: 35, status: STATUS_IN_PROGRESS,
    lastPlayedAt: now - 7 * 86_400_000, coverColor: 0x5b3a8c, cover: demoCover('The Quiet Engine', 'Priya Natarajan', 0x5b3a8c, 0xeee4ff) })
  await library.putBook(ext)

  await library.addBookmark('demo-0', 95_000, 'Lanterns', 'The night market scene. Come back to this.', now - 86_400_000)
  const b0 = library.book('demo-0')!
  await library.putClip({ mediaId: 'demo-0', title: b0.title, subtitle: b0.author, startMs: 62_000, endMs: 92_000, note: 'Every lantern in Vell was lit by someone who meant to come back for it.', chapterTitle: 'The Night Market', cover: b0.cover, color: b0.coverColor, createdAt: now - 2 * 3_600_000 })
  await library.putClip({ mediaId: 'demo-0', title: b0.title, subtitle: b0.author, startMs: 140_000, endMs: 170_000, note: '', chapterTitle: 'Lanterns', cover: b0.cover, color: b0.coverColor, createdAt: now - 3_600_000 })
  await library.putShelf({ name: 'Favorites', createdAt: now, books: ['demo-0', 'demo-2'] })

  // Ebooks: the first book's ebook beside its audio, and two books that are only ebooks.
  await library.updateBook('demo-0', { ebook: 'demo:lantern-thief.epub', readFraction: 0.18, readCfi: '', lastReadAt: now - 26 * 3_600_000 })
  const ebooks: [string, string, string, string, number, number, number, number][] = [
    ['demo-ebook-comic', 'Harbor Comics', 'Ada Wren', 'demo:harbor-comics.cbz', 0x16485c, 0xfbe7b5, 0.4, 3],
    ['demo-ebook-notes', 'Vell: Field Notes', 'Ada Wren', 'demo:vell-field-notes.fb2', 0x52361e, 0xf2dcb8, 0, 1],
  ]
  for (const [id, title, author, ref, color, ink, read, daysAgo] of ebooks) {
    const e = newBook(id, title)
    Object.assign(e, {
      author, source: 'demo', folderId: 'demo', path: title, kind: KIND_EBOOK, durationMs: EBOOK_SCALE, ebook: ref,
      positionMs: Math.round(read * EBOOK_SCALE), status: read > 0 ? STATUS_IN_PROGRESS : 0, readFraction: read, readCfi: '',
      lastReadAt: read > 0 ? now - 4 * 3_600_000 : 0, addedAt: now - daysAgo * 86_400_000, cover: demoCover(title, author, color, ink), coverColor: color,
      series: id === 'demo-ebook-notes' ? 'The Vell Cycle' : '', seriesIndex: id === 'demo-ebook-notes' ? 2.5 : null,
      desc: id === 'demo-ebook-comic' ? 'Short comics from the harbor of Vell, drawn in ink and lamplight.' : 'Notes, maps and letters from the world of the Vell Cycle.',
    })
    await library.putBook(e)
  }
  await library.putNote({ bookId: 'demo-0', kind: 'highlight', cfi: 'epubcfi(/6/4!/4/2[the-night-market]/4,/1:0,/1:70)', text: 'Brass song water river ferry salt salt lantern water wind gate harbor.', color: 'yellow', note: 'The harbor, the way the narrator says it.', chapter: 'The Night Market', fraction: 0.06, createdAt: now - 26 * 3_600_000 })

  const today = epochDay()
  ;[38, 52, 70, 34, 58, 76, 44, 31, 60, 45, 50, 36].forEach((m, n) => library.setDay(today - n, m * 60_000))
  await library.addListening(1)

  // A listening log for the book in the player: three sessions on this browser and the Fold.
  const ev: ListenEvent[] = []
  const add = (dev: string, seq: number, at: number, kind: number, p: number, reason = 0, to = -1) =>
    ev.push({ uid: `${dev}:${seq}`, device: dev, bookId: 'demo-0', at, kind, positionMs: p, toMs: to, speed: 1.2, reason })
  const me = device.id
  add('a-demofold', 1, now - 2 * 86_400_000 - 3_600_000, 1, 10_000)
  add('a-demofold', 2, now - 2 * 86_400_000 - 1_800_000, 2, 70_000, 2)
  add(me, 1, now - 86_400_000 - 600_000, 1, 68_000)
  add(me, 2, now - 86_400_000 - 300_000, 3, 100_000, 0, 130_000)
  add(me, 3, now - 86_400_000, 2, 125_000, 1, 118_000)
  add(me, 4, now - 300_000, 1, 118_000)
  add(me, 5, now - 60_000, 2, Math.round(270_000 * 0.47))
  await library.putEvents(ev)
  localStorage.setItem(lsKey('logSeq'), '5')
  localStorage.setItem(lsKey('syncNames'), JSON.stringify({ 'a-demofold': 'Galaxy Z Fold 8', 'i-demophone': 'iPhone' }))

  settings.replace({ upNext: ['demo-1', 'demo-3'], lastBookId: 'demo-0', profileName: 'Ben' })
  await seedPodcast(now)
}

async function seedPodcast(now: number) {
  const feed = 'https://example.com/the-slow-read.xml'
  const pid = 'pod-demo'
  const p: Podcast = {
    id: pid, feedURL: feed, title: 'The Slow Read', author: 'Nia Brooks', desc: 'A weekly show about reading slowly, rereading, and the books that stay with us.',
    artworkURL: demoCover('The Slow Read', 'Nia Brooks', 0x8a3b12, 0xf6e7d2), color: 0x8a3b12, subscribedAt: now, lastRefreshAt: now,
    autoDownload: false, notify: true, speed: 1, autoQueue: false, autoArchive: true, skipIntroSec: 0, skipOutroSec: 0,
    customEffects: false, trimSilence: false, voiceBoost: false, category: 'Books',
  }
  await put('podcasts', p)
  const titles: [string, string, number][] = [
    ['Rereading the books that made us', 'Why the second read is often the real one, and how to pick what to revisit.', 48],
    ['Narrators we would follow anywhere', 'A listener-mailbag episode on voices that change how a story lands.', 41],
    ['The case for slow fantasy', 'Big worlds, small stakes, and the pleasure of a book that takes its time.', 55],
    ['Margins and footnotes', 'Notes, annotations and the books we argue with.', 37],
  ]
  const eps: Episode[] = titles.map(([title, desc, mins], i) => ({
    id: `ep-demo-${i}`, podcastId: pid, guid: `slow-${i}`, title, desc, audioURL: new URL(`./demo/tone${(i % 3) + 1}.m4a`, location.href).href,
    durationMs: mins * 60_000, publishedAt: now - (7 * i + 3) * 86_400_000, positionMs: i === 1 ? 12 * 60_000 : 0, played: false, playedAt: 0,
    lastPlayedAt: i === 1 ? now - 86_400_000 : 0, archived: false, chaptersURL: '',
  }))
  await putMany('episodes', eps)
  await setKV('podQueue', ['ep-demo-2'])
  await podcasts.load()
}
