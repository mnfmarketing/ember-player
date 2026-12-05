// Sync between devices through Ember's hidden folder on Google Drive. The same format and rules as
// the phones (SyncModel.kt / SyncModel.swift), item for item, checked by the same test cases.

export interface SyncEntry { v: string | null; t: number; d: string; o: string }
export interface LocalItem { v: string; o: string; hint?: number; hinted?: boolean }

type CanonValue = string | number | boolean | string[] | null

function str(s: string): string {
  let out = '"'
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (ch === '"') out += '\\"'
    else if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0')
    else out += ch
  }
  return out + '"'
}

function num(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 9e15) return String(n)
  return String(n)
}

function write(v: unknown): string {
  if (v === null || v === undefined) return 'null'
  if (Array.isArray(v)) return '[' + v.map(write).join(',') + ']'
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return '{' + Object.keys(o).sort().map(k => str(k) + ':' + write(o[k])).join(',') + '}'
  }
  if (typeof v === 'string') return str(v)
  if (typeof v === 'number') return num(v)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  return str(String(v))
}

/** Canonical JSON: sorted keys, whole numbers only, the same text on every device for the same value. */
export const Canon = {
  obj(pairs: Record<string, CanonValue>): string { return write(pairs) },
  of(text: string | null | undefined): string | null {
    if (text == null) return null
    try { return write(JSON.parse(text)) } catch { return null }
  },
  same(a: string | null | undefined, b: string | null | undefined): boolean {
    if (a === b) return true
    if (a == null || b == null) return false
    return Canon.of(a) === Canon.of(b)
  },
}

async function sha1Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('')
}

/** Keys that identify the same book or show on every device. */
export const SyncKeys = {
  /** Lower case, no accents, letters and digits only ("The Lantern Thief" → "thelanternthief"). */
  norm(s: string): string {
    const noMarks = s.normalize('NFD').replace(/\p{M}/gu, '')
    let out = ''
    for (const ch of noMarks.toLowerCase()) {
      if (ch.codePointAt(0)! > 0xffff) continue
      if (/[\p{Lu}\p{Ll}\p{Lt}\p{Lm}\p{Lo}\p{Nd}]/u.test(ch)) out += ch
    }
    return out
  },
  /** Books in other apps get "x|" in front; books that are only ebooks "e|" (never the audiobook's place). */
  book(title: string, author: string, external: boolean, ebook = false): string | null {
    const t = SyncKeys.norm(title)
    if (!t) return null
    return (external ? 'x|' : ebook ? 'e|' : '') + t + '|' + SyncKeys.norm(author)
  },
  show: (feed: string) => 'f|' + feed.trim(),
  episode: (feed: string, guid: string) => feed.trim() + '|' + guid,
  async logFile(bookKey: string): Promise<string> { return 'log-' + (await sha1Hex(bookKey)).slice(0, 20) + '.json' },
  deletable: (k: string) => ['mark/', 'clip/', 'shelf/', 'shelfbook/', 'show/', 'note/'].some(p => k.startsWith(p)),
}

export const FORMAT = 1

export interface SyncState {
  items: Record<string, SyncEntry>
  devices: Record<string, { name: string; seen: number }>
  owners: string[]
  unapplied: string[]
}

export const emptyState = (): SyncState => ({ items: {}, devices: {}, owners: [], unapplied: [] })

const int = (v: unknown): number => (typeof v === 'number' ? Math.trunc(v) : typeof v === 'string' ? parseInt(v, 10) || 0 : 0)

export function stateToJSON(s: SyncState): string {
  const items: Record<string, unknown> = {}
  for (const k of Object.keys(s.items)) {
    const e = s.items[k]
    const j: Record<string, unknown> = { t: e.t, d: e.d, o: e.o }
    if (e.v != null) j.v = e.v
    items[k] = j
  }
  const root: Record<string, unknown> = { app: 'Ember', sync: FORMAT, items, devices: s.devices }
  if (s.owners.length) root.owners = [...s.owners].sort()
  if (s.unapplied.length) root.unapplied = [...s.unapplied].sort()
  return write(root)
}

export function parseState(text: string | null | undefined): SyncState {
  const s = emptyState()
  if (!text) return s
  let root: any
  try { root = JSON.parse(text) } catch { return s }
  for (const [k, j] of Object.entries<any>(root?.items ?? {})) {
    if (!j || typeof j !== 'object') continue
    s.items[k] = { v: typeof j.v === 'string' ? j.v : null, t: int(j.t), d: j.d ?? '', o: j.o ?? '' }
  }
  for (const [id, j] of Object.entries<any>(root?.devices ?? {})) {
    if (j && typeof j === 'object') s.devices[id] = { name: j.name ?? '', seen: int(j.seen) }
  }
  if (Array.isArray(root?.owners)) s.owners = root.owners
  if (Array.isArray(root?.unapplied)) s.unapplied = root.unapplied
  return s
}

export const TOMBSTONE_DAYS = 120

export interface MergeResult {
  merged: Record<string, SyncEntry>
  apply: Record<string, SyncEntry>
  won: Set<string>
  upload: boolean
}

export function merge(args: {
  remote: Record<string, SyncEntry>
  shadow: Record<string, SyncEntry>
  local: Record<string, LocalItem>
  ownersNow: Set<string>
  ownersBefore: Set<string>
  me: string
  now: number
  frozen?: Set<string>
}): MergeResult {
  const { remote, shadow, local, ownersNow, ownersBefore, me, now } = args
  const frozen = args.frozen ?? new Set<string>()
  let merged: Record<string, SyncEntry> = { ...remote }
  for (const k of Object.keys(shadow)) if (!(k in merged)) merged[k] = shadow[k]

  const changes: Record<string, SyncEntry> = {}
  for (const [k, li] of Object.entries(local)) {
    if (frozen.has(k)) continue
    const sv = shadow[k]
    if (sv && Canon.same(sv.v, li.v)) continue
    const firstSeen = !ownersBefore.has(li.o)
    const stamp = li.hinted ? li.hint ?? 0 : firstSeen ? 0 : now
    changes[k] = { v: li.v, t: stamp, d: me, o: li.o }
  }
  for (const [k, e] of Object.entries({ ...changes })) {
    if (!k.endsWith('/status') || e.t !== now) continue
    const pk = k.slice(0, -'/status'.length) + '/pos'
    const li = local[pk]
    if (!li || frozen.has(pk)) continue
    changes[pk] = { v: li.v, t: Math.max(now, li.hint ?? 0), d: me, o: li.o }
  }
  for (const [k, se] of Object.entries(shadow)) {
    if (se.v == null || k in local || frozen.has(k) || !SyncKeys.deletable(k)) continue
    if (!ownersNow.has(se.o) || !ownersBefore.has(se.o)) continue
    changes[k] = { v: null, t: now, d: me, o: se.o }
  }

  const won = new Set<string>()
  for (const [k, le] of Object.entries(changes)) {
    const r = merged[k]
    if (r && Canon.same(r.v, le.v)) continue
    if (!r || le.t >= r.t) {
      merged[k] = le
      won.add(k)
    }
  }

  const cutoff = now - TOMBSTONE_DAYS * 86_400_000
  merged = Object.fromEntries(Object.entries(merged).filter(([, e]) => !(e.v == null && e.t < cutoff)))

  const apply: Record<string, SyncEntry> = {}
  for (const [k, e] of Object.entries(merged)) {
    if (won.has(k)) continue
    const li = local[k]
    if (e.v == null) { if (li) apply[k] = e }
    else if (!li || !Canon.same(li.v, e.v)) apply[k] = e
  }

  const rk = Object.keys(remote)
  const upload = Object.keys(merged).length !== rk.length || Object.entries(merged).some(([k, e]) => {
    const r = remote[k]
    return !r || r.t !== e.t || r.d !== e.d || !Canon.same(r.v, e.v)
  })
  return { merged, apply, won, upload }
}

/** One listening log entry as stored on Drive. `u` is unique everywhere: "<device>:<number>". */
export interface LogEntry { u: string; d: string; at: number; k: number; p: number; to: number; s: number; r: number }

export interface LogFile { bookKey: string; cleared: number; entries: LogEntry[] }

export function logToJSON(f: LogFile): string {
  return write({ app: 'Ember', sync: FORMAT, book: f.bookKey, cleared: f.cleared, e: f.entries.map(e => [e.u, e.d, e.at, e.k, e.p, e.to, e.s, e.r]) })
}

export function parseLog(text: string | null): LogFile | null {
  if (!text) return null
  let o: any
  try { o = JSON.parse(text) } catch { return null }
  if (!o || typeof o !== 'object') return null
  const entries: LogEntry[] = (Array.isArray(o.e) ? o.e : []).filter((r: any) => Array.isArray(r) && r.length >= 8).map((r: any[]) => ({
    u: String(r[0] ?? ''), d: String(r[1] ?? ''), at: int(r[2]), k: int(r[3]), p: int(r[4]), to: int(r[5]), s: int(r[6]), r: int(r[7]),
  }))
  return { bookKey: o.book ?? '', cleared: int(o.cleared), entries }
}

export const LOG_KEEP = 400

export function mergeLogs(remote: LogEntry[], remoteCleared: number, local: LogEntry[], localCleared: number, keep = LOG_KEEP) {
  const cleared = Math.max(remoteCleared, localCleared)
  const byId = new Map<string, LogEntry>()
  const order: string[] = []
  for (const e of [...remote, ...local]) {
    const have = byId.get(e.u)
    if (have) {
      if (e.at > have.at || (e.at === have.at && e.to !== have.to)) byId.set(e.u, e)
    } else {
      byId.set(e.u, e)
      order.push(e.u)
    }
  }
  const list = order.map(u => byId.get(u)!).filter(e => e.at > cleared)
    .sort((a, b) => (a.at !== b.at ? b.at - a.at : a.u < b.u ? 1 : a.u > b.u ? -1 : 0))
  return { entries: list.slice(0, keep), cleared }
}

export const sameEntries = (a: LogEntry[], b: LogEntry[]) =>
  a.length === b.length && a.every((e, i) => { const f = b[i]; return e.u === f.u && e.d === f.d && e.at === f.at && e.k === f.k && e.p === f.p && e.to === f.to && e.s === f.s && e.r === f.r })
