// Does an ebook go with an audiobook? The same rules as the phones (EbookMatch.kt): titles compared
// without "(Unabridged)", subtitles, punctuation or a leading "The"; the author's last name breaks ties.
// Scores: 3 same title, 2 one contains the other, 1 most words shared; +1 same author.

const strip = (s: string) => s.normalize('NFD').replace(/\p{M}+/gu, '')

export function matchTitle(s: string): string {
  const main = strip(s).replace(/\s*[([][^)\]]*[)\]]/g, '').split(':')[0].split(' - ')[0]
  return main.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(the|a|an)\s+/, '')
}

export function lastName(author: string): string {
  const first = author.split(/[,&;]/)[0] ?? ''
  const words = strip(first).toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').trim().split(/\s+/)
  return words[words.length - 1] ?? ''
}

export function matchScore(et: string, ea: string, bt: string, ba: string): number {
  if (!et || !bt) return 0
  let s = 0
  if (et === bt) s = 3
  else if ((et.length >= 4 && bt.includes(et)) || (bt.length >= 4 && et.includes(bt))) s = 2
  else {
    const a = new Set(et.split(' ').filter(w => w.length > 2))
    const b = new Set(bt.split(' ').filter(w => w.length > 2))
    const both = [...a].filter(w => b.has(w)).length
    if (a.size && b.size && both * 3 >= Math.max(a.size, b.size) * 2) s = 1
  }
  if (s > 0 && ea && ea === ba) s++
  return s
}
