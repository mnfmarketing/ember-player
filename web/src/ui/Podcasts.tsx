import { useEffect, useState } from 'react'
import { Plus, RefreshCw, Search as SearchIcon, Play, Check, ListPlus, ListX, Archive, MoreHorizontal, Trash2, Link, Loader2, ChevronUp, ChevronDown } from 'lucide-react'
import { podcasts, searchShows, topShows, type SearchResult } from '../lib/podcasts'
import { player } from '../lib/player'
import { sync } from '../lib/sync'
import { settings } from '../lib/settings'
import { useWatch } from '../lib/signal'
import { Fmt } from '../lib/names'
import type { Episode } from '../lib/model'
import { Cover, PageHead, Seg, Sheet, Toggle, Item, openMenu, toast, useNarrow } from './kit'
import { go } from './router'
import { ui } from './uistate'

// Podcasts: your shows, new episodes, Up Next, and finding shows to follow.

export function Podcasts() {
  useWatch(podcasts)
  const [tab, setTab] = useState<'new' | 'shows' | 'queue'>('new')
  const [adding, setAdding] = useState(false)
  const shows = podcasts.podcasts()
  return (
    <div className="page">
      <PageHead title="Podcasts">
        <button className="iconbtn filled" aria-label="Check for new episodes" disabled={podcasts.refreshing} onClick={async () => { const n = await podcasts.refreshAll(); toast(n ? `${n} new ${n === 1 ? 'episode' : 'episodes'}` : 'No new episodes') }}>
          {podcasts.refreshing ? <Loader2 size={18} className="spin" /> : <RefreshCw size={18} />}
        </button>
        <button className="btn small primary" onClick={() => setAdding(true)}><Plus size={16} /> Follow a show</button>
      </PageHead>
      {!shows.length ? (
        <div className="empty"><p className="muted">Follow shows to see their new episodes here. They sync with your phones.</p><button className="btn primary" onClick={() => setAdding(true)}><SearchIcon size={16} /> Find shows</button></div>
      ) : (
        <>
          <Seg value={tab} options={[['new', 'New'], ['shows', 'Shows'], ['queue', `Up Next (${podcasts.queue().length})`]]} onChange={setTab} />
          <div style={{ height: 16 }} />
          {tab === 'new' && <EpisodeList list={podcasts.newEpisodes(60)} showShow />}
          {tab === 'shows' && (
            <div className="grid">
              {shows.map(p => (
                <button key={p.id} className="tile" onClick={() => go(`podcast/${encodeURIComponent(p.id)}`)}>
                  <Cover cover={p.artworkURL} title={p.title} color={p.color} />
                  <div className="t ellipsis">{p.title}</div>
                  <div className="s ellipsis">{podcasts.episodes(p.id).filter(e => !e.played && !e.archived).length} new · {p.author}</div>
                </button>
              ))}
            </div>
          )}
          {tab === 'queue' && <Queue />}
        </>
      )}
      {adding && <FindShows onClose={() => setAdding(false)} />}
    </div>
  )
}

function Queue() {
  const q = podcasts.queue()
  if (!q.length) return <p className="muted">Add episodes to Up Next from their ⋯ menu. They play one after another.</p>
  const move = (i: number, d: number) => { const n = [...q]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); podcasts.setQueue(n); sync.request('queue') }
  return (
    <div className="list">
      {q.map((id, i) => {
        const e = podcasts.episode(id)!
        return (
          <div key={id} className="item">
            <span className="num faint small" style={{ width: 20 }}>{i + 1}</span>
            <EpisodeBody e={e} showShow />
            <button className="iconbtn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp size={18} /></button>
            <button className="iconbtn" aria-label="Move down" disabled={i === q.length - 1} onClick={() => move(i, 1)}><ChevronDown size={18} /></button>
            <button className="iconbtn" aria-label="Remove from Up Next" onClick={() => { podcasts.removeFromQueue(id); sync.request('queue') }}><ListX size={18} /></button>
          </div>
        )
      })}
    </div>
  )
}

function EpisodeBody({ e, showShow }: { e: Episode; showShow?: boolean }) {
  const narrow = useNarrow()
  const show = podcasts.podcast(e.podcastId)
  const left = e.durationMs - e.positionMs
  return (
    <>
      {showShow && <Cover cover={show?.artworkURL} title={show?.title ?? ''} color={show?.color} style={{ width: 52 }} radius={8} />}
      <span className="grow" style={{ minWidth: 0 }}>
        <div className="tiny muted">{showShow ? `${show?.title} · ` : ''}{e.publishedAt ? Fmt.date(e.publishedAt) : ''}</div>
        <div style={{ fontWeight: 600 }} className="clamp2">{e.title}</div>
        <div className="small muted">{e.played ? 'Played' : e.positionMs > 0 ? `${Fmt.duration(left)} left` : e.durationMs ? Fmt.duration(e.durationMs) : ''}</div>
      </span>
      <button className="iconbtn filled" aria-label={`Play ${e.title}`} onClick={() => { player.playEpisode(e.id); if (narrow) ui.setPlayer(true) }}><Play size={16} fill="currentColor" /></button>
    </>
  )
}

function EpisodeList({ list, showShow }: { list: Episode[]; showShow?: boolean }) {
  const [open, setOpen] = useState<Episode | null>(null)
  if (!list.length) return <p className="muted">You’re all caught up.</p>
  return (
    <>
      <div className="list">
        {list.map(e => (
          <div key={e.id} className="item" style={e.played ? { opacity: 0.6 } : undefined}>
            <EpisodeBody e={e} showShow={showShow} />
            <button className="iconbtn" aria-label="More" onClick={ev => openMenu(ev, [
              { label: 'About this episode', icon: <MoreHorizontal size={17} />, onClick: () => setOpen(e) },
              podcasts.queue().includes(e.id)
                ? { label: 'Remove from Up Next', icon: <ListX size={17} />, onClick: () => { podcasts.removeFromQueue(e.id); sync.request('queue') } }
                : { label: 'Add to Up Next', icon: <ListPlus size={17} />, onClick: () => { podcasts.addToQueue(e.id, false); sync.request('queue'); toast('Added to Up Next') } },
              { label: 'Play next', icon: <ListPlus size={17} />, onClick: () => { podcasts.addToQueue(e.id, true); sync.request('queue') } },
              { label: e.played ? 'Mark as unplayed' : 'Mark as played', icon: <Check size={17} />, onClick: () => { podcasts.setPlayed(e.id, !e.played); sync.request('played') } },
              { label: e.archived ? 'Unarchive' : 'Archive', icon: <Archive size={17} />, onClick: () => { podcasts.setArchived(e.id, !e.archived); sync.request('archived') } },
            ])}><MoreHorizontal size={18} /></button>
          </div>
        ))}
      </div>
      {open && <Sheet title={open.title} onClose={() => setOpen(null)}><p className="small muted">{open.publishedAt ? Fmt.date(open.publishedAt) : ''} · {Fmt.duration(open.durationMs)}</p><div style={{ whiteSpace: 'pre-line' }}>{open.desc || 'No description.'}</div></Sheet>}
    </>
  )
}

export function ShowPage({ id }: { id: string }) {
  useWatch(podcasts)
  const [all, setAll] = useState(false)
  const p = podcasts.podcast(id)
  if (!p) return <div className="page"><p className="muted">You don’t follow this show anymore.</p></div>
  const eps = podcasts.episodes(id).filter(e => all || !e.archived)
  const set = (patch: Partial<typeof p>) => { podcasts.updateShow(id, patch); sync.request('show') }
  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <PageHead title={p.title} backTo="podcasts">
        <button className="iconbtn filled" aria-label="More" onClick={e => openMenu(e, [
          { label: 'Unfollow', icon: <Trash2 size={17} />, danger: true, onClick: async () => { await podcasts.unfollow(id); sync.request('unfollow'); go('podcasts') } },
        ])}><MoreHorizontal size={18} /></button>
      </PageHead>
      <div className="row" style={{ gap: 18, alignItems: 'flex-start', marginBottom: 16 }}>
        <Cover cover={p.artworkURL} title={p.title} color={p.color} style={{ width: 130 }} radius={14} />
        <div className="grow"><div className="muted">{p.author}{p.category ? ` · ${p.category}` : ''}</div><div className="small clamp4" style={{ marginTop: 6 }}>{p.desc}</div></div>
      </div>
      <div className="list" style={{ marginBottom: 16 }}>
        <Item title="Add new episodes to Up Next" right={<Toggle on={p.autoQueue} onChange={v => set({ autoQueue: v })} />} />
        <Item title="Archive episodes when played" right={<Toggle on={p.autoArchive} onChange={v => set({ autoArchive: v })} />} />
        <div className="item"><span className="grow">Speed</span>
          <select className="field" style={{ width: 'auto' }} value={p.speed} onChange={e => set({ speed: +e.target.value })} aria-label="Speed">
            {[0.8, 1, 1.1, 1.2, 1.25, 1.3, 1.5, 1.75, 2].map(s => <option key={s} value={s}>{Fmt.speed(s)}</option>)}</select></div>
      </div>
      <div className="row" style={{ marginBottom: 10 }}><h2 className="sec" style={{ margin: 0 }}>Episodes</h2><button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => setAll(!all)}>{all ? 'Hide archived' : 'Show archived'}</button></div>
      <EpisodeList list={eps} />
    </div>
  )
}

function FindShows({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<SearchResult[] | null>(null)
  const [busy, setBusy] = useState('')
  useEffect(() => { topShows().then(r => setResults(x => x ?? r)) }, [])
  useEffect(() => {
    if (q.trim().length < 2) return
    const t = setTimeout(() => searchShows(q).then(setResults, () => setResults([])), 350)
    return () => clearTimeout(t)
  }, [q])
  const follow = async (feed: string, hint?: SearchResult) => {
    setBusy(feed)
    try {
      const id = await podcasts.follow(feed, hint)
      sync.request('follow')
      onClose()
      go(`podcast/${encodeURIComponent(id)}`)
    } catch (e: any) {
      toast(e?.message ?? 'That feed couldn’t be read.')
      if (!settings.get('feedRelay')) toast('This show’s site doesn’t let browsers read its feed. Set up the feed relay in Settings › Podcasts.', { label: 'Settings', run: () => go('settings/podcasts') }, 7000)
    } finally { setBusy('') }
  }
  const isURL = /^https?:\/\//i.test(q.trim())
  return (
    <Sheet title="Follow a show" onClose={onClose}>
      <div className="search" style={{ marginBottom: 12 }}>
        <SearchIcon size={18} className="faint" />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search, or paste a feed address" aria-label="Search podcasts" />
      </div>
      {isURL && <div className="list" style={{ marginBottom: 12 }}><Item icon={<Link size={18} />} title="Follow this feed" sub={q.trim()} onClick={() => follow(q.trim())} /></div>}
      {!results && <p className="muted"><Loader2 size={16} className="spin" /> Loading…</p>}
      {results && (
        <div className="list">
          {!q && <div className="item small muted">Top shows</div>}
          {results.map(r => (
            <button key={r.feedURL} className="item" onClick={() => follow(r.feedURL, r)} disabled={!!busy}>
              <Cover cover={r.artworkURL} title={r.title} style={{ width: 48 }} radius={8} />
              <span className="grow"><div style={{ fontWeight: 600 }} className="ellipsis">{r.title}</div><div className="small muted ellipsis">{r.author}{r.genre ? ` · ${r.genre}` : ''}</div></span>
              {busy === r.feedURL ? <Loader2 size={18} className="spin" /> : podcasts.byFeed(r.feedURL) ? <Check size={18} color="var(--accent)" /> : <Plus size={18} className="chev" />}
            </button>
          ))}
        </div>
      )}
    </Sheet>
  )
}
