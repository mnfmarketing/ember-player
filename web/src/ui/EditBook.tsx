import { useEffect, useState } from 'react'
import { Search as SearchIcon, Loader2, Image as ImageIcon, Plus, Trash2, Play, Check } from 'lucide-react'
import { library } from '../lib/library'
import { player } from '../lib/player'
import { putCover } from '../lib/db'
import { dominantColor } from '../lib/colors'
import { useWatch } from '../lib/signal'
import { Fmt, shortTitle } from '../lib/names'
import * as Info from '../lib/bookinfo'
import { isExternal, newBook, STATUS_IN_PROGRESS, type Book } from '../lib/model'
import { Cover, PageHead, Sheet, Item, toast } from './kit'
import { back, go, bookPath } from './router'
import { appName } from './BookBits'

// Edit a book's details (or find them in the catalog), and its chapters.

export function EditBook({ id, find }: { id: string; find: boolean }) {
  useWatch(library)
  const b = library.book(id)
  const [f, setF] = useState<Partial<Book>>(() => ({ ...b }))
  const [finding, setFinding] = useState(find)
  if (!b) return null
  const set = (k: keyof Book, v: any) => setF(x => ({ ...x, [k]: v }))
  const save = async () => {
    await library.updateBook(id, {
      title: (f.title ?? '').trim() || b.title, author: (f.author ?? '').trim(), narrator: (f.narrator ?? '').trim(), series: (f.series ?? '').trim(),
      seriesIndex: f.seriesIndex ?? null, desc: f.desc ?? '', skipIntroSec: f.skipIntroSec ?? 0, skipOutroSec: f.skipOutroSec ?? 0, userEdited: true,
      externalApp: f.externalApp ?? b.externalApp, externalLink: f.externalLink ?? b.externalLink, positionMs: isExternal(b) ? f.positionMs ?? b.positionMs : b.positionMs,
    })
    player.reloadInfo()
    toast('Saved')
    back(bookPath(id))
  }
  const pickCover = () => {
    const i = document.createElement('input')
    i.type = 'file'; i.accept = 'image/*'
    i.onchange = async () => {
      const file = i.files?.[0]
      if (!file) return
      const cid = `c-${id}-${Date.now().toString(36)}`
      await putCover(cid, file)
      await library.updateBook(id, { cover: cid, coverColor: await dominantColor(file) })
      player.reloadInfo()
    }
    i.click()
  }
  const field = (label: string, k: keyof Book, ph = '') => (
    <label className="item" style={{ gap: 16 }}><span className="muted" style={{ width: 110, flex: 'none' }}>{label}</span>
      <input className="field" value={String(f[k] ?? '')} placeholder={ph} onChange={e => set(k, e.target.value)} /></label>
  )
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <PageHead title="Edit info" backTo={bookPath(id)}>
        <button className="btn small" onClick={() => setFinding(true)}><SearchIcon size={15} /> Find book info</button>
        <button className="btn small primary" onClick={save}>Save</button>
      </PageHead>
      <div className="row" style={{ gap: 18, marginBottom: 18, alignItems: 'flex-end' }}>
        <Cover cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} style={{ width: 120 }} />
        <button className="btn small" onClick={pickCover}><ImageIcon size={15} /> Change cover</button>
      </div>
      <div className="list">
        {field('Title', 'title')}
        {field('Author', 'author')}
        {field('Narrator', 'narrator', 'Names, separated by commas')}
        {field('Series', 'series')}
        <label className="item" style={{ gap: 16 }}><span className="muted" style={{ width: 110, flex: 'none' }}>Book number</span>
          <input className="field" type="number" step="0.5" value={f.seriesIndex ?? ''} onChange={e => set('seriesIndex', e.target.value === '' ? null : parseFloat(e.target.value))} /></label>
      </div>
      <div className="listhead">Description</div>
      <textarea className="field" style={{ minHeight: 140 }} value={f.desc ?? ''} onChange={e => set('desc', e.target.value)} />
      {!isExternal(b) ? (
        <>
          <div className="listhead">Every file’s repeated intro and outro</div>
          <div className="list">
            <label className="item"><span className="grow">Skip at the start of each file</span><input className="field" style={{ width: 90 }} type="number" min={0} value={f.skipIntroSec ?? 0} onChange={e => set('skipIntroSec', Math.max(0, +e.target.value))} /> <span className="small muted">sec</span></label>
            <label className="item"><span className="grow">Skip at the end of each file</span><input className="field" style={{ width: 90 }} type="number" min={0} value={f.skipOutroSec ?? 0} onChange={e => set('skipOutroSec', Math.max(0, +e.target.value))} /> <span className="small muted">sec</span></label>
          </div>
          <div className="list" style={{ marginTop: 14 }}><Item title="Edit chapters" chevron onClick={() => go(`chapters/${encodeURIComponent(id)}`)} /></div>
        </>
      ) : (
        <>
          <div className="listhead">In another app</div>
          <div className="list">
            <label className="item" style={{ gap: 16 }}><span className="muted" style={{ width: 110 }}>App</span>
              <select className="field" value={f.externalApp ?? ''} onChange={e => set('externalApp', e.target.value)}>
                {['AUDIBLE', 'LIBBY', 'SPOTIFY', 'CHIRP', 'GOOGLE', 'APPLE', 'EVERAND', 'HOOPLA', 'OTHER'].map(a => <option key={a} value={a}>{appName(a)}</option>)}
              </select></label>
            {field('Link', 'externalLink', 'https://…')}
            <label className="item" style={{ gap: 16 }}><span className="muted" style={{ width: 110 }}>Progress</span>
              <input type="range" min={0} max={100} value={f.positionMs ?? 0} onChange={e => set('positionMs', +e.target.value)} /><span style={{ width: 44 }}>{f.positionMs ?? 0}%</span></label>
          </div>
        </>
      )}
      {finding && <FindInfo b={b} onClose={() => setFinding(false)} onPick={async m => {
        setF(x => ({ ...x, title: m.title, author: m.authors.split(',')[0] || x.author, narrator: m.narrators || x.narrator, series: m.series || x.series, seriesIndex: m.seriesIndex ?? x.seriesIndex, desc: m.description || x.desc }))
        if (m.coverURL && (!b.cover || confirm('Use the catalog’s cover too?'))) {
          try {
            const blob = await (await fetch(m.coverURL)).blob()
            const cid = `c-${id}-${Date.now().toString(36)}`
            await putCover(cid, blob)
            await library.updateBook(id, { cover: cid, coverColor: await dominantColor(blob) })
          } catch { toast('The cover couldn’t be downloaded.') }
        }
        if (m.asin) localStorage.setItem(`ember.asin.${id}`, m.asin)
        setFinding(false)
        toast('Filled in. Check it over, then Save.')
      }} />}
    </div>
  )
}

function FindInfo({ b, onClose, onPick }: { b: Book; onClose: () => void; onPick: (m: Info.Match) => void }) {
  const [q, setQ] = useState(`${Info.cleanTitle(b.title)} ${b.author}`.trim())
  const [res, setRes] = useState<Info.Match[] | null>(null)
  const [err, setErr] = useState('')
  const run = (keywords?: string) => {
    setRes(null); setErr('')
    Info.search(b.title, b.author, keywords).then(setRes, e => setErr(e?.message ?? String(e)))
  }
  useEffect(() => run(), [])
  const sure = res ? Info.confident(b, res) : null
  return (
    <Sheet title="Find book info" onClose={onClose}>
      <form className="search" style={{ marginBottom: 12 }} onSubmit={e => { e.preventDefault(); run(q) }}>
        <SearchIcon size={18} className="faint" /><input value={q} onChange={e => setQ(e.target.value)} aria-label="Search the catalog" />
      </form>
      {err && <p className="muted">{err}</p>}
      {!res && !err && <p className="muted"><Loader2 size={16} className="spin" /> Searching Audible’s catalog…</p>}
      {res && !res.length && <p className="muted">Nothing found. Try fewer words.</p>}
      {res && res.length > 0 && (
        <div className="list">
          {res.map(m => (
            <button key={m.asin || m.title} className="item" onClick={() => onPick(m)}>
              <Cover cover={m.coverURL} title={m.title} style={{ width: 54 }} radius={6} />
              <span className="grow">
                <div style={{ fontWeight: 600 }}>{m.title}{m === sure && <span className="small" style={{ color: 'var(--accent)' }}> · Best match</span>}</div>
                <div className="small muted">{m.authors}{m.narrators ? ` · read by ${m.narrators}` : ''}</div>
                <div className="small muted">{m.series ? `${m.series}${m.seriesIndex != null ? ` #${m.seriesIndex}` : ''} · ` : ''}{m.lengthMs ? Fmt.duration(m.lengthMs) : ''}{m.year ? ` · ${m.year}` : ''}</div>
              </span>
            </button>
          ))}
        </div>
      )}
    </Sheet>
  )
}

export function ChapterEditor({ id, lookup }: { id: string; lookup: boolean }) {
  useWatch(library)
  const b = library.book(id)
  const [rows, setRows] = useState(() => library.chapters(id).map(c => ({ title: c.title, startMs: c.startMs })))
  const [looking, setLooking] = useState(lookup)
  if (!b) return null
  const save = async () => {
    const sorted = [...rows].sort((a, c) => a.startMs - c.startMs)
    const list = sorted.map((c, i) => ({ title: c.title.trim() || `Chapter ${i + 1}`, startMs: c.startMs, endMs: i + 1 < sorted.length ? sorted[i + 1].startMs : b.durationMs }))
    await library.setChapters(id, list, true)
    player.reloadChapters()
    toast('Chapters saved')
    back(bookPath(id))
  }
  const parse = (s: string) => { const p = s.split(':').map(x => parseInt(x, 10) || 0); return p.reduce((a, x) => a * 60 + x, 0) * 1000 }
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <PageHead title="Chapters" backTo={bookPath(id)}>
        <button className="btn small" onClick={() => setLooking(true)}><SearchIcon size={15} /> Get chapter names</button>
        <button className="btn small primary" onClick={save}>Save</button>
      </PageHead>
      <p className="muted" style={{ marginTop: -10 }}>{shortTitle(b.title)} · {Fmt.duration(b.durationMs)}</p>
      <div className="list">
        {rows.map((c, i) => (
          <div key={i} className="item">
            <span className="faint small" style={{ width: 22 }}>{i + 1}</span>
            <input className="field" style={{ width: 100, fontVariantNumeric: 'tabular-nums' }} defaultValue={Fmt.clock(c.startMs)} aria-label="Starts at"
              onBlur={e => { const v = parse(e.target.value); setRows(r => r.map((x, k) => (k === i ? { ...x, startMs: v } : x))) }} />
            <input className="field" value={c.title} aria-label="Chapter name" onChange={e => setRows(r => r.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} />
            <button className="iconbtn" aria-label="Play from here" onClick={async () => { await player.playBook(id, false); await player.seek(c.startMs); player.resume() }}><Play size={16} /></button>
            <button className="iconbtn" aria-label="Remove" onClick={() => setRows(r => r.filter((_, k) => k !== i))}><Trash2 size={16} /></button>
          </div>
        ))}
      </div>
      <button className="btn small" style={{ marginTop: 12 }} onClick={() => setRows(r => [...r, { title: '', startMs: player.loaded?.id === id ? player.positionMs : 0 }])}><Plus size={15} /> Add a chapter{player.loaded?.id === id ? ' here' : ''}</button>
      {looking && <ChapterLookup b={b} current={rows} onClose={() => setLooking(false)} onUse={list => { setRows(list); setLooking(false); toast('Check them over, then Save.') }} />}
    </div>
  )
}

function ChapterLookup({ b, current, onClose, onUse }: { b: Book; current: { title: string; startMs: number }[]; onClose: () => void; onUse: (l: { title: string; startMs: number }[]) => void }) {
  const [matches, setMatches] = useState<Info.Match[] | null>(null)
  const [fitted, setFitted] = useState<Info.Fit | null>(null)
  const [state, setState] = useState('Looking up the book…')
  useEffect(() => {
    ;(async () => {
      try {
        const saved = localStorage.getItem(`ember.asin.${b.id}`)
        const res = await Info.search(b.title, b.author)
        const pick = (saved && res.find(m => m.asin === saved)) || Info.confident(b, res)
        if (pick) await choose(pick)
        else { setMatches(res); setState(res.length ? 'Which book is it?' : 'The catalog didn’t find this book.') }
      } catch (e: any) { setState(e?.message ?? String(e)) }
    })()
  }, [])
  const choose = async (m: Info.Match) => {
    setState('Getting the chapter names…')
    setMatches(null)
    const cat = await Info.catalogChapters(m.asin)
    if (!cat) { setState('That book has no chapter list in the catalog.'); return }
    localStorage.setItem(`ember.asin.${b.id}`, m.asin)
    setFitted(Info.fit(cat, b.durationMs, current))
    setState('')
  }
  return (
    <Sheet title="Get chapter names" onClose={onClose}>
      {state && <p className="muted">{state.endsWith('…') && <Loader2 size={16} className="spin" />} {state}</p>}
      {matches && matches.length > 0 && (
        <div className="list">{matches.map(m => (
          <button key={m.asin} className="item" onClick={() => choose(m)}>
            <Cover cover={m.coverURL} title={m.title} style={{ width: 46 }} radius={6} />
            <span className="grow"><div style={{ fontWeight: 600 }}>{m.title}</div><div className="small muted">{m.authors} · {Fmt.duration(m.lengthMs)}</div></span>
          </button>
        ))}</div>
      )}
      {fitted && (
        <>
          <p className="small">{fitted.exact ? `${fitted.chapters.length} chapters. The lengths match, so the times are exact.` : `${fitted.chapters.length} chapters. Your copy is a different length, so the times are stretched to fit. Check a few.`}</p>
          <div className="list" style={{ maxHeight: 300, overflowY: 'auto' }}>
            {fitted.chapters.map((c, i) => <div key={i} className="item"><span className="small muted" style={{ width: 70, fontVariantNumeric: 'tabular-nums' }}>{Fmt.clock(c.startMs)}</span><span className="grow">{c.title}</span></div>)}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12, flexWrap: 'wrap' }}>
            {fitted.namesOnly && <button className="btn" onClick={() => onUse(fitted.namesOnly!)}>Names only, keep my times</button>}
            <button className="btn primary" onClick={() => onUse(fitted.chapters)}><Check size={16} /> Use these</button>
          </div>
        </>
      )}
    </Sheet>
  )
}

/** Adds a book you're listening to in another app (Audible, Libby…), to keep it with the rest. */
export async function addExternal(): Promise<string> {
  const id = 'x-' + crypto.randomUUID().slice(0, 10)
  const b = newBook(id, 'New book')
  Object.assign(b, { source: 'external', externalApp: 'AUDIBLE', durationMs: 100, status: STATUS_IN_PROGRESS, lastPlayedAt: Date.now(), userEdited: true })
  await library.putBook(b)
  return id
}
