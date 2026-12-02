import { useSyncExternalStore } from 'react'

// Screens live in the address after "#", so links, Back and refresh all work (and GitHub Pages needs
// no server setup).

export interface Route { name: string; arg: string; query: URLSearchParams; path: string }

function parse(): Route {
  const h = location.hash.replace(/^#\/?/, '')
  const [p, q = ''] = h.split('?')
  const parts = p.split('/').map(x => { try { return decodeURIComponent(x) } catch { return x } })
  return { name: parts[0] || 'home', arg: parts.slice(1).join('/'), query: new URLSearchParams(q), path: p }
}

let current = parse()
const listeners = new Set<() => void>()
window.addEventListener('hashchange', () => {
  current = parse()
  listeners.forEach(l => l())
  document.querySelector('.main')?.scrollTo({ top: 0 })
})

export function useRoute(): Route {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn) }, () => current)
}

export function go(path: string) {
  const h = '#/' + path.replace(/^\/+/, '')
  if (location.hash !== h) location.hash = h
}

export function replace(path: string) {
  history.replaceState(null, '', '#/' + path.replace(/^\/+/, ''))
  current = parse()
  listeners.forEach(l => l())
}

export function back(fallback = 'home') {
  if (history.length > 1 && document.referrer !== undefined && (history.state as any)?.noBack !== true) history.back()
  else go(fallback)
}

export const enc = (s: string) => encodeURIComponent(s)
export const bookPath = (id: string) => `book/${enc(id)}`
export const seriesPath = (name: string) => `series/${enc(name)}`
export const authorPath = (name: string) => `author/${enc(name)}`
export const narratorPath = (name: string) => `narrator/${enc(name)}`
