import { useSyncExternalStore } from 'react'

/** Something screens can watch: anything that calls `changed()` redraws the screens using it. */
export class Observable {
  private listeners = new Set<() => void>()
  version = 0

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  changed() {
    this.version++
    for (const l of [...this.listeners]) l()
  }
}

/** Redraws when `o` changes. */
export function useWatch(o: Observable): number {
  return useSyncExternalStore(o.subscribe, () => o.version)
}
