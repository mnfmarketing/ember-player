import { library } from '../lib/library'
import { settings } from '../lib/settings'
import { podcasts } from '../lib/podcasts'
import { SyncKeys } from '../lib/syncmodel'
import { isExternal } from '../lib/model'
import { toast } from './kit'

// A backup of what you've done (not the audio): places, ratings, bookmarks, clips, shelves, stats,
// podcasts and settings. Books are matched by title and author when restoring, like sync.

export function exportBackup() {
  const keyOf = new Map(library.books().map(b => [b.id, SyncKeys.book(b.title, b.author, isExternal(b))]))
  const data = {
    app: 'Ember', kind: 'web-backup', version: 1, at: Date.now(),
    settings: { ...settings.all(), googleClientId: undefined, upNext: settings.get('upNext').map(id => keyOf.get(id)).filter(Boolean) },
    books: library.books().map(b => ({
      key: keyOf.get(b.id), title: b.title, author: b.author, narrator: b.narrator, series: b.series, seriesIndex: b.seriesIndex,
      positionMs: b.positionMs, status: b.status, rating: b.rating, speed: b.speed, lastPlayedAt: b.lastPlayedAt, finishedAt: b.finishedAt,
      external: isExternal(b) ? { app: b.externalApp, link: b.externalLink, positionMs: b.positionMs } : undefined,
    })),
    bookmarks: library.allBookmarks().map(m => ({ ...m, book: keyOf.get(m.bookId) })),
    clips: library.clips().filter(c => !c.mediaId.startsWith('episode:')).map(c => ({ ...c, book: keyOf.get(c.mediaId), cover: null })),
    shelves: library.shelves().map(s => ({ name: s.name, books: s.books.map(id => keyOf.get(id)).filter(Boolean) })),
    days: library.days(),
    podcasts: podcasts.podcasts().map(p => p.feedURL),
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }))
  a.download = `Ember backup ${new Date().toISOString().slice(0, 10)}.json`
  a.click()
}

export function importBackup() {
  const i = document.createElement('input')
  i.type = 'file'
  i.accept = '.json,application/json'
  i.onchange = async () => {
    const f = i.files?.[0]
    if (!f) return
    try {
      const d = JSON.parse(await f.text())
      if (d.app !== 'Ember' || d.kind !== 'web-backup') throw new Error('That isn’t an Ember for the web backup.')
      const byKey = new Map(library.books().map(b => [SyncKeys.book(b.title, b.author, isExternal(b)), b]))
      let n = 0
      for (const r of d.books ?? []) {
        const b = byKey.get(r.key)
        if (!b) continue
        await library.updateBook(b.id, { positionMs: r.positionMs, status: r.status, rating: r.rating, speed: r.speed, lastPlayedAt: r.lastPlayedAt, finishedAt: r.finishedAt })
        n++
      }
      for (const m of d.bookmarks ?? []) { const b = byKey.get(m.book); if (b) await library.putBookmark({ bookId: b.id, positionMs: m.positionMs, note: m.note, chapterTitle: m.chapterTitle, createdAt: m.createdAt }) }
      for (const c of d.clips ?? []) { const b = byKey.get(c.book); if (b) await library.putClip({ ...c, mediaId: b.id, cover: b.cover, color: b.coverColor, book: undefined } as any) }
      for (const s of d.shelves ?? []) await library.putShelf({ name: s.name, createdAt: Date.now(), books: s.books.map((k: string) => byKey.get(k)?.id).filter(Boolean) })
      for (const row of d.days ?? []) await library.setDay(row.day, row.ms)
      const { googleClientId: _g, upNext, ...rest } = d.settings ?? {}
      settings.replace({ ...rest, upNext: (upNext ?? []).map((k: string) => byKey.get(k)?.id).filter(Boolean) })
      library.changed()
      toast(`Restored ${n} ${n === 1 ? 'book' : 'books'} and your notes`)
    } catch (e: any) {
      toast(e?.message ?? 'That backup couldn’t be read.')
    }
  }
  i.click()
}
