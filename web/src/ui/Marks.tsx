import { useState } from 'react'
import { Bookmark, Play, Trash2, Pencil, Image as ImageIcon, NotebookPen, MoreHorizontal } from 'lucide-react'
import { library } from '../lib/library'
import { player } from '../lib/player'
import { useWatch } from '../lib/signal'
import { Fmt, shortTitle } from '../lib/names'
import { deep, soft, hexCss } from '../lib/colors'
import { coverURLSync } from '../lib/db'
import type { Bookmark as BM, Clip } from '../lib/model'
import { PageHead, Sheet, openMenu, toast } from './kit'

// A book's bookmarks and clips: play from them, edit notes, make a quote card, export them all.

export function Marks({ id }: { id: string }) {
  useWatch(library)
  const b = library.book(id)
  const [editing, setEditing] = useState<{ kind: 'mark' | 'clip'; key: number; note: string } | null>(null)
  if (!b) return null
  const marks = library.bookmarks(id)
  const clips = library.clips(id)
  const playMark = async (m: BM) => { await player.playBook(id, false); await player.seek(m.positionMs); player.resume() }
  return (
    <div className="page" style={{ maxWidth: 820 }}>
      <PageHead title="Bookmarks & clips" backTo>
        <button className="btn small" onClick={() => exportNotes(id)}><NotebookPen size={16} /> Export</button>
      </PageHead>
      <p className="muted" style={{ marginTop: -10 }}>{shortTitle(b.title)}</p>

      <div className="listhead">Bookmarks</div>
      <div className="list">
        {!marks.length && <div className="item muted">Tap Bookmark in the player to mark a spot. Hold it (or right-click) to add a note.</div>}
        {marks.map(m => (
          <div key={m.createdAt} className="item">
            <button className="iconbtn filled" aria-label={`Play from ${Fmt.clock(m.positionMs)}`} onClick={() => playMark(m)}><Bookmark size={16} color="var(--accent)" /></button>
            <span className="grow">
              <div style={{ fontWeight: 600 }}>{Fmt.clock(m.positionMs)}{m.chapterTitle ? ` · ${m.chapterTitle}` : ''}</div>
              {m.note ? <div className="small" style={{ whiteSpace: 'pre-line' }}>{m.note}</div> : <div className="small faint">No note</div>}
              <div className="tiny faint">{Fmt.date(m.createdAt)}</div>
            </span>
            <button className="iconbtn" aria-label="More" onClick={e => openMenu(e, [
              { label: 'Play from here', icon: <Play size={17} />, onClick: () => playMark(m) },
              { label: 'Edit note', icon: <Pencil size={17} />, onClick: () => setEditing({ kind: 'mark', key: m.createdAt, note: m.note }) },
              { label: 'Delete', icon: <Trash2 size={17} />, danger: true, onClick: () => { library.deleteBookmark(m.createdAt); player.onSyncWorthy?.('bookmark') } },
            ])}><MoreHorizontal size={18} /></button>
          </div>
        ))}
      </div>

      <div className="listhead">Clips</div>
      <div className="list">
        {!clips.length && <div className="item muted">Tap Clip in the player to keep the last 30 seconds, with the quote if you like.</div>}
        {clips.map(c => (
          <div key={c.createdAt} className="item">
            <button className="iconbtn filled" aria-label="Play the clip" onClick={() => player.playRange(id, c.startMs, c.endMs)}><Play size={16} color="var(--accent)" /></button>
            <span className="grow">
              <div style={{ fontWeight: 600 }}>{Fmt.clock(c.startMs)}–{Fmt.clock(c.endMs)}{c.chapterTitle ? ` · ${c.chapterTitle}` : ''}</div>
              {c.note ? <div className="small" style={{ fontStyle: 'italic' }}>“{c.note}”</div> : <div className="small faint">No quote</div>}
            </span>
            <button className="iconbtn" aria-label="More" onClick={e => openMenu(e, [
              { label: 'Play', icon: <Play size={17} />, onClick: () => player.playRange(id, c.startMs, c.endMs) },
              { label: 'Edit quote', icon: <Pencil size={17} />, onClick: () => setEditing({ kind: 'clip', key: c.createdAt, note: c.note }) },
              { label: 'Quote card', icon: <ImageIcon size={17} />, onClick: () => quoteCard(c) },
              { label: 'Delete', icon: <Trash2 size={17} />, danger: true, onClick: () => { library.deleteClip(c.createdAt); player.onSyncWorthy?.('clip') } },
            ])}><MoreHorizontal size={18} /></button>
          </div>
        ))}
      </div>

      {editing && (
        <Sheet title={editing.kind === 'mark' ? 'Bookmark note' : 'Clip quote'} onClose={() => setEditing(null)}>
          <textarea className="field" value={editing.note} autoFocus onChange={e => setEditing({ ...editing, note: e.target.value })} />
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" onClick={async () => {
              if (editing.kind === 'mark') { const m = marks.find(x => x.createdAt === editing.key); if (m) await library.putBookmark({ ...m, note: editing.note.trim() }) }
              else { const c = clips.find(x => x.createdAt === editing.key); if (c) await library.putClip({ ...c, note: editing.note.trim() }) }
              player.onSyncWorthy?.('note')
              setEditing(null)
            }}>Save</button>
          </div>
        </Sheet>
      )}
    </div>
  )
}

function download(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

/** Your bookmarks and clips for a book as a Markdown file. */
export function exportNotes(id: string) {
  const b = library.book(id)
  if (!b) return
  const rows = [
    ...library.bookmarks(id).map(m => ({ at: m.positionMs, text: `- **${Fmt.clock(m.positionMs)}**${m.chapterTitle ? ` · ${m.chapterTitle}` : ''}${m.note ? `\n  ${m.note.replace(/\n/g, '\n  ')}` : ''}` })),
    ...library.clips(id).map(c => ({ at: c.startMs, text: `- **${Fmt.clock(c.startMs)}–${Fmt.clock(c.endMs)}** (clip)${c.chapterTitle ? ` · ${c.chapterTitle}` : ''}${c.note ? `\n  > ${c.note.replace(/\n/g, '\n  > ')}` : ''}` })),
  ].sort((a, b) => a.at - b.at)
  // Highlights and notes from the ebook, by chapter.
  const notes = library.notes(id)
  let reading = ''
  let lastChapter = ''
  for (const n of notes) {
    if (n.chapter && n.chapter !== lastChapter) { reading += `\n### ${n.chapter}\n\n`; lastChapter = n.chapter }
    if (n.kind === 'bookmark') reading += `- Bookmark · ${Math.round(n.fraction * 100)}%${n.text ? ` · ${n.text.slice(0, 120)}` : ''}\n`
    else reading += `> ${n.text.trim().replace(/\n/g, '\n> ')}\n${n.note ? `\n${n.note.trim()}\n` : ''}\n`
  }
  if (!rows.length && !notes.length) { toast('No bookmarks, clips or highlights yet'); return }
  const md = `# ${b.title}\n\n${b.author ? `*${b.author}*\n\n` : ''}${rows.length ? `## Bookmarks and clips\n\n${rows.map(r => r.text).join('\n')}\n` : ''}${notes.length ? `\n## Highlights\n${reading}` : ''}`
  download(`${shortTitle(b.title).replace(/[\\/:*?"<>|]/g, '')} notes.md`, new Blob([md], { type: 'text/markdown' }))
}

/** A square image of a clip's quote on the book's colors. */
export async function quoteCard(c: Clip) {
  const size = 1080
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const g = cv.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, size, size)
  grad.addColorStop(0, deep(c.color))
  grad.addColorStop(1, '#0b0b0b')
  g.fillStyle = grad
  g.fillRect(0, 0, size, size)
  const coverUrl = coverURLSync(c.cover)
  if (coverUrl) {
    try {
      const img = new Image()
      img.src = coverUrl
      await img.decode()
      g.save()
      const r = 26, x = 90, y = 90, w = 200
      g.beginPath(); g.roundRect(x, y, w, w, r); g.clip()
      g.drawImage(img, x, y, w, w)
      g.restore()
    } catch { /* no cover */ }
  }
  g.fillStyle = soft(c.color)
  g.font = '600 34px -apple-system, Segoe UI, Roboto, sans-serif'
  g.fillText(shortTitle(c.title), 320, 170)
  g.globalAlpha = 0.8
  g.font = '28px -apple-system, Segoe UI, Roboto, sans-serif'
  g.fillText(c.subtitle, 320, 216)
  g.globalAlpha = 1
  g.fillStyle = '#fff'
  const quote = c.note || `${c.chapterTitle} · ${Fmt.clock(c.startMs)}`
  let fs = 64
  let lines: string[] = []
  do {
    g.font = `600 ${fs}px Georgia, 'Times New Roman', serif`
    lines = wrap(g, `“${quote}”`, size - 180)
    fs -= 4
  } while (lines.length * fs * 1.3 > 560 && fs > 30)
  lines.forEach((l, i) => g.fillText(l, 90, 400 + i * (fs + 4) * 1.3))
  g.fillStyle = hexCss(0xff8a3d)
  g.font = '700 26px -apple-system, Segoe UI, Roboto, sans-serif'
  g.fillText('EMBER', 90, size - 90)
  cv.toBlob(blob => {
    if (!blob) return
    const file = new File([blob], 'Ember quote.png', { type: 'image/png' })
    if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file] }).catch(() => download(file.name, blob))
    else download(file.name, blob)
  }, 'image/png')
}

function wrap(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = []
  let cur = ''
  for (const w of text.split(/\s+/)) {
    const t = cur ? cur + ' ' + w : w
    if (g.measureText(t).width > width && cur) { out.push(cur); cur = w } else cur = t
  }
  if (cur) out.push(cur)
  return out
}
