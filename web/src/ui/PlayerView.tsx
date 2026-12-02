import { useRef, useState, useCallback } from 'react'
import {
  ChevronDown, MoreHorizontal, History, FileText, List, ChevronRight, SkipBack, SkipForward, Play, Pause, RotateCcw, RotateCw,
  Moon, Bookmark, Scissors, SlidersHorizontal, Info, Share2, Settings2, Loader2, CloudOff, Undo2,
} from 'lucide-react'
import { player } from '../lib/player'
import { library } from '../lib/library'
import { settings } from '../lib/settings'
import { useWatch } from '../lib/signal'
import { Fmt } from '../lib/names'
import { deep, soft } from '../lib/colors'
import { Cover, openMenu, useLongPress, toast } from './kit'
import { go, bookPath } from './router'
import { ui } from './uistate'

// The player: the column beside your library on a computer, full screen on a phone.

export function chapterLabel() {
  const l = player.loaded
  if (!l) return ''
  return player.chapter?.title ?? l.title
}

/** Time in real minutes at the listening speed. */
export const real = (ms: number) => Math.max(ms, 0) / Math.max(player.speed, 0.1)

export function PlayerView({ full, onClose }: { full?: boolean; onClose?: () => void }) {
  useWatch(player)
  useWatch(settings)
  const l = player.loaded
  if (!l) return null
  const color = l.color
  const bg = `linear-gradient(180deg, ${deep(color)} 0%, color-mix(in srgb, ${deep(color)} 55%, #050505) 62%, #050505 100%)`
  const chapters = l.chapters
  const ci = player.chapterIndex
  const cStart = player.chapterStart, cEnd = player.chapterEnd
  const inChapter = Math.max(player.positionMs - cStart, 0)
  const chapterLen = Math.max(cEnd - cStart, 1)
  const bookLeft = real(l.durationMs - player.positionMs)
  const pct = l.durationMs > 0 ? Math.round((player.positionMs / l.durationMs) * 100) : 0
  const showPercent = settings.get('showPercent')
  const sleep = player.sleep.shortLabel
  const book = !l.isEpisode ? library.book(l.id) : undefined

  return (
    <div className={'player' + (full ? ' full' : '')} style={{ background: bg, ['--soft' as any]: soft(color) }}>
      <div className="top">
        {full ? <button className="roundbtn" aria-label="Close the player" onClick={onClose}><ChevronDown size={22} /></button>
          : <span className="tiny" style={{ color: soft(color), fontWeight: 700, letterSpacing: '0.08em' }}>NOW PLAYING</span>}
        <button className="roundbtn" aria-label="More" onClick={e => openMenu(e, [
          ...(l.isEpisode ? [] : [
            { label: 'Bookmarks & clips', icon: <Bookmark size={17} />, onClick: () => { onClose?.(); go(`marks/${encodeURIComponent(l.id)}`) } },
            { label: 'Sound & EQ', icon: <SlidersHorizontal size={17} />, onClick: () => ui.open('sound') },
            { label: 'Chapters', icon: <List size={17} />, onClick: () => ui.open('chapters') },
            { label: 'Details', icon: <Info size={17} />, onClick: () => { onClose?.(); go(bookPath(l.id)) } },
            { label: 'Share', icon: <Share2 size={17} />, onClick: () => shareNow() },
            { sep: true },
          ]),
          { label: 'Player settings', icon: <Settings2 size={17} />, onClick: () => { onClose?.(); go('settings/playback') } },
        ])}><MoreHorizontal size={20} /></button>
      </div>

      <div className="art" onClick={() => !l.isEpisode && (onClose?.(), go(bookPath(l.id)))} style={{ cursor: l.isEpisode ? 'default' : 'pointer' }}>
        <Cover cover={l.cover} title={l.title} color={color} />
      </div>
      <div className="ttl">{l.title}</div>
      <div className="auth" style={{ color: soft(color) }}>{l.subtitle}</div>

      {!l.isEpisode && (
        <div className="pills">
          <button className="pill" onClick={() => { onClose?.(); go(`log/${encodeURIComponent(l.id)}`) }}><History size={15} /> Listening log</button>
          {book?.pdf && <button className="pill" onClick={() => ui.openPdf(book.id)}><FileText size={15} /> PDF</button>}
        </div>
      )}

      {player.needsDrive && (
        <button className="pill" style={{ margin: '8px auto', background: 'rgba(255,255,255,0.92)', color: '#111' }} onClick={() => player.resume()}>
          <CloudOff size={15} /> Reconnect Google Drive to keep listening
        </button>
      )}
      {player.error && !player.needsDrive && <div className="small" style={{ textAlign: 'center', margin: '6px 0', color: '#ffd2c2' }}>{player.error}</div>}

      <button className="chapline" onClick={() => ui.open('chapters')} aria-label="Open chapters">
        <List size={17} /> <span className="ellipsis">{chapterLabel()}</span>
        {chapters.length > 1 && <span className="of">· {ci + 1} of {chapters.length}</span>}
        <ChevronRight size={16} style={{ opacity: 0.7 }} />
      </button>

      <Scrubber start={cStart} len={chapterLen} />
      <div className="times" style={{ color: soft(color) }}>
        <span>{Fmt.clock(inChapter)}</span>
        <button onClick={() => settings.set('showPercent', !showPercent)} aria-label="Switch between time left and percent complete">
          {showPercent ? `${pct}% complete` : `${Fmt.duration(bookLeft)} left`}{player.speed !== 1 ? ` · ${Fmt.speed(player.speed)}` : ''}
        </button>
        <span>−{Fmt.clock(real(cEnd - player.positionMs))}{chapters.length > 1 ? ' in chapter' : ''}</span>
      </div>

      <div className="controls">
        <button className="ctl" aria-label="Previous chapter" onClick={() => player.previousChapter()}><SkipBack size={24} fill="currentColor" /></button>
        <button className="ctl" aria-label={`Back ${settings.get('skipBackSec')} seconds`} onClick={() => player.skip(-settings.get('skipBackSec'))}>
          <RotateCcw size={36} strokeWidth={1.6} /><span className="n">{settings.get('skipBackSec')}</span>
        </button>
        <button className="playbtn" aria-label={player.isPlaying ? 'Pause' : 'Play'} onClick={() => player.toggle()}>
          {player.buffering && player.isPlaying ? <Loader2 size={30} className="spin" /> : player.isPlaying ? <Pause size={32} fill="currentColor" /> : <Play size={32} fill="currentColor" style={{ marginLeft: 4 }} />}
        </button>
        <button className="ctl" aria-label={`Forward ${settings.get('skipForwardSec')} seconds`} onClick={() => player.skip(settings.get('skipForwardSec'))}>
          <RotateCw size={36} strokeWidth={1.6} /><span className="n">{settings.get('skipForwardSec')}</span>
        </button>
        <button className="ctl" aria-label="Next chapter" onClick={() => player.nextChapter()}><SkipForward size={24} fill="currentColor" /></button>
      </div>

      {player.lastJump && player.lastJump.bookId === l.id && Date.now() - player.lastJump.at < 15_000 && (
        <button className="pill" style={{ margin: '2px auto' }} onClick={() => { const j = player.lastJump!; player.lastJump = null; player.seek(j.fromMs) }}>
          <Undo2 size={15} /> Go back to {Fmt.clock(player.lastJump.fromMs)}
        </button>
      )}

      <ActionRow sleep={sleep} />
      {player.saving >= 0 && <div className="tiny" style={{ textAlign: 'center', color: soft(color), marginTop: 6 }}>Keeping this book in your browser · {Math.round(player.saving * 100)}%</div>}
    </div>
  )
}

function shareNow() {
  const l = player.loaded
  if (!l) return
  const text = `Listening to ${l.title}${l.subtitle ? ` by ${l.subtitle}` : ''} — ${player.chapter?.title ?? ''} (${Fmt.clock(player.positionMs)})`
  if (navigator.share) navigator.share({ text }).catch(() => {})
  else navigator.clipboard?.writeText(text).then(() => toast('Copied'))
}

function Scrubber({ start, len }: { start: number; len: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const frac = drag ?? Math.min(Math.max((player.positionMs - start) / len, 0), 1)
  const at = useCallback((x: number) => {
    const r = ref.current!.getBoundingClientRect()
    return Math.min(Math.max((x - r.left) / r.width, 0), 1)
  }, [])
  return (
    <div
      ref={ref}
      className="scrub"
      role="slider"
      aria-label="Position in chapter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(frac * 100)}
      tabIndex={0}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft') { e.stopPropagation(); player.skip(-settings.get('skipBackSec')) }
        if (e.key === 'ArrowRight') { e.stopPropagation(); player.skip(settings.get('skipForwardSec')) }
      }}
      onPointerDown={e => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setDrag(at(e.clientX)) }}
      onPointerMove={e => { if (drag !== null) setDrag(at(e.clientX)) }}
      onPointerUp={e => { if (drag !== null) { player.seek(start + at(e.clientX) * len); setDrag(null) } }}
    >
      <div className="rail" />
      <div className="fill" style={{ width: `${frac * 100}%` }} />
      <div className="knob" style={{ left: `clamp(17px, ${frac * 100}%, calc(100% - 17px))` }} />
    </div>
  )
}

const SPEEDS = [0.8, 1, 1.1, 1.2, 1.25, 1.3, 1.5, 1.75, 2]
const SLEEPS = [5, 10, 15, 20, 30, 45, 60, 90]

function ActionRow({ sleep }: { sleep: string | null }) {
  const speedLP = useLongPress(e => openMenu(e, [{ header: 'Speed' }, ...SPEEDS.map(s => ({ label: Fmt.speed(s), checked: player.speed === s, onClick: () => player.setSpeed(s) }))]))
  const sleepLP = useLongPress(e => openMenu(e, [
    { header: 'Sleep timer' },
    ...SLEEPS.map(m => ({ label: `${m} minutes`, onClick: () => startSleep(m) })),
    { label: 'End of chapter', onClick: () => { player.sleep.startEndOfChapter(player.positionMs, player.chapterEnd); player.changed() } },
    ...(player.sleep.isOn ? [{ sep: true }, { label: 'Turn off', danger: true, onClick: () => { player.sleep.cancel(); player.changed() } }] : []),
  ]))
  const markLP = useLongPress(() => ui.open('bookmark'))
  const clipLP = useLongPress(e => openMenu(e, [{ header: 'Clip the last…' }, ...[15, 30, 60, 90].map(s => ({ label: `${s} seconds`, onClick: () => ui.openClip(s) }))]))
  const isEp = player.loaded?.isEpisode
  return (
    <div className="actions">
      <button className={'act' + (player.speed !== 1 ? ' on' : '')} {...speedLP} onClick={() => !speedLP.wasLong() && ui.open('speed')} aria-label="Speed">
        <span className="big">{Fmt.speed(player.speed).replace('×', '')}<span style={{ fontSize: 14 }}>×</span></span>Speed
      </button>
      <button className={'act' + (sleep ? ' on' : '')} {...sleepLP} onClick={() => !sleepLP.wasLong() && ui.open('sleep')} aria-label="Sleep timer">
        <span className="big">{sleep ? <span style={{ fontSize: 16 }}>{sleep}</span> : <Moon size={22} />}</span>Sleep
      </button>
      <button className="act" {...markLP} disabled={isEp} style={isEp ? { opacity: 0.4 } : undefined} onClick={() => { if (!markLP.wasLong()) player.bookmarkHere() }} aria-label="Bookmark">
        <span className="big"><Bookmark size={22} /></span>Bookmark
      </button>
      <button className="act" {...clipLP} onClick={() => !clipLP.wasLong() && ui.openClip(settings.get('clipLengthSec'))} aria-label="Clip">
        <span className="big"><Scissors size={22} /></span>Clip
      </button>
    </div>
  )
}

export function startSleep(m: number) {
  player.sleep.start(m, player.positionMs)
  settings.set('lastSleepMinutes', m)
  player.changed()
  toast(`Sleep timer: ${m} minutes`)
}

export function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  useWatch(player)
  useWatch(settings)
  const l = player.loaded
  if (!l) return null
  const left = real(l.durationMs - player.positionMs)
  const pct = l.durationMs > 0 ? Math.round((player.positionMs / l.durationMs) * 100) : 0
  return (
    <div className="mini" style={{ background: deep(l.color) }} onClick={onOpen} role="button" aria-label="Open the player">
      <Cover cover={l.cover} title={l.title} color={l.color} />
      <div className="grow">
        <div className="t ellipsis">{l.title}</div>
        <div className="s ellipsis">{player.chapter?.title ?? l.subtitle} · {settings.get('showPercent') ? `${pct}%` : `${Fmt.duration(left)} left`}{player.speed !== 1 ? ` · ${Fmt.speed(player.speed)}` : ''}</div>
      </div>
      {player.sleep.shortLabel && <span className="tiny" style={{ opacity: 0.85, fontWeight: 600 }}><Moon size={12} /> {player.sleep.shortLabel}</span>}
      <button className="iconbtn" style={{ color: '#fff' }} aria-label={`Back ${settings.get('skipBackSec')} seconds`} onClick={e => { e.stopPropagation(); player.skip(-settings.get('skipBackSec')) }}><RotateCcw size={20} /></button>
      <button className="pp" aria-label={player.isPlaying ? 'Pause' : 'Play'} onClick={e => { e.stopPropagation(); player.toggle() }}>
        {player.isPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" style={{ marginLeft: 2 }} />}
      </button>
      <div className="bar" style={{ width: `${pct}%` }} />
    </div>
  )
}
