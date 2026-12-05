// Screenshots of the demo library in a real browser (Chromium), on a computer and a phone.
// Usage: node ci/shots.mjs <base url> <out dir> [names...]
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import fs from 'node:fs'

const base = process.argv[2] || 'http://localhost:4173/'
const out = process.argv[3] || 'shots'
const only = process.argv.slice(4)
fs.mkdirSync(out, { recursive: true })

const WIDE = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const shots = [
  ['w-01-home', WIDE, 'home', {}],
  ['w-02-books', WIDE, 'books', {}],
  ['w-03-books-series', WIDE, 'books', { booksView: 1 }],
  ['w-04-books-narrators', WIDE, 'books', { booksView: 2, byNarrator: true }],
  ['w-05-book-page', WIDE, 'book/demo-0', {}],
  ['w-06-series', WIDE, 'series/The%20Vell%20Cycle', {}],
  ['w-07-log', WIDE, 'log/demo-0', {}],
  ['w-08-marks', WIDE, 'marks/demo-0', {}],
  ['w-09-you', WIDE, 'you', {}],
  ['w-10-podcasts', WIDE, 'podcasts', {}],
  ['w-11-search', WIDE, 'search?q=lantern', {}],
  ['w-12-settings', WIDE, 'settings', {}],
  ['w-13-sources', WIDE, 'sources', {}],
  ['w-14-light', WIDE, 'home', { appearance: 'light' }],
  ['p-01-home', PHONE, 'home', {}],
  ['p-02-player', PHONE, 'player', {}],
  ['p-03-book', PHONE, 'book/demo-0', {}],
  ['p-04-books', PHONE, 'books', {}],
  ['w-15-books-ebooks', WIDE, 'books', { booksFilters: 'ebooks' }],
  ['w-16-ebook-page', WIDE, 'book/demo-ebook-comic', {}],
  ['w-17-reader', WIDE, 'read/demo-0', {}],
  ['w-18-reader-comic', WIDE, 'read/demo-ebook-comic', {}],
  ['p-05-reader', PHONE, 'read/demo-0', {}],
  ['p-06-reader-fb2', PHONE, 'read/demo-ebook-notes', {}],
]

const browser = await chromium.launch()
const errors = []
for (const [name, vp, route, set] of shots) {
  if (only.length && !only.some(o => name.includes(o))) continue
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2, colorScheme: set.appearance === 'light' ? 'light' : 'dark', isMobile: vp === PHONE, hasTouch: vp === PHONE })
  const page = await ctx.newPage()
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`))
  page.on('console', m => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`) })
  await page.goto(base + '?demo#/home')
  await page.waitForSelector('.brand, .tabs', { timeout: 15000 })
  await page.waitForTimeout(800)
  await page.evaluate(s => {
    const k = 'ember-demo.settings'
    const cur = JSON.parse(localStorage.getItem(k) || '{}')
    localStorage.setItem(k, JSON.stringify({ ...cur, booksView: 0, byNarrator: false, booksFilters: '', appearance: 'system', ...s }))
  }, set)
  await page.goto(base + '?demo#/' + route)
  await page.reload()
  await page.waitForSelector('.brand, .tabs', { timeout: 15000 })
  await page.waitForTimeout(route.startsWith('read/') ? 4000 : 1500)
  await page.screenshot({ path: `${out}/${name}.png` })
  await ctx.close()
}
await browser.close()
fs.writeFileSync(`${out}/errors.txt`, errors.join('\n'))
console.log(errors.length ? errors.join('\n') : 'no errors')
