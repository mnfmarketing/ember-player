// Reads an M4B / M4A / MP4's index the way the phones do: chapters (Nero udta/chpl and QuickTime
// chapter tracks), the length, and the tags (title, author, narrator, cover). Works on files on this
// computer and on Google Drive files, reading only the parts it needs.

export interface ByteSource {
  size: number
  read(at: number, count: number): Promise<Uint8Array>
}

export interface RawChapter { startMs: number; title: string }

export interface Tags {
  title?: string
  album?: string
  artist?: string
  albumArtist?: string
  composer?: string
  comment?: string
  desc?: string
  genre?: string
  year?: string
  cover?: Blob
  /** Series and number (MP4 "©mvn"/"©mvi", ID3 "TXXX:SERIES"/"MVNM"). */
  series?: string
  seriesIndex?: number
}

export interface MediaInfo {
  chapters: RawChapter[]
  durationMs: number
  tags: Tags
}

export class BlobSource implements ByteSource {
  constructor(private blob: Blob) {}
  get size() { return this.blob.size }
  async read(at: number, count: number) {
    if (at < 0 || count <= 0 || at >= this.blob.size) return new Uint8Array(0)
    return new Uint8Array(await this.blob.slice(at, Math.min(at + count, this.blob.size)).arrayBuffer())
  }
}

/** A file over HTTP with range requests in 256 KB blocks (kept, since the index is read in pieces). */
export class RangeSource implements ByteSource {
  size = 0
  private blocks = new Map<number, Uint8Array>()
  static readonly BLOCK = 256 << 10

  private constructor(private url: string, private headers: Record<string, string>) {}

  static async open(url: string, headers: Record<string, string> = {}): Promise<RangeSource | null> {
    const s = new RangeSource(url, headers)
    const first = await s.fetch(0)
    if (!first) return null
    s.blocks.set(0, first)
    return s.size > 0 ? s : null
  }

  private async fetch(n: number): Promise<Uint8Array | null> {
    const from = n * RangeSource.BLOCK
    try {
      const r = await fetch(this.url, { headers: { ...this.headers, Range: `bytes=${from}-${from + RangeSource.BLOCK - 1}` } })
      if (r.status === 206) {
        const cr = r.headers.get('Content-Range') || ''
        const total = parseInt(cr.split('/')[1] || '', 10)
        if (total > 0) this.size = total
        return new Uint8Array(await r.arrayBuffer())
      }
      if (r.status === 200) {
        const all = new Uint8Array(await r.arrayBuffer())
        this.size = all.length
        return all.slice(from, from + RangeSource.BLOCK)
      }
    } catch { /* offline */ }
    return null
  }

  async read(at: number, count: number) {
    if (at < 0 || count <= 0 || at >= this.size) return new Uint8Array(0)
    const end = Math.min(at + count, this.size)
    const out = new Uint8Array(end - at)
    let pos = at, w = 0
    while (pos < end) {
      const n = Math.floor(pos / RangeSource.BLOCK)
      if (!this.blocks.has(n)) this.blocks.set(n, (await this.fetch(n)) ?? new Uint8Array(0))
      const b = this.blocks.get(n)!
      const inBlock = pos - n * RangeSource.BLOCK
      if (!b.length || inBlock >= b.length) break
      const take = Math.min(b.length - inBlock, end - pos)
      out.set(b.subarray(inBlock, inBlock + take), w)
      w += take
      pos += take
    }
    return w === out.length ? out : out.subarray(0, w)
  }
}

// MARK: Bytes

const u32 = (b: Uint8Array, o: number) => (o + 4 <= b.length ? ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3] : 0)
const u64 = (b: Uint8Array, o: number) => u32(b, o) * 4294967296 + u32(b, o + 4)
const u16 = (b: Uint8Array, o: number) => (o + 2 <= b.length ? (b[o] << 8) | b[o + 1] : 0)
const typeOf = (b: Uint8Array, o: number) => (o + 4 <= b.length ? String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]) : '')
const utf8 = new TextDecoder('utf-8')
const latin1 = new TextDecoder('latin1')

type Range = [number, number]

function boxes(b: Uint8Array, r: Range): [string, Range][] {
  const out: [string, Range][] = []
  let p = r[0]
  while (p + 8 <= r[1]) {
    let size = u32(b, p)
    const type = typeOf(b, p + 4)
    let hdr = 8
    if (size === 1) {
      if (p + 16 > r[1]) break
      size = u64(b, p + 8)
      hdr = 16
    } else if (size === 0) size = r[1] - p
    if (size < hdr || p + size > r[1]) break
    out.push([type, [p + hdr, p + size]])
    p += size
  }
  return out
}

function find(b: Uint8Array, r: Range, path: string[]): Range | null {
  let cur: Range = r
  for (const name of path) {
    const next = boxes(b, cur).find(x => x[0] === name)
    if (!next) return null
    cur = next[1]
  }
  return cur
}

// Leaf boxes bigger than this are left out (the audio's sample tables), except the tags.
const KEEP_LEAF = 1 << 20
const KEEP_META = 8 << 20
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'udta', 'tref', 'edts', 'dinf'])

async function slim(src: ByteSource, start: number, end: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let p = start
  while (p + 8 <= end) {
    const h = await src.read(p, Math.min(16, end - p))
    if (h.length < 8) break
    let size = u32(h, 0)
    let hdr = 8
    if (size === 1) {
      if (h.length < 16) break
      size = u64(h, 8)
      hdr = 16
    } else if (size === 0) size = end - p
    if (size < hdr || p + size > end) break
    const type = typeOf(h, 4)
    const len = size - hdr
    let body: Uint8Array
    if (CONTAINERS.has(type)) body = await slim(src, p + hdr, p + size)
    else if (len <= KEEP_LEAF || (type === 'meta' && len <= KEEP_META)) body = await src.read(p + hdr, len)
    else body = new Uint8Array(0)
    const n = body.length + 8
    const head = new Uint8Array(8)
    head[0] = n >>> 24; head[1] = (n >>> 16) & 255; head[2] = (n >>> 8) & 255; head[3] = n & 255
    head.set(h.subarray(4, 8), 4)
    parts.push(head, body)
    p += size
  }
  const total = parts.reduce((a, x) => a + x.length, 0)
  const out = new Uint8Array(total)
  let o = 0
  for (const x of parts) { out.set(x, o); o += x.length }
  return out
}

function movieDurationMs(m: Uint8Array): number {
  const r = find(m, [0, m.length], ['mvhd'])
  if (!r || r[1] - r[0] < 20) return 0
  if (m[r[0]] === 1) {
    if (r[1] - r[0] < 32) return 0
    const ts = u32(m, r[0] + 20), dur = u64(m, r[0] + 24)
    return ts > 0 && dur > 0 ? Math.floor((dur * 1000) / ts) : 0
  }
  const ts = u32(m, r[0] + 12), dur = u32(m, r[0] + 16)
  return ts > 0 && dur > 0 && dur !== 0xffffffff ? Math.floor((dur * 1000) / ts) : 0
}

function chpl(b: Uint8Array, r: Range): RawChapter[] {
  if (r[1] - r[0] < 5) return []
  let p = r[0]
  const version = b[p]
  p += 4
  if (version !== 0) p += 4
  if (p >= r[1]) return []
  const count = b[p]
  p += 1
  const out: RawChapter[] = []
  for (let i = 0; i < count; i++) {
    if (p + 9 > r[1]) break
    const start = Math.floor(u64(b, p) / 10_000)
    const len = b[p + 8]
    p += 9
    if (p + len > r[1]) break
    const t = utf8.decode(b.subarray(p, p + len)).trim()
    out.push({ startMs: start, title: t || `Chapter ${i + 1}` })
    p += len
  }
  return out
}

function fullBoxField(b: Uint8Array, r: Range): number {
  return u32(b, r[0] + 4 + (b[r[0]] === 1 ? 16 : 8))
}

async function quickTime(m: Uint8Array, src: ByteSource): Promise<RawChapter[]> {
  const all: Range = [0, m.length]
  let chapId: number | null = null
  const byId = new Map<number, Range>()
  for (const [type, t] of boxes(m, all)) {
    if (type !== 'trak') continue
    const kids = boxes(m, t)
    const tkhd = kids.find(k => k[0] === 'tkhd')?.[1]
    if (!tkhd || tkhd[1] - tkhd[0] < 24) continue
    byId.set(fullBoxField(m, tkhd), t)
    const tref = kids.find(k => k[0] === 'tref')?.[1]
    if (chapId === null && tref) {
      const chap = boxes(m, tref).find(k => k[0] === 'chap')?.[1]
      if (chap && chap[1] - chap[0] >= 4) chapId = u32(m, chap[0])
    }
  }
  if (chapId === null) return []
  const trak = byId.get(chapId)
  if (!trak) return []
  const mdia = find(m, trak, ['mdia'])
  const mdhd = mdia && find(m, mdia, ['mdhd'])
  const stbl = mdia && find(m, mdia, ['minf', 'stbl'])
  if (!mdia || !mdhd || mdhd[1] - mdhd[0] < 24 || !stbl) return []
  const timescale = fullBoxField(m, mdhd)
  if (timescale <= 0) return []
  const kids = new Map<string, Range>()
  for (const [t, r] of boxes(m, stbl)) if (!kids.has(t)) kids.set(t, r)
  const stts = kids.get('stts'), stsz = kids.get('stsz'), stsc = kids.get('stsc')
  const wide = !kids.has('stco')
  const co = kids.get('stco') ?? kids.get('co64')
  if (!stts || !stsz || !stsc || !co) return []

  const times: number[] = []
  let acc = 0
  const entries = u32(m, stts[0] + 4)
  let p = stts[0] + 8
  outer: for (let e = 0; e < entries; e++) {
    if (p + 8 > stts[1]) break
    const n = u32(m, p), delta = u32(m, p + 4)
    p += 8
    for (let i = 0; i < n; i++) {
      times.push(acc)
      acc += delta
      if (times.length > 5000) break outer
    }
  }

  const fixed = u32(m, stsz[0] + 4)
  const sampleCount = Math.min(u32(m, stsz[0] + 8), 5000)
  const sizes: number[] = []
  for (let i = 0; i < sampleCount; i++) {
    const o = stsz[0] + 12 + i * 4
    sizes.push(fixed !== 0 ? fixed : o + 4 <= stsz[1] ? u32(m, o) : 0)
  }
  const nOffsets = u32(m, co[0] + 4)
  const chunkOffsets: number[] = []
  for (let i = 0; i < Math.min(nOffsets, 100_000); i++) {
    const o = co[0] + 8 + i * (wide ? 8 : 4)
    if (o + (wide ? 8 : 4) > co[1]) break
    chunkOffsets.push(wide ? u64(m, o) : u32(m, o))
  }
  const stscEntries = u32(m, stsc[0] + 4)
  const first: number[] = [], per: number[] = []
  for (let i = 0; i < stscEntries; i++) {
    const o = stsc[0] + 8 + i * 12
    if (o + 12 > stsc[1]) break
    first.push(u32(m, o))
    per.push(u32(m, o + 4))
  }
  const offsets = new Array<number>(sampleCount).fill(0)
  let sample = 0
  for (let i = 0; i < first.length; i++) {
    const endChunk = i + 1 < first.length ? first[i + 1] - 1 : chunkOffsets.length
    let chunk = first[i]
    while (chunk <= endChunk && chunk >= 1 && chunk - 1 < chunkOffsets.length && sample < sampleCount) {
      let off = chunkOffsets[chunk - 1]
      for (let k = 0; k < per[i] && sample < sampleCount; k++) {
        offsets[sample] = off
        off += sizes[sample]
        sample++
      }
      chunk++
    }
  }

  const out: RawChapter[] = []
  for (let i = 0; i < Math.min(sampleCount, times.length); i++) {
    let title = ''
    if (sizes[i] >= 2) {
      const bytes = await src.read(offsets[i], Math.min(sizes[i], 1024))
      if (bytes.length >= 2) {
        const len = Math.min(u16(bytes, 0), bytes.length - 2)
        const t = bytes.subarray(2, 2 + len)
        if (t.length >= 2 && t[0] === 0xfe && t[1] === 0xff) title = new TextDecoder('utf-16be').decode(t.subarray(2)).trim()
        else title = utf8.decode(t).trim()
      }
    }
    out.push({ startMs: Math.floor((times[i] * 1000) / timescale), title: title || `Chapter ${i + 1}` })
  }
  return out
}

/** iTunes-style tags in moov/udta/meta/ilst. */
function ilstTags(m: Uint8Array): Tags {
  const tags: Tags = {}
  const udta = find(m, [0, m.length], ['udta'])
  if (!udta) return tags
  const meta = boxes(m, udta).find(x => x[0] === 'meta')?.[1]
  if (!meta) return tags
  // "meta" is a full box (4 bytes of version and flags) in MP4; QuickTime files leave them out.
  let inner: Range = [meta[0] + 4, meta[1]]
  if (typeOf(m, meta[0] + 4) === 'hdlr') inner = meta
  const ilst = boxes(m, inner).find(x => x[0] === 'ilst')?.[1]
  if (!ilst) return tags
  for (const [type, r] of boxes(m, ilst)) {
    let name = type
    let data: Range | null = null
    for (const [k, kr] of boxes(m, r)) {
      if (k === 'data') data = kr
      else if (k === 'name' && type === '----') name = latin1.decode(m.subarray(kr[0] + 4, kr[1]))
    }
    if (!data || data[1] - data[0] < 8) continue
    const kind = u32(m, data[0]) & 0xffffff
    const body = m.subarray(data[0] + 8, data[1])
    const text = () => utf8.decode(body).trim()
    switch (name) {
      case '©nam': tags.title = text(); break
      case '©alb': tags.album = text(); break
      case '©ART': tags.artist = text(); break
      case 'aART': tags.albumArtist = text(); break
      case '©wrt': tags.composer = text(); break
      case '©cmt': tags.comment = text(); break
      case 'desc': case 'ldes': if (!tags.desc || name === 'ldes') tags.desc = text(); break
      case '©gen': tags.genre = text(); break
      case '©day': tags.year = text(); break
      case '©mvn': tags.series = text(); break
      case '©mvi': if (body.length >= 2) tags.seriesIndex = u16(body, body.length - 2); break
      case 'SERIES': case 'series': tags.series = text(); break
      case 'SERIES-PART': case 'series-part': { const n = parseFloat(text()); if (!isNaN(n)) tags.seriesIndex = n; break }
      case 'covr':
        if (!tags.cover) tags.cover = new Blob([body.slice()], { type: kind === 14 ? 'image/png' : 'image/jpeg' })
        break
    }
  }
  return tags
}

export async function mp4Info(src: ByteSource): Promise<MediaInfo> {
  const empty: MediaInfo = { chapters: [], durationMs: 0, tags: {} }
  let pos = 0
  let moov: Uint8Array | null = null
  while (pos + 8 <= src.size) {
    const h = await src.read(pos, 16)
    if (h.length < 8) break
    let boxSize = u32(h, 0)
    const type = typeOf(h, 4)
    let hdr = 8
    if (boxSize === 1) {
      if (h.length < 16) break
      boxSize = u64(h, 8)
      hdr = 16
    } else if (boxSize === 0) boxSize = src.size - pos
    if (boxSize < hdr) break
    if (type === 'moov') {
      if (boxSize - hdr <= 0) return empty
      moov = await slim(src, pos + hdr, Math.min(pos + boxSize, src.size))
      break
    }
    pos += boxSize
  }
  if (!moov) return empty
  const nero = (() => { const r = find(moov!, [0, moov!.length], ['udta', 'chpl']); return r ? chpl(moov!, r) : [] })()
  const qt = await quickTime(moov, src)
  const chapters = qt.length > 1 ? qt : nero.length > 1 ? nero : qt.length === 0 ? nero : qt
  return { chapters, durationMs: movieDurationMs(moov), tags: ilstTags(moov) }
}
