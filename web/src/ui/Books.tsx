import { ArrowUpDown, ChevronDown, FolderPlus, ChevronRight } from 'lucide-react'
import { library } from '../lib/library'
import { settings } from '../lib/settings'
import { useWatch } from '../lib/signal'
import { shortTitle } from '../lib/names'
import { seriesGroups, people, stackFront } from '../lib/collections'
import { type Book, STATUS_FINISHED, STATUS_IN_PROGRESS, STATUS_NEW, isExternal, progressOf, lastUsedAt } from '../lib/model'
import { Seg, openMenu, Cover } from './kit'
import { BookTile, SeriesStack } from './BookBits'
import { go, authorPath, narratorPath } from './router'

// Books: All (every book, with combinable filters), Series (stacks) and Authors (or narrators).

const FILTERS: [string, string, (b: Book) => boolean][] = [
  ['progress', 'In progress', b => b.status === STATUS_IN_PROGRESS && !isExternal(b)],
  ['new', 'Not started', b => b.status === STATUS_NEW && !isExternal(b)],
  ['finished', 'Finished', b => b.status === STATUS_FINISHED && !isExternal(b)],
  ['ebooks', 'Ebooks', b => !!b.ebook],
  ['other', 'Other apps', b => isExternal(b)],
]

export const SORTS: [string, string, (a: Book, b: Book) => number][] = [
  ['recent', 'Recently played', (a, b) => lastUsedAt(b) - lastUsedAt(a) || b.addedAt - a.addedAt],
  ['added', 'Recently added', (a, b) => b.addedAt - a.addedAt],
  ['title', 'Title', (a, b) => shortTitle(a.title).localeCompare(shortTitle(b.title))],
  ['author', 'Author', (a, b) => a.author.localeCompare(b.author) || a.series.localeCompare(b.series) || (a.seriesIndex ?? 0) - (b.seriesIndex ?? 0)],
  ['length', 'Length', (a, b) => b.durationMs - a.durationMs],
  ['progress', 'Progress', (a, b) => progressOf(b) - progressOf(a)],
]

export function sortBooks(list: Book[]): Book[] {
  const s = SORTS.find(x => x[0] === settings.get('booksSort')) ?? SORTS[0]
  return [...list].sort(s[2])
}

export function Books() {
  useWatch(library)
  useWatch(settings)
  const view = settings.get('booksView')
  const on = new Set(settings.get('booksFilters').split(',').filter(Boolean))
  const all = library.books()
  const filtered = on.size ? all.filter(b => FILTERS.some(([k, , f]) => on.has(k) && f(b))) : all
  const sortName = (SORTS.find(x => x[0] === settings.get('booksSort')) ?? SORTS[0])[1]
  const byNarrator = settings.get('byNarrator')

  const toggle = (k: string) => {
    const n = new Set(on)
    n.has(k) ? n.delete(k) : n.add(k)
    settings.set('booksFilters', [...n].join(','))
  }
  const sortMenu = (e: React.MouseEvent) => openMenu(e, [{ header: 'Sort by' }, ...SORTS.map(([k, l]) => ({ label: l, checked: settings.get('booksSort') === k, onClick: () => settings.set('booksSort', k) }))])

  return (
    <div className="page">
      <div className="page-head">
        <h1>Books</h1>
        <button className="btn small" onClick={() => go('sources')}><FolderPlus size={16} /> Add books</button>
      </div>
      <div className="row" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 12 }}>
        <Seg value={view} options={[[0, 'All'], [1, 'Series'], [2, 'Authors']]} onChange={v => settings.set('booksView', v)} />
        {view < 2 && <button className="chip" onClick={sortMenu}><ArrowUpDown size={14} /> {sortName}</button>}
        {view === 2 && (
          <button className="chip" onClick={e => openMenu(e, [
            { label: 'Authors', checked: !byNarrator, onClick: () => settings.set('byNarrator', false) },
            { label: 'Narrators', checked: byNarrator, onClick: () => settings.set('byNarrator', true) },
          ])}>{byNarrator ? 'Narrators' : 'Authors'} <ChevronDown size={14} /></button>
        )}
      </div>

      {view === 0 && (
        <>
          <div className="chips" style={{ marginBottom: 18 }}>
            {FILTERS.map(([k, l]) => <button key={k} className={'chip' + (on.has(k) ? ' on' : '')} aria-pressed={on.has(k)} onClick={() => toggle(k)}>{l}</button>)}
          </div>
          {filtered.length ? <div className="grid">{sortBooks(filtered).map(b => <BookTile key={b.id} b={b} />)}</div>
            : <p className="muted">{all.length ? 'No books match these filters.' : 'No books yet. Add a Google Drive folder or a folder on this computer.'}</p>}
        </>
      )}

      {view === 1 && <SeriesGrid all={all} />}
      {view === 2 && <PeopleList all={all} byNarrator={byNarrator} />}
    </div>
  )
}

function SeriesGrid({ all }: { all: Book[] }) {
  const groups = seriesGroups(all)
  const sort = SORTS.find(x => x[0] === settings.get('booksSort')) ?? SORTS[0]
  groups.sort((a, b) => sort[0] === 'title' ? a.name.localeCompare(b.name) : sort[2](stackFront(a.books), stackFront(b.books)))
  if (!groups.length) return <p className="muted">Books with a series name show up here, stacked. Add one from a book’s Edit info.</p>
  return <div className="grid">{groups.map(g => <SeriesStack key={g.name} name={g.name} books={g.books} />)}</div>
}

function PeopleList({ all, byNarrator }: { all: Book[]; byNarrator: boolean }) {
  const list = people(all, byNarrator)
  if (!list.length) return <p className="muted">{byNarrator ? 'Narrators show up here once your books have them.' : 'Authors show up here once your books have them.'}</p>
  return (
    <div className="list">
      {list.map(p => (
        <button key={p.name} className="item" onClick={() => go(byNarrator ? narratorPath(p.name) : authorPath(p.name))}>
          <div style={{ display: 'flex', width: 64, flex: 'none' }}>
            {p.books.slice(0, 3).map((b, i) => <Cover key={b.id} cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} radius={6} style={{ width: 40, marginLeft: i ? -26 : 0, boxShadow: '0 1px 4px rgba(0,0,0,.25)' }} />)}
          </div>
          <span className="grow">
            <div style={{ fontWeight: 600 }}>{p.name}</div>
            <div className="small muted">{p.books.length} {p.books.length === 1 ? 'book' : 'books'} · {p.books.filter(b => b.status === STATUS_FINISHED).length} finished</div>
          </span>
          <ChevronRight size={18} className="chev" />
        </button>
      ))}
    </div>
  )
}
