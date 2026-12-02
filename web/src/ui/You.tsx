import { useRef } from 'react'
import { Flame, Clock, BookCheck, Target, Library, Camera, Settings as Gear, Trash2 } from 'lucide-react'
import { library } from '../lib/library'
import { settings } from '../lib/settings'
import { sync } from '../lib/sync'
import { useWatch } from '../lib/signal'
import { Fmt, shortTitle } from '../lib/names'
import { epochDay, dateOfDay, STATUS_FINISHED } from '../lib/model'
import { lsKey } from '../lib/env'
import { PageHead, Item, openMenu } from './kit'
import { BookTile } from './BookBits'
import { streakDays } from './Home'
import { go } from './router'

// You: your listening this week, all-time stats, goals, finished books and shelves.

export function You() {
  useWatch(library)
  useWatch(settings)
  const photo = useRef<HTMLInputElement>(null)
  const today = epochDay()
  const week = Array.from({ length: 7 }, (_, i) => today - 6 + i).map(d => ({ d, ms: library.dayMs(d) }))
  const max = Math.max(...week.map(w => w.ms), settings.get('dailyGoalMin') * 60_000, 1)
  const total = library.days().reduce((a, d) => a + d.ms, 0)
  const finished = library.books().filter(b => b.status === STATUS_FINISHED).sort((a, b) => b.finishedAt - a.finishedAt)
  const thisYear = finished.filter(b => new Date(b.finishedAt).getFullYear() === new Date().getFullYear())
  const goalMin = settings.get('dailyGoalMin')
  const todayMin = Math.round(library.dayMs(today) / 60_000)
  const name = settings.get('profileName')
  const pic = localStorage.getItem(lsKey('photo'))
  const days = library.days().filter(d => d.ms >= 60_000).length
  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <PageHead title="You"><button className="iconbtn filled" aria-label="Settings" onClick={() => go('settings')}><Gear size={18} /></button></PageHead>
      <div className="card row" style={{ gap: 16, marginBottom: 8 }}>
        <button className="avatar" style={{ border: 0, cursor: 'pointer' }} aria-label="Change photo" onClick={e => openMenu(e, [
          { label: 'Choose a photo', icon: <Camera size={17} />, onClick: () => photo.current?.click() },
          ...(pic ? [{ label: 'Remove photo', icon: <Trash2 size={17} />, danger: true, onClick: () => { localStorage.removeItem(lsKey('photo')); settings.set('profilePhotoAt', 0); sync.request('photo') } }] : []),
        ])}>
          {pic ? <img src={pic} alt="" /> : (name.trim()[0] ?? 'E').toUpperCase()}
        </button>
        <div className="grow">
          <input className="field" style={{ fontSize: 20, fontWeight: 700, border: 0, padding: 0, background: 'transparent' }} value={name} placeholder="Your name" aria-label="Your name"
            onChange={e => settings.set('profileName', e.target.value)} onBlur={() => sync.request('name')} />
          <div className="muted small">{finished.length} {finished.length === 1 ? 'book' : 'books'} finished · {Math.floor(total / 3_600_000)} hours listened</div>
        </div>
        <input ref={photo} type="file" accept="image/*" hidden onChange={async e => {
          const f = e.target.files?.[0]
          if (!f) return
          const url = await squareJpeg(f)
          localStorage.setItem(lsKey('photo'), url)
          settings.set('profilePhotoAt', Date.now())
          sync.request('photo')
        }} />
      </div>

      <h2 className="sec">This week</h2>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="stat"><span className="v">{Fmt.duration(week.reduce((a, w) => a + w.ms, 0))}</span><span className="l">listened this week</span></div>
          <div className="stat" style={{ textAlign: 'right' }}><span className="v">{todayMin} / {goalMin} min</span><span className="l">today’s goal</span></div>
        </div>
        <div className="bars" role="img" aria-label="Minutes listened each day this week">
          {week.map(w => (
            <div key={w.d} className={'b' + (w.d === today ? ' today' : '')}>
              <span className="tiny">{Math.round(w.ms / 60_000) || ''}</span>
              <div style={{ height: `${(w.ms / max) * 100}%`, opacity: w.ms >= goalMin * 60_000 ? 1 : 0.55 }} />
              <span>{dateOfDay(w.d).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
            </div>
          ))}
        </div>
      </div>

      <h2 className="sec">All time</h2>
      <div className="stats4">
        <div className="card stat"><Flame size={18} color="var(--accent)" /><span className="v">{streakDays()}</span><span className="l">day streak</span></div>
        <div className="card stat"><Clock size={18} color="var(--accent)" /><span className="v">{Math.floor(total / 3_600_000)}h</span><span className="l">listened · {days} days</span></div>
        <div className="card stat"><BookCheck size={18} color="var(--accent)" /><span className="v">{thisYear.length}</span><span className="l">finished this year</span></div>
        <div className="card stat"><Target size={18} color="var(--accent)" /><span className="v">{thisYear.length} / {settings.get('yearlyGoalBooks')}</span><span className="l">yearly goal</span></div>
      </div>

      <h2 className="sec">Goals</h2>
      <div className="list">
        <div className="item"><span className="grow">Minutes a day</span>
          <select className="field" style={{ width: 'auto' }} value={goalMin} onChange={e => { settings.set('dailyGoalMin', +e.target.value); sync.request('goal') }} aria-label="Minutes a day">
            {[15, 30, 45, 60, 90].map(m => <option key={m} value={m}>{m} min</option>)}</select></div>
        <div className="item"><span className="grow">Books a year</span>
          <select className="field" style={{ width: 'auto' }} value={settings.get('yearlyGoalBooks')} onChange={e => { settings.set('yearlyGoalBooks', +e.target.value); sync.request('goal') }} aria-label="Books a year">
            {[12, 24, 36, 52, 100].map(m => <option key={m} value={m}>{m}</option>)}</select></div>
      </div>

      {library.shelves().length > 0 && (
        <>
          <h2 className="sec">Shelves</h2>
          {library.shelves().map(s => (
            <div key={s.name} style={{ marginBottom: 18 }}>
              <div className="row" style={{ marginBottom: 8 }}><Library size={16} color="var(--accent)" /><b>{s.name}</b><span className="muted small">{s.books.length}</span>
                <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => { if (confirm(`Delete the shelf “${s.name}”? The books stay.`)) library.deleteShelf(s.name) }}>Delete</button></div>
              <div className="hscroll">{s.books.map(id => library.book(id)).filter(Boolean).map(b => <div key={b!.id}><BookTile b={b!} /></div>)}</div>
            </div>
          ))}
        </>
      )}

      {finished.length > 0 && (
        <>
          <h2 className="sec">Finished</h2>
          <div className="list">
            {finished.slice(0, 30).map(b => <Item key={b.id} title={shortTitle(b.title)} sub={`${b.author}${b.finishedAt ? ` · ${Fmt.date(b.finishedAt)}` : ''}${b.rating ? ` · ${'★'.repeat(b.rating)}` : ''}`} chevron onClick={() => go(`book/${encodeURIComponent(b.id)}`)} />)}
          </div>
        </>
      )}
    </div>
  )
}

async function squareJpeg(f: File): Promise<string> {
  const bmp = await createImageBitmap(f)
  const side = Math.min(bmp.width, bmp.height)
  const c = document.createElement('canvas')
  c.width = c.height = 512
  c.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 512, 512)
  return c.toDataURL('image/jpeg', 0.85)
}
