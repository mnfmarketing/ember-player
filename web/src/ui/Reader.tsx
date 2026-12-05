import { useEffect, useRef, useState } from 'react'
import { library } from '../lib/library'
import { useWatch } from '../lib/signal'
import { settings } from '../lib/settings'
import { ebookFile, ebookName } from '../lib/ebook'
import type { EbookNote } from '../lib/model'
import { toast } from './kit'
import { back, bookPath } from './router'

// The ebook reader: the same reader the phones use (public/reader), in a frame that fills the window.
// Ember hands it the book and your place, and saves what it reports back (place, highlights, settings).

export function Reader({ id, at }: { id: string; at?: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [bg, setBg] = useState<string | null>(null)
  useWatch(library)
  const loaded = library.loaded

  useEffect(() => {
    if (!loaded) return
    let alive = true
    const b = library.book(id)
    if (!b) { setProblem('This book isn’t in your library anymore.'); return }
    setProblem(null)
    const dark = document.documentElement.dataset.dark === '1'
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e87a2e'
    let ready = false
    let blob: Blob | null = null
    const openIfReady = () => {
      const w = frame.current?.contentWindow as any
      if (w?.emberReader) ready = true
      if (!alive || !ready || !blob || !w?.emberReader) return
      const book = library.book(id)!
      w.emberReader.open({
        blob,
        name: ebookName(book.ebook!),
        title: book.title,
        author: book.author,
        dark,
        accent,
        position: { cfi: at || book.readCfi || '', fraction: book.readFraction ?? 0 },
        annotations: library.notes(id).map(n => ({ ...n, id: `n${n.createdAt}` })),
        prefs: settings.get('readerPrefs') ?? undefined,
      })
    }
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = e.data?.emberReader
      if (!m) return
      switch (m.type) {
        case 'ready': ready = true; openIfReady(); break
        case 'close': back(bookPath(id)); break
        case 'relocate': if (m.cfi) library.setReadPlace(id, m.cfi, m.fraction ?? 0); break
        case 'annotations': {
          const list: EbookNote[] = (m.annotations ?? []).filter((a: any) => a?.createdAt).map((a: any) => ({
            bookId: id, kind: a.kind ?? 'highlight', cfi: a.cfi ?? '', text: a.text ?? '', color: a.color ?? '',
            note: a.note ?? '', chapter: a.chapter ?? '', fraction: a.fraction ?? 0, createdAt: a.createdAt,
          }))
          library.replaceNotes(id, list)
          break
        }
        case 'prefs': settings.set('readerPrefs', m.prefs ?? null); break
        case 'info': learn(id, m); break
        case 'theme': setBg(m.bg ?? null); break
        case 'share': {
          const text = `“${(m.text ?? '').trim()}”${m.title ? `\n— ${m.title}${m.author ? `, ${m.author}` : ''}` : ''}${m.note ? `\n\n${m.note}` : ''}`
          if (navigator.share) navigator.share({ text }).catch(() => {})
          else navigator.clipboard?.writeText(text).then(() => toast('Copied'))
          break
        }
        case 'copy': navigator.clipboard?.writeText(m.text ?? '').then(() => toast('Copied')); break
        case 'link': if (/^https?:/i.test(m.url ?? '')) window.open(m.url, '_blank', 'noopener'); break
        case 'error': if (m.old) setProblem('This browser is too old for the reader. Update it, then open the book again.'); break
      }
    }
    addEventListener('message', onMessage)
    ;(async () => {
      try {
        blob = await ebookFile(b, (done, total) => { if (alive && total) setProgress(done / total) })
        setProgress(null)
        openIfReady()
      } catch (e: any) {
        if (alive) setProblem(e?.message ?? String(e))
      }
    })()
    return () => { alive = false; removeEventListener('message', onMessage) }
  }, [id, attempt, loaded])

  // The reader handles Escape and the arrow keys itself; give it the keyboard.
  useEffect(() => { const t = setTimeout(() => frame.current?.contentWindow?.focus(), 400); return () => clearTimeout(t) }, [id, attempt])

  return (
    <div className="readerscreen" style={{ background: bg ?? undefined }}>
      {problem ? (
        <div className="readerproblem">
          <h2>This book can’t be opened</h2>
          <p className="muted">{problem}</p>
          <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
            <button className="btn" onClick={() => setAttempt(a => a + 1)}>Try again</button>
            <button className="btn ghost" onClick={() => back(bookPath(id))}>Close</button>
          </div>
        </div>
      ) : (
        <>
          {progress !== null && (
            <div className="readerproblem">
              <p className="muted">Getting the book from Google Drive…</p>
              <div className="pline" style={{ width: 220 }}><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            </div>
          )}
          <iframe ref={frame} key={attempt} src="./reader/index.html" title="Ebook reader" allow="clipboard-write" />
        </>
      )}
    </div>
  )
}

/** Fills in a book that's only an ebook with what the ebook says about itself. */
async function learn(id: string, m: any) {
  const b = library.book(id)
  if (!b || b.kind !== 1 || b.userEdited) return
  const patch: any = {}
  if (!b.desc && m.description) patch.desc = m.description
  if (!b.author && m.author) patch.author = m.author
  if (Object.keys(patch).length) await library.updateBook(id, patch)
}
