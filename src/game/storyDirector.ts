import type { BotDirector } from './bots'
import { DT, type MatchEngine } from './engine'
import {
  CAMPAIGN_DIFFICULTIES,
  missionThreatMul,
  resolveLandmark,
  ROLE_LOADOUT,
  type StoryCommsCue,
  type StoryEnemySpec,
  type StoryMissionDef,
  type StoryStageDef,
} from './story'
import {
  BOT_CLASS_SPECS,
  type CampaignDifficulty,
  type PlayerState,
  type StoryBossState,
  type StoryCommsMessage,
  type StoryHudState,
  type StoryMarker,
  type Vec3,
} from './types'
import { WEAPONS } from './weapons'

export type StoryAudioCue = 'comms' | 'checkpoint' | 'boss' | 'stage_clear' | 'victory' | 'defeat'

/** Seconds a tagged-out enemy stays (its "I'm out" reaction plays) before it leaves the arena. */
export const CORPSE_SEC = 1.6

/** Capture times grow a little with difficulty. */
const CAPTURE_TIME_MUL: Record<CampaignDifficulty, number> = { normal: 1, heroic: 1.15, legendary: 1.3 }

interface CapturePoint {
  id: string
  pos: Vec3
  label: string
  radius: number
  need: number
  held: number
  done: boolean
  contested: boolean
}

interface EscortState {
  route: Vec3[]
  segLen: number[]
  total: number
  travelled: number
  pos: Vec3
  hover: number
  moving: boolean
  contested: boolean
}

/**
 * Campaign mission director: runs a mission's stages in order (reach, clear, hold, capture,
 * escort, survive, boss, extract), spawns each stage's units with orders (hold a post or push
 * the objective), fires timed and progress-based waves, runs boss phases, keeps checkpoints,
 * lives and radio comms, and publishes the mission HUD.
 */
export class StoryDirector {
  readonly mission: StoryMissionDef
  readonly difficulty: CampaignDifficulty
  readonly localPlayerId: string

  private stageIndex = 0
  private stageProgress = 0
  private stageTime = 0
  private stageHoldSec = 0
  private stageEnemiesTotal = 0
  private stageReinforcementsSpawned = false
  private wavesFired = new Set<number>()
  private points: CapturePoint[] = []
  private escort: EscortState | null = null
  private integrity = 0
  private integrityMax = 0
  private checkpointIndex = 0
  private checkpointFlashSec = 0
  private elapsedSec = 0

  private livesRemaining: number | null
  private maxLives: number | null
  private lastPlayerDeaths = 0

  private activeEnemyIds = new Set<string>()
  private corpseTimers = new Map<string, number>()
  private allyIds: string[] = []
  private bossId: string | null = null
  private bossPhaseIdx = 0
  private bossDefeatCommsQueued = false
  /** Units whose survival keeps the boss's Warden shield up. */
  private bossGuards = new Set<string>()
  private enemySpawnSerial = 1

  private commsQueue: StoryCommsMessage[] = []
  private activeComms: StoryCommsMessage | null = null
  private commsSerial = 1

  private outcome: 'playing' | 'victory' | 'defeat' = 'playing'
  private failReason?: string
  private pendingAudioCues: StoryAudioCue[] = []

  constructor(
    private engine: MatchEngine,
    private bots: BotDirector,
    mission: StoryMissionDef,
    difficulty: CampaignDifficulty,
    localPlayerId: string,
  ) {
    this.mission = mission
    this.difficulty = difficulty
    this.localPlayerId = localPlayerId

    const diffCfg = CAMPAIGN_DIFFICULTIES[difficulty]
    this.maxLives = diffCfg.maxLives
    this.livesRemaining = diffCfg.maxLives
    this.engine.botDamageScale = diffCfg.botDamageScale * missionThreatMul(mission.number)
    this.engine.humanRegenDelaySec = diffCfg.regenDelaySec
    this.engine.humanRegenPerSec = diffCfg.regenPerSec
    this.bots.setSkillScale(diffCfg.botSkillScale)

    // Player at the insertion point, facing the first objective.
    const startPos = resolveLandmark(this.engine.map, mission.playerSpawn)
    const firstWp = resolveLandmark(this.engine.map, mission.stages[0].waypoint)
    const wpDx = firstWp[0] - startPos[0]
    const wpDz = firstWp[2] - startPos[2]
    const startYaw = wpDx * wpDx + wpDz * wpDz > 1 ? Math.atan2(-wpDx, -wpDz) : mission.playerStartYaw
    this.engine.checkpointSpawn = { pos: startPos, yaw: startYaw }
    const lp = this.engine.players.get(localPlayerId)
    if (lp) {
      lp.x = startPos[0]
      lp.y = startPos[1] + 0.05
      lp.z = startPos[2]
      lp.yaw = startYaw
      lp.vx = lp.vy = lp.vz = 0
      this.engine.physics.teleportPlayer(lp.id, lp.x, lp.y, lp.z)
      this.lastPlayerDeaths = lp.stats.tagged
    }

    // Fireteam Cobalt, a few steps ahead and to the sides.
    const fwdX = -Math.sin(startYaw)
    const fwdZ = -Math.cos(startYaw)
    const rightX = Math.cos(startYaw)
    const rightZ = -Math.sin(startYaw)
    for (let i = 0; i < mission.allies.length; i++) {
      const a = mission.allies[i]
      const lateral = (i - (mission.allies.length - 1) / 2) * 2.4
      const lead = 2.6 + (i % 2) * 0.8
      const pos = this.safeSpot([startPos[0] + fwdX * lead + rightX * lateral, startPos[1], startPos[2] + fwdZ * lead + rightZ * lateral], startPos)
      this.engine.addPlayer({
        id: a.id,
        name: a.name,
        team: 'cyan',
        isBot: true,
        archetype: a.archetype,
        rank: 'Fireteam',
        loadoutWeapons: a.weapons,
        abilityQ: a.abilityQ,
        abilityE: a.abilityE,
        pos,
        yaw: startYaw,
        maxHp: a.hp,
        squadTag: a.squadTag,
      })
      this.allyIds.push(a.id)
    }

    this.enterStage(0, false)
    this.syncHudState()
  }

  /** Keeps a spawn spot on the same nav level as `fallback` (never inside a wall). */
  private safeSpot(p: Vec3, fallback: Vec3): Vec3 {
    const b = this.engine.map.bounds
    const x = Math.max(b.minX + 1.5, Math.min(b.maxX - 1.5, p[0]))
    const z = Math.max(b.minZ + 1.5, Math.min(b.maxZ - 1.5, p[2]))
    let nearest = fallback
    let bd = Infinity
    for (const n of this.engine.map.navNodes) {
      if (Math.abs(n.pos[1] - p[1]) > 0.6) continue
      const d = Math.hypot(n.pos[0] - x, n.pos[2] - z)
      if (d < bd) {
        bd = d
        nearest = n.pos
      }
    }
    return bd < 1.2 ? [x, p[1] + 0.05, z] : [nearest[0], nearest[1] + 0.05, nearest[2]]
  }

  get currentStageIndex(): number {
    return this.stageIndex
  }

  get currentStage(): StoryStageDef {
    return this.mission.stages[Math.min(this.stageIndex, this.mission.stages.length - 1)]
  }

  get missionOutcome(): 'playing' | 'victory' | 'defeat' {
    return this.outcome
  }

  drainAudioCues(): StoryAudioCue[] {
    const out = this.pendingAudioCues
    this.pendingAudioCues = []
    return out
  }

  private queueComms(cue: StoryCommsCue): void {
    const durationSec = cue.durationSec ?? 4.8
    const msg: StoryCommsMessage = {
      id: `comms-${this.commsSerial++}`,
      speaker: cue.speaker,
      role: cue.role,
      text: cue.text,
      tone: cue.tone,
      remainingSec: durationSec,
      durationSec,
    }
    if (!this.activeComms) {
      this.activeComms = msg
      this.pendingAudioCues.push('comms')
    } else {
      // Keep the queue short so dialogue never lags behind the action.
      if (this.commsQueue.length >= 2) this.commsQueue.shift()
      this.commsQueue.push(msg)
    }
  }

  private enterStage(index: number, triggerCheckpointEffects: boolean): void {
    this.stageIndex = index
    this.stageProgress = 0
    this.stageTime = 0
    this.stageHoldSec = 0
    this.stageReinforcementsSpawned = false
    this.wavesFired.clear()
    this.points = []
    this.escort = null
    this.bossId = null
    this.bossPhaseIdx = 0
    this.bossDefeatCommsQueued = false
    this.bossGuards.clear()
    this.integrity = 0
    this.integrityMax = 0

    const stage = this.mission.stages[index]
    const map = this.engine.map
    const waypoint = resolveLandmark(map, stage.waypoint)

    if (stage.checkpoint && triggerCheckpointEffects) {
      this.checkpointIndex++
      this.checkpointFlashSec = 2.8
      const cpPos = stage.checkpointSpawn
        ? resolveLandmark(map, stage.checkpointSpawn)
        : this.engine.checkpointSpawn?.pos ?? resolveLandmark(map, this.mission.playerSpawn)
      this.engine.checkpointSpawn = { pos: cpPos, yaw: stage.checkpointYaw ?? this.mission.playerStartYaw }
      // Reaching a checkpoint restores health and tops up the magazine.
      const lp = this.engine.players.get(this.localPlayerId)
      if (lp && lp.vestState === 'active') {
        lp.vestEnergy = lp.maxVestEnergy
        lp.ammo = WEAPONS[lp.weapon].magSize
        lp.reloadTimer = 0
      }
      this.pendingAudioCues.push('checkpoint')
    }
    if (stage.hazards !== undefined) this.engine.setHazardsOn(stage.hazards)

    if (stage.kind === 'capture') {
      const mul = CAPTURE_TIME_MUL[this.difficulty]
      this.points = (stage.points ?? []).map((pt, i) => ({
        id: `cap-${i}`,
        pos: resolveLandmark(map, pt.at),
        label: pt.label,
        radius: pt.radius ?? stage.radius,
        need: (pt.sec ?? stage.holdSec ?? 6) * mul,
        held: 0,
        done: false,
        contested: false,
      }))
    }
    if (stage.kind === 'escort') {
      const route = (stage.route ?? [stage.waypoint]).map((r) => resolveLandmark(map, r))
      const segLen: number[] = []
      let total = 0
      for (let i = 1; i < route.length; i++) {
        const l = Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1], route[i][2] - route[i - 1][2])
        segLen.push(l)
        total += l
      }
      const hover = map.outdoor && map.id === 'rooftop-run' ? 1.9 : 0.05
      this.escort = { route, segLen, total: Math.max(0.1, total), travelled: 0, pos: [route[0][0], route[0][1] + hover, route[0][2]], hover, moving: false, contested: false }
    }
    if (stage.integrity) {
      this.integrity = stage.integrity
      this.integrityMax = stage.integrity
    }

    for (const spec of stage.enemies ?? []) this.spawnUnit(spec, false)
    if (stage.boss) {
      const b = stage.boss
      const diff = CAMPAIGN_DIFFICULTIES[this.difficulty]
      const bPos = resolveLandmark(map, b.spawn)
      const bossShield = Math.round(b.baseShield * diff.bossShieldMul)
      const bossId = `boss-${this.mission.number}-${index}-${this.enemySpawnSerial++}`
      this.engine.addPlayer({
        id: bossId,
        name: b.name,
        team: 'magenta',
        isBot: true,
        archetype: b.archetype,
        rank: b.title,
        loadoutWeapons: b.weapons,
        abilityQ: b.abilityQ ?? 'phase-dash',
        abilityE: b.abilityE ?? 'aegis-barrier',
        pos: [bPos[0], bPos[1] + 0.05, bPos[2]],
        yaw: 0,
        maxHp: Math.round(b.baseHp * diff.bossHpMul),
        startArmor: bossShield,
        maxArmor: bossShield,
        invulnSec: 0.6,
        noAutoRespawn: true,
        isBoss: true,
        bossTitle: b.title,
        bossShieldRegenDelay: b.shieldRegenDelaySec ?? 5.5,
      })
      this.bots.setOrders(bossId, { post: bPos, mode: 'hold' })
      this.bossId = bossId
      this.activeEnemyIds.add(bossId)
      this.pendingAudioCues.push('boss')
      this.queueComms(b.introComms)
    }
    this.stageEnemiesTotal = Math.max(1, this.countLiveEnemies())
    if (stage.introComms) this.queueComms(stage.introComms)
    this.updateDirective(stage, waypoint)
  }

  /** Where the fight is for this stage right now. */
  private objectivePos(stage: StoryStageDef): Vec3 {
    if (this.escort) return this.escort.pos
    if (this.points.length) {
      const lp = this.engine.players.get(this.localPlayerId)
      let best: CapturePoint | null = null
      let bd = Infinity
      for (const pt of this.points) {
        if (pt.done) continue
        const d = lp ? Math.hypot(lp.x - pt.pos[0], lp.z - pt.pos[2]) : 0
        if (d < bd) {
          bd = d
          best = pt
        }
      }
      if (best) return best.pos
    }
    if (this.bossId) {
      const boss = this.engine.players.get(this.bossId)
      if (boss && boss.vestState === 'active') return [boss.x, boss.y, boss.z]
    }
    return resolveLandmark(this.engine.map, stage.waypoint)
  }

  private updateDirective(stage: StoryStageDef, objective: Vec3): void {
    this.bots.setCampaignDirective({
      allyWaypoint: objective,
      enemyDefendPoint: objective,
      escortPlayerId: this.localPlayerId,
      aggressivePush: stage.kind === 'hold' || stage.kind === 'survive' || stage.kind === 'boss',
    })
  }

  private spawnUnit(spec: StoryEnemySpec, forcePush: boolean): string {
    const diff = CAMPAIGN_DIFFICULTIES[this.difficulty]
    const map = this.engine.map
    const rawPos = resolveLandmark(map, spec.spawn)
    // Spread stacked units so they never spawn inside each other.
    const a = (this.enemySpawnSerial * 2.39996) % (Math.PI * 2)
    const pos = this.safeSpot([rawPos[0] + Math.cos(a) * 1.3, rawPos[1], rawPos[2] + Math.sin(a) * 1.3], rawPos)
    const cls = BOT_CLASS_SPECS[spec.archetype]
    const kit = ROLE_LOADOUT[spec.archetype]
    const maxHp = Math.round((spec.hp ?? cls.maxHp) * diff.enemyHpMul)
    const armor = Math.round((spec.armor ?? cls.startArmor) * diff.enemyHpMul)
    const id = `syn-${this.mission.number}-${this.stageIndex}-${this.enemySpawnSerial++}`
    this.engine.addPlayer({
      id,
      name: spec.name,
      team: 'magenta',
      isBot: true,
      archetype: spec.archetype,
      rank: 'Syndicate',
      loadoutWeapons: spec.weapons ?? kit.weapons,
      abilityQ: spec.abilityQ ?? kit.abilityQ,
      abilityE: spec.abilityE ?? kit.abilityE,
      pos,
      yaw: 0,
      maxHp,
      startArmor: armor,
      maxArmor: armor,
      invulnSec: 0.4,
      noAutoRespawn: true,
    })
    const push = forcePush || spec.push === true
    this.bots.setOrders(id, { post: push ? this.objectivePos(this.currentStage) : rawPos, mode: push ? 'push' : 'hold' })
    this.activeEnemyIds.add(id)
    return id
  }

  /** Must be called once per 60 Hz physics tick immediately after `engine.step()`. */
  step(): void {
    if (this.outcome !== 'playing') return

    this.elapsedSec += DT
    this.stageTime += DT
    if (this.checkpointFlashSec > 0) this.checkpointFlashSec = Math.max(0, this.checkpointFlashSec - DT)

    if (this.activeComms) {
      this.activeComms.remainingSec -= DT
      if (this.activeComms.remainingSec <= 0) {
        this.activeComms = this.commsQueue.shift() ?? null
        if (this.activeComms) this.pendingAudioCues.push('comms')
      }
    }

    // Tagged-out enemies leave after their reaction plays.
    for (const id of [...this.activeEnemyIds]) {
      const p = this.engine.players.get(id)
      if (!p) {
        this.activeEnemyIds.delete(id)
        continue
      }
      if (p.vestState === 'disabled') {
        const t = (this.corpseTimers.get(id) ?? 0) + DT
        this.corpseTimers.set(id, t)
        if (t >= CORPSE_SEC) {
          this.engine.removePlayer(id)
          this.bots.setOrders(id, null)
          this.activeEnemyIds.delete(id)
          this.corpseTimers.delete(id)
        }
      }
    }

    // Lives on Heroic and Legendary.
    const lp = this.engine.players.get(this.localPlayerId)
    if (lp && lp.stats.tagged > this.lastPlayerDeaths) {
      const delta = lp.stats.tagged - this.lastPlayerDeaths
      this.lastPlayerDeaths = lp.stats.tagged
      if (this.livesRemaining !== null) {
        this.livesRemaining = Math.max(0, this.livesRemaining - delta)
        if (this.livesRemaining <= 0) {
          this.fail(`Fireteam depleted on ${CAMPAIGN_DIFFICULTIES[this.difficulty].label}`)
          return
        }
      }
    }

    const stage = this.currentStage
    const wp = resolveLandmark(this.engine.map, stage.waypoint)
    const liveEnemies = this.countLiveEnemies()
    let stageComplete = false

    if (stage.kind === 'reach' || stage.kind === 'extract') {
      if (lp && lp.vestState === 'active') {
        const dist = Math.hypot(lp.x - wp[0], lp.z - wp[2])
        this.stageProgress = Math.max(0, Math.min(1, 1 - dist / 45))
        if (dist <= stage.radius && Math.abs(lp.y - wp[1]) <= 3.6) stageComplete = true
      }
    } else if (stage.kind === 'clear') {
      this.stageEnemiesTotal = Math.max(this.stageEnemiesTotal, liveEnemies)
      this.stageProgress = Math.max(0, Math.min(1, 1 - liveEnemies / Math.max(1, this.stageEnemiesTotal)))
      if (liveEnemies === 0) stageComplete = true
    } else if (stage.kind === 'hold') {
      const holdTarget = stage.holdSec ?? 8.0
      if (lp && this.insideZone(lp, wp, stage.radius)) {
        this.stageHoldSec = Math.min(holdTarget, this.stageHoldSec + DT)
        lp.stats.objectiveScore += 14 * DT
      }
      this.stageProgress = Math.max(0, Math.min(1, this.stageHoldSec / holdTarget))
      this.maybeReinforce(stage, this.stageProgress >= 0.45)
      if (this.stageHoldSec >= holdTarget) stageComplete = true
    } else if (stage.kind === 'capture') {
      stageComplete = this.stepCapture(stage, lp)
    } else if (stage.kind === 'escort') {
      stageComplete = this.stepEscort(stage, lp)
    } else if (stage.kind === 'survive') {
      const total = stage.surviveSec ?? 45
      this.stageProgress = Math.max(0, Math.min(1, this.stageTime / total))
      if (lp && this.insideZone(lp, wp, stage.radius)) lp.stats.objectiveScore += 8 * DT
      if (this.stageTime >= total) stageComplete = true
    } else if (stage.kind === 'boss') {
      stageComplete = this.stepBoss(stage)
    }

    // Timed and progress waves.
    for (let i = 0; i < (stage.waves ?? []).length; i++) {
      if (this.wavesFired.has(i)) continue
      const w = stage.waves![i]
      const due = (w.atSec !== undefined && this.stageTime >= w.atSec) || (w.atProgress !== undefined && this.stageProgress >= w.atProgress)
      if (!due) continue
      this.wavesFired.add(i)
      for (const unit of this.withExtras(w.units)) this.spawnUnit(unit, false)
      if (w.comms) this.queueComms(w.comms)
      this.stageEnemiesTotal = Math.max(this.stageEnemiesTotal, this.countLiveEnemies())
    }

    // The defended objective loses integrity while raiders stand in its ring unopposed.
    if (this.integrityMax > 0 && !stageComplete) {
      const zone = this.objectivePos(stage)
      let raiders = 0
      for (const id of this.activeEnemyIds) {
        const e = this.engine.players.get(id)
        if (e && e.vestState === 'active' && this.insideZone(e, zone, stage.radius)) raiders++
      }
      if (raiders > 0) {
        let defenders = lp && this.insideZone(lp, zone, stage.radius) ? 2 : 0
        for (const aid of this.allyIds) {
          const a = this.engine.players.get(aid)
          if (a && this.insideZone(a, zone, stage.radius)) defenders++
        }
        const drain = Math.max(0, raiders * 6 - defenders * 4)
        this.integrity = Math.max(0, this.integrity - drain * DT)
        if (this.integrity <= 0) {
          this.fail('Objective lost')
          return
        }
      }
    }

    // Keep the squads pointed at the moving parts of the objective.
    this.updateDirective(stage, this.objectivePos(stage))

    if (stageComplete) {
      if (lp) lp.stats.objectiveScore += 60
      if (this.stageIndex + 1 < this.mission.stages.length) {
        this.pendingAudioCues.push('stage_clear')
        this.enterStage(this.stageIndex + 1, true)
      } else {
        this.outcome = 'victory'
        this.engine.finished = true
        this.engine.winner = 'cyan'
        this.pendingAudioCues.push('victory')
      }
    }

    this.syncHudState()
  }

  private fail(reason: string): void {
    this.outcome = 'defeat'
    this.failReason = reason
    this.engine.finished = true
    this.engine.winner = 'magenta'
    this.pendingAudioCues.push('defeat')
    this.syncHudState()
  }

  private insideZone(p: PlayerState, zone: Vec3, radius: number): boolean {
    return p.vestState === 'active' && Math.hypot(p.x - zone[0], p.z - zone[2]) <= radius && Math.abs(p.y - zone[1]) <= 3.4
  }

  private maybeReinforce(stage: StoryStageDef, due: boolean): void {
    if (this.stageReinforcementsSpawned || !due) return
    this.stageReinforcementsSpawned = true
    if (stage.midComms) this.queueComms(stage.midComms)
    for (const r of this.withExtras(stage.reinforcements ?? [])) this.spawnUnit(r, true)
  }

  /** Legendary adds copies of a group's first fighters (never extra snipers or medics). */
  private withExtras(units: StoryEnemySpec[]): StoryEnemySpec[] {
    const extra = CAMPAIGN_DIFFICULTIES[this.difficulty].extraPerWave
    if (extra <= 0 || units.length === 0) return units
    const pool = units.filter((u) => u.archetype !== 'mirror_sniper' && u.archetype !== 'medic')
    const out = [...units]
    for (let i = 0; i < extra && pool.length > 0; i++) {
      const src = pool[i % pool.length]
      out.push({ ...src, name: `${src.name}+`, push: true })
    }
    return out
  }

  private stepCapture(stage: StoryStageDef, lp: PlayerState | undefined): boolean {
    let done = 0
    for (const pt of this.points) {
      if (pt.done) {
        done++
        continue
      }
      pt.contested = false
      if (!lp || !this.insideZone(lp, pt.pos, pt.radius)) continue
      for (const id of this.activeEnemyIds) {
        const e = this.engine.players.get(id)
        if (e && this.insideZone(e, pt.pos, pt.radius)) {
          pt.contested = true
          break
        }
      }
      if (pt.contested) continue
      pt.held = Math.min(pt.need, pt.held + DT)
      lp.stats.objectiveScore += 10 * DT
      if (pt.held >= pt.need) {
        pt.done = true
        done++
        this.pendingAudioCues.push('checkpoint')
      }
    }
    const n = Math.max(1, this.points.length)
    let partial = 0
    for (const pt of this.points) if (!pt.done) partial = Math.max(partial, pt.held / pt.need)
    this.stageProgress = Math.min(1, (done + partial * 0.99) / n)
    this.maybeReinforce(stage, done >= Math.ceil(n / 2) && done < n)
    return done >= this.points.length && this.points.length > 0
  }

  private stepEscort(stage: StoryStageDef, lp: PlayerState | undefined): boolean {
    const es = this.escort
    if (!es) return true
    const near = lp && lp.vestState === 'active' && Math.hypot(lp.x - es.pos[0], lp.z - es.pos[2]) <= stage.radius && Math.abs(lp.y - (es.pos[1] - es.hover)) < 4
    es.contested = false
    for (const id of this.activeEnemyIds) {
      const e = this.engine.players.get(id)
      if (e && e.vestState === 'active' && Math.hypot(e.x - es.pos[0], e.z - es.pos[2]) < 6 && Math.abs(e.y - (es.pos[1] - es.hover)) < 4) {
        es.contested = true
        break
      }
    }
    es.moving = Boolean(near) && !es.contested
    if (es.moving) {
      es.travelled = Math.min(es.total, es.travelled + (stage.escortSpeed ?? 2.4) * DT)
      if (lp) lp.stats.objectiveScore += 6 * DT
    }
    // Position along the route.
    let d = es.travelled
    let i = 0
    while (i < es.segLen.length && d > es.segLen[i]) {
      d -= es.segLen[i]
      i++
    }
    if (i >= es.segLen.length) {
      const last = es.route[es.route.length - 1]
      es.pos = [last[0], last[1] + es.hover, last[2]]
    } else {
      const t = es.segLen[i] > 0 ? d / es.segLen[i] : 1
      const a = es.route[i]
      const b = es.route[i + 1]
      es.pos = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + es.hover, a[2] + (b[2] - a[2]) * t]
    }
    this.stageProgress = es.travelled / es.total
    return es.travelled >= es.total - 0.01
  }

  private stepBoss(stage: StoryStageDef): boolean {
    const boss = this.bossId ? this.engine.players.get(this.bossId) : null
    const spec = stage.boss
    if (boss && boss.vestState === 'active' && spec) {
      const totalPool = boss.maxVestEnergy + boss.maxArmor
      const frac = (boss.vestEnergy + boss.armor) / Math.max(1, totalPool)
      const next = spec.phases[this.bossPhaseIdx]
      if (next && frac <= next.atPct) {
        this.bossPhaseIdx++
        boss.bossPhase = Math.min(3, this.bossPhaseIdx + 1) as 1 | 2 | 3
        if (next.shieldSurge) boss.armor = Math.min(boss.maxArmor, boss.armor + Math.round(boss.maxArmor * next.shieldSurge))
        if (next.overdriveSec) {
          boss.overdriveTimer = next.overdriveSec
          boss.overdrive = 100
        }
        if (next.hazards !== undefined) this.engine.setHazardsOn(next.hazards)
        if (next.moveTo) this.bots.setOrders(boss.id, { post: resolveLandmark(this.engine.map, next.moveTo), mode: 'hold' })
        for (const unit of next.spawn ?? []) {
          const id = this.spawnUnit(unit, false)
          if (next.guarded) this.bossGuards.add(id)
        }
        if (next.comms) this.queueComms(next.comms)
        this.pendingAudioCues.push('boss')
      }
      // Warden shield: untouchable while its guards stand.
      for (const gid of [...this.bossGuards]) {
        const g = this.engine.players.get(gid)
        if (!g || g.vestState !== 'active') this.bossGuards.delete(gid)
      }
      if (this.bossGuards.size > 0) boss.invulnTimer = Math.max(boss.invulnTimer, 0.25)
      this.stageProgress = Math.max(0, Math.min(1, 1 - frac))
      return false
    }
    if (!this.bossDefeatCommsQueued && spec?.defeatComms) {
      this.bossDefeatCommsQueued = true
      this.queueComms(spec.defeatComms)
    }
    this.stageProgress = 1
    // The boss's guard breaks and runs when the boss falls.
    for (const eid of [...this.activeEnemyIds]) {
      const ep = this.engine.players.get(eid)
      if (ep && ep.id !== this.bossId && ep.vestState === 'active') {
        ep.vestState = 'disabled'
        ep.disabledTimer = 0.6
      }
    }
    return true
  }

  private countLiveEnemies(): number {
    let n = 0
    for (const id of this.activeEnemyIds) {
      const p = this.engine.players.get(id)
      if (p && p.vestState === 'active') n++
    }
    return n
  }

  private buildBossHud(): StoryBossState | null {
    if (!this.bossId) return null
    const boss = this.engine.players.get(this.bossId)
    if (!boss || boss.vestState !== 'active') return null
    return {
      id: boss.id,
      name: boss.name,
      title: boss.bossTitle ?? 'Syndicate Boss',
      hp: Math.max(0, Math.round(boss.vestEnergy)),
      maxHp: Math.max(1, Math.round(boss.maxVestEnergy)),
      shield: Math.max(0, Math.round(boss.armor)),
      maxShield: Math.max(0, Math.round(boss.maxArmor)),
      phase: boss.bossPhase ?? 1,
      phaseCount: (this.currentStage.boss?.phases.length ?? 0) + 1,
      pos: [boss.x, boss.y, boss.z],
      guarded: this.bossGuards.size > 0,
    }
  }

  private syncHudState(): void {
    const stage = this.currentStage
    const bossHud = this.buildBossHud()
    const liveEnemies = this.countLiveEnemies()
    const lp = this.engine.players.get(this.localPlayerId)

    let waypoint: Vec3 | null = resolveLandmark(this.engine.map, stage.waypoint)
    let waypointLabel = stage.waypointLabel
    let waypointRadius = stage.radius
    let waypointColor: 'cyan' | 'gold' | 'crimson' =
      stage.kind === 'hold' || stage.kind === 'capture' || stage.kind === 'survive' || stage.kind === 'escort'
        ? 'gold'
        : stage.kind === 'boss' || stage.kind === 'clear'
          ? 'crimson'
          : 'cyan'
    let markers: StoryMarker[] | undefined

    if (stage.kind === 'boss' && bossHud) {
      waypoint = bossHud.pos
      waypointLabel = bossHud.name
      if (this.bossGuards.size > 0) {
        // Shield is up: point at the nearest guard and mark them all.
        markers = []
        let bestD = Infinity
        for (const gid of this.bossGuards) {
          const g = this.engine.players.get(gid)
          if (!g || g.vestState !== 'active') continue
          markers.push({ id: gid, pos: [g.x, g.y, g.z], label: g.name.toUpperCase(), radius: 1.2, state: 'active', progress: 0 })
          const d = lp ? Math.hypot(g.x - lp.x, g.z - lp.z) : 0
          if (d < bestD) {
            bestD = d
            waypoint = [g.x, g.y, g.z]
            waypointLabel = `GUARD · ${g.name.toUpperCase()}`
          }
        }
      }
    } else if (stage.kind === 'clear' && liveEnemies > 0) {
      // Point at the nearest live hostile.
      let nearest: PlayerState | null = null
      let bestD = Infinity
      for (const id of this.activeEnemyIds) {
        const ep = this.engine.players.get(id)
        if (!ep || ep.vestState !== 'active') continue
        const d = lp ? Math.hypot(ep.x - lp.x, ep.z - lp.z) : 0
        if (d < bestD) {
          bestD = d
          nearest = ep
        }
      }
      if (nearest) {
        waypoint = [nearest.x, nearest.y, nearest.z]
        waypointLabel = `HOSTILE (${liveEnemies})`
      }
    } else if (stage.kind === 'capture' && this.points.length) {
      const target = this.objectivePos(stage)
      const active = this.points.find((pt) => !pt.done && pt.pos === target)
      waypoint = target
      waypointLabel = active ? active.label : stage.waypointLabel
      waypointRadius = active?.radius ?? stage.radius
      markers = this.points.map((pt) => ({
        id: pt.id,
        pos: [...pt.pos] as Vec3,
        label: pt.label,
        radius: pt.radius,
        state: pt.done ? 'done' : pt === active ? 'active' : 'open',
        progress: pt.held / pt.need,
      }))
    } else if (stage.kind === 'escort' && this.escort) {
      waypoint = [this.escort.pos[0], this.escort.pos[1] - this.escort.hover, this.escort.pos[2]]
    }

    let progressText = ''
    if (stage.kind === 'reach' || stage.kind === 'extract') {
      const dist = lp && waypoint ? Math.round(Math.hypot(lp.x - waypoint[0], lp.z - waypoint[2])) : 0
      progressText = `${dist}m away`
    } else if (stage.kind === 'clear') {
      progressText = `${liveEnemies} ${liveEnemies === 1 ? 'hostile' : 'hostiles'} left`
    } else if (stage.kind === 'hold') {
      progressText = `${Math.round(this.stageProgress * 100)}% uploaded`
    } else if (stage.kind === 'capture') {
      const done = this.points.filter((p) => p.done).length
      const contested = this.points.some((p) => p.contested)
      progressText = `${done} / ${this.points.length} captured${contested ? ' · contested' : ''}`
    } else if (stage.kind === 'escort' && this.escort) {
      const es = this.escort
      progressText = `${Math.round(this.stageProgress * 100)}% · ${es.moving ? 'moving' : es.contested ? 'contested' : 'stay close'}`
    } else if (stage.kind === 'survive') {
      progressText = `${Math.max(0, Math.ceil((stage.surviveSec ?? 45) - this.stageTime))}s left`
    } else if (stage.kind === 'boss') {
      progressText = bossHud
        ? this.bossGuards.size > 0
          ? `Shielded · tag the ${this.bossGuards.size} guard${this.bossGuards.size === 1 ? '' : 's'}`
          : `Phase ${bossHud.phase}/${bossHud.phaseCount} · ${Math.round((1 - this.stageProgress) * 100)}%`
        : 'Neutralized'
    }

    let alliesAlive = 0
    for (const aid of this.allyIds) {
      const a = this.engine.players.get(aid)
      if (a && a.vestState === 'active') alliesAlive++
    }

    const waves = stage.waves ?? []
    const hud: StoryHudState = {
      missionId: this.mission.id,
      missionNumber: this.mission.number,
      missionTitle: this.mission.title,
      chapterTitle: this.mission.chapter,
      difficulty: this.difficulty,
      stageIndex: this.stageIndex,
      totalStages: this.mission.stages.length,
      stageKind: stage.kind,
      stageLabel: stage.label,
      stageDetail: stage.detail,
      progress: this.stageProgress,
      progressText,
      waypoint,
      waypointLabel,
      waypointRadius,
      waypointColor,
      checkpointIndex: this.checkpointIndex,
      checkpointFlashSec: this.checkpointFlashSec,
      elapsedSec: this.elapsedSec,
      parTimeSec: this.mission.parTimeSec,
      livesRemaining: this.livesRemaining,
      maxLives: this.maxLives,
      enemiesRemaining: liveEnemies,
      alliesAlive,
      alliesTotal: this.allyIds.length,
      boss: bossHud,
      comms: this.activeComms ? { ...this.activeComms } : null,
      outcome: this.outcome,
      failReason: this.failReason,
      markers,
      escort: this.escort
        ? { pos: [...this.escort.pos] as Vec3, progress: this.stageProgress, moving: this.escort.moving, contested: this.escort.contested }
        : null,
      integrity: this.integrityMax > 0 ? { value: Math.round(this.integrity), max: this.integrityMax, label: stage.waypointLabel } : null,
      timerSec: stage.kind === 'survive' ? Math.max(0, (stage.surviveSec ?? 45) - this.stageTime) : null,
      wave: waves.length ? { index: this.wavesFired.size, total: waves.length } : null,
    }
    this.engine.storyHud = hud
  }
}
