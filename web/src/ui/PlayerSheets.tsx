import { useEffect, useState } from 'react'
import { Check, Minus, Plus, Play, Moon, Square } from 'lucide-react'
import { player } from '../lib/player'
import { library } from '../lib/library'
import { settings } from '../lib/settings'
import { useWatch } from '../lib/signal'
import { Fmt } from '../lib/names'
import { PRESETS, BAND_LABELS, presetGains } from '../lib/sound'
import { download } from '../lib/drive'
import { fileAt } from '../lib/localfs'
import { google } from '../lib/google'
import { Sheet, Toggle, toast, Item } from './kit'
import { ui } from './uistate'
import { startSleep, real } from './PlayerView'

// The player's sheets: speed, sleep, chapters, bookmark, clip, sound, PDF.

export function PlayerSheets() {
  useWatch(ui)
  const close = () => ui.close()
  switch (ui.sheet) {
    case 'speed': return <SpeedSheet onClose={close} />
    case 'sleep': return <SleepSheet onClose={close} />
    case 'chapters': return <ChaptersSheet onClose={close} />
    case 'bookmark': return <BookmarkSheet onClose={close} />
    case 'clip': return <ClipSheet onClose={close} seconds={ui.clipSeconds} />
    case 'sound': return <SoundSheet onClose={close} />
    case 'pdf': return <PdfSheet onClose={close} bookId={ui.pdfBook} />
    default: return null
  }
}

const PRESET_SPEEDS = [0.8, 0.9, 1, 1.1, 1.2, 1.25, 1.3, 1.4, 1.5, 1.75, 2, 2.5]

function SpeedSheet({ onClose }: { onClose: () => void }) {
  useWatch(player)
  const s = player.speed
  return (
    <Sheet title="Speed" onClose={onClose}>
      <div className="bigspeed">{Fmt.speed(s)}</div>
      <div className="row" style={{ marginBottom: 14 }}>
        <button className="iconbtn filled" aria-label="Slower" onClick={() => player.setSpeed(s - 0.05)}><Minus size={18} /></button>
        <input type="range" min={0.5} max={3.5} step={0.05} value={s} onChange={e => player.setSpeed(parseFloat(e.target.value))} aria-label="Speed" />
        <button className="iconbtn filled" aria-label="Faster" onClick={() => player.setSpeed(s + 0.05)}><Plus size={18} /></button>
      </div>
      <div className="speedgrid">
        {PRESET_SPEEDS.map(v => <button key={v} className={Math.abs(v - s) < 0.001 ? 'on' : ''} onClick={() => player.setSpeed(v)}>{Fmt.speed(v)}</button>)}
      </div>
      <p className="small muted" style={{ marginTop: 14 }}>Each book keeps its own speed. Time left on screen counts at this speed.</p>
    </Sheet>
  )
}

function SleepSheet({ onClose }: { onClose: () => void }) {
  useWatch(player)
  const t = player.sleep
  const left = t.secondsLeft(player.positionMs, player.speed)
  return (
    <Sheet title="Sleep timer" onClose={onClose}>
      {t.isOn && (
        <div className="card row" style={{ marginBottom: 14 }}>
          <Moon size={20} color="var(--accent)" />
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{t.mode.kind === 'chapter' ? 'At the end of this chapter' : `${Fmt.clock((left ?? 0) * 1000)} left`}</div>
            <div className="small muted">Ember pauses then{settings.get('sleepFade') ? ', fading out over the last 10 seconds' : ''}.</div>
          </div>
          {t.mode.kind === 'minutes' && <button className="btn small" onClick={() => { t.extend(player.positionMs); player.changed() }}>Start over</button>}
          <button className="btn small danger" onClick={() => { t.cancel(); player.changed() }}>Turn off</button>
        </div>
      )}
      <div className="list">
        {[5, 10, 15, 20, 30, 45, 60, 90].map(m => (
          <Item key={m} title={`${m} minutes`} onClick={() => { startSleep(m); onClose() }} right={settings.get('lastSleepMinutes') === m ? <span className="small muted">Last used</span> : null} />
        ))}
        <Item title="End of chapter" sub={player.chapter ? `${Fmt.duration(real(player.chapterEnd - player.positionMs))} from now` : undefined}
          onClick={() => { t.startEndOfChapter(player.positionMs, player.chapterEnd); player.changed(); onClose() }} />
      </div>
      <div className="list" style={{ marginTop: 14 }}>
        <Item title="Fade out at the end" right={<Toggle on={settings.get('sleepFade')} onChange={v => settings.set('sleepFade', v)} label="Fade out" />} />
      </div>
    </Sheet>
  )
}

function ChaptersSheet({ onClose }: { onClose: () => void }) {
  useWatch(player)
  const l = player.loaded
  const ci = player.chapterIndex
  useEffect(() => { document.getElementById(`ch-${ci}`)?.scrollIntoView({ block: 'center' }) }, [])
  if (!l) return null
  const heard = (end: number) => end <= player.positionMs
  return (
    <Sheet title="Chapters" onClose={onClose}>
      <div className="list">
        {l.chapters.map((c, i) => (
          <button id={`ch-${i}`} key={i} className={'item' + (i === ci ? ' now' : '')} style={i === ci ? { background: 'var(--accent-soft)' } : undefined} onClick={() => { player.goToChapter(i); onClose() }}>
            <span className="num faint small" style={{ width: 24, textAlign: 'right' }}>{i + 1}</span>
            <span className="grow">
              <div style={{ fontWeight: i === ci ? 700 : 500 }} className="ellipsis">{c.title}</div>
              <div className="small muted">{Fmt.clock(c.startMs)} · {Fmt.duration(c.endMs - c.startMs)}</div>
            </span>
            {i === ci ? <span className="small" style={{ color: 'var(--accent)', fontWeight: 600 }}>Playing</span> : heard(c.endMs) ? <Check size={16} color="var(--text3)" aria-label="Heard" /> : null}
          </button>
        ))}
      </div>
    </Sheet>
  )
}

function BookmarkSheet({ onClose }: { onClose: () => void }) {
  const [note, setNote] = useState('')
  const pos = player.positionMs
  return (
    <Sheet title={`Bookmark at ${Fmt.clock(pos)}`} onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>{player.chapter?.title}</p>
      <textarea className="field" placeholder="Add a note (optional)" value={note} onChange={e => setNote(e.target.value)} autoFocus />
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={async () => { await player.bookmarkHere(note.trim()); onClose() }}>Save bookmark</button>
      </div>
    </Sheet>
  )
}

function ClipSheet({ onClose, seconds }: { onClose: () => void; seconds: number }) {
  const l = player.loaded
  const [range, setRange] = useState<[number, number]>(() => player.clipRange(seconds))
  const [note, setNote] = useState('')
  const [previewing, setPreviewing] = useState(false)
  if (!l) return null
  const nudge = (i: 0 | 1, d: number) => setRange(r => { const n: [number, number] = [...r]; n[i] = Math.max(0, n[i] + d); if (n[1] - n[0] < 2000) return r; return n })
  const save = async () => {
    const b = !l.isEpisode ? library.book(l.id) : undefined
    await library.putClip({
      mediaId: l.id, title: l.title, subtitle: l.subtitle, startMs: range[0], endMs: range[1], note: note.trim(), chapterTitle: player.chapter?.title ?? '',
      cover: b?.cover ?? l.cover, color: l.color, createdAt: Date.now(),
    })
    player.onSyncWorthy?.('clip')
    toast('Clip saved')
    onClose()
  }
  return (
    <Sheet title="New clip" onClose={onClose}>
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <div className="small muted">Starts</div>
            <div className="row"><button className="iconbtn filled" aria-label="Start earlier" onClick={() => nudge(0, -5000)}><Minus size={16} /></button>
              <b style={{ fontVariantNumeric: 'tabular-nums' }}>{Fmt.clock(range[0])}</b>
              <button className="iconbtn filled" aria-label="Start later" onClick={() => nudge(0, 5000)}><Plus size={16} /></button></div>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div className="small muted">Length</div>
            <b>{Math.round((range[1] - range[0]) / 1000)}s</b>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="small muted">Ends</div>
            <div className="row"><button className="iconbtn filled" aria-label="End earlier" onClick={() => nudge(1, -5000)}><Minus size={16} /></button>
              <b style={{ fontVariantNumeric: 'tabular-nums' }}>{Fmt.clock(range[1])}</b>
              <button className="iconbtn filled" aria-label="End later" onClick={() => nudge(1, 5000)}><Plus size={16} /></button></div>
          </div>
        </div>
        <button className="btn small" style={{ marginTop: 12 }} onClick={() => {
          if (previewing) { player.pause(); setPreviewing(false) } else { player.playRange(l.id, range[0], range[1]); setPreviewing(true) }
        }}>{previewing ? <><Square size={14} /> Stop</> : <><Play size={14} /> Hear it</>}</button>
      </div>
      <textarea className="field" placeholder="The quote, or a note (optional)" value={note} onChange={e => setNote(e.target.value)} />
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={save}>Save clip</button>
      </div>
    </Sheet>
  )
}

export function SoundSheet({ onClose }: { onClose: () => void }) {
  useWatch(settings)
  useWatch(player)
  const l = player.loaded
  const b = l && !l.isEpisode ? library.book(l.id) : undefined
  const gains = presetGains(settings.get('eqPreset'), settings.get('eqCustom'))
  const own = b?.customEffects
  return (
    <Sheet title="Sound" onClose={onClose}>
      {b && (
        <div className="list" style={{ marginBottom: 14 }}>
          <Item title="Settings just for this book" sub="Trim silence and voice boost for this book only" right={<Toggle on={!!own} onChange={v => { library.updateBook(b.id, { customEffects: v, trimSilence: settings.get('trimSilence'), voiceBoost: settings.get('voiceBoost') }).then(() => player.soundChanged()) }} />} />
          {own && <>
            <Item title="Trim silence" right={<Toggle on={b.trimSilence} onChange={v => library.updateBook(b.id, { trimSilence: v }).then(() => player.soundChanged())} />} />
            <Item title="Voice boost" right={<Toggle on={b.voiceBoost} onChange={v => library.updateBook(b.id, { voiceBoost: v }).then(() => player.soundChanged())} />} />
          </>}
        </div>
      )}
      <div className="list">
        {!own && <>
          <Item title="Trim silence" sub="Quiet stretches play faster" right={<Toggle on={settings.get('trimSilence')} onChange={v => settings.set('trimSilence', v)} />} />
          <Item title="Voice boost" sub="Clearer, more even voices" right={<Toggle on={settings.get('voiceBoost')} onChange={v => settings.set('voiceBoost', v)} />} />
        </>}
        <Item title="Even out loudness" sub="Quiet and loud books play at about the same volume" right={<Toggle on={settings.get('levelLoudness')} onChange={v => settings.set('levelLoudness', v)} />} />
        <Item title="Equalizer" right={<Toggle on={settings.get('eqOn')} onChange={v => settings.set('eqOn', v)} />} />
      </div>
      {settings.get('eqOn') && (
        <>
          <div className="chips" style={{ margin: '14px 0' }}>
            {PRESETS.map(p => <button key={p.key} className={'chip' + (settings.get('eqPreset') === p.key ? ' on' : '')} onClick={() => settings.set('eqPreset', p.key)}>{p.label}</button>)}
            <button className={'chip' + (settings.get('eqPreset') === 'custom' ? ' on' : '')} onClick={() => { settings.set('eqCustom', gains); settings.set('eqPreset', 'custom') }}>Custom</button>
          </div>
          <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
            {BAND_LABELS.map((lbl, i) => (
              <div key={lbl} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                <span className="small" style={{ fontWeight: 600 }}>{gains[i] > 0 ? '+' : ''}{gains[i]}</span>
                <input type="range" min={-12} max={12} step={1} value={gains[i]} aria-label={`${lbl} level`}
                  style={{ writingMode: 'vertical-lr', direction: 'rtl', height: 120, width: 24 } as any}
                  onChange={e => { const g = [...gains]; g[i] = parseInt(e.target.value, 10); settings.set('eqCustom', g); settings.set('eqPreset', 'custom') }} />
                <span className="tiny muted">{lbl}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {l?.refs[0]?.startsWith('url:') && <p className="small muted">This episode comes straight from the show’s site, so sound options don’t apply to it.</p>}
    </Sheet>
  )
}

function PdfSheet({ onClose, bookId }: { onClose: () => void; bookId: string }) {
  const b = library.book(bookId)
  const [url, setUrl] = useState<string | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let u: string | null = null
    ;(async () => {
      try {
        if (!b?.pdf) throw new Error('This book has no PDF.')
        let blob: Blob | null = null
        if (b.pdf.startsWith('drive:')) {
          if (!google.valid && !(await google.renewFromClick())) throw new Error('Reconnect Google Drive to open the PDF.')
          blob = await download(b.pdf.slice(6))
        } else if (b.pdf.startsWith('local:')) {
          const rest = b.pdf.slice(6)
          const i = rest.indexOf('/')
          blob = await fileAt(rest.slice(0, i), rest.slice(i + 1))
        }
        if (!blob) throw new Error('Ember can’t open the PDF right now.')
        u = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }))
        setUrl(u)
      } catch (e: any) { setErr(e?.message ?? String(e)) }
    })()
    return () => { if (u) URL.revokeObjectURL(u) }
  }, [bookId])
  return (
    <Sheet title="PDF" onClose={onClose} wide actions={url ? <a className="btn small" href={url} target="_blank" rel="noreferrer">Open in a tab</a> : undefined}>
      {err ? <p className="muted">{err}</p> : url ? <iframe title="Book PDF" src={url} style={{ width: '100%', height: '70vh', border: 0, borderRadius: 12, background: '#fff' }} /> : <p className="muted">Opening…</p>}
    </Sheet>
  )
}
