import { Play, Layers, CheckCircle2, ExternalLink, ListPlus, ListX, Check, RotateCcw, BookOpen, Pencil, Trash2, Library, Download, BookOpenText } from 'lucide-react'
import { library } from '../lib/library'
import { player } from '../lib/player'
import { settings } from '../lib/settings'
import { shortTitle, Fmt } from '../lib/names'
import { type Book, progressOf, STATUS_FINISHED, STATUS_NEW, isExternal, isEbookOnly, isPlayable } from '../lib/model'
import { stackFront } from '../lib/collections'
import { Cover, ProgressLine, openMenu, toast, type MenuItem, useNarrow } from './kit'
import { go, bookPath, seriesPath } from './router'
import { ui } from './uistate'

// Book tiles, rows, stacks and the long-press menu they share.

export function playBookNow(id: string, narrow: boolean) {
  const b = library.book(id)
  if (b && isEbookOnly(b)) { go(`read/${encodeURIComponent(id)}`); return }
  player.playBook(id)
  if (narrow) ui.setPlayer(true)
}

export function bookMenu(b: Book): MenuItem[] {
  const upNext = settings.get('upNext')
  const queued = upNext.includes(b.id)
  const items: MenuItem[] = []
  const read = () => go(`read/${encodeURIComponent(b.id)}`)
  if (isEbookOnly(b)) items.push({ label: b.status === STATUS_FINISHED ? 'Read again' : (b.readFraction ?? 0) > 0 ? 'Continue reading' : 'Start reading', icon: <BookOpenText size={17} />, onClick: read })
  if (isPlayable(b)) items.push({ label: b.status === STATUS_FINISHED ? 'Listen again' : b.status === STATUS_NEW ? 'Start listening' : 'Resume', icon: <Play size={17} />, onClick: () => player.playBook(b.id) })
  if (isPlayable(b) && b.ebook) items.push({ label: 'Read the ebook', icon: <BookOpenText size={17} />, onClick: read })
  if (isPlayable(b)) items.push(queued
    ? { label: 'Remove from Up Next', icon: <ListX size={17} />, onClick: () => settings.set('upNext', upNext.filter(x => x !== b.id)) }
    : { label: 'Add to Up Next', icon: <ListPlus size={17} />, onClick: () => { settings.set('upNext', [...upNext, b.id]); toast('Added to Up Next') } })
  items.push(b.status === STATUS_FINISHED
    ? { label: 'Mark as not finished', icon: <RotateCcw size={17} />, onClick: () => library.markStarted(b.id) }
    : { label: 'Mark as finished', icon: <Check size={17} />, onClick: () => library.markFinished(b.id) })
  if (b.status !== STATUS_NEW) items.push({ label: 'Mark as not started', icon: <RotateCcw size={17} />, onClick: () => library.resetProgress(b.id) })
  items.push({ sep: true })
  for (const s of library.shelves()) items.push({ label: s.name, icon: <Library size={17} />, checked: s.books.includes(b.id), onClick: () => library.toggleShelf(s.name, b.id) })
  items.push({ sep: true })
  items.push({ label: 'Details', icon: <BookOpen size={17} />, onClick: () => go(bookPath(b.id)) })
  items.push({ label: 'Edit info', icon: <Pencil size={17} />, onClick: () => go(`edit/${encodeURIComponent(b.id)}`) })
  if (b.source === 'drive' && !b.offline && isPlayable(b)) items.push({ label: 'Keep in this browser', icon: <Download size={17} />, onClick: () => keepOffline(b.id) })
  if (isExternal(b)) items.push({ label: 'Remove', icon: <Trash2 size={17} />, danger: true, onClick: () => library.deleteBook(b.id) })
  return items
}

export async function keepOffline(id: string) {
  toast('Saving the book in this browser…')
  const ok = await player.saveBookOffline(id)
  toast(ok ? 'Saved. It plays without a connection now.' : 'Couldn’t save it all. Check your connection and Google Drive.')
}

export function BookTile({ b, sub }: { b: Book; sub?: string }) {
  const p = progressOf(b)
  return (
    <button className="tile" onClick={() => go(bookPath(b.id))} onContextMenu={e => openMenu(e, bookMenu(b))} aria-label={shortTitle(b.title)}>
      <Cover cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} />
      {b.status === STATUS_FINISHED ? <div className="row tiny muted" style={{ gap: 4 }}><CheckCircle2 size={13} color="var(--accent)" /> Finished</div>
        : p > 0 ? <ProgressLine value={p} /> : <div style={{ height: 3 }} />}
      <div className="t clamp2">{shortTitle(b.title)}</div>
      <div className="s ellipsis">{sub ?? (isExternal(b) ? <><ExternalLink size={11} /> {appName(b.externalApp)}</> : isEbookOnly(b) ? <><BookOpenText size={11} /> {b.author || 'Ebook'}</> : b.author)}</div>
    </button>
  )
}

export const appName = (k: string) => ({ AUDIBLE: 'Audible', LIBBY: 'Libby', SPOTIFY: 'Spotify', CHIRP: 'Chirp', GOOGLE: 'Google Play Books', APPLE: 'Apple Books', EVERAND: 'Everand', HOOPLA: 'Hoopla' } as Record<string, string>)[k] ?? (k || 'Another app')

export function SeriesStack({ name, books }: { name: string; books: Book[] }) {
  const front = stackFront(books)
  const behind = books.filter(b => b.id !== front.id).slice(0, 2)
  const done = books.filter(b => b.status === STATUS_FINISHED).length
  return (
    <button className="tile" onClick={() => go(seriesPath(name))} aria-label={`${name} series, ${books.length} books, ${done} finished`}>
      <div className="stack">
        {behind.slice().reverse().map((b, i) => (
          <Cover key={b.id} className="back" cover={b.cover} title={shortTitle(b.title)} color={b.coverColor}
            style={{ transform: `translate(${4 * (behind.length - i)}px, ${-4 * (behind.length - i)}px)`, opacity: i === behind.length - 1 ? 0.75 : 0.45 }} />
        ))}
        <div style={{ position: 'relative' }}>
          <Cover cover={front.cover} title={shortTitle(front.title)} color={front.coverColor} style={{ boxShadow: '0 6px 16px rgba(0,0,0,0.25)' }} />
          <span className="badge"><Layers size={12} /> {books.length}</span>
        </div>
      </div>
      <ProgressLine value={books.length ? done / books.length : 0} />
      <div className="t ellipsis">{name}</div>
      <div className="s">{books.length} books · {done} finished</div>
    </button>
  )
}

export function NextInSeriesCard({ b }: { b: Book }) {
  const narrow = useNarrow()
  const inProgress = b.status === 1
  return (
    <div className="nextcard">
      <button style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', width: 72 }} onClick={() => go(bookPath(b.id))} aria-label={shortTitle(b.title)}>
        <Cover cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} radius={8} />
      </button>
      <div className="grow">
        <div className="k">{inProgress ? 'Continue' : 'Up next'}{b.seriesIndex != null ? ` · Book ${Fmt.seriesNumber(b.seriesIndex)}` : ''}</div>
        <div className="small muted ellipsis">{b.series}</div>
        <div style={{ fontWeight: 600 }} className="clamp2">{shortTitle(b.title)}</div>
      </div>
      <button className="btn primary small" onClick={() => playBookNow(b.id, narrow)}>
        {isEbookOnly(b) ? <><BookOpenText size={14} /> {inProgress ? 'Keep reading' : 'Read next'}</> : <><Play size={14} fill="currentColor" /> {inProgress ? 'Resume' : 'Start next'}</>}
      </button>
    </div>
  )
}

export function BookRow({ books, numbered }: { books: Book[]; numbered?: boolean }) {
  return (
    <div className="hscroll">
      {books.map((b, i) => (
        <div key={b.id} style={{ position: 'relative' }}>
          <BookTile b={b} />
          {numbered && <span className="badge left" style={{ top: 6, bottom: 'auto', background: 'var(--accent)', color: 'var(--accent-ink)' }}>{i + 1}</span>}
        </div>
      ))}
    </div>
  )
}
