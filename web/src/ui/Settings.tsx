import { useEffect, useState, type ReactNode } from 'react'
import {
  Cloud, RefreshCw, Play, SlidersHorizontal, Moon, Palette, Library, Podcast, Keyboard, Info, ChevronRight, Check, Smartphone, Trash2, Download, Upload,
} from 'lucide-react'
import { settings } from '../lib/settings'
import { google, SCOPE_READ, SCOPE_APPDATA } from '../lib/google'
import { sync } from '../lib/sync'
import { library } from '../lib/library'
import { podcasts } from '../lib/podcasts'
import { device } from '../lib/device'
import { useWatch } from '../lib/signal'
import { Fmt } from '../lib/names'
import { THEMES, SWATCHES, hexCss, paletteOf } from '../lib/colors'
import { PRESETS, presetLabel } from '../lib/sound'
import { savedSize, FILE_CACHE } from '../lib/drive'
import { DEMO } from '../lib/env'
import { Item, PageHead, Toggle, toast } from './kit'
import { go } from './router'
import { exportBackup, importBackup } from './backup'

// Settings, in the same sections as the phones (plus the web's own: Google sign-in and the feed relay).

const SECTIONS: [string, string, ReactNode, string][] = [
  ['drive', 'Google Drive', <Cloud size={18} />, 'Sign-in and your Drive folders'],
  ['sync', 'Sync', <RefreshCw size={18} />, 'Your place, notes and stats with your Fold and iPhone'],
  ['playback', 'Playback', <Play size={18} />, 'Skips, smart rewind, finishing books'],
  ['sound', 'Sound', <SlidersHorizontal size={18} />, 'Trim silence, voice boost, EQ'],
  ['sleep', 'Sleep timer', <Moon size={18} />, 'Fade out, bedtime'],
  ['appearance', 'Appearance', <Palette size={18} />, 'Themes, dark mode, accent color'],
  ['library', 'Library & storage', <Library size={18} />, 'Folders, books kept in this browser, backup'],
  ['podcasts', 'Podcasts', <Podcast size={18} />, 'Feed relay, speed, import and export'],
  ['shortcuts', 'Keyboard shortcuts', <Keyboard size={18} />, 'Control Ember from the keyboard'],
  ['about', 'About', <Info size={18} />, 'Version, privacy, start over'],
]

export const SETTINGS_INDEX: [string, string, string][] = [
  ['Google sign-in', 'settings/drive', 'drive client id google account connect'],
  ['Sync with your phones', 'settings/sync', 'sync fold iphone devices'],
  ['Skip back and forward', 'settings/playback', 'skip seconds back forward'],
  ['Smart rewind', 'settings/playback', 'rewind after pause'],
  ['Count a book as finished', 'settings/playback', 'finish end credits'],
  ['Play the next book in the series', 'settings/playback', 'series autoplay next'],
  ['Time left or percent', 'settings/playback', 'percent complete time left'],
  ['Clip length', 'settings/playback', 'clip seconds'],
  ['Trim silence', 'settings/sound', 'silence skip'],
  ['Voice boost', 'settings/sound', 'voice boost narration'],
  ['Even out loudness', 'settings/sound', 'loudness volume level'],
  ['Equalizer', 'settings/sound', 'eq equalizer bass treble'],
  ['Sleep timer fade', 'settings/sleep', 'fade sleep'],
  ['Bedtime', 'settings/sleep', 'bedtime night'],
  ['Theme', 'settings/appearance', 'theme color dark light black'],
  ['Accent color', 'settings/appearance', 'accent color'],
  ['Books kept in this browser', 'settings/library', 'offline storage download saved'],
  ['Download the next in a series', 'settings/library', 'next series download'],
  ['Backup', 'settings/library', 'backup export import'],
  ['Feed relay', 'settings/podcasts', 'relay feed cors podcast'],
  ['Import podcasts (OPML)', 'settings/podcasts', 'opml import export'],
  ['Keyboard shortcuts', 'settings/shortcuts', 'keyboard keys shortcuts'],
]

export function Settings({ section }: { section: string }) {
  useWatch(settings)
  if (!section) {
    return (
      <div className="page" style={{ maxWidth: 760 }}>
        <PageHead title="Settings" />
        <div className="list">
          {SECTIONS.map(([k, l, icon, sub]) => <Item key={k} icon={icon} title={l} sub={sub} chevron onClick={() => go(`settings/${k}`)} />)}
        </div>
        {DEMO && <p className="listfoot">You’re in the demo library. Settings here are kept apart from your own.</p>}
      </div>
    )
  }
  const s = SECTIONS.find(x => x[0] === section)
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <PageHead title={s?.[1] ?? 'Settings'} backTo="settings" />
      {section === 'drive' && <DriveSettings />}
      {section === 'sync' && <SyncSettings />}
      {section === 'playback' && <PlaybackSettings />}
      {section === 'sound' && <SoundSettings />}
      {section === 'sleep' && <SleepSettings />}
      {section === 'appearance' && <AppearanceSettings />}
      {section === 'library' && <LibrarySettings />}
      {section === 'podcasts' && <PodcastSettings />}
      {section === 'shortcuts' && <Shortcuts />}
      {section === 'about' && <About />}
    </div>
  )
}

function Choice<T extends string | number>({ title, sub, value, options, onChange }: { title: string; sub?: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="item">
      <span className="grow"><div>{title}</div>{sub && <div className="small muted">{sub}</div>}</span>
      <select className="field" style={{ width: 'auto', minWidth: 140 }} value={String(value)} aria-label={title}
        onChange={e => { const o = options.find(x => String(x[0]) === e.target.value); if (o) onChange(o[0]) }}>
        {options.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}
      </select>
    </div>
  )
}

const Sw = ({ title, sub, k }: { title: string; sub?: string; k: 'bookTimeLeft' | 'showPercent' | 'seriesAutoPlay' | 'rateOnFinish' | 'trimSilence' | 'voiceBoost' | 'levelLoudness' | 'eqOn' | 'sleepFade' | 'bedtimeOn' | 'trueBlack' | 'autoGetNext' }) =>
  <Item title={title} sub={sub} right={<Toggle on={settings.get(k)} onChange={v => settings.set(k, v)} label={title} />} />

function DriveSettings() {
  useWatch(google)
  const [id, setId] = useState(settings.get('googleClientId'))
  const built = !!(import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)
  return (
    <>
      <div className="list">
        <Item title={google.email || (google.known ? 'Signed in' : 'Not signed in')} sub={google.valid ? 'Connected' : google.known ? 'The sign-in pass ran out. Reconnect to keep streaming.' : 'Connect to play your Drive books and sync'}
          right={google.valid
            ? <button className="btn small" onClick={() => google.signOut()}>Sign out</button>
            : <button className="btn small primary" disabled={!google.clientId} onClick={() => google.connect(google.known ? [SCOPE_READ, ...(settings.get('syncOn') ? [SCOPE_APPDATA] : [])] : [SCOPE_READ]).then(ok => { if (!ok && google.lastError) toast(google.lastError) })}>{google.known ? 'Reconnect' : 'Connect'}</button>} />
        <Item title="Your Drive folders" chevron onClick={() => go('sources')} />
      </div>
      <p className="listfoot">Ember asks Google to read your book folders (read-only) and, for sync, its own hidden folder. Google’s pass lasts about an hour; the book you’re playing is kept in your browser so it carries on.</p>
      <div className="listhead">Google sign-in for this site</div>
      <div className="card">
        <p className="small" style={{ marginTop: 0 }}>{built ? 'This copy of Ember comes with its sign-in set up. You only need this to use a different one.' : 'Paste the Web client ID from your Google Cloud project (it ends in .apps.googleusercontent.com). It isn’t secret: it only works on this site’s address.'}</p>
        <div className="row">
          <input className="field" placeholder="123456789-abc.apps.googleusercontent.com" value={id} onChange={e => setId(e.target.value)} aria-label="Google client ID" />
          <button className="btn primary" onClick={() => { settings.set('googleClientId', id.trim()); toast('Saved'); google.preload() }}>Save</button>
        </div>
      </div>
    </>
  )
}

function SyncSettings() {
  useWatch(sync)
  useWatch(google)
  const [name, setName] = useState(settings.get('deviceName'))
  return (
    <>
      <div className="list">
        <Item title="Sync with your other devices" sub="Through a hidden Ember folder in your Google Drive" right={<Toggle on={sync.isOn} onChange={v => (v ? sync.turnOn().then(ok => { if (!ok) toast(sync.error || 'Sync didn’t turn on') }) : sync.turnOff())} label="Sync" />} />
        {sync.isOn && <Item title="Sync now" sub={sync.running ? 'Syncing…' : sync.lastSyncAt ? `Last synced ${Fmt.ago(sync.lastSyncAt)}` : 'Not synced yet'} right={<button className="btn small" disabled={sync.running} onClick={() => sync.syncNow()}><RefreshCw size={14} /> Sync</button>} />}
      </div>
      {sync.error && <p className="listfoot" style={{ color: 'var(--danger)' }}>{sync.error}</p>}
      <div className="listhead">This browser</div>
      <div className="card row">
        <Smartphone size={18} color="var(--accent)" />
        <input className="field" value={name} placeholder={device.name} onChange={e => setName(e.target.value)} aria-label="Device name" />
        <button className="btn" onClick={() => { settings.set('deviceName', name.trim()); sync.request('renamed', 0); toast('Saved') }}>Save</button>
      </div>
      {sync.otherDevices.length > 0 && (<><div className="listhead">Your other devices</div><div className="list">{sync.otherDevices.map(d => <Item key={d} title={d} />)}</div></>)}
      <p className="listfoot">Synced: where you are in each book, finished books, ratings, speeds, bookmarks, clips, shelves, Up Next, goals, listening minutes, the listening log, and podcasts. Books are matched by title and author, so the same book lines up wherever its files are.</p>
    </>
  )
}

function PlaybackSettings() {
  const secs: [number, string][] = [5, 10, 15, 20, 30, 45, 60, 90].map(s => [s, `${s} seconds`])
  return (
    <>
      <div className="list">
        <Choice title="Skip back" value={settings.get('skipBackSec')} options={secs} onChange={v => settings.set('skipBackSec', v)} />
        <Choice title="Skip forward" value={settings.get('skipForwardSec')} options={secs} onChange={v => settings.set('skipForwardSec', v)} />
        <Choice title="Smart rewind" sub="After a pause, go back a little (more after a long break)" value={settings.get('autoRewindSec')} options={[[0, 'Off'], [3, '3 seconds'], [5, '5 seconds'], [10, '10 seconds'], [15, '15 seconds'], [30, '30 seconds']]} onChange={v => settings.set('autoRewindSec', v)} />
        <Choice title="Count a book as finished" sub="Credits and previews at the end don’t keep a book unfinished" value={settings.get('finishWithinSec')} options={[[0, 'At the very end'], [60, '1 minute before'], [120, '2 minutes before'], [300, '5 minutes before'], [600, '10 minutes before']]} onChange={v => settings.set('finishWithinSec', v)} />
        <Sw title="Play the next book in the series" sub="When a book ends (Up Next goes first)" k="seriesAutoPlay" />
        <Sw title="Show percent complete" sub="Instead of time left (tap it in the player to switch)" k="showPercent" />
        <Choice title="Clip length" value={settings.get('clipLengthSec')} options={[[15, '15 seconds'], [30, '30 seconds'], [60, '1 minute'], [90, '90 seconds']]} onChange={v => settings.set('clipLengthSec', v)} />
        <Sw title="Ask for a rating when a book ends" k="rateOnFinish" />
      </div>
      <p className="listfoot">When other apps play sound on a computer, the browser plays both. Pausing for calls and other apps is something only the phones can do.</p>
    </>
  )
}

function SoundSettings() {
  return (
    <>
      <div className="list">
        <Sw title="Trim silence" sub="Quiet stretches play faster" k="trimSilence" />
        <Sw title="Voice boost" sub="Clearer, more even voices" k="voiceBoost" />
        <Sw title="Even out loudness" sub="Quiet and loud books at about the same volume" k="levelLoudness" />
        <Sw title="Equalizer" k="eqOn" />
        {settings.get('eqOn') && <Choice title="Preset" value={settings.get('eqPreset')} options={[...PRESETS.map(p => [p.key, p.label] as [string, string]), ['custom', 'Custom']]} onChange={v => settings.set('eqPreset', v)} />}
      </div>
      <p className="listfoot">Now: {presetLabel(settings.get('eqPreset'))}. Fine-tune the bands from the player’s ⋯ › Sound & EQ. Books can have their own trim silence and voice boost.</p>
    </>
  )
}

function SleepSettings() {
  const times: [number, string][] = Array.from({ length: 48 }, (_, i) => [i * 30, new Date(2000, 0, 1, Math.floor(i / 2), (i % 2) * 30).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })])
  return (
    <>
      <div className="list">
        <Sw title="Fade out at the end" sub="The last 10 seconds get quieter" k="sleepFade" />
        <Sw title="Bedtime" sub="Pressing play in the evening sets the sleep timer" k="bedtimeOn" />
        {settings.get('bedtimeOn') && <>
          <Choice title="From" value={settings.get('bedtimeFromMin')} options={times} onChange={v => settings.set('bedtimeFromMin', v)} />
          <Choice title="Until" value={settings.get('bedtimeToMin')} options={times} onChange={v => settings.set('bedtimeToMin', v)} />
          <Choice title="Timer" value={settings.get('bedtimeTimerMin')} options={[15, 20, 30, 45, 60].map(m => [m, `${m} minutes`] as [number, string])} onChange={v => settings.set('bedtimeTimerMin', v)} />
        </>}
      </div>
      <p className="listfoot">Shake to start the timer over is a phone thing; here, use Start over in the sleep timer.</p>
    </>
  )
}

function AppearanceSettings() {
  const dark = document.documentElement.dataset.dark === '1'
  return (
    <>
      <div className="listhead">Theme</div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 12 }}>
        {THEMES.map(t => {
          const p = paletteOf(t.id, dark, false)
          const on = settings.get('themeId') === t.id
          return (
            <button key={t.id} onClick={() => settings.set('themeId', t.id)} aria-pressed={on}
              style={{ border: on ? '2px solid var(--accent)' : '1px solid var(--sep)', borderRadius: 14, padding: 10, background: p.bg, cursor: 'pointer', textAlign: 'left' }}>
              <div style={{ background: p.surface, borderRadius: 8, padding: 8, display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ width: 16, height: 16, borderRadius: 8, background: hexCss(p.accent) }} />
                <span style={{ height: 6, borderRadius: 3, background: p.high, flex: 1 }} />
              </div>
              <div style={{ marginTop: 6, fontWeight: 600, color: dark ? '#fff' : '#111', fontSize: 13 }}>{t.name} {on && <Check size={13} />}</div>
            </button>
          )
        })}
      </div>
      <div className="list" style={{ marginTop: 16 }}>
        <Choice title="Dark mode" value={settings.get('appearance')} options={[['system', 'Same as this computer'], ['light', 'Light'], ['dark', 'Dark']]} onChange={v => settings.set('appearance', v)} />
        <Sw title="True black" sub="Dark mode on pure black" k="trueBlack" />
        <Choice title="Accent color" value={settings.get('accentMode')} options={[['book', 'Match the book'], ['theme', 'The theme’s'], ['fixed', 'One I pick']]} onChange={v => settings.set('accentMode', v)} />
      </div>
      {settings.get('accentMode') === 'fixed' && (
        <div className="chips" style={{ marginTop: 12 }}>
          {SWATCHES.map(([n, c]) => (
            <button key={n} className={'chip' + (settings.get('accentColor') === c ? ' on' : '')} onClick={() => settings.set('accentColor', c)}>
              <span style={{ width: 14, height: 14, borderRadius: 7, background: hexCss(c) }} /> {n}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function LibrarySettings() {
  useWatch(library)
  const [size, setSize] = useState<{ count: number; bytes: number } | null>(null)
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null)
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const refresh = () => {
    savedSize().then(setSize)
    navigator.storage?.estimate?.().then(e => setQuota({ usage: e.usage ?? 0, quota: e.quota ?? 0 }))
    navigator.storage?.persisted?.().then(setPersisted)
  }
  useEffect(refresh, [])
  const gb = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`
  return (
    <>
      <div className="list">
        <Item title="Your library folders" sub={`${library.folders().filter(f => f.id !== 'demo').length} folders · ${library.books().length} books`} chevron onClick={() => go('sources')} />
        <Sw title="Download the next in a series" sub="Near the end of a Drive book, the next one is kept in this browser" k="autoGetNext" />
      </div>
      <div className="listhead">Kept in this browser</div>
      <div className="list">
        <Item title={size ? `${size.count} ${size.count === 1 ? 'file' : 'files'} · ${gb(size.bytes)}` : 'Checking…'} sub={quota ? `This browser lets Ember use up to ${gb(quota.quota)}` : undefined}
          right={<button className="btn small danger" onClick={async () => {
            if (!confirm('Remove the books kept in this browser? They’ll stream from Drive again.')) return
            await caches.delete(FILE_CACHE)
            for (const b of library.books()) if (b.offline) await library.updateBook(b.id, { offline: false })
            refresh()
          }}><Trash2 size={14} /> Remove</button>} />
        {persisted === false && <Item title="Keep them safe" sub="Ask the browser not to clear Ember’s books when space runs low" right={<button className="btn small" onClick={() => navigator.storage.persist().then(ok => { setPersisted(ok); toast(ok ? 'Done' : 'The browser said no (installing Ember as an app helps)') })}>Ask</button>} />}
      </div>
      <div className="listhead">Backup</div>
      <div className="list">
        <Item icon={<Download size={18} />} title="Save a backup" sub="Your places, ratings, bookmarks, clips, shelves, stats and settings" onClick={exportBackup} chevron />
        <Item icon={<Upload size={18} />} title="Restore a backup" onClick={importBackup} chevron />
      </div>
    </>
  )
}

function PodcastSettings() {
  useWatch(podcasts)
  const [relay, setRelay] = useState(settings.get('feedRelay'))
  return (
    <>
      <div className="list">
        <Choice title="Default speed for new shows" value={settings.get('podcastSpeedDefault')} options={[1, 1.1, 1.2, 1.25, 1.3, 1.5, 1.75, 2].map(s => [s, Fmt.speed(s)] as [number, string])} onChange={v => settings.set('podcastSpeedDefault', v)} />
      </div>
      <div className="listhead">Feed relay</div>
      <div className="card">
        <p className="small" style={{ marginTop: 0 }}>Most podcast sites don’t let browsers read their feeds. A tiny relay you own fetches the public feed for Ember. It holds no keys and keeps nothing. Paste its address here.</p>
        <div className="row">
          <input className="field" placeholder="https://ember-relay.you.workers.dev" value={relay} onChange={e => setRelay(e.target.value)} aria-label="Feed relay address" />
          <button className="btn primary" onClick={() => { settings.set('feedRelay', relay.trim()); toast('Saved') }}>Save</button>
        </div>
      </div>
      <div className="listhead">Your shows</div>
      <div className="list">
        <Item icon={<Upload size={18} />} title="Import shows (OPML)" onClick={() => {
          const i = document.createElement('input')
          i.type = 'file'; i.accept = '.opml,.xml,text/xml'
          i.onchange = async () => { const f = i.files?.[0]; if (!f) return; toast('Importing…'); const r = await podcasts.importOPML(await f.text()); toast(`Added ${r.added}${r.failed ? `, ${r.failed} couldn’t be read` : ''}`) }
          i.click()
        }} chevron />
        <Item icon={<Download size={18} />} title="Export shows (OPML)" onClick={() => {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(new Blob([podcasts.exportOPML()], { type: 'text/xml' }))
          a.download = 'Ember podcasts.opml'
          a.click()
        }} chevron />
      </div>
    </>
  )
}

export const SHORTCUTS: [string, string][] = [
  ['Space', 'Play or pause'],
  ['← / →', 'Skip back / forward'],
  ['Shift + ← / →', 'Previous / next chapter'],
  ['[ / ]', 'Slower / faster'],
  ['B', 'Bookmark'],
  ['C', 'Clip'],
  ['S', 'Sleep timer'],
  ['/', 'Search'],
  ['G then H / B / P', 'Go to Home / Books / Podcasts'],
]

function Shortcuts() {
  return (
    <div className="list">
      {SHORTCUTS.map(([k, v]) => <Item key={k} title={v} right={<span className="row" style={{ gap: 4 }}>{k.split(' ').map((p, i) => p.length <= 1 || /^[A-Z←→[\]/]$/.test(p) || p === 'Space' || p === 'Shift' ? <span key={i} className="kbd">{p}</span> : <span key={i} className="small muted">{p}</span>)}</span>} />)}
    </div>
  )
}

function About() {
  return (
    <>
      <div className="list">
        <Item title="Ember for the web" sub={`Version ${__APP_VERSION__} · ${device.name}`} />
        <Item title="Privacy" sub="Your library lives in this browser. Ember talks only to Google (your Drive) and, for podcasts, the shows’ own sites or your relay. No accounts, no tracking." />
      </div>
      <div className="listhead">Start over</div>
      <div className="list">
        <Item title={<span style={{ color: 'var(--danger)' }}>Clear Ember in this browser</span>} sub="Removes the library, settings and kept books from this browser. Your Drive files and your phones aren’t touched." onClick={async () => {
          if (!confirm('Clear everything Ember keeps in this browser?')) return
          await library.clear()
          await caches.delete(FILE_CACHE)
          localStorage.clear()
          location.reload()
        }} />
      </div>
    </>
  )
}

declare const __APP_VERSION__: string
export { ChevronRight }
