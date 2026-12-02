// The sound options, with the browser's audio tools: EQ (5 bands), voice boost, even out loudness,
// and the quiet-stretch detector trim silence uses. Only switched in when something is on, so plain
// playback stays exactly as the file sounds.

export const BAND_LABELS = ['60 Hz', '230 Hz', '910 Hz', '3.6 kHz', '14 kHz']
const BAND_FREQ = [60, 230, 910, 3600, 14000]

export const PRESETS = [
  { key: 'spoken', label: 'Spoken word', gains: [-6, -2, 1, 4, 1] },
  { key: 'clarity', label: 'Clarity', gains: [-3, -1, 0, 3, 4] },
  { key: 'warm', label: 'Warm', gains: [3, 2, 0, -1, -2] },
  { key: 'night', label: 'Late night', gains: [-4, -1, 1, 2, -2] },
  { key: 'bass', label: 'Bass boost', gains: [6, 3, 0, 0, 0] },
  { key: 'treble', label: 'Treble boost', gains: [0, 0, 0, 3, 6] },
  { key: 'flat', label: 'Flat', gains: [0, 0, 0, 0, 0] },
]

export function presetGains(preset: string, custom: number[]): number[] {
  if (preset === 'custom' && custom.length === 5) return custom
  return (PRESETS.find(p => p.key === preset) ?? PRESETS[0]).gains
}

export function presetLabel(preset: string): string {
  return preset === 'custom' ? 'Custom' : (PRESETS.find(p => p.key === preset) ?? PRESETS[0]).label
}

export interface SoundState { eq: boolean; gains: number[]; boost: boolean; trim: boolean; level: boolean }

export class SoundGraph {
  private ctx: AudioContext | null = null
  private src: MediaElementAudioSourceNode | null = null
  private bands: BiquadFilterNode[] = []
  private presence: BiquadFilterNode | null = null
  private lowCut: BiquadFilterNode | null = null
  private comp: DynamicsCompressorNode | null = null
  private makeup: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private buf: Float32Array | null = null
  private quietSince = 0
  state: SoundState = { eq: false, gains: [0, 0, 0, 0, 0], boost: false, trim: false, level: false }

  constructor(private el: HTMLAudioElement) {}

  get anyOn() { return this.state.eq || this.state.boost || this.state.trim || this.state.level }
  get attached() { return !!this.src }

  /** Once switched in, the element plays through the graph for good (browsers allow one source per element). */
  private attach() {
    if (this.src) return
    const Ctx = window.AudioContext || (window as any).webkitAudioContext
    this.ctx = new Ctx()
    const c = this.ctx!
    this.src = c.createMediaElementSource(this.el)
    this.lowCut = c.createBiquadFilter()
    this.lowCut.type = 'highpass'
    this.bands = BAND_FREQ.map((f, i) => {
      const b = c.createBiquadFilter()
      b.type = i === 0 ? 'lowshelf' : i === 4 ? 'highshelf' : 'peaking'
      b.frequency.value = f
      b.Q.value = 1
      return b
    })
    this.presence = c.createBiquadFilter()
    this.presence.type = 'peaking'
    this.presence.frequency.value = 2800
    this.presence.Q.value = 0.9
    this.comp = c.createDynamicsCompressor()
    this.makeup = c.createGain()
    this.analyser = c.createAnalyser()
    this.analyser.fftSize = 2048
    this.buf = new Float32Array(this.analyser.fftSize)
    let node: AudioNode = this.src
    for (const n of [this.lowCut, ...this.bands, this.presence, this.comp, this.makeup]) { node.connect(n); node = n }
    node.connect(c.destination)
    this.src.connect(this.analyser)
  }

  set(s: SoundState) {
    this.state = s
    if (!this.anyOn && !this.src) return
    this.attach()
    const on = (v: number) => v
    this.bands.forEach((b, i) => (b.gain.value = s.eq ? on(s.gains[i] ?? 0) : 0))
    // Voice boost: less rumble, more presence, gently evened out.
    this.lowCut!.frequency.value = s.boost ? 110 : 10
    this.presence!.gain.value = s.boost ? 5 : 0
    const c = this.comp!
    if (s.level) {
      c.threshold.value = -32; c.knee.value = 12; c.ratio.value = 4; c.attack.value = 0.02; c.release.value = 0.4
      this.makeup!.gain.value = 1.9
    } else if (s.boost) {
      c.threshold.value = -24; c.knee.value = 18; c.ratio.value = 2.5; c.attack.value = 0.01; c.release.value = 0.25
      this.makeup!.gain.value = 1.35
    } else {
      c.threshold.value = 0; c.knee.value = 0; c.ratio.value = 1; c.attack.value = 0.003; c.release.value = 0.25
      this.makeup!.gain.value = s.eq ? 0.85 : 1
    }
  }

  resume() { if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {}) }

  /** Quiet for a moment (trim silence plays these stretches faster). */
  get silent(): boolean {
    if (!this.analyser || !this.buf) return false
    this.analyser.getFloatTimeDomainData(this.buf as any)
    let sum = 0
    for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i]
    const rms = Math.sqrt(sum / this.buf.length)
    const now = performance.now()
    if (rms > 0.008) { this.quietSince = 0; return false }
    if (!this.quietSince) this.quietSince = now
    return now - this.quietSince > 350
  }
}
