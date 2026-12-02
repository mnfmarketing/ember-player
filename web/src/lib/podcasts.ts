import * as D from './db'
import { Observable } from './signal'
import { settings } from './settings'
import type { Episode, Podcast } from './model'

// Podcasts: follow shows by their public feed, keep your place in episodes, and an Up Next queue.
// Most feeds don't let browsers read them directly; those go through your feed relay (Settings).

async function hashId(prefix: string, s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s))
  return prefix + [...new Uint8Array(d)].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('')
}

export interface SearchResult { title: string; author: string; feedURL: string; artworkURL: string; genre: string }

export interface ParsedEpisode { guid: string; title: string; desc: string; audioURL: string; durationMs: number; publishedAt: number; chaptersURL: string }
export interface ParsedFeed { title: string; author: string; desc: string; artworkURL: string; category: string; episodes: ParsedEpisode[] }

export class FeedError extends Error {}

/** Fetches a public page, through the relay when the site doesn't allow browsers. */
export async function fetchText(url: string): Promise<string> {
  try {
    const r = await fetch(url, { mode: 'cors' })
    if (r.ok) return await r.text()
  } catch { /* blocked: try the relay */ }
  const relay = settings.get('feedRelay').trim()
  if (!relay) throw new FeedError('This feed doesn’t allow browsers to read it. Set up the feed relay in Settings › Podcasts.')
  const r = await fetch(relay + (relay.includes('?') ? '&' : '?') + 'url=' + encodeURIComponent(url))
  if (!r.ok) throw new FeedError(`The feed relay returned ${r.status}.`)
  return r.text()
}

export function parseDuration(t: string): number {
  const s = t.trim()
  if (!s) return 0
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 1000)
  const p = s.split(':').map(x => parseInt(x, 10) || 0)
  let sec = 0
  for (const x of p) sec = sec * 60 + x
  return sec * 1000
}

export function cleanHTML(s: string): string {
  if (!s) return ''
  const d = new DOMParser().parseFromString(s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n'), 'text/html')
  return (d.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim()
}

const text = (el: Element | null | undefined) => (el?.textContent ?? '').trim()

function child(el: Element, ...names: string[]): Element | null {
  for (const n of names) {
    for (const c of Array.from(el.children)) if (c.tagName.toLowerCase() === n.toLowerCase()) return c
  }
  return null
}

export function parseFeed(xml: string): ParsedFeed {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const ch = doc.querySelector('channel') ?? doc.querySelector('feed')
  if (!ch) throw new FeedError('That isn’t a podcast feed.')
  const img = child(ch, 'itunes:image')?.getAttribute('href') || text(child(ch, 'image')?.querySelector('url'))
  const cat = child(ch, 'itunes:category')?.getAttribute('text') ?? ''
  const episodes: ParsedEpisode[] = []
  for (const it of Array.from(ch.querySelectorAll('item, entry'))) {
    const enc = child(it, 'enclosure')
    const audio = enc?.getAttribute('url') || Array.from(it.querySelectorAll('link')).find(l => l.getAttribute('rel') === 'enclosure')?.getAttribute('href') || ''
    if (!audio) continue
    const pub = text(child(it, 'pubDate', 'published', 'updated'))
    const chapters = Array.from(it.children).find(c => c.tagName.toLowerCase() === 'podcast:chapters')?.getAttribute('url') ?? ''
    episodes.push({
      guid: text(child(it, 'guid', 'id')) || audio,
      title: text(child(it, 'title')) || 'Episode',
      desc: cleanHTML(text(child(it, 'content:encoded')) || text(child(it, 'description')) || text(child(it, 'itunes:summary'))),
      audioURL: audio,
      durationMs: parseDuration(text(child(it, 'itunes:duration'))),
      publishedAt: pub ? Date.parse(pub) || 0 : 0,
      chaptersURL: chapters,
    })
  }
  return {
    title: text(child(ch, 'title')) || 'Podcast',
    author: text(child(ch, 'itunes:author')) || text(child(ch, 'author')),
    desc: cleanHTML(text(child(ch, 'description')) || text(child(ch, 'itunes:summary'))),
    artworkURL: img || '',
    category: cat,
    episodes,
  }
}

function jsonp<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const cb = 'emberJsonp' + Math.random().toString(36).slice(2)
    const s = document.createElement('script')
    ;(window as any)[cb] = (d: T) => { resolve(d); delete (window as any)[cb]; s.remove() }
    s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb
    s.onerror = () => { reject(new Error('search failed')); s.remove() }
    document.head.appendChild(s)
  })
}

async function itunes(url: string): Promise<any> {
  try {
    const r = await fetch(url)
    if (r.ok) return await r.json()
  } catch { /* not allowed: JSONP */ }
  return jsonp(url)
}

export async function searchShows(term: string): Promise<SearchResult[]> {
  const q = encodeURIComponent(term.trim())
  if (!q) return []
  const j = await itunes(`https://itunes.apple.com/search?media=podcast&entity=podcast&limit=30&term=${q}`)
  return (j.results ?? []).filter((o: any) => o.feedUrl).map((o: any) => ({
    title: o.collectionName ?? o.trackName ?? '', author: o.artistName ?? '', feedURL: o.feedUrl,
    artworkURL: o.artworkUrl600 ?? o.artworkUrl100 ?? '', genre: o.primaryGenreName ?? '',
  }))
}

export async function topShows(): Promise<SearchResult[]> {
  try {
    const j = await itunes('https://itunes.apple.com/us/rss/toppodcasts/limit=30/json')
    const ids: string[] = (j.feed?.entry ?? []).map((e: any) => e.id?.attributes?.['im:id']).filter(Boolean)
    if (!ids.length) return []
    const l = await itunes('https://itunes.apple.com/lookup?entity=podcast&id=' + ids.slice(0, 30).join(','))
    return (l.results ?? []).filter((o: any) => o.feedUrl).map((o: any) => ({
      title: o.collectionName ?? '', author: o.artistName ?? '', feedURL: o.feedUrl, artworkURL: o.artworkUrl600 ?? '', genre: o.primaryGenreName ?? '',
    }))
  } catch {
    return []
  }
}

class PodcastStore extends Observable {
  private shows = new Map<string, Podcast>()
  private eps = new Map<string, Episode>()
  private q: string[] = []
  refreshing = false

  async load() {
    const [p, e, q] = await Promise.all([D.all<Podcast>('podcasts'), D.all<Episode>('episodes'), D.getKV<string[]>('podQueue')])
    this.shows = new Map(p.map(x => [x.id, x]))
    this.eps = new Map(e.map(x => [x.id, x]))
    this.q = q ?? []
    this.changed()
  }

  podcasts(): Podcast[] { return [...this.shows.values()].sort((a, b) => a.title.localeCompare(b.title)) }
  podcast(id: string) { return this.shows.get(id) }
  byFeed(feed: string) { return [...this.shows.values()].find(p => p.feedURL.trim() === feed.trim()) }
  episode(id: string) { return this.eps.get(id) }
  episodes(podcastId: string): Episode[] {
    return [...this.eps.values()].filter(e => e.podcastId === podcastId).sort((a, b) => b.publishedAt - a.publishedAt)
  }
  episodeBy(podcastId: string, guid: string) { return [...this.eps.values()].find(e => e.podcastId === podcastId && e.guid === guid) }
  newEpisodes(limit = 60): Episode[] {
    return [...this.eps.values()].filter(e => !e.played && !e.archived).sort((a, b) => b.publishedAt - a.publishedAt).slice(0, limit)
  }
  withProgress(): Episode[] { return [...this.eps.values()].filter(e => e.positionMs > 0 || e.played || e.archived) }
  inProgress(): Episode[] {
    return [...this.eps.values()].filter(e => e.positionMs > 0 && !e.played).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
  }
  queue(): string[] { return this.q.filter(id => this.eps.has(id)) }

  async follow(feedURL: string, hint?: Partial<SearchResult>): Promise<string> {
    const existing = this.byFeed(feedURL)
    if (existing) return existing.id
    const feed = parseFeed(await fetchText(feedURL))
    const id = await hashId('pod-', feedURL.trim())
    const p: Podcast = {
      id, feedURL: feedURL.trim(), title: feed.title || hint?.title || 'Podcast', author: feed.author || hint?.author || '', desc: feed.desc,
      artworkURL: feed.artworkURL || hint?.artworkURL || '', color: null, subscribedAt: Date.now(), lastRefreshAt: Date.now(),
      autoDownload: false, notify: true, speed: settings.get('podcastSpeedDefault'), autoQueue: false, autoArchive: true,
      skipIntroSec: 0, skipOutroSec: 0, customEffects: false, trimSilence: false, voiceBoost: false, category: feed.category || hint?.genre || '',
    }
    this.shows.set(id, p)
    await D.put('podcasts', p)
    await this.insert(p, feed.episodes)
    this.changed()
    return id
  }

  private async insert(p: Podcast, list: ParsedEpisode[]): Promise<Episode[]> {
    const added: Episode[] = []
    for (const e of list) {
      const id = await hashId('ep-', `${p.id}|${e.guid}`)
      const have = this.eps.get(id)
      if (have) {
        Object.assign(have, { title: e.title, desc: e.desc, audioURL: e.audioURL, durationMs: have.durationMs || e.durationMs, chaptersURL: e.chaptersURL })
        continue
      }
      const ep: Episode = {
        id, podcastId: p.id, guid: e.guid, title: e.title, desc: e.desc, audioURL: e.audioURL, durationMs: e.durationMs,
        publishedAt: e.publishedAt, positionMs: 0, played: false, playedAt: 0, lastPlayedAt: 0, archived: false, chaptersURL: e.chaptersURL,
      }
      this.eps.set(id, ep)
      added.push(ep)
    }
    await D.putMany('episodes', this.episodes(p.id))
    return added
  }

  async unfollow(id: string) {
    this.shows.delete(id)
    await D.del('podcasts', id)
    const gone = [...this.eps.values()].filter(e => e.podcastId === id).map(e => e.id)
    gone.forEach(g => this.eps.delete(g))
    await D.deleteMany('episodes', gone)
    await this.setQueue(this.q.filter(x => !gone.includes(x)))
    this.changed()
  }

  async refreshAll(): Promise<number> {
    if (this.refreshing) return 0
    this.refreshing = true
    this.changed()
    let n = 0
    for (const p of this.podcasts()) {
      try {
        const feed = parseFeed(await fetchText(p.feedURL))
        const added = await this.insert(p, feed.episodes)
        p.lastRefreshAt = Date.now()
        if (feed.artworkURL) p.artworkURL = feed.artworkURL
        await D.put('podcasts', p)
        if (p.autoQueue) for (const e of added) if (!this.q.includes(e.id)) this.q.push(e.id)
        n += added.length
      } catch { /* this show next time */ }
    }
    await D.setKV('podQueue', this.q)
    this.refreshing = false
    this.changed()
    return n
  }

  async update(id: string, patch: Partial<Episode>) {
    const e = this.eps.get(id)
    if (!e) return
    Object.assign(e, patch)
    await D.put('episodes', e)
    this.changed()
  }

  async updateShow(id: string, patch: Partial<Podcast>) {
    const p = this.shows.get(id)
    if (!p) return
    Object.assign(p, patch)
    await D.put('podcasts', p)
    this.changed()
  }

  async setPlayed(id: string, played: boolean) {
    const e = this.eps.get(id)
    if (!e) return
    const p = this.shows.get(e.podcastId)
    await this.update(id, { played, playedAt: played ? Date.now() : 0, positionMs: played ? e.positionMs : 0, archived: played && (p?.autoArchive ?? true) ? true : e.archived })
    if (played) await this.removeFromQueue(id)
  }

  async setArchived(id: string, archived: boolean) { await this.update(id, { archived }) }

  async addToQueue(id: string, next: boolean) {
    const q = this.q.filter(x => x !== id)
    if (next) q.unshift(id)
    else q.push(id)
    await this.setQueue(q)
  }

  async removeFromQueue(id: string) { if (this.q.includes(id)) await this.setQueue(this.q.filter(x => x !== id)) }

  async setQueue(ids: string[]) {
    this.q = ids
    await D.setKV('podQueue', ids)
    this.changed()
  }

  async importOPML(xml: string): Promise<{ added: number; failed: number }> {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    const urls = Array.from(doc.querySelectorAll('outline[xmlUrl]')).map(o => o.getAttribute('xmlUrl')!).filter(Boolean)
    let added = 0, failed = 0
    for (const u of urls) {
      try { await this.follow(u); added++ } catch { failed++ }
    }
    return { added, failed }
  }

  exportOPML(): string {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
    const items = this.podcasts().map(p => `    <outline type="rss" text="${esc(p.title)}" xmlUrl="${esc(p.feedURL)}"/>`).join('\n')
    return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Ember podcasts</title></head>\n  <body>\n${items}\n  </body>\n</opml>\n`
  }

  /** Used by sync: shows and episode changes from your other devices. */
  async putEpisodes(list: Episode[]) {
    list.forEach(e => this.eps.set(e.id, e))
    await D.putMany('episodes', list)
    this.changed()
  }

  async clear() {
    this.shows.clear(); this.eps.clear(); this.q = []
    this.changed()
  }
}

export const podcasts = new PodcastStore()
