// The same things the phones keep, with the same names and meanings (see the iOS Models.swift).

export const STATUS_NEW = 0
export const STATUS_IN_PROGRESS = 1
export const STATUS_FINISHED = 2

export type Source = 'local' | 'drive' | 'external' | 'demo'

export interface Book {
  id: string
  title: string
  author: string
  narrator: string
  series: string
  seriesIndex: number | null
  desc: string
  /** Cover image id in the covers store (or a data: URL for the demo). */
  cover: string | null
  /** The cover's main color (0xRRGGBB). */
  coverColor: number | null
  source: Source
  folderId: string | null
  /** Its folder or file within the library folder (local), or its Drive folder/file id. */
  path: string
  durationMs: number
  positionMs: number
  status: number
  rating: number
  speed: number
  addedAt: number
  lastPlayedAt: number
  finishedAt: number
  externalApp: string
  externalLink: string
  userEdited: boolean
  skipIntroSec: number
  skipOutroSec: number
  customEffects: boolean
  trimSilence: boolean
  voiceBoost: boolean
  chaptersEdited: boolean
  /** Companion PDF: "drive:<id>" or "local:<path>". */
  pdf: string | null
  /** Saved in the browser to play offline. */
  offline?: boolean
}

export interface Track {
  bookId: string
  idx: number
  /** "drive:<id>/<name>", "local:<folderId>/<path>", "opfs:<name>" or "demo:<n>". */
  ref: string
  title: string
  durationMs: number
}

export interface Chapter {
  bookId: string
  idx: number
  title: string
  startMs: number
  endMs: number
}

export interface Bookmark {
  bookId: string
  positionMs: number
  note: string
  chapterTitle: string
  createdAt: number
}

export interface Clip {
  /** A book id, or "episode:<id>". */
  mediaId: string
  title: string
  subtitle: string
  startMs: number
  endMs: number
  note: string
  chapterTitle: string
  cover: string | null
  color: number | null
  createdAt: number
}

export const LOG_PLAY = 1
export const LOG_PAUSE = 2
export const LOG_SKIP = 3
export const LOG_JUMP = 4

export const REASON_NONE = 0
export const REASON_SLEEP = 1
export const REASON_UNPLUGGED = 2
export const REASON_OTHER_APP = 3
export const REASON_FINISHED = 4
export const REASON_FLIPPED = 5

export interface ListenEvent {
  /** Unique everywhere: "<device>:<number>". */
  uid: string
  bookId: string
  at: number
  kind: number
  positionMs: number
  toMs: number
  speed: number
  reason: number
  /** The device that wrote it. */
  device: string
}

export interface DayListening {
  /** Days since 1970 in local time (the same numbering as the phones). */
  day: number
  ms: number
}

export interface Shelf {
  name: string
  createdAt: number
  books: string[]
}

export interface LibraryFolder {
  id: string
  name: string
  kind: 'drive' | 'local' | 'added'
  /** Drive folder id. */
  driveId?: string
  lastScanAt?: number
}

export interface Podcast {
  id: string
  feedURL: string
  title: string
  author: string
  desc: string
  artworkURL: string
  color: number | null
  subscribedAt: number
  lastRefreshAt: number
  autoDownload: boolean
  notify: boolean
  speed: number
  autoQueue: boolean
  autoArchive: boolean
  skipIntroSec: number
  skipOutroSec: number
  customEffects: boolean
  trimSilence: boolean
  voiceBoost: boolean
  category: string
}

export interface Episode {
  id: string
  podcastId: string
  guid: string
  title: string
  desc: string
  audioURL: string
  durationMs: number
  publishedAt: number
  positionMs: number
  played: boolean
  playedAt: number
  lastPlayedAt: number
  archived: boolean
  chaptersURL: string
}

export function newBook(id: string, title: string): Book {
  return {
    id, title, author: '', narrator: '', series: '', seriesIndex: null, desc: '', cover: null, coverColor: null,
    source: 'local', folderId: null, path: '', durationMs: 0, positionMs: 0, status: STATUS_NEW, rating: 0, speed: 1,
    addedAt: Date.now(), lastPlayedAt: 0, finishedAt: 0, externalApp: '', externalLink: '', userEdited: false,
    skipIntroSec: 0, skipOutroSec: 0, customEffects: false, trimSilence: false, voiceBoost: false, chaptersEdited: false, pdf: null,
  }
}

export const isExternal = (b: Book) => b.source === 'external'

export function progressOf(b: Book): number {
  if (b.status === STATUS_FINISHED) return 1
  if (b.durationMs <= 0) return 0
  return Math.min(Math.max(b.positionMs / b.durationMs, 0), 1)
}

export const remainingOf = (b: Book) => Math.max(b.durationMs - b.positionMs, 0)

/** Days since 1970 in local time (Android's LocalDate.toEpochDay()). */
export function epochDay(d: Date = new Date()): number {
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000)
}

export function dateOfDay(day: number): Date {
  const u = new Date(day * 86_400_000)
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate())
}
