// Colors from covers, and the deep/soft tints the book page and player use (the same math as the phones).

export function hsb(hex: number): [number, number, number] {
  const r = ((hex >> 16) & 255) / 255, g = ((hex >> 8) & 255) / 255, b = (hex & 255) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
    if (h < 0) h += 1
  }
  return [h, max === 0 ? 0 : d / max, max]
}

export function fromHsb(h: number, s: number, v: number): string {
  const i = Math.floor(h * 6), f = h * 6 - i
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s)
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6]
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`
}

export const hexCss = (hex: number) => '#' + hex.toString(16).padStart(6, '0')

/** A cover's color made deep enough for white text on top. */
export function deep(hex: number | null | undefined): string {
  if (hex == null) return '#1c3a38'
  let [h, s, b] = hsb(hex)
  b = Math.min(b, 0.42)
  s = Math.min(Math.max(s, 0.25), 0.75)
  return fromHsb(h, s, b)
}

/** The lighter tint for text and details on a deep cover background. */
export function soft(hex: number | null | undefined): string {
  if (hex == null) return '#b9d6d2'
  const [h, s0] = hsb(hex)
  return fromHsb(h, Math.min(s0, 0.35), 0.92)
}

/** The playing book's accent. */
export function bookAccent(hex: number, dark: boolean): string {
  const [h, s] = hsb(hex)
  return fromHsb(h, Math.max(s, 0.45), dark ? 0.95 : 0.62)
}

export function fixedAccent(hex: number, dark: boolean): string {
  if (dark) return hexCss(hex)
  const [h, s, b] = hsb(hex)
  return fromHsb(h, Math.max(s, 0.5), Math.min(b, 0.68))
}

/** The cover's main color: the most common lively color in a small copy of it. */
export async function dominantColor(blob: Blob): Promise<number | null> {
  try {
    const bmp = await createImageBitmap(blob, { resizeWidth: 32, resizeHeight: 32, resizeQuality: 'low' } as any)
    const c = new OffscreenCanvas(32, 32)
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0, 32, 32)
    const d = ctx.getImageData(0, 0, 32, 32).data
    const buckets = new Map<number, { n: number; r: number; g: number; b: number; w: number }>()
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2]
      const [, s, v] = hsb((r << 16) | (g << 8) | b)
      const w = 0.25 + s * (v > 0.15 ? 1 : 0.2)
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
      const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0, w: 0 }
      e.n++; e.r += r; e.g += g; e.b += b; e.w += w
      buckets.set(key, e)
    }
    let best: { n: number; r: number; g: number; b: number; w: number } | null = null
    for (const e of buckets.values()) if (!best || e.w > best.w) best = e
    if (!best) return null
    return (Math.round(best.r / best.n) << 16) | (Math.round(best.g / best.n) << 8) | Math.round(best.b / best.n)
  } catch {
    return null
  }
}

export interface ThemeDef { id: string; name: string; dark: [number, number] | null; light: [number, number] | null; darkAccent: number; lightAccent: number }

export const THEMES: ThemeDef[] = [
  { id: 'ember', name: 'Ember', dark: null, light: null, darkAccent: 0xff8a3d, lightAccent: 0xe87a2e },
  { id: 'paper', name: 'Paper', dark: [32, 0.22], light: [40, 0.62], darkAccent: 0xe0b072, lightAccent: 0x8c5a26 },
  { id: 'midnight', name: 'Midnight', dark: [224, 0.38], light: [220, 0.62], darkAccent: 0x86a9ff, lightAccent: 0x2d59b5 },
  { id: 'slate', name: 'Slate', dark: [210, 0.16], light: [210, 0.3], darkAccent: 0x8db4da, lightAccent: 0x3d6890 },
  { id: 'graphite', name: 'Graphite', dark: [0, 0], light: [0, 0], darkAccent: 0xf0a04b, lightAccent: 0xb0560f },
  { id: 'forest', name: 'Forest', dark: [150, 0.26], light: [140, 0.36], darkAccent: 0x7fcb9a, lightAccent: 0x2e7d4f },
  { id: 'ocean', name: 'Ocean', dark: [188, 0.36], light: [186, 0.5], darkAccent: 0x5ccbc9, lightAccent: 0x137c80 },
]

export const SWATCHES: [string, number][] = [
  ['Orange', 0xf2a65a], ['Red', 0xe5574c], ['Amber', 0xf5b841], ['Gold', 0xd4b04a],
  ['Green', 0x6cc48a], ['Teal', 0x3fbdb3], ['Blue', 0x5b9bf0], ['Steel', 0x93a6bb],
]

const hsl = (h: number, s: number, l: number) => `hsl(${h} ${Math.round(s * 100)}% ${(l * 100).toFixed(1)}%)`

/** The page colors for a theme. */
export function paletteOf(id: string, dark: boolean, trueBlack: boolean) {
  const t = THEMES.find(x => x.id === id) ?? THEMES[0]
  const def = dark ? t.dark : t.light
  let bg: string, surface: string, high: string
  if (!def) {
    bg = dark ? '#0f0f10' : '#f2f2f7'
    surface = dark ? '#1c1c1e' : '#ffffff'
    high = dark ? '#2c2c2e' : '#e5e5ea'
  } else if (dark) {
    bg = hsl(def[0], def[1], 0.065); surface = hsl(def[0], def[1], 0.115); high = hsl(def[0], def[1], 0.16)
  } else {
    bg = hsl(def[0], def[1], 0.945); surface = hsl(def[0], def[1], 0.985); high = hsl(def[0], def[1] * 0.95, 0.9)
  }
  if (dark && trueBlack) bg = '#000'
  return { bg, surface, high, accent: dark ? t.darkAccent : t.lightAccent }
}
