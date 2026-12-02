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
ok(!errs.length, `no page errors ${errs.join(' | ')}`)
await browser.close()
console.log(fails.length ? `${fails.length} failed` : 'all passed')
process.exit(fails.length ? 1 : 0)
