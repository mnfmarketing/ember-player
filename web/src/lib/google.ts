import { getKV, setKV, delKV } from './db'
import { settings } from './settings'
import { Observable } from './signal'

// Google sign-in for the web: Google's own sign-in window gives Ember a short-lived pass (about an
// hour) for your Drive. Nothing is sent anywhere but Google. The client id is public by design and is
// locked to Ember's web address in Google Cloud.

export const SCOPE_READ = 'https://www.googleapis.com/auth/drive.readonly'
export const SCOPE_APPDATA = 'https://www.googleapis.com/auth/drive.appdata'

interface Token { access: string; expires: number; scopes: string[] }

declare global {
  interface Window { google?: any }
}

class GoogleAuth extends Observable {
  private token: Token | null = null
  email = ''
  lastError = ''
  private client: any = null
  private waiting: ((ok: boolean) => void)[] = []
  private ready: Promise<void> | null = null

  get clientId(): string {
    return settings.get('googleClientId') || (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || ''
  }

  async restore() {
    const t = await getKV<Token>('driveToken')
    if (t) this.token = t
    this.email = (await getKV<string>('driveEmail')) ?? ''
    this.changed()
  }

  /** Signed in at some point (the pass may need renewing). */
  get known(): boolean { return !!this.token || !!this.email }

  has(scope: string): boolean { return !!this.token && this.token.scopes.includes(scope) }

  get valid(): boolean { return !!this.token && this.token.expires > Date.now() + 60_000 }

  /** The pass, if it's still good. */
  async accessToken(): Promise<string | null> {
    if (this.valid) return this.token!.access
    return null
  }

  private loadScript(): Promise<void> {
    if (this.ready) return this.ready
    this.ready = new Promise((resolve, reject) => {
      if (window.google?.accounts?.oauth2) return resolve()
      const s = document.createElement('script')
      s.src = 'https://accounts.google.com/gsi/client'
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => { this.ready = null; reject(new Error('Google sign-in could not load. Check your connection.')) }
      document.head.appendChild(s)
    })
    return this.ready
  }

  /** Loads Google's sign-in early, so a click can open its window straight away. */
  preload() { if (this.clientId) this.loadScript().catch(() => {}) }

  /**
   * Opens Google's sign-in (it must start from a click). `scopes` are added to what you already allowed.
   * With `quiet`, Google skips the account choice when you're already signed in.
   */
  connect(scopes: string[], quiet = false): Promise<boolean> {
    if (!this.clientId) {
      this.lastError = 'Ember for the web needs its Google sign-in set up first (Settings › Google Drive).'
      this.changed()
      return Promise.resolve(false)
    }
    const want = [...new Set([...(this.token?.scopes ?? []), ...scopes])]
    return new Promise(resolve => {
      const go = () => {
        try {
          this.client = window.google.accounts.oauth2.initTokenClient({
            client_id: this.clientId,
            scope: want.join(' '),
            include_granted_scopes: true,
            hint: this.email || undefined,
            callback: (r: any) => this.answered(r, want),
            error_callback: (e: any) => {
              this.lastError = e?.type === 'popup_closed' ? 'The Google window was closed.' : e?.message || 'Google sign-in did not finish.'
              this.finish(false)
            },
          })
          this.waiting.push(resolve)
          this.client.requestAccessToken({ prompt: quiet && this.email ? '' : 'consent' })
        } catch (e: any) {
          this.lastError = e?.message || String(e)
          resolve(false)
        }
      }
      if (window.google?.accounts?.oauth2) go()
      else this.loadScript().then(go, e => { this.lastError = e.message; resolve(false) })
    })
  }

  /** Renews the pass from a click when it's run out (or is about to). */
  renewFromClick(): Promise<boolean> {
    if (this.valid || !this.token) return Promise.resolve(this.valid)
    return this.connect(this.token.scopes, true)
  }

  private async answered(r: any, want: string[]) {
    if (r.error) {
      this.lastError = r.error_description || r.error
      return this.finish(false)
    }
    const granted = (r.scope as string || '').split(' ').filter(Boolean)
    this.token = { access: r.access_token, expires: Date.now() + (Number(r.expires_in) || 3600) * 1000, scopes: granted.length ? granted : want }
    await setKV('driveToken', this.token)
    if (!this.email) {
      try {
        const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)', {
          headers: { Authorization: `Bearer ${r.access_token}` },
        })
        const j = await res.json()
        this.email = j?.user?.emailAddress ?? ''
        await setKV('driveEmail', this.email)
      } catch { /* not needed */ }
    }
    this.lastError = ''
    this.finish(true)
  }

  private finish(ok: boolean) {
    const w = this.waiting
    this.waiting = []
    w.forEach(f => f(ok))
    this.changed()
  }

  async signOut() {
    const t = this.token
    this.token = null
    this.email = ''
    await delKV('driveToken')
    await delKV('driveEmail')
    if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.access, () => {})
    this.changed()
  }
}

export const google = new GoogleAuth()
