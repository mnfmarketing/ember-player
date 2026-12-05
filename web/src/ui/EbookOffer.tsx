import { useState } from 'react'
import { BookOpenText, ChevronRight, Search } from 'lucide-react'
import { library } from '../lib/library'
import { scans } from '../lib/scan'
import { useWatch } from '../lib/signal'
import { shortTitle } from '../lib/names'
import { isPlayable, type Book } from '../lib/model'
import { Cover, Sheet, toast } from './kit'
import { go, bookPath } from './router'

// After adding an ebook on its own: "This looks like the ebook of …" (or, for a single ebook with no
// match, the choice to attach it to an audiobook anyway).

export function EbookOfferSheet() {
  useWatch(scans)
  useWatch(library)
  const [choosing, setChoosing] = useState(false)
  const [q, setQ] = useState('')
  const offer = scans.offers[0]
  const e = offer && library.book(offer.ebookId)
  if (!offer || !e) return null
  const close = () => { setChoosing(false); setQ(''); scans.dismissOffer() }
  const attach = async (b: Book) => {
    await scans.attach(e.id, b.id)
    setChoosing(false); setQ('')
    toast(`Ebook added to ${shortTitle(b.title)}`)
    go(bookPath(b.id))
  }
  const all = library.books().filter(isPlayable)
    .filter(b => !q.trim() || `${b.title} ${b.author}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.title.localeCompare(b.title)).slice(0, 60)
  const Row = ({ b }: { b: Book }) => (
    <button className="item" onClick={() => attach(b)}>
      <Cover cover={b.cover} title={shortTitle(b.title)} color={b.coverColor} style={{ width: 40 }} radius={6} />
      <span className="grow"><div style={{ fontWeight: 600 }} className="clamp2">{b.title}</div><div className="small muted ellipsis">{b.author}{b.ebook ? ' · has an ebook (this replaces it)' : ''}</div></span>
      <ChevronRight size={18} className="chev" />
    </button>
  )
  return (
    <Sheet title={<span className="row" style={{ gap: 8 }}><BookOpenText size={18} /> {shortTitle(e.title)}</span>} onClose={close}>
      {choosing ? (
        <>
          <p className="muted" style={{ marginTop: 0 }}>Which audiobook does it go with?</p>
          <label className="search"><Search size={16} /><input autoFocus value={q} onChange={ev => setQ(ev.target.value)} placeholder="Search your audiobooks" /></label>
          <div className="list" style={{ maxHeight: 360, overflow: 'auto', marginTop: 8 }}>{all.map(b => <Row key={b.id} b={b} />)}</div>
          <button className="btn ghost" onClick={() => setChoosing(false)}>Back</button>
        </>
      ) : offer.matches.length ? (
        <>
          <p className="muted" style={{ marginTop: 0 }}>{offer.matches.length === 1 ? 'This looks like the ebook of' : 'This looks like the ebook of one of these'}</p>
          <div className="list">{offer.matches.map(b => <Row key={b.id} b={b} />)}</div>
          <p className="small muted">Pick the audiobook to add the ebook to it: you’ll get a Read button on that book.</p>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" onClick={close}>Keep it as its own book</button>
            <button className="btn ghost" onClick={() => setChoosing(true)}>Choose another audiobook…</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>Added as its own book. It doesn’t match an audiobook in your library.</p>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => { close(); go(bookPath(e.id)) }}>Open it</button>
            <button className="btn ghost" onClick={() => setChoosing(true)}>Attach to an audiobook…</button>
          </div>
        </>
      )}
    </Sheet>
  )
}
