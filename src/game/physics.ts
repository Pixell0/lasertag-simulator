import type {
  Collider,
  KinematicCharacterController,
  RigidBody,
  World as RapierWorld,
} from '@dimforge/rapier3d-simd-compat'
import type { ArenaMapDef, MirrorWall } from './maps'
import type { Stance, Team, Vec3 } from './types'

export let RAPIER: typeof import('@dimforge/rapier3d-simd-compat').default
let initPromise: Promise<void> | null = null

/** Lazily loads and initializes the Rapier3D SIMD WASM module once. */
export function initPhysics(): Promise<void> {
  if (!initPromise) {
    initPromise = import('@dimforge/rapier3d-simd-compat').then(async (mod) => {
      RAPIER = mod.default
      await RAPIER.init()
    })
  }
  return initPromise
}

export const STANCE_DIMS: Record<Stance, { height: number; eye: number; radius: number }> = {
  stand: { height: 1.76, eye: 1.56, radius: 0.38 },
  crouch: { height: 0.84, eye: 0.68, radius: 0.3 },
  prone: { height: 0.48, eye: 0.34, radius: 0.24 },
}

export const PLAYER_RADIUS = STANCE_DIMS.stand.radius
export const PLAYER_HEIGHT = STANCE_DIMS.stand.height
export const PLAYER_EYE_HEIGHT = STANCE_DIMS.stand.eye
export const GRAVITY = 23.0

export type ColliderTag =
  | { kind: 'world' }
  | { kind: 'mirror'; mirrorId: string; normal: Vec3 }
  | { kind: 'shield'; barrierId: number; team: Team }
  | { kind: 'player'; playerId: string; team: Team }

export interface QuatXYZW {
  x: number
  y: number
  z: number
  w: number
}

/** Euler YXZ (yaw around Y, then pitch around local X, then roll around local Z) to quaternion. */
export function eulerYXZToQuat(rx = 0, ry = 0, rz = 0): QuatXYZW {
  const c1 = Math.cos(rx / 2)
  const s1 = Math.sin(rx / 2)
  const c2 = Math.cos(ry / 2)
  const s2 = Math.sin(ry / 2)
  const c3 = Math.cos(rz / 2)
  const s3 = Math.sin(rz / 2)
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 - s1 * s2 * c3,
    w: c1 * c2 * c3 + s1 * s2 * s3,
  }
}

export function lookDir(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch)
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp]
}

export function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2])
  if (len < 1e-8) return [0, 0, -1]
  return [v[0] / len, v[1] / len, v[2] / len]
}

export function reflect3(dir: Vec3, normal: Vec3): Vec3 {
  const dot = dir[0] * normal[0] + dir[1] * normal[1] + dir[2] * normal[2]
  return normalize3([
    dir[0] - 2 * dot * normal[0],
    dir[1] - 2 * dot * normal[1],
    dir[2] - 2 * dot * normal[2],
  ])
}

export interface LaserTraceHit {
  kind: 'wall' | 'mirror' | 'shield' | 'player'
  point: Vec3
  normal: Vec3
  distance: number
  playerId?: string
  barrierId?: number
  mirrorId?: string
}

export interface LaserTraceResult {
  segments: Array<{ from: Vec3; to: Vec3; bounceIndex: number }>
  hit: LaserTraceHit | null
  bounces: number
}

interface PlayerPhysicsEntry {
  body: RigidBody
  collider: Collider
  ctrl: KinematicCharacterController
  team: Team
  stance: Stance
  height: number
  radiusMul: number
}

interface RotatingShieldBody {
  body: RigidBody
  collider: Collider
  index: number
}

/**
 * Wraps a Rapier3D World for one arena: static architecture, angled mirrors,
 * moving reactor cover shields, deployable Aegis barriers, Holo-Decoys,
 * dynamic stance-resizing kinematic player capsules (stand/crouch/prone),
 * and multi-bounce laser raycasts.
 */
export class ArenaPhysics {
  readonly world: RapierWorld
  readonly ground: RigidBody
  readonly map: ArenaMapDef
  private tags = new Map<number, ColliderTag>()
  private players = new Map<string, PlayerPhysicsEntry>()
  private barriers = new Map<number, { body: RigidBody; collider: Collider; team: Team }>()
  private rotatingShields: RotatingShieldBody[] = []

  constructor(map: ArenaMapDef) {
    if (!RAPIER) throw new Error('Call initPhysics() before constructing ArenaPhysics.')
    this.map = map
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 })
    this.world.timestep = 1 / 60
    this.ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed())

    for (const b of map.blocks) {
      if (b.collidable === false) continue
      const desc = RAPIER.ColliderDesc.cuboid(
        Math.max(0.05, b.w / 2),
        Math.max(0.05, b.h / 2),
        Math.max(0.05, b.d / 2),
      )
        .setTranslation(b.x, b.y, b.z)
        .setRotation(eulerYXZToQuat(b.rx ?? 0, b.ry ?? 0, b.rz ?? 0))
        .setFriction(0.6)
      const col = this.world.createCollider(desc, this.ground)
      this.tags.set(col.handle, { kind: 'world' })
    }

    // Solid invisible ceiling boundary so players & bots can NEVER launch or clip into roofs/rafters
    const bw = map.bounds.maxX - map.bounds.minX + 12
    const bd = map.bounds.maxZ - map.bounds.minZ + 12
    const ceilY = Math.min(12.2, map.bounds.maxY)
    const ceilCol = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(bw / 2, 0.6, bd / 2).setTranslation(
        (map.bounds.minX + map.bounds.maxX) / 2,
        ceilY + 0.6,
        (map.bounds.minZ + map.bounds.maxZ) / 2,
      ),
      this.ground,
    )
    this.tags.set(ceilCol.handle, { kind: 'world' })

    for (const m of map.mirrors) {
      const desc = RAPIER.ColliderDesc.cuboid(m.w / 2, m.h / 2, m.thickness / 2)
        .setTranslation(m.x, m.y, m.z)
        .setRotation(eulerYXZToQuat(0, m.yaw, 0))
      const col = this.world.createCollider(desc, this.ground)
      this.tags.set(col.handle, { kind: 'mirror', mirrorId: m.id, normal: [...m.normal] as Vec3 })
    }

    if (map.rotatingShields) {
      const def = map.rotatingShields
      for (let i = 0; i < def.count; i++) {
        const angle = (i / def.count) * Math.PI * 2
        const x = Math.cos(angle) * def.radius
        const z = Math.sin(angle) * def.radius
        const body = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.kinematicPositionBased()
            .setTranslation(x, def.y, z)
            .setRotation(eulerYXZToQuat(0, -angle + Math.PI / 2, 0)),
        )
        const col = this.world.createCollider(
          RAPIER.ColliderDesc.cuboid(def.w / 2, def.h / 2, def.d / 2),
          body,
        )
        this.tags.set(col.handle, { kind: 'world' })
        this.rotatingShields.push({ body, collider: col, index: i })
      }
    }

    this.world.step()
  }

  updateRotatingShields(shieldAngle: number): void {
    const def = this.map.rotatingShields
    if (!def || this.rotatingShields.length === 0) return
    for (const rs of this.rotatingShields) {
      const angle = shieldAngle + (rs.index / def.count) * Math.PI * 2
      const x = Math.cos(angle) * def.radius
      const z = Math.sin(angle) * def.radius
      rs.body.setNextKinematicTranslation({ x, y: def.y, z })
      rs.body.setNextKinematicRotation(eulerYXZToQuat(0, -angle + Math.PI / 2, 0))
    }
  }

  addPlayer(
    playerId: string,
    team: Team,
    x: number,
    y: number,
    z: number,
    stance: Stance = 'stand',
    radiusMul = 1.0,
  ): void {
    if (this.players.has(playerId)) this.removePlayer(playerId)
    const dims = STANCE_DIMS[stance]
    const rad = Math.min(dims.radius * radiusMul, dims.height * 0.44)
    const half = Math.max(0.02, dims.height / 2 - rad)
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + dims.height / 2, z),
    )
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(half, rad).setFriction(0),
      body,
    )
    const ctrl = this.world.createCharacterController(0.025)
    ctrl.enableAutostep(0.42, 0.18, true)
    ctrl.enableSnapToGround(0.36)
    ctrl.setMaxSlopeClimbAngle((54 * Math.PI) / 180)
    ctrl.setMinSlopeSlideAngle((60 * Math.PI) / 180)
    ctrl.setSlideEnabled(true)

    this.tags.set(collider.handle, { kind: 'player', playerId, team })
    this.players.set(playerId, { body, collider, ctrl, team, stance, height: dims.height, radiusMul })
  }

  /**
   * Dynamically resizes a player's Rapier capsule collider for Stand / Crouch / Prone,
   * verifying upward ceiling clearance before growing taller so players never clip into overhangs!
   */
  setPlayerStance(playerId: string, desired: Stance): Stance {
    const entry = this.players.get(playerId)
    if (!entry) return desired
    if (entry.stance === desired) return desired

    const nextDims = STANCE_DIMS[desired]
    const cur = entry.body.translation()
    const feetY = cur.y - entry.height / 2

    if (nextDims.height > entry.height) {
      // Check upward headroom at 5 footprint points so standing under a crouch gate stays safe
      const needHeight = nextDims.height - 0.08
      const offsets: Array<[number, number]> = [
        [0, 0],
        [nextDims.radius * 0.72, 0],
        [-nextDims.radius * 0.72, 0],
        [0, nextDims.radius * 0.72],
        [0, -nextDims.radius * 0.72],
      ]
      for (const [ox, oz] of offsets) {
        const ray = new RAPIER.Ray({ x: cur.x + ox, y: feetY + 0.25, z: cur.z + oz }, { x: 0, y: 1, z: 0 })
        const hit = this.world.castRay(ray, Math.max(0.1, needHeight - 0.25), true, undefined, undefined, undefined, undefined, (col) => {
          const tag = this.tags.get(col.handle)
          if (!tag) return true
          if (tag.kind === 'player') return false
          if (tag.kind === 'shield' && tag.team === entry.team) return false
          return true
        })
        if (hit !== null) {
          // Blocked above: if trying stand from prone, try crouch as intermediate
          if (desired === 'stand' && entry.stance === 'prone') {
            return this.setPlayerStance(playerId, 'crouch')
          }
          return entry.stance
        }
      }
    }

    // Replace capsule collider cleanly keeping feet pinned at feetY
    this.tags.delete(entry.collider.handle)
    this.world.removeCollider(entry.collider, false)
    const rad = Math.min(nextDims.radius * entry.radiusMul, nextDims.height * 0.44)
    const half = Math.max(0.02, nextDims.height / 2 - rad)
    const newCol = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(half, rad).setFriction(0),
      entry.body,
    )
    this.tags.set(newCol.handle, { kind: 'player', playerId, team: entry.team })
    entry.collider = newCol
    entry.stance = desired
    entry.height = nextDims.height
    const newCenterY = feetY + nextDims.height / 2
    entry.body.setTranslation({ x: cur.x, y: newCenterY, z: cur.z }, true)
    entry.body.setNextKinematicTranslation({ x: cur.x, y: newCenterY, z: cur.z })
    return desired
  }

  removePlayer(playerId: string): void {
    const entry = this.players.get(playerId)
    if (!entry) return
    this.tags.delete(entry.collider.handle)
    this.world.removeCharacterController(entry.ctrl)
    this.world.removeRigidBody(entry.body)
    this.players.delete(playerId)
  }

  teleportPlayer(playerId: string, x: number, y: number, z: number): void {
    const entry = this.players.get(playerId)
    if (!entry) return
    entry.body.setTranslation({ x, y: y + entry.height / 2, z }, true)
    entry.body.setNextKinematicTranslation({ x, y: y + entry.height / 2, z })
  }

  movePlayer(
    playerId: string,
    dx: number,
    dy: number,
    dz: number,
  ): { x: number; y: number; z: number; grounded: boolean } {
    const entry = this.players.get(playerId)
    if (!entry) return { x: 0, y: 0, z: 0, grounded: false }

    entry.ctrl.computeColliderMovement(
      entry.collider,
      { x: dx, y: dy, z: dz },
      undefined,
      undefined,
      (col) => {
        const tag = this.tags.get(col.handle)
        if (!tag) return true
        // Players pass cleanly past other players in movement KCC (no ramp deadlocks or KCC overlap stalls; lasers still hit enemy capsules!)
        if (tag.kind === 'player') return false
        if (tag.kind === 'shield' && tag.team === entry.team) return false
        return true
      },
    )

    const moved = entry.ctrl.computedMovement()
    const cur = entry.body.translation()
    const nx = cur.x + moved.x
    const ny = cur.y + moved.y
    const nz = cur.z + moved.z
    entry.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz })
    return {
      x: nx,
      y: ny - entry.height / 2,
      z: nz,
      grounded: entry.ctrl.computedGrounded(),
    }
  }

  addBarrier(barrierId: number, team: Team, x: number, y: number, z: number, yaw: number, w: number, h: number): void {
    this.removeBarrier(barrierId)
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(x, y + h / 2, z)
        .setRotation(eulerYXZToQuat(0, yaw, 0)),
    )
    const collider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, 0.14), body)
    this.tags.set(collider.handle, { kind: 'shield', barrierId, team })
    this.barriers.set(barrierId, { body, collider, team })
  }

  removeBarrier(barrierId: number): void {
    const b = this.barriers.get(barrierId)
    if (!b) return
    this.tags.delete(b.collider.handle)
    this.world.removeRigidBody(b.body)
    this.barriers.delete(barrierId)
  }

  step(): void {
    this.world.step()
  }

  castLaser(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
    opts: {
      shooterId: string
      shooterTeam: Team
      maxBounces: number
      bounceAnyWall?: boolean
      pierceShield?: boolean
      ignoreDisabledIds?: Set<string>
    },
  ): LaserTraceResult {
    const segments: Array<{ from: Vec3; to: Vec3; bounceIndex: number }> = []
    let curOrigin: Vec3 = [...origin]
    let curDir = normalize3(direction)
    let remaining = maxDistance
    let bounces = 0

    for (let step = 0; step <= opts.maxBounces; step++) {
      if (remaining <= 0.05) break
      const ray = new RAPIER.Ray(
        { x: curOrigin[0], y: curOrigin[1], z: curOrigin[2] },
        { x: curDir[0], y: curDir[1], z: curDir[2] },
      )

      const hit = this.world.castRayAndGetNormal(
        ray,
        remaining,
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        (col) => {
          const tag = this.tags.get(col.handle)
          if (!tag) return true
          if (tag.kind === 'player' && tag.playerId === opts.shooterId) return false
          if (tag.kind === 'player' && tag.team === opts.shooterTeam) return false
          if (tag.kind === 'player' && opts.ignoreDisabledIds?.has(tag.playerId)) return false
          if (tag.kind === 'shield' && tag.team === opts.shooterTeam) return false
          if (tag.kind === 'shield' && opts.pierceShield) return false
          return true
        },
      )

      if (!hit) {
        const end: Vec3 = [
          curOrigin[0] + curDir[0] * remaining,
          curOrigin[1] + curDir[1] * remaining,
          curOrigin[2] + curDir[2] * remaining,
        ]
        segments.push({ from: curOrigin, to: end, bounceIndex: step })
        return { segments, hit: null, bounces }
      }

      const t = hit.timeOfImpact
      const pt: Vec3 = [
        curOrigin[0] + curDir[0] * t,
        curOrigin[1] + curDir[1] * t,
        curOrigin[2] + curDir[2] * t,
      ]
      const rawNormal: Vec3 = normalize3([hit.normal.x, hit.normal.y, hit.normal.z])
      const tag = this.tags.get(hit.collider.handle) ?? { kind: 'world' as const }

      segments.push({ from: curOrigin, to: pt, bounceIndex: step })
      remaining -= t

      if (tag.kind === 'mirror' && step < opts.maxBounces) {
        const n = rawNormal
        curDir = reflect3(curDir, n)
        curOrigin = [pt[0] + n[0] * 0.03, pt[1] + n[1] * 0.03, pt[2] + n[2] * 0.03]
        bounces++
        continue
      }

      if (tag.kind === 'world' && opts.bounceAnyWall && step < opts.maxBounces) {
        curDir = reflect3(curDir, rawNormal)
        curOrigin = [pt[0] + rawNormal[0] * 0.03, pt[1] + rawNormal[1] * 0.03, pt[2] + rawNormal[2] * 0.03]
        bounces++
        continue
      }

      if (tag.kind === 'player') {
        return {
          segments,
          bounces,
          hit: { kind: 'player', point: pt, normal: rawNormal, distance: maxDistance - remaining, playerId: tag.playerId },
        }
      }
      if (tag.kind === 'shield') {
        return {
          segments,
          bounces,
          hit: { kind: 'shield', point: pt, normal: rawNormal, distance: maxDistance - remaining, barrierId: tag.barrierId },
        }
      }
      if (tag.kind === 'mirror') {
        return {
          segments,
          bounces,
          hit: { kind: 'mirror', point: pt, normal: rawNormal, distance: maxDistance - remaining, mirrorId: tag.mirrorId },
        }
      }
      return {
        segments,
        bounces,
        hit: { kind: 'wall', point: pt, normal: rawNormal, distance: maxDistance - remaining },
      }
    }

    return { segments, hit: null, bounces }
  }

  hasLineOfSight(from: Vec3, to: Vec3, shooterTeam?: Team): boolean {
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    const dz = to[2] - from[2]
    const dist = Math.hypot(dx, dy, dz)
    if (dist < 0.2) return true
    const ray = new RAPIER.Ray(
      { x: from[0], y: from[1], z: from[2] },
      { x: dx / dist, y: dy / dist, z: dz / dist },
    )
    const hit = this.world.castRay(
      ray,
      dist - 0.15,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (col) => {
        const tag = this.tags.get(col.handle)
        if (!tag) return true
        if (tag.kind === 'player') return false
        if (tag.kind === 'shield' && shooterTeam && tag.team === shooterTeam) return false
        return true
      },
    )
    return hit === null
  }

  findMirrorBankshot(
    from: Vec3,
    targetPos: Vec3,
    shooterId: string,
    shooterTeam: Team,
    targetId: string,
  ): { dir: Vec3; mirror: MirrorWall } | null {
    for (const m of this.map.mirrors) {
      const n = m.normal
      const dFrom = (from[0] - m.x) * n[0] + (from[1] - m.y) * n[1] + (from[2] - m.z) * n[2]
      const dTarget = (targetPos[0] - m.x) * n[0] + (targetPos[1] - m.y) * n[1] + (targetPos[2] - m.z) * n[2]
      if (dFrom * dTarget <= 0.05) continue

      const virtualTarget: Vec3 = [
        targetPos[0] - 2 * dTarget * n[0],
        targetPos[1] - 2 * dTarget * n[1],
        targetPos[2] - 2 * dTarget * n[2],
      ]
      const dir = normalize3([
        virtualTarget[0] - from[0],
        virtualTarget[1] - from[1],
        virtualTarget[2] - from[2],
      ])
      const trace = this.castLaser(from, dir, 105, {
        shooterId,
        shooterTeam,
        maxBounces: 1,
      })
      if (trace.bounces >= 1 && trace.hit?.kind === 'player' && trace.hit.playerId === targetId) {
        return { dir, mirror: m }
      }
    }
    return null
  }

  free(): void {
    this.players.clear()
    this.barriers.clear()
    this.rotatingShields = []
    this.tags.clear()
    this.world.free()
  }
}
