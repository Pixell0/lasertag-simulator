import type { WeaponId } from '../game/types'

/**
 * Pure Web Audio API procedural laser tag synthesizer:
 * distinct blaster SFX, metallic mirror ricochet ping, vest tag power-down,
 * hitmarkers, jump pads, abilities, objective fanfares, and optional dark-synthwave pulse.
 */
export class NeonAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private volume = 0.55
  private muted = false
  private musicEnabled = true
  private musicTimer: ReturnType<typeof setInterval> | null = null
  private beatStep = 0

  unlock(): void {
    if (!this.ctx) {
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!AudioCtor) return
      this.ctx = new AudioCtor()
      this.master = this.ctx.createGain()
      this.master.gain.value = this.muted ? 0 : this.volume
      this.master.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }
    if (this.musicEnabled && !this.musicTimer) {
      this.startMusicLoop()
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol))
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume
  }

  isMuted(): boolean {
    return this.muted
  }

  setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled
    if (!enabled && this.musicTimer) {
      clearInterval(this.musicTimer)
      this.musicTimer = null
    } else if (enabled && this.ctx && !this.musicTimer) {
      this.startMusicLoop()
    }
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainVal: number,
    delay = 0,
  ): void {
    if (!this.ctx || !this.master || this.muted || this.ctx.state !== 'running') return
    const now = this.ctx.currentTime + delay
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(Math.max(40, freqStart), now)
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration)
    g.gain.setValueAtTime(gainVal, now)
    g.gain.exponentialRampToValueAtTime(0.001, now + duration)
    osc.connect(g)
    g.connect(this.master)
    osc.start(now)
    osc.stop(now + duration + 0.02)
  }

  playShot(weapon: WeaponId, bankshot = false): void {
    switch (weapon) {
      case 'pulse-carbine':
        this.tone(980, 260, 0.095, 'sawtooth', 0.16)
        this.tone(1640, 620, 0.06, 'sine', 0.1)
        break
      case 'prism-scatter':
        this.tone(520, 110, 0.14, 'sawtooth', 0.24)
        this.tone(1280, 340, 0.09, 'square', 0.12)
        break
      case 'rail-lance':
        this.tone(2400, 180, 0.26, 'sawtooth', 0.26)
        this.tone(3600, 920, 0.18, 'triangle', 0.16)
        break
      case 'arc-smg':
        this.tone(1320, 480, 0.065, 'square', 0.11)
        break
      case 'ricochet-disk':
        this.tone(680, 1420, 0.11, 'triangle', 0.18)
        this.tone(1420, 520, 0.1, 'sine', 0.12, 0.05)
        break
      case 'helios-dmr':
        this.tone(1750, 260, 0.16, 'sawtooth', 0.2)
        this.tone(2400, 680, 0.12, 'triangle', 0.14)
        break
      case 'hyperion-cannon':
        this.tone(420, 95, 0.28, 'sawtooth', 0.28)
        this.tone(1920, 320, 0.22, 'square', 0.16)
        break
      case 'nova-burst':
        this.tone(1180, 340, 0.085, 'triangle', 0.17)
        this.tone(1980, 880, 0.07, 'sine', 0.11)
        break
    }
    if (bankshot) this.playRicochet()
  }

  playRicochet(): void {
    this.tone(2200, 3150, 0.09, 'sine', 0.16)
    this.tone(1560, 2400, 0.12, 'triangle', 0.11, 0.03)
  }

  playHit(bankshot: boolean, headshot: boolean, armorHit = false): void {
    if (armorHit) {
      this.tone(840, 1480, 0.08, 'sine', 0.17)
      this.tone(1320, 1860, 0.06, 'triangle', 0.12, 0.02)
    } else {
      this.tone(bankshot ? 1680 : headshot ? 1480 : 1080, bankshot ? 2360 : 720, 0.07, 'triangle', 0.18)
    }
    if (bankshot) this.tone(2120, 2860, 0.11, 'sine', 0.16, 0.05)
  }

  playPickup(): void {
    this.tone(587.33, 880, 0.1, 'triangle', 0.18)
    this.tone(880, 1318.5, 0.14, 'sine', 0.18, 0.07)
  }

  playTagConfirm(bankshot: boolean): void {
    this.tone(523.25, 659.25, 0.11, 'triangle', 0.22)
    this.tone(659.25, 1046.5, 0.18, 'sine', 0.22, 0.08)
    if (bankshot) this.tone(1318.5, 1567.98, 0.22, 'triangle', 0.2, 0.15)
  }

  playDamageTaken(armorOnly: boolean): void {
    if (armorOnly) {
      this.tone(620, 320, 0.1, 'triangle', 0.18)
    } else {
      this.tone(240, 88, 0.16, 'sawtooth', 0.24)
      this.tone(160, 64, 0.18, 'sine', 0.2)
    }
  }

  playArmorBreak(): void {
    this.tone(1120, 210, 0.28, 'sawtooth', 0.24)
    this.tone(860, 140, 0.3, 'triangle', 0.2, 0.05)
  }

  playLowHealthPulse(): void {
    this.tone(120, 72, 0.14, 'sine', 0.22)
    this.tone(110, 68, 0.14, 'sine', 0.18, 0.18)
  }

  playVestDisabled(): void {
    this.tone(540, 85, 0.48, 'sawtooth', 0.26)
    this.tone(360, 65, 0.52, 'sine', 0.2, 0.06)
  }

  playJumpPad(): void {
    this.tone(210, 940, 0.24, 'sine', 0.2)
    this.tone(320, 1280, 0.2, 'triangle', 0.12, 0.04)
  }

  playAbility(kind: 'dash' | 'radar' | 'barrier' | 'heal'): void {
    if (kind === 'dash') {
      this.tone(860, 260, 0.16, 'sine', 0.18)
      this.tone(360, 1220, 0.14, 'triangle', 0.12)
    } else if (kind === 'radar') {
      this.tone(880, 1320, 0.28, 'sine', 0.18)
      this.tone(1320, 1760, 0.26, 'sine', 0.12, 0.12)
    } else if (kind === 'barrier') {
      this.tone(240, 520, 0.22, 'triangle', 0.2)
    } else {
      // Med-Stim Surge healing chime
      this.tone(523.25, 783.99, 0.14, 'sine', 0.22)
      this.tone(783.99, 1046.5, 0.22, 'triangle', 0.2, 0.08)
    }
  }

  playObjective(positive = true): void {
    if (positive) {
      this.tone(440, 554.37, 0.12, 'triangle', 0.18)
      this.tone(554.37, 659.25, 0.14, 'triangle', 0.18, 0.09)
      this.tone(659.25, 880, 0.22, 'sine', 0.2, 0.18)
    } else {
      this.tone(340, 220, 0.22, 'sawtooth', 0.14)
    }
  }

  playUiClick(): void {
    this.tone(760, 980, 0.045, 'sine', 0.09)
  }

  playCommsChime(): void {
    this.tone(920, 1280, 0.065, 'sine', 0.1)
    this.tone(1280, 1560, 0.08, 'triangle', 0.08, 0.055)
  }

  playCheckpoint(): void {
    this.tone(392.0, 523.25, 0.14, 'triangle', 0.17)
    this.tone(523.25, 659.25, 0.18, 'sine', 0.18, 0.1)
    this.tone(783.99, 1046.5, 0.28, 'sine', 0.16, 0.2)
  }

  playBossAlert(): void {
    this.tone(146.83, 110.0, 0.36, 'sawtooth', 0.22)
    this.tone(220.0, 164.81, 0.34, 'triangle', 0.18, 0.08)
    this.tone(110.0, 82.41, 0.42, 'sawtooth', 0.2, 0.22)
  }

  private startMusicLoop(): void {
    // Subtle dark-synthwave laser-tag bass pulse at 120 BPM (eighth notes = 250ms)
    const bassNotes = [65.41, 65.41, 77.78, 65.41, 87.31, 87.31, 73.42, 98.0]
    const arpNotes = [261.63, 311.13, 392.0, 466.16, 392.0, 311.13, 349.23, 293.66]
    this.musicTimer = setInterval(() => {
      if (!this.musicEnabled || this.muted || !this.ctx || this.ctx.state !== 'running') return
      const step = this.beatStep++ % bassNotes.length
      this.tone(bassNotes[step], bassNotes[step] * 0.98, 0.18, 'sawtooth', 0.032)
      if (step % 2 === 0) {
        this.tone(arpNotes[step], arpNotes[step] * 1.01, 0.14, 'triangle', 0.018)
      }
    }, 250)
  }

  dispose(): void {
    if (this.musicTimer) clearInterval(this.musicTimer)
    this.musicTimer = null
    void this.ctx?.close()
  }
}
