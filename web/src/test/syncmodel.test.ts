import { describe, it, expect } from 'vitest'
import { Canon, SyncKeys, merge, stateToJSON, parseState, emptyState, mergeLogs, logToJSON, parseLog, TOMBSTONE_DAYS, type SyncEntry, type LocalItem, type LogEntry } from '../lib/syncmodel'

// The same cases as Android's SyncMergeTest and iOS's SyncModelTests, so all three follow the same rules.
const fold = 'fold'
const bk = 'thelanternthief|adawren'
const all = new Set(['*', bk])
const pos = (p: number, lp: number) => Canon.obj({ p, lp, d: 3600 })
const e = (v: string | null, t: number, d = 'iphone', o = bk): SyncEntry => ({ v, t, d, o })
const li = (v: string, o = bk, hint = 0, hinted = false): LocalItem => ({ v, o, hint, hinted })
const P = `b/${bk}/pos`

describe('sync', () => {
  it('canonical text is the same whatever the order', () => {
    expect(Canon.of('{ "b" : "x", "a" : 1 }')).toBe('{"a":1,"b":"x"}')
    expect(Canon.obj({ p: 5, n: 'hi "there"' })).toBe(Canon.of('{"n":"hi \\"there\\"","p":5}'))
    expect(Canon.same('{"v":["a","b"]}', Canon.obj({ v: ['a', 'b'] }))).toBe(true)
    expect(Canon.same('{"v":1}', '{"v":2}')).toBe(false)
    expect(Canon.same('{"v":1.0,"u":"a\\/b"}', '{"u":"a/b","v":1}')).toBe(true)
    expect(Canon.same('{"b":true}', Canon.obj({ b: true }))).toBe(true)
    expect(Canon.same('{"b":true}', '{"b":1}')).toBe(false)
  })
  it('same text as Android', () => {
    expect(Canon.obj({ p: 123000, n: 'Saved', c: '' })).toBe('{"c":"","n":"Saved","p":123000}')
    expect(Canon.obj({ si: 5, ce: false })).toBe('{"ce":false,"si":5}')
  })
  it('book keys ignore case, accents and punctuation', async () => {
    expect(SyncKeys.book('The Lantern Thief of Vell', 'Ada Wren', false)).toBe('thelanternthiefofvell|adawren')
    expect(SyncKeys.book('Café: Société', 'Zoë', false)).toBe(SyncKeys.book('cafe societe', 'ZOE', false))
    expect(SyncKeys.book('Saltglass', 'Corin Hale', true)).toBe('x|saltglass|corinhale')
    expect(SyncKeys.book('The Lantern Thief', 'Ada Wren', false, true)).toBe('e|thelanternthief|adawren')
    expect(SyncKeys.book('Saltglass', 'Corin Hale', true, true)).toBe('x|saltglass|corinhale')
    expect(SyncKeys.book('  ', 'Someone', false)).toBeNull()
    expect(await SyncKeys.logFile('a|b')).toMatch(/^log-[0-9a-f]{20}\.json$/)
  })
  it('log file name matches Android', async () => {
    expect(await SyncKeys.logFile('thelanternthief|adawren')).toBe('log-88393465741aa111be93.json')
  })
  it('first sync uploads everything', () => {
    const r = merge({ remote: {}, shadow: {}, local: { [P]: li(pos(1000, 50), bk, 50, true), goal: li(Canon.obj({ d: 30, y: 24 }), '*') }, ownersNow: all, ownersBefore: new Set(), me: fold, now: 100 })
    expect(r.upload).toBe(true)
    expect(r.won).toEqual(new Set([P, 'goal']))
    expect(r.merged[P].t).toBe(50)
    expect(r.merged.goal.t).toBe(0)
    expect(Object.keys(r.apply).length).toBe(0)
  })
  it('a newer place on the other device comes here', () => {
    const r = merge({ remote: { [P]: e(pos(9000, 80), 80) }, shadow: { [P]: e(pos(1000, 50), 50, fold) }, local: { [P]: li(pos(1000, 50), bk, 50, true) }, ownersNow: all, ownersBefore: all, me: fold, now: 100 })
    expect(r.upload).toBe(false)
    expect(r.apply[P].v).toBe(pos(9000, 80))
  })
  it('listening here later beats the other device', () => {
    const r = merge({ remote: { [P]: e(pos(9000, 80), 80) }, shadow: { [P]: e(pos(1000, 50), 50, fold) }, local: { [P]: li(pos(2000, 90), bk, 90, true) }, ownersNow: all, ownersBefore: all, me: fold, now: 100 })
    expect(r.upload).toBe(true)
    expect(Object.keys(r.apply).length).toBe(0)
    expect(r.merged[P].v).toBe(pos(2000, 90))
  })
  it('listening here earlier loses even if synced later', () => {
    const r = merge({ remote: { [P]: e(pos(9000, 80), 80) }, shadow: { [P]: e(pos(1000, 50), 50, fold) }, local: { [P]: li(pos(2000, 70), bk, 70, true) }, ownersNow: all, ownersBefore: all, me: fold, now: 1000 })
    expect(r.merged[P].v).toBe(pos(9000, 80))
    expect(r.apply[P].v).toBe(pos(9000, 80))
  })
  it('marking finished moves the place too', () => {
    const st = (s: number) => Canon.obj({ s, f: 0 })
    const S = `b/${bk}/status`
    const shadow = { [P]: e(pos(9000, 80), 80), [S]: e(st(1), 40) }
    const r = merge({ remote: shadow, shadow, local: { [P]: li(pos(3_600_000, 80), bk, 80, true), [S]: li(st(2)) }, ownersNow: all, ownersBefore: all, me: fold, now: 500 })
    expect(r.merged[P].v).toBe(pos(3_600_000, 80))
    expect(r.merged[S].v).toBe(st(2))
    expect(Object.keys(r.apply).length).toBe(0)
  })
  it('a book that just appeared takes the other device’s place', () => {
    const remote = { [P]: e(pos(9000, 80), 80), [`b/${bk}/status`]: e(Canon.obj({ s: 1, f: 0 }), 60), [`b/${bk}/rating`]: e(Canon.obj({ v: 4 }), 70) }
    const local = { [P]: li(pos(0, 0), bk, 0, true), [`b/${bk}/status`]: li(Canon.obj({ s: 0, f: 0 })), [`b/${bk}/rating`]: li(Canon.obj({ v: 0 })) }
    const r = merge({ remote, shadow: remote, local, ownersNow: all, ownersBefore: new Set(['*']), me: fold, now: 500 })
    expect(r.upload).toBe(false)
    expect(Object.keys(r.apply).length).toBe(3)
  })
  it('bookmarks from both devices are kept', () => {
    const m1 = Canon.obj({ b: bk, p: 100, n: '', c: '' }), m2 = Canon.obj({ b: bk, p: 200, n: '', c: '' })
    const r = merge({ remote: { 'mark/1': e(m1, 10) }, shadow: {}, local: { 'mark/2': li(m2) }, ownersNow: all, ownersBefore: all, me: fold, now: 50 })
    expect(new Set(Object.keys(r.merged))).toEqual(new Set(['mark/1', 'mark/2']))
    expect(r.apply['mark/1'].v).toBe(m1)
    expect(r.upload).toBe(true)
  })
  it('deleting a bookmark here deletes it everywhere', () => {
    const remote = { 'mark/1': e(Canon.obj({ b: bk, p: 100, n: '', c: '' }), 10) }
    const r = merge({ remote, shadow: remote, local: {}, ownersNow: all, ownersBefore: all, me: fold, now: 50 })
    expect(r.merged['mark/1'].v).toBeNull()
    expect(r.merged['mark/1'].t).toBe(50)
    expect(r.upload).toBe(true)
  })
  it('bookmarks of a book not here are never deleted', () => {
    const m1 = Canon.obj({ b: bk, p: 100, n: '', c: '' })
    const remote = { 'mark/1': e(m1, 10) }
    const r = merge({ remote, shadow: remote, local: {}, ownersNow: new Set(['*']), ownersBefore: new Set(['*']), me: fold, now: 50 })
    expect(r.merged['mark/1'].v).toBe(m1)
    expect(r.upload).toBe(false)
    const r2 = merge({ remote, shadow: remote, local: {}, ownersNow: new Set(['*']), ownersBefore: all, me: fold, now: 50 })
    expect(r2.merged['mark/1'].v).toBe(m1)
  })
  it('an unanswered question does not overwrite the other device', () => {
    const shadow = { [P]: e(pos(9000, 80), 80) }
    const r = merge({ remote: shadow, shadow, local: { [P]: li(pos(1000, 95), bk, 95, true) }, ownersNow: all, ownersBefore: all, me: fold, now: 500, frozen: new Set([P]) })
    expect(r.upload).toBe(false)
    expect(r.merged[P].v).toBe(pos(9000, 80))
  })
  it('old deletions are forgotten', () => {
    const old = 1000
    const remote = { 'mark/1': e(null, old) }
    const r = merge({ remote, shadow: remote, local: {}, ownersNow: all, ownersBefore: all, me: fold, now: old + (TOMBSTONE_DAYS + 1) * 86_400_000 })
    expect(r.merged['mark/1']).toBeUndefined()
  })
  it('state file round-trips and reads Android’s format', () => {
    const s = emptyState()
    s.items['mark/1'] = { v: Canon.obj({ p: 1 }), t: 5, d: 'iphone', o: bk }
    s.items['mark/2'] = { v: null, t: 6, d: fold, o: bk }
    s.devices.iphone = { name: 'iPhone', seen: 9 }
    s.owners = [bk]
    const back = parseState(stateToJSON(s))
    expect(back.items).toEqual(s.items)
    expect(back.devices.iphone.name).toBe('iPhone')
    expect(back.owners).toEqual(s.owners)
    const a = parseState('{"app":"Ember","sync":1,"items":{"b/x|y/pos":{"t":12,"d":"a-1","o":"x|y","v":"{\\"d\\":5,\\"lp\\":12,\\"p\\":7}"}},"devices":{"a-1":{"name":"Fold","seen":3}}}')
    expect(a.items['b/x|y/pos'].v).toBe('{"d":5,"lp":12,"p":7}')
    expect(a.devices['a-1'].name).toBe('Fold')
  })
  const le = (u: string, at: number, to = -1): LogEntry => ({ u, d: u.split(':')[0], at, k: 1, p: at * 10, to, s: 100, r: 0 })
  it('logs from both devices interleave', () => {
    const { entries, cleared } = mergeLogs([le('iphone:1', 10), le('iphone:2', 30)], 0, [le('fold:1', 20), le('fold:2', 40)], 0)
    expect(entries.map(x => x.u)).toEqual(['fold:2', 'iphone:2', 'fold:1', 'iphone:1'])
    expect(cleared).toBe(0)
  })
  it('clear all on either device clears both', () => {
    const { entries, cleared } = mergeLogs([le('iphone:1', 10), le('iphone:2', 30)], 25, [le('fold:1', 20), le('fold:2', 40)], 0)
    expect(entries.map(x => x.u)).toEqual(['fold:2', 'iphone:2'])
    expect(cleared).toBe(25)
  })
  it('log keeps the newest 400', () => {
    const local = Array.from({ length: 300 }, (_, i) => le(`fold:${i + 1}`, i + 1))
    const remote = Array.from({ length: 300 }, (_, i) => le(`iphone:${i + 1}`, (i + 1) * 2))
    const { entries } = mergeLogs(remote, 0, local, 0)
    expect(entries.length).toBe(400)
    expect(entries[0].u).toBe('iphone:300')
  })
  it('log file round-trips', () => {
    const f = { bookKey: bk, cleared: 7, entries: [le('fold:1', 10, 99)] }
    const back = parseLog(logToJSON(f))!
    expect(back.bookKey).toBe(bk)
    expect(back.cleared).toBe(7)
    expect(back.entries).toEqual(f.entries)
  })
  it('a deleted highlight is deleted everywhere', () => {
    const note = Canon.obj({ b: bk, k: 'highlight', c: 'epubcfi(/6/4!/4/2,/1:0,/1:20)', t: 'The lantern', co: 'yellow', n: '', ch: 'One', f: 120 })
    const shadow = { 'note/77': e(note, 77, fold) }
    const remote = { 'note/77': e(note, 77, fold) }
    const r = merge({ remote, shadow, local: {}, ownersNow: all, ownersBefore: all, me: fold, now: 200 })
    expect(r.upload).toBe(true)
    expect(r.merged['note/77'].v).toBeNull()
    expect(SyncKeys.deletable('note/77')).toBe(true)
  })
  it('the reading place follows where you read last', () => {
    const read = (f: number, lr: number) => Canon.obj({ c: 'epubcfi(/6/8)', f, lr, x: 'epub' })
    const K = `b/${bk}/read`
    const r = merge({ remote: { [K]: e(read(4000, 90), 90) }, shadow: { [K]: e(read(1000, 50), 50, fold) }, local: { [K]: li(read(2000, 70), bk, 70, true) }, ownersNow: all, ownersBefore: all, me: fold, now: 100 })
    expect(r.apply[K].v).toBe(read(4000, 90))
  })
})

import { matchTitle, lastName, matchScore } from '../lib/ebookmatch'
describe('matching an ebook to an audiobook', () => {
  const score = (et: string, ea: string, bt: string, ba: string) => matchScore(matchTitle(et), lastName(ea), matchTitle(bt), lastName(ba))
  it('titles written differently still match', () => {
    expect(matchTitle('The Lantern Thief: A Novel (Unabridged)')).toBe('lantern thief')
    expect(score('The Lantern Thief', 'Ada Wren', 'Lantern Thief (Unabridged)', 'Ada Wren')).toBe(4)
    expect(score('Pride and Prejudice', 'Jane Austen', 'Pride & Prejudice', 'Jane Austen')).toBeGreaterThanOrEqual(2)
    expect(score('Fourth Wing', 'Rebecca Yarros', 'Fourth Wing (The Empyrean, Book 1)', 'Rebecca Yarros')).toBeGreaterThanOrEqual(3)
  })
  it('different books do not match', () => {
    expect(score('Iron Flame', 'Rebecca Yarros', 'Fourth Wing', 'Rebecca Yarros')).toBeLessThan(2)
    expect(score('It', 'Stephen King', 'It Ends with Us', 'Colleen Hoover')).toBeLessThan(2)
    expect(lastName('Charlotte Brontë')).toBe('bronte')
  })
})
