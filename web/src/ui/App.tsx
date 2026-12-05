import { useEffect, useState } from 'react'
import { Home as HomeIcon, BookOpen, Podcast as PodIcon, Search as SearchIcon, User, Settings as Gear, Flame, Play, ExternalLink, Trash2 } from 'lucide-react'
import { library } from '../lib/library'
import { player, nextInSeries } from '../lib/player'
import { settings } from '../lib/settings'
import { scans } from '../lib/scan'
import { device } from '../lib/device'
import { useWatch } from '../lib/signal'
import { bookAccent, fixedAccent, hexCss, paletteOf } from '../lib/colors'
import { shortTitle, Fmt } from '../lib/names'
import { removeSaved } from '../lib/drive'
import { DEMO } from '../lib/env'
import { useRoute, go, bookPath } from './router'
import { MenuHost, ToastHost, useNarrow, Sheet, Stars, Cover, toast } from './kit'
import { PlayerView, MiniPlayer, startSleep } from './PlayerView'
import { PlayerSheets } from './PlayerSheets'
import { ui } from './uistate'
import { Home } from './Home'
import { Books } from './Books'
import { BookPage, READING_SITES } from './BookPage'
import { Collection } from './Collection'
import { Search } from './Search'
import { Settings } from './Settings'
import { You } from './You'
import { Podcasts, ShowPage } from './Podcasts'
import { Sources } from './Sources'
import { Marks } from './Marks'
import { ListenLog } from './ListenLog'
import { EditBook, ChapterEditor } from './EditBook'
import { Reader } from './Reader'
import { EbookOfferSheet } from './EbookOffer'

// The app: a sidebar, your library and the player beside it on a computer; tabs, a mini player and a
// full-screen player on a phone.

function useTheme() {
  useWatch(settings)
  useWatch(player)
  const [sysDark, setSysDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)')
    const f = () => setSysDark(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  const ap = settings.get('appearance')
  const dark = ap === 'dark' || (ap === 'system' && sysDark)
  const pal = paletteOf(settings.get('themeId'), dark, settings.get('trueBlack'))
  const mode = settings.get('accentMode')
  const color = player.loaded?.color
  const accent = mode === 'fixed' ? fixedAccent(settings.get('accentColor'), dark) : mode === 'book' && color != null ? bookAccent(color, dark) : hexCss(pal.accent)
  useEffect(() => {
    const r = document.documentElement
    r.dataset.dark = dark ? '1' : '0'
    r.style.setProperty('--bg', pal.bg)
    r.style.setProperty('--surface', pal.surface)
    r.style.setProperty('--high', pal.high)
    r.style.setProperty('--accent', accent)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pal.bg)
  }, [dark, pal.bg, pal.surface, pal.high, accent])
}

const NAV: [string, string, typeof HomeIcon][] = [
  ['home', 'Home', HomeIcon], ['books', 'Books', BookOpen], ['podcasts', 'Podcasts', PodIcon], ['search', 'Search', SearchIcon], ['you', 'You', User],
]

export function App() {
  useTheme()
  useWatch(ui)
  useWatch(library)
  const narrow = useNarrow()
  const route = useRoute()
  const [dropping, setDropping] = useState(false)
  useKeys(narrow)

  useEffect(() => {
    let depth = 0
    const enter = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) { depth++; setDropping(true) } }
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDropping(false) }
    const over = (e: DragEvent) => e.preventDefault()
    const drop = async (e: DragEvent) => {
      e.preventDefault()
      depth = 0
      setDropping(false)
      const files = [...(e.dataTransfer?.files ?? [])]
      if (!files.length) return
      const n = await scans.addFiles(files)
      toast(n ? `Added ${n} ${n === 1 ? 'book' : 'books'}` : 'Those aren’t audiobooks or ebooks Ember can open.')
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('dragover', over); window.removeEventListener('drop', drop) }
  }, [])

  // On a phone, the full-screen player opens with #/player too (and Back closes it).
  useEffect(() => { if (route.name === 'player') ui.setPlayer(true) }, [route.name])
  const screen = (() => {
    switch (route.name) {
      case 'home': return <Home />
      case 'books': return <Books />
      case 'book': return <BookPage id={route.arg} />
      case 'read': return <Reader id={route.arg} at={route.query.get('at') ?? undefined} />
      case 'series': return <Collection kind="series" name={route.arg} />
      case 'author': return <Collection kind="author" name={route.arg} />
      case 'narrator': return <Collection kind="narrator" name={route.arg} />
      case 'search': return <Search initial={route.query.get('q') ?? ''} />
      case 'settings': return <Settings section={route.arg} />
      case 'you': return <You />
      case 'podcasts': return <Podcasts />
      case 'podcast': return <ShowPage id={route.arg} />
      case 'sources': return <Sources />
      case 'marks': return <Marks id={route.arg} />
      case 'log': return <ListenLog id={route.arg} />
      case 'edit': return <EditBook id={route.arg} find={route.query.has('find')} />
      case 'chapters': return <ChapterEditor id={route.arg} lookup={route.query.has('lookup')} />
      case 'player': return narrow ? <Home /> : <Home />
      default: return <Home />
    }
  })()
  const active = ['book', 'series', 'author', 'narrator', 'sources', 'edit', 'chapters', 'marks', 'log'].includes(route.name) ? 'books'
    : route.name === 'podcast' ? 'podcasts' : route.name === 'settings' ? (narrow ? 'you' : 'settings') : route.name

  return (
    <div className={narrow ? 'narrow-ui' : 'wide-ui'} style={{ height: '100%' }}>
      <div className={'app' + (narrow ? ' narrow' : '')} style={!narrow && !player.loaded ? { gridTemplateColumns: 'var(--side-w) minmax(0,1fr)' } : undefined}>
        {!narrow && (
          <nav className="side" aria-label="Ember">
            <div className="brand"><span className="brand-mark"><Flame size={18} fill="#fff" /></span>Ember{DEMO && <span className="tiny muted" style={{ fontWeight: 500 }}>demo</span>}</div>
            {NAV.map(([k, l, Icon]) => <button key={k} className={'navlink' + (active === k ? ' on' : '')} onClick={() => go(k)}><Icon size={19} /> {l}</button>)}
            <div style={{ height: 10 }} />
            <button className={'navlink' + (active === 'settings' ? ' on' : '')} onClick={() => go('settings')}><Gear size={19} /> Settings</button>
            <div className="side-foot">
              {DEMO ? <a href="./#/home">Leave the demo</a> : <span>{device.name}</span>}
            </div>
          </nav>
        )}
        <main className="main" id="main">{screen}</main>
        {!narrow && player.loaded && <aside className="player-col" aria-label="Player"><PlayerView /></aside>}
        {narrow && (
          <div>
            {!ui.playerOpen && <MiniPlayer onOpen={() => ui.setPlayer(true)} />}
            <nav className="tabs" aria-label="Ember">
              {NAV.map(([k, l, Icon]) => <button key={k} className={'tab' + (active === k ? ' on' : '')} onClick={() => go(k)}><Icon size={22} />{l}</button>)}
            </nav>
          </div>
        )}
      </div>
      {narrow && ui.playerOpen && player.loaded && <PlayerView full onClose={() => { ui.setPlayer(false); if (route.name === 'player') history.back() }} />}
      <PlayerSheets />
      <FinishedSheet />
      <EbookOfferSheet />
      <MenuHost />
      <ToastHost extra={player.notice} />
      {dropping && <div className="drop">Drop audiobooks or ebooks to add them</div>}
    </div>
  )
}

function FinishedSheet() {
  useWatch(player)
  useWatch(library)
  const id = player.finished
  const b = library.book(id)
  if (!b || !settings.get('rateOnFinish')) return null
  const close = () => { player.finished = null; player.changed() }
  const listened = library.listenedMs(b.id, device.id, false)
  const next = nextInSeries(b)
  return (
    <Sheet title="Finished!" onClose={close}>
      <div className="row" style={{ gap: 16, marginBottom: 14 }}>
        <Cover cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} style={{ width: 90 }} />
        <div className="grow">
          <div style={{ fontWeight: 700, fontSize: 18 }}>{shortTitle(b.title)}</div>
          <div className="muted">{b.author}</div>
          {listened > 60_000 && <div className="small muted">You listened for {Fmt.duration(listened)}</div>}
        </div>
      </div>
      <div className="card row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <span>How was it?</span><Stars value={b.rating} onChange={v => library.updateBook(b.id, { rating: v })} size={26} />
      </div>
      <div className="list">
        {next && <button className="item" onClick={() => { close(); player.playBook(next.id) }}><span className="lead"><Play size={17} /></span><span className="grow"><div className="small muted">Next in {b.series}</div><div style={{ fontWeight: 600 }}>{shortTitle(next.title)}</div></span></button>}
        {READING_SITES.map(([n, u]) => <a key={n} className="item" href={u(b.title, b.author)} target="_blank" rel="noreferrer"><span className="lead"><ExternalLink size={17} /></span><span className="grow">Log it on {n}</span></a>)}
        {b.offline && <button className="item" onClick={async () => {
          for (const t of library.tracks(b.id)) if (t.ref.startsWith('drive:')) await removeSaved(`drive:${t.ref.slice(6).split('/')[0]}`)
          await library.updateBook(b.id, { offline: false })
          toast('Removed the copy kept in this browser')
        }}><span className="lead"><Trash2 size={17} /></span><span className="grow">Remove the copy kept in this browser</span></button>}
        <button className="item" onClick={() => { close(); go(bookPath(b.id)) }}><span className="grow">Open the book page</span></button>
      </div>
    </Sheet>
  )
}

function useKeys(narrow: boolean) {
  useEffect(() => {
    let g = 0
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (document.querySelector('.scrim')) return
      const l = player.loaded
      if (Date.now() - g < 1000) {
        g = 0
        if (e.key === 'h') return go('home')
        if (e.key === 'b') return go('books')
        if (e.key === 'p') return go('podcasts')
      }
      switch (e.key) {
        case ' ': if (l) { e.preventDefault(); player.toggle() } break
        case 'ArrowLeft': if (l) { e.preventDefault(); e.shiftKey ? player.previousChapter() : player.skip(-settings.get('skipBackSec')) } break
        case 'ArrowRight': if (l) { e.preventDefault(); e.shiftKey ? player.nextChapter() : player.skip(settings.get('skipForwardSec')) } break
        case '[': if (l) player.setSpeed(player.speed - 0.05); break
        case ']': if (l) player.setSpeed(player.speed + 0.05); break
        case 'b': if (l) player.bookmarkHere(); break
        case 'c': if (l) ui.openClip(settings.get('clipLengthSec')); break
        case 's': if (l) { if (player.sleep.isOn) ui.open('sleep'); else startSleep(settings.get('lastSleepMinutes')) } break
        case '/': e.preventDefault(); go('search'); break
        case 'g': g = Date.now(); break
        case 'Escape': if (narrow && ui.playerOpen) ui.setPlayer(false); break
      }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [narrow])
}
