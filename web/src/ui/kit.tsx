import { useEffect, useState, useSyncExternalStore, type ReactNode, type MouseEvent as RME } from 'react'
import { createPortal } from 'react-dom'
import { Flame, ChevronLeft, Star, X, ChevronRight } from 'lucide-react'
import { coverURLSync, loadCover } from '../lib/db'
import { deep, soft } from '../lib/colors'
import { back } from './router'
import { Observable, useWatch } from '../lib/signal'

// Small shared pieces: covers, toggles, sheets, menus, toasts.

const mq = window.matchMedia('(max-width: 899px)')
export function useNarrow(): boolean {
  return useSyncExternalStore(fn => { mq.addEventListener('change', fn); return () => mq.removeEventListener('change', fn) }, () => mq.matches)
}

export function Cover({ cover, title, color, radius, className, style }: { cover: string | null | undefined; title: string; color?: number | null; radius?: number; className?: string; style?: React.CSSProperties }) {
  const [url, setUrl] = useState<string | null>(() => coverURLSync(cover ?? null))
  useEffect(() => {
    const now = coverURLSync(cover ?? null)
    setUrl(now)
    if (!now && cover) loadCover(cover).then(setUrl)
  }, [cover])
  return (
    <div className={'cover ' + (className ?? '')} style={{ borderRadius: radius, ...style }} aria-hidden>
      {url ? <img src={url} alt="" loading="lazy" draggable={false} /> : (
        <div className="fallback" style={{ background: deep(color ?? 0x5a4636) }}>
          <Flame size="18%" color={soft(color ?? 0x5a4636)} fill={soft(color ?? 0x5a4636)} style={{ minWidth: 14, minHeight: 14 }} />
          <div style={{ fontSize: 'clamp(9px, 1em, 22px)' }} className="clamp4">{title}</div>
        </div>
      )}
    </div>
  )
}

export function ProgressLine({ value, tint }: { value: number; tint?: string }) {
  return <div className="pline"><div style={{ width: `${Math.max(value * 100, value > 0 ? 2 : 0)}%`, background: tint }} /></div>
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button className={'toggle' + (on ? ' on' : '')} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
}

export function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="tablist">
      {options.map(([v, l]) => <button key={String(v)} role="tab" aria-selected={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  )
}

export function Stars({ value, onChange, size = 22 }: { value: number; onChange?: (v: number) => void; size?: number }) {
  return (
    <span className="stars" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => onChange?.(value === n ? 0 : n)} disabled={!onChange}>
          <Star size={size} fill={n <= value ? 'currentColor' : 'none'} strokeWidth={1.8} />
        </button>
      ))}
    </span>
  )
}

export function PageHead({ title, backTo, children }: { title: ReactNode; backTo?: string | boolean; children?: ReactNode }) {
  return (
    <>
      {backTo && <button className="backbtn" onClick={() => (typeof backTo === 'string' ? back(backTo) : back())}><ChevronLeft size={20} /> Back</button>}
      <div className="page-head"><h1>{title}</h1>{children}</div>
    </>
  )
}

export function Item({ icon, title, sub, right, onClick, chevron, danger }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; right?: ReactNode; onClick?: () => void; chevron?: boolean; danger?: boolean }) {
  const body = (
    <>
      {icon && <span className="lead">{icon}</span>}
      <span className="grow">
        <div style={danger ? { color: 'var(--danger)' } : undefined}>{title}</div>
        {sub && <div className="small muted">{sub}</div>}
      </span>
      {right}
      {chevron && <ChevronRight size={18} className="chev" />}
    </>
  )
  return onClick ? <button className="item" onClick={onClick}>{body}</button> : <div className="item">{body}</div>
}

// Sheets

export function Sheet({ title, onClose, children, actions, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return createPortal(
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} style={wide ? { width: 'min(760px, 96vw)' } : undefined}>
        <div className="sh">
          <h3>{title}</h3>
          {actions}
          <button className="iconbtn filled" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="sb">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

// Menus

export interface MenuItem { label?: string; icon?: ReactNode; onClick?: () => void; danger?: boolean; header?: string; sep?: boolean; checked?: boolean }

class MenuState extends Observable {
  open: { x: number; y: number; items: MenuItem[] } | null = null
}
const menuState = new MenuState()

export function openMenu(e: RME | MouseEvent | { clientX: number; clientY: number }, items: MenuItem[]) {
  const t = (e as any).currentTarget as HTMLElement | undefined
  let x = e.clientX, y = e.clientY
  if (t && t.getBoundingClientRect && (e as any).type === 'click') {
    const r = t.getBoundingClientRect()
    x = r.right
    y = r.bottom + 6
  }
  ;(e as any).preventDefault?.()
  ;(e as any).stopPropagation?.()
  menuState.open = { x, y, items }
  menuState.changed()
}

export function closeMenu() { menuState.open = null; menuState.changed() }

export function MenuHost() {
  useWatch(menuState)
  const m = menuState.open
  useEffect(() => {
    if (!m) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') closeMenu() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [m])
  if (!m) return null
  const w = 250
  const h = Math.min(m.items.length * 40 + 12, window.innerHeight * 0.7)
  const left = Math.max(8, Math.min(m.x - w, window.innerWidth - w - 8))
  const top = m.y + h > window.innerHeight - 8 ? Math.max(8, m.y - h - 12) : m.y
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 89 }} onMouseDown={closeMenu} onContextMenu={e => { e.preventDefault(); closeMenu() }}>
      <div className="menu" role="menu" style={{ left, top, width: w }} onMouseDown={e => e.stopPropagation()}>
        {m.items.map((it, i) =>
          it.sep ? <hr key={i} /> : it.header ? <div key={i} className="mh">{it.header}</div> : (
            <button key={i} role="menuitem" className={it.danger ? 'danger' : ''} onClick={() => { closeMenu(); it.onClick?.() }}>
              <span style={{ width: 20, display: 'grid', placeItems: 'center' }}>{it.icon}</span>
              <span className="grow">{it.label}</span>
              {it.checked && <span style={{ color: 'var(--accent)' }}>✓</span>}
            </button>
          ),
        )}
      </div>
    </div>,
    document.body,
  )
}

// Toasts

class Toasts extends Observable {
  msg: string | null = null
  action: { label: string; run: () => void } | null = null
  private t = 0
  show(msg: string, action?: { label: string; run: () => void }, ms = 3500) {
    this.msg = msg
    this.action = action ?? null
    this.changed()
    clearTimeout(this.t)
    this.t = window.setTimeout(() => { this.msg = null; this.action = null; this.changed() }, ms)
  }
}
export const toasts = new Toasts()
export const toast = (m: string, action?: { label: string; run: () => void }, ms?: number) => toasts.show(m, action, ms)

export function ToastHost({ extra }: { extra?: string | null }) {
  useWatch(toasts)
  const msg = toasts.msg ?? extra
  if (!msg) return null
  return (
    <div className="toast" role="status">
      <span>{msg}</span>
      {toasts.msg && toasts.action && <button className="btn small primary" onClick={() => { toasts.action!.run(); toasts.msg = null; toasts.changed() }}>{toasts.action.label}</button>}
    </div>
  )
}

/** A button that also opens a menu on right-click or a long press (the phones' long-press presets). */
export function useLongPress(onLong: (e: { clientX: number; clientY: number }) => void) {
  let timer = 0
  let fired = false
  return {
    onPointerDown: (e: React.PointerEvent) => {
      fired = false
      const { clientX, clientY } = e
      timer = window.setTimeout(() => { fired = true; onLong({ clientX, clientY }) }, 480)
    },
    onPointerUp: () => clearTimeout(timer),
    onPointerLeave: () => clearTimeout(timer),
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); clearTimeout(timer); fired = true; onLong(e) },
    wasLong: () => fired,
  }
}
