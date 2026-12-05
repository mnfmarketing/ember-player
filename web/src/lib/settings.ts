import { Observable } from './signal'
import { lsKey } from './env'

// Your choices, kept in this browser. Names and defaults follow the phones.

const defaults = {
  skipBackSec: 15,
  skipForwardSec: 30,
  autoRewindSec: 5,
  dailyGoalMin: 30,
  yearlyGoalBooks: 24,
  lastBookId: '' as string,
  bookTimeLeft: false,
  showPercent: false,
  finishWithinSec: 120,
  levelLoudness: false,
  autoGetNext: true,
  byNarrator: false,
  seriesAutoPlay: true,
  sleepFade: false,
  lastSleepMinutes: 30,
  /** "system", "light" or "dark". */
  appearance: 'system',
  /** "book", "theme" or "fixed". */
  accentMode: 'book',
  accentColor: 0xe87a2e,
  profileName: '',
  profilePhotoAt: 0,
  upNext: [] as string[],
  podcastSpeedDefault: 1,
  eqOn: false,
  eqPreset: 'spoken',
  eqCustom: [0, 0, 0, 0, 0] as number[],
  trimSilence: false,
  voiceBoost: false,
  clipLengthSec: 30,
  rateOnFinish: true,
  bedtimeOn: false,
  bedtimeFromMin: 22 * 60,
  bedtimeToMin: 6 * 60,
  bedtimeTimerMin: 30,
  themeId: 'ember',
  trueBlack: false,
  /** Books: "0" All, "1" Series, "2" Authors. */
  booksView: 0,
  booksFilters: '' as string,
  booksSort: 'recent',
  /** Podcast feeds that don't allow browsers in go through this relay (yours, holding no secrets). */
  feedRelay: '',
  /** The Google sign-in client for this site (public by design). */
  googleClientId: '',
  deviceName: '',
  syncOn: false,
  /** Hidden Ember-28+ choices kept for the backup format. */
  otherAudio: 1,
  rememberWide: true,
  shortcutsShown: false,
  /** The ebook reader's text and page settings (the reader's own format). */
  readerPrefs: null as Record<string, unknown> | null,
}

export type SettingsData = typeof defaults
type Key = keyof SettingsData

class SettingsStore extends Observable {
  private data: SettingsData

  constructor() {
    super()
    let saved: Partial<SettingsData> = {}
    try { saved = JSON.parse(localStorage.getItem(lsKey('settings')) || '{}') } catch { /* fresh */ }
    this.data = { ...defaults, ...saved }
  }

  get<K extends Key>(k: K): SettingsData[K] { return this.data[k] }

  set<K extends Key>(k: K, v: SettingsData[K]) {
    if (JSON.stringify(this.data[k]) === JSON.stringify(v)) return
    this.data[k] = v
    this.save()
    this.changed()
    this.hooks.forEach(h => h(k))
  }

  private save() {
    try { localStorage.setItem(lsKey('settings'), JSON.stringify(this.data)) } catch { /* private window */ }
  }

  /** Called with the key after any change (the player listens for sound changes). */
  hooks: ((k: Key) => void)[] = []

  all(): SettingsData { return this.data }

  replace(d: Partial<SettingsData>) {
    this.data = { ...this.data, ...d }
    this.save()
    this.changed()
  }

  isBedtime(date = new Date()): boolean {
    if (!this.data.bedtimeOn) return false
    const m = date.getHours() * 60 + date.getMinutes()
    const f = this.data.bedtimeFromMin, t = this.data.bedtimeToMin
    if (f === t) return false
    return f < t ? m >= f && m < t : m >= f || m < t
  }

  get firstName(): string {
    const n = this.data.profileName.trim()
    return n ? n.split(' ')[0] : 'You'
  }
}

export const settings = new SettingsStore()
