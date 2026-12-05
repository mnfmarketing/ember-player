import { useState } from 'react'
import {
  Play, Pause, ListPlus, ListChecks, MoreHorizontal, Bookmark, History, SlidersHorizontal, FileText, Share2, Pencil, Check, RotateCcw,
  ListTree, Search, Download, Trash2, NotebookPen, Library, ExternalLink, ChevronLeft, BookOpenText, Highlighter,
} from 'lucide-react'
import { library } from '../lib/library'
import { player, nextInSeries } from '../lib/player'
import { settings } from '../lib/settings'
import { device } from '../lib/device'
import { useWatch } from '../lib/signal'
import { shortTitle, Fmt, narratorsOf } from '../lib/names'
import { deep, soft } from '../lib/colors'
import { STATUS_FINISHED, STATUS_NEW, isExternal, isEbookOnly, isPlayable, ebookFormat } from '../lib/model'
import { Cover, Stars, openMenu, toast, useNarrow, type MenuItem } from './kit'
import { go, back, bookPath, authorPath, narratorPath, seriesPath } from './router'
import { ui } from './uistate'
import { keepOffline, appName } from './BookBits'
import { saveBlob } from '../lib/drive'
import { exportNotes } from './Marks'
import { SoundSheet } from './PlayerSheets'

type Section = 'chapters' | 'marks' | 'notes' | 'details' | 'finish'

export function BookPage({ id }: { id: string }) {
  useWatch(library)
  useWatch(player)
  useWatch(settings)
  const narrow = useNarrow()
  const [picked, setSection] = useState<Section | null>(null)
  const [more, setMore] = useState(false)
  const [sound, setSound] = useState(false)
  const b = library.book(id)
  if (!b) return <div className="page"><p className="muted">This book isn’t in your library anymore.</p></div>
  const playing = player.loaded?.id === b.id
  const pos = playing ? player.positionMs : b.positionMs
  const speed = playing ? player.speed : b.speed || 1
  const chapters = library.chapters(b.id)
  const ci = Math.max(0, chapters.reduce((a, c, i) => (c.startMs <= pos ? i : a), 0))
  const p = b.status === STATUS_FINISHED ? 1 : b.durationMs ? Math.min(pos / b.durationMs, 1) : 0
  const queued = settings.get('upNext').includes(b.id)
  const marks = library.bookmarks(b.id)
  const clips = library.clips(b.id)
  const ext = isExternal(b)
  const ebookOnly = isEbookOnly(b)
  const listenable = isPlayable(b)
  const notes = library.notes(b.id)
  const readPct = Math.round((b.status === STATUS_FINISHED && ebookOnly ? 1 : b.readFraction ?? 0) * 100)
  const read = () => go(`read/${encodeURIComponent(b.id)}`)
  // Add (or change) the ebook for this audiobook: a file from this computer, kept in the browser.
  const pickEbook = () => {
    const i = document.createElement('input')
    i.type = 'file'
    i.accept = '.epub,.kepub,.mobi,.azw,.azw3,.prc,.fb2,.fbz,.cbz,.pdf,.docx,.md,.markdown,.html,.htm,.txt'
    i.onchange = async () => {
      const f = i.files?.[0]
      if (!f) return
      const ref = `file:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${f.name}`
      await saveBlob(ref, f)
      await library.updateBook(b.id, { ebook: ref, readCfi: '', readFraction: 0, lastReadAt: 0 })
      toast('Ebook added: tap Read to open it')
    }
    i.click()
  }
  const section: Section = picked ?? (listenable ? 'chapters' : notes.length ? 'notes' : 'details')
  const listened = library.listenedMs(b.id, device.id, playing && player.isPlaying)
  const next = nextInSeries(b)

  const play = () => {
    if (playing) player.toggle()
    else { player.playBook(b.id); if (narrow) ui.setPlayer(true) }
  }
  const menu: MenuItem[] = [
    b.status === STATUS_FINISHED
      ? { label: 'Mark as not finished', icon: <RotateCcw size={17} />, onClick: () => library.markStarted(b.id) }
      : { label: 'Mark as finished', icon: <Check size={17} />, onClick: () => library.markFinished(b.id) },
    ...(b.status !== STATUS_NEW ? [{ label: 'Mark as not started', icon: <RotateCcw size={17} />, onClick: () => library.resetProgress(b.id) }] : []),
    { sep: true },
    ...(listenable ? [{ label: 'Get chapter names', icon: <ListTree size={17} />, onClick: () => go(`chapters/${encodeURIComponent(b.id)}?lookup=1`) }] : []),
    ...(listenable ? [{ label: b.ebook ? 'Change the ebook' : 'Add the ebook', icon: <BookOpenText size={17} />, onClick: pickEbook }] : []),
    { label: 'Find book info', icon: <Search size={17} />, onClick: () => go(`edit/${encodeURIComponent(b.id)}?find=1`) },
    { label: 'Edit info', icon: <Pencil size={17} />, onClick: () => go(`edit/${encodeURIComponent(b.id)}`) },
    ...(listenable ? [{ label: 'Edit chapters', icon: <ListTree size={17} />, onClick: () => go(`chapters/${encodeURIComponent(b.id)}`) }] : []),
    { label: 'Export notes', icon: <NotebookPen size={17} />, onClick: () => exportNotes(b.id) },
    ...(b.source === 'drive' && !b.offline && listenable ? [{ label: 'Keep in this browser', icon: <Download size={17} />, onClick: () => keepOffline(b.id) }] : []),
    { sep: true },
    { header: 'Shelves' },
    ...library.shelves().map(s => ({ label: s.name, icon: <Library size={17} />, checked: s.books.includes(b.id), onClick: () => library.toggleShelf(s.name, b.id) })),
    { label: 'New shelf…', icon: <ListPlus size={17} />, onClick: () => { const n = prompt('Shelf name'); if (n?.trim()) library.toggleShelf(n.trim(), b.id) } },
    ...(ext ? [{ sep: true }, { label: 'Remove', icon: <Trash2 size={17} />, danger: true, onClick: () => { library.deleteBook(b.id); back('books') } }] : []),
  ]

  return (
    <div className="page">
      <button className="backbtn" onClick={() => back('books')}><ChevronLeft size={20} /> Back</button>
      <div className="bookhead" style={{ background: `linear-gradient(135deg, ${deep(b.coverColor)}, color-mix(in srgb, ${deep(b.coverColor)} 55%, #000))` }}>
        <div className="art"><Cover cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} radius={14} style={{ boxShadow: '0 16px 36px rgba(0,0,0,0.4)' }} /></div>
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {b.series && <button className="linky small" style={{ color: soft(b.coverColor), marginBottom: 6, alignSelf: narrow ? 'center' : 'flex-start' }} onClick={() => go(seriesPath(b.series))}>
            {b.seriesIndex != null ? `Book ${Fmt.seriesNumber(b.seriesIndex)} · ` : ''}{b.series}</button>}
          <h1>{b.title}</h1>
          <div className="by">{b.author ? <>by <button className="linky" onClick={() => go(authorPath(b.author))}>{b.author}</button></> : 'Unknown author'}</div>
          {b.narrator && <div className="small" style={{ color: soft(b.coverColor), marginTop: 4 }}>Narrated by {narratorsOf(b.narrator).map((n, i, a) => (
            <span key={n}><button className="linky" onClick={() => go(narratorPath(n))}>{n}</button>{i < a.length - 1 ? ', ' : ''}</span>
          ))}</div>}
          {ext && <div className="small" style={{ color: soft(b.coverColor), marginTop: 4 }}><ExternalLink size={12} /> In {appName(b.externalApp)}</div>}

          {ebookOnly && (
            <div style={{ marginTop: 16 }}>
              <div className="pline" style={{ background: 'rgba(255,255,255,0.2)', maxWidth: narrow ? undefined : 420 }}><div style={{ width: `${readPct}%`, background: '#fff' }} /></div>
              <div className="small" style={{ marginTop: 6, color: soft(b.coverColor) }}>
                {b.status === STATUS_FINISHED ? `Finished${b.finishedAt ? ` ${Fmt.date(b.finishedAt)}` : ''}` : readPct > 0 ? `${readPct}% read` : 'Not started'} · Ebook{ebookFormat(b.ebook) ? ` (${ebookFormat(b.ebook)})` : ''}
              </div>
            </div>
          )}

          {listenable && b.durationMs > 0 && (
            <div style={{ marginTop: 16 }}>
              <div className="pline" style={{ background: 'rgba(255,255,255,0.2)', maxWidth: narrow ? undefined : 420 }}><div style={{ width: `${p * 100}%`, background: '#fff' }} /></div>
              <div className="small" style={{ marginTop: 6, color: soft(b.coverColor) }}>
                {b.status === STATUS_FINISHED ? `Finished${b.finishedAt ? ` ${Fmt.date(b.finishedAt)}` : ''}` : b.status === STATUS_NEW && pos === 0 ? `${Fmt.duration(b.durationMs)} · Not started` : `${Math.round(p * 100)}% · ${Fmt.duration((b.durationMs - pos) / speed)} left`}
                {chapters.length > 1 && b.status !== STATUS_FINISHED && pos > 0 ? ` · ${chapters[ci]?.title} (${ci + 1} of ${chapters.length})` : ''}
              </div>
            </div>
          )}

          <div className="btnrow">
            {ebookOnly && <button className="btn light" onClick={read} style={{ minWidth: 150 }}>
              <BookOpenText size={17} /> {b.status === STATUS_FINISHED ? 'Read again' : readPct > 0 ? 'Continue reading' : 'Start reading'}
            </button>}
            {listenable && <button className="btn light" onClick={play} style={{ minWidth: 130 }}>
              {playing && player.isPlaying ? <><Pause size={17} fill="currentColor" /> Pause</> : <><Play size={17} fill="currentColor" /> {b.status === STATUS_FINISHED ? 'Listen again' : pos > 0 ? 'Resume' : 'Play'}</>}
            </button>}
            {ext && b.externalLink && <a className="btn light" href={b.externalLink} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Open in {appName(b.externalApp)}</a>}
            {listenable && b.ebook && <button className="btn glass" onClick={read}><BookOpenText size={17} /> Read{(b.readFraction ?? 0) > 0 ? ` · ${Math.round((b.readFraction ?? 0) * 100)}%` : ''}</button>}
            {listenable && <button className="btn glass" onClick={() => settings.set('upNext', queued ? settings.get('upNext').filter(x => x !== b.id) : [...settings.get('upNext'), b.id])}>
              {queued ? <><ListChecks size={17} /> In Up Next</> : <><ListPlus size={17} /> Up Next</>}
            </button>}
            <button className="iconbtn" style={{ background: 'rgba(255,255,255,0.16)', color: '#fff', width: 42, height: 42 }} aria-label="More" onClick={e => openMenu(e, menu)}><MoreHorizontal size={20} /></button>
          </div>
        </div>
      </div>

      {listenable && (
        <div className="quick">
          <button onClick={() => go(`marks/${encodeURIComponent(b.id)}`)}><Bookmark size={20} />Bookmarks{marks.length + clips.length ? ` (${marks.length + clips.length})` : ''}</button>
          <button onClick={() => go(`log/${encodeURIComponent(b.id)}`)}><History size={20} />Listening log</button>
          <button onClick={async () => { if (player.loaded?.id !== b.id) await player.playBook(b.id, false); setSound(true) }}><SlidersHorizontal size={20} />Sound</button>
          {b.pdf && <button onClick={() => ui.openPdf(b.id)}><FileText size={20} />PDF</button>}
          {!b.ebook && <button onClick={pickEbook}><BookOpenText size={20} />Add ebook</button>}
          <button onClick={() => share(b.title, b.author)}><Share2 size={20} />Share</button>
          <button onClick={() => go(`edit/${encodeURIComponent(b.id)}`)}><Pencil size={20} />Edit</button>
        </div>
      )}

      <div className="row" style={{ margin: '18px 4px 4px', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div className="row"><span className="muted">Your rating</span><Stars value={b.rating} onChange={v => library.updateBook(b.id, { rating: v })} /></div>
        {listened > 60_000 && <span className="small muted">You’ve listened for {Fmt.duration(listened)}</span>}
      </div>

      {b.desc && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className={more ? '' : 'clamp4'} style={{ whiteSpace: 'pre-line' }}>{b.desc}</div>
          {b.desc.length > 240 && <button className="btn ghost small" style={{ padding: '6px 0' }} onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}</button>}
        </div>
      )}

      <div className="toggles">
        {[
          ...(listenable ? [['chapters', `Chapters (${chapters.length})`], ['marks', 'Bookmarks & clips']] : []),
          ...(b.ebook || notes.length ? [['notes', `Highlights${notes.length ? ` (${notes.length})` : ''}`]] : []),
          ['details', 'Details'], ['finish', 'When you finish'],
        ].map(([k, l]) => (
          <button key={k} className={'chip' + (section === k ? ' on' : '')} onClick={() => setSection(k as Section)}>{l}</button>
        ))}
      </div>

      {section === 'notes' && (
        <div className="list">
          {!notes.length && <div className="item muted">Highlights, notes and bookmarks you make while reading show up here.</div>}
          {notes.map(n => (
            <button key={n.createdAt} className="item" onClick={() => go(`read/${encodeURIComponent(b.id)}?at=${encodeURIComponent(n.cfi)}`)}>
              <span className="lead">{n.kind === 'bookmark' ? <Bookmark size={17} /> : <Highlighter size={17} color={HIGHLIGHT[n.color] ?? 'var(--accent)'} />}</span>
              <span className="grow">
                <div className="small muted">{n.kind === 'bookmark' ? 'Bookmark' : `${Math.round(n.fraction * 100)}%`}{n.chapter ? ` · ${n.chapter}` : ''}</div>
                {n.text && <div className="clamp4" style={{ fontWeight: 500 }}>{n.kind === 'bookmark' ? n.text : `“${n.text}”`}</div>}
                {n.note && <div className="small" style={{ color: 'var(--accent)', marginTop: 2 }}>{n.note}</div>}
              </span>
            </button>
          ))}
        </div>
      )}

      {section === 'chapters' && listenable && (
        <div className="list">
          {chapters.map((c, i) => (
            <button key={i} className={'item chaprow' + (i === ci && pos > 0 ? ' now' : '')} onClick={async () => {
              if (!playing) await player.playBook(b.id, false)
              await player.seek(c.startMs)
              player.resume()
            }}>
              <span className="num">{i + 1}</span>
              <span className="grow ellipsis" style={{ fontWeight: i === ci && pos > 0 ? 700 : 500 }}>{c.title}</span>
              {c.endMs <= pos && b.status !== STATUS_FINISHED ? <Check size={15} color="var(--text3)" /> : null}
              <span className="small muted" style={{ fontVariantNumeric: 'tabular-nums' }}>{Fmt.duration(c.endMs - c.startMs)}</span>
            </button>
          ))}
        </div>
      )}

      {section === 'marks' && (
        <div className="list">
          {!marks.length && !clips.length && <div className="item muted">Bookmarks and clips you make in the player show up here.</div>}
          {marks.map(m => (
            <button key={m.createdAt} className="item" onClick={async () => { await player.playBook(b.id, false); await player.seek(m.positionMs); player.resume() }}>
              <span className="lead"><Bookmark size={17} /></span>
              <span className="grow"><div style={{ fontWeight: 600 }}>{Fmt.clock(m.positionMs)} · {m.chapterTitle}</div>{m.note && <div className="small muted clamp2">{m.note}</div>}</span>
            </button>
          ))}
          {clips.map(c => (
            <button key={c.createdAt} className="item" onClick={() => player.playRange(b.id, c.startMs, c.endMs)}>
              <span className="lead"><Play size={16} /></span>
              <span className="grow"><div style={{ fontWeight: 600 }}>Clip · {Fmt.clock(c.startMs)} · {Math.round((c.endMs - c.startMs) / 1000)}s</div>{c.note && <div className="small muted clamp2">“{c.note}”</div>}</span>
            </button>
          ))}
          {(marks.length > 0 || clips.length > 0) && <button className="item" style={{ color: 'var(--accent)', fontWeight: 600 }} onClick={() => go(`marks/${encodeURIComponent(b.id)}`)}>See all and edit</button>}
        </div>
      )}

      {section === 'details' && (
        <div className="list">
          {listenable && <Detail k="Length" v={b.durationMs ? Fmt.duration(b.durationMs) : 'Unknown'} />}
          {listenable && <Detail k="Files" v={`${library.tracks(b.id).length}`} />}
          {b.ebook && <Detail k={ebookOnly ? 'Format' : 'Ebook'} v={ebookFormat(b.ebook) ?? 'Ebook'} />}
          <Detail k="From" v={b.source === 'drive' ? `Google Drive · ${library.folder(b.folderId)?.name ?? ''}` : b.source === 'local' ? `This computer · ${library.folder(b.folderId)?.name ?? ''}` : b.source === 'demo' ? 'Demo library' : appName(b.externalApp)} />
          {b.offline && <Detail k="Offline" v="Kept in this browser" />}
          <Detail k="Added" v={Fmt.date(b.addedAt)} />
          {b.lastPlayedAt > 0 && <Detail k="Last played" v={Fmt.ago(b.lastPlayedAt)} />}
          {(b.lastReadAt ?? 0) > 0 && <Detail k="Last read" v={Fmt.ago(b.lastReadAt!)} />}
          {b.finishedAt > 0 && <Detail k="Finished" v={Fmt.date(b.finishedAt)} />}
          {listenable && <Detail k="Time listened" v={listened ? Fmt.duration(listened) : '—'} />}
          {listenable && <Detail k="Speed" v={Fmt.speed(b.speed || 1)} />}
        </div>
      )}

      {section === 'finish' && (
        <div className="list">
          <div className="item"><span className="grow">Rate it</span><Stars value={b.rating} onChange={v => library.updateBook(b.id, { rating: v })} /></div>
          {next && <button className="item" onClick={() => go(bookPath(next.id))}><span className="grow"><div className="small muted">Next in {b.series}</div><div style={{ fontWeight: 600 }}>{shortTitle(next.title)}</div></span></button>}
          {READING_SITES.map(([name, url]) => (
            <a key={name} className="item" href={url(b.title, b.author)} target="_blank" rel="noreferrer"><span className="grow">Log it on {name}</span><ExternalLink size={16} className="chev" /></a>
          ))}
        </div>
      )}
      {sound && <SoundSheet onClose={() => setSound(false)} />}
    </div>
  )
}

/** The colors the reader draws highlights in. */
const HIGHLIGHT: Record<string, string> = { yellow: '#f5d34a', green: '#7cd17c', blue: '#6fb4f0', pink: '#f08ab4', underline: '#e87a2e' }

export const READING_SITES: [string, (t: string, a: string) => string][] = [
  ['StoryGraph', t => `https://app.thestorygraph.com/browse?search_term=${encodeURIComponent(shortTitle(t))}`],
  ['Goodreads', (t, a) => `https://www.goodreads.com/search?q=${encodeURIComponent(`${shortTitle(t)} ${a}`)}`],
]

function Detail({ k, v }: { k: string; v: string }) {
  return <div className="item"><span className="muted" style={{ width: 130, flex: 'none' }}>{k}</span><span className="grow">{v}</span></div>
}

function share(title: string, author: string) {
  const text = `${shortTitle(title)}${author ? ` by ${author}` : ''}`
  if (navigator.share) navigator.share({ text }).catch(() => {})
  else navigator.clipboard?.writeText(text).then(() => toast('Copied'))
}

