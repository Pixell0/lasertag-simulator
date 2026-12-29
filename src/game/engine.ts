import { ARENA_MAPS, type ArenaMapDef } from './maps'
import {
  ArenaPhysics,
  GRAVITY,
  lookDir,
  normalize3,
  reflect3,
  STANCE_DIMS,
} from './physics'
import { ABILITIES, DEFAULT_LOADOUTS, WEAPONS } from './weapons'
import {
  BOT_CLASS_SPECS,
  type AbilityId,
  type AegisBarrier,
  type BeamEvent,
  type BotArchetype,
  type ChatMessage,
  type DiskBolt,
  type DomZoneState,
  type FlagState,
  type ArenaId,
  type GameMode,
  type HazardState,
  type HealBeam,
  type KillFeedItem,
  type KothState,
  type MatchEvent,
  type MatchSnapshot,
  type PickupState,
  type PlayerInput,
  type PlayerState,
  type SniperLaserTelegraph,
  type Stance,
  type StoryHudState,
  type Team,
  type Vec3,
  type WeaponId,
} from './types'

export const DT = 1 / 60
export const VEST_DISABLED_SEC = 3.0
export const RESPAWN_INVULN_SEC = 3.5
export const BASE_WALK_SPEED = 6.8
export const SPRINT_MULTIPLIER = 1.62
export const JUMP_VELOCITY = 8.1
export const COYOTE_SEC = 0.16
export const JUMP_BUFFER_SEC = 0.15
export const KOTH_ROTATE_SEC = 35
export const FLAG_RETURN_SEC = 14
export const HUMAN_MAX_HP = 200
export const STARTING_ARMOR = 0
export const MAX_ARMOR = 0

export interface MatchConfig {
  mapId: ArenaId
  mode: GameMode
  scoreLimit?: number
  timeLimitSec?: number
  seed?: number
  storyMode?: boolean
  botDamageScale?: number
}

export function defaultScoreLimit(mode: GameMode): number {
  switch (mode) {
    case 'tdm':
      return 30
    case 'ctf':
      return 3
    case 'koth':
      return 100
    case 'dom':
      return 120
  }
}

export function defaultTimeLimit(mode: GameMode): number {
  switch (mode) {
    case 'tdm':
      return 180
    case 'ctf':
      return 210
    case 'koth':
      return 180
    case 'dom':
      return 180
  }
}

export function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STREAK_LABELS: Record<number, string> = {
  2: 'DOUBLE TAG',
  3: 'TRIPLE TAG',
  4: 'PULSE SPREE',
  5: 'NEON OVERDRIVE',
  7: 'UNSTOPPABLE',
}

export class MatchEngine {
  readonly map: ArenaMapDef
  readonly mode: GameMode
  readonly physics: ArenaPhysics
  readonly scoreLimit: number
  readonly timeLimitSec: number
  readonly rng: () => number
  readonly storyMode: boolean
  botDamageScale: number
  /** Human health regeneration (campaign difficulty slows it on Heroic and Legendary). */
  humanRegenDelaySec = 2.5
  humanRegenPerSec = 44
  checkpointSpawn: { pos: Vec3; yaw: number } | null = null
  storyHud: StoryHudState | null = null

  tick = 0
  timeSec = 0
  timeRemaining: number
  scoreCyan = 0
  scoreMagenta = 0
  finished = false
  winner: Team | 'draw' | null = null
  shieldAngle = 0

  players = new Map<string, PlayerState>()
  pickups: PickupState[] = []
  barriers = new Map<number, AegisBarrier>()
  sniperLasers: SniperLaserTelegraph[] = []
  /** Medic tethers this tick (written by the bot director). */
  healBeams: HealBeam[] = []
  /** Sweeping arena lasers: current angle and whether each is switched on. */
  hazards: HazardState[] = []
  bolts = new Map<number, DiskBolt>()
  flags: Record<Team, FlagState>
  koth: KothState
  domZones: DomZoneState[]
  killFeed: KillFeedItem[] = []
  events: MatchEvent[] = []

  private nextBeamId = 1
  private nextEntityId = 1
  private nextKillId = 1
  private spawnCounters: Record<Team, number> = { cyan: 0, magenta: 0 }
  private recentAssists = new Map<string, Map<string, number>>()

  constructor(config: MatchConfig) {
    this.map = ARENA_MAPS[config.mapId]
    this.mode = config.mode
    this.scoreLimit = config.scoreLimit ?? defaultScoreLimit(config.mode)
    this.timeLimitSec = config.timeLimitSec ?? defaultTimeLimit(config.mode)
    this.timeRemaining = this.timeLimitSec
    this.storyMode = config.storyMode ?? false
    this.botDamageScale = config.botDamageScale ?? 1.0
    this.rng = createRng(config.seed ?? 0x51a7f3)
    this.physics = new ArenaPhysics(this.map)

    this.pickups = this.map.pickups.map((p) => ({
      id: p.id,
      kind: p.kind,
      label: p.label,
      x: p.pos[0],
      y: p.pos[1],
      z: p.pos[2],
      weaponId: p.weaponId,
      active: true,
      respawnTimer: 0,
      respawnSec: p.respawnSec,
    }))

    this.flags = {
      cyan: {
        team: 'cyan',
        status: 'home',
        x: this.map.flagBases.cyan[0],
        y: this.map.flagBases.cyan[1],
        z: this.map.flagBases.cyan[2],
        carrierId: null,
        dropTimer: 0,
      },
      magenta: {
        team: 'magenta',
        status: 'home',
        x: this.map.flagBases.magenta[0],
        y: this.map.flagBases.magenta[1],
        z: this.map.flagBases.magenta[2],
        carrierId: null,
        dropTimer: 0,
      },
    }

    const firstKoth = this.map.kothZones[0]
    this.koth = {
      activeIndex: 0,
      nextIndex: this.map.kothZones.length > 1 ? 1 : 0,
      zoneId: firstKoth.id,
      label: firstKoth.label,
      x: firstKoth.pos[0],
      y: firstKoth.pos[1],
      z: firstKoth.pos[2],
      radius: firstKoth.radius,
      timeRemaining: KOTH_ROTATE_SEC,
      controller: null,
      contested: false,
    }

    this.hazards = (this.map.hazards ?? []).map((h) => ({ angle: h.phase, on: !h.startOff }))

    this.domZones = this.map.domZones.map((z) => ({
      id: z.id,
      label: z.label,
      x: z.pos[0],
      y: z.pos[1],
      z: z.pos[2],
      radius: z.radius,
      owner: null,
      capturingTeam: null,
      progress: 0,
      contested: false,
    }))
  }

  addPlayer(opts: {
    id: string
    name: string
    team: Team
    isBot: boolean
    archetype?: BotArchetype
    rank?: string
    pingMs?: number
    loadoutWeapons?: [WeaponId, WeaponId, WeaponId]
    abilityQ?: AbilityId
    abilityE?: AbilityId
    vestColorHex?: number
    blasterSkin?: string
    pos?: Vec3
    yaw?: number
    maxHp?: number
    startArmor?: number
    maxArmor?: number
    invulnSec?: number
    noAutoRespawn?: boolean
    isBoss?: boolean
    bossTitle?: string
    bossShieldRegenDelay?: number
    squadTag?: string
  }): PlayerState {
    const sp = opts.pos ? { pos: opts.pos, yaw: opts.yaw ?? 0 } : this.pickSpawn(opts.team)
    const loadoutWeapons: [WeaponId, WeaponId, WeaponId] = opts.loadoutWeapons ?? [
      DEFAULT_LOADOUTS[0].weapon,
      DEFAULT_LOADOUTS[1].weapon,
      DEFAULT_LOADOUTS[2].weapon,
    ]
    const starterWeapon = loadoutWeapons[0]
    const wdef = WEAPONS[starterWeapon]
    const botSpec = opts.isBot ? BOT_CLASS_SPECS[opts.archetype ?? 'entry'] : null
    const maxHp = opts.maxHp ?? (botSpec ? botSpec.maxHp : HUMAN_MAX_HP)
    const startArmor = opts.startArmor ?? (botSpec ? botSpec.startArmor : STARTING_ARMOR)
    const maxArmor = opts.maxArmor ?? Math.max(startArmor, botSpec ? botSpec.maxArmor : MAX_ARMOR)

    const player: PlayerState = {
      id: opts.id,
      name: opts.name,
      team: opts.team,
      isBot: opts.isBot,
      archetype: opts.archetype,
      rank: opts.rank ?? 'Gold II',
      pingMs: opts.pingMs ?? (opts.isBot ? 18 + Math.floor(this.rng() * 34) : 14),
      x: sp.pos[0],
      y: sp.pos[1],
      z: sp.pos[2],
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: sp.yaw,
      pitch: 0,
      stance: 'stand',
      grounded: true,
      coyoteTimer: COYOTE_SEC,
      jumpBufferTimer: 0,
      sprinting: false,
      slidingTimer: 0,
      slideCooldown: 0,
      dashTimer: 0,
      dashDir: [0, 0, -1],
      empSlowTimer: 0,
      armor: startArmor,
      maxArmor,
      vestEnergy: maxHp,
      maxVestEnergy: maxHp,
      vestState: 'active',
      disabledTimer: 0,
      invulnTimer: opts.invulnSec ?? RESPAWN_INVULN_SEC,
      lastHitTime: -10,
      lastHitBy: null,
      lastHitFrom: null,
      weapon: starterWeapon,
      loadoutSlot: 0,
      loadoutWeapons,
      pickupWeapon: null,
      pickupAmmo: 0,
      abilityQ: opts.abilityQ ?? 'phase-dash',
      abilityE: opts.abilityE ?? 'med-stim',
      ammo: wdef.magSize,
      reloadTimer: 0,
      fireCooldown: 0,
      burstRemaining: 0,
      burstTimer: 0,
      ads: false,
      cooldownQ: 0,
      cooldownE: 0,
      radarActiveTimer: 0,
      overdrive: 0,
      overdriveTimer: 0,
      vestColorHex: opts.vestColorHex ?? (opts.team === 'cyan' ? 0x00f5ff : 0xff2846),
      blasterSkin: opts.blasterSkin ?? 'carbon-obsidian',
      carryingFlag: null,
      noAutoRespawn: opts.noAutoRespawn,
      isBoss: opts.isBoss,
      bossTitle: opts.bossTitle,
      bossPhase: opts.isBoss ? 1 : undefined,
      bossShieldRegenDelay: opts.bossShieldRegenDelay,
      squadTag: opts.squadTag,
      stats: {
        tags: 0,
        tagged: 0,
        assists: 0,
        bankshots: 0,
        objectiveScore: 0,
        pickupsCollected: 0,
        shotsFired: 0,
        shotsHit: 0,
        damageDealt: 0,
        streak: 0,
        bestStreak: 0,
        survivalSec: 0,
        stuckRecoveries: 0,
      },
    }

    const baseMul = botSpec ? Math.max(1.12, Math.min(1.32, botSpec.scaleX * 1.12)) : 1.0
    const radiusMul = opts.isBoss ? 1.44 : baseMul
    this.players.set(player.id, player)
    this.physics.addPlayer(player.id, player.team, player.x, player.y, player.z, 'stand', radiusMul)
    return player
  }

  removePlayer(id: string): void {
    const p = this.players.get(id)
    if (!p) return
    if (p.carryingFlag) this.dropFlag(p)
    this.physics.removePlayer(id)
    this.players.delete(id)
    this.recentAssists.delete(id)
  }

  private pickSpawn(team: Team): { pos: Vec3; yaw: number } {
    const list = this.map.spawns[team]
    let best = list[this.spawnCounters[team] % list.length]
    this.spawnCounters[team]++
    let bestScore = -1
    for (const sp of list) {
      let nearestEnemy = 999
      for (const other of this.players.values()) {
        if (other.team === team || other.vestState === 'disabled') continue
        const d = Math.hypot(other.x - sp.pos[0], other.z - sp.pos[2])
        if (d < nearestEnemy) nearestEnemy = d
      }
      const jitter = this.rng() * 1.4
      if (nearestEnemy + jitter > bestScore) {
        bestScore = nearestEnemy + jitter
        best = sp
      }
    }
    return best
  }

  drainEvents(): MatchEvent[] {
    const out = this.events
    this.events = []
    return out
  }

  pushChat(msg: ChatMessage): void {
    this.events.push({ type: 'chat', msg })
  }

  step(inputs: Map<string, PlayerInput>): void {
    if (this.finished) return

    this.tick++
    this.timeSec += DT
    this.timeRemaining = Math.max(0, this.timeRemaining - DT)

    if (this.map.rotatingShields) {
      this.shieldAngle = (this.shieldAngle + this.map.rotatingShields.angularSpeed * DT) % (Math.PI * 2)
      this.physics.updateRotatingShields(this.shieldAngle)
    }

    for (const p of this.players.values()) {
      const inp = inputs.get(p.id)
      this.stepPlayer(p, inp)
    }

    this.stepPickups()
    this.stepBolts()
    this.stepBarriers()
    this.stepHazards()

    this.physics.step()
    if (!this.storyMode) {
      this.stepObjectives()

      if (this.scoreCyan >= this.scoreLimit) {
        this.finished = true
        this.winner = 'cyan'
      } else if (this.scoreMagenta >= this.scoreLimit) {
        this.finished = true
        this.winner = 'magenta'
      } else if (this.timeRemaining <= 0) {
        this.finished = true
        this.winner =
          this.scoreCyan > this.scoreMagenta
            ? 'cyan'
            : this.scoreMagenta > this.scoreCyan
              ? 'magenta'
              : 'draw'
      }
    }
  }

  private stepPlayer(p: PlayerState, inp?: PlayerInput): void {
    p.fireCooldown = Math.max(0, p.fireCooldown - DT)
    p.cooldownQ = Math.max(0, p.cooldownQ - DT)
    p.cooldownE = Math.max(0, p.cooldownE - DT)
    p.invulnTimer = Math.max(0, p.invulnTimer - DT)
    p.empSlowTimer = Math.max(0, p.empSlowTimer - DT)
    p.slideCooldown = Math.max(0, p.slideCooldown - DT)
    p.radarActiveTimer = Math.max(0, p.radarActiveTimer - DT)
    if (p.overdriveTimer > 0) {
      p.overdriveTimer = Math.max(0, p.overdriveTimer - DT)
      p.overdrive = (p.overdriveTimer / 8.0) * 100
    }

    if (p.vestState === 'disabled') {
      p.disabledTimer = Math.max(0, p.disabledTimer - DT)
      p.ads = false
      p.burstRemaining = 0
      if (p.disabledTimer <= 0 && !p.noAutoRespawn) {
        this.respawnPlayer(p)
      }
      return
    }

    p.stats.survivalSec += DT

    // Clean, responsive out-of-combat Health regeneration (and Halo-style Boss Energy Shield recharge!)
    if (p.isBoss) {
      const shieldDelay = p.bossShieldRegenDelay ?? 5.5
      if (p.maxArmor > 0 && p.armor < p.maxArmor && this.timeSec - p.lastHitTime >= shieldDelay) {
        p.armor = Math.min(p.maxArmor, p.armor + 22 * DT)
      }
    } else if (!p.noAutoRespawn) {
      const regenDelay = p.isBot ? 4.4 : this.humanRegenDelaySec
      const regenRate = p.isBot ? 18 : this.humanRegenPerSec
      if (this.timeSec - p.lastHitTime >= regenDelay && p.vestEnergy < p.maxVestEnergy) {
        p.vestEnergy = Math.min(p.maxVestEnergy, p.vestEnergy + regenRate * DT)
      }
    }

    if (!inp) {
      p.vy = Math.max(-28, p.vy - GRAVITY * DT)
      const res = this.physics.movePlayer(p.id, 0, p.vy * DT, 0)
      p.x = res.x
      p.y = res.y
      p.z = res.z
      p.grounded = res.grounded
      if (res.grounded && p.vy < 0) p.vy = 0
      return
    }

    p.yaw = inp.yaw
    p.pitch = Math.max(-1.42, Math.min(1.42, inp.pitch))

    // Loadout slot switch (`1`, `2`, `3`, plus `4` for active map pickup power weapon!)
    if (inp.loadoutSlot !== p.loadoutSlot) {
      if (inp.loadoutSlot === 3 && p.pickupWeapon) {
        p.loadoutSlot = 3
        p.weapon = p.pickupWeapon
        p.ammo = p.pickupAmmo
        p.reloadTimer = 0
        p.burstRemaining = 0
        p.fireCooldown = Math.max(p.fireCooldown, 0.2)
      } else if (inp.loadoutSlot === 0 || inp.loadoutSlot === 1 || inp.loadoutSlot === 2) {
        const nextWeapon = p.loadoutWeapons[inp.loadoutSlot] ?? p.loadoutWeapons[0]
        p.loadoutSlot = inp.loadoutSlot
        if (nextWeapon !== p.weapon) {
          p.weapon = nextWeapon
          p.ammo = WEAPONS[nextWeapon].magSize
          p.reloadTimer = 0
          p.burstRemaining = 0
          p.fireCooldown = Math.max(p.fireCooldown, 0.2)
        }
      }
    }

    const wdef = WEAPONS[p.weapon]
    p.ads = inp.ads && p.reloadTimer <= 0 && p.dashTimer <= 0

    // Stance transition (Stand / Crouch / Prone) with real Rapier3D headroom check!
    let desiredStance: Stance = inp.stance ?? 'stand'
    if (inp.jump && desiredStance !== 'stand') desiredStance = 'stand'
    if (inp.sprint && inp.forward > 0.35 && desiredStance !== 'stand' && p.slidingTimer <= 0) desiredStance = 'stand'
    if (p.slidingTimer > 0) desiredStance = 'crouch'
    p.stance = this.physics.setPlayerStance(p.id, desiredStance)

    // Reload handling
    if (p.reloadTimer > 0) {
      p.reloadTimer -= DT
      if (p.reloadTimer <= 0) {
        p.reloadTimer = 0
        if (p.loadoutSlot === 3 && p.pickupWeapon) {
          p.ammo = Math.min(wdef.magSize, p.pickupAmmo)
        } else {
          p.ammo = wdef.magSize
        }
      }
    } else if (inp.reload && p.ammo < wdef.magSize && p.loadoutSlot < 3) {
      p.reloadTimer = wdef.reloadSec
      p.burstRemaining = 0
    }

    // Active Tactical Abilities (Q & E)
    if (inp.useQ && p.cooldownQ <= 0) {
      this.activateAbility(p, p.abilityQ, inp)
      p.cooldownQ = ABILITIES[p.abilityQ].cooldownSec
    }
    if (inp.useE && p.cooldownE <= 0) {
      this.activateAbility(p, p.abilityE, inp)
      p.cooldownE = ABILITIES[p.abilityE].cooldownSec
    }

    // Movement vector in XZ
    const fwdX = -Math.sin(p.yaw)
    const fwdZ = -Math.cos(p.yaw)
    const rightX = Math.cos(p.yaw)
    const rightZ = -Math.sin(p.yaw)

    let moveX = fwdX * inp.forward + rightX * inp.strafe
    let moveZ = fwdZ * inp.forward + rightZ * inp.strafe
    const mag = Math.hypot(moveX, moveZ)
    if (mag > 1e-4) {
      moveX /= mag
      moveZ /= mag
    }

    p.sprinting = inp.sprint && (inp.forward > 0.1 || Math.abs(inp.strafe) > 0.45) && !p.ads && p.stance === 'stand'

    // Power Slide: pressing slide/crouch while sprinting on ground bursts smoothly into crouch!
    if (inp.slide && p.sprinting && p.grounded && p.slideCooldown <= 0 && p.slidingTimer <= 0) {
      p.slidingTimer = 0.42
      p.slideCooldown = 1.65
      p.stance = this.physics.setPlayerStance(p.id, 'crouch')
      p.vx = moveX * BASE_WALK_SPEED * 1.62
      p.vz = moveZ * BASE_WALK_SPEED * 1.62
    }

    let speed = BASE_WALK_SPEED * wdef.moveSpeedMul
    if (p.isBot) {
      speed *= BOT_CLASS_SPECS[p.archetype ?? 'entry'].speedMul
    }
    if (p.stance === 'crouch') speed *= 0.62
    else if (p.stance === 'prone') speed *= 0.36
    else if (p.sprinting) speed *= SPRINT_MULTIPLIER
    if (p.ads) speed *= 0.72
    if (p.empSlowTimer > 0) speed *= 0.68
    if (p.overdriveTimer > 0) speed *= 1.12
    if (p.carryingFlag) speed *= 0.94

    if (p.dashTimer > 0) {
      p.dashTimer = Math.max(0, p.dashTimer - DT)
      p.vx = p.dashDir[0] * 17.5
      p.vz = p.dashDir[2] * 17.5
    } else if (p.slidingTimer > 0) {
      p.slidingTimer = Math.max(0, p.slidingTimer - DT)
      const drag = Math.exp(-3.0 * DT)
      p.vx *= drag
      p.vz *= drag
    } else if (p.padFlight && !p.grounded) {
      // Campaign pads aim at a landing spot: keep the launch velocity until touchdown.
    } else {
      const accel = p.grounded ? 18.5 : 7.5
      const blend = Math.min(1, accel * DT)
      p.vx += (moveX * speed - p.vx) * blend
      p.vz += (moveZ * speed - p.vz) * blend
    }

    // Coyote time & jump buffering
    if (p.grounded) p.coyoteTimer = COYOTE_SEC
    else p.coyoteTimer = Math.max(0, p.coyoteTimer - DT)

    if (inp.jump) p.jumpBufferTimer = JUMP_BUFFER_SEC
    else p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - DT)

    if (p.jumpBufferTimer > 0 && p.coyoteTimer > 0 && p.stance === 'stand') {
      p.vy = JUMP_VELOCITY
      p.grounded = false
      p.coyoteTimer = 0
      p.jumpBufferTimer = 0
      p.slidingTimer = 0
    }

    p.vy = Math.max(-28, p.vy - GRAVITY * DT)

    const prevY = p.y
    const moved = this.physics.movePlayer(p.id, p.vx * DT, p.vy * DT, p.vz * DT)
    p.x = moved.x
    p.y = moved.y
    p.z = moved.z
    p.grounded = moved.grounded
    if (moved.grounded && p.vy <= 0) p.padFlight = false
    if (moved.grounded && p.vy < 0) p.vy = 0
    // Kill upward velocity immediately on ceiling/overhang bump so players never push into roofs
    if (p.vy > 0.5 && moved.y - prevY < p.vy * DT * 0.45) {
      p.vy = 0
    }

    const maxSafeY = Math.min(11.6, this.map.bounds.maxY) - STANCE_DIMS[p.stance].height - 0.15
    if (p.y > maxSafeY) {
      p.y = maxSafeY
      if (p.vy > 0) p.vy = 0
      this.physics.teleportPlayer(p.id, p.x, p.y, p.z)
    }

    if (p.y < this.map.bounds.minY - 2) {
      const sp = this.pickSpawn(p.team)
      p.x = sp.pos[0]
      p.y = sp.pos[1]
      p.z = sp.pos[2]
      p.vx = p.vy = p.vz = 0
      this.physics.teleportPlayer(p.id, p.x, p.y, p.z)
    }

    // Neon Jump Pads
    for (const jp of this.map.jumpPads) {
      const dx = p.x - jp.x
      const dz = p.z - jp.z
      const dy = Math.abs(p.y - jp.y)
      if (dy < 1.2 && dx * dx + dz * dz <= jp.radius * jp.radius && p.vy < jp.impulse[1] * 0.65) {
        p.vx = jp.impulse[0]
        p.vy = jp.impulse[1]
        p.vz = jp.impulse[2]
        p.grounded = false
        p.coyoteTimer = 0
        p.padFlight = jp.ballistic === true
        p.stance = this.physics.setPlayerStance(p.id, 'stand')
        this.events.push({ type: 'jumppad', playerId: p.id, pos: [jp.x, jp.y, jp.z] })
        break
      }
    }

    // Firing & Burst Queue
    if (p.burstRemaining > 0) {
      p.burstTimer -= DT
      if (p.burstTimer <= 0) {
        p.burstRemaining--
        p.burstTimer = wdef.burstIntervalSec
        if (p.ammo > 0) {
          this.fireShot(p, wdef)
        } else {
          p.burstRemaining = 0
        }
      }
    } else if (inp.fire && p.fireCooldown <= 0 && p.reloadTimer <= 0) {
      if (p.ammo <= 0) {
        if (p.loadoutSlot === 3) {
          // Pickup power weapon depleted -> revert smoothly to slot 0!
          p.pickupWeapon = null
          p.pickupAmmo = 0
          p.loadoutSlot = 0
          p.weapon = p.loadoutWeapons[0]
          p.ammo = WEAPONS[p.weapon].magSize
        } else {
          p.reloadTimer = wdef.reloadSec
        }
      } else {
        const rpmMul = p.overdriveTimer > 0 ? 1.24 : 1.0
        p.fireCooldown = 60 / (wdef.rpm * rpmMul)
        this.fireShot(p, wdef)
        if (wdef.burstCount > 1 && p.ammo > 0) {
          p.burstRemaining = wdef.burstCount - 1
          p.burstTimer = wdef.burstIntervalSec
        }
      }
    }
  }

  private stepPickups(): void {
    for (const pk of this.pickups) {
      if (!pk.active) {
        pk.respawnTimer -= DT
        if (pk.respawnTimer <= 0) {
          pk.active = true
          pk.respawnTimer = 0
        }
        continue
      }

      for (const p of this.players.values()) {
        if (p.vestState !== 'active') continue
        const dx = p.x - pk.x
        const dz = p.z - pk.z
        const dy = Math.abs(p.y - pk.y)
        if (dy > 1.75 || dx * dx + dz * dz > 1.75 * 1.75) continue

        let consumed = false
        if (pk.kind === 'armor' && p.armor < p.maxArmor) {
          p.armor = Math.min(p.maxArmor, p.armor + 50)
          consumed = true
        } else if (pk.kind === 'overshield' && (p.armor < p.maxArmor || p.vestEnergy < p.maxVestEnergy)) {
          p.armor = p.maxArmor
          p.vestEnergy = p.maxVestEnergy
          consumed = true
        } else if (pk.kind === 'medcell' && p.vestEnergy < p.maxVestEnergy) {
          p.vestEnergy = p.maxVestEnergy
          p.lastHitTime = -10
          consumed = true
        } else if (pk.kind === 'overdrive' && p.overdriveTimer <= 0) {
          p.overdrive = Math.min(100, p.overdrive + 65)
          if (p.overdrive >= 100) {
            p.overdriveTimer = 8.0
            this.events.push({
              type: 'objective',
              team: p.team,
              text: `${p.name} ACTIVATED NEON OVERDRIVE!`,
              kind: 'overdrive',
            })
          }
          consumed = true
        } else if (pk.kind === 'ammo') {
          const wdef = WEAPONS[p.weapon]
          if (p.ammo < wdef.magSize || p.cooldownQ > 0 || p.cooldownE > 0) {
            p.ammo = wdef.magSize
            p.reloadTimer = 0
            p.cooldownQ *= 0.35
            p.cooldownE *= 0.35
            consumed = true
          }
        } else if (pk.kind === 'weapon' && pk.weaponId) {
          const wdef = WEAPONS[pk.weaponId]
          p.pickupWeapon = pk.weaponId
          p.pickupAmmo = wdef.magSize * 2
          p.loadoutSlot = 3
          p.weapon = pk.weaponId
          p.ammo = wdef.magSize * 2
          p.reloadTimer = 0
          consumed = true
        }

        if (consumed) {
          pk.active = false
          pk.respawnTimer = pk.respawnSec
          p.stats.pickupsCollected++
          this.events.push({
            type: 'pickup',
            playerId: p.id,
            kind: pk.kind,
            label: pk.label,
            pos: [pk.x, pk.y + 0.8, pk.z],
          })
          break
        }
      }
    }
  }

  private activateAbility(p: PlayerState, ability: AbilityId, inp: PlayerInput): void {
    const fwdX = -Math.sin(p.yaw)
    const fwdZ = -Math.cos(p.yaw)
    const rightX = Math.cos(p.yaw)
    const rightZ = -Math.sin(p.yaw)

    if (ability === 'phase-dash') {
      let dx = fwdX * inp.forward + rightX * inp.strafe
      let dz = fwdZ * inp.forward + rightZ * inp.strafe
      const m = Math.hypot(dx, dz)
      if (m < 0.05) {
        dx = fwdX
        dz = fwdZ
      } else {
        dx /= m
        dz /= m
      }
      const from: Vec3 = [p.x, p.y + 0.9, p.z]
      p.dashDir = [dx, 0, dz]
      p.dashTimer = ABILITIES['phase-dash'].durationSec
      p.invulnTimer = Math.max(p.invulnTimer, 0.25)
      this.events.push({
        type: 'dash',
        playerId: p.id,
        from,
        to: [p.x + dx * 4.5, p.y + 0.9, p.z + dz * 4.5],
        team: p.team,
      })
      return
    }

    if (ability === 'pulse-radar') {
      p.radarActiveTimer = ABILITIES['pulse-radar'].durationSec
      for (const ally of this.players.values()) {
        if (ally.team === p.team) {
          ally.radarActiveTimer = Math.max(ally.radarActiveTimer, ABILITIES['pulse-radar'].durationSec)
        }
      }
      this.events.push({
        type: 'radar',
        pulse: {
          id: this.nextEntityId++,
          ownerId: p.id,
          team: p.team,
          origin: [p.x, p.y + 1.0, p.z],
          radius: 42,
          createdAt: this.timeSec,
        },
      })
      return
    }

    if (ability === 'aegis-barrier') {
      const bx = p.x + fwdX * 2.2
      const bz = p.z + fwdZ * 2.2
      const barrier: AegisBarrier = {
        id: this.nextEntityId++,
        ownerId: p.id,
        team: p.team,
        x: bx,
        y: p.y,
        z: bz,
        yaw: p.yaw,
        width: 3.4,
        height: 2.35,
        hp: 160,
        maxHp: 160,
        remainingSec: ABILITIES['aegis-barrier'].durationSec,
      }
      this.barriers.set(barrier.id, barrier)
      this.physics.addBarrier(barrier.id, barrier.team, barrier.x, barrier.y, barrier.z, barrier.yaw, barrier.width, barrier.height)
      this.events.push({ type: 'barrier', barrier })
      return
    }

    if (ability === 'med-stim') {
      const prevHp = p.vestEnergy
      p.vestEnergy = Math.min(p.maxVestEnergy, p.vestEnergy + 85)
      p.lastHitTime = -10
      this.events.push({
        type: 'heal',
        playerId: p.id,
        hpGain: Math.round(p.vestEnergy - prevHp),
        armorGain: 0,
        pos: [p.x, p.y + 1.0, p.z],
      })
    }
  }

  private fireShot(p: PlayerState, wdef: (typeof WEAPONS)[WeaponId]): void {
    p.ammo = Math.max(0, p.ammo - 1)
    if (p.loadoutSlot === 3) p.pickupAmmo = p.ammo
    p.stats.shotsFired++

    const eyeH = STANCE_DIMS[p.stance].eye
    const eye: Vec3 = [p.x, p.y + eyeH, p.z]
    const baseDir = lookDir(p.yaw, p.pitch)
    const stanceSpreadMul = p.stance === 'prone' ? 0.35 : p.stance === 'crouch' ? 0.65 : 1.0
    const spread = (p.ads ? wdef.adsSpread : wdef.hipSpread) * stanceSpreadMul

    if (wdef.boltSpeed > 0) {
      const dir = this.applySpread(baseDir, spread)
      const bolt: DiskBolt = {
        id: this.nextEntityId++,
        ownerId: p.id,
        team: p.team,
        x: eye[0] + dir[0] * 0.55,
        y: eye[1] + dir[1] * 0.55 - 0.04,
        z: eye[2] + dir[2] * 0.55,
        dx: dir[0],
        dy: dir[1],
        dz: dir[2],
        speed: wdef.boltSpeed,
        damage: wdef.damage,
        bouncesLeft: wdef.maxBounces,
        bouncesDone: 0,
        life: 1.8,
        color: wdef.color,
        trail: [[eye[0] + dir[0] * 0.55, eye[1] + dir[1] * 0.55 - 0.04, eye[2] + dir[2] * 0.55]],
      }
      this.bolts.set(bolt.id, bolt)
      this.events.push({
        type: 'beam',
        beam: {
          id: this.nextBeamId++,
          shooterId: p.id,
          team: p.team,
          weapon: wdef.id,
          color: wdef.color,
          segments: [{ from: eye, to: [bolt.x, bolt.y, bolt.z], bounceIndex: 0 }],
          hitPoint: null,
          hitKind: 'none',
          isBankshot: false,
          createdAt: this.timeSec,
        },
      })
      if (p.ammo === 0 && p.loadoutSlot < 3) p.reloadTimer = wdef.reloadSec
      return
    }

    const disabledIds = new Set<string>()
    for (const other of this.players.values()) {
      if (other.vestState === 'disabled') disabledIds.add(other.id)
    }

    let anyHit = false
    for (let pellet = 0; pellet < wdef.pellets; pellet++) {
      const dir = this.applySpread(baseDir, spread)
      const trace = this.physics.castLaser(eye, dir, wdef.range, {
        shooterId: p.id,
        shooterTeam: p.team,
        maxBounces: wdef.maxBounces,
        bounceAnyWall: wdef.bounceAnyWall,
        pierceShield: wdef.pierceShield,
        ignoreDisabledIds: disabledIds,
      })

      const isBankshot = trace.bounces > 0
      const beam: BeamEvent = {
        id: this.nextBeamId++,
        shooterId: p.id,
        team: p.team,
        weapon: wdef.id,
        color: isBankshot ? 0xffe600 : p.team === 'cyan' ? 0x00f5ff : 0xff3248,
        segments: trace.segments,
        hitPoint: trace.hit?.point ?? null,
        hitKind: trace.hit?.kind ?? 'none',
        isBankshot,
        createdAt: this.timeSec,
      }
      this.events.push({ type: 'beam', beam })

      // A Heavy's sustained fire pins people down: a near miss stalls the target's regen.
      if (p.isBot && p.archetype === 'anchor' && trace.hit?.kind !== 'player') {
        this.applySuppression(p, trace.segments)
      }

      if (!trace.hit) continue

      if (trace.hit.kind === 'player' && trace.hit.playerId) {
        const victim = this.players.get(trace.hit.playerId)
        if (victim && victim.vestState === 'active') {
          anyHit = true
          const victimH = STANCE_DIMS[victim.stance].height
          const isHeadshot = trace.hit.point[1] >= victim.y + victimH * 0.78
          let dmg = wdef.damage
          if (isHeadshot) dmg *= p.isBot ? 1.1 : 1.45
          if (isBankshot) dmg *= 1.35
          this.applyLaserDamage(
            p,
            victim,
            Math.round(dmg),
            wdef.id,
            isBankshot,
            isHeadshot,
            trace.hit.point,
            wdef.empSlowSec,
            wdef.armorShredMul,
          )
        }
      } else if (trace.hit.kind === 'shield' && trace.hit.barrierId !== undefined) {
        const b = this.barriers.get(trace.hit.barrierId)
        if (b) {
          b.hp -= wdef.damage
          if (b.hp <= 0) {
            this.physics.removeBarrier(b.id)
            this.barriers.delete(b.id)
          }
        }
      }
    }

    if (anyHit) p.stats.shotsHit++
    if (p.ammo === 0) {
      if (p.loadoutSlot === 3) {
        p.pickupWeapon = null
        p.pickupAmmo = 0
        p.loadoutSlot = 0
        p.weapon = p.loadoutWeapons[0]
        p.ammo = WEAPONS[p.weapon].magSize
      } else {
        p.reloadTimer = wdef.reloadSec
      }
    }
  }

  private applySuppression(shooter: PlayerState, segments: Array<{ from: Vec3; to: Vec3 }>): void {
    for (const v of this.players.values()) {
      if (v.team === shooter.team || v.isBot || v.vestState !== 'active') continue
      const cy = v.y + STANCE_DIMS[v.stance].height * 0.6
      for (const seg of segments) {
        const ax = seg.to[0] - seg.from[0]
        const ay = seg.to[1] - seg.from[1]
        const az = seg.to[2] - seg.from[2]
        const len2 = ax * ax + ay * ay + az * az
        if (len2 < 1e-6) continue
        const t = Math.max(0, Math.min(1, ((v.x - seg.from[0]) * ax + (cy - seg.from[1]) * ay + (v.z - seg.from[2]) * az) / len2))
        const dx = seg.from[0] + ax * t - v.x
        const dy = seg.from[1] + ay * t - cy
        const dz = seg.from[2] + az * t - v.z
        if (dx * dx + dy * dy + dz * dz < 1.6 * 1.6) {
          // Counts as being under fire for regen purposes (no damage).
          v.lastHitTime = Math.max(v.lastHitTime, this.timeSec - 1.2)
          break
        }
      }
    }
  }

  private applySpread(dir: Vec3, spread: number): Vec3 {
    if (spread <= 0) return dir
    const sx = (this.rng() - 0.5) * 2 * spread
    const sy = (this.rng() - 0.5) * 2 * spread
    const sz = (this.rng() - 0.5) * 2 * spread
    return normalize3([dir[0] + sx, dir[1] + sy, dir[2] + sz])
  }

  private applyLaserDamage(
    attacker: PlayerState,
    victim: PlayerState,
    damage: number,
    weapon: WeaponId,
    isBankshot: boolean,
    isHeadshot: boolean,
    hitPoint: Vec3,
    empSlowSec: number,
    armorShredMul: number,
  ): void {
    if (victim.vestState !== 'active' || victim.invulnTimer > 0) return

    // Forgiving bot-vs-human damage scaling so human players never get insta-deleted
    let effectiveDamage = damage
    if (attacker.isBot && !victim.isBot) {
      // Telegraphed sniper shots (a visible charge-up) are allowed to hit harder.
      const cap = attacker.archetype === 'mirror_sniper' && (weapon === 'rail-lance' || weapon === 'helios-dmr') ? 62 : 48
      // Bosses soak a lot and fire a lot; each hit lands a little softer so a boss fight is a duel, not a wipe.
      const bossMul = attacker.isBoss ? 0.8 : 1
      effectiveDamage = Math.min(cap, Math.max(4, Math.round(damage * 0.42 * this.botDamageScale * bossMul)))
    } else if (attacker.isBot && victim.isBot) {
      // Allied bots chip at a boss; the player does the real work.
      effectiveDamage = Math.max(victim.isBoss ? 2 : 5, Math.round(damage * (victim.isBoss ? 0.3 : 0.85)))
    }

    // Layered Armor Shield absorbs 80% of incoming damage first!
    let armorHit = false
    let armorBroken = false
    let remainingDmg = effectiveDamage
    if (victim.armor > 0) {
      armorHit = true
      const shieldAbsorb = Math.round(effectiveDamage * 0.8)
      const shredCost = Math.round(shieldAbsorb * armorShredMul)
      if (victim.armor >= shredCost) {
        victim.armor -= shredCost
        remainingDmg = effectiveDamage - shieldAbsorb
      } else {
        const covered = Math.round(victim.armor / Math.max(0.5, armorShredMul))
        victim.armor = 0
        armorBroken = true
        remainingDmg = Math.max(0, effectiveDamage - covered)
      }
      if (victim.armor <= 0) armorBroken = true
    }

    victim.vestEnergy = Math.max(0, victim.vestEnergy - remainingDmg)
    victim.lastHitTime = this.timeSec
    victim.lastHitBy = attacker.id
    victim.lastHitFrom = [attacker.x, attacker.y + 1.0, attacker.z]
    if (empSlowSec > 0) victim.empSlowTimer = Math.max(victim.empSlowTimer, empSlowSec)

    attacker.stats.damageDealt += effectiveDamage
    if (attacker.overdriveTimer <= 0) {
      attacker.overdrive = Math.min(100, attacker.overdrive + (isBankshot ? 14 : 7))
      if (attacker.overdrive >= 100) {
        attacker.overdriveTimer = 8.0
        this.events.push({
          type: 'objective',
          team: attacker.team,
          text: `${attacker.name} ACTIVATED NEON OVERDRIVE!`,
          kind: 'overdrive',
        })
      }
    }

    let assistMap = this.recentAssists.get(victim.id)
    if (!assistMap) {
      assistMap = new Map()
      this.recentAssists.set(victim.id, assistMap)
    }
    assistMap.set(attacker.id, this.timeSec)

    this.events.push({
      type: 'hit',
      shooterId: attacker.id,
      victimId: victim.id,
      damage: effectiveDamage,
      armorHit,
      armorBroken,
      remainingHp: Math.round(victim.vestEnergy),
      remainingArmor: Math.round(victim.armor),
      bankshot: isBankshot,
      headshot: isHeadshot,
      pos: hitPoint,
      fromPos: [attacker.x, attacker.y + 1.1, attacker.z],
    })

    if (victim.vestEnergy <= 0) {
      victim.vestState = 'disabled'
      victim.disabledTimer = VEST_DISABLED_SEC
      victim.lastKilledByName = attacker.name
      victim.lastKilledByRole = attacker.isBot ? BOT_CLASS_SPECS[attacker.archetype ?? 'entry'].roleLabel : 'PLAYER'
      victim.lastKilledByWeapon = weapon
      victim.stats.tagged++
      victim.stats.streak = 0
      if (victim.carryingFlag) this.dropFlag(victim)

      attacker.stats.tags++
      attacker.stats.streak++
      if (attacker.stats.streak > attacker.stats.bestStreak) {
        attacker.stats.bestStreak = attacker.stats.streak
      }
      if (isBankshot) attacker.stats.bankshots++

      for (const [aid, at] of assistMap.entries()) {
        if (aid !== attacker.id && this.timeSec - at <= 5.0) {
          const ally = this.players.get(aid)
          if (ally && ally.team === attacker.team) ally.stats.assists++
        }
      }
      assistMap.clear()

      if (this.mode === 'tdm') {
        const pts = isBankshot ? 2 : 1
        if (attacker.team === 'cyan') this.scoreCyan = Math.min(this.scoreLimit, this.scoreCyan + pts)
        else this.scoreMagenta = Math.min(this.scoreLimit, this.scoreMagenta + pts)
      }

      const streakLabel = STREAK_LABELS[attacker.stats.streak]
      const item: KillFeedItem = {
        id: this.nextKillId++,
        at: this.timeSec,
        taggerId: attacker.id,
        taggerName: attacker.name,
        taggerTeam: attacker.team,
        victimId: victim.id,
        victimName: victim.name,
        victimTeam: victim.team,
        weapon,
        isBankshot,
        isHeadshot,
        streakLabel,
      }
      this.killFeed.unshift(item)
      if (this.killFeed.length > 6) this.killFeed.pop()

      this.events.push({ type: 'tag', item, pos: [victim.x, victim.y + 1.1, victim.z] })
    }
  }

  private respawnPlayer(p: PlayerState): void {
    let sp = this.pickSpawn(p.team)
    if (this.storyMode && p.team === 'cyan' && this.checkpointSpawn) {
      const jitterX = p.isBot ? (this.rng() - 0.5) * 3.0 : 0
      const jitterZ = p.isBot ? (this.rng() - 0.5) * 3.0 : 0
      sp = {
        pos: [this.checkpointSpawn.pos[0] + jitterX, this.checkpointSpawn.pos[1], this.checkpointSpawn.pos[2] + jitterZ],
        yaw: this.checkpointSpawn.yaw,
      }
    }
    p.x = sp.pos[0]
    p.y = sp.pos[1]
    p.z = sp.pos[2]
    p.vx = 0
    p.vy = 0
    p.vz = 0
    p.yaw = sp.yaw
    p.pitch = 0
    const botSpec = p.isBot ? BOT_CLASS_SPECS[p.archetype ?? 'entry'] : null
    p.stance = this.physics.setPlayerStance(p.id, 'stand')
    p.armor = botSpec ? botSpec.startArmor : STARTING_ARMOR
    p.vestEnergy = p.maxVestEnergy
    p.vestState = 'active'
    p.disabledTimer = 0
    p.invulnTimer = RESPAWN_INVULN_SEC
    p.lastKilledByName = undefined
    p.lastKilledByRole = undefined
    p.lastKilledByWeapon = undefined
    p.empSlowTimer = 0
    p.pickupWeapon = null
    p.pickupAmmo = 0
    if (p.loadoutSlot === 3) {
      p.loadoutSlot = 0
      p.weapon = p.loadoutWeapons[0]
    }
    p.ammo = WEAPONS[p.weapon].magSize
    p.reloadTimer = 0
    p.burstRemaining = 0
    this.physics.teleportPlayer(p.id, p.x, p.y, p.z)
  }

  private stepBolts(): void {
    const disabledIds = new Set<string>()
    for (const p of this.players.values()) if (p.vestState === 'disabled') disabledIds.add(p.id)

    for (const [id, b] of this.bolts) {
      b.life -= DT
      if (b.life <= 0) {
        this.bolts.delete(id)
        continue
      }
      const dist = b.speed * DT
      const origin: Vec3 = [b.x, b.y, b.z]
      const dir: Vec3 = [b.dx, b.dy, b.dz]
      const trace = this.physics.castLaser(origin, dir, dist, {
        shooterId: b.ownerId,
        shooterTeam: b.team,
        maxBounces: 0,
        ignoreDisabledIds: disabledIds,
      })

      if (!trace.hit) {
        b.x += b.dx * dist
        b.y += b.dy * dist
        b.z += b.dz * dist
        b.trail.push([b.x, b.y, b.z])
        if (b.trail.length > 10) b.trail.shift()
        continue
      }

      if (trace.hit.kind === 'player' && trace.hit.playerId) {
        const attacker = this.players.get(b.ownerId)
        const victim = this.players.get(trace.hit.playerId)
        if (attacker && victim && victim.vestState === 'active') {
          attacker.stats.shotsHit++
          const bank = b.bouncesDone > 0
          const dmg = Math.round(b.damage * (bank ? 1.35 : 1.0))
          this.applyLaserDamage(attacker, victim, dmg, 'ricochet-disk', bank, false, trace.hit.point, 0, 1.2)
        }
        this.bolts.delete(id)
        continue
      }

      if (trace.hit.kind === 'shield' && trace.hit.barrierId !== undefined) {
        const bar = this.barriers.get(trace.hit.barrierId)
        if (bar) {
          bar.hp -= b.damage
          if (bar.hp <= 0) {
            this.physics.removeBarrier(bar.id)
            this.barriers.delete(bar.id)
          }
        }
        this.bolts.delete(id)
        continue
      }

      if (b.bouncesLeft > 0) {
        const refl = reflect3([b.dx, b.dy, b.dz], trace.hit.normal)
        b.dx = refl[0]
        b.dy = refl[1]
        b.dz = refl[2]
        b.x = trace.hit.point[0] + trace.hit.normal[0] * 0.08
        b.y = trace.hit.point[1] + trace.hit.normal[1] * 0.08
        b.z = trace.hit.point[2] + trace.hit.normal[2] * 0.08
        b.bouncesLeft--
        b.bouncesDone++
        b.color = 0xffe600
        b.trail.push([b.x, b.y, b.z])
      } else {
        this.bolts.delete(id)
      }
    }
  }

  private stepBarriers(): void {
    for (const [id, bar] of this.barriers) {
      bar.remainingSec -= DT
      if (bar.remainingSec <= 0) {
        this.physics.removeBarrier(id)
        this.barriers.delete(id)
      }
    }
  }

  private dropFlag(carrier: PlayerState): void {
    if (!carrier.carryingFlag) return
    const f = this.flags[carrier.carryingFlag]
    f.status = 'dropped'
    f.carrierId = null
    f.x = carrier.x
    f.y = Math.max(0.1, carrier.y)
    f.z = carrier.z
    f.dropTimer = FLAG_RETURN_SEC
    carrier.carryingFlag = null
  }

  private returnFlagHome(team: Team): void {
    const base = this.map.flagBases[team]
    const f = this.flags[team]
    f.status = 'home'
    f.carrierId = null
    f.x = base[0]
    f.y = base[1]
    f.z = base[2]
    f.dropTimer = 0
  }

  private stepObjectives(): void {
    if (this.mode === 'ctf') this.stepCTF()
    else if (this.mode === 'koth') this.stepKOTH()
    else if (this.mode === 'dom') this.stepDomination()
  }

  private stepCTF(): void {
    for (const flagTeam of ['cyan', 'magenta'] as const) {
      const f = this.flags[flagTeam]
      const enemyTeam: Team = flagTeam === 'cyan' ? 'magenta' : 'cyan'

      if (f.status === 'carried' && f.carrierId) {
        const carrier = this.players.get(f.carrierId)
        if (!carrier || carrier.vestState !== 'active') {
          if (carrier) this.dropFlag(carrier)
          else this.returnFlagHome(flagTeam)
        } else {
          f.x = carrier.x
          f.y = carrier.y + 1.5
          f.z = carrier.z
          const ownBase = this.map.flagBases[carrier.team]
          const ownFlag = this.flags[carrier.team]
          const distBase = Math.hypot(carrier.x - ownBase[0], carrier.z - ownBase[2])
          if (ownFlag.status === 'home' && distBase <= 2.6 && Math.abs(carrier.y - ownBase[1]) < 2.2) {
            carrier.carryingFlag = null
            this.returnFlagHome(flagTeam)
            carrier.stats.objectiveScore += 100
            carrier.overdrive = Math.min(100, carrier.overdrive + 40)
            if (carrier.team === 'cyan') this.scoreCyan++
            else this.scoreMagenta++
            this.events.push({
              type: 'objective',
              team: carrier.team,
              text: `${carrier.name} CAPTURED THE ${flagTeam.toUpperCase()} HOLO-CORE!`,
              kind: 'flag_cap',
            })
          }
        }
        continue
      }

      if (f.status === 'dropped') {
        f.dropTimer -= DT
        if (f.dropTimer <= 0) {
          this.returnFlagHome(flagTeam)
          this.events.push({
            type: 'objective',
            team: flagTeam,
            text: `${flagTeam.toUpperCase()} Holo-Core returned to base.`,
            kind: 'flag_return',
          })
          continue
        }
      }

      for (const p of this.players.values()) {
        if (p.vestState !== 'active') continue
        const d = Math.hypot(p.x - f.x, p.z - f.z)
        if (d > 2.8 || Math.abs(p.y - f.y) > 2.4) continue

        if (p.team === enemyTeam && !p.carryingFlag) {
          f.status = 'carried'
          f.carrierId = p.id
          p.carryingFlag = flagTeam
          p.stats.objectiveScore += 25
          this.events.push({
            type: 'objective',
            team: p.team,
            text: `${p.name} grabbed the ${flagTeam.toUpperCase()} Holo-Core!`,
            kind: 'flag_grab',
          })
          break
        } else if (p.team === flagTeam && f.status === 'dropped') {
          this.returnFlagHome(flagTeam)
          p.stats.objectiveScore += 30
          this.events.push({
            type: 'objective',
            team: flagTeam,
            text: `${p.name} returned the ${flagTeam.toUpperCase()} Holo-Core!`,
            kind: 'flag_return',
          })
          break
        }
      }
    }
  }

  private stepKOTH(): void {
    this.koth.timeRemaining -= DT
    if (this.koth.timeRemaining <= 0) {
      const next = (this.koth.activeIndex + 1) % this.map.kothZones.length
      const z = this.map.kothZones[next]
      this.koth.activeIndex = next
      this.koth.nextIndex = (next + 1) % this.map.kothZones.length
      this.koth.zoneId = z.id
      this.koth.label = z.label
      this.koth.x = z.pos[0]
      this.koth.y = z.pos[1]
      this.koth.z = z.pos[2]
      this.koth.radius = z.radius
      this.koth.timeRemaining = KOTH_ROTATE_SEC
      this.koth.controller = null
      this.koth.contested = false
      this.events.push({
        type: 'objective',
        team: 'cyan',
        text: `NEON ZONE SHIFTED → ${z.label}`,
        kind: 'hill_shift',
      })
    }

    const cyanInside: PlayerState[] = []
    const magentaInside: PlayerState[] = []
    for (const p of this.players.values()) {
      if (p.vestState !== 'active') continue
      const d = Math.hypot(p.x - this.koth.x, p.z - this.koth.z)
      if (d <= this.koth.radius && Math.abs(p.y - this.koth.y) <= 2.4) {
        if (p.team === 'cyan') cyanInside.push(p)
        else magentaInside.push(p)
      }
    }

    if (cyanInside.length > 0 && magentaInside.length > 0) {
      this.koth.contested = true
    } else if (cyanInside.length > 0) {
      this.koth.contested = false
      this.koth.controller = 'cyan'
      this.scoreCyan = Math.min(this.scoreLimit, this.scoreCyan + 1.45 * DT)
      for (const p of cyanInside) {
        p.stats.objectiveScore += 8 * DT
        if (p.overdriveTimer <= 0) p.overdrive = Math.min(100, p.overdrive + 4.5 * DT)
      }
    } else if (magentaInside.length > 0) {
      this.koth.contested = false
      this.koth.controller = 'magenta'
      this.scoreMagenta = Math.min(this.scoreLimit, this.scoreMagenta + 1.45 * DT)
      for (const p of magentaInside) {
        p.stats.objectiveScore += 8 * DT
        if (p.overdriveTimer <= 0) p.overdrive = Math.min(100, p.overdrive + 4.5 * DT)
      }
    } else {
      this.koth.contested = false
      this.koth.controller = null
    }
  }

  private stepDomination(): void {
    for (const z of this.domZones) {
      const cyanIn: PlayerState[] = []
      const magIn: PlayerState[] = []
      for (const p of this.players.values()) {
        if (p.vestState !== 'active') continue
        const d = Math.hypot(p.x - z.x, p.z - z.z)
        if (d <= z.radius && Math.abs(p.y - z.y) <= 2.4) {
          if (p.team === 'cyan') cyanIn.push(p)
          else magIn.push(p)
        }
      }

      z.contested = cyanIn.length > 0 && magIn.length > 0
      if (!z.contested) {
        if (cyanIn.length > 0 && z.progress < 100) {
          const prevOwner = z.owner
          z.capturingTeam = 'cyan'
          const rate = 28 + Math.min(2, cyanIn.length - 1) * 14
          z.progress = Math.min(100, z.progress + rate * DT)
          if (z.progress >= 100 && prevOwner !== 'cyan') {
            z.owner = 'cyan'
            for (const p of cyanIn) p.stats.objectiveScore += 45
            this.events.push({
              type: 'objective',
              team: 'cyan',
              text: `CYAN CAPTURED ZONE ${z.id} (${z.label})!`,
              kind: 'zone_cap',
            })
          }
        } else if (magIn.length > 0 && z.progress > -100) {
          const prevOwner = z.owner
          z.capturingTeam = 'magenta'
          const rate = 28 + Math.min(2, magIn.length - 1) * 14
          z.progress = Math.max(-100, z.progress - rate * DT)
          if (z.progress <= -100 && prevOwner !== 'magenta') {
            z.owner = 'magenta'
            for (const p of magIn) p.stats.objectiveScore += 45
            this.events.push({
              type: 'objective',
              team: 'magenta',
              text: `MAGENTA CAPTURED ZONE ${z.id} (${z.label})!`,
              kind: 'zone_cap',
            })
          }
        } else {
          z.capturingTeam = null
        }
      }

      if (z.owner === 'cyan') this.scoreCyan = Math.min(this.scoreLimit, this.scoreCyan + 0.72 * DT)
      else if (z.owner === 'magenta') this.scoreMagenta = Math.min(this.scoreLimit, this.scoreMagenta + 0.72 * DT)
    }
  }

  snapshot(): MatchSnapshot {
    return {
      tick: this.tick,
      timeSec: this.timeSec,
      mapId: this.map.id,
      mode: this.mode,
      scoreCyan: Math.floor(this.scoreCyan),
      scoreMagenta: Math.floor(this.scoreMagenta),
      scoreLimit: this.scoreLimit,
      timeRemaining: this.timeRemaining,
      finished: this.finished,
      winner: this.winner,
      players: [...this.players.values()].map((p) => ({
        ...p,
        dashDir: [...p.dashDir] as Vec3,
        lastHitFrom: p.lastHitFrom ? ([...p.lastHitFrom] as Vec3) : null,
        loadoutWeapons: [...p.loadoutWeapons] as [WeaponId, WeaponId, WeaponId],
        stats: { ...p.stats },
      })),
      pickups: this.pickups.map((pk) => ({ ...pk })),
      barriers: [...this.barriers.values()].map((b) => ({ ...b })),
      sniperLasers: this.sniperLasers.map((s) => ({
        ...s,
        from: [...s.from] as Vec3,
        to: [...s.to] as Vec3,
      })),
      bolts: [...this.bolts.values()].map((b) => ({ ...b, trail: b.trail.map((t) => [...t] as Vec3) })),
      flags: {
        cyan: { ...this.flags.cyan },
        magenta: { ...this.flags.magenta },
      },
      koth: { ...this.koth },
      domZones: this.domZones.map((z) => ({ ...z })),
      shieldAngle: this.shieldAngle,
      killFeed: this.killFeed.map((k) => ({ ...k })),
      story: this.storyHud
        ? {
            ...this.storyHud,
            waypoint: this.storyHud.waypoint ? ([...this.storyHud.waypoint] as Vec3) : null,
            boss: this.storyHud.boss
              ? { ...this.storyHud.boss, pos: [...this.storyHud.boss.pos] as Vec3 }
              : null,
            comms: this.storyHud.comms ? { ...this.storyHud.comms } : null,
            markers: this.storyHud.markers?.map((m) => ({ ...m, pos: [...m.pos] as Vec3 })),
            escort: this.storyHud.escort ? { ...this.storyHud.escort, pos: [...this.storyHud.escort.pos] as Vec3 } : null,
            integrity: this.storyHud.integrity ? { ...this.storyHud.integrity } : null,
            wave: this.storyHud.wave ? { ...this.storyHud.wave } : null,
          }
        : null,
      healBeams: this.healBeams.map((h) => ({ ...h, from: [...h.from] as Vec3, to: [...h.to] as Vec3 })),
      hazards: this.hazards.map((h) => ({ ...h })),
    }
  }

  /** Switches every sweeping hazard in the arena on or off (campaign stages and boss phases). */
  setHazardsOn(on: boolean): void {
    for (const h of this.hazards) h.on = on
  }

  /** Restores health to a player (medic beams). Returns the HP actually restored. */
  healPlayer(target: PlayerState, amount: number, armorAmount = 0): number {
    if (target.vestState !== 'active') return 0
    const before = target.vestEnergy
    target.vestEnergy = Math.min(target.maxVestEnergy, target.vestEnergy + amount)
    if (armorAmount > 0 && target.maxArmor > 0) target.armor = Math.min(target.maxArmor, target.armor + armorAmount)
    return target.vestEnergy - before
  }

  /** Sweeping lasers: rotate, and tag anyone the beam passes through (jump low beams, crouch under high ones). */
  private stepHazards(): void {
    const defs = this.map.hazards
    if (!defs || defs.length === 0) return
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i]
      const st = this.hazards[i]
      if (!st.on) continue
      st.angle += def.angularSpeed * DT
      const dirX = Math.cos(st.angle)
      const dirZ = Math.sin(st.angle)
      for (const p of this.players.values()) {
        if (p.vestState !== 'active') continue
        p.hazardCooldown = Math.max(0, (p.hazardCooldown ?? 0) - DT)
        if (p.hazardCooldown > 0 || p.invulnTimer > 0) continue
        const top = p.y + STANCE_DIMS[p.stance].height
        if (def.y < p.y + 0.05 || def.y > top) continue
        if (Math.abs(p.y - def.center[1]) > 2.5) continue
        const rx = p.x - def.center[0]
        const rz = p.z - def.center[2]
        const along = rx * dirX + rz * dirZ
        if (along < def.innerRadius || along > def.innerRadius + def.length) continue
        const across = Math.abs(rx * -dirZ + rz * dirX)
        if (across > STANCE_DIMS[p.stance].radius + 0.18) continue
        p.hazardCooldown = 0.9
        this.applyEnvironmentDamage(p, def.damage, [p.x, def.y, p.z])
      }
    }
  }

  private applyEnvironmentDamage(victim: PlayerState, damage: number, pos: Vec3): void {
    if (victim.vestState !== 'active' || victim.invulnTimer > 0) return
    victim.vestEnergy = Math.max(0, victim.vestEnergy - damage)
    victim.lastHitTime = this.timeSec
    victim.lastHitFrom = [pos[0], pos[1], pos[2]]
    this.events.push({
      type: 'hit',
      shooterId: 'hazard',
      victimId: victim.id,
      damage,
      armorHit: false,
      armorBroken: false,
      remainingHp: Math.round(victim.vestEnergy),
      remainingArmor: Math.round(victim.armor),
      bankshot: false,
      headshot: false,
      pos,
      fromPos: pos,
    })
    if (victim.vestEnergy > 0) return
    victim.vestState = 'disabled'
    victim.disabledTimer = VEST_DISABLED_SEC
    victim.lastKilledByName = 'Reactor laser'
    victim.lastKilledByRole = 'HAZARD'
    victim.stats.tagged++
    victim.stats.streak = 0
    if (victim.carryingFlag) this.dropFlag(victim)
    const item: KillFeedItem = {
      id: this.nextKillId++,
      at: this.timeSec,
      taggerId: 'hazard',
      taggerName: 'LASER GRID',
      taggerTeam: victim.team === 'cyan' ? 'magenta' : 'cyan',
      victimId: victim.id,
      victimName: victim.name,
      victimTeam: victim.team,
      weapon: 'hyperion-cannon',
      isBankshot: false,
      isHeadshot: false,
    }
    this.killFeed.unshift(item)
    if (this.killFeed.length > 6) this.killFeed.pop()
    this.events.push({ type: 'tag', item, pos: [victim.x, victim.y + 1.1, victim.z] })
  }

  restoreSnapshot(snap: MatchSnapshot): void {
    this.tick = snap.tick
    this.timeSec = snap.timeSec
    this.scoreCyan = snap.scoreCyan
    this.scoreMagenta = snap.scoreMagenta
    this.timeRemaining = snap.timeRemaining
    this.finished = snap.finished
    this.winner = snap.winner
    this.shieldAngle = snap.shieldAngle
    this.physics.updateRotatingShields(this.shieldAngle)

    const keepIds = new Set(snap.players.map((p) => p.id))
    for (const existingId of [...this.players.keys()]) {
      if (!keepIds.has(existingId)) this.removePlayer(existingId)
    }
    for (const p of snap.players) {
      if (!this.players.has(p.id)) {
        this.physics.addPlayer(p.id, p.team, p.x, p.y, p.z, p.stance)
      } else {
        this.physics.setPlayerStance(p.id, p.stance)
        this.physics.teleportPlayer(p.id, p.x, p.y, p.z)
      }
      this.players.set(p.id, {
        ...p,
        dashDir: [...p.dashDir] as Vec3,
        lastHitFrom: p.lastHitFrom ? ([...p.lastHitFrom] as Vec3) : null,
        loadoutWeapons: [...p.loadoutWeapons] as [WeaponId, WeaponId, WeaponId],
        stats: { ...p.stats },
      })
    }

    if (snap.pickups.length === this.pickups.length) {
      this.pickups = snap.pickups.map((pk) => ({ ...pk }))
    }

    for (const id of [...this.barriers.keys()]) {
      this.physics.removeBarrier(id)
      this.barriers.delete(id)
    }
    for (const b of snap.barriers) {
      this.barriers.set(b.id, { ...b })
      this.physics.addBarrier(b.id, b.team, b.x, b.y, b.z, b.yaw, b.width, b.height)
    }

    this.sniperLasers = snap.sniperLasers.map((s) => ({
      ...s,
      from: [...s.from] as Vec3,
      to: [...s.to] as Vec3,
    }))

    this.bolts.clear()
    for (const b of snap.bolts) {
      this.bolts.set(b.id, { ...b, trail: b.trail.map((t) => [...t] as Vec3) })
    }

    this.flags = { cyan: { ...snap.flags.cyan }, magenta: { ...snap.flags.magenta } }
    this.koth = { ...snap.koth }
    this.domZones = snap.domZones.map((z) => ({ ...z }))
    this.killFeed = snap.killFeed.map((k) => ({ ...k }))
    if (snap.hazards && snap.hazards.length === this.hazards.length) this.hazards = snap.hazards.map((h) => ({ ...h }))
    this.physics.step()
  }

  free(): void {
    this.physics.free()
  }
}
