import { lsKey } from './env'
import { library } from './library'
import { settings } from './settings'
import { Observable } from './signal'
import { SoundGraph, presetGains } from './sound'
import { fileKey, saveDriveFile, isSaved } from './drive'
import { fileAt } from './localfs'
import { google } from './google'
import { coverURLSync } from './db'
import { podcasts } from './podcasts'
import { device } from './device'
import { Fmt, shortTitle } from './names'
import {
  type Chapter, type ListenEvent, type Book, LOG_PLAY, LOG_PAUSE, LOG_SKIP, LOG_JUMP, REASON_NONE, REASON_SLEEP,
  REASON_FINISHED, REASON_UNPLUGGED, STATUS_FINISHED, isExternal, isPlayable, isEbookOnly } from './model'

// Plays books (one or many files on one timeline) and podcast episodes. Saves your place, keeps the
// listening log and stats, and answers the keyboard's media keys and the system's media controls.

export interface Loaded {
  id: string
  isEpisode: boolean
  title: string
  subtitle: string
  cover: string | null
  color: number | null
  refs: string[]
  durations: number[]
  offsets: number[]
  chapters: Chapter[]
  durationMs: number
}

export interface Jump { bookId: string; fromMs: number; toMs: number; at: number }

export type SleepMode = { kind: 'off' } | { kind: 'minutes'; minutes: number } | { kind: 'chapter' }

export class SleepTimer {
  mode: SleepMode = { kind: 'off' }
  endsAt = 0
  stopAtMs = -1
  awakeMs = -1
  expiredAt = 0
  cancelledAt = 0
  onExpire: (() => void) | null = null

  get isOn() { return this.mode.kind !== 'off' }

  get remainingSeconds(): number | null {
    return this.endsAt ? Math.max(Math.round((this.endsAt - Date.now()) / 1000), 0) : null
  }

  get shortLabel(): string | null {
    if (this.mode.kind === 'off') return null
    if (this.mode.kind === 'chapter') return 'Ch.'
    const s = this.remainingSeconds
    if (s === null) return null
    return s >= 60 ? `${Math.ceil(s / 60)}m` : `${s}s`
  }

  start(minutes: number, positionMs: number) {
    this.mode = { kind: 'minutes', minutes }
    this.endsAt = Date.now() + minutes * 60_000
    this.awakeMs = positionMs
    this.expiredAt = 0
  }

  startEndOfChapter(positionMs: number, chapterEnd: number) {
    this.mode = { kind: 'chapter' }
    this.endsAt = 0
    this.stopAtMs = chapterEnd
    this.awakeMs = positionMs
    this.expiredAt = 0
  }

  /** "Keep listening": the same timer again from now. */
  extend(positionMs: number) {
    if (this.mode.kind === 'minutes') this.start(this.mode.minutes, positionMs)
  }

  cancel() { this.reset(); this.cancelledAt = Date.now() }
  private reset() { this.mode = { kind: 'off' }; this.endsAt = 0; this.stopAtMs = -1 }

  secondsLeft(positionMs: number, speed: number): number | null {
    if (this.mode.kind === 'minutes') return (this.endsAt - Date.now()) / 1000
    if (this.mode.kind === 'chapter') return this.stopAtMs > 0 ? (this.stopAtMs - positionMs) / 1000 / Math.max(speed, 0.1) : null
    return null
  }

  tick(positionMs: number) {
    if (this.mode.kind === 'minutes' && this.endsAt && Date.now() >= this.endsAt) this.expire()
    else if (this.mode.kind === 'chapter' && this.stopAtMs > 0 && positionMs >= this.stopAtMs - 400) this.expire()
  }

  private expire() { this.reset(); this.expiredAt = Date.now(); this.onExpire?.() }
}

/** How far smart rewind goes back after a pause of `gap`, given your setting. */
export function rewindFor(gapMs: number, baseMs: number): number {
  if (baseMs <= 0 || gapMs < 10_000) return 0
  if (gapMs < 5 * 60_000) return Math.max(1_000, baseMs / 2)
  if (gapMs < 3_600_000) return baseMs
  if (gapMs < 8 * 3_600_000) return baseMs * 2
  return baseMs * 3
}

class Player extends Observable {
  loaded: Loaded | null = null
  isPlaying = false
  positionMs = 0
  speed = 1
  buffering = false
  lastJump: Jump | null = null
  notice: string | null = null
  /** A book played to its end (the finished sheet). */
  finished: string | null = null
  /** Drive's sign-in pass ran out while playing. */
  needsDrive = false
  error: string | null = null
  /** Saving the playing Drive book in the browser: 0–1, or -1 when not. */
  saving = -1

  readonly sleep = new SleepTimer()
  readonly el: HTMLAudioElement
  readonly sound: SoundGraph
  onSyncWorthy: ((why: string) => void) | null = null

  private index = 0
  private ticks = 0
  private lastTick = 0
  private listenAccumMs = 0
  private quietSeek = false
  private rangeEnd: number | null = null
  private hurrying = false
  private softFinishedId: string | null = null
  private nextFetched = new Set<string>()
  private blobURL: string | null = null
  private loadToken = 0
  private noticeTimer = 0

  constructor() {
    super()
    this.el = new Audio()
    this.el.preload = 'auto'
    ;(this.el as any).preservesPitch = true
    this.sound = new SoundGraph(this.el)
    this.el.addEventListener('ended', () => this.fileEnded())
    this.el.addEventListener('waiting', () => { this.buffering = true; this.changed() })
    this.el.addEventListener('playing', () => { this.buffering = false; this.changed() })
    this.el.addEventListener('error', () => this.mediaError())
    // The browser paused us (another tab, headphones out on some systems).
    this.el.addEventListener('pause', () => {
      if (this.isPlaying && !this.el.ended && !this.switching) this.pause(REASON_UNPLUGGED, -1, true)
    })
    this.sleep.onExpire = () => this.sleepExpired()
    setInterval(() => this.tick(), 500)
    setInterval(() => this.trimCheck(), 100)
    window.addEventListener('pagehide', () => this.saveProgress())
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.saveProgress() })
    settings.hooks.push(k => {
      if (['eqOn', 'eqPreset', 'eqCustom', 'trimSilence', 'voiceBoost', 'levelLoudness'].includes(k)) this.soundChanged()
      if (k === 'skipBackSec' || k === 'skipForwardSec') this.setUpMediaSession()
    })
    navigator.serviceWorker?.addEventListener('message', e => {
      if (e.data?.type === 'drive-auth' && this.loaded && this.refIsDrive()) this.driveExpired()
    })
    this.setUpMediaSession()
  }

  private switching = false

  // Loading

  async playBook(id: string, play = true) {
    if (this.softFinishedId === id && this.loaded?.id !== id) this.softFinishedId = null
    if (this.loaded?.id === id) { if (play) this.resume(); return }
    const b = library.book(id)
    // A book that's only an ebook opens in the reader.
    if (b && isEbookOnly(b)) { location.hash = `#/read/${encodeURIComponent(id)}`; return }
    if (!b || isExternal(b)) return
    const tracks = library.tracks(id)
    if (!tracks.length) return
    this.saveProgress()
    const offsets: number[] = []
    let acc = 0
    for (const t of tracks) { offsets.push(acc); acc += t.durationMs }
    const restart = b.status === STATUS_FINISHED || (b.durationMs > 0 && b.positionMs >= b.durationMs - 1000)
    let start = restart ? 0 : b.positionMs
    const intro = b.skipIntroSec * 1000
    if (start === 0 && intro > 0 && (tracks[0].durationMs === 0 || tracks[0].durationMs >= intro + 10_000)) start = intro
    this.loaded = {
      id, isEpisode: false, title: shortTitle(b.title), subtitle: b.author, cover: b.cover, color: b.coverColor,
      refs: tracks.map(t => t.ref), durations: tracks.map(t => t.durationMs), offsets, chapters: library.chapters(id), durationMs: acc,
    }
    this.speed = b.speed || 1
    settings.set('lastBookId', id)
    settings.set('upNext', settings.get('upNext').filter(x => x !== id))
    if (restart) await library.setProgress(id, 0)
    this.error = null
    this.needsDrive = false
    this.positionMs = start
    this.changed()
    const ok = await this.load(start)
    if (ok && play) this.resume()
    this.updateNowPlaying()
    this.keepDriveFiles()
  }

  async playEpisode(epId: string, play = true) {
    const key = 'episode:' + epId
    if (this.loaded?.id === key) { if (play) this.resume(); return }
    const ep = podcasts.episode(epId)
    if (!ep) return
    this.saveProgress()
    const show = podcasts.podcast(ep.podcastId)
    this.loaded = {
      id: key, isEpisode: true, title: ep.title, subtitle: show?.title ?? '', cover: show?.artworkURL ?? null, color: show?.color ?? null,
      refs: [`url:${ep.audioURL}`], durations: [ep.durationMs], offsets: [0], chapters: [], durationMs: ep.durationMs,
    }
    this.speed = show?.speed ?? settings.get('podcastSpeedDefault')
    settings.set('lastBookId', key)
    this.positionMs = ep.played ? 0 : ep.positionMs
    this.error = null
    this.changed()
    const ok = await this.load(this.positionMs)
    if (ok && play) this.resume()
    this.updateNowPlaying()
  }

  /** Opens the last book or episode (paused) when Ember starts. */
  async restoreLast() {
    const id = settings.get('lastBookId')
    if (this.loaded || !id) return
    if (id.startsWith('episode:')) await this.playEpisode(id.slice(8), false)
    else await this.playBook(id, false)
  }

  /** Clears the player (the book was removed). */
  unload() {
    this.el.pause()
    this.el.removeAttribute('src')
    this.loaded = null
    this.isPlaying = false
    this.changed()
    this.updateNowPlaying()
  }

  private async urlFor(ref: string): Promise<string | null> {
    if (this.blobURL) { URL.revokeObjectURL(this.blobURL); this.blobURL = null }
    if (ref.startsWith('drive:') || ref.startsWith('file:')) return fileKey(ref)
    if (ref.startsWith('url:')) return ref.slice(4)
    if (ref.startsWith('demo:')) return new URL(`./demo/${ref.slice(5)}`, location.href).href
    if (ref.startsWith('local:')) {
      const rest = ref.slice(6)
      const slash = rest.indexOf('/')
      const f = await fileAt(rest.slice(0, slash), rest.slice(slash + 1))
      if (!f) return null
      this.blobURL = URL.createObjectURL(f)
      return this.blobURL
    }
    return null
  }

  private refIsDrive() { return !!this.loaded && this.loaded.refs[this.index]?.startsWith('drive:') }

  private async load(global: number): Promise<boolean> {
    const l = this.loaded
    if (!l) return false
    let idx = 0
    l.offsets.forEach((o, i) => { if (o <= global) idx = i })
    this.index = idx
    const token = ++this.loadToken
    const ref = l.refs[idx]
    if (ref.startsWith('drive:') && !google.valid && !(await isSaved(`drive:${ref.slice(6).split('/')[0]}`))) {
      this.needsDrive = true
      this.changed()
    }
    const url = await this.urlFor(ref)
    if (token !== this.loadToken) return false
    if (!url) {
      this.error = ref.startsWith('local:')
        ? 'Ember needs your OK to read this book’s folder again.'
        : 'Ember can’t find this book’s files. Its folder may have moved.'
      this.changed()
      return false
    }
    this.switching = true
    this.el.src = url
    this.el.playbackRate = this.speed
    this.hurrying = false
    this.soundChanged()
    const inTrack = Math.max(global - l.offsets[idx], 0)
    await new Promise<void>(resolve => {
      const done = () => { this.el.removeEventListener('loadedmetadata', done); this.el.removeEventListener('error', done); resolve() }
      this.el.addEventListener('loadedmetadata', done)
      this.el.addEventListener('error', done)
      setTimeout(done, 15_000)
    })
    this.switching = false
    if (token !== this.loadToken) return false
    // A file Ember didn't know the length of: now it does.
    if (l.durations[idx] === 0 && isFinite(this.el.duration)) this.learnDuration(idx, Math.round(this.el.duration * 1000))
    this.quietSeek = true
    try { this.el.currentTime = inTrack / 1000 } catch { /* not seekable yet */ }
    this.positionMs = global
    return !this.el.error
  }

  private learnDuration(idx: number, ms: number) {
    const l = this.loaded
    if (!l || ms <= 0) return
    l.durations[idx] = ms
    let acc = 0
    l.offsets = l.durations.map(d => { const o = acc; acc += d; return o })
    l.durationMs = acc
    if (l.isEpisode) {
      const ep = podcasts.episode(l.id.slice(8))
      if (ep && !ep.durationMs) podcasts.update(ep.id, { durationMs: ms })
    }
  }

  private mediaError() {
    if (!this.loaded || this.switching) return
    if (this.refIsDrive() && !google.valid) return this.driveExpired()
    const code = this.el.error?.code
    this.error = code === 4 ? 'This browser can’t play this file’s format.' : 'The book stopped loading. Check your connection.'
    if (this.isPlaying) this.pause(REASON_NONE, -1, true)
    this.changed()
  }

  private driveExpired() {
    this.needsDrive = true
    if (this.isPlaying) this.pause(REASON_NONE, -1, true)
    this.changed()
  }

  /** After reconnecting Drive: carry on where it stopped. */
  async afterReconnect() {
    this.needsDrive = false
    this.error = null
    await this.load(this.positionMs)
    this.changed()
  }

  // Controls

  resume() {
    const l = this.loaded
    if (!l) return
    if (this.needsDrive && this.refIsDrive() && !google.valid) {
      google.renewFromClick().then(ok => { if (ok) this.afterReconnect().then(() => this.resume()) })
      return
    }
    // A pass that's about to run out is renewed while you're here to click.
    if (this.refIsDrive() && google.known && !google.valid) google.renewFromClick()
    this.smartRewind()
    this.sound.resume()
    this.el.volume = 1
    this.hurrying = false
    this.el.playbackRate = this.speed
    this.el.play().catch(e => {
      if (e?.name === 'NotAllowedError') this.flash('Press play to start listening')
    })
    this.isPlaying = true
    this.bedtime()
    this.onSyncWorthy?.('play')
    this.lastTick = Date.now()
    this.log('play', this.positionMs)
    localStorage.removeItem(lsKey('pausedAt'))
    this.changed()
    this.updateNowPlaying()
  }

  pause(reason = REASON_NONE, awakeMs = -1, already = false) {
    if (!this.isPlaying) return
    this.captureListening()
    this.flushListening()
    if (!already) this.el.pause()
    this.isPlaying = false
    localStorage.setItem(lsKey('pausedAt'), String(Date.now()))
    this.log('pause', this.positionMs, reason, awakeMs)
    this.saveProgress()
    this.onSyncWorthy?.('pause')
    this.changed()
    this.updateNowPlaying()
  }

  toggle() { this.rangeEnd = null; this.isPlaying ? this.pause() : this.resume() }

  skip(seconds: number) { this.seek(this.positionMs + seconds * 1000) }

  async seek(global: number, logged = true) {
    const l = this.loaded
    if (!l) return
    const target = l.durationMs > 0 ? Math.min(Math.max(global, 0), Math.max(l.durationMs - 500, 0)) : Math.max(global, 0)
    const from = this.positionMs
    let idx = 0
    l.offsets.forEach((o, i) => { if (o <= target) idx = i })
    this.positionMs = target
    if (logged) this.moved(from, target)
    this.changed()
    if (idx !== this.index) {
      const was = this.isPlaying
      await this.load(target)
      if (was) this.el.play().catch(() => {})
    } else {
      this.quietSeek = !logged
      try { this.el.currentTime = (target - l.offsets[idx]) / 1000 } catch { /* not ready */ }
    }
    this.saveProgress()
    this.updateNowPlaying()
  }

  setSpeed(s: number) {
    this.speed = Math.min(Math.max(Math.round(s * 100) / 100, 0.5), 3.5)
    this.hurrying = false
    this.el.playbackRate = this.speed
    const l = this.loaded
    if (l) {
      if (l.isEpisode) {
        const ep = podcasts.episode(l.id.slice(8))
        if (ep) podcasts.updateShow(ep.podcastId, { speed: this.speed })
      } else library.updateBook(l.id, { speed: this.speed })
    }
    this.changed()
    this.updateNowPlaying()
  }

  get chapterIndex(): number {
    const l = this.loaded
    if (!l || !l.chapters.length) return 0
    let i = 0
    l.chapters.forEach((c, k) => { if (c.startMs <= this.positionMs) i = k })
    return i
  }

  get chapter(): Chapter | null { return this.loaded?.chapters[this.chapterIndex] ?? null }
  get chapterStart() { return this.chapter?.startMs ?? 0 }
  get chapterEnd() {
    const c = this.chapter
    return c && c.endMs > c.startMs ? c.endMs : this.loaded?.durationMs ?? 0
  }

  nextChapter() {
    const l = this.loaded
    if (!l || this.chapterIndex + 1 >= l.chapters.length) return
    this.seek(l.chapters[this.chapterIndex + 1].startMs)
  }

  previousChapter() {
    const l = this.loaded
    if (!l || !l.chapters.length) { this.seek(0); return }
    const i = this.chapterIndex
    if (this.positionMs - l.chapters[i].startMs > 3000 || i === 0) this.seek(l.chapters[i].startMs)
    else this.seek(l.chapters[i - 1].startMs)
  }

  goToChapter(i: number) {
    const c = this.loaded?.chapters[i]
    if (c) this.seek(c.startMs)
  }

  /** Plays a stretch (a clip) and stops at its end. */
  async playRange(mediaId: string, startMs: number, endMs: number) {
    if (this.loaded?.id !== mediaId) {
      if (mediaId.startsWith('episode:')) await this.playEpisode(mediaId.slice(8), false)
      else await this.playBook(mediaId, false)
    }
    if (this.loaded?.id !== mediaId) return
    await this.seek(startMs)
    this.rangeEnd = endMs
    this.resume()
  }

  /** The clip you'd get now: the last stretch you heard. */
  clipRange(seconds: number): [number, number] {
    const end = this.positionMs
    return [Math.max(end - seconds * 1000, 0), end]
  }

  reloadChapters() {
    const l = this.loaded
    if (!l || l.isEpisode) return
    l.chapters = library.chapters(l.id)
    this.changed()
    this.updateNowPlaying()
  }

  /** The book's title or cover changed. */
  reloadInfo() {
    const l = this.loaded
    if (!l || l.isEpisode) return
    const b = library.book(l.id)
    if (!b) return
    l.title = shortTitle(b.title)
    l.subtitle = b.author
    l.cover = b.cover
    l.color = b.coverColor
    this.changed()
    this.updateNowPlaying()
  }

  async bookmarkHere(note = '') {
    const l = this.loaded
    if (!l || l.isEpisode) return null
    const m = await library.addBookmark(l.id, this.positionMs, this.chapter?.title ?? '', note)
    this.flash(`Bookmarked at ${Fmt.clock(this.positionMs)}`)
    this.onSyncWorthy?.('bookmark')
    return m
  }

  flash(msg: string) {
    this.notice = msg
    this.changed()
    clearTimeout(this.noticeTimer)
    this.noticeTimer = window.setTimeout(() => { this.notice = null; this.changed() }, 3500)
  }

  // Time passing

  private tick() {
    const l = this.loaded
    if (!l) return
    if (!this.switching && !isNaN(this.el.currentTime)) {
      const p = l.offsets[this.index] + Math.round(this.el.currentTime * 1000)
      if (Math.abs(p - this.positionMs) > 50 || this.isPlaying) this.positionMs = p
    }
    if (!this.isPlaying) return
    this.captureListening()
    this.ticks++
    if (this.ticks % 10 === 0) this.saveProgress()
    if (this.ticks % 600 === 0) this.onSyncWorthy?.('playing')
    if (this.listenAccumMs >= 15_000) this.flushListening()
    if (this.ticks % 4 === 0) this.updatePosition()
    this.sleep.tick(this.positionMs)
    if (this.rangeEnd !== null && this.positionMs >= this.rangeEnd) { this.rangeEnd = null; this.pause() }
    this.fade()
    this.outroWatch()
    this.changed()
  }

  /** The sound in force: a book's or show's own, or yours. */
  soundChanged() {
    let trim = settings.get('trimSilence'), boost = settings.get('voiceBoost')
    const l = this.loaded
    if (l) {
      if (l.isEpisode) {
        const ep = podcasts.episode(l.id.slice(8))
        const show = ep && podcasts.podcast(ep.podcastId)
        if (show?.customEffects) { trim = show.trimSilence; boost = show.voiceBoost }
      } else {
        const b = library.book(l.id)
        if (b?.customEffects) { trim = b.trimSilence; boost = b.voiceBoost }
      }
    }
    // Episodes from other sites can't go through the browser's audio tools (the sound would cut out).
    const external = !!l?.refs[this.index]?.startsWith('url:')
    const st = {
      eq: settings.get('eqOn') && !external, gains: presetGains(settings.get('eqPreset'), settings.get('eqCustom')),
      boost: boost && !external, trim: trim && !external, level: settings.get('levelLoudness') && !external,
    }
    if (external && this.sound.attached) this.el.crossOrigin = 'anonymous'
    this.sound.set(st)
    if (!trim && this.hurrying) { this.hurrying = false; this.el.playbackRate = this.speed }
  }

  private trimCheck() {
    if (!this.isPlaying || !this.sound.state.trim) return
    const quiet = this.sound.silent
    if (quiet !== this.hurrying) {
      this.hurrying = quiet
      this.el.playbackRate = quiet ? Math.min(this.speed * 2.5, 4) : this.speed
    }
    if (this.hurrying) {
      const fast = Math.min(this.speed * 2.5, 4)
      const saved = 0.1 * (fast / this.speed - 1) * 1000
      localStorage.setItem(lsKey('trimSavedMs'), String(Number(localStorage.getItem(lsKey('trimSavedMs')) || 0) + saved))
    }
  }

  private fade() {
    let vol = 1
    const left = this.sleep.secondsLeft(this.positionMs, this.speed)
    if (settings.get('sleepFade') && left !== null && left < 10) vol = Math.min(Math.max(left, 0) / 10, 1)
    if (this.el.volume !== vol) this.el.volume = vol
  }

  private bedtime() {
    if (!settings.isBedtime() || this.sleep.isOn || !this.loaded) return
    if (this.sleep.cancelledAt && Date.now() - this.sleep.cancelledAt < 2 * 3_600_000) return
    const m = settings.get('bedtimeTimerMin')
    this.sleep.start(m, this.positionMs)
    this.flash(`Bedtime: sleep timer set for ${m} min`)
  }

  private captureListening() {
    const now = Date.now()
    if (this.lastTick && this.isPlaying) {
      const ms = now - this.lastTick
      if (ms > 0 && ms < 5_000) this.listenAccumMs += ms
    }
    this.lastTick = now
  }

  private flushListening() {
    const ms = this.listenAccumMs
    this.listenAccumMs = 0
    // Podcasts don't count toward your book stats.
    if (ms > 0 && this.loaded && !this.loaded.isEpisode) library.addListening(ms)
  }

  saveProgress() {
    const l = this.loaded
    if (!l) return
    if (l.isEpisode) {
      const ep = podcasts.episode(l.id.slice(8))
      if (ep) podcasts.update(ep.id, { positionMs: this.positionMs, lastPlayedAt: Date.now() })
      return
    }
    if (this.softFinishedId === l.id) return
    const within = settings.get('finishWithinSec') * 1000
    if (l.durationMs - this.positionMs <= 45 * 60_000 && settings.get('autoGetNext') && !this.nextFetched.has(l.id)) {
      this.nextFetched.add(l.id)
      const b = library.book(l.id)
      const next = b && nextInSeries(b)
      if (next && next.source === 'drive') this.saveBookOffline(next.id)
    }
    const b = library.book(l.id)
    if (within > 0 && l.durationMs > within * 3 && this.positionMs >= l.durationMs - within && this.isPlaying && b) {
      this.softFinishedId = l.id
      library.updateBook(l.id, { status: STATUS_FINISHED, finishedAt: Date.now(), lastPlayedAt: Date.now(), positionMs: b.durationMs })
      this.finished = b.id
      this.onSyncWorthy?.('finished')
      this.changed()
      return
    }
    library.setProgress(l.id, this.positionMs)
  }

  private outroWatch() {
    const l = this.loaded
    if (!l || l.isEpisode || this.index + 1 >= l.refs.length) return
    const b = library.book(l.id)
    if (!b || b.skipOutroSec <= 0) return
    const end = l.offsets[this.index] + l.durations[this.index]
    if (l.durations[this.index] > b.skipOutroSec * 1000 + 10_000 && this.positionMs >= end - b.skipOutroSec * 1000) this.advanceFile()
  }

  private fileEnded() {
    const l = this.loaded
    if (!l) return
    if (this.index + 1 < l.refs.length) this.advanceFile()
    else this.bookEnded()
  }

  private async advanceFile() {
    const l = this.loaded
    if (!l) return
    const i = this.index + 1
    let start = l.offsets[i]
    const b = !l.isEpisode ? library.book(l.id) : undefined
    if (b && b.skipIntroSec > 0 && l.durations[i] >= b.skipIntroSec * 1000 + 10_000) start += b.skipIntroSec * 1000
    await this.load(start)
    if (this.isPlaying) this.el.play().catch(() => {})
    this.keepDriveFiles()
  }

  private async bookEnded() {
    const l = this.loaded
    if (!l) return
    this.captureListening()
    this.flushListening()
    this.isPlaying = false
    this.log('pause', l.durationMs, REASON_FINISHED)
    if (l.isEpisode) {
      const ep = podcasts.episode(l.id.slice(8))
      if (ep) {
        await podcasts.setPlayed(ep.id, true)
        const next = podcasts.queue()[0]
        if (next) { this.loaded = null; await this.playEpisode(next) }
      }
      this.changed()
      return
    }
    const b = library.book(l.id)
    if (b) {
      if (this.softFinishedId !== b.id) {
        await library.updateBook(b.id, { status: STATUS_FINISHED, finishedAt: Date.now(), lastPlayedAt: Date.now(), positionMs: b.durationMs })
        this.finished = b.id
        this.onSyncWorthy?.('finished')
      }
      this.softFinishedId = null
      for (const nextId of settings.get('upNext')) {
        const next = library.book(nextId)
        if (nextId !== b.id && next && isPlayable(next)) {
          this.loaded = null
          await this.playBook(nextId)
          this.flash(`Up Next: ${shortTitle(next.title)}`)
          return
        }
      }
      const next = settings.get('seriesAutoPlay') ? nextInSeries(b) : null
      if (next) {
        this.loaded = null
        await this.playBook(next.id)
        this.flash(`Next in ${b.series}: ${shortTitle(next.title)}`)
      }
    }
    this.changed()
  }

  private smartRewind() {
    const pausedAt = Number(localStorage.getItem(lsKey('pausedAt')) || 0)
    if (!pausedAt) return
    const gap = Date.now() - pausedAt
    const back = rewindFor(gap, settings.get('autoRewindSec') * 1000)
    if (back <= 0) return
    this.seek(this.positionMs - back, false)
    if (gap >= 5 * 60_000) this.flash(`Went back ${Math.round(back / 1000)}s since you paused`)
  }

  private sleepExpired() {
    const awake = this.sleep.awakeMs
    this.pause(REASON_SLEEP, awake)
    this.el.volume = 1
    localStorage.setItem(lsKey('sleepMark'), JSON.stringify({ bookId: this.loaded?.id ?? '', positionMs: this.positionMs, awakeMs: awake, at: Date.now() }))
    this.changed()
  }

  // Keeping Drive books in the browser while they play, so a long book outlasts the hour-long
  // sign-in pass (and works offline). The book you're on and the next file.

  private async keepDriveFiles() {
    const l = this.loaded
    if (!l || l.isEpisode || !google.valid) return
    for (const i of [this.index, this.index + 1]) {
      const ref = l.refs[i]
      if (!ref?.startsWith('drive:')) continue
      const id = ref.slice(6).split('/')[0]
      if (await isSaved(`drive:${id}`)) continue
      if (!(await roomFor(l.durations[i]))) return
      this.saving = 0
      this.changed()
      await saveDriveFile(id, (d, t) => {
        const v = t ? d / t : 0
        if (Math.abs(v - this.saving) > 0.01) { this.saving = v; this.changed() }
      })
      this.saving = -1
      this.changed()
    }
  }

  async saveBookOffline(bookId: string, onProgress?: (v: number) => void): Promise<boolean> {
    const tracks = library.tracks(bookId)
    let ok = true
    for (let i = 0; i < tracks.length; i++) {
      const ref = tracks[i].ref
      if (!ref.startsWith('drive:')) continue
      const id = ref.slice(6).split('/')[0]
      const done = await saveDriveFile(id, (d, t) => onProgress?.((i + (t ? d / t : 0)) / tracks.length))
      ok = ok && done
    }
    if (ok) await library.updateBook(bookId, { offline: true })
    return ok
  }

  // Listening log

  private log(kind: 'play' | 'pause', at: number, reason = REASON_NONE, to = -1) {
    const l = this.loaded
    if (!l) return
    const me = device.id
    const last = library.listenLog(l.id).find(e => e.device === me)
    const now = Date.now()
    if (kind === 'play') {
      if (last && last.kind === LOG_PLAY && now - last.at < 3_000) return
      this.insert({ bookId: l.id, at: now, kind: LOG_PLAY, positionMs: at, toMs: -1, speed: this.speed, reason })
    } else {
      if (last && last.kind === LOG_PAUSE && Math.abs(last.positionMs - at) < 2_000 && now - last.at < 3_000) return
      this.insert({ bookId: l.id, at: now, kind: LOG_PAUSE, positionMs: at, toMs: to, speed: this.speed, reason })
    }
  }

  /** A skip or jump. Quick skips the same way merge into one entry. */
  private moved(from: number, to: number) {
    const l = this.loaded
    if (!l || this.quietSeek) { this.quietSeek = false; return }
    const delta = to - from
    if (Math.abs(delta) < 1_500) return
    const skipF = settings.get('skipForwardSec') * 1000, skipB = settings.get('skipBackSec') * 1000
    const isSkip = Math.abs(delta - skipF) < 1_500 || Math.abs(delta + skipB) < 1_500
    const now = Date.now()
    const last = library.listenLog(l.id).find(e => e.device === device.id)
    if (last && (last.kind === LOG_SKIP || last.kind === LOG_JUMP) && now - last.at < 8_000 && last.toMs - last.positionMs > 0 === delta > 0) {
      const kind = last.kind === LOG_SKIP && isSkip ? LOG_SKIP : LOG_JUMP
      library.putEvent({ ...last, at: now, toMs: to, kind })
      if (kind === LOG_JUMP && Math.abs(to - last.positionMs) >= 30_000) this.lastJump = { bookId: l.id, fromMs: last.positionMs, toMs: to, at: now }
      return
    }
    this.insert({ bookId: l.id, at: now, kind: isSkip ? LOG_SKIP : LOG_JUMP, positionMs: from, toMs: to, speed: this.speed, reason: 0 })
    if (!isSkip && Math.abs(delta) >= 30_000) this.lastJump = { bookId: l.id, fromMs: from, toMs: to, at: now }
  }

  private insert(e: Omit<ListenEvent, 'uid' | 'device'>) {
    if (e.bookId.startsWith('episode:')) return
    const seq = device.nextSeq()
    library.putEvent({ ...e, uid: `${device.id}:${seq}`, device: device.id })
    if (seq % 25 === 0) {
      const all = library.listenLog(e.bookId)
      if (all.length > 400) library.deleteEvents(all.slice(400).map(x => x.uid))
    }
  }

  // The system's media controls (keyboard media keys, the browser's media panel, the lock screen).

  private setUpMediaSession() {
    const ms = navigator.mediaSession
    if (!ms) return
    const set = (a: MediaSessionAction, h: MediaSessionActionHandler | null) => { try { ms.setActionHandler(a, h) } catch { /* unsupported */ } }
    set('play', () => this.resume())
    set('pause', () => this.pause())
    set('seekbackward', d => this.skip(-(d.seekOffset ?? settings.get('skipBackSec'))))
    set('seekforward', d => this.skip(d.seekOffset ?? settings.get('skipForwardSec')))
    set('previoustrack', () => this.skip(-settings.get('skipBackSec')))
    set('nexttrack', () => this.skip(settings.get('skipForwardSec')))
    set('seekto', d => { if (d.seekTime != null) this.seek(d.seekTime * 1000) })
    set('stop', () => this.pause())
  }

  updateNowPlaying() {
    const ms = navigator.mediaSession
    if (!ms) return
    const l = this.loaded
    if (!l) { ms.metadata = null; return }
    const art = l.cover ? coverURLSync(l.cover) : null
    try {
      ms.metadata = new MediaMetadata({
        title: l.isEpisode ? l.title : this.chapter?.title || l.title,
        artist: l.isEpisode ? l.subtitle : l.title,
        album: l.isEpisode ? l.subtitle : l.subtitle,
        artwork: art ? [{ src: art, sizes: '512x512' }] : [],
      })
    } catch { /* blob artwork not allowed in some browsers */ }
    ms.playbackState = this.isPlaying ? 'playing' : 'paused'
    this.updatePosition()
  }

  private updatePosition() {
    const ms = navigator.mediaSession as any
    const l = this.loaded
    if (!ms?.setPositionState || !l || l.durationMs <= 0) return
    try {
      ms.setPositionState({ duration: l.durationMs / 1000, position: Math.min(this.positionMs, l.durationMs) / 1000, playbackRate: this.speed })
    } catch { /* ignore */ }
  }
}

async function roomFor(durationMs: number): Promise<boolean> {
  try {
    const est = await navigator.storage?.estimate?.()
    if (!est?.quota) return true
    const need = (durationMs / 1000) * 16_000 + 50e6
    return est.quota - (est.usage ?? 0) > need * 2
  } catch {
    return true
  }
}

export function nextInSeries(book: Book): Book | null {
  const series = book.series.trim().toLowerCase()
  if (!series) return null
  const same = library.books().filter(b => b.id !== book.id && isPlayable(b) && b.series.trim().toLowerCase() === series && b.status !== STATUS_FINISHED)
  if (book.seriesIndex != null) {
    const after = same.filter(b => (b.seriesIndex ?? -1) > book.seriesIndex!).sort((a, b) => (a.seriesIndex ?? 0) - (b.seriesIndex ?? 0))
    return after[0] ?? null
  }
  return same.sort((a, b) => (a.seriesIndex ?? 1e9) - (b.seriesIndex ?? 1e9) || a.title.localeCompare(b.title))[0] ?? null
}

export const player = new Player()
