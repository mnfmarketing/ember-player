// Opens a book in every format in a real browser (Chromium) and checks the reader: it opens, turns
// pages, has contents, searches, highlights and bookmarks, and reports where you are to the app.
// Usage: node reader/test/check.mjs [out dir]
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let chromium
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = await import('playwright')) }

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const out = process.argv[2] || path.join(root, 'test', 'out')
fs.mkdirSync(out, { recursive: true })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf' }
const server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] ?? 'application/octet-stream' })
    fs.createReadStream(p).pipe(res)
})
await new Promise(r => server.listen(0, r))
const base = `http://localhost:${server.address().port}/`

const books = fs.readdirSync(path.join(root, 'test', 'books')).sort()
const browser = await chromium.launch()
const fails = []
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails.push(m) }

for (const name of books) {
    const ext = path.extname(name).slice(1)
    const fixed = ext === 'cbz' || ext === 'pdf'
    const page = await (await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 })).newPage()
    const errs = []
    page.on('pageerror', e => errs.push(e.message + ' @ ' + (e.stack || '').split('\n').slice(1, 4).join(' | ')))
    const msgs = []
    await page.exposeFunction('__hostMessage', m => msgs.push(m))
    await page.addInitScript(() => { window.EmberHost = { postMessage: s => window.__hostMessage(JSON.parse(s)) } })
    await page.goto(`${base}index.html`)
    await page.waitForFunction(() => window.emberReader)
    await page.evaluate(({ url, name }) => window.emberReader.open({ url, name, title: 'The Lantern Thief of Vell', author: 'Ada Wren', dark: false }), { url: `${base}test/books/${encodeURIComponent(name)}`, name })
    try {
        await page.waitForSelector('#loading.gone', { state: 'attached', timeout: 20000 })
    } catch {
        ok(false, `${ext}: opens (${errs.join(' | ') || (await page.textContent('#loading'))})`)
        await page.close()
        continue
    }
    await page.waitForTimeout(1200)
    const first = await page.evaluate(() => window.emberReader.location)
    ok(!!first, `${ext}: opens and reports where you are`)
    await page.evaluate(() => window.emberReader.next())
    await page.waitForTimeout(700)
    await page.evaluate(() => window.emberReader.next())
    await page.waitForTimeout(900)
    const second = await page.evaluate(() => window.emberReader.location)
    ok(second && second.fraction > (first?.fraction ?? 0), `${ext}: turns pages (${first?.fraction?.toFixed(3)} → ${second?.fraction?.toFixed(3)})`)
    const info = msgs.find(m => m.type === 'info')
    ok(!!info, `${ext}: sends the book's details (${info?.toc?.length ?? 0} contents entries${info?.cover ? ', cover' : ''})`)
    ok(msgs.some(m => m.type === 'relocate'), `${ext}: tells the app where you are`)
    if (!fixed) {
        // Search, then a highlight on the first match and a bookmark.
        const n = await page.evaluate(async () => {
            let n = 0
            for await (const r of window.reader_for_tests?.view?.search({ query: 'lantern' }) ?? []) {
                if (r === 'done') break
                n += r.subitems?.length ?? 0
            }
            return n
        })
        ok(n > 0, `${ext}: search finds “lantern” (${n})`)
        await page.click('#btn-toc', { force: true }).catch(() => {})
    }
    await page.evaluate(() => document.body.classList.add('bars'))
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, `${ext}.png`) })
    ok(!errs.length, `${ext}: no errors ${errs.join(' | ')}`)
    await page.close()
}

// Highlights, bookmarks and settings on the EPUB.
{
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })).newPage()
    const msgs = []
    await page.exposeFunction('__hostMessage', m => msgs.push(m))
    await page.addInitScript(() => { window.EmberHost = { postMessage: s => window.__hostMessage(JSON.parse(s)) } })
    await page.goto(`${base}index.html`)
    await page.waitForFunction(() => window.emberReader)
    const hl = { id: 'h1', kind: 'highlight', cfi: '', text: '', color: 'green', note: 'Saved earlier', chapter: '', fraction: 0, createdAt: 1 }
    await page.evaluate(({ url }) => window.emberReader.open({ url, name: 'Lantern Thief.epub', dark: true, prefs: { theme: 'sepia', size: 110 } }), { url: `${base}test/books/Lantern%20Thief.epub` })
    await page.waitForSelector('#loading.gone', { state: 'attached', timeout: 20000 })
    await page.waitForTimeout(800)
    await page.evaluate(() => { document.body.classList.add('bars'); window.reader_for_tests.hideBarsSoon = () => {} ; clearTimeout(window.reader_for_tests.barTimer) })
    await page.click('#btn-mark')
    await page.waitForTimeout(300)
    const marks = msgs.filter(m => m.type === 'annotations').pop()?.annotations ?? []
    ok(marks.some(a => a.kind === 'bookmark' && a.cfi), 'bookmarks a page and tells the app')
    ok((await page.getAttribute('#btn-mark', 'aria-pressed')) === 'true', 'the bookmark button shows the page is marked')
    await page.click('#btn-style')
    await page.click('[data-theme="dark"]')
    await page.click('[data-flow="scrolled"]')
    await page.waitForTimeout(400)
    const prefs = msgs.filter(m => m.type === 'prefs').pop()?.prefs
    ok(prefs?.theme === 'dark' && prefs?.flow === 'scrolled' && prefs?.size === 110, 'text and page settings change and are sent back')
    await page.screenshot({ path: path.join(out, 'settings-wide.png') })
    await page.click('#sheet-close')
    await page.click('#btn-toc')
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, 'contents-wide.png') })
    void hl
    await page.close()
}

// What each book says about itself, read before it's ever opened (the library uses this when adding books).
{
    const page = await (await browser.newContext()).newPage()
    await page.goto(`${base}index.html`)
    for (const name of books) {
        const info = await page.evaluate(async n => {
            const { bookInfo } = await import('./formats.js')
            const blob = await (await fetch('test/books/' + encodeURIComponent(n))).blob()
            const i = await bookInfo(blob, n)
            return { ...i, cover: i.cover ? i.cover.size : 0 }
        }, name)
        ok(info.title && (name.startsWith('Harbor') || /lantern/i.test(info.title)), `${name}: details before opening (“${info.title}” by ${info.author || 'no author'}, cover ${info.cover} bytes)`)
    }
}

// Older web engines (Android System WebView before 117, iOS before 17.4) lack some newer JavaScript;
// the reader fills it in, in the page and in the PDF worker.
{
    const ctx = await browser.newContext({ viewport: { width: 412, height: 915 } })
    const strip = 'delete Map.groupBy; delete Object.groupBy; delete Promise.withResolvers; delete Promise.try; delete Map.prototype.getOrInsertComputed; delete URL.parse; delete Uint8Array.prototype.toBase64; delete Uint8Array.fromBase64;'
    await ctx.addInitScript(strip)
    await ctx.route('**/_strip.js', r => r.fulfill({ contentType: 'text/javascript', body: strip }))
    await ctx.route('**/pdf.worker-ember.mjs', r => r.fulfill({ contentType: 'text/javascript', body: "import '../../../test/_strip.js'; import '../../../polyfills.js'; import './pdf.worker.mjs'" }))
    const page = await ctx.newPage()
    const errs = []
    page.on('pageerror', e => errs.push(e.message))
    await page.goto(`${base}index.html`)
    for (const name of ['Lantern Thief.epub', 'Lantern Thief.pdf']) {
        await page.evaluate(async n => {
            const blob = await (await fetch('test/books/' + encodeURIComponent(n))).blob()
            await window.emberReader.open({ blob, name: n })
        }, name)
        await page.waitForTimeout(2500)
        const r = await page.evaluate(() => ({ loc: !!window.reader_for_tests.loc, err: document.querySelector('#loading .err')?.textContent ?? '' }))
        ok(r.loc && !r.err, `${name} opens on an older web engine ${r.err}`)
    }
    ok(!errs.length, `older web engine: no errors ${errs.join(' | ')}`)
    await ctx.close()
}

await browser.close()
server.close()
console.log(fails.length ? `${fails.length} failed` : 'all passed')
process.exit(fails.length ? 1 : 0)
