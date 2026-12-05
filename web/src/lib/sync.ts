import { lsKey } from './env'
import { library } from './library'
import { podcasts } from './podcasts'
import { settings } from './settings'
import { device } from './device'
import { google, SCOPE_APPDATA } from './google'
import { player } from './player'
import { getKV, setKV } from './db'
import { Observable } from './signal'
import { DriveAppDataRemote, type SyncRemote } from './drive'
import {
  Canon, SyncKeys, merge, parseState, stateToJSON, emptyState, parseLog, logToJSON, mergeLogs, sameEntries,
  type SyncEntry, type LocalItem, type LogEntry,
} from './syncmodel'
import { type Book, isExternal, isEbookOnly, isPlayable, EBOOK_SCALE, type ListenEvent } from './model'
import { ebookExt } from './scan'

// Keeps your place, notes, stats, podcasts and listening log the same as on your Fold and iPhone,
// through Google Drive's hidden Ember folder. The same items and rules as the phones.
// Sends: on pause, every 5 minutes while playing, when you leave the page. Checks: when Ember opens,
// when you come back to the tab, and every few minutes while it's open.

export interface Prompt { bookId: string; positionMs: number; deviceName: string; at: number; key: string }

interface Snapshot {
  items: Record<string, LocalItem>
  owners: Set<string>
  books: Map<string, Book>
  keyOf: Map<string, string>
  ownDays: Map<number, number>
  dbDays: Map<number, number>
}

const json = (v: string | null | undefined): any => { if (!v) return null; try { return JSON.parse(v) } catch { return null } }
const int = (v: unknown) => (typeof v === 'number' ? Math.trunc(v) : parseInt(String(v ?? 0), 10) || 0)

class SyncService extends Observable {
  running = false
  lastSyncAt = Number(localStorage.getItem(lsKey('syncLastAt')) || 0)
  error = ''
  otherDevices: string[] = []
  prompt: Prompt | null = null
  /** The demo and the checks put a stand-in for Drive here. */
  testRemote: SyncRemote | null = null
  private pending = 0
  private names: Record<string, string> = JSON.parse(localStorage.getItem(lsKey('syncNames')) || '{}')

  constructor() {
    super()
    this.publishDevices()
  }

  get isOn() { return settings.get('syncOn') }

  nameOf(id: string) { return !id || id === device.id ? device.name : this.names[id] ?? 'Other device' }

  private publishDevices() {
    this.otherDevices = [...new Set(Object.entries(this.names).filter(([k]) => k !== device.id).map(([, v]) => v))].sort()
  }

  private remote(): SyncRemote { return this.testRemote ?? new DriveAppDataRemote() }

  /** From a click: asks Google for the hidden sync folder if needed. */
  async turnOn(): Promise<boolean> {
    if (!this.testRemote && !google.has(SCOPE_APPDATA)) {
      if (!(await google.connect([SCOPE_APPDATA]))) { this.error = google.lastError; this.changed(); return false }
    }
    settings.set('syncOn', true)
    this.error = ''
    this.request('turned on', 0)
    return true
  }

  turnOff() {
    settings.set('syncOn', false)
    this.prompt = null
    this.changed()
  }

  request(_why: string, delaySec = 3) {
    if (!this.isOn) return
    clearTimeout(this.pending)
    this.pending = window.setTimeout(() => this.syncNow(), delaySec * 1000)
  }

  async syncNow(): Promise<boolean> {
    if (!this.isOn || this.running) return false
    if (!this.testRemote && !google.valid) { this.error = 'Google Drive needs reconnecting for sync.'; this.changed(); return false }
    this.running = true
    this.changed()
    try {
      const r = this.remote()
      let files: Record<string, string> = {}
      let snap: Snapshot | null = null
      for (let attempt = 0; attempt < 3; attempt++) {
        files = await r.list()
        const remoteStamp = files['state.json']
        const remoteState = parseState(remoteStamp !== undefined ? await r.read('state.json') : null)
        const shadow = parseState(await getKV<string>('syncShadow'))
        const s = this.snapshot(shadow.items)
        snap = s
        const now = Date.now()
        const frozen = new Set([...shadow.unapplied, ...this.frozenKeys(s)])
        const result = merge({
          remote: remoteState.items, shadow: shadow.items, local: s.items, ownersNow: s.owners,
          ownersBefore: new Set(shadow.owners), me: device.id, now, frozen,
        })
        const devices = { ...remoteState.devices }
        const mine = devices[device.id]
        devices[device.id] = { name: device.name, seen: now }
        const stale = !mine || mine.name !== device.name || now - mine.seen > 6 * 3_600_000
        if (result.upload || stale) {
          if (attempt < 2 && remoteStamp !== undefined) {
            if ((await r.stamp('state.json')) !== remoteStamp) continue
          }
          await r.write('state.json', stateToJSON({ items: result.merged, devices, owners: [], unapplied: [] }))
        }
        if (result.won.has('photo')) {
          const pic = localStorage.getItem(lsKey('photo'))
          if (pic?.startsWith('data:image/jpeg;base64,')) await r.write('photo.b64', pic.slice('data:image/jpeg;base64,'.length)).catch(() => {})
        }
        this.names = Object.fromEntries(Object.entries(devices).map(([k, v]) => [k, v.name]))
        localStorage.setItem(lsKey('syncNames'), JSON.stringify(this.names))
        this.publishDevices()
        const unapplied = await this.apply(result.apply, result.merged, s)
        await setKV('syncShadow', stateToJSON({ ...emptyState(), items: result.merged, owners: [...s.owners], unapplied: [...unapplied] }))
        break
      }
      if (snap) await this.syncLogs(r, snap, files)
      this.lastSyncAt = Date.now()
      localStorage.setItem(lsKey('syncLastAt'), String(this.lastSyncAt))
      this.error = ''
      return true
    } catch (e: any) {
      this.error = e?.message ?? String(e)
      return false
    } finally {
      this.running = false
      this.changed()
      library.changed()
    }
  }

  // This library as items

  private snapshot(shadow: Record<string, SyncEntry>): Snapshot {
    const s: Snapshot = { items: {}, owners: new Set(['*']), books: new Map(), keyOf: new Map(), ownDays: new Map(), dbDays: new Map() }
    for (const b of library.books().sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)) {
      if (b.source === 'demo' && !this.testRemote) continue
      const bk = SyncKeys.book(b.title, b.author, isExternal(b), isEbookOnly(b))
      if (!bk || s.books.has(bk)) continue
      s.books.set(bk, b)
      s.keyOf.set(b.id, bk)
      s.owners.add(bk)
      if (!isEbookOnly(b)) {
        s.items[`b/${bk}/pos`] = { v: Canon.obj({ p: b.positionMs, lp: b.lastPlayedAt, d: Math.floor(b.durationMs / 1000) }), o: bk, hint: b.lastPlayedAt, hinted: true }
        s.items[`b/${bk}/speed`] = { v: Canon.obj({ v: Math.round(b.speed * 100) }), o: bk }
        s.items[`b/${bk}/sound`] = { v: Canon.obj({ ce: b.customEffects, ts: b.trimSilence, vb: b.voiceBoost, si: b.skipIntroSec, so: b.skipOutroSec }), o: bk }
      }
      s.items[`b/${bk}/status`] = { v: Canon.obj({ s: b.status, f: b.finishedAt }), o: bk }
      s.items[`b/${bk}/rating`] = { v: Canon.obj({ v: b.rating }), o: bk }
      // Where you are in the book's ebook (the place in the text, its file type, how far through).
      if ((b.lastReadAt ?? 0) > 0) {
        s.items[`b/${bk}/read`] = {
          v: Canon.obj({ c: b.readCfi ?? '', f: Math.round((b.readFraction ?? 0) * 10_000), lr: b.lastReadAt ?? 0, x: extOfRef(b.ebook) }),
          o: bk, hint: b.lastReadAt ?? 0, hinted: true,
        }
      }
    }
    for (const n of library.allNotes()) {
      const bk = s.keyOf.get(n.bookId)
      if (bk) s.items[`note/${n.createdAt}`] = { v: Canon.obj({ b: bk, k: n.kind, c: n.cfi, t: n.text, co: n.color, n: n.note, ch: n.chapter, f: Math.round(n.fraction * 10_000) }), o: bk }
    }
    for (const m of library.allBookmarks()) {
      const bk = s.keyOf.get(m.bookId)
      if (bk) s.items[`mark/${m.createdAt}`] = { v: Canon.obj({ b: bk, p: m.positionMs, n: m.note, c: m.chapterTitle }), o: bk }
    }
    for (const k of library.clips()) {
      if (k.mediaId.startsWith('episode:')) {
        const ep = podcasts.episode(k.mediaId.slice(8))
        const show = ep && podcasts.podcast(ep.podcastId)
        if (!ep || !show) continue
        s.items[`clip/${k.createdAt}`] = {
          v: Canon.obj({ f: show.feedURL, g: ep.guid, ti: k.title, su: k.subtitle, s: k.startMs, e: k.endMs, n: k.note, c: k.chapterTitle }),
          o: SyncKeys.show(show.feedURL),
        }
      } else {
        const bk = s.keyOf.get(k.mediaId)
        if (bk) s.items[`clip/${k.createdAt}`] = { v: Canon.obj({ b: bk, ti: k.title, su: k.subtitle, s: k.startMs, e: k.endMs, n: k.note, c: k.chapterTitle }), o: bk }
      }
    }
    const shows = podcasts.podcasts()
    for (const p of shows) {
      s.owners.add(SyncKeys.show(p.feedURL))
      s.items[`show/${p.feedURL}`] = {
        v: Canon.obj({
          ad: p.autoDownload, nt: p.notify, sp: Math.round(p.speed * 100), aq: p.autoQueue, aa: p.autoArchive, si: p.skipIntroSec,
          so: p.skipOutroSec, ce: p.customEffects, ts: p.trimSilence, vb: p.voiceBoost,
        }),
        o: '*',
      }
    }
    for (const e of podcasts.withProgress()) {
      const p = podcasts.podcast(e.podcastId)
      if (!p) continue
      const ek = SyncKeys.episode(p.feedURL, e.guid)
      const owner = SyncKeys.show(p.feedURL)
      s.items[`ep/${ek}`] = { v: Canon.obj({ f: p.feedURL, g: e.guid, p: e.positionMs, pl: e.played, pa: e.playedAt, lp: e.lastPlayedAt }), o: owner, hint: Math.max(e.lastPlayedAt, e.playedAt), hinted: true }
      s.items[`epa/${ek}`] = { v: Canon.obj({ f: p.feedURL, g: e.guid, v: e.archived }), o: owner }
    }
    s.items.podq = {
      v: Canon.obj({ v: podcasts.queue().map(id => { const e = podcasts.episode(id)!; const p = podcasts.podcast(e.podcastId); return p ? SyncKeys.episode(p.feedURL, e.guid) : '' }).filter(Boolean) }),
      o: '*',
    }
    for (const sh of library.shelves()) {
      const lower = sh.name.toLowerCase()
      s.items[`shelf/${lower}`] = { v: Canon.obj({ n: sh.name }), o: '*' }
      for (const id of sh.books) {
        const bk = s.keyOf.get(id)
        if (bk) s.items[`shelfbook/${lower}/${bk}`] = { v: Canon.obj({ s: lower, b: bk }), o: bk }
      }
    }
    s.items.upnext = { v: Canon.obj({ v: settings.get('upNext').map(id => s.keyOf.get(id)).filter((x): x is string => !!x) }), o: '*' }
    s.items.goal = { v: Canon.obj({ d: settings.get('dailyGoalMin'), y: settings.get('yearlyGoalBooks') }), o: '*' }
    s.items.name = { v: Canon.obj({ v: settings.get('profileName') }), o: '*' }
    s.items.photo = { v: Canon.obj({ at: settings.get('profilePhotoAt') }), o: '*' }

    const others = new Map<number, number>()
    for (const [k, e] of Object.entries(shadow)) {
      if (!k.startsWith('day/')) continue
      const parts = k.split('/')
      if (parts.length !== 3 || parts[2] === device.id || e.v == null) continue
      const day = parseInt(parts[1], 10)
      others.set(day, (others.get(day) ?? 0) + int(json(e.v)?.v))
    }
    for (const row of library.days()) {
      s.dbDays.set(row.day, row.ms)
      const own = Math.max(row.ms - (others.get(row.day) ?? 0), 0)
      s.ownDays.set(row.day, own)
      if (own > 0) s.items[`day/${row.day}/${device.id}`] = { v: Canon.obj({ v: own }), o: '*' }
    }
    return s
  }

  // Changes from your other devices

  private async apply(changes: Record<string, SyncEntry>, merged: Record<string, SyncEntry>, s: Snapshot): Promise<Set<string>> {
    const unapplied = new Set<string>()
    const rank = (k: string) => (k.startsWith('shelf/') ? 0 : k.startsWith('show/') ? 1 : 2)
    let queueChanged = false
    for (const key of Object.keys(changes).sort((a, b) => rank(a) - rank(b))) {
      const e = changes[key]
      const v = json(e.v)
      if (key.startsWith('b/')) await this.applyBook(key, e, v, s)
      else if (key.startsWith('mark/')) await this.applyMark(key, v, s)
      else if (key.startsWith('note/')) await this.applyNote(key, v, s)
      else if (key.startsWith('clip/')) await this.applyClip(key, v, s)
      else if (key.startsWith('shelf/')) await this.applyShelf(key.slice(6), v)
      else if (key.startsWith('shelfbook/')) await this.applyShelfBook(key, v, merged, s)
      else if (key === 'upnext' && Array.isArray(v?.v)) settings.set('upNext', v.v.map((k: string) => s.books.get(k)?.id).filter(Boolean))
      else if (key === 'goal' && v) { settings.set('dailyGoalMin', int(v.d ?? 30)); settings.set('yearlyGoalBooks', int(v.y ?? 24)) }
      else if (key === 'name' && typeof v?.v === 'string') settings.set('profileName', v.v)
      else if (key === 'photo' && v) await this.applyPhoto(int(v.at))
      else if (key.startsWith('show/')) { if (!(await this.applyShow(key.slice(5), v))) unapplied.add(key) }
      else if (key.startsWith('ep/')) await this.applyEpisode(v)
      else if (key.startsWith('epa/') && v) {
        const ep = this.episodeFor(v)
        if (ep && ep.archived !== !!v.v) await podcasts.setArchived(ep.id, !!v.v)
      } else if (key === 'podq') queueChanged = true
    }
    if (queueChanged) {
      const list: string[] = json(merged.podq?.v)?.v ?? []
      const ids = list.map(k => {
        const cut = k.lastIndexOf('|')
        const show = podcasts.byFeed(k.slice(0, cut))
        const ep = show && podcasts.episodeBy(show.id, k.slice(cut + 1))
        return ep && !ep.played ? ep.id : null
      }).filter((x): x is string => !!x)
      await podcasts.setQueue(ids)
    }
    await this.applyDays(merged, s)
    return unapplied
  }

  private async applyBook(key: string, e: SyncEntry, v: any, s: Snapshot) {
    if (!v) return
    const parts = key.split('/')
    const b = parts.length === 3 ? s.books.get(parts[1]) : undefined
    if (!b) return
    switch (parts[2]) {
      case 'pos': return isEbookOnly(b) ? undefined : this.applyPlace(key, b, v, e)
      case 'read': {
        // The place in the text only works in the same kind of file; otherwise just how far through.
        const fraction = Math.min(Math.max(int(v.f) / 10_000, 0), 1)
        const cfi = (v.x ?? '') === extOfRef(b.ebook) ? (v.c ?? '') : ''
        await library.updateBook(b.id, { readCfi: cfi, readFraction: fraction, lastReadAt: int(v.lr), ...(isEbookOnly(b) ? { positionMs: Math.round(fraction * EBOOK_SCALE) } : {}) })
        return
      }
      case 'status': return library.updateBook(b.id, { status: int(v.s), finishedAt: int(v.f) })
      case 'speed': return library.updateBook(b.id, { speed: Math.min(Math.max(int(v.v ?? 100) / 100, 0.5), 3.5) })
      case 'rating': return library.updateBook(b.id, { rating: int(v.v) })
      case 'sound': return library.updateBook(b.id, { customEffects: !!v.ce, trimSilence: !!v.ts, voiceBoost: !!v.vb, skipIntroSec: int(v.si), skipOutroSec: int(v.so) })
    }
  }

  /** Another device's place. A book you aren't listening to just moves; the one in the player asks first. */
  private async applyPlace(key: string, b: Book, v: any, e: SyncEntry) {
    const p = int(v.p), lp = int(v.lp), d = int(v.d)
    const local = Math.floor(b.durationMs / 1000)
    if (!isExternal(b) && d > 0 && local > 0 && Math.abs(d - local) > Math.max(5, local / 200)) return
    const target = b.durationMs > 0 ? Math.min(Math.max(p, 0), b.durationMs) : p
    if (player.loaded?.id === b.id) {
      if (player.isPlaying) return
      if (Math.abs(target - player.positionMs) < 15_000) return
      this.freeze(key, Date.now())
      this.prompt = { bookId: b.id, positionMs: target, deviceName: this.nameOf(e.d), at: lp, key }
      this.changed()
      return
    }
    this.unfreeze(key)
    if (this.prompt?.key === key) this.prompt = null
    await library.updateBook(b.id, { positionMs: target, lastPlayedAt: lp })
  }

  private async applyNote(key: string, v: any, s: Snapshot) {
    const created = parseInt(key.slice(5), 10)
    if (!created) return
    if (!v) { await library.deleteNote(created); return }
    const b = s.books.get(v.b)
    if (!b) return
    await library.putNote({ bookId: b.id, kind: v.k ?? 'highlight', cfi: v.c ?? '', text: v.t ?? '', color: v.co ?? '', note: v.n ?? '', chapter: v.ch ?? '', fraction: int(v.f) / 10_000, createdAt: created })
  }

  private async applyMark(key: string, v: any, s: Snapshot) {
    const created = parseInt(key.slice(5), 10)
    if (!created) return
    if (!v) { await library.deleteBookmark(created); return }
    const b = s.books.get(v.b)
    if (!b) return
    await library.putBookmark({ bookId: b.id, positionMs: int(v.p), note: v.n ?? '', chapterTitle: v.c ?? '', createdAt: created })
  }

  private async applyClip(key: string, v: any, s: Snapshot) {
    const created = parseInt(key.slice(5), 10)
    if (!created) return
    if (!v) { await library.deleteClip(created); return }
    let mediaId: string, cover: string | null = null, color: number | null = null
    if (v.f !== undefined) {
      const ep = this.episodeFor(v)
      if (!ep) return
      mediaId = 'episode:' + ep.id
      const show = podcasts.podcast(ep.podcastId)
      cover = show?.artworkURL ?? null
      color = show?.color ?? null
    } else {
      const b = s.books.get(v.b)
      if (!b) return
      mediaId = b.id
      cover = b.cover
      color = b.coverColor
    }
    await library.putClip({ mediaId, title: v.ti ?? '', subtitle: v.su ?? '', startMs: int(v.s), endMs: int(v.e), note: v.n ?? '', chapterTitle: v.c ?? '', cover, color, createdAt: created })
  }

  private async applyShelf(lower: string, v: any) {
    const shelf = library.shelves().find(x => x.name.toLowerCase() === lower)
    if (!v) { if (shelf) await library.deleteShelf(shelf.name); return }
    if (!shelf) await library.putShelf({ name: v.n || lower, createdAt: Date.now(), books: [] })
  }

  private async applyShelfBook(key: string, v: any, merged: Record<string, SyncEntry>, s: Snapshot) {
    const rest = key.slice('shelfbook/'.length)
    const cut = rest.lastIndexOf('/')
    if (cut < 0) return
    const lower = rest.slice(0, cut)
    // Book keys contain "|" but never "/", so the last "/" splits shelf from book.
    const b = s.books.get(rest.slice(cut + 1))
    if (!b) return
    let shelf = library.shelves().find(x => x.name.toLowerCase() === lower)
    if (!v) {
      if (shelf) await library.putShelf({ ...shelf, books: shelf.books.filter(x => x !== b.id) })
      return
    }
    if (!shelf) shelf = { name: json(merged[`shelf/${lower}`]?.v)?.n || lower, createdAt: Date.now(), books: [] }
    if (!shelf.books.includes(b.id)) await library.putShelf({ ...shelf, books: [...shelf.books, b.id] })
  }

  private async applyPhoto(at: number) {
    if (at <= 0) { localStorage.removeItem(lsKey('photo')); settings.set('profilePhotoAt', 0); return }
    try {
      const text = await this.remote().read('photo.b64')
      if (!text) return
      localStorage.setItem(lsKey('photo'), 'data:image/jpeg;base64,' + text)
      settings.set('profilePhotoAt', at)
    } catch { /* next time */ }
  }

  private async applyShow(feed: string, v: any): Promise<boolean> {
    const have = podcasts.byFeed(feed)
    if (!v) { if (have) await podcasts.unfollow(have.id); return true }
    let id = have?.id
    if (!id) {
      try { id = await podcasts.follow(feed) } catch { return false }
    }
    await podcasts.updateShow(id, {
      autoDownload: !!v.ad, notify: v.nt ?? true, speed: Math.min(Math.max(int(v.sp ?? 100) / 100, 0.5), 3.5), autoQueue: !!v.aq,
      autoArchive: v.aa ?? true, skipIntroSec: int(v.si), skipOutroSec: int(v.so), customEffects: !!v.ce, trimSilence: !!v.ts, voiceBoost: !!v.vb,
    })
    return true
  }

  private episodeFor(v: any) {
    const show = typeof v?.f === 'string' ? podcasts.byFeed(v.f) : undefined
    return show && typeof v.g === 'string' ? podcasts.episodeBy(show.id, v.g) : undefined
  }

  private async applyEpisode(v: any) {
    const ep = this.episodeFor(v)
    if (!ep || player.loaded?.id === 'episode:' + ep.id) return
    await podcasts.update(ep.id, { positionMs: int(v.p), played: !!v.pl, playedAt: int(v.pa), lastPlayedAt: int(v.lp) })
    if (v.pl) await podcasts.removeFromQueue(ep.id)
  }

  private async applyDays(merged: Record<string, SyncEntry>, s: Snapshot) {
    const others = new Map<number, number>()
    for (const [k, e] of Object.entries(merged)) {
      if (!k.startsWith('day/')) continue
      const parts = k.split('/')
      if (parts.length !== 3 || parts[2] === device.id || e.v == null) continue
      const day = parseInt(parts[1], 10)
      others.set(day, (others.get(day) ?? 0) + int(json(e.v)?.v))
    }
    for (const day of new Set([...others.keys(), ...s.ownDays.keys()])) {
      const total = (s.ownDays.get(day) ?? 0) + (others.get(day) ?? 0)
      if (total !== (s.dbDays.get(day) ?? 0)) await library.setDay(day, total)
    }
  }

  // "Continue from your Fold?"

  private get frozenMap(): Record<string, number> { return JSON.parse(localStorage.getItem(lsKey('syncFrozen')) || '{}') }
  private set frozenMap(m: Record<string, number>) { localStorage.setItem(lsKey('syncFrozen'), JSON.stringify(m)) }
  private freeze(key: string, since: number) { const m = this.frozenMap; if (m[key] === undefined) { m[key] = since; this.frozenMap = m } }
  private unfreeze(key: string) { const m = this.frozenMap; delete m[key]; this.frozenMap = m }

  private frozenKeys(s: Snapshot): Set<string> {
    const out = new Set<string>()
    for (const [k, since] of Object.entries(this.frozenMap)) {
      if ((s.items[k]?.hint ?? 0) > since) {
        this.unfreeze(k)
        if (this.prompt?.key === k) this.prompt = null
      } else out.add(k)
    }
    return out
  }

  /** "Go there" or "Stay here" (staying makes this device's place the newest, so it goes out). */
  async answer(go: boolean) {
    const p = this.prompt
    if (!p) return
    this.prompt = null
    this.unfreeze(p.key)
    if (go) {
      if (player.loaded?.id === p.bookId) await player.seek(p.positionMs)
      else await library.setProgress(p.bookId, p.positionMs)
    } else await library.updateBook(p.bookId, { lastPlayedAt: Date.now() })
    this.changed()
    this.request('answered', 2)
  }

  // Listening logs

  private async syncLogs(r: SyncRemote, s: Snapshot, files: Record<string, string>) {
    const index: Record<string, { sig: string; mod: string; cl: number }> = (await getKV('syncLogIndex')) ?? {}
    const now = Date.now()
    const sigOf = (id: string) => {
      const all = library.listenLog(id)
      return `${all.length}:${Math.max(0, ...all.map(e => e.at))}:${all.length ? all[0].uid : ''}`
    }
    for (const [bk, b] of s.books) {
      if (!isPlayable(b)) continue
      const name = await SyncKeys.logFile(bk)
      const sig = sigOf(b.id)
      const rec = index[bk]
      const remoteMod = files[name]
      if (rec && rec.sig === sig && rec.mod === (remoteMod ?? '')) continue
      if (!rec && sig.startsWith('0:') && remoteMod === undefined) continue
      let localCleared = rec?.cl ?? 0
      if (rec && !rec.sig.startsWith('0:') && sig.startsWith('0:')) localCleared = now
      const remoteFile = remoteMod !== undefined ? parseLog(await r.read(name)) : null
      const rows = library.listenLog(b.id)
      const localEntries: LogEntry[] = rows.map(e => ({ u: e.uid, d: e.device, at: e.at, k: e.kind, p: e.positionMs, to: e.toMs, s: Math.round(e.speed * 100), r: e.reason }))
      const { entries: mergedList, cleared } = mergeLogs(remoteFile?.entries ?? [], remoteFile?.cleared ?? 0, localEntries, localCleared)
      const keep = new Set(mergedList.map(m => m.u))
      const drop = rows.filter(e => !keep.has(e.uid)).map(e => e.uid)
      if (drop.length) await library.deleteEvents(drop)
      const byUid = new Map(rows.map(e => [e.uid, e]))
      const put: ListenEvent[] = []
      for (const m of mergedList) {
        const row = byUid.get(m.u)
        if (row) {
          if (row.at !== m.at || row.toMs !== m.to) put.push({ ...row, at: m.at, toMs: m.to })
        } else put.push({ uid: m.u, device: m.d, bookId: b.id, at: m.at, kind: m.k, positionMs: m.p, toMs: m.to, speed: m.s / 100, reason: m.r })
      }
      if (put.length) await library.putEvents(put)
      let mod: string | undefined = remoteMod
      const same = !!remoteFile && remoteFile.cleared === cleared && sameEntries(remoteFile.entries, mergedList)
      if (!same && !(remoteFile === null && mergedList.length === 0 && cleared === 0)) {
        mod = (await r.write(name, logToJSON({ bookKey: bk, cleared, entries: mergedList }))) ?? undefined
      }
      index[bk] = { sig: sigOf(b.id), mod: mod ?? '', cl: cleared }
    }
    await setKV('syncLogIndex', index)
  }
}

export const sync = new SyncService()

/** The ebook's file type ("epub", "mobi"…), so a place in the text only moves between the same kind of file. */
function extOfRef(ref: string | null | undefined): string {
  if (!ref) return ''
  return ebookExt(ref.slice(ref.lastIndexOf('/') + 1))
}
