import { library } from '../lib/library'
import { useWatch } from '../lib/signal'
import { collectionBooks, nextInSeriesList, type CollectionKind } from '../lib/collections'
import { STATUS_FINISHED } from '../lib/model'
import { Fmt } from '../lib/names'
import { PageHead, ProgressLine } from './kit'
import { BookTile, NextInSeriesCard } from './BookBits'

/** A series, author or narrator page. */
export function Collection({ kind, name }: { kind: CollectionKind; name: string }) {
  useWatch(library)
  const list = collectionBooks(kind, name, library.books())
  const done = list.filter(b => b.status === STATUS_FINISHED).length
  const next = kind === 'series' ? nextInSeriesList(list) : null
  const total = list.reduce((a, b) => a + b.durationMs, 0)
  return (
    <div className="page">
      <PageHead title={name} backTo="books" />
      <div className="muted" style={{ marginTop: -10, marginBottom: 14 }}>
        {kind === 'series' ? 'Series' : kind === 'author' ? 'Author' : 'Narrator'} · {list.length} {list.length === 1 ? 'book' : 'books'} · {done} finished{total ? ` · ${Fmt.duration(total)}` : ''}
      </div>
      {kind === 'series' && <div style={{ maxWidth: 520, marginBottom: 16 }}><ProgressLine value={list.length ? done / list.length : 0} /></div>}
      {next && <div style={{ maxWidth: 560, marginBottom: 22 }}><NextInSeriesCard b={next} /></div>}
      <div className="grid">
        {list.map(b => <BookTile key={b.id} b={b} sub={kind === 'series' && b.seriesIndex != null ? `Book ${Fmt.seriesNumber(b.seriesIndex)}` : kind === 'author' ? b.series || b.narrator : b.author} />)}
      </div>
    </div>
  )
}
