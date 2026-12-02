import { lsKey } from './env'
import { settings } from './settings'

// This browser as a device in sync ("w-" ids, next to the Fold's and the iPhone's).

function guessName(): string {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? (/iPhone|iPad/.test(ua) ? 'iOS' : 'Mac') : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}

export const device = {
  get id(): string {
    let id = localStorage.getItem(lsKey('deviceId'))
    if (!id) {
      id = 'w-' + crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      localStorage.setItem(lsKey('deviceId'), id)
    }
    return id
  },
  get name(): string {
    return settings.get('deviceName').trim() || guessName()
  },
  nextSeq(): number {
    const n = Number(localStorage.getItem(lsKey('logSeq')) || 0) + 1
    localStorage.setItem(lsKey('logSeq'), String(n))
    return n
  },
}
