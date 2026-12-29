import type { HumanStyleSample, PlayerInput, PlayerState } from './types'

/**
 * Samples anonymized human combat & movement style during live matches
 * (reaction window, accuracy, jump-pad usage, strafe velocity, preferred engagement distance,
 * ADS ratio, bankshots) so the hourly optimization loop can calibrate bot feel.
 */
export class HumanPlayModeler {
  private reactionSamplesMs: number[] = []
  private enemySpottedAt: number | null = null
  private engageDistances: number[] = []
  private strafeSamples: number[] = []
  private adsTicks = 0
  private activeTicks = 0
  private jumpPadUses = 0
  private abilityUses = 0

  reset(): void {
    this.reactionSamplesMs = []
    this.enemySpottedAt = null
    this.engageDistances = []
    this.strafeSamples = []
    this.adsTicks = 0
    this.activeTicks = 0
    this.jumpPadUses = 0
    this.abilityUses = 0
  }

  recordTick(player: PlayerState, input: PlayerInput, hasVisibleEnemy: boolean, nowMs: number): void {
    if (player.vestState !== 'active') {
      this.enemySpottedAt = null
      return
    }
    this.activeTicks++
    if (player.ads) this.adsTicks++
    if (Math.abs(input.strafe) > 0.25) {
      this.strafeSamples.push(Math.hypot(player.vx, player.vz))
    }
    if (input.useQ || input.useE) this.abilityUses++

    if (hasVisibleEnemy) {
      if (this.enemySpottedAt === null) this.enemySpottedAt = nowMs
      if (input.fire && this.enemySpottedAt !== null) {
        const delta = nowMs - this.enemySpottedAt
        if (delta >= 70 && delta <= 1400) {
          this.reactionSamplesMs.push(delta)
          if (this.reactionSamplesMs.length > 60) this.reactionSamplesMs.shift()
        }
        this.enemySpottedAt = null
      }
    } else {
      this.enemySpottedAt = null
    }
  }

  recordHitDistance(dist: number): void {
    if (Number.isFinite(dist) && dist > 0.5 && dist < 120) {
      this.engageDistances.push(dist)
      if (this.engageDistances.length > 80) this.engageDistances.shift()
    }
  }

  recordJumpPad(): void {
    this.jumpPadUses++
  }

  summarize(player: PlayerState): HumanStyleSample {
    const avg = (xs: number[], fallback: number) =>
      xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : fallback
    const fired = Math.max(1, player.stats.shotsFired)
    const hitPct = Math.round((player.stats.shotsHit / fired) * 1000) / 10
    const tags = Math.max(1, player.stats.tags)
    return {
      avgReactionMs: Math.round(avg(this.reactionSamplesMs, 245)),
      hitAccuracyPct: hitPct,
      jumpPadUsage: this.jumpPadUses,
      strafeSpeed: Math.round(avg(this.strafeSamples, 6.4) * 100) / 100,
      preferredRange: Math.round(avg(this.engageDistances, 14.5) * 10) / 10,
      adsRatio: this.activeTicks > 0 ? Math.round((this.adsTicks / this.activeTicks) * 100) / 100 : 0.25,
      bankshotRate: Math.round((player.stats.bankshots / tags) * 100) / 100,
      abilityUses: this.abilityUses,
    }
  }
}
