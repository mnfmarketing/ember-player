import { Play, Pause, Flame, FolderPlus, Sparkles, Moon, X, Podcast as PodIcon } from 'lucide-react'
import { library } from '../lib/library'
import { player } from '../lib/player'
import { settings } from '../lib/settings'
import { podcasts } from '../lib/podcasts'
import { sync } from '../lib/sync'
import { useWatch } from '../lib/signal'
import { shortTitle, Fmt } from '../lib/names'
import { deep, soft } from '../lib/colors'
import { nextUp } from '../lib/collections'
import { type Book, STATUS_IN_PROGRESS, STATUS_FINISHED, isExternal, isEbookOnly, isPlayable, epochDay } from '../lib/model'
import { lsKey } from '../lib/env'
import { Cover, useNarrow } from './kit'
import { BookRow, NextInSeriesCard, playBookNow, appName } from './BookBits'
import { go, bookPath } from './router'
import { ui } from './uistate'

export function streakDays(): number {
  const today = epochDay()
  let n = 0
  for (let d = library.dayMs(today) > 0 ? today : today - 1; library.dayMs(d) >= 60_000; d--) n++
  return n
}

export function Home() {
  useWatch(library)
  useWatch(settings)
  useWatch(podcasts)
  useWatch(sync)
  const narrow = useNarrow()
  const books = library.books()
  if (!library.loaded) return <div className="page" />
  if (!books.length && !podcasts.podcasts().length) return <Welcome />

  const inProgress = books.filter(b => b.status === STATUS_IN_PROGRESS && !isEbookOnly(b)).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
  const hero = (player.loaded && !player.loaded.isEpisode ? library.book(player.loaded.id) : undefined) ?? inProgress.find(b => isPlayable(b))
  const rest = inProgress.filter(b => b.id !== hero?.id)
  // Ebooks you're partway through: books that are only ebooks, and audiobooks whose ebook you've opened.
  const reading = books.filter(b => b.ebook && (b.lastReadAt ?? 0) > 0 && b.status !== STATUS_FINISHED && (b.readFraction ?? 0) < 0.995)
    .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0))
  const upNext = settings.get('upNext').map(id => library.book(id)).filter((b): b is Book => !!b)
  const next = nextUp(books)
  const recent = [...books].filter(b => !isExternal(b)).sort((a, b) => b.addedAt - a.addedAt).slice(0, 12)
  const streak = streakDays()
  const eps = podcasts.inProgress().slice(0, 6)
  const mark = sleepMark()

  return (
    <div className="page">
      <div className="page-head">
        <h1>{greeting()}</h1>
        {streak > 0 && <span className="streak" title="Days in a row you've listened"><Flame size={15} fill="currentColor" /> {streak} day{streak === 1 ? '' : 's'}</span>}
      </div>

      {sync.prompt && <SyncPrompt />}
      {mark && <FellAsleep mark={mark} />}

      {hero && <ContinueHero b={hero} narrow={narrow} />}

      {rest.length > 0 && <><h2 className="sec">Continue listening</h2><BookRow books={rest} /></>}

      {reading.length > 0 && <><h2 className="sec">Keep reading</h2><ReadingRow books={reading} /></>}

      {next.length > 0 && (
        <>
          <h2 className="sec">Next in your series</h2>
          <div className="cards3">{next.slice(0, 3).map(b => <NextInSeriesCard key={b.id} b={b} />)}</div>
        </>
      )}

      {upNext.length > 0 && <><h2 className="sec">Up Next</h2><BookRow books={upNext} numbered /></>}

      {eps.length > 0 && (
        <>
          <h2 className="sec">Episodes you’re in</h2>
          <div className="list">
            {eps.map(e => {
              const show = podcasts.podcast(e.podcastId)
              return (
                <button key={e.id} className="item" onClick={() => { player.playEpisode(e.id); if (narrow) ui.setPlayer(true) }}>
                  <Cover cover={show?.artworkURL} title={show?.title ?? ''} color={show?.color} style={{ width: 44 }} radius={8} />
                  <span className="grow"><div className="ellipsis" style={{ fontWeight: 600 }}>{e.title}</div><div className="small muted">{show?.title} · {Fmt.duration(e.durationMs - e.positionMs)} left</div></span>
                  <PodIcon size={18} className="chev" />
                </button>
              )
            })}
          </div>
        </>
      )}

      {recent.length > 0 && <><h2 className="sec">Recently added<button className="more btn ghost small" onClick={() => go('books')}>See all</button></h2><BookRow books={recent} /></>}

      {inProgress.some(isExternal) && (
        <>
          <h2 className="sec">In other apps</h2>
          <BookRow books={inProgress.filter(isExternal)} />
          <p className="small muted">{inProgress.filter(isExternal).map(b => `${shortTitle(b.title)} in ${appName(b.externalApp)}`).join(' · ')}</p>
        </>
      )}
    </div>
  )
}

function greeting(): string {
  const h = new Date().getHours()
  const name = settings.get('profileName').trim().split(' ')[0]
  const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  return name ? `${part}, ${name}` : part
}

function ContinueHero({ b, narrow }: { b: Book; narrow: boolean }) {
  useWatch(player)
  const playing = player.loaded?.id === b.id
  const pos = playing ? player.positionMs : b.positionMs
  const chapters = library.chapters(b.id)
  const ch = [...chapters].reverse().find(c => c.startMs <= pos) ?? chapters[0]
  const speed = playing ? player.speed : b.speed || 1
  const chLeft = ch ? Math.max(ch.endMs - pos, 0) / speed : 0
  const left = Math.max(b.durationMs - pos, 0) / speed
  const pct = b.durationMs ? Math.round((pos / b.durationMs) * 100) : 0
  const percent = settings.get('showPercent')
  return (
    <div className="hero" style={{ background: `linear-gradient(135deg, ${deep(b.coverColor)}, color-mix(in srgb, ${deep(b.coverColor)} 60%, #000))` }} onClick={() => go(bookPath(b.id))}>
      <Cover cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} radius={14} style={{ boxShadow: '0 12px 30px rgba(0,0,0,0.35)' }} />
      <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div className="k" style={{ color: soft(b.coverColor) }}>CONTINUE LISTENING</div>
        <h3 className="clamp2">{shortTitle(b.title)}</h3>
        <div style={{ color: soft(b.coverColor) }}>{b.author}</div>
        <div style={{ marginTop: 'auto', paddingTop: 14 }}>
          {ch && <div className="small ellipsis" style={{ opacity: 0.9, marginBottom: 8 }}>{ch.title} · {Fmt.duration(chLeft)} left</div>}
          <div className="pline" style={{ background: 'rgba(255,255,255,0.2)', marginBottom: 12 }}><div style={{ width: `${pct}%`, background: '#fff' }} /></div>
          <div className="row">
            <button className="playbig" aria-label={playing && player.isPlaying ? 'Pause' : 'Play'} onClick={e => { e.stopPropagation(); playing ? player.toggle() : playBookNow(b.id, narrow) }}>
              {playing && player.isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" style={{ marginLeft: 3 }} />}
            </button>
            <span className="small" style={{ opacity: 0.85 }}>{percent ? `${pct}% complete` : `${Fmt.duration(left)} left in the book`}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

interface SleepMark { bookId: string; positionMs: number; awakeMs: number; at: number }

function sleepMark(): SleepMark | null {
  try {
    const m = JSON.parse(localStorage.getItem(lsKey('sleepMark')) || 'null') as SleepMark | null
    if (!m || Date.now() - m.at > 12 * 3_600_000 || m.awakeMs < 0 || m.positionMs - m.awakeMs < 60_000) return null
    if (player.loaded?.id === m.bookId && player.positionMs > m.positionMs + 30_000) return null
    return m
  } catch { return null }
}

function FellAsleep({ mark }: { mark: SleepMark }) {
  const dismiss = () => { localStorage.removeItem(lsKey('sleepMark')); library.changed() }
  return (
    <div className="banner">
      <Moon size={22} color="var(--accent)" />
      <div className="grow">
        <div style={{ fontWeight: 600 }}>Fell asleep?</div>
        <div className="small muted">Last awake around {Fmt.clock(mark.awakeMs)}</div>
      </div>
      <button className="btn small primary" onClick={async () => {
        if (player.loaded?.id !== mark.bookId) await player.playBook(mark.bookId, false)
        await player.seek(mark.awakeMs)
        dismiss()
      }}>Go back</button>
      <button className="iconbtn" aria-label="Dismiss" onClick={dismiss}><X size={18} /></button>
    </div>
  )
}

export function SyncPrompt() {
  useWatch(sync)
  const p = sync.prompt
  if (!p) return null
  return (
    <div className="banner">
      <Sparkles size={22} color="var(--accent)" />
      <div className="grow">
        <div style={{ fontWeight: 600 }}>Continue from your {p.deviceName}?</div>
        <div className="small muted">You were at {Fmt.clock(p.positionMs)} there{p.at ? `, ${Fmt.ago(p.at)}` : ''}.</div>
      </div>
      <button className="btn small primary" onClick={() => sync.answer(true)}>Go there</button>
      <button className="btn small" onClick={() => sync.answer(false)}>Stay here</button>
    </div>
  )
}

function Welcome() {
  return (
    <div className="page">
      <div className="empty" style={{ paddingTop: 80 }}>
        <div className="big"><Flame size={36} fill="currentColor" /></div>
        <h1 style={{ margin: '6px 0 0', fontSize: 28 }}>Your audiobooks, all in one place</h1>
        <p className="muted" style={{ maxWidth: 520, margin: 0 }}>
          Play the books in your Google Drive (the same ones as on your Fold and iPhone, with your place kept in sync),
          a folder on this computer, or files you drop here.
        </p>
        <div className="row" style={{ marginTop: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button className="btn primary" onClick={() => go('sources')}><FolderPlus size={18} /> Add your books</button>
          <a className="btn" href="?demo#/home">Try the demo library</a>
        </div>
      </div>
    </div>
  )
}

/** Ebooks you're partway through: a click picks up reading where you stopped. */
function ReadingRow({ books }: { books: Book[] }) {
  return (
    <div className="hscroll">
      {books.map(b => (
        <button key={b.id} className="tile" onClick={() => go(`read/${encodeURIComponent(b.id)}`)} aria-label={`Keep reading ${shortTitle(b.title)}`}>
          <Cover cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} />
          <div className="pline"><div style={{ width: `${Math.round((b.readFraction ?? 0) * 100)}%` }} /></div>
          <div className="t clamp2">{shortTitle(b.title)}</div>
          <div className="s ellipsis">{Math.round((b.readFraction ?? 0) * 100)}% read</div>
        </button>
      ))}
    </div>
  )
}
