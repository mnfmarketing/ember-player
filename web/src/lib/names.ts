// Tidier names and times (the same rules as the phones' Names).

const numbered = /^(?:(track|part|pt|chapter|chap|ch|cd|disc|disk|file|section|kapitel|capitulo|chapitre)\.?\s*[-_#:.]?\s*)?0*(\d{1,4})$/i
const numberThenTitle = /^0*(\d{1,4})\s*[-_.:)]\s*(.+)$/
const SEP = ' -–—:_.,|/'

function trimChars(s: string, chars: string): string {
  let a = 0, b = s.length
  while (a < b && chars.includes(s[a])) a++
  while (b > a && chars.includes(s[b - 1])) b--
  return s.slice(a, b)
}

/** "Book - Track 029" → "Chapter 29". Real names are left alone. */
export function chapterName(raw: string, bookTitle: string, index: number): string {
  const original = raw.trim()
  let t = original
  const titles = [...new Set([bookTitle.trim(), shortTitle(bookTitle)].filter(x => x.length > 2))].sort((a, b) => b.length - a.length)
  for (const b of titles) {
    if (!t.toLowerCase().startsWith(b.toLowerCase())) continue
    const after = t.slice(b.length)
    const rest = trimChars(after, SEP)
    const firstAfter = after.replace(/^ +/, '')[0]
    const setApart = firstAfter === undefined ? true : '-–—:_|/.('.includes(firstAfter) || /[0-9]/.test(firstAfter)
    if (rest === '' || numbered.test(rest) || setApart) { t = rest; break }
  }
  if (t === '') return `Chapter ${index + 1}`
  const m = numberThenTitle.exec(t)
  if (m) {
    const rest = trimChars(m[2], SEP)
    if (titles.some(x => x.toLowerCase() === rest.toLowerCase())) return `Chapter ${parseInt(m[1], 10)}`
  }
  const g = numbered.exec(t)
  if (g) {
    const n = parseInt(g[2], 10)
    switch ((g[1] || '').toLowerCase()) {
      case 'part': case 'pt': return `Part ${n}`
      case 'cd': case 'disc': case 'disk': return `Disc ${n}`
      default: return `Chapter ${n}`
    }
  }
  return t
}

const noise = [
  /\s*[([]\s*(un)?abridged(\s+edition)?\s*[)\]]/gi,
  /\s*[([]\s*audio\s*book\s*[)\]]/gi,
  /\s*[([][^)\]]*(book|bk\.?|volume|vol\.?|#)\s*\d+[^)\]]*[)\]]/gi,
  /\s*[,:]\s*(book|volume|vol\.?)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*$/gi,
  /\s*[:\-–—]\s*an?\s+([a-z]+\s+){0,2}(novel|novella|thriller|memoir|mystery|romance|romantasy|story|tale|fantasy)\s*$/gi,
]

/** A title without filler: ": A Novel", "(Unabridged)", "(Series, Book 1)". */
export function shortTitle(title: string): string {
  let t = title.trim()
  for (const re of noise) t = t.replace(re, '')
  t = trimChars(t.trim(), ':-–—,').trim()
  return t === '' ? title.trim() : t
}

const discName = /^(?:.*[\s._-])?(?:cd|disc|disk|part|pt)\.?\s*[-_#]?\s*\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?$|^\d{1,3}$/i
export const isDiscName = (name: string) => discName.test(name.trim())

const discSuffix = /[\s,:._-]*[([]?\s*(cd|disc|disk|part|pt)\.?\s*[-_#]?\s*\d{1,3}(\s*(of|\/)\s*\d{1,3})?\s*[)\]]?\s*$/i
export function stripDisc(t: string): string {
  const s = t.replace(discSuffix, '').trim()
  return s === '' ? t : s
}

export function cleanChapterTitle(tag: string | undefined | null, fileTitle: string): string {
  if (tag && tag.trim()) return tag.trim()
  const s = fileTitle.replace(/^[\d\s._-]+/, '').trim()
  return s === '' ? fileTitle : s
}

function parts(s: string): string[] {
  const out: string[] = []
  let cur = '', digits = false
  for (const ch of s.toLowerCase()) {
    const d = ch >= '0' && ch <= '9'
    if (cur === '' || d === digits) cur += ch
    else { out.push(cur); cur = ch }
    digits = d
  }
  if (cur) out.push(cur)
  return out
}

/** "2" before "10". */
export function naturalCompare(a: string, b: string): number {
  const pa = parts(a), pb = parts(b)
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i], y = pb[i]
    let cmp: number
    if (/^\d/.test(x) && /^\d/.test(y)) {
      const nx = x.replace(/^0+/, '') || '0', ny = y.replace(/^0+/, '') || '0'
      cmp = nx.length !== ny.length ? nx.length - ny.length : (nx < ny ? -1 : nx > ny ? 1 : 0)
    } else cmp = x < y ? -1 : x > y ? 1 : 0
    if (cmp !== 0) return cmp
  }
  return pa.length - pb.length
}

const pad = (n: number) => String(n).padStart(2, '0')

export const Fmt = {
  /** 1:02:03 or 12:03. */
  clock(ms: number): string {
    const s = Math.floor(Math.max(ms, 0) / 1000)
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
  },
  /** 6h 12m, 18m, 45s. */
  duration(ms: number): string {
    const totalMin = Math.floor(Math.max(ms, 0) / 60_000)
    const h = Math.floor(totalMin / 60), m = totalMin % 60
    if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`
    if (m > 0) return `${m}m`
    return `${Math.floor(Math.max(ms, 0) / 1000)}s`
  },
  seriesNumber: (n: number) => (Math.round(n) === n ? String(n) : String(n)),
  speed(s: number): string {
    const r = Math.round(s * 100) / 100
    return (Math.round(r * 10) === r * 10 ? r.toFixed(1) : r.toFixed(2)) + '×'
  },
  ago(ms: number): string {
    const diff = ms - Date.now()
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
    const a = Math.abs(diff)
    if (a < 60_000) return 'just now'
    if (a < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute')
    if (a < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour')
    if (a < 30 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), 'day')
    if (a < 365 * 86_400_000) return rtf.format(Math.round(diff / (30 * 86_400_000)), 'month')
    return rtf.format(Math.round(diff / (365 * 86_400_000)), 'year')
  },
  date(ms: number): string {
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  },
  time(ms: number): string {
    return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  },
}

/** A book's narrators one by one ("A, B & C" → A, B, C). */
export function narratorsOf(narrator: string): string[] {
  return narrator.replace(/ and /g, ',').split(/[,&;/]/).map(s => s.trim()).filter(Boolean)
}
