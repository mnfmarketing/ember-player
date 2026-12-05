import { createRoot } from 'react-dom/client'
import './styles.css'
import { DEMO } from './lib/env'
import { useDemoDatabase } from './lib/db'
import { library } from './lib/library'
import { podcasts } from './lib/podcasts'
import { google } from './lib/google'
import { scans } from './lib/scan'
import { player } from './lib/player'
import { sync } from './lib/sync'
import { settings } from './lib/settings'
import { seedDemo } from './lib/demo'
import { App } from './ui/App'

if (DEMO) useDemoDatabase()

async function start() {
  if ('serviceWorker' in navigator) {
    // The helper that streams Drive books and keeps the app for offline use.
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  }
  await Promise.all([library.load(), podcasts.load(), google.restore()])
  if (DEMO) {
    await seedDemo()
    // For the browser checks only (the demo): reach the player and sync from the test script.
    const { MemoryRemote } = await import('./lib/drive')
    ;(window as any).__ember = { player, library, sync, settings, podcasts, MemoryRemote, scans }
  }
  google.preload()
  player.onSyncWorthy = why => sync.request(why, why === 'playing' ? 1 : 3)
  // Wait for the helper before loading a Drive book (its address only works once the helper runs).
  if (navigator.serviceWorker && !navigator.serviceWorker.controller) {
    await new Promise(r => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); setTimeout(r, 4000) })
  }
  await player.restoreLast()
  // Sync (it does nothing while turned off).
  if (settings.get('syncOn')) sync.request('opened', 1)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync.request('back', 1); else sync.request('left', 0) })
  setInterval(() => { if (!document.hidden && !player.isPlaying) sync.request('check', 0) }, 5 * 60_000)
  // Keep the browser from clearing the books kept here when space runs low (where it allows).
  navigator.storage?.persisted?.().then(p => { if (!p && library.books().some(b => b.offline)) navigator.storage.persist?.() })
}

createRoot(document.getElementById('root')!).render(<App />)
start()
