import { narratorsOf } from './names'
import { type Book, STATUS_FINISHED, STATUS_IN_PROGRESS, STATUS_NEW, isExternal } from './model'

// Series, authors and narrators: what Books › Series and Authors open.

export type CollectionKind = 'series' | 'author' | 'narrator'

export const seriesKey = (s: string) => s.trim().toLowerCase()

const bySeriesOrder = (a: Book, b: Book) =>
  (a.seriesIndex ?? Number.MAX_VALUE) - (b.seriesIndex ?? Number.MAX_VALUE) || a.title.toLowerCase().localeCompare(b.title.toLowerCase())

export function collectionBooks(kind: CollectionKind, name: string, all: Book[]): Book[] {
  switch (kind) {
    case 'series':
      return all.filter(b => seriesKey(b.series) === seriesKey(name)).sort(bySeriesOrder)
    case 'author':
      return all.filter(b => b.author === name).sort((a, b) => a.series.toLowerCase().localeCompare(b.series.toLowerCase()) || (a.seriesIndex ?? 0) - (b.seriesIndex ?? 0))
    case 'narrator':
      return all.filter(b => narratorsOf(b.narrator).some(n => n.toLowerCase() === name.toLowerCase()))
        .sort((a, b) => a.author.toLowerCase().localeCompare(b.author.toLowerCase()) || a.series.toLowerCase().localeCompare(b.series.toLowerCase()))
  }
}

/** The book to listen to now in a series: the one you're in, else the first after your last finished one. */
export function nextInSeriesList(list: Book[]): Book | null {
  const cur = list.filter(b => b.status === STATUS_IN_PROGRESS).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)[0]
  if (cur) return cur
  let lastDone = -1
  list.forEach((b, i) => { if (b.status === STATUS_FINISHED) lastDone = i })
  return list.slice(lastDone + 1).find(b => b.status === STATUS_NEW) ?? list.find(b => b.status === STATUS_NEW) ?? null
}

/** For each series you've finished a book in and aren't in the middle of: the next one to start. */
export function nextUp(all: Book[]): Book[] {
  const groups = new Map<string, Book[]>()
  for (const b of all) {
    if (!b.series.trim() || isExternal(b)) continue
    const k = seriesKey(b.series)
    groups.set(k, [...(groups.get(k) ?? []), b])
  }
  const out: [Book, number][] = []
  for (const g of groups.values()) {
    if (g.some(b => b.status === STATUS_IN_PROGRESS)) continue
    const done = g.filter(b => b.status === STATUS_FINISHED)
    if (!done.length) continue
    const n = nextInSeriesList([...g].sort(bySeriesOrder))
    if (n) out.push([n, Math.max(...done.map(b => b.finishedAt))])
  }
  return out.sort((a, b) => b[1] - a[1]).map(x => x[0])
}

export function seriesGroups(all: Book[]): { name: string; books: Book[] }[] {
  const m = new Map<string, { name: string; books: Book[] }>()
  for (const b of all) {
    if (!b.series.trim()) continue
    const k = seriesKey(b.series)
    const g = m.get(k) ?? { name: b.series.trim(), books: [] }
    g.books.push(b)
    m.set(k, g)
  }
  for (const g of m.values()) g.books.sort(bySeriesOrder)
  return [...m.values()]
}

/** The cover a series shows in front: the one you're in, else the next new one. */
export function stackFront(books: Book[]): Book {
  return books.filter(b => b.status === STATUS_IN_PROGRESS).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)[0]
    ?? books.find(b => b.status === STATUS_NEW) ?? books[0]
}

export function people(all: Book[], byNarrator: boolean): { name: string; books: Book[] }[] {
  const m = new Map<string, { name: string; books: Book[] }>()
  for (const b of all) {
    const names = byNarrator ? narratorsOf(b.narrator) : b.author.trim() ? [b.author.trim()] : []
    for (const n of names) {
      const k = n.toLowerCase()
      const g = m.get(k) ?? { name: n, books: [] }
      g.books.push(b)
      m.set(k, g)
    }
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name))
}
