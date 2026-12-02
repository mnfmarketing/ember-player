import { settings } from './settings'
import { isExternal, type Book } from './model'

// Book details from Audible's public catalog (the same source Audiobookshelf and the phones use), and
// published chapter names from Audnexus. Through your relay when the site doesn't allow browsers.

export interface Match {
  asin: string; title: string; subtitle: string; authors: string; narrators: string; series: string; seriesIndex: number | null
  description: string; coverURL: string; lengthMs: number; year: string
}

async function getJSON(url: string): Promise<any> {
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json' } })
    if (r.ok) return await r.json()
  } catch { /* blocked: relay */ }
  const relay = settings.get('feedRelay').trim()
  if (!relay) throw new Error('Book info needs the relay on the web. Set it up in Settings › Podcasts › Feed relay.')
  const r = await fetch(relay + (relay.includes('?') ? '&' : '?') + 'url=' + encodeURIComponent(url))
  if (!r.ok) throw new Error(`The relay returned ${r.status}.`)
  return r.json()
}

export function cleanTitle(t: string): string {
  return t.replace(/\((un)?abridged\)/gi, '').replace(/^(book|vol\.?|volume)\s*\d+\s*[-:.]\s*/i, '').replace(/^\d+\s*[-.]\s*/, '').trim()
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const names = (v: any) => (Array.isArray(v) ? v.map((x: any) => x?.name).filter(Boolean).join(', ') : '')

function stripHTML(h: string): string {
  let s = h.replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
  for (const [a, b] of [['&amp;', '&'], ['&quot;', '"'], ['&#39;', "'"], ['&apos;', "'"], ['&lt;', '<'], ['&gt;', '>'], ['&nbsp;', ' ']]) s = s.split(a).join(b)
  return s.replace(/\n{3,}/g, '\n\n').trim()
}

export async function search(title: string, author: string, keywords?: string): Promise<Match[]> {
  const p = new URLSearchParams({ num_results: '12', products_sort_by: 'Relevance', response_groups: 'contributors,product_desc,product_attrs,media,series', image_sizes: '500,1024' })
  if (keywords) p.set('keywords', keywords)
  else {
    p.set('title', cleanTitle(title))
    if (author.trim()) p.set('author', author)
  }
  const root = await getJSON(`https://api.audible.com/1.0/catalog/products?${p}`)
  return (root?.products ?? []).filter((x: any) => x?.title).map((x: any) => {
    const s = (x.series ?? [])[0]
    const img = x.product_images ?? {}
    return {
      asin: x.asin ?? '', title: x.title, subtitle: x.subtitle ?? '', authors: names(x.authors), narrators: names(x.narrators),
      series: s?.title ?? '', seriesIndex: s?.sequence ? parseFloat(s.sequence) || null : null,
      description: stripHTML(x.publisher_summary || x.merchandising_summary || ''), coverURL: img['1024'] || img['500'] || '',
      lengthMs: (Number(x.runtime_length_min) || 0) * 60_000, year: String(x.release_date ?? '').slice(0, 4),
    }
  })
}

/** The match to trust without asking: title and author line up and the length is close. */
export function confident(b: Book, matches: Match[]): Match | null {
  const bt = norm(cleanTitle(b.title))
  return matches.find(m => {
    const t = norm(m.title)
    const titleOK = !!t && (t === bt || t.startsWith(bt) || bt.startsWith(t))
    const authorOK = !b.author.trim() || norm(m.authors).includes(norm(b.author).slice(0, 12))
    const lengthOK = b.durationMs <= 0 || isExternal(b) || m.lengthMs <= 0 || Math.abs(m.lengthMs - b.durationMs) / b.durationMs < 0.08
    return titleOK && authorOK && lengthOK
  }) ?? null
}

export interface CatalogChapters { chapters: { startMs: number; title: string }[]; runtimeMs: number }

export async function catalogChapters(asin: string): Promise<CatalogChapters | null> {
  if (!asin) return null
  try {
    const o = await getJSON(`https://api.audnex.us/books/${encodeURIComponent(asin)}/chapters?region=us`)
    const list = (o?.chapters ?? []).filter((c: any) => typeof c.startOffsetMs === 'number').map((c: any) => ({ startMs: c.startOffsetMs, title: String(c.title ?? '').trim() }))
    return list.length ? { chapters: list, runtimeMs: Number(o.runtimeLengthMs) || 0 } : null
  } catch {
    return null
  }
}

export interface Fit { chapters: { startMs: number; title: string }[]; exact: boolean; namesOnly: { startMs: number; title: string }[] | null }

/** Catalog chapters on your book: exact times when the lengths agree, otherwise stretched. */
export function fit(cat: CatalogChapters, bookLengthMs: number, current: { startMs: number; title: string }[]): Fit {
  const named = cat.chapters.map((c, i) => ({ startMs: c.startMs, title: c.title || `Chapter ${i + 1}` }))
  const exact = bookLengthMs <= 0 || cat.runtimeMs <= 0 || Math.abs(cat.runtimeMs - bookLengthMs) <= Math.max(90_000, bookLengthMs / 100)
  const timed = exact
    ? named.map(c => ({ startMs: bookLengthMs > 0 ? Math.min(c.startMs, Math.max(bookLengthMs - 1000, 0)) : c.startMs, title: c.title }))
    : named.map(c => ({ startMs: Math.floor((c.startMs * bookLengthMs) / cat.runtimeMs), title: c.title }))
  const namesOnly = current.length === named.length && current.length > 1 ? current.map((c, i) => ({ startMs: c.startMs, title: named[i].title })) : null
  return { chapters: timed, exact, namesOnly }
}
