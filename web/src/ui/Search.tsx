import { useEffect, useRef, useState } from 'react'
import { Search as SearchIcon, X, User, Mic, Layers, ListTree, Bookmark, Scissors, Podcast, Settings as Gear } from 'lucide-react'
import { library } from '../lib/library'
import { podcasts } from '../lib/podcasts'
import { player } from '../lib/player'
import { useWatch } from '../lib/signal'
import { Fmt, shortTitle, narratorsOf } from '../lib/names'
import { seriesGroups } from '../lib/collections'
import { Cover, Item, useNarrow } from './kit'
import { BookTile } from './BookBits'
import { go, replace, authorPath, narratorPath, seriesPath } from './router'
import { SETTINGS_INDEX } from './Settings'
import { ui } from './uistate'

const GENERIC = /^(chapter|part|track|disc|section|file)\s*\d+$/i

// One search for everything: books, people, series, chapter names, your notes, podcasts and settings.

export function Search({ initial }: { initial: string }) {
  useWatch(library)
  useWatch(podcasts)
  const narrow = useNarrow()
  const [q, setQ] = useState(initial)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { const t = setTimeout(() => replace(q ? `search?q=${encodeURIComponent(q)}` : 'search'), 300); return () => clearTimeout(t) }, [q])
  const t = q.trim().toLowerCase()
  const has = (s: string) => s.toLowerCase().includes(t)
  const books = library.books()

  const r = t.length < 2 ? null : {
    books: books.filter(b => has(b.title) || has(b.author) || has(b.narrator) || has(b.series)),
    authors: [...new Set(books.map(b => b.author).filter(a => a && has(a)))],
    narrators: [...new Set(books.flatMap(b => narratorsOf(b.narrator)).filter(has))],
    series: seriesGroups(books).filter(g => has(g.name)),
    chapters: books.flatMap(b => library.chapters(b.id).filter(c => !GENERIC.test(c.title.trim()) && has(c.title)).map(c => ({ b, c }))).slice(0, 30),
    marks: library.allBookmarks().filter(m => m.note && has(m.note)).slice(0, 20),
    clips: library.clips().filter(c => c.note && has(c.note)).slice(0, 20),
    shows: podcasts.podcasts().filter(p => has(p.title) || has(p.author)),
    episodes: podcasts.podcasts().flatMap(p => podcasts.episodes(p.id).filter(e => has(e.title))).slice(0, 20),
    settings: SETTINGS_INDEX.filter(([label, , words]) => has(label) || has(words)).slice(0, 8),
  }
  const playAt = async (bookId: string, ms: number) => {
    await player.playBook(bookId, false)
    await player.seek(ms)
    player.resume()
    if (narrow) ui.setPlayer(true)
  }
  const none = r && Object.values(r).every(v => !v.length)

  return (
    <div className="page">
      <div className="page-head"><h1>Search</h1></div>
      <div className="search" style={{ maxWidth: 640 }}>
        <SearchIcon size={18} className="faint" />
        <input ref={input} value={q} onChange={e => setQ(e.target.value)} placeholder="Books, authors, chapters, notes, podcasts, settings" aria-label="Search" />
        {q && <button className="iconbtn" aria-label="Clear" onClick={() => setQ('')}><X size={16} /></button>}
      </div>
      {!r && <p className="muted" style={{ marginTop: 20 }}>Search finds chapter names and the notes on your bookmarks and clips too.</p>}
      {none && <p className="muted" style={{ marginTop: 20 }}>Nothing found for “{q}”.</p>}
      {r && (
        <>
          {r.books.length > 0 && <><h2 className="sec">Books</h2><div className="grid">{r.books.slice(0, 24).map(b => <BookTile key={b.id} b={b} />)}</div></>}
          {(r.authors.length > 0 || r.narrators.length > 0 || r.series.length > 0) && (
            <><h2 className="sec">People and series</h2>
              <div className="list">
                {r.authors.map(a => <Item key={'a' + a} icon={<User size={18} />} title={a} sub="Author" chevron onClick={() => go(authorPath(a))} />)}
                {r.narrators.map(n => <Item key={'n' + n} icon={<Mic size={18} />} title={n} sub="Narrator" chevron onClick={() => go(narratorPath(n))} />)}
                {r.series.map(s => <Item key={'s' + s.name} icon={<Layers size={18} />} title={s.name} sub={`Series · ${s.books.length} books`} chevron onClick={() => go(seriesPath(s.name))} />)}
              </div></>
          )}
          {r.chapters.length > 0 && (
            <><h2 className="sec">Chapters</h2>
              <div className="list">{r.chapters.map(({ b, c }) => (
                <Item key={b.id + c.idx} icon={<ListTree size={18} />} title={c.title} sub={`${shortTitle(b.title)} · ${Fmt.clock(c.startMs)}`} onClick={() => playAt(b.id, c.startMs)} />
              ))}</div></>
          )}
          {(r.marks.length > 0 || r.clips.length > 0) && (
            <><h2 className="sec">Your notes</h2>
              <div className="list">
                {r.marks.map(m => <Item key={'m' + m.createdAt} icon={<Bookmark size={18} />} title={m.note} sub={`${shortTitle(library.book(m.bookId)?.title ?? '')} · ${Fmt.clock(m.positionMs)}`} onClick={() => playAt(m.bookId, m.positionMs)} />)}
                {r.clips.map(c => <Item key={'c' + c.createdAt} icon={<Scissors size={18} />} title={`“${c.note}”`} sub={`${shortTitle(c.title)} · ${Fmt.clock(c.startMs)}`} onClick={() => player.playRange(c.mediaId, c.startMs, c.endMs)} />)}
              </div></>
          )}
          {(r.shows.length > 0 || r.episodes.length > 0) && (
            <><h2 className="sec">Podcasts</h2>
              <div className="list">
                {r.shows.map(p => <button key={p.id} className="item" onClick={() => go(`podcast/${encodeURIComponent(p.id)}`)}><Cover cover={p.artworkURL} title={p.title} color={p.color} style={{ width: 40 }} radius={8} /><span className="grow"><div style={{ fontWeight: 600 }}>{p.title}</div><div className="small muted">{p.author}</div></span></button>)}
                {r.episodes.map(e => <Item key={e.id} icon={<Podcast size={18} />} title={e.title} sub={podcasts.podcast(e.podcastId)?.title} onClick={() => { player.playEpisode(e.id); if (narrow) ui.setPlayer(true) }} />)}
              </div></>
          )}
          {r.settings.length > 0 && (
            <><h2 className="sec">Settings</h2>
              <div className="list">{r.settings.map(([label, path]) => <Item key={label} icon={<Gear size={18} />} title={label} chevron onClick={() => go(path)} />)}</div></>
          )}
        </>
      )}
    </div>
  )
}
