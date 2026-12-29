/**
 * Headless player pilot: drives the human slot of a campaign mission the way an
 * ordinary player would, so `bun run sim` can measure how hard each mission is.
 * It follows the objective marker over the nav graph, fights what it can see with a
 * human reaction time and aim error, heals when low and reloads between fights.
 * It is a measuring tool: nothing in the shipped client imports it.
 */
import type { MatchEngine } from './engine'
import { DT } from './engine'
import type { NavNode } from './maps'
import { STANCE_DIMS } from './physics'
import { createIdleInput, type PlayerInput, type PlayerState, type Vec3 } from './types'
import { WEAPONS } from './weapons'

export interface PilotSkill {
  label: string
  /** Seconds from first seeing an enemy to the first trigger pull. */
  reactionSec: number
  /** Standard deviation of the aim error, in radians, once settled on a target. */
  aimErrorRad: number
  /** Extra error on the first flick onto a new target, decays over ~0.4 s. */
  flickErrorRad: number
  /** Maximum turn rate (rad/s). */
  turnRate: number
}

export const PILOT_SKILLS: Record<'casual' | 'average' | 'skilled', PilotSkill> = {
  casual: { label: 'casual', reactionSec: 0.42, aimErrorRad: 0.05, flickErrorRad: 0.16, turnRate: 5.5 },
  average: { label: 'average', reactionSec: 0.3, aimErrorRad: 0.032, flickErrorRad: 0.12, turnRate: 7.5 },
  skilled: { label: 'skilled', reactionSec: 0.22, aimErrorRad: 0.018, flickErrorRad: 0.08, turnRate: 10 },
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

/** Plain A* over a map's nav graph. Returns node ids from start to goal (inclusive). */
export function navPath(nodes: readonly NavNode[], startId: number, goalId: number): number[] {
  if (startId === goalId) return [goalId]
  const byId = new Map<number, NavNode>()
  for (const n of nodes) byId.set(n.id, n)
  const goal = byId.get(goalId)
  if (!goal) return [startId]
  const h = (n: NavNode) => Math.hypot(n.pos[0] - goal.pos[0], n.pos[1] - goal.pos[1], n.pos[2] - goal.pos[2])
  const open = new Set<number>([startId])
  const came = new Map<number, number>()
  const g = new Map<number, number>([[startId, 0]])
  const f = new Map<number, number>([[startId, h(byId.get(startId)!)]])
  let guard = 0
  while (open.size > 0 && guard++ < 600) {
    let cur = -1
    let best = Infinity
    for (const id of open) {
      const v = f.get(id) ?? Infinity
      if (v < best) {
        best = v
        cur = id
      }
    }
    if (cur === goalId) {
      const out = [cur]
      while (came.has(cur)) {
        cur = came.get(cur)!
        out.unshift(cur)
      }
      return out
    }
    open.delete(cur)
    const node = byId.get(cur)
    if (!node) continue
    for (const nb of node.neighbors) {
      const nn = byId.get(nb)
      if (!nn) continue
      const t = (g.get(cur) ?? Infinity) + Math.hypot(nn.pos[0] - node.pos[0], nn.pos[1] - node.pos[1], nn.pos[2] - node.pos[2])
      if (t < (g.get(nb) ?? Infinity)) {
        came.set(nb, cur)
        g.set(nb, t)
        f.set(nb, t + h(nn))
        open.add(nb)
      }
    }
  }
  return [goalId]
}

export function nearestNavNode(nodes: readonly NavNode[], x: number, y: number, z: number): NavNode {
  let best = nodes[0]
  let bestD = Infinity
  for (const n of nodes) {
    const dx = n.pos[0] - x
    const dy = (n.pos[1] - y) * 2.2
    const dz = n.pos[2] - z
    const d = dx * dx + dy * dy + dz * dz
    if (d < bestD) {
      bestD = d
      best = n
    }
  }
  return best
}

export class PlayerPilot {
  private path: number[] = []
  private pathIdx = 0
  private repath = 0
  private goalKey = ''
  private targetId: string | null = null
  private spottedAt = -10
  private aimYaw: number
  private aimPitch = 0
  private errYaw = 0
  private errPitch = 0
  private errTimer = 0
  private flick = 0
  private strafeSign = 1
  private strafeTimer = 0.6
  private lastPos: Vec3
  private stuckTimer = 0
  private unstick = 0
  private crouchTimer = 0
  private nodes: readonly NavNode[]
  private byId = new Map<number, NavNode>()

  constructor(
    private engine: MatchEngine,
    readonly playerId: string,
    private skill: PilotSkill,
    private rng: () => number,
  ) {
    const p = engine.players.get(playerId)!
    this.aimYaw = p.yaw
    this.lastPos = [p.x, p.y, p.z]
    this.nodes = engine.map.navNodes
    for (const n of this.nodes) this.byId.set(n.id, n)
  }

  private gauss(): number {
    const u = Math.max(1e-6, this.rng())
    const v = this.rng()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }

  private visibleEnemy(p: PlayerState, eye: Vec3): PlayerState | null {
    let best: PlayerState | null = null
    let bestScore = Infinity
    for (const o of this.engine.players.values()) {
      if (o.team === p.team || o.vestState !== 'active') continue
      const tp: Vec3 = [o.x, o.y + STANCE_DIMS[o.stance].height * 0.62, o.z]
      const d = Math.hypot(tp[0] - eye[0], tp[1] - eye[1], tp[2] - eye[2])
      if (d > 95) continue
      if (!this.engine.physics.hasLineOfSight(eye, tp, p.team)) continue
      // Players shoot what is close and in front of them first.
      const yawTo = Math.atan2(-(tp[0] - eye[0]), -(tp[2] - eye[2]))
      const off = Math.abs(wrapAngle(yawTo - this.aimYaw))
      // Read the HUD like a player would: medics first, and never waste fire on a shielded boss.
      if (o.isBoss && o.invulnTimer > 0) continue
      const score = d + off * 9 - (o.id === this.targetId ? 6 : 0) - (o.archetype === 'medic' ? 14 : 0)
      if (score < bestScore) {
        bestScore = score
        best = o
      }
    }
    return best
  }

  computeInput(): PlayerInput {
    const inp = createIdleInput()
    const p = this.engine.players.get(this.playerId)
    if (!p || p.vestState !== 'active') {
      this.path = []
      this.targetId = null
      return inp
    }
    inp.loadoutSlot = p.loadoutSlot
    const story = this.engine.storyHud
    const eye: Vec3 = [p.x, p.y + STANCE_DIMS[p.stance].eye, p.z]

    // Perception at 15 Hz.
    let target: PlayerState | null = this.targetId ? this.engine.players.get(this.targetId) ?? null : null
    if (target && target.vestState !== 'active') target = null
    if (this.engine.tick % 4 === 0) {
      const seen = this.visibleEnemy(p, eye)
      if (seen && seen.id !== this.targetId) {
        this.spottedAt = this.engine.timeSec
        this.flick = 1
        this.errTimer = 0
      }
      target = seen
      this.targetId = seen?.id ?? null
    }

    // Objective position from the mission HUD.
    const wp = story?.waypoint ?? null
    const radius = story?.waypointRadius ?? 6
    const kind = story?.stageKind ?? 'reach'
    const holdKinds = kind === 'hold' || (kind as string) === 'capture' || (kind as string) === 'escort' || (kind as string) === 'survive'
    const distToWp = wp ? Math.hypot(p.x - wp[0], p.z - wp[2]) : 0
    const insideZone = Boolean(wp) && distToWp <= radius * 0.7 && Math.abs(p.y - (wp ? wp[1] : 0)) < 3

    // Navigation target.
    let moveTo: Vec3 | null = null
    if (wp && !(holdKinds && insideZone)) {
      const key = `${Math.round(wp[0] / 3)},${Math.round(wp[1])},${Math.round(wp[2] / 3)}`
      this.repath -= DT
      if (key !== this.goalKey || this.repath <= 0 || this.pathIdx >= this.path.length) {
        this.goalKey = key
        this.repath = 1.2
        let s = nearestNavNode(this.nodes, p.x, p.y, p.z)
        // Halfway up a ramp the nearest node is the one at the bottom: re-plan from the node we are climbing to.
        const pending = this.pathIdx < this.path.length ? this.byId.get(this.path[this.pathIdx]) : undefined
        const startOnPending = Boolean(pending) && Math.abs(s.pos[1] - p.y) > 0.35
        if (startOnPending && pending) s = pending
        const gNode = nearestNavNode(this.nodes, wp[0], wp[1], wp[2])
        this.path = navPath(this.nodes, s.id, gNode.id)
        this.pathIdx = startOnPending ? 0 : this.path.length > 1 ? 1 : 0
      }
      const node = this.byId.get(this.path[Math.min(this.pathIdx, this.path.length - 1)])
      if (node) {
        const d = Math.hypot(p.x - node.pos[0], p.z - node.pos[2])
        if (d < 1.6 && Math.abs(p.y - node.pos[1]) < 1.9) this.pathIdx++
        if (this.pathIdx >= this.path.length) moveTo = wp
        else {
          const n2 = this.byId.get(this.path[this.pathIdx])
          moveTo = n2 ? n2.pos : wp
        }
      }
      // Close and nothing in between: walk straight at the objective.
      if (distToWp < 9 && Math.abs(p.y - wp[1]) < 1.2) moveTo = wp
    }

    // Aim.
    let desiredYaw = this.aimYaw
    let desiredPitch = 0
    if (target) {
      const tp: Vec3 = [target.x, target.y + STANCE_DIMS[target.stance].height * 0.62, target.z]
      const dx = tp[0] - eye[0]
      const dy = tp[1] - eye[1]
      const dz = tp[2] - eye[2]
      const horiz = Math.max(0.01, Math.hypot(dx, dz))
      this.errTimer -= DT
      if (this.errTimer <= 0) {
        this.errTimer = 0.28 + this.rng() * 0.2
        const sigma = this.skill.aimErrorRad * (1 + Math.min(1.2, Math.hypot(target.vx, target.vz) / 7))
        this.errYaw = this.gauss() * sigma
        this.errPitch = this.gauss() * sigma * 0.6
      }
      this.flick = Math.max(0, this.flick - DT * 2.6)
      const flickErr = this.flick * this.skill.flickErrorRad
      desiredYaw = Math.atan2(-dx, -dz) + this.errYaw + flickErr
      desiredPitch = Math.atan2(dy, horiz) + this.errPitch
      const wdef = WEAPONS[p.weapon]
      inp.ads = horiz > 12 && wdef.adsSpread < wdef.hipSpread
      const reacted = this.engine.timeSec - this.spottedAt >= this.skill.reactionSec
      const onTarget = Math.abs(wrapAngle(desiredYaw - this.aimYaw)) < 0.06 && Math.abs(desiredPitch - this.aimPitch) < 0.08
      inp.fire = reacted && onTarget
    } else if (moveTo) {
      const dx = moveTo[0] - p.x
      const dz = moveTo[2] - p.z
      if (dx * dx + dz * dz > 0.2) desiredYaw = Math.atan2(-dx, -dz)
    }
    const maxStep = this.skill.turnRate * DT
    this.aimYaw = wrapAngle(this.aimYaw + Math.max(-maxStep, Math.min(maxStep, wrapAngle(desiredYaw - this.aimYaw))))
    this.aimPitch += Math.max(-maxStep, Math.min(maxStep, desiredPitch - this.aimPitch))
    inp.yaw = this.aimYaw
    inp.pitch = this.aimPitch

    // Movement.
    let mx = 0
    let mz = 0
    if (moveTo) {
      const dx = moveTo[0] - p.x
      const dz = moveTo[2] - p.z
      const d = Math.max(0.1, Math.hypot(dx, dz))
      mx = dx / d
      mz = dz / d
      if (moveTo[1] > p.y + 0.6 && d < 3.2 && p.grounded && this.rng() < 0.06) inp.jump = true
    }
    const climbing = Boolean(moveTo) && Math.abs((moveTo as Vec3)[1] - p.y) > 0.5
    if (target && !climbing) {
      // Fighting: keep moving toward the objective at a walk and strafe to spoil enemy aim.
      this.strafeTimer -= DT
      if (this.strafeTimer <= 0) {
        this.strafeTimer = 0.45 + this.rng() * 0.6
        this.strafeSign = -this.strafeSign
      }
      const tx = target.x - p.x
      const tz = target.z - p.z
      const td = Math.max(0.1, Math.hypot(tx, tz))
      const sx = (-tz / td) * this.strafeSign
      const sz = (tx / td) * this.strafeSign
      const lowHp = p.vestEnergy < p.maxVestEnergy * 0.35
      const objW = moveTo ? (lowHp ? 0.2 : 0.55) : 0
      const back = lowHp ? -0.6 : td > 22 ? 0.4 : td < 8 ? -0.3 : 0
      mx = mx * objW + sx * 0.8 + (tx / td) * back
      mz = mz * objW + sz * 0.8 + (tz / td) * back
    } else if (holdKinds && insideZone) {
      this.strafeTimer -= DT
      if (this.strafeTimer <= 0) {
        this.strafeTimer = 0.8 + this.rng() * 0.8
        this.strafeSign = -this.strafeSign
      }
      if (wp) {
        const tx = wp[0] - p.x
        const tz = wp[2] - p.z
        mx = tx * 0.15 + this.strafeSign * 0.3
        mz = tz * 0.15
      }
    }

    // Unstick.
    this.stuckTimer += DT
    if (this.stuckTimer >= 0.8) {
      const moved = Math.hypot(p.x - this.lastPos[0], p.z - this.lastPos[2])
      this.lastPos = [p.x, p.y, p.z]
      this.stuckTimer = 0
      if (moved < 0.4 && moveTo && !target) {
        // Low overhang ahead (a crouch gate)? Crouch through it, like a player would.
        const fx = -Math.sin(this.aimYaw)
        const fz = -Math.cos(this.aimYaw)
        const head: Vec3 = [p.x, p.y + 1.5, p.z]
        const knee: Vec3 = [p.x, p.y + 0.5, p.z]
        const blockedHigh = !this.engine.physics.hasLineOfSight(head, [p.x + fx * 1.4, p.y + 1.5, p.z + fz * 1.4])
        const clearLow = this.engine.physics.hasLineOfSight(knee, [p.x + fx * 1.4, p.y + 0.5, p.z + fz * 1.4])
        if (blockedHigh && clearLow) this.crouchTimer = 1.6
        else {
          this.unstick = 0.6
          this.strafeSign = this.rng() < 0.5 ? -1 : 1
          this.path = []
        }
      }
    }
    if (this.crouchTimer > 0) {
      this.crouchTimer -= DT
      inp.stance = 'crouch'
    }
    if (this.unstick > 0) {
      this.unstick -= DT
      const rx = Math.cos(this.aimYaw) * this.strafeSign
      const rz = -Math.sin(this.aimYaw) * this.strafeSign
      mx = mx * 0.4 + rx
      mz = mz * 0.4 + rz
      if (p.grounded && this.rng() < 0.1) inp.jump = true
    }

    const fwdX = -Math.sin(this.aimYaw)
    const fwdZ = -Math.cos(this.aimYaw)
    const rightX = Math.cos(this.aimYaw)
    const rightZ = -Math.sin(this.aimYaw)
    inp.forward = Math.max(-1, Math.min(1, mx * fwdX + mz * fwdZ))
    inp.strafe = Math.max(-1, Math.min(1, mx * rightX + mz * rightZ))
    inp.sprint = !target && Boolean(moveTo) && inp.forward > 0.5 && this.crouchTimer <= 0

    // Abilities and reloads.
    if (p.abilityE === 'med-stim' && p.cooldownE <= 0 && p.vestEnergy < p.maxVestEnergy * 0.45) inp.useE = true
    if (p.abilityQ === 'med-stim' && p.cooldownQ <= 0 && p.vestEnergy < p.maxVestEnergy * 0.45) inp.useQ = true
    const wdef = WEAPONS[p.weapon]
    if (!target && p.ammo < wdef.magSize * 0.4 && p.reloadTimer <= 0) inp.reload = true
    return inp
  }
}
