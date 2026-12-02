import { Play, Pause, FastForward, Rewind, MoveRight, Moon, Headphones, AppWindow, Flag, Trash2 } from 'lucide-react'
import { library } from '../lib/library'
import { player } from '../lib/player'
import { sync } from '../lib/sync'
import { device } from '../lib/device'
import { useWatch } from '../lib/signal'
import { Fmt, shortTitle } from '../lib/names'
import { LOG_PLAY, LOG_PAUSE, LOG_SKIP, type ListenEvent, REASON_SLEEP, REASON_UNPLUGGED, REASON_OTHER_APP, REASON_FINISHED, REASON_FLIPPED } from '../lib/model'
import { PageHead, toast } from './kit'

// A book's listening log from every device: plays, pauses (and why), skips and jumps. Tap one to go there.

export function ListenLog({ id }: { id: string }) {
  useWatch(library)
  useWatch(sync)
  const b = library.book(id)
  if (!b) return null
  const list = library.listenLog(id)
  const days = new Map<string, ListenEvent[]>()
  for (const e of list) {
    const k = new Date(e.at).toDateString()
    days.set(k, [...(days.get(k) ?? []), e])
  }
  const goTo = async (ms: number) => { if (player.loaded?.id !== id) await player.playBook(id, false); await player.seek(ms); toast(`Moved to ${Fmt.clock(ms)}`) }
  const listened = library.listenedMs(id, device.id, player.loaded?.id === id && player.isPlaying)
  return (
    <div className="page" style={{ maxWidth: 820 }}>
      <PageHead title="Listening log" backTo>
        {list.length > 0 && <button className="btn small danger" onClick={() => {
          if (confirm('Clear this book’s listening log on all your devices?')) { library.deleteEvents(list.map(e => e.uid)); sync.request('cleared', 1) }
        }}><Trash2 size={15} /> Clear</button>}
      </PageHead>
      <p className="muted" style={{ marginTop: -10 }}>{shortTitle(b.title)}{listened > 0 ? ` · ${Fmt.duration(listened)} listened` : ''}</p>
      {!list.length && <div className="card muted">Each time you play, pause, skip or jump, it’s noted here, from all your devices.</div>}
      {[...days.entries()].map(([day, evs]) => (
        <div key={day}>
          <div className="logday">{dayLabel(evs[0].at)}</div>
          <div className="list">
            {evs.map(e => <Row key={e.uid} e={e} onGo={goTo} />)}
          </div>
        </div>
      ))}
    </div>
  )
}

function dayLabel(at: number): string {
  const d = new Date(at)
  const today = new Date()
  const y = new Date(Date.now() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
}

function Row({ e, onGo }: { e: ListenEvent; onGo: (ms: number) => void }) {
  const dev = sync.nameOf(e.device)
  const here = e.device === device.id
  let icon = <Play size={15} fill="currentColor" />, text = `Played from ${Fmt.clock(e.positionMs)}`, target = e.positionMs
  if (e.kind === LOG_PAUSE) {
    icon = e.reason === REASON_SLEEP ? <Moon size={15} /> : e.reason === REASON_UNPLUGGED ? <Headphones size={15} /> : e.reason === REASON_OTHER_APP ? <AppWindow size={15} /> : e.reason === REASON_FINISHED ? <Flag size={15} /> : <Pause size={15} fill="currentColor" />
    const why = e.reason === REASON_SLEEP ? ' (sleep timer)' : e.reason === REASON_UNPLUGGED ? ' (headphones off)' : e.reason === REASON_OTHER_APP ? ' (another app)' : e.reason === REASON_FINISHED ? ' (finished)' : e.reason === REASON_FLIPPED ? ' (flipped over)' : ''
    text = `Paused at ${Fmt.clock(e.positionMs)}${why}`
  } else if (e.kind !== LOG_PLAY) {
    const fwd = e.toMs > e.positionMs
    icon = e.kind === LOG_SKIP ? (fwd ? <FastForward size={15} /> : <Rewind size={15} />) : <MoveRight size={15} />
    text = `${e.kind === LOG_SKIP ? 'Skipped' : 'Jumped'} ${fwd ? 'ahead' : 'back'} ${Fmt.duration(Math.abs(e.toMs - e.positionMs))} to ${Fmt.clock(e.toMs)}`
    target = e.toMs
  }
  return (
    <button className="logrow item" onClick={() => onGo(target)}>
      <span className="ico">{icon}</span>
      <span className="grow">
        <div>{text}</div>
        <div className="small muted">{Fmt.time(e.at)}{here ? '' : ` · ${dev}`}{e.speed && e.speed !== 1 ? ` · ${Fmt.speed(e.speed)}` : ''}{e.reason === REASON_SLEEP && e.toMs >= 0 ? ` · awake until about ${Fmt.clock(e.toMs)}` : ''}</div>
      </span>
    </button>
  )
}
