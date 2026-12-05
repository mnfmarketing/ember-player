// Plays the demo in a real browser and checks the player, bookmarks, the listening log, stats and sync.
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
const base = process.argv[2] || 'http://localhost:4173/'
const fails = []
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails.push(m) }

// On CI, Google Chrome (Playwright's own Chromium can't play AAC, which M4B audiobooks use).
const browser = await chromium.launch({ channel: process.env.EMBER_CHROME || undefined, args: ['--autoplay-policy=no-user-gesture-required'] })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
const errs = []
page.on('pageerror', e => errs.push(e.message))
await page.goto(base + '?demo#/home')
await page.waitForFunction(() => window.__ember?.player?.loaded, null, { timeout: 15000 })
const E = (fn, arg) => page.evaluate(fn, arg)

ok(await E(() => __ember.player.loaded.id === 'demo-0'), 'the last book opens in the player')
const start = await E(() => __ember.player.positionMs)
await page.click('.playbtn')
await page.waitForTimeout(3500)
const s1 = await E(() => ({ playing: __ember.player.isPlaying, pos: __ember.player.positionMs, t: __ember.player.el.currentTime, err: __ember.player.error }))
ok(s1.playing && s1.pos > start + 1500, `plays and moves (${start} → ${s1.pos}, ${s1.err ?? 'no error'})`)
await page.keyboard.press('ArrowRight')
await page.waitForTimeout(600)
const s2 = await E(() => __ember.player.positionMs)
ok(s2 > s1.pos + 25000, `skip forward 30s with the keyboard (${s1.pos} → ${s2})`)
await E(() => __ember.player.nextChapter())
await page.waitForTimeout(1500)
const s3 = await E(() => ({ ci: __ember.player.chapterIndex, t: __ember.player.el.src }))
ok(s3.ci === 2 && s3.t.includes('tone3'), `next chapter goes to the next file (${s3.ci}, ${s3.t.split('/').pop()})`)
await E(() => __ember.player.setSpeed(1.5))
ok(await E(() => __ember.player.el.playbackRate === 1.5 && __ember.library.book('demo-0').speed === 1.5), 'speed changes and is kept with the book')
await page.keyboard.press('b')
await page.waitForTimeout(300)
ok(await E(() => __ember.library.bookmarks('demo-0').length === 2), 'B adds a bookmark')
await page.keyboard.press(' ')
await page.waitForTimeout(500)
const log = await E(() => __ember.library.listenLog('demo-0').slice(0, 4).map(e => e.kind))
ok(!(await E(() => __ember.player.isPlaying)) && log[0] === 2 && log.includes(1), `space pauses; the log has play and pause (${log})`)
ok(await E(() => __ember.library.book('demo-0').positionMs >= 165000), 'the place is saved')

// Sync against a stand-in for Drive: send, then another "device" moves the place.
const r = await E(async () => {
  const { sync, settings, library, MemoryRemote } = __ember
  const remote = new MemoryRemote()
  sync.testRemote = remote
  settings.set('syncOn', true)
  await sync.syncNow()
  const state = JSON.parse(remote.files.get('state.json').text)
  const key = 'b/thelanternthiefofvell|adawren/pos'
  const has = !!state.items[key] && Object.keys(remote.files).length >= 0
  const logs = [...remote.files.keys()].filter(k => k.startsWith('log-')).length
  // The Fold listens to Moth & Meridian later.
  const k2 = 'b/mothmeridian|maraellison/pos'
  const now = Date.now() + 1000
  state.items[k2] = { v: JSON.stringify({ d: 270, lp: now, p: 100000 }), t: now, d: 'a-fold', o: 'mothmeridian|maraellison' }
  state.items['mark/123'] = { v: JSON.stringify({ b: 'thelanternthiefofvell|adawren', c: 'Lanterns', n: 'From the Fold', p: 5000 }), t: now, d: 'a-fold', o: 'thelanternthiefofvell|adawren' }
  await remote.write('state.json', JSON.stringify(state))
  await sync.syncNow()
  return { has, logs, moth: library.book('demo-2').positionMs, marks: library.bookmarks('demo-0').map(m => m.note), err: sync.error }
})
ok(r.has && r.logs > 0, `sync sends places and listening logs (${r.logs} log files)`)
ok(r.moth === 100000, `a place from another device arrives (${r.moth})`)
ok(r.marks.includes('From the Fold'), 'a bookmark from another device arrives')
ok(!r.err, `no sync error (${r.err || 'none'})`)

// The ebook reader: the first book's EPUB opens where you left off, turns pages, and Ember keeps the place.
await page.goto(base + '?demo#/read/demo-0')
const reader = () => page.frame({ url: /reader\/index\.html/ })
await page.waitForFunction(() => document.querySelector('.readerscreen iframe'), null, { timeout: 10000 })
await page.waitForTimeout(500)
let rf = reader()
ok(!!rf, 'the reader opens in Ember')
if (rf) {
  await rf.waitForFunction(() => window.reader_for_tests?.loc?.cfi, null, { timeout: 20000 }).catch(() => {})
  const before = await rf.evaluate(() => window.reader_for_tests?.loc?.fraction ?? -1)
  ok(before >= 0, `the EPUB opens (${Math.round(before * 100)}% in)`)
  for (let i = 0; i < 4; i++) { await rf.evaluate(() => window.emberReader.next()); await page.waitForTimeout(350) }
  await page.waitForTimeout(800)
  const saved = await E(() => { const b = __ember.library.book('demo-0'); return { cfi: b.readCfi, f: b.readFraction, at: b.lastReadAt } })
  ok(!!saved.cfi && saved.at > Date.now() - 60_000, `the reading place is saved with the book (${saved.cfi?.slice(0, 40)}, ${Math.round(saved.f * 100)}%)`)
  const drawn = await rf.evaluate(() => window.reader_for_tests.annotations.length)
  ok(drawn >= 1, `the book's highlights come into the reader (${drawn})`)
  // A highlight made in the reader comes back to Ember.
  await rf.evaluate(() => {
    const r = window.reader_for_tests
    r.annotations.push({ id: 'h-test', kind: 'highlight', cfi: r.loc.cfi, text: 'Test highlight', color: 'green', note: 'from the check', chapter: '', fraction: r.loc.fraction, createdAt: Date.now() })
    r.saveAnnotations()
  })
  await page.waitForTimeout(500)
  ok(await E(() => __ember.library.notes('demo-0').some(n => n.note === 'from the check')), 'a highlight made in the reader is kept in Ember')
}
// A book that's only an ebook (a comic) opens too, and its progress shows like a book's.
await page.goto(base + '?demo#/read/demo-ebook-comic')
await page.waitForTimeout(1500)
rf = reader()
if (rf) {
  await rf.waitForFunction(() => window.reader_for_tests?.loc, null, { timeout: 20000 }).catch(() => {})
  await rf.evaluate(() => window.emberReader.next())
  await page.waitForTimeout(1200)
}
const comic = await E(() => { const b = __ember.library.book('demo-ebook-comic'); return { p: b.positionMs, f: b.readFraction, s: b.status } })
ok(!!rf && comic.f > 0 && comic.p === Math.round(comic.f * 10000) && comic.s === 1, `a comic opens and its progress shows on the book (${Math.round(comic.f * 100)}%)`)
// Play on a book that's only an ebook opens the reader instead.
await page.goto(base + '?demo#/home')
await page.waitForTimeout(500)
await E(() => __ember.player.playBook('demo-ebook-notes'))
await page.waitForTimeout(500)
ok(await page.evaluate(() => location.hash.startsWith('#/read/demo-ebook-notes')), 'Play on an ebook opens it in the reader')
// Sync carries the reading place and highlights.
const rs = await E(async () => {
  const { sync, MemoryRemote } = __ember
  const remote = sync.testRemote ?? new MemoryRemote()
  sync.testRemote = remote
  await sync.syncNow()
  const st = JSON.parse(remote.files.get('state.json').text)
  return { read: !!st.items['b/thelanternthiefofvell|adawren/read'], notes: Object.keys(st.items).filter(k => k.startsWith('note/')).length, ebookKey: !!st.items['b/e|harborcomics|adawren/status'] }
})
ok(rs.read && rs.notes >= 2 && rs.ebookKey, `sync sends the reading place, highlights and ebook-only books (${JSON.stringify(rs)})`)

// Adding an ebook on its own: Ember suggests the audiobook it goes with, and attaching it works.
const add = await E(async () => {
  const { scans, library } = __ember
  const blob = await (await fetch('./demo/lantern-thief.epub')).blob()
  const n = await scans.addFiles([new File([blob], 'The Lantern Thief.epub', { type: 'application/epub+zip' })])
  const offer = scans.offers[0]
  const r = { n, ebookId: offer?.ebookId, matches: offer?.matches.map(b => b.id) ?? [] }
  if (offer) await scans.attach(offer.ebookId, 'demo-0')
  return { ...r, gone: !library.book(r.ebookId), ref: library.book('demo-0').ebook }
})
ok(add.n === 1 && add.matches[0] === 'demo-0', `an added ebook suggests its audiobook (${JSON.stringify(add.matches)})`)
ok(add.gone && add.ref?.startsWith('file:'), `attaching puts the ebook with the audiobook (${add.ref})`)
ok(!errs.length, `no page errors ${errs.join(' | ')}`)
await browser.close()
console.log(fails.length ? `${fails.length} failed` : 'all passed')
process.exit(fails.length ? 1 : 0)
