import type { MatchEngine } from './engine'
import { DT } from './engine'
import type { CoverSpot, NavNode } from './maps'
import { STANCE_DIMS } from './physics'
import {
  createIdleInput,
  type AbilityId,
  type BotArchetype,
  type ChatMessage,
  type PlayerInput,
  type PlayerState,
  type Team,
  type Vec3,
  type WeaponId,
} from './types'
import { WEAPONS } from './weapons'

export interface BotRosterProfile {
  name: string
  rank: string
  archetype: BotArchetype
  preferredWeapons: [WeaponId, WeaponId, WeaponId]
  abilityQ: AbilityId
  abilityE: AbilityId
  pingMs: number
}

export const BOT_ROSTER: BotRosterProfile[] = [
  // Ordered so every 5-player squad gets 1 Heavy, 1 Sniper, 1 Scout, 1 Trooper, 1 Tactician/Captain!
  { name: 'soren_heavy', rank: 'Gold II', archetype: 'anchor', preferredWeapons: ['prism-scatter', 'pulse-carbine', 'nova-burst'], abilityQ: 'phase-dash', abilityE: 'aegis-barrier', pingMs: 22 },
  { name: 'kira_sniper', rank: 'Diamond III', archetype: 'mirror_sniper', preferredWeapons: ['helios-dmr', 'rail-lance', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'med-stim', pingMs: 19 },
  { name: 'vortex_scout', rank: 'Platinum I', archetype: 'flanker', preferredWeapons: ['arc-smg', 'prism-scatter', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'med-stim', pingMs: 24 },
  { name: 'troy_pulse', rank: 'Gold I', archetype: 'entry', preferredWeapons: ['pulse-carbine', 'nova-burst', 'arc-smg'], abilityQ: 'phase-dash', abilityE: 'med-stim', pingMs: 36 },
  { name: 'nina_recon', rank: 'Platinum III', archetype: 'scout', preferredWeapons: ['ricochet-disk', 'nova-burst', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'med-stim', pingMs: 29 },
  // Second squad (5 distinct enemy archetypes!)
  { name: 'devon_tank', rank: 'Silver III', archetype: 'anchor', preferredWeapons: ['pulse-carbine', 'prism-scatter', 'ricochet-disk'], abilityQ: 'phase-dash', abilityE: 'aegis-barrier', pingMs: 42 },
  { name: 'jace_rail', rank: 'Gold III', archetype: 'mirror_sniper', preferredWeapons: ['helios-dmr', 'rail-lance', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'aegis-barrier', pingMs: 31 },
  { name: 'mika_dash', rank: 'Platinum II', archetype: 'flanker', preferredWeapons: ['arc-smg', 'ricochet-disk', 'prism-scatter'], abilityQ: 'phase-dash', abilityE: 'med-stim', pingMs: 27 },
  { name: 'zara_arc', rank: 'Gold II', archetype: 'entry', preferredWeapons: ['pulse-carbine', 'prism-scatter', 'arc-smg'], abilityQ: 'phase-dash', abilityE: 'med-stim', pingMs: 34 },
  { name: 'echo_capt', rank: 'Apex I', archetype: 'pro_ace', preferredWeapons: ['nova-burst', 'helios-dmr', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'aegis-barrier', pingMs: 16 },
  { name: 'lyra_beam', rank: 'Platinum I', archetype: 'scout', preferredWeapons: ['ricochet-disk', 'pulse-carbine', 'helios-dmr'], abilityQ: 'phase-dash', abilityE: 'med-stim', pingMs: 25 },
  { name: 'kai_nova', rank: 'Diamond II', archetype: 'pro_ace', preferredWeapons: ['helios-dmr', 'pulse-carbine', 'prism-scatter'], abilityQ: 'phase-dash', abilityE: 'med-stim', pingMs: 18 },
]

export interface OnlineLobbyMember {
  id: string
  name: string
  rank: string
  modeLabel: string
  pingMs: number
  inRoom: boolean
  isHuman: boolean
}

/** Who is in the match: the people and the bots, as they are. Nobody is made up to look online. */
export function buildOnlineRoster(activePlayers: PlayerState[], modeLabel: string): OnlineLobbyMember[] {
  return activePlayers.map((p) => ({
    id: p.id,
    name: p.name,
    rank: p.rank,
    modeLabel,
    pingMs: p.pingMs,
    inRoom: true,
    isHuman: !p.isBot,
  }))
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

/** How a role fights. */
export type Tactic = 'rifle' | 'flank' | 'suppress' | 'snipe' | 'support' | 'rush'

export interface ArchetypeParams {
  tactic: Tactic
  reactionMinMs: number
  reactionMaxMs: number
  aimSlewRad: number // max radians/sec
  /** Standard deviation of aim error (radians) once settled on a target, before difficulty. */
  aimErrRad: number
  airbornePenalty: number
  preferredDist: number
  retreatVestPct: number
  strafeFreq: number
  mirrorChance: number
  burstSec: number
  pauseSec: number
  /** Chance to fight from cover when cover is near (0 = never). */
  coverUse: number
}

export const ARCHETYPE_PARAMS: Record<BotArchetype, ArchetypeParams> = {
  // Scout: fast, fragile, goes round the side.
  flanker: {
    tactic: 'flank',
    reactionMinMs: 250,
    reactionMaxMs: 420,
    aimSlewRad: 4.8,
    aimErrRad: 0.02,
    airbornePenalty: 0.14,
    preferredDist: 12,
    retreatVestPct: 0.4,
    strafeFreq: 1.7,
    mirrorChance: 0.12,
    burstSec: 0.75,
    pauseSec: 0.55,
    coverUse: 0.25,
  },
  // Sniper: holds an angle from a perch, charges every shot with a visible laser.
  mirror_sniper: {
    tactic: 'snipe',
    reactionMinMs: 440,
    reactionMaxMs: 680,
    aimSlewRad: 3.4,
    aimErrRad: 0.006,
    airbornePenalty: 0.16,
    preferredDist: 34,
    retreatVestPct: 0.45,
    strafeFreq: 0.6,
    mirrorChance: 0.55,
    burstSec: 0.65,
    pauseSec: 1.05,
    coverUse: 0.6,
  },
  // Heavy: slow, armored, long bursts that pin you down.
  anchor: {
    tactic: 'suppress',
    reactionMinMs: 300,
    reactionMaxMs: 490,
    aimSlewRad: 3.2,
    aimErrRad: 0.022,
    airbornePenalty: 0.15,
    preferredDist: 17,
    retreatVestPct: 0.18,
    strafeFreq: 0.7,
    mirrorChance: 0.1,
    burstSec: 2.0,
    pauseSec: 0.85,
    coverUse: 0.5,
  },
  // Trooper: the rifleman. Cover, peek, fire, move up.
  entry: {
    tactic: 'rifle',
    reactionMinMs: 270,
    reactionMaxMs: 450,
    aimSlewRad: 4.4,
    aimErrRad: 0.016,
    airbornePenalty: 0.14,
    preferredDist: 16,
    retreatVestPct: 0.3,
    strafeFreq: 1.3,
    mirrorChance: 0.12,
    burstSec: 0.85,
    pauseSec: 0.7,
    coverUse: 0.85,
  },
  // Tactician: a rifleman who pings the squad with radar.
  scout: {
    tactic: 'rifle',
    reactionMinMs: 290,
    reactionMaxMs: 470,
    aimSlewRad: 4.2,
    aimErrRad: 0.015,
    airbornePenalty: 0.14,
    preferredDist: 21,
    retreatVestPct: 0.34,
    strafeFreq: 1.15,
    mirrorChance: 0.28,
    burstSec: 0.74,
    pauseSec: 0.78,
    coverUse: 0.85,
  },
  // Captain: an elite rifleman who calls the squad's focus target.
  pro_ace: {
    tactic: 'rifle',
    reactionMinMs: 240,
    reactionMaxMs: 400,
    aimSlewRad: 5.0,
    aimErrRad: 0.012,
    airbornePenalty: 0.12,
    preferredDist: 20,
    retreatVestPct: 0.3,
    strafeFreq: 1.6,
    mirrorChance: 0.38,
    burstSec: 0.85,
    pauseSec: 0.62,
    coverUse: 0.75,
  },
  // Medic: stays behind the squad and recharges whoever is hurt.
  medic: {
    tactic: 'support',
    reactionMinMs: 320,
    reactionMaxMs: 500,
    aimSlewRad: 3.8,
    aimErrRad: 0.02,
    airbornePenalty: 0.15,
    preferredDist: 22,
    retreatVestPct: 0.5,
    strafeFreq: 1.2,
    mirrorChance: 0.08,
    burstSec: 0.7,
    pauseSec: 0.85,
    coverUse: 0.7,
  },
  // Rusher: closes in fast and bursts at short range.
  rusher: {
    tactic: 'rush',
    reactionMinMs: 230,
    reactionMaxMs: 380,
    aimSlewRad: 5.4,
    aimErrRad: 0.026,
    airbornePenalty: 0.14,
    preferredDist: 5,
    retreatVestPct: 0,
    strafeFreq: 2.4,
    mirrorChance: 0,
    burstSec: 0.95,
    pauseSec: 0.45,
    coverUse: 0,
  },
}

/** What difficulty changes: how fast bots react, how well they aim, how many may gang up on you. */
export interface BotSkill {
  reactionMul: number
  aimErrMul: number
  slewMul: number
  /** How many bots may shoot at one human at once. */
  focusCap: number
  /** Seconds a sniper needs to charge a shot. */
  sniperChargeSec: number
  /** Seconds bots stay down behind cover before peeking again. */
  peekWaitSec: number
  /** HP a medic restores per second. */
  healPerSec: number
}

/** Difficulty maths: skillScale 0.84 (Normal), 1.04 (Heroic), 1.24 (Legendary); 1.0 in multiplayer. */
export function skillFromScale(scale: number): BotSkill {
  const s = Math.max(0.65, Math.min(1.35, scale))
  return {
    reactionMul: 1 / Math.pow(s, 1.5),
    aimErrMul: 1 / Math.pow(s, 2.2),
    slewMul: s,
    focusCap: s < 0.95 ? 2 : 3,
    sniperChargeSec: 1.55 / s,
    peekWaitSec: 1.6 / s,
    healPerSec: 14 * s,
  }
}

/** Orders for a campaign bot: hold a post, or push toward an objective. */
export interface BotOrders {
  post: Vec3
  mode: 'hold' | 'push'
}

export interface CampaignBotDirective {
  allyWaypoint: Vec3 | null
  enemyDefendPoint: Vec3 | null
  escortPlayerId: string | null
  aggressivePush: boolean
}

interface BotMemory {
  path: number[]
  pathIndex: number
  repathTimer: number
  goalKey: string
  targetId: string | null
  cachedTarget: { id: string; pos: Vec3; airborne: boolean } | null
  trackedPos: Vec3 | null
  prevTargetVel: Vec3
  dodgeSlip: number
  spottedAt: number
  reactionDelaySec: number
  aimYaw: number
  aimPitch: number
  aimOvershootYaw: number
  errYaw: number
  errPitch: number
  errTimer: number
  burstTimer: number
  burstPauseTimer: number
  strafeSign: number
  strafeTimer: number
  lastCheckPos: Vec3
  stuckTimer: number
  unstuckTimer: number
  unstuckStrafe: number
  thinkTickOffset: number
  mirrorAimDir: Vec3 | null
  mirrorAimTimer: number
  mirrorCheckTimer: number
  // Tactics
  decideTimer: number
  cover: number // index into coverSpots, -1 = none
  coverPhase: 'moving' | 'hidden' | 'peeking'
  phaseTimer: number
  flankGoal: Vec3 | null
  flankTimer: number
  lastSeen: { id: string; pos: Vec3; at: number } | null
  sniperCharge: number
  sniperCooldown: number
  healTargetId: string | null
  rushDashDone: boolean
  /** Cover spots this bot got stuck reaching. */
  badCover: Set<number>
  objGoal: Vec3 | null
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

function distXZ(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz)
}

const BOT_CALLOUTS = {
  flag_grab: ['grabbing enemy core!', 'got the flag, cover me!', 'flag carrier moving!'],
  zone_push: ['pushing zone B!', 'rotating to hill now', 'contesting objective!'],
  defend: ['defending base!', 'holding mid lane', 'watching flank catwalk'],
  bankshot: ['nice bankshot!', 'off the mirror!', 'clean angle!'],
  radar: ['radar up, pushing!', 'pinged enemies mid'],
  gg: ['gg!', 'good match!', 'close round!'],
}

/** Min-heap A* over the nav graph (handles the large generated campaign graphs). */
class NavSearch {
  private g: Float64Array
  private f: Float64Array
  private came: Int32Array
  private closed: Uint8Array
  private heap: number[] = []
  private index = new Map<number, number>()
  private adj: number[][]
  private pos: Vec3[]

  constructor(nodes: readonly NavNode[]) {
    const n = nodes.length
    nodes.forEach((node, i) => this.index.set(node.id, i))
    this.pos = nodes.map((node) => node.pos)
    this.adj = nodes.map((node) => node.neighbors.map((id) => this.index.get(id)).filter((i): i is number => i !== undefined))
    this.ids = nodes.map((node) => node.id)
    this.g = new Float64Array(n)
    this.f = new Float64Array(n)
    this.came = new Int32Array(n)
    this.closed = new Uint8Array(n)
  }

  private ids: number[]

  private push(i: number): void {
    const h = this.heap
    h.push(i)
    let k = h.length - 1
    while (k > 0) {
      const p = (k - 1) >> 1
      if (this.f[h[p]] <= this.f[h[k]]) break
      ;[h[p], h[k]] = [h[k], h[p]]
      k = p
    }
  }

  private pop(): number {
    const h = this.heap
    const top = h[0]
    const last = h.pop()!
    if (h.length > 0) {
      h[0] = last
      let k = 0
      for (;;) {
        const l = k * 2 + 1
        const r = l + 1
        let m = k
        if (l < h.length && this.f[h[l]] < this.f[h[m]]) m = l
        if (r < h.length && this.f[h[r]] < this.f[h[m]]) m = r
        if (m === k) break
        ;[h[m], h[k]] = [h[k], h[m]]
        k = m
      }
    }
    return top
  }

  /** Path of node ids from start to goal. `cost` adds a per-node penalty (e.g. exposure). */
  find(startId: number, goalId: number, cost?: (id: number) => number): number[] {
    if (startId === goalId) return [goalId]
    const start = this.index.get(startId)
    const goal = this.index.get(goalId)
    if (start === undefined || goal === undefined) return [goalId]
    this.g.fill(Infinity)
    this.came.fill(-1)
    this.closed.fill(0)
    this.heap.length = 0
    const gp = this.pos[goal]
    const h = (i: number) => Math.hypot(this.pos[i][0] - gp[0], this.pos[i][1] - gp[1], this.pos[i][2] - gp[2])
    this.g[start] = 0
    this.f[start] = h(start)
    this.push(start)
    let guard = 0
    while (this.heap.length > 0 && guard++ < 6000) {
      const cur = this.pop()
      if (cur === goal) {
        const out = [this.ids[cur]]
        let c = cur
        while (this.came[c] >= 0) {
          c = this.came[c]
          out.unshift(this.ids[c])
        }
        return out
      }
      if (this.closed[cur]) continue
      this.closed[cur] = 1
      const cp = this.pos[cur]
      for (const nb of this.adj[cur]) {
        if (this.closed[nb]) continue
        const np = this.pos[nb]
        const t = this.g[cur] + Math.hypot(np[0] - cp[0], np[1] - cp[1], np[2] - cp[2]) + (cost ? cost(this.ids[nb]) : 0)
        if (t < this.g[nb]) {
          this.g[nb] = t
          this.came[nb] = cur
          this.f[nb] = t + h(nb)
          this.push(nb)
        }
      }
    }
    return [goalId]
  }
}

/**
 * Multi-role tactical bot director.
 *
 * Every bot perceives through real line of sight, reacts after a human delay and aims
 * with slew-limited, error-prone tracking (never a one-frame snap). Roles fight
 * differently: riflemen take cover and peek, scouts flank, heavies suppress, snipers
 * charge each shot with a visible laser, medics recharge hurt allies and rushers close
 * in. A per-team blackboard shares sightings and the squad's focus target. Difficulty
 * (`skillScale`) changes reaction, accuracy, how many bots may focus one human, sniper
 * charge time and medic healing; enemy health changes much less.
 */
export class BotDirector {
  private memories = new Map<string, BotMemory>()
  private nodeById = new Map<number, NavNode>()
  private search: NavSearch
  private skillScale: number
  private skill: BotSkill
  private lastChatAt = -10
  private chatCount = 0
  private campaignDirective: CampaignBotDirective | null = null
  private orders = new Map<string, BotOrders>()
  private intel: Record<Team, { contacts: Map<string, { pos: Vec3; at: number }>; focusId: string | null; focusAt: number }> = {
    cyan: { contacts: new Map(), focusId: null, focusAt: -10 },
    magenta: { contacts: new Map(), focusId: null, focusAt: -10 },
  }
  private coverClaims = new Map<number, string>()
  private covers: CoverSpot[]
  private humanTargetCount = new Map<string, number>()
  private engagedCount = new Map<string, number>()

  constructor(
    private engine: MatchEngine,
    opts?: { skillScale?: number },
  ) {
    this.skillScale = opts?.skillScale ?? 1.0
    this.skill = skillFromScale(this.skillScale)
    for (const n of engine.map.navNodes) this.nodeById.set(n.id, n)
    this.search = new NavSearch(engine.map.navNodes)
    this.covers = engine.map.coverSpots ?? []
  }

  setSkillScale(scale: number): void {
    this.skillScale = Math.max(0.65, Math.min(1.35, scale))
    this.skill = skillFromScale(this.skillScale)
  }

  getSkill(): BotSkill {
    return this.skill
  }

  /** How many bots are currently shooting at a player (focus caps, tests). */
  engagedOn(playerId: string): number {
    let n = 0
    for (const [id, m] of this.memories) {
      const p = this.engine.players.get(id)
      if (p && p.vestState === 'active' && m.targetId === playerId) n++
    }
    return n
  }

  /** The cover spot a bot is using, if any (tests, debugging). */
  coverOf(botId: string): CoverSpot | null {
    const m = this.memories.get(botId)
    return m && m.cover >= 0 ? this.covers[m.cover] : null
  }

  setCampaignDirective(dir: CampaignBotDirective | null): void {
    this.campaignDirective = dir
  }

  /** Campaign: where a bot holds, or that it should push the objective. */
  setOrders(id: string, orders: BotOrders | null): void {
    if (orders) this.orders.set(id, orders)
    else this.orders.delete(id)
  }

  computeInputs(out: Map<string, PlayerInput>): void {
    this.engine.sniperLasers = []
    this.engine.healBeams = []
    this.humanTargetCount.clear()
    this.engagedCount.clear()
    // Count who is already shooting whom (for focus caps and coordinated focus).
    for (const [id, m] of this.memories) {
      if (!m.targetId) continue
      const p = this.engine.players.get(id)
      if (!p || p.vestState !== 'active') continue
      this.engagedCount.set(m.targetId, (this.engagedCount.get(m.targetId) ?? 0) + 1)
      const t = this.engine.players.get(m.targetId)
      if (t && !t.isBot) this.humanTargetCount.set(t.id, (this.humanTargetCount.get(t.id) ?? 0) + 1)
    }
    // Forget stale sightings and released cover.
    for (const team of ['cyan', 'magenta'] as const) {
      for (const [id, c] of this.intel[team].contacts) {
        if (this.engine.timeSec - c.at > 8) this.intel[team].contacts.delete(id)
      }
    }
    for (const [idx, owner] of this.coverClaims) {
      const p = this.engine.players.get(owner)
      if (!p || p.vestState !== 'active' || this.memories.get(owner)?.cover !== idx) this.coverClaims.delete(idx)
    }
    let idx = 0
    for (const p of this.engine.players.values()) {
      if (!p.isBot) continue
      out.set(p.id, this.computeBotInput(p, idx++))
    }
    // Drop memories of players who left.
    if (this.engine.tick % 120 === 0) {
      for (const id of this.memories.keys()) if (!this.engine.players.has(id)) this.memories.delete(id)
    }
  }

  private getMemory(p: PlayerState, idx: number): BotMemory {
    let m = this.memories.get(p.id)
    if (!m) {
      const params = ARCHETYPE_PARAMS[p.archetype ?? 'entry']
      m = {
        path: [],
        pathIndex: 0,
        repathTimer: 0.05 * (idx % 6),
        goalKey: '',
        targetId: null,
        cachedTarget: null,
        trackedPos: null,
        prevTargetVel: [0, 0, 0],
        dodgeSlip: 0,
        spottedAt: -10,
        reactionDelaySec: this.rollReaction(params),
        aimYaw: p.yaw,
        aimPitch: 0,
        aimOvershootYaw: 0,
        errYaw: 0,
        errPitch: 0,
        errTimer: 0,
        burstTimer: params.burstSec,
        burstPauseTimer: 0,
        strafeSign: this.engine.rng() < 0.5 ? -1 : 1,
        strafeTimer: 0.6 + this.engine.rng() * 0.9,
        lastCheckPos: [p.x, p.y, p.z],
        stuckTimer: 0,
        unstuckTimer: 0,
        unstuckStrafe: 1,
        thinkTickOffset: idx % 6,
        mirrorAimDir: null,
        mirrorAimTimer: 0,
        mirrorCheckTimer: 0.4 + this.engine.rng() * 0.5,
        decideTimer: 0.1 * (idx % 5),
        cover: -1,
        coverPhase: 'moving',
        phaseTimer: 0,
        flankGoal: null,
        flankTimer: 0,
        lastSeen: null,
        sniperCharge: 0,
        sniperCooldown: 0,
        healTargetId: null,
        rushDashDone: false,
        badCover: new Set(),
        objGoal: null,
      }
      this.memories.set(p.id, m)
    }
    return m
  }

  private rollReaction(params: ArchetypeParams): number {
    return ((params.reactionMinMs + this.engine.rng() * (params.reactionMaxMs - params.reactionMinMs)) / 1000) * this.skill.reactionMul
  }

  private gauss(): number {
    const u = Math.max(1e-6, this.engine.rng())
    const v = this.engine.rng()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }

  private computeBotInput(p: PlayerState, idx: number): PlayerInput {
    const inp = createIdleInput()
    inp.loadoutSlot = p.loadoutSlot
    const mem = this.getMemory(p, idx)
    if (p.vestState !== 'active') {
      if (mem.cover >= 0) this.coverClaims.delete(mem.cover)
      mem.cover = -1
      mem.targetId = null
      mem.cachedTarget = null
      return inp
    }
    const archetype = p.archetype ?? 'entry'
    const params = ARCHETYPE_PARAMS[archetype]
    const now = this.engine.timeSec
    const intel = this.intel[p.team]

    // 1. Perception at 15 Hz (staggered), cached between.
    const eye: Vec3 = [p.x, p.y + STANCE_DIMS[p.stance].eye, p.z]
    let target = mem.cachedTarget
    if ((this.engine.tick + idx) % 4 === 0) {
      target = this.pickTarget(p, eye, mem)
      mem.cachedTarget = target
    } else if (target) {
      const enemy = this.engine.players.get(target.id)
      target =
        enemy && enemy.vestState === 'active'
          ? { ...target, pos: [enemy.x, enemy.y + STANCE_DIMS[enemy.stance].height * 0.62, enemy.z], airborne: !enemy.grounded || enemy.dashTimer > 0 }
          : null
      mem.cachedTarget = target
    }
    if (target) {
      mem.lastSeen = { id: target.id, pos: [...target.pos] as Vec3, at: now }
      intel.contacts.set(target.id, { pos: [...target.pos] as Vec3, at: now })
      if (archetype === 'pro_ace') {
        intel.focusId = target.id
        intel.focusAt = now
      }
    } else if (mem.lastSeen && now - mem.lastSeen.at > 6) {
      mem.lastSeen = null
    }
    // A fresh team sighting is something to look at even before we see it ourselves.
    let threatPos: Vec3 | null = target ? target.pos : mem.lastSeen ? mem.lastSeen.pos : null
    if (!threatPos) {
      let best: Vec3 | null = null
      let bestD = 45
      for (const c of intel.contacts.values()) {
        if (now - c.at > 4) continue
        const d = distXZ(p.x, p.z, c.pos[0], c.pos[2])
        if (d < bestD) {
          bestD = d
          best = c.pos
        }
      }
      threatPos = best
    }

    // 2. Tactical decision (every ~0.5-1.2 s, or immediately when something changes).
    mem.decideTimer -= DT
    mem.repathTimer -= DT
    mem.mirrorCheckTimer -= DT
    mem.sniperCooldown = Math.max(0, mem.sniperCooldown - DT)
    const lowHp = p.vestEnergy / p.maxVestEnergy < params.retreatVestPct
    let goal: Vec3 | null = null
    let stance: 'stand' | 'crouch' | 'prone' = 'stand'
    let holdStill = false
    let wantsSprint = false
    let peeking = true

    if (params.tactic === 'support') this.medicTick(p, mem, eye)

    // Where the bot wants to be when not fighting (re-chosen when the path runs out).
    if (!mem.objGoal || mem.repathTimer <= 0 || mem.pathIndex >= mem.path.length) mem.objGoal = this.idleGoal(p, archetype, params)
    // Multiplayer objective modes: keep running the objective while shooting (snipers excepted).
    const objectiveMode = !this.campaignDirective && this.engine.mode !== 'tdm' && params.tactic !== 'snipe'

    if (threatPos && objectiveMode) {
      goal = mem.objGoal
      wantsSprint = !target && goal !== null
    } else if (threatPos) {
      const tDist = distXZ(p.x, p.z, threatPos[0], threatPos[2])
      if (lowHp && params.tactic !== 'rush') {
        // Fall back: to a medic if one is near, otherwise to cover away from the threat.
        const medic = this.nearestAlly(p, (a) => a.archetype === 'medic', 32)
        if (medic) {
          goal = [medic.x, medic.y, medic.z]
          wantsSprint = true
        } else {
          const c = this.coverFor(p, mem, threatPos, Math.max(params.preferredDist, tDist + 6), true)
          goal = c >= 0 ? this.covers[c].pos : null
          if (c >= 0 && goal && distXZ(p.x, p.z, goal[0], goal[2]) < 0.9) {
            holdStill = true
            stance = this.covers[c].kind === 'low' ? 'crouch' : 'stand'
            peeking = false
          }
        }
      } else if (params.tactic === 'rush') {
        goal = threatPos
        wantsSprint = tDist > 9
      } else if (params.tactic === 'flank') {
        if (mem.flankTimer <= 0 || !mem.flankGoal) {
          mem.flankGoal = this.flankPoint(p, threatPos)
          mem.flankTimer = 5 + this.engine.rng() * 2
        }
        mem.flankTimer -= DT
        const fg = mem.flankGoal
        if (fg && distXZ(p.x, p.z, fg[0], fg[2]) > 2.5 && mem.flankTimer > 0) {
          goal = fg
          wantsSprint = !target
        } else {
          goal = tDist > params.preferredDist ? threatPos : null
        }
      } else if (params.tactic === 'snipe') {
        // Hold the perch. Too close for comfort: fall back to another one.
        const post = this.orders.get(p.id)?.post ?? null
        if (tDist < 11) {
          const c = this.coverFor(p, mem, threatPos, 22, true)
          goal = c >= 0 ? this.covers[c].pos : null
          wantsSprint = true
        } else if (post && distXZ(p.x, p.z, post[0], post[2]) > 2.5) {
          goal = post
        } else {
          holdStill = true
          stance = target && p.y > 2.5 && tDist > 26 ? 'crouch' : 'stand'
        }
      } else {
        // Riflemen, heavies, medics: fight from cover when there is some, otherwise strafe.
        const pref = params.tactic === 'support' ? params.preferredDist : params.preferredDist
        const usesCover = params.coverUse > 0 && this.covers.length > 0 && (mem.cover >= 0 || this.engine.rng() < params.coverUse * 0.08 + (mem.decideTimer <= 0 ? params.coverUse : 0))
        if (usesCover && (mem.decideTimer <= 0 || mem.cover < 0)) {
          const c = this.coverFor(p, mem, threatPos, pref, false)
          if (c !== mem.cover) {
            mem.cover = c
            mem.coverPhase = 'moving'
          }
          mem.decideTimer = 1.0 + this.engine.rng() * 0.8
        }
        if (mem.cover >= 0) {
          const spot = this.covers[mem.cover]
          const atSpot = distXZ(p.x, p.z, spot.pos[0], spot.pos[2]) < 0.9
          if (!atSpot && mem.coverPhase !== 'peeking') {
            goal = spot.pos
            mem.coverPhase = 'moving'
          } else {
            if (mem.coverPhase === 'moving') {
              mem.coverPhase = 'hidden'
              mem.phaseTimer = this.skill.peekWaitSec * (0.5 + this.engine.rng() * 0.6)
            }
            mem.phaseTimer -= DT
            if (mem.coverPhase === 'hidden') {
              holdStill = true
              peeking = false
              stance = spot.kind === 'low' ? 'crouch' : 'stand'
              if (p.ammo < WEAPONS[p.weapon].magSize * 0.5 && p.reloadTimer <= 0) inp.reload = true
              if (mem.phaseTimer <= 0) {
                mem.coverPhase = 'peeking'
                mem.phaseTimer = params.burstSec * 1.6 + 0.6 + this.engine.rng() * 0.8
              }
            } else {
              // Peek: stand up over low cover, or step out past the corner.
              if (spot.kind === 'corner' && spot.peek) goal = spot.peek
              else holdStill = true
              if (mem.phaseTimer <= 0 || (p.ammo === 0 && p.reloadTimer > 0)) {
                mem.coverPhase = 'moving'
                if (spot.kind === 'low' || distXZ(p.x, p.z, spot.pos[0], spot.pos[2]) < 0.9) {
                  mem.coverPhase = 'hidden'
                  mem.phaseTimer = this.skill.peekWaitSec * (0.6 + this.engine.rng() * 0.7)
                }
              }
              // Got flanked: the cover no longer hides us — move.
              if (now - p.lastHitTime < 0.1 && mem.coverPhase === 'hidden') mem.decideTimer = 0
            }
          }
        } else if (tDist > pref + 6) {
          goal = threatPos
        }
        if (params.tactic === 'suppress' && target && p.grounded && tDist > 9 && !holdStill) stance = 'crouch'
      }
    } else {
      mem.flankGoal = null
      if (mem.cover >= 0) {
        this.coverClaims.delete(mem.cover)
        mem.cover = -1
      }
      goal = mem.objGoal
      wantsSprint = goal !== null && distXZ(p.x, p.z, goal[0], goal[2]) > 8
    }

    // Campaign allies never wander far from the player they escort.
    const dir = this.campaignDirective
    if (dir && p.team === 'cyan' && dir.escortPlayerId) {
      const escort = this.engine.players.get(dir.escortPlayerId)
      if (escort && escort.vestState === 'active' && distXZ(p.x, p.z, escort.x, escort.z) > 18) {
        goal = [escort.x, escort.y, escort.z]
        holdStill = false
        wantsSprint = true
      }
    }

    // 3. Path toward the goal.
    let navTargetPos: Vec3 | null = null
    if (goal && !holdStill) {
      const key = `${Math.round(goal[0] / 2)},${Math.round(goal[1])},${Math.round(goal[2] / 2)}`
      if (key !== mem.goalKey || mem.repathTimer <= 0 || mem.pathIndex >= mem.path.length) {
        mem.goalKey = key
        mem.repathTimer = 1.0 + this.engine.rng() * 0.5
        let startId = this.nearestNodeId(p.x, p.y, p.z)
        // Halfway up a ramp the nearest node is the one at the bottom: re-plan from the node we are climbing to.
        const pendingId = mem.pathIndex < mem.path.length ? mem.path[mem.pathIndex] : undefined
        const startNode = this.nodeById.get(startId)
        const startOnPending = pendingId !== undefined && startNode !== undefined && Math.abs(startNode.pos[1] - p.y) > 0.35
        if (startOnPending && pendingId !== undefined) startId = pendingId
        const goalId = this.nearestNodeId(goal[0], goal[1], goal[2])
        const exposeFrom = params.tactic === 'flank' && threatPos ? threatPos : null
        mem.path = this.search.find(startId, goalId, exposeFrom ? (id) => this.exposureCost(id, exposeFrom) : undefined)
        mem.pathIndex = startOnPending ? 0 : mem.path.length > 1 ? 1 : 0
      }
      if (mem.pathIndex < mem.path.length) {
        const node = this.nodeById.get(mem.path[mem.pathIndex])
        if (node) {
          if (distXZ(p.x, p.z, node.pos[0], node.pos[2]) < 1.4 && Math.abs(p.y - node.pos[1]) < 1.8) mem.pathIndex++
          const next = this.nodeById.get(mem.path[Math.min(mem.pathIndex, mem.path.length - 1)])
          navTargetPos = mem.pathIndex >= mem.path.length ? goal : next ? next.pos : goal
        }
      }
      // Last few metres: straight at the goal (cover spots sit between nodes).
      if (distXZ(p.x, p.z, goal[0], goal[2]) < 3.5 && Math.abs(p.y - goal[1]) < 1.0) navTargetPos = goal
    }

    // 4. Stuck detection & recovery.
    mem.stuckTimer += DT
    if (mem.stuckTimer >= 0.6) {
      const moved = distXZ(p.x, p.z, mem.lastCheckPos[0], mem.lastCheckPos[2])
      mem.lastCheckPos = [p.x, p.y, p.z]
      mem.stuckTimer = 0
      if (moved < 0.3 && navTargetPos && !holdStill) {
        p.stats.stuckRecoveries++
        mem.unstuckTimer = 0.55
        mem.unstuckStrafe = this.engine.rng() < 0.5 ? -1 : 1
        mem.repathTimer = 0
        const curNode = this.nodeById.get(this.nearestNodeId(p.x, p.y, p.z))
        if (curNode && curNode.neighbors.length > 0) {
          mem.path = [curNode.neighbors[Math.floor(this.engine.rng() * curNode.neighbors.length)]]
          mem.pathIndex = 0
        }
        if (mem.cover >= 0 && mem.coverPhase === 'moving') {
          this.coverClaims.delete(mem.cover)
          mem.badCover.add(mem.cover)
          mem.cover = -1
        }
      }
    }

    // 5. Mirror bankshots when an enemy is close but out of sight.
    if (mem.mirrorAimDir) {
      mem.mirrorAimTimer -= DT
      if (mem.mirrorAimTimer <= 0) mem.mirrorAimDir = null
    }
    if (!target && !mem.mirrorAimDir && mem.mirrorCheckTimer <= 0 && params.mirrorChance >= 0.2 && this.engine.rng() < params.mirrorChance) {
      mem.mirrorCheckTimer = 0.65 + this.engine.rng() * 0.45
      let checked = 0
      for (const enemy of this.engine.players.values()) {
        if (enemy.team === p.team || enemy.vestState !== 'active') continue
        if (distXZ(p.x, p.z, enemy.x, enemy.z) > 64) continue
        if (++checked > 2) break
        const bank = this.engine.physics.findMirrorBankshot(eye, [enemy.x, enemy.y + 1.15, enemy.z], p.id, p.team, enemy.id)
        if (bank) {
          mem.mirrorAimDir = bank.dir
          mem.mirrorAimTimer = 0.65
          break
        }
      }
    } else if (target) {
      mem.mirrorAimDir = null
    }

    // 6. Aim.
    let desiredYaw = mem.aimYaw
    let desiredPitch = 0
    let wantsFire = false
    let trackingSlewMul = 1.0
    const wdef = WEAPONS[p.weapon]

    if (target && peeking) {
      const targetPlayer = this.engine.players.get(target.id)
      const toX = target.pos[0] - eye[0]
      const toY = target.pos[1] - eye[1]
      const toZ = target.pos[2] - eye[2]
      const dist3 = Math.max(1.5, Math.hypot(toX, toY, toZ))
      const dirX = toX / dist3
      const dirZ = toZ / dist3
      const tvx = targetPlayer?.vx ?? 0
      const tvy = targetPlayer?.vy ?? 0
      const tvz = targetPlayer?.vz ?? 0
      const radialSpeed = tvx * dirX + tvz * dirZ
      const latSpeed = Math.hypot(tvx - dirX * radialSpeed, tvz - dirZ * radialSpeed)
      const velChange = Math.hypot(tvx - mem.prevTargetVel[0], (tvy - mem.prevTargetVel[1]) * 0.65, tvz - mem.prevTargetVel[2])
      mem.prevTargetVel = [tvx, tvy, tvz]

      // Dodging, crouching, jumping and dashing all throw off tracking (more so against people).
      const isHumanTarget = Boolean(targetPlayer && !targetPlayer.isBot)
      // People's dodging throws bots off more than bots' does; less so on higher difficulty.
      const evadeScale = isHumanTarget ? 1.35 / Math.pow(this.skillScale, 1.2) : 0.75
      const stanceEvade = targetPlayer?.stance === 'prone' ? 0.34 : targetPlayer?.stance === 'crouch' ? 0.24 : 0
      const evadeDemand =
        (Math.max(0, latSpeed - 1.1) * 0.085 +
          (latSpeed / Math.max(5.5, dist3)) * 0.65 +
          Math.max(0, velChange - 0.6) * 0.24 +
          stanceEvade +
          (target.airborne ? 0.36 : 0) +
          (targetPlayer && targetPlayer.dashTimer > 0 ? 0.6 : 0) +
          (targetPlayer && targetPlayer.sprinting ? 0.14 : 0)) *
        evadeScale
      if (evadeDemand > mem.dodgeSlip) mem.dodgeSlip = Math.min(1.0, mem.dodgeSlip + (evadeDemand - mem.dodgeSlip) * Math.min(1, DT * 9.5))
      else mem.dodgeSlip = Math.max(0, mem.dodgeSlip - DT * 1.45)

      // Tracked aim point trails a dodging target and settles on a still one.
      if (!mem.trackedPos) {
        mem.trackedPos = [...target.pos] as Vec3
      } else {
        const fAlpha = 1 - Math.exp(-(13.5 / (1 + mem.dodgeSlip * 4.4)) * DT)
        mem.trackedPos[0] += (target.pos[0] - mem.trackedPos[0]) * fAlpha
        mem.trackedPos[1] += (target.pos[1] - mem.trackedPos[1]) * fAlpha
        mem.trackedPos[2] += (target.pos[2] - mem.trackedPos[2]) * fAlpha
      }
      const dx = mem.trackedPos[0] - eye[0]
      const dy = mem.trackedPos[1] - eye[1]
      const dz = mem.trackedPos[2] - eye[2]
      const horiz = Math.max(0.001, Math.hypot(dx, dz))
      const rawYaw = Math.atan2(-dx, -dz)
      const rawPitch = Math.atan2(dy, horiz)

      // Human aim error: re-sampled a few times a second; worse right after acquiring a target,
      // while moving, against a moving target, and at lower difficulty.
      mem.errTimer -= DT
      if (mem.errTimer <= 0) {
        mem.errTimer = 0.12 + this.engine.rng() * 0.14
        const settle = 1 + Math.max(0, 1.2 - (now - mem.spottedAt)) * 0.7
        const selfMove = Math.min(1, Math.hypot(p.vx, p.vz) / 6) * 0.5
        const sigma =
          params.aimErrRad *
          this.skill.aimErrMul *
          settle *
          (1 + selfMove) *
          (1 + Math.min(1.5, latSpeed / 6)) *
          (1 + (target.airborne ? params.airbornePenalty * 4 : 0))
        mem.errYaw = this.gauss() * sigma
        mem.errPitch = this.gauss() * sigma * 0.6
      }
      desiredYaw = rawYaw + mem.errYaw + mem.aimOvershootYaw
      desiredPitch = rawPitch + mem.errPitch
      trackingSlewMul = 1 / (1 + mem.dodgeSlip * 1.55)
      mem.aimOvershootYaw *= Math.exp(-7.5 * DT)

      const reacted = now - mem.spottedAt >= mem.reactionDelaySec
      const yawErr = Math.abs(wrapAngle(rawYaw - mem.aimYaw))
      const pitchErr = Math.abs(rawPitch - mem.aimPitch)

      if (params.tactic === 'snipe' && horiz > 11) {
        // Charge-up tell: a visible laser that brightens until the shot.
        if (reacted && mem.sniperCooldown <= 0) mem.sniperCharge = Math.min(1, mem.sniperCharge + DT / this.skill.sniperChargeSec)
        this.engine.sniperLasers.push({
          shooterId: p.id,
          team: p.team,
          from: [eye[0], eye[1] - 0.1, eye[2]],
          to: [mem.trackedPos[0], mem.trackedPos[1], mem.trackedPos[2]],
          charge: mem.sniperCharge,
        })
        inp.ads = true
        if (mem.sniperCharge >= 1 && yawErr < 0.05 && pitchErr < 0.06) {
          wantsFire = true
          mem.sniperCharge = 0
          mem.sniperCooldown = 0.9 + this.engine.rng() * 0.5
        }
      } else if (params.tactic === 'support' && mem.healTargetId && horiz > 14 && now - p.lastHitTime > 1.5) {
        // Busy healing and not under fire: hold fire.
      } else if (params.tactic === 'rush' && horiz > 15) {
        // Out of shotgun range: close in first.
      } else if (mem.burstPauseTimer > 0) {
        mem.burstPauseTimer -= DT
      } else if (reacted && yawErr < 0.12 && pitchErr < 0.14) {
        wantsFire = true
        mem.burstTimer -= DT
        if (mem.burstTimer <= 0) {
          mem.burstPauseTimer = params.pauseSec * (0.85 + this.engine.rng() * 0.35)
          mem.burstTimer = params.burstSec * (0.8 + this.engine.rng() * 0.4)
        }
      }
      if (params.tactic !== 'snipe' && horiz > 14 && wdef.adsSpread < wdef.hipSpread * 0.5) inp.ads = true
    } else {
      mem.sniperCharge = Math.max(0, mem.sniperCharge - DT * 2)
      mem.trackedPos = null
      mem.dodgeSlip = Math.max(0, mem.dodgeSlip - DT * 2)
      if (mem.mirrorAimDir) {
        const md = mem.mirrorAimDir
        desiredYaw = Math.atan2(-md[0], -md[2])
        desiredPitch = Math.atan2(md[1], Math.max(0.001, Math.hypot(md[0], md[2])))
        inp.ads = true
        if (Math.abs(wrapAngle(desiredYaw - mem.aimYaw)) < 0.022 && Math.abs(desiredPitch - mem.aimPitch) < 0.025) {
          wantsFire = true
          mem.mirrorAimDir = null
          this.maybeChat(p, 'bankshot')
        }
      } else if (threatPos && (holdStill || !navTargetPos || params.tactic === 'suppress')) {
        // Watch where the threat was (pre-aim the angle); heavies keep firing into it.
        const dx = threatPos[0] - eye[0]
        const dz = threatPos[2] - eye[2]
        desiredYaw = Math.atan2(-dx, -dz)
        desiredPitch = Math.atan2(threatPos[1] - eye[1], Math.max(0.5, Math.hypot(dx, dz)))
        if (
          params.tactic === 'suppress' &&
          mem.lastSeen &&
          now - mem.lastSeen.at < 2.2 &&
          Math.abs(wrapAngle(desiredYaw - mem.aimYaw)) < 0.2 &&
          mem.burstPauseTimer <= 0
        ) {
          wantsFire = true
          mem.burstTimer -= DT
          if (mem.burstTimer <= 0) {
            mem.burstPauseTimer = params.pauseSec
            mem.burstTimer = params.burstSec
          }
        } else if (mem.burstPauseTimer > 0) {
          mem.burstPauseTimer -= DT
        }
      } else if (navTargetPos) {
        const dx = navTargetPos[0] - p.x
        const dz = navTargetPos[2] - p.z
        if (dx * dx + dz * dz > 0.25) desiredYaw = Math.atan2(-dx, -dz)
      } else {
        const post = this.orders.get(p.id)
        if (post && this.campaignDirective?.enemyDefendPoint && p.team === 'magenta') {
          const d = this.campaignDirective.enemyDefendPoint
          // Holding a post: face the way trouble comes from.
          const fx = p.x - d[0]
          const fz = p.z - d[2]
          if (fx * fx + fz * fz > 4) desiredYaw = Math.atan2(fx, fz)
        }
      }
    }

    const maxStep = ARCHETYPE_PARAMS[archetype].aimSlewRad * this.skill.slewMul * trackingSlewMul * DT
    mem.aimYaw = wrapAngle(mem.aimYaw + Math.max(-maxStep, Math.min(maxStep, wrapAngle(desiredYaw - mem.aimYaw))))
    const pd = desiredPitch - mem.aimPitch
    mem.aimPitch = Math.max(-1.25, Math.min(1.25, mem.aimPitch + Math.max(-maxStep * 0.8, Math.min(maxStep * 0.8, pd))))
    inp.yaw = mem.aimYaw
    inp.pitch = mem.aimPitch
    inp.fire = wantsFire

    // 7. Movement.
    let moveWorldX = 0
    let moveWorldZ = 0
    if (mem.unstuckTimer > 0) {
      mem.unstuckTimer -= DT
      moveWorldX = Math.cos(mem.aimYaw) * mem.unstuckStrafe + Math.sin(mem.aimYaw) * 0.4
      moveWorldZ = -Math.sin(mem.aimYaw) * mem.unstuckStrafe + Math.cos(mem.aimYaw) * 0.4
      inp.jump = p.grounded && this.engine.rng() < 0.12
    } else if (holdStill) {
      // Small shuffle while peeking over low cover; dead still while hidden.
      if (target && peeking && mem.cover < 0 && params.tactic !== 'snipe') {
        mem.strafeTimer -= DT
        if (mem.strafeTimer <= 0) {
          mem.strafeTimer = (0.45 + this.engine.rng() * 0.7) / (params.strafeFreq * 0.5)
          mem.strafeSign = -mem.strafeSign
        }
        moveWorldX = Math.cos(mem.aimYaw) * mem.strafeSign * 0.6
        moveWorldZ = -Math.sin(mem.aimYaw) * mem.strafeSign * 0.6
      }
    } else if (target && navTargetPos === null && p.grounded) {
      // Open-ground duel: strafe and keep the preferred range.
      const dx = target.pos[0] - p.x
      const dz = target.pos[2] - p.z
      const dist = Math.max(0.1, Math.hypot(dx, dz))
      const toX = dx / dist
      const toZ = dz / dist
      let radial = 0
      if (lowHp && params.tactic !== 'rush') radial = -1
      else if (dist > params.preferredDist + 3) radial = 0.85
      else if (dist < params.preferredDist - 3) radial = -0.55
      mem.strafeTimer -= DT
      if (mem.strafeTimer <= 0) {
        mem.strafeTimer = (0.45 + this.engine.rng() * 0.7) / (params.strafeFreq * 0.5)
        mem.strafeSign = -mem.strafeSign
      }
      moveWorldX = toX * radial - toZ * mem.strafeSign * 0.85
      moveWorldZ = toZ * radial + toX * mem.strafeSign * 0.85
    } else if (navTargetPos) {
      const nx = navTargetPos[0] - p.x
      const nz = navTargetPos[2] - p.z
      const nd = Math.max(0.1, Math.hypot(nx, nz))
      moveWorldX = nx / nd
      moveWorldZ = nz / nd
      if (target && (params.tactic === 'rush' || params.tactic === 'flank') && Math.abs(navTargetPos[1] - p.y) < 0.5) {
        // Zig-zag while closing.
        mem.strafeTimer -= DT
        if (mem.strafeTimer <= 0) {
          mem.strafeTimer = 0.3 + this.engine.rng() * 0.35
          mem.strafeSign = -mem.strafeSign
        }
        moveWorldX += (-nz / nd) * mem.strafeSign * 0.55
        moveWorldZ += (nx / nd) * mem.strafeSign * 0.55
      }
      inp.sprint = wantsSprint || !target
      if (navTargetPos[1] > p.y + 0.65 && nd < 3.5 && p.grounded && this.engine.rng() < 0.08) inp.jump = true
    }
    const fwdX = -Math.sin(mem.aimYaw)
    const fwdZ = -Math.cos(mem.aimYaw)
    const rightX = Math.cos(mem.aimYaw)
    const rightZ = -Math.sin(mem.aimYaw)
    inp.forward = Math.max(-1, Math.min(1, moveWorldX * fwdX + moveWorldZ * fwdZ))
    inp.strafe = Math.max(-1, Math.min(1, moveWorldX * rightX + moveWorldZ * rightZ))
    inp.stance = stance
    this.avoidHazards(p, inp)

    // 8. Abilities.
    const justHit = now - p.lastHitTime < 0.35
    if (p.cooldownQ <= 0 && p.abilityQ === 'phase-dash') {
      if ((justHit && p.vestEnergy < p.maxVestEnergy * 0.4) || (p.carryingFlag && target)) inp.useQ = true
      if (params.tactic === 'rush' && target && !mem.rushDashDone) {
        const d = distXZ(p.x, p.z, target.pos[0], target.pos[2])
        if (d > 7 && d < 15) {
          inp.useQ = true
          inp.forward = 1
          mem.rushDashDone = true
        }
      }
      if (params.tactic === 'flank' && target && justHit) inp.useQ = true
    }
    if (!target) mem.rushDashDone = false
    if (p.cooldownE <= 0) {
      if (p.abilityE === 'aegis-barrier' && target && p.grounded && mem.cover < 0 && distXZ(p.x, p.z, target.pos[0], target.pos[2]) > 8) {
        inp.useE = true
      } else if (p.abilityE === 'pulse-radar' && !target && threatPos && this.engine.rng() < 0.02) {
        inp.useE = true
        this.radarSweep(p)
        this.maybeChat(p, 'radar')
      } else if (p.abilityE === 'med-stim' && p.vestEnergy < p.maxVestEnergy * 0.45) {
        inp.useE = true
      }
    }

    // Smart weapon switching by range.
    if (target && this.engine.tick % 30 === mem.thinkTickOffset) {
      const dist = distXZ(p.x, p.z, target.pos[0], target.pos[2])
      if (dist < 10 && p.loadoutWeapons.includes('prism-scatter')) inp.loadoutSlot = p.loadoutWeapons.indexOf('prism-scatter') as 0 | 1 | 2
      else if (dist > 20 && p.loadoutWeapons.includes('rail-lance')) inp.loadoutSlot = p.loadoutWeapons.indexOf('rail-lance') as 0 | 1 | 2
      else if (params.tactic === 'snipe' && dist < 11) inp.loadoutSlot = p.loadoutWeapons.findIndex((w) => !WEAPONS[w].hasScope) as 0 | 1 | 2
      else inp.loadoutSlot = 0
      if (inp.loadoutSlot < 0) inp.loadoutSlot = 0
    }
    if (!target && p.ammo < wdef.magSize * 0.35 && p.reloadTimer <= 0) inp.reload = true
    return inp
  }

  /** Medic: tether to the most hurt ally in range and recharge them. */
  private medicTick(p: PlayerState, mem: BotMemory, eye: Vec3): void {
    let best: PlayerState | null = null
    let bestScore = 0
    for (const a of this.engine.players.values()) {
      if (a.team !== p.team || a.id === p.id || a.vestState !== 'active') continue
      const missing = 1 - a.vestEnergy / a.maxVestEnergy + (a.maxArmor > 0 ? (1 - a.armor / a.maxArmor) * 0.3 : 0)
      if (missing < 0.08) continue
      const d = Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z)
      if (d > 14) continue
      const score = missing * (a.isBoss ? 2 : 1) - d * 0.01
      if (score > bestScore && this.engine.physics.hasLineOfSight(eye, [a.x, a.y + 1.1, a.z], p.team)) {
        best = a
        bestScore = score
      }
    }
    mem.healTargetId = best?.id ?? null
    if (!best) return
    const rate = this.skill.healPerSec * (best.isBoss ? 1.6 : 1)
    this.engine.healPlayer(best, rate * DT, rate * 0.5 * DT)
    this.engine.healBeams.push({
      healerId: p.id,
      targetId: best.id,
      team: p.team,
      from: [p.x, p.y + 1.25, p.z],
      to: [best.x, best.y + 1.1, best.z],
    })
  }

  /** Tactician radar: shares every enemy within range with the squad. */
  private radarSweep(p: PlayerState): void {
    const intel = this.intel[p.team]
    for (const e of this.engine.players.values()) {
      if (e.team === p.team || e.vestState !== 'active') continue
      if (Math.hypot(e.x - p.x, e.z - p.z) > 42) continue
      intel.contacts.set(e.id, { pos: [e.x, e.y + 1.1, e.z], at: this.engine.timeSec })
    }
  }

  /** Low or chest-high sweeping lasers: jump or crouch just before the beam arrives. */
  private avoidHazards(p: PlayerState, inp: PlayerInput): void {
    const defs = this.engine.map.hazards
    if (!defs) return
    for (let i = 0; i < defs.length; i++) {
      const st = this.engine.hazards[i]
      if (!st?.on) continue
      const d = defs[i]
      if (Math.abs(p.y - d.center[1]) > 2) continue
      const rx = p.x - d.center[0]
      const rz = p.z - d.center[2]
      const r = Math.hypot(rx, rz)
      if (r < d.innerRadius - 0.5 || r > d.innerRadius + d.length + 0.5) continue
      const ang = Math.atan2(rz, rx)
      let delta = wrapAngle(ang - st.angle)
      if (d.angularSpeed < 0) delta = -delta
      if (delta < 0) delta += Math.PI * 2
      const t = delta / Math.abs(d.angularSpeed)
      const margin = 0.6 / Math.max(1, Math.abs(d.angularSpeed) * r)
      if (t > 0.35 + margin) continue
      if (d.y < 0.9) {
        if (p.grounded) inp.jump = true
        inp.stance = 'stand'
      } else {
        inp.stance = 'crouch'
        inp.jump = false
        inp.sprint = false
      }
    }
  }

  private nearestAlly(p: PlayerState, pred: (a: PlayerState) => boolean, maxDist: number): PlayerState | null {
    let best: PlayerState | null = null
    let bd = maxDist
    for (const a of this.engine.players.values()) {
      if (a.team !== p.team || a.id === p.id || a.vestState !== 'active' || !pred(a)) continue
      const d = distXZ(p.x, p.z, a.x, a.z)
      if (d < bd) {
        bd = d
        best = a
      }
    }
    return best
  }

  /**
   * Picks a cover spot that hides us from `threat` at crouch (or behind the corner) but lets us
   * shoot back when we stand or step out. `away` prefers spots farther from the threat (retreat).
   */
  private coverFor(p: PlayerState, mem: BotMemory, threat: Vec3, prefDist: number, away: boolean): number {
    if (this.covers.length === 0) return -1
    const threatEye: Vec3 = [threat[0], threat[1] + 0.4, threat[2]]
    const myDist = distXZ(p.x, p.z, threat[0], threat[2])
    const cands: Array<{ i: number; score: number }> = []
    for (let i = 0; i < this.covers.length; i++) {
      const c = this.covers[i]
      if (Math.abs(c.pos[1] - p.y) > 1.2) continue
      const owner = this.coverClaims.get(i)
      if (owner && owner !== p.id) continue
      if (mem.badCover.has(i)) continue
      const dMe = distXZ(p.x, p.z, c.pos[0], c.pos[2])
      if (dMe > 13) continue
      const tx = threat[0] - c.pos[0]
      const tz = threat[2] - c.pos[2]
      const dT = Math.hypot(tx, tz)
      if (dT < 6) continue
      // Advancing or holding: never give up ground to reach cover.
      if (!away && dT > myDist + 3) continue
      // The block must sit between the spot and the threat.
      const facing = (c.normal[0] * tx + c.normal[2] * tz) / Math.max(0.1, dT)
      if (facing > -0.35) continue
      const score = -dMe * 0.8 - Math.abs(dT - prefDist) * 0.45 + (away ? dT * 0.6 : 0) + (i === mem.cover ? 4 : 0) + facing * -2
      cands.push({ i, score })
    }
    cands.sort((a, b) => b.score - a.score)
    const phys = this.engine.physics
    for (const { i } of cands.slice(0, 5)) {
      const c = this.covers[i]
      const hideEye: Vec3 = c.kind === 'low' ? [c.pos[0], c.pos[1] + 0.72, c.pos[2]] : [c.pos[0], c.pos[1] + 1.3, c.pos[2]]
      if (phys.hasLineOfSight(threatEye, hideEye)) continue
      const peekFrom = c.kind === 'corner' && c.peek ? c.peek : c.pos
      if (!phys.hasLineOfSight([peekFrom[0], peekFrom[1] + 1.56, peekFrom[2]], threatEye)) continue
      if (mem.cover >= 0 && mem.cover !== i) this.coverClaims.delete(mem.cover)
      this.coverClaims.set(i, p.id)
      return i
    }
    return mem.cover >= 0 && cands.some((c) => c.i === mem.cover) ? mem.cover : -1
  }

  /** A nav node to the side or behind the threat, preferring ones it cannot see. */
  private flankPoint(p: PlayerState, threat: Vec3): Vec3 | null {
    const ax = p.x - threat[0]
    const az = p.z - threat[2]
    const al = Math.max(0.1, Math.hypot(ax, az))
    let best: Vec3 | null = null
    let bestScore = -Infinity
    const nodes = this.engine.map.navNodes
    const stride = Math.max(1, Math.floor(nodes.length / 90))
    const offset = Math.floor(this.engine.rng() * stride)
    for (let k = offset; k < nodes.length; k += stride) {
      const n = nodes[k]
      if (Math.abs(n.pos[1] - threat[1]) > 2.5) continue
      const bx = n.pos[0] - threat[0]
      const bz = n.pos[2] - threat[2]
      const d = Math.hypot(bx, bz)
      if (d < 7 || d > 18) continue
      const cos = (ax * bx + az * bz) / (al * d)
      if (cos > 0.2) continue // not to the side or behind
      const score = -cos * 6 - Math.abs(d - 11) * 0.3 - distXZ(p.x, p.z, n.pos[0], n.pos[2]) * 0.08
      if (score > bestScore) {
        bestScore = score
        best = n.pos
      }
    }
    return best
  }

  /** Path cost for being seen by the threat at a node (used when flanking). */
  private exposureCost(id: number, threat: Vec3): number {
    const n = this.nodeById.get(id)
    if (!n) return 0
    const d = distXZ(n.pos[0], n.pos[2], threat[0], threat[2])
    if (d > 40) return 0
    return this.engine.physics.hasLineOfSight([threat[0], threat[1] + 0.3, threat[2]], [n.pos[0], n.pos[1] + 1.2, n.pos[2]]) ? 9 : 0
  }

  /** Where to go when nobody is in sight. */
  private idleGoal(p: PlayerState, archetype: BotArchetype, params: ArchetypeParams): Vec3 | null {
    const dir = this.campaignDirective
    if (dir) {
      if (p.team === 'cyan') {
        const escort = dir.escortPlayerId ? this.engine.players.get(dir.escortPlayerId) : null
        if (escort && escort.vestState === 'active') {
          if (distXZ(p.x, p.z, escort.x, escort.z) > 9) return [escort.x, escort.y, escort.z]
          if (dir.allyWaypoint && distXZ(escort.x, escort.z, dir.allyWaypoint[0], dir.allyWaypoint[2]) < 14) return dir.allyWaypoint
          return null
        }
        return dir.allyWaypoint
      }
      const ord = this.orders.get(p.id)
      if (p.isBoss) {
        const human = dir.escortPlayerId ? this.engine.players.get(dir.escortPlayerId) : null
        return ord?.mode === 'hold' ? ord.post : human ? [human.x, human.y, human.z] : ord?.post ?? null
      }
      if (ord?.mode === 'push' || (dir.aggressivePush && archetype !== 'mirror_sniper')) {
        return dir.enemyDefendPoint ?? ord?.post ?? null
      }
      if (ord) return distXZ(p.x, p.z, ord.post[0], ord.post[2]) > 2.5 ? ord.post : null
      return dir.enemyDefendPoint
    }
    return this.chooseObjectiveGoal(p, archetype, params)
  }

  private pickTarget(p: PlayerState, eye: Vec3, mem: BotMemory): { id: string; pos: Vec3; airborne: boolean } | null {
    let best: { id: string; pos: Vec3; score: number; airborne: boolean } | null = null
    const intel = this.intel[p.team]
    const maxRange = p.archetype === 'mirror_sniper' ? 140 : 110
    for (const other of this.engine.players.values()) {
      if (other.team === p.team || other.vestState !== 'active') continue
      // Focus cap: only so many bots may shoot one human at once (more on higher difficulty).
      if (!other.isBot && (this.humanTargetCount.get(other.id) ?? 0) >= this.skill.focusCap && mem.targetId !== other.id) continue
      const targetPos: Vec3 = [other.x, other.y + STANCE_DIMS[other.stance].height * 0.62, other.z]
      const dist = Math.hypot(targetPos[0] - eye[0], targetPos[1] - eye[1], targetPos[2] - eye[2])
      if (dist > maxRange) continue
      if (!this.engine.physics.hasLineOfSight(eye, targetPos, p.team)) continue
      let score = 115 - dist
      if (other.carryingFlag) score += 26
      if (other.id === mem.targetId) score += 10
      // Coordinated focus: help teammates already on a target, and the captain's call.
      score += Math.min(2, this.engagedCount.get(other.id) ?? 0) * 6
      if (intel.focusId === other.id && this.engine.timeSec - intel.focusAt < 3) score += 14
      // Support roles first: medics undo your damage, charging snipers are about to fire.
      if (other.archetype === 'medic') score += 24
      if (other.archetype === 'mirror_sniper') score += 8
      if (!this.campaignDirective && other.isBot) score += 4
      if (!best || score > best.score) best = { id: other.id, pos: targetPos, score, airborne: !other.grounded || other.dashTimer > 0 }
    }
    if (best) {
      if (mem.targetId !== best.id) {
        // Re-acquiring someone we just lost (peeking back out): they were pre-aimed, so react faster.
        const known = mem.lastSeen && mem.lastSeen.id === best.id && this.engine.timeSec - mem.lastSeen.at < 3
        mem.targetId = best.id
        mem.trackedPos = [...best.pos] as Vec3
        mem.dodgeSlip = 0.08
        mem.spottedAt = this.engine.timeSec
        mem.reactionDelaySec = this.rollReaction(ARCHETYPE_PARAMS[p.archetype ?? 'entry']) * (known ? 0.4 : 1)
        mem.errTimer = 0
        mem.aimOvershootYaw = known ? 0 : (this.engine.rng() < 0.5 ? -1 : 1) * (0.04 + this.engine.rng() * 0.05)
      }
      return best
    }
    mem.targetId = null
    return null
  }

  private chooseObjectiveGoal(p: PlayerState, archetype: BotArchetype, params: ArchetypeParams): Vec3 {
    const mode = this.engine.mode
    const enemyTeam: Team = p.team === 'cyan' ? 'magenta' : 'cyan'

    if (mode === 'ctf') {
      if (p.carryingFlag) {
        this.maybeChat(p, 'flag_grab')
        return this.engine.map.flagBases[p.team]
      }
      const ownFlag = this.engine.flags[p.team]
      const enemyFlag = this.engine.flags[enemyTeam]
      if (ownFlag.status !== 'home' && (archetype === 'anchor' || archetype === 'flanker' || this.engine.rng() < 0.55)) {
        return [ownFlag.x, ownFlag.y, ownFlag.z]
      }
      if (archetype === 'anchor' && enemyFlag.status === 'home' && this.engine.rng() < 0.5) {
        this.maybeChat(p, 'defend')
        return this.engine.map.flagBases[p.team]
      }
      return [enemyFlag.x, enemyFlag.y, enemyFlag.z]
    }

    if (mode === 'koth') {
      const k = this.engine.koth
      if (archetype === 'mirror_sniper') {
        const vantages = this.engine.map.navNodes.filter((n) => n.tag === 'upper' || n.tag === 'mirror_vantage')
        if (vantages.length > 0 && this.engine.rng() < 0.55) return vantages[Math.floor(this.engine.rng() * vantages.length)].pos
      }
      if (this.engine.rng() < 0.2) this.maybeChat(p, 'zone_push')
      return [k.x, k.y, k.z]
    }

    if (mode === 'dom') {
      const unowned = this.engine.domZones.filter((z) => z.owner !== p.team)
      const candidates = unowned.length > 0 ? unowned : this.engine.domZones
      let chosen = candidates[0]
      let bestScore = -999
      for (const z of candidates) {
        const d = distXZ(p.x, p.z, z.x, z.z)
        const s = (z.owner === null ? 24 : z.owner === enemyTeam ? 18 : 6) - d + this.engine.rng() * 8
        if (s > bestScore) {
          bestScore = s
          chosen = z
        }
      }
      if (this.engine.rng() < 0.15) this.maybeChat(p, 'zone_push')
      return [chosen.x, chosen.y, chosen.z]
    }

    // TDM: role-driven arena control.
    if (p.vestEnergy / p.maxVestEnergy < params.retreatVestPct) {
      const medic = this.nearestAlly(p, (a) => a.archetype === 'medic', 40)
      return medic ? [medic.x, medic.y, medic.z] : this.engine.map.spawns[p.team][0].pos
    }
    if (archetype === 'mirror_sniper') {
      const spots = this.engine.map.navNodes.filter((n) => n.tag === 'sniper_post' || n.tag === 'upper' || n.tag === 'mirror_vantage')
      if (spots.length > 0) return spots[Math.floor(this.engine.rng() * spots.length)].pos
    }
    let nearestEnemy: PlayerState | null = null
    let nearestDist = 999
    for (const e of this.engine.players.values()) {
      if (e.team === p.team || e.vestState !== 'active') continue
      const d = distXZ(p.x, p.z, e.x, e.z)
      if (d < nearestDist) {
        nearestDist = d
        nearestEnemy = e
      }
    }
    if (nearestEnemy && this.engine.rng() < 0.72) return [nearestEnemy.x, nearestEnemy.y, nearestEnemy.z]
    const nodes = this.engine.map.navNodes
    return nodes[Math.floor(this.engine.rng() * nodes.length)].pos
  }

  private nearestNodeId(x: number, y: number, z: number): number {
    let bestId = this.engine.map.navNodes[0].id
    let bestD = Infinity
    for (const n of this.engine.map.navNodes) {
      const dx = n.pos[0] - x
      const dy = (n.pos[1] - y) * 2.2 // bias toward same floor level
      const dz = n.pos[2] - z
      const d = dx * dx + dy * dy + dz * dz
      if (d < bestD) {
        bestD = d
        bestId = n.id
      }
    }
    return bestId
  }

  private maybeChat(p: PlayerState, category: keyof typeof BOT_CALLOUTS): void {
    if (this.engine.timeSec - this.lastChatAt < 16 || this.chatCount > 10) return
    if (this.engine.rng() > 0.25) return
    const lines = BOT_CALLOUTS[category]
    const text = lines[Math.floor(this.engine.rng() * lines.length)]
    this.lastChatAt = this.engine.timeSec
    this.chatCount++
    const msg: ChatMessage = {
      id: `bot-${this.engine.tick}-${p.id}`,
      at: Date.now(),
      senderId: p.id,
      senderName: p.name,
      team: p.team,
      text,
      isBot: true,
    }
    this.engine.pushChat(msg)
  }
}

export function fillMatchWithBots(
  engine: MatchEngine,
  opts?: { targetPerTeam?: number; squadOverride?: { team: Team; names: string[]; skill?: number } },
): void {
  const perTeam = opts?.targetPerTeam ?? 5
  let cyanCount = 0
  let magentaCount = 0
  const usedNames = new Set<string>()
  for (const p of engine.players.values()) {
    usedNames.add(p.name)
    if (p.team === 'cyan') cyanCount++
    else magentaCount++
  }

  let rosterIdx = 0
  const nextProfile = (): BotRosterProfile => {
    for (let tries = 0; tries < BOT_ROSTER.length; tries++) {
      const prof = BOT_ROSTER[(rosterIdx + tries) % BOT_ROSTER.length]
      if (!usedNames.has(prof.name)) {
        rosterIdx = (rosterIdx + tries + 1) % BOT_ROSTER.length
        usedNames.add(prof.name)
        return prof
      }
    }
    const fallback = BOT_ROSTER[rosterIdx++ % BOT_ROSTER.length]
    return { ...fallback, name: `${fallback.name}_${rosterIdx}` }
  }

  const addForTeam = (team: Team, needed: number) => {
    for (let i = 0; i < needed; i++) {
      const prof = nextProfile()
      const overrideName =
        opts?.squadOverride && opts.squadOverride.team === team
          ? opts.squadOverride.names[i % opts.squadOverride.names.length]
          : undefined
      engine.addPlayer({
        id: `bot-${team}-${i + 1}-${Math.floor(engine.rng() * 9000 + 1000)}`,
        name: overrideName ?? prof.name,
        team,
        isBot: true,
        archetype: prof.archetype,
        rank: prof.rank,
        pingMs: prof.pingMs,
        loadoutWeapons: prof.preferredWeapons,
        abilityQ: prof.abilityQ,
        abilityE: prof.abilityE,
      })
    }
  }

  if (cyanCount < perTeam) addForTeam('cyan', perTeam - cyanCount)
  if (magentaCount < perTeam) addForTeam('magenta', perTeam - magentaCount)
}
