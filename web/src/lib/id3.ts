import type { ByteSource, MediaInfo, RawChapter, Tags } from './mp4'

// MP3s: ID3v2 tags (title, album, artist, composer, cover, CHAP chapters) and the length from the
// first frame's Xing/VBRI header, or from the bitrate for constant-bitrate files.

const syncsafe = (b: Uint8Array, o: number) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3]
const be32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]

function decodeText(b: Uint8Array): string {
  if (!b.length) return ''
  const enc = b[0]
  const body = b.subarray(1)
  let s: string
  try {
    if (enc === 0) s = new TextDecoder('latin1').decode(body)
    else if (enc === 1) s = new TextDecoder('utf-16').decode(body)
    else if (enc === 2) s = new TextDecoder('utf-16be').decode(body)
    else s = new TextDecoder('utf-8').decode(body)
  } catch { s = '' }
  return s.replace(/\0+$/, '').split('\0')[0].trim()
}

function terminatorEnd(b: Uint8Array, from: number, enc: number): number {
  if (enc === 1 || enc === 2) {
    for (let i = from; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i + 2
    return b.length
  }
  for (let i = from; i < b.length; i++) if (b[i] === 0) return i + 1
  return b.length
}

interface Frame { id: string; body: Uint8Array }

function frames(tag: Uint8Array, version: number, start = 0, end = tag.length): Frame[] {
  const out: Frame[] = []
  let p = start
  while (p + 10 <= end) {
    const id = String.fromCharCode(tag[p], tag[p + 1], tag[p + 2], tag[p + 3])
    if (!/^[A-Z0-9]{4}$/.test(id)) break
    const size = version === 4 ? syncsafe(tag, p + 4) : be32(tag, p + 4)
    if (size <= 0 || p + 10 + size > end) break
    out.push({ id, body: tag.subarray(p + 10, p + 10 + size) })
    p += 10 + size
  }
  return out
}

function unsync(b: Uint8Array): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < b.length; i++) {
    out.push(b[i])
    if (b[i] === 0xff && b[i + 1] === 0x00) i++
  }
  return new Uint8Array(out)
}

export async function id3Info(src: ByteSource): Promise<MediaInfo> {
  const tags: Tags = {}
  const chapters: RawChapter[] = []
  let audioStart = 0
  const head = await src.read(0, 10)
  if (head.length === 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
    const version = head[3]
    const flags = head[5]
    const size = syncsafe(head, 6)
    audioStart = 10 + size + (flags & 0x10 ? 10 : 0)
    let tag = await src.read(10, Math.min(size, 16 << 20))
    if (flags & 0x80 && version < 4) tag = unsync(tag)
    let start = 0
    if (flags & 0x40) start = version === 4 ? syncsafe(tag, 0) : be32(tag, 0) + 4
    if (version >= 3) {
      for (const f of frames(tag, version, start)) {
        const t = () => decodeText(f.body)
        switch (f.id) {
          case 'TIT2': tags.title = t(); break
          case 'TALB': tags.album = t(); break
          case 'TPE1': tags.artist = t(); break
          case 'TPE2': tags.albumArtist = t(); break
          case 'TCOM': tags.composer = t(); break
          case 'TYER': case 'TDRC': tags.year = t(); break
          case 'TCON': tags.genre = t(); break
          case 'MVNM': tags.series = t(); break
          case 'MVIN': { const n = parseFloat(t()); if (!isNaN(n)) tags.seriesIndex = n; break }
          case 'TXXX': {
            const enc = f.body[0]
            const descEnd = terminatorEnd(f.body, 1, enc)
            const desc = decodeText(f.body.subarray(0, descEnd)).toUpperCase()
            const val = decodeText(new Uint8Array([enc, ...f.body.subarray(descEnd)]))
            if (desc === 'SERIES' || desc === 'MVNM') tags.series = val
            if (desc === 'SERIES-PART' || desc === 'MVIN') { const n = parseFloat(val); if (!isNaN(n)) tags.seriesIndex = n }
            break
          }
          case 'COMM': {
            const enc = f.body[0]
            const descEnd = terminatorEnd(f.body, 4, enc)
            tags.comment = decodeText(new Uint8Array([enc, ...f.body.subarray(descEnd)]))
            break
          }
          case 'APIC': {
            if (tags.cover) break
            const enc = f.body[0]
            const mimeEnd = terminatorEnd(f.body, 1, 0)
            const mime = new TextDecoder('latin1').decode(f.body.subarray(1, mimeEnd - 1)) || 'image/jpeg'
            const descEnd = terminatorEnd(f.body, mimeEnd + 1, enc)
            tags.cover = new Blob([f.body.slice(descEnd)], { type: mime.includes('/') ? mime : `image/${mime.toLowerCase()}` })
            break
          }
          case 'CHAP': {
            const idEnd = terminatorEnd(f.body, 0, 0)
            const startMs = be32(f.body, idEnd)
            let title = ''
            for (const sub of frames(f.body, version, idEnd + 16)) if (sub.id === 'TIT2') title = decodeText(sub.body)
            chapters.push({ startMs, title: title || `Chapter ${chapters.length + 1}` })
            break
          }
        }
      }
    }
  }
  chapters.sort((a, b) => a.startMs - b.startMs)
  return { chapters, durationMs: await mp3Duration(src, audioStart), tags }
}

const BITRATES: Record<string, number[]> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
}
const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }

async function mp3Duration(src: ByteSource, start: number): Promise<number> {
  const b = await src.read(start, 64 * 1024)
  for (let i = 0; i + 4 < b.length; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue
    const verBits = (b[i + 1] >> 3) & 3
    const layerBits = (b[i + 1] >> 1) & 3
    const brIdx = (b[i + 2] >> 4) & 15
    const srIdx = (b[i + 2] >> 2) & 3
    if (verBits === 1 || layerBits === 0 || brIdx === 0 || brIdx === 15 || srIdx === 3) continue
    const v1 = verBits === 3
    const layer = 4 - layerBits
    const sampleRate = RATES[verBits][srIdx]
    const kbps = (v1 ? BITRATES[`1-${layer}`] : BITRATES[layer === 1 ? '2-1' : '2-2'])[brIdx]
    const mono = ((b[i + 3] >> 6) & 3) === 3
    const samplesPerFrame = layer === 1 ? 384 : layer === 3 && !v1 ? 576 : 1152
    const sideInfo = v1 ? (mono ? 17 : 32) : mono ? 9 : 17
    const x = i + 4 + sideInfo
    const tag = String.fromCharCode(b[x], b[x + 1], b[x + 2], b[x + 3])
    if ((tag === 'Xing' || tag === 'Info') && b[x + 7] & 1) {
      const frames = be32(b, x + 8)
      if (frames > 0) return Math.floor((frames * samplesPerFrame * 1000) / sampleRate)
    }
    const vbri = i + 36
    if (String.fromCharCode(b[vbri], b[vbri + 1], b[vbri + 2], b[vbri + 3]) === 'VBRI') {
      const frames = be32(b, vbri + 14)
      if (frames > 0) return Math.floor((frames * samplesPerFrame * 1000) / sampleRate)
    }
    if (kbps > 0) return Math.floor(((src.size - start - i) * 8) / kbps)
    return 0
  }
  return 0
}
