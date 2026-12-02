import { Observable } from '../lib/signal'

export type SheetName = 'speed' | 'sleep' | 'chapters' | 'bookmark' | 'clip' | 'sound' | 'pdf' | 'shortcuts' | null

/** Which sheet is open, and the full-screen player on a phone. */
class UIState extends Observable {
  sheet: SheetName = null
  clipSeconds = 30
  pdfBook = ''
  playerOpen = false

  open(s: SheetName) { this.sheet = s; this.changed() }
  close() { this.sheet = null; this.changed() }
  openClip(sec: number) { this.clipSeconds = sec; this.open('clip') }
  openPdf(bookId: string) { this.pdfBook = bookId; this.open('pdf') }
  setPlayer(open: boolean) { this.playerOpen = open; this.changed() }
}

export const ui = new UIState()
