import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { type BotArchetype, type PlayerState, type Team, type Vec3, type WeaponId } from '../game/types'
import { WEAPONS } from '../game/weapons'

/**
 * Human laser tag players, built procedurally.
 *
 * Every player is one skinned body (rigid-skinned to an 18-bone skeleton) plus one skinned
 * mesh for the vest's light strips, a blaster (body + glow) and a ground shadow: six draw
 * calls a player. Geometry is cached per look (build, skin, hair, headgear, team, role) and
 * per level of detail, and all materials are shared, so a full match adds a handful of
 * geometries, not a mesh per limb. Poses are procedural: feet are placed by a gait cycle and
 * solved with two-bone IK, arms are solved onto the blaster's grips, and the tagged-out
 * reaction (vest strobe, blaster raised overhead, kneel) plays before the player leaves.
 */

// ---------------------------------------------------------------------------
// Looks
// ---------------------------------------------------------------------------

type Build = 'slim' | 'average' | 'broad'
type Hair = 'bald' | 'buzz' | 'crop' | 'ponytail' | 'bun' | 'mohawk' | 'curly' | 'braid' | 'long'
type Headgear = 'none' | 'headband' | 'cap' | 'helmet' | 'beret' | 'goggles' | 'headset'
type Vest = 'light' | 'standard' | 'heavy'
type Sleeves = 'none' | 'short' | 'long'
type Role = BotArchetype | 'player'

export interface Look {
  role: Role
  team: Team
  boss: boolean
  build: Build
  heightMul: number
  skin: number
  hair: Hair
  hairColor: number
  beard: boolean
  headgear: Headgear
  shirt: number
  pants: number
  shoes: number
  gloves: boolean
  sleeves: Sleeves
  vest: Vest
}

const SKIN_TONES = [0xf3d6c4, 0xe7bfa0, 0xcf9c78, 0xb07a55, 0x8d5a3b, 0x64402a, 0x4a2f20]
const HAIR_COLORS = [0x1b1410, 0x2e1e14, 0x4d3220, 0x7a5232, 0xb48a52, 0xd9b26e, 0x8c2d1c, 0x8e939a]
const SHIRTS: Record<Team, number[]> = {
  cyan: [0x23364f, 0x2a4552, 0x343b4a, 0x1f3a5c, 0x2e4740, 0x3b4660],
  magenta: [0x4b2230, 0x3e2a33, 0x4a2a26, 0x35252f, 0x522838, 0x40303a],
}
const PANTS = [0x22262f, 0x2b2e37, 0x3a3328, 0x1e2430, 0x2f3238, 0x403a30]
const SHOES = [0x15171c, 0xd8dce2, 0x4a3b2f, 0x2a2d35, 0x8a8f99]

interface RoleGear {
  builds: Build[]
  headgear: Headgear[]
  hair: Hair[]
  vest: Vest
  sleeves: Sleeves
  gloves: boolean
}

const ROLE_GEAR: Record<Role, RoleGear> = {
  flanker: { builds: ['slim'], headgear: ['headband', 'goggles'], hair: ['ponytail', 'crop', 'buzz', 'braid'], vest: 'light', sleeves: 'short', gloves: false },
  mirror_sniper: { builds: ['slim', 'average'], headgear: ['cap', 'beret'], hair: ['crop', 'bun', 'buzz', 'long'], vest: 'standard', sleeves: 'long', gloves: true },
  anchor: { builds: ['broad'], headgear: ['helmet'], hair: ['buzz', 'bald', 'crop'], vest: 'heavy', sleeves: 'long', gloves: true },
  entry: { builds: ['average', 'broad'], headgear: ['helmet', 'none', 'headband'], hair: ['crop', 'buzz', 'curly', 'ponytail'], vest: 'standard', sleeves: 'short', gloves: false },
  scout: { builds: ['average', 'slim'], headgear: ['headset'], hair: ['crop', 'bun', 'curly', 'long'], vest: 'standard', sleeves: 'long', gloves: false },
  pro_ace: { builds: ['average', 'broad'], headgear: ['beret', 'cap'], hair: ['crop', 'buzz', 'braid'], vest: 'standard', sleeves: 'long', gloves: true },
  medic: { builds: ['slim', 'average'], headgear: ['headband', 'none'], hair: ['bun', 'ponytail', 'curly', 'long'], vest: 'standard', sleeves: 'short', gloves: true },
  rusher: { builds: ['broad', 'average'], headgear: ['goggles'], hair: ['mohawk', 'buzz', 'bald'], vest: 'light', sleeves: 'none', gloves: false },
  player: { builds: ['average', 'slim', 'broad'], headgear: ['headband', 'cap', 'none', 'goggles'], hair: ['crop', 'buzz', 'ponytail', 'bun', 'curly', 'long', 'braid'], vest: 'standard', sleeves: 'short', gloves: false },
}

const ROLE_ACCENT: Record<Role, number> = {
  flanker: 0xff8c2b,
  mirror_sniper: 0xffe600,
  anchor: 0xff5a36,
  entry: 0xff4060,
  scout: 0x6dff3b,
  pro_ace: 0xffd166,
  medic: 0x7dffb0,
  rusher: 0xc77dff,
  player: 0xffffff,
}

const TEAM_GLOW: Record<Team, number> = { cyan: 0x00f0ff, magenta: 0xff2b4f }
const TEAM_LENS: Record<Team, number> = { cyan: 0x9ef9ff, magenta: 0xffe45e }
const VEST_DARK = 0x1b1f27
const BOSS_GOLD = 0xffc23a

function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A stable look for a player: the same id always gets the same person. */
export function lookForPlayer(p: Pick<PlayerState, 'id' | 'name' | 'team' | 'isBot'> & Partial<Pick<PlayerState, 'archetype' | 'isBoss'>>): Look {
  const role: Role = p.isBot ? (p.archetype ?? 'entry') : 'player'
  const gear = ROLE_GEAR[role]
  const r = seeded(hashString(`${p.id}|${p.name}`))
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length) % xs.length]
  const hair = pick(gear.hair)
  return {
    role,
    team: p.team,
    boss: Boolean(p.isBoss),
    build: p.isBoss ? 'broad' : pick(gear.builds),
    heightMul: p.isBoss ? 1.0 : 0.95 + r() * 0.1,
    skin: pick(SKIN_TONES),
    hair,
    hairColor: pick(HAIR_COLORS),
    beard: hair !== 'long' && hair !== 'bun' && hair !== 'ponytail' && r() < 0.28,
    headgear: p.isBoss ? 'helmet' : pick(gear.headgear),
    shirt: pick(SHIRTS[p.team]),
    pants: pick(PANTS),
    shoes: pick(SHOES),
    gloves: gear.gloves,
    sleeves: gear.sleeves,
    vest: p.isBoss ? 'heavy' : gear.vest,
  }
}

function lookKey(l: Look): string {
  return [l.role, l.team, l.boss ? 1 : 0, l.build, l.heightMul.toFixed(2), l.skin, l.hair, l.hairColor, l.beard ? 1 : 0, l.headgear, l.shirt, l.pants, l.shoes].join('|')
}

// ---------------------------------------------------------------------------
// Skeleton layout
// ---------------------------------------------------------------------------

const B = {
  ROOT: 0,
  HIPS: 1,
  SPINE: 2,
  CHEST: 3,
  NECK: 4,
  HEAD: 5,
  UARM_L: 6,
  FARM_L: 7,
  HAND_L: 8,
  UARM_R: 9,
  FARM_R: 10,
  HAND_R: 11,
  THIGH_L: 12,
  SHIN_L: 13,
  FOOT_L: 14,
  THIGH_R: 15,
  SHIN_R: 16,
  FOOT_R: 17,
} as const
const BONE_COUNT = 18

interface Layout {
  hs: number
  wm: number // torso width multiplier
  lm: number // limb thickness multiplier
  hipsY: number
  spineY: number
  chestY: number
  neckY: number
  headY: number
  shoulderX: number
  shoulderY: number
  upperArm: number
  foreArm: number
  hipX: number
  hipJointY: number
  thigh: number
  shin: number
  ankleY: number
}

function layoutFor(l: Look): Layout {
  const hs = l.heightMul
  const wm = l.build === 'slim' ? 0.9 : l.build === 'broad' ? 1.16 : 1.0
  const lm = l.build === 'slim' ? 0.88 : l.build === 'broad' ? 1.18 : 1.0
  return {
    hs,
    wm,
    lm,
    hipsY: 0.96 * hs,
    spineY: 1.08 * hs,
    chestY: 1.27 * hs,
    neckY: 1.48 * hs,
    headY: 1.56 * hs,
    shoulderX: 0.19 * wm,
    shoulderY: 1.42 * hs,
    upperArm: 0.28 * hs,
    foreArm: 0.25 * hs,
    hipX: 0.092 * wm,
    hipJointY: 0.93 * hs,
    thigh: 0.41 * hs,
    shin: 0.43 * hs,
    ankleY: 0.09 * hs,
  }
}

/** Bind-pose position of every bone in model space (feet at y = 0, facing -Z). */
function bonePositions(L: Layout): Vec3[] {
  const p: Vec3[] = new Array(BONE_COUNT)
  p[B.ROOT] = [0, 0, 0]
  p[B.HIPS] = [0, L.hipsY, 0]
  p[B.SPINE] = [0, L.spineY, 0]
  p[B.CHEST] = [0, L.chestY, 0]
  p[B.NECK] = [0, L.neckY, 0]
  p[B.HEAD] = [0, L.headY, 0]
  for (const [s, ua, fa, ha] of [
    [-1, B.UARM_L, B.FARM_L, B.HAND_L],
    [1, B.UARM_R, B.FARM_R, B.HAND_R],
  ] as const) {
    p[ua] = [s * L.shoulderX, L.shoulderY, 0]
    p[fa] = [s * L.shoulderX, L.shoulderY - L.upperArm, 0]
    p[ha] = [s * L.shoulderX, L.shoulderY - L.upperArm - L.foreArm, 0]
  }
  for (const [s, th, sh, ft] of [
    [-1, B.THIGH_L, B.SHIN_L, B.FOOT_L],
    [1, B.THIGH_R, B.SHIN_R, B.FOOT_R],
  ] as const) {
    p[th] = [s * L.hipX, L.hipJointY, 0]
    p[sh] = [s * L.hipX, L.hipJointY - L.thigh, 0]
    p[ft] = [s * L.hipX, L.ankleY, 0]
  }
  return p
}

const BONE_PARENT: number[] = [
  -1, // ROOT
  B.ROOT, // HIPS
  B.HIPS, // SPINE
  B.SPINE, // CHEST
  B.CHEST, // NECK
  B.NECK, // HEAD
  B.CHEST, // UARM_L
  B.UARM_L,
  B.FARM_L,
  B.CHEST, // UARM_R
  B.UARM_R,
  B.FARM_R,
  B.HIPS, // THIGH_L
  B.THIGH_L,
  B.SHIN_L,
  B.HIPS, // THIGH_R
  B.THIGH_R,
  B.SHIN_R,
]

// ---------------------------------------------------------------------------
// Geometry building (cached)
// ---------------------------------------------------------------------------

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _s = new THREE.Vector3()
const _p = new THREE.Vector3()
const _c = new THREE.Color()

function roundedBox(w: number, h: number, d: number, r: number, segs: number): THREE.BufferGeometry {
  if (segs <= 0) return new THREE.BoxGeometry(w, h, d)
  const rr = Math.min(r, w * 0.45, h * 0.45, d * 0.45)
  const n = Math.max(2, segs * 2)
  const geo = new THREE.BoxGeometry(w, h, d, n, n, n)
  const pos = geo.attributes.position as THREE.BufferAttribute
  const nor = geo.attributes.normal as THREE.BufferAttribute
  const hw = w / 2 - rr
  const hh = h / 2 - rr
  const hd = d / 2 - rr
  const v = new THREE.Vector3()
  const c = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    c.set(Math.max(-hw, Math.min(hw, v.x)), Math.max(-hh, Math.min(hh, v.y)), Math.max(-hd, Math.min(hd, v.z)))
    v.sub(c)
    const len = v.length()
    if (len > 1e-6) {
      v.multiplyScalar(1 / len)
      pos.setXYZ(i, c.x + v.x * rr, c.y + v.y * rr, c.z + v.z * rr)
      nor.setXYZ(i, v.x, v.y, v.z)
    }
  }
  return geo
}

class PartSink {
  readonly body: THREE.BufferGeometry[] = []
  readonly glow: THREE.BufferGeometry[] = []
  constructor(readonly hi: boolean) {}

  add(
    geo: THREE.BufferGeometry,
    bone: number,
    color: number,
    pos: Vec3,
    opts?: { rot?: Vec3; scale?: Vec3; glow?: boolean },
  ): void {
    const g = geo.index ? geo : geo
    const rot = opts?.rot ?? [0, 0, 0]
    _e.set(rot[0], rot[1], rot[2], 'YXZ')
    _q.setFromEuler(_e)
    const sc = opts?.scale ?? [1, 1, 1]
    _s.set(sc[0], sc[1], sc[2])
    _p.set(pos[0], pos[1], pos[2])
    _m.compose(_p, _q, _s)
    g.applyMatrix4(_m)
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal') g.deleteAttribute(name)
    }
    const count = g.attributes.position.count
    const col = new Float32Array(count * 3)
    _c.setHex(color)
    for (let i = 0; i < count; i++) {
      col[i * 3] = _c.r
      col[i * 3 + 1] = _c.g
      col[i * 3 + 2] = _c.b
    }
    const si = new Uint16Array(count * 4)
    const sw = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      si[i * 4] = bone
      sw[i * 4] = 1
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4))
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4))
    if (opts?.glow) this.glow.push(g)
    else this.body.push(g)
  }

  box(bone: number, color: number, w: number, h: number, d: number, pos: Vec3, opts?: { rot?: Vec3; glow?: boolean; r?: number }): void {
    const r = opts?.r ?? Math.min(w, h, d) * 0.3
    this.add(roundedBox(w, h, d, r, this.hi && !opts?.glow ? 1 : 0), bone, color, pos, opts)
  }

  sphere(bone: number, color: number, rx: number, ry: number, rz: number, pos: Vec3, opts?: { rot?: Vec3; glow?: boolean; cap?: number }): void {
    const ws = this.hi ? 14 : 7
    const hsg = this.hi ? 10 : 5
    const geo = opts?.cap
      ? new THREE.SphereGeometry(1, ws, hsg, 0, Math.PI * 2, 0, Math.PI * opts.cap)
      : new THREE.SphereGeometry(1, ws, hsg)
    this.add(geo, bone, color, pos, { rot: opts?.rot, scale: [rx, ry, rz], glow: opts?.glow })
  }

  /** Capsule hanging down from `top` (bones point -Y in bind pose). */
  limb(bone: number, color: number, r: number, len: number, top: Vec3): void {
    const geo = new THREE.CapsuleGeometry(r, Math.max(0.01, len - r * 2), this.hi ? 3 : 1, this.hi ? 10 : 6)
    this.add(geo, bone, color, [top[0], top[1] - len / 2, top[2]])
  }

  cyl(bone: number, color: number, rTop: number, rBot: number, h: number, pos: Vec3, opts?: { rot?: Vec3; glow?: boolean; open?: boolean }): void {
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, this.hi ? 14 : 7, 1, Boolean(opts?.open))
    this.add(geo, bone, color, pos, opts)
  }

  merged(): { body: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
    const body = mergeGeometries(this.body, false)!
    const glow = mergeGeometries(this.glow, false)!
    for (const g of this.body) g.dispose()
    for (const g of this.glow) g.dispose()
    return { body, glow }
  }
}

function mixHex(a: number, b: number, t: number): number {
  const ca = new THREE.Color(a)
  const cb = new THREE.Color(b)
  return ca.lerp(cb, t).getHex()
}

function buildBodyGeometry(look: Look, hi: boolean): { body: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const L = layoutFor(look)
  const S = new PartSink(hi)
  const glowTeam = TEAM_GLOW[look.team]
  const accent = look.boss ? BOSS_GOLD : ROLE_ACCENT[look.role]
  const skin = look.skin
  const skinShade = mixHex(skin, 0x3a2418, 0.18)
  const wm = L.wm
  const lm = L.lm
  const heavy = look.vest === 'heavy'

  // ---- Pelvis, torso ----
  S.box(B.HIPS, look.pants, 0.33 * wm, 0.2 * L.hs, 0.21 * wm, [0, L.hipsY - 0.02, 0])
  S.box(B.HIPS, 0x2a2622, 0.345 * wm, 0.045, 0.225 * wm, [0, L.hipsY + 0.08 * L.hs, 0], { r: 0.012 })
  S.box(B.SPINE, look.shirt, 0.3 * wm, 0.22 * L.hs, 0.19 * wm, [0, L.spineY + 0.07 * L.hs, 0])
  S.box(B.CHEST, look.shirt, 0.37 * wm, 0.28 * L.hs, 0.22 * wm, [0, L.chestY + 0.09 * L.hs, 0])
  const sleeveColor = look.sleeves === 'none' ? skin : look.shirt
  S.sphere(B.CHEST, sleeveColor, 0.072 * lm, 0.07 * lm, 0.075 * lm, [-(L.shoulderX - 0.015), L.shoulderY - 0.01, 0])
  S.sphere(B.CHEST, sleeveColor, 0.072 * lm, 0.07 * lm, 0.075 * lm, [L.shoulderX - 0.015, L.shoulderY - 0.01, 0])

  // ---- Vest (harness + light strips) ----
  const plateW = (look.vest === 'light' ? 0.24 : heavy ? 0.4 : 0.33) * wm
  const plateH = (look.vest === 'light' ? 0.17 : heavy ? 0.31 : 0.26) * L.hs
  const plateD = heavy ? 0.075 : 0.05
  const frontZ = -0.11 * wm - plateD / 2
  const backZ = 0.11 * wm + plateD / 2
  const plateY = L.chestY + (look.vest === 'light' ? 0.13 : 0.08) * L.hs
  const vestBody = look.boss ? 0x2b2414 : VEST_DARK
  S.box(B.CHEST, vestBody, plateW, plateH, plateD, [0, plateY, frontZ])
  S.box(B.CHEST, vestBody, plateW, plateH, plateD, [0, plateY, backZ])
  for (const s of [-1, 1]) {
    S.box(B.CHEST, vestBody, 0.065, 0.045, 0.26 * wm, [s * (L.shoulderX - 0.075), L.chestY + 0.235 * L.hs, 0], { r: 0.015 })
    // Shoulder sensors.
    S.box(B.CHEST, glowTeam, 0.07, 0.022, 0.08, [s * (L.shoulderX - 0.075), L.chestY + 0.262 * L.hs, 0], { glow: true })
  }
  if (look.vest !== 'light') {
    // Side straps.
    S.box(B.SPINE, vestBody, 0.04, 0.12, 0.2 * wm, [-0.155 * wm, L.spineY + 0.12, 0], { r: 0.01 })
    S.box(B.SPINE, vestBody, 0.04, 0.12, 0.2 * wm, [0.155 * wm, L.spineY + 0.12, 0], { r: 0.01 })
  }
  // Chest sensor dome + strips, back sensor.
  S.sphere(B.CHEST, glowTeam, 0.042, 0.042, 0.022, [0, plateY + 0.03, frontZ - plateD / 2], { glow: true })
  S.box(B.CHEST, glowTeam, plateW * 0.36, 0.016, 0.012, [-plateW * 0.27, plateY - plateH * 0.28, frontZ - plateD / 2], { glow: true })
  S.box(B.CHEST, glowTeam, plateW * 0.36, 0.016, 0.012, [plateW * 0.27, plateY - plateH * 0.28, frontZ - plateD / 2], { glow: true })
  S.sphere(B.CHEST, glowTeam, 0.05, 0.05, 0.024, [0, plateY + 0.02, backZ + plateD / 2], { glow: true })
  S.box(B.CHEST, glowTeam, plateW * 0.8, 0.016, 0.012, [0, plateY - plateH * 0.32, backZ + plateD / 2], { glow: true })
  if (heavy) {
    // Collar and a belt of armor.
    S.box(B.CHEST, vestBody, 0.3 * wm, 0.07, 0.26 * wm, [0, L.chestY + 0.25 * L.hs, 0.01], { r: 0.025 })
    S.box(B.SPINE, vestBody, 0.34 * wm, 0.1, 0.23 * wm, [0, L.spineY + 0.02, 0], { r: 0.03 })
    S.box(B.SPINE, glowTeam, 0.3 * wm, 0.014, 0.012, [0, L.spineY + 0.02, -0.122 * wm], { glow: true })
  }
  if (look.role === 'medic') {
    // Medic cross-free emblem: a mint plus on the back and a canister pack.
    S.box(B.CHEST, accent, 0.09, 0.025, 0.01, [0, plateY + 0.0, backZ + plateD / 2 + 0.012], { glow: true })
    S.box(B.CHEST, accent, 0.025, 0.09, 0.01, [0, plateY + 0.0, backZ + plateD / 2 + 0.012], { glow: true })
    S.cyl(B.CHEST, 0x3a4550, 0.045, 0.045, 0.22, [0.1, plateY - 0.02, backZ + plateD + 0.04])
    S.cyl(B.CHEST, accent, 0.047, 0.047, 0.03, [0.1, plateY + 0.03, backZ + plateD + 0.04], { glow: true })
  }
  if (look.role === 'mirror_sniper') {
    // A long back pad for the rifle.
    S.box(B.CHEST, 0x2c2f26, 0.24, 0.42 * L.hs, 0.03, [-0.04, L.chestY - 0.05, backZ + plateD / 2 + 0.02], { rot: [0, 0, 0.18] })
  }
  if (look.boss) {
    S.box(B.CHEST, 0x6e5418, 0.46 * wm, 0.56 * L.hs, 0.035, [0, L.chestY - 0.04, backZ + plateD + 0.03])
    S.box(B.CHEST, BOSS_GOLD, 0.46 * wm, 0.02, 0.04, [0, L.chestY + 0.23, backZ + plateD + 0.035], { glow: true })
  }

  // ---- Neck and head ----
  S.cyl(B.NECK, skin, 0.052, 0.058, 0.11 * L.hs, [0, L.neckY + 0.03 * L.hs, 0])
  const hc = L.headY + 0.1 * L.hs // skull centre
  S.sphere(B.HEAD, skin, 0.094, 0.116, 0.106, [0, hc, 0.004])
  S.box(B.HEAD, skin, 0.15, 0.085, 0.13, [0, hc - 0.065, -0.02], { r: 0.035 })
  S.sphere(B.HEAD, skinShade, 0.018, 0.03, 0.02, [-0.095, hc - 0.005, 0.01])
  S.sphere(B.HEAD, skinShade, 0.018, 0.03, 0.02, [0.095, hc - 0.005, 0.01])
  if (hi) {
    // Face: eyes, brows, nose, mouth.
    S.box(B.HEAD, 0x1a1410, 0.022, 0.012, 0.01, [-0.035, hc + 0.012, -0.1], { r: 0.004 })
    S.box(B.HEAD, 0x1a1410, 0.022, 0.012, 0.01, [0.035, hc + 0.012, -0.1], { r: 0.004 })
    S.box(B.HEAD, look.hairColor, 0.034, 0.009, 0.012, [-0.036, hc + 0.034, -0.098], { r: 0.003 })
    S.box(B.HEAD, look.hairColor, 0.034, 0.009, 0.012, [0.036, hc + 0.034, -0.098], { r: 0.003 })
    S.box(B.HEAD, skinShade, 0.026, 0.045, 0.03, [0, hc - 0.01, -0.108], { r: 0.008 })
    S.box(B.HEAD, mixHex(skin, 0x7a2f2a, 0.45), 0.042, 0.008, 0.01, [0, hc - 0.058, -0.094], { r: 0.003 })
  }
  // Hair.
  const hairC = look.hairColor
  const capHair = (sx: number, sy: number, sz: number, lift = 0) =>
    S.sphere(B.HEAD, hairC, sx, sy, sz, [0, hc + 0.006 + lift, 0.008], { cap: 0.52 })
  const coveredTop = look.headgear === 'helmet' || look.headgear === 'cap' || look.headgear === 'beret'
  switch (look.hair) {
    case 'buzz':
      capHair(0.099, 0.121, 0.111)
      break
    case 'crop':
      capHair(0.104, 0.13, 0.116)
      if (!coveredTop) S.sphere(B.HEAD, hairC, 0.07, 0.035, 0.08, [0, hc + 0.105, -0.01])
      break
    case 'ponytail':
      capHair(0.103, 0.126, 0.114)
      S.cyl(B.HEAD, hairC, 0.028, 0.012, 0.2, [0, hc - 0.04, 0.125], { rot: [0.35, 0, 0] })
      break
    case 'bun':
      capHair(0.103, 0.126, 0.114)
      if (!coveredTop) S.sphere(B.HEAD, hairC, 0.05, 0.045, 0.05, [0, hc + 0.08, 0.085])
      break
    case 'mohawk':
      capHair(0.098, 0.119, 0.109)
      if (!coveredTop) S.box(B.HEAD, hairC, 0.032, 0.06, 0.2, [0, hc + 0.12, 0.01], { r: 0.012 })
      break
    case 'curly':
      capHair(0.106, 0.13, 0.118)
      if (!coveredTop) {
        for (const [x, z] of [
          [-0.05, -0.04],
          [0.05, -0.04],
          [0, 0.04],
          [-0.06, 0.05],
          [0.06, 0.05],
        ]) {
          S.sphere(B.HEAD, hairC, 0.045, 0.04, 0.045, [x, hc + 0.095, z])
        }
      }
      break
    case 'braid':
      capHair(0.103, 0.126, 0.114)
      S.cyl(B.HEAD, hairC, 0.024, 0.018, 0.3, [0, hc - 0.12, 0.12], { rot: [0.12, 0, 0] })
      break
    case 'long':
      capHair(0.105, 0.128, 0.117)
      S.box(B.HEAD, hairC, 0.19, 0.2, 0.05, [0, hc - 0.07, 0.08], { r: 0.02 })
      break
    case 'bald':
      break
  }
  if (look.beard) S.box(B.HEAD, hairC, 0.155, 0.07, 0.11, [0, hc - 0.075, -0.035], { r: 0.03 })

  // Headgear (every option carries a hit sensor in the team colour).
  const lens = TEAM_LENS[look.team]
  switch (look.headgear) {
    case 'headband':
      S.cyl(B.HEAD, 0x22252c, 0.108, 0.108, 0.032, [0, hc + 0.035, 0.004])
      S.box(B.HEAD, glowTeam, 0.045, 0.024, 0.014, [0, hc + 0.035, -0.112], { glow: true })
      S.box(B.HEAD, glowTeam, 0.014, 0.024, 0.04, [-0.11, hc + 0.035, 0.004], { glow: true })
      S.box(B.HEAD, glowTeam, 0.014, 0.024, 0.04, [0.11, hc + 0.035, 0.004], { glow: true })
      break
    case 'cap': {
      const capC = mixHex(look.shirt, 0x101216, 0.35)
      S.sphere(B.HEAD, capC, 0.108, 0.1, 0.118, [0, hc + 0.028, 0.004], { cap: 0.5 })
      S.box(B.HEAD, capC, 0.17, 0.012, 0.09, [0, hc + 0.03, -0.13], { r: 0.005 })
      S.box(B.HEAD, glowTeam, 0.04, 0.022, 0.012, [0, hc + 0.075, -0.108], { glow: true })
      break
    }
    case 'helmet': {
      const shell = look.boss ? 0x3a3020 : 0x2c323d
      S.sphere(B.HEAD, shell, 0.124, 0.134, 0.13, [0, hc + 0.0, 0.006], { cap: 0.6 })
      S.box(B.HEAD, 0x0e141c, 0.2, 0.05, 0.04, [0, hc + 0.012, -0.112], { r: 0.015 })
      S.box(B.HEAD, glowTeam, 0.2, 0.01, 0.012, [0, hc + 0.04, -0.128], { glow: true })
      S.cyl(B.HEAD, shell, 0.042, 0.042, 0.03, [-0.118, hc - 0.01, 0.01], { rot: [0, 0, Math.PI / 2] })
      S.cyl(B.HEAD, shell, 0.042, 0.042, 0.03, [0.118, hc - 0.01, 0.01], { rot: [0, 0, Math.PI / 2] })
      if (look.boss) {
        S.box(B.HEAD, BOSS_GOLD, 0.03, 0.12, 0.05, [-0.07, hc + 0.14, -0.02], { rot: [0, 0, 0.35], glow: true })
        S.box(B.HEAD, BOSS_GOLD, 0.03, 0.12, 0.05, [0.07, hc + 0.14, -0.02], { rot: [0, 0, -0.35], glow: true })
      }
      break
    }
    case 'beret': {
      const beretC = look.team === 'cyan' ? 0x1d3550 : 0x5a1f2a
      S.sphere(B.HEAD, beretC, 0.118, 0.04, 0.122, [0.02, hc + 0.1, 0.0], { rot: [0, 0, 0.22] })
      S.box(B.HEAD, glowTeam, 0.03, 0.03, 0.01, [-0.06, hc + 0.1, -0.105], { glow: true })
      break
    }
    case 'goggles':
      S.cyl(B.HEAD, 0x1d2026, 0.107, 0.107, 0.028, [0, hc + 0.014, 0.004])
      S.box(B.HEAD, lens, 0.05, 0.032, 0.02, [-0.036, hc + 0.014, -0.11], { glow: true })
      S.box(B.HEAD, lens, 0.05, 0.032, 0.02, [0.036, hc + 0.014, -0.11], { glow: true })
      S.box(B.HEAD, glowTeam, 0.012, 0.024, 0.03, [-0.109, hc + 0.014, 0.0], { glow: true })
      S.box(B.HEAD, glowTeam, 0.012, 0.024, 0.03, [0.109, hc + 0.014, 0.0], { glow: true })
      break
    case 'headset':
      S.box(B.HEAD, 0x23262d, 0.22, 0.018, 0.032, [0, hc + 0.122, 0.0], { r: 0.006 })
      S.cyl(B.HEAD, 0x23262d, 0.045, 0.045, 0.03, [-0.108, hc - 0.005, 0.01], { rot: [0, 0, Math.PI / 2] })
      S.cyl(B.HEAD, 0x23262d, 0.045, 0.045, 0.03, [0.108, hc - 0.005, 0.01], { rot: [0, 0, Math.PI / 2] })
      S.box(B.HEAD, 0x23262d, 0.01, 0.01, 0.09, [0.1, hc - 0.05, -0.06], { rot: [0, 0.35, 0] })
      S.cyl(B.HEAD, 0x30343c, 0.005, 0.005, 0.16, [-0.118, hc + 0.08, 0.02])
      S.sphere(B.HEAD, accent, 0.012, 0.012, 0.012, [-0.118, hc + 0.165, 0.02], { glow: true })
      S.box(B.HEAD, glowTeam, 0.012, 0.03, 0.03, [0.124, hc - 0.005, 0.01], { glow: true })
      break
    case 'none':
      break
  }
  if (look.role === 'mirror_sniper') {
    // Monocular eyepiece over the right eye.
    S.cyl(B.HEAD, 0x1a1d22, 0.018, 0.018, 0.05, [0.04, hc + 0.012, -0.115], { rot: [Math.PI / 2, 0, 0] })
    S.sphere(B.HEAD, accent, 0.014, 0.014, 0.006, [0.04, hc + 0.012, -0.142], { glow: true })
  }

  // ---- Arms ----
  for (const s of [-1, 1] as const) {
    const ua = s < 0 ? B.UARM_L : B.UARM_R
    const fa = s < 0 ? B.FARM_L : B.FARM_R
    const ha = s < 0 ? B.HAND_L : B.HAND_R
    const sx = s * L.shoulderX
    const top: Vec3 = [sx, L.shoulderY, 0]
    const elbow: Vec3 = [sx, L.shoulderY - L.upperArm, 0]
    const wrist: Vec3 = [sx, L.shoulderY - L.upperArm - L.foreArm, 0]
    const upperColor = look.sleeves === 'long' ? look.shirt : skin
    S.limb(ua, upperColor, 0.05 * lm, L.upperArm + 0.04, [top[0], top[1] + 0.02, 0])
    if (look.sleeves === 'short') {
      S.cyl(ua, look.shirt, 0.058 * lm, 0.054 * lm, L.upperArm * 0.55, [sx, L.shoulderY - L.upperArm * 0.25, 0])
    }
    const foreColor = look.sleeves === 'long' ? look.shirt : skin
    S.limb(fa, foreColor, 0.043 * lm, L.foreArm + 0.03, [elbow[0], elbow[1] + 0.015, 0])
    const handColor = look.gloves ? 0x1d1f24 : skin
    S.box(ha, handColor, 0.07 * lm, 0.1, 0.04 * lm, [wrist[0], wrist[1] - 0.055, 0], { r: 0.016 })
    S.box(ha, handColor, 0.025, 0.05, 0.025, [wrist[0] - s * 0.03, wrist[1] - 0.035, -0.025], { r: 0.008 })
    if (look.vest === 'heavy') {
      // Shoulder pauldrons ride the upper arm.
      S.box(ua, vestBody, 0.15 * lm, 0.08, 0.17 * lm, [sx + s * 0.02, L.shoulderY + 0.02, 0], { r: 0.03 })
      S.box(ua, glowTeam, 0.12 * lm, 0.012, 0.012, [sx + s * 0.02, L.shoulderY - 0.01, -0.088 * lm], { glow: true })
    }
    if (look.role === 'rusher') {
      S.cyl(fa, 0xe8e2d6, 0.048 * lm, 0.048 * lm, 0.06, [wrist[0], wrist[1] + 0.05, 0])
    }
    if (s < 0) {
      // Role patch on the left shoulder.
      S.box(ua, accent, 0.012, 0.05, 0.05, [sx - 0.058 * lm, L.shoulderY - 0.06, 0], { glow: true })
    }
  }

  // ---- Legs ----
  for (const s of [-1, 1] as const) {
    const th = s < 0 ? B.THIGH_L : B.THIGH_R
    const sh = s < 0 ? B.SHIN_L : B.SHIN_R
    const ft = s < 0 ? B.FOOT_L : B.FOOT_R
    const hx = s * L.hipX
    S.limb(th, look.pants, 0.072 * lm, L.thigh + 0.06, [hx, L.hipJointY + 0.03, 0])
    S.limb(sh, look.pants, 0.056 * lm, L.shin + 0.04, [hx, L.hipJointY - L.thigh + 0.02, 0])
    if (look.vest === 'heavy' || look.role === 'rusher' || look.role === 'flanker') {
      S.box(sh, 0x23272f, 0.08 * lm, 0.1, 0.04, [hx, L.hipJointY - L.thigh - 0.03, -0.055 * lm], { r: 0.015 })
    }
    S.box(ft, look.shoes, 0.1 * lm, 0.085, 0.25, [hx, 0.042, -0.05], { r: 0.03 })
    S.box(ft, mixHex(look.shoes, 0xffffff, 0.5), 0.102 * lm, 0.02, 0.252, [hx, 0.01, -0.05], { r: 0.008 })
  }

  return S.merged()
}

interface BodyGeoEntry {
  hi: { body: THREE.BufferGeometry; glow: THREE.BufferGeometry }
  lo: { body: THREE.BufferGeometry; glow: THREE.BufferGeometry }
  layout: Layout
}
const bodyGeoCache = new Map<string, BodyGeoEntry>()

function bodyGeometry(look: Look): BodyGeoEntry {
  const key = lookKey(look)
  let hit = bodyGeoCache.get(key)
  if (!hit) {
    hit = { hi: buildBodyGeometry(look, true), lo: buildBodyGeometry(look, false), layout: layoutFor(look) }
    bodyGeoCache.set(key, hit)
  }
  return hit
}

// ---------------------------------------------------------------------------
// Blasters (cached per weapon)
// ---------------------------------------------------------------------------

interface WeaponGeo {
  body: THREE.BufferGeometry
  glow: THREE.BufferGeometry
  rightGrip: THREE.Vector3
  leftGrip: THREE.Vector3
  muzzle: THREE.Vector3
}
const weaponGeoCache = new Map<WeaponId, WeaponGeo>()

function weaponGeometry(weapon: WeaponId): WeaponGeo {
  const hit = weaponGeoCache.get(weapon)
  if (hit) return hit
  const S = new PartSink(true)
  const accent = WEAPONS[weapon].color
  const bodyC = 0x1d2434
  const trimC = 0x35435e
  const isSniper = weapon === 'rail-lance' || weapon === 'helios-dmr'
  const isHeavy = weapon === 'hyperion-cannon' || weapon === 'prism-scatter'
  const isCompact = weapon === 'arc-smg' || weapon === 'ricochet-disk'
  const bodyLen = isSniper ? 0.58 : isHeavy ? 0.52 : isCompact ? 0.36 : 0.46
  const barrelLen = isSniper ? 0.52 : isHeavy ? 0.32 : isCompact ? 0.18 : 0.28
  const bodyW = isHeavy ? 0.12 : 0.088
  const bodyH = isHeavy ? 0.14 : 0.11
  S.box(0, bodyC, bodyW, bodyH, bodyLen, [0, 0, -bodyLen * 0.28], { r: 0.025 })
  const stockLen = isCompact ? 0.16 : 0.24
  S.box(0, trimC, bodyW * 0.78, bodyH * 0.82, stockLen, [0, -0.015, bodyLen * 0.22 + stockLen * 0.42], { r: 0.02 })
  S.box(0, trimC, 0.06, 0.14, 0.07, [0, -0.1, 0.03], { rot: [0.26, 0, 0], r: 0.018 })
  S.box(0, accent, bodyW + 0.014, 0.03, bodyLen * 0.86, [0, 0.02, -bodyLen * 0.3], { glow: true })
  const barrelStart = -bodyLen * 0.76
  const barrelMid = barrelStart - barrelLen / 2
  const muzzleZ = barrelStart - barrelLen
  if (isHeavy) {
    S.cyl(0, trimC, 0.032, 0.036, barrelLen, [0, 0.028, barrelMid], { rot: [Math.PI / 2, 0, 0] })
    S.cyl(0, trimC, 0.032, 0.036, barrelLen, [0, -0.028, barrelMid], { rot: [Math.PI / 2, 0, 0] })
  } else {
    S.cyl(0, trimC, 0.026, 0.032, barrelLen, [0, 0.012, barrelMid], { rot: [Math.PI / 2, 0, 0] })
  }
  S.cyl(0, accent, 0.034, 0.034, 0.05, [0, 0.012, muzzleZ + 0.015], { rot: [Math.PI / 2, 0, 0], glow: true })
  if (isSniper) {
    S.cyl(0, bodyC, 0.034, 0.032, 0.28, [0, bodyH / 2 + 0.048, -0.1], { rot: [Math.PI / 2, 0, 0] })
    S.sphere(0, accent, 0.026, 0.026, 0.01, [0, bodyH / 2 + 0.048, -0.245], { glow: true })
  } else {
    S.box(0, trimC, 0.05, 0.045, 0.1, [0, bodyH / 2 + 0.024, -0.06], { r: 0.012 })
  }
  const foreZ = isCompact ? -0.16 : -0.22
  S.box(0, trimC, 0.06, 0.07, 0.1, [0, -0.066, foreZ], { r: 0.018 })
  const merged = S.merged()
  const out: WeaponGeo = {
    body: merged.body,
    glow: merged.glow,
    rightGrip: new THREE.Vector3(0, -0.1, 0.03),
    leftGrip: new THREE.Vector3(-0.015, -0.075, foreZ),
    muzzle: new THREE.Vector3(0, 0.012, muzzleZ - 0.02),
  }
  weaponGeoCache.set(weapon, out)
  return out
}

// ---------------------------------------------------------------------------
// Shared materials
// ---------------------------------------------------------------------------

const MAT = {
  body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.66, metalness: 0.04 }),
  weapon: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.45 }),
  glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  flash: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
  dim: new THREE.MeshBasicMaterial({ color: 0x2a3142 }),
  pulse: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
  shield: new THREE.MeshBasicMaterial({ color: 0x67e8f9, toneMapped: false }),
  rage: new THREE.MeshBasicMaterial({ color: 0xffb02e, toneMapped: false }),
  heal: new THREE.MeshBasicMaterial({ color: 0x7dffb0, toneMapped: false }),
  shadow: new THREE.MeshBasicMaterial({ color: 0x050811, transparent: true, opacity: 0.42, depthWrite: false }),
  ring: {
    cyan: new THREE.MeshBasicMaterial({ color: TEAM_GLOW.cyan, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }),
    magenta: new THREE.MeshBasicMaterial({ color: TEAM_GLOW.magenta, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }),
    boss: new THREE.MeshBasicMaterial({ color: BOSS_GOLD, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
  } as Record<Team | 'boss', THREE.MeshBasicMaterial>,
}
MAT.body.name = 'player-body'

const SHADOW_GEO = new THREE.CircleGeometry(0.5, 18).rotateX(-Math.PI / 2)
const RING_GEO = new THREE.RingGeometry(0.48, 0.6, 24).rotateX(-Math.PI / 2)

// ---------------------------------------------------------------------------
// Pose maths (scratch objects, no per-frame allocation)
// ---------------------------------------------------------------------------

const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _v3 = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _bend = new THREE.Vector3()
const _ax = new THREE.Vector3()
const _ay = new THREE.Vector3()
const _az = new THREE.Vector3()
const _basis = new THREE.Matrix4()
const _qA = new THREE.Quaternion()
const _qB = new THREE.Quaternion()
const _qC = new THREE.Quaternion()
const _qInv = new THREE.Quaternion()
const _mChest = new THREE.Matrix4()
const _mTmp = new THREE.Matrix4()
const _mWeapon = new THREE.Matrix4()
const _mInv = new THREE.Matrix4()
const _eA = new THREE.Euler(0, 0, 0, 'YXZ')
const _wPos = new THREE.Vector3()
const _wPos2 = new THREE.Vector3()
const _wQ = new THREE.Quaternion()
const _wQ2 = new THREE.Quaternion()
const _one = new THREE.Vector3(1, 1, 1)
const _elbow = new THREE.Vector3()
const _end = new THREE.Vector3()
const _pole = new THREE.Vector3()
const _gripR = new THREE.Vector3()
const _gripL = new THREE.Vector3()
const _footL = new THREE.Vector3()
const _footR = new THREE.Vector3()
const _hipsPos = new THREE.Vector3()
const _hipsQ = new THREE.Quaternion()

/** Rotation that points a bone's rest axis (-Y) along `dir`, bending toward `pole`. */
function aimQuat(dir: THREE.Vector3, pole: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  _ay.copy(dir).negate()
  _ax.crossVectors(pole, _ay)
  if (_ax.lengthSq() < 1e-6) _ax.set(1, 0, 0).cross(_ay)
  if (_ax.lengthSq() < 1e-6) _ax.set(0, 0, 1)
  _ax.normalize()
  _az.crossVectors(_ax, _ay).normalize()
  _basis.makeBasis(_ax, _ay, _az)
  return out.setFromRotationMatrix(_basis)
}

/** Two-bone IK: writes the joint and the reachable end point. */
function solveTwoBone(
  root: THREE.Vector3,
  target: THREE.Vector3,
  a: number,
  b: number,
  pole: THREE.Vector3,
  outJoint: THREE.Vector3,
  outEnd: THREE.Vector3,
): void {
  _dir.subVectors(target, root)
  const raw = Math.max(1e-4, _dir.length())
  const d = Math.max(0.05, Math.min(a + b - 0.002, raw))
  _dir.multiplyScalar(1 / raw)
  _bend.copy(pole).addScaledVector(_dir, -pole.dot(_dir))
  if (_bend.lengthSq() < 1e-6) _bend.set(0, 0, -1)
  _bend.normalize()
  const x = (a * a - b * b + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(0, a * a - x * x))
  outJoint.copy(root).addScaledVector(_dir, x).addScaledVector(_bend, h)
  outEnd.copy(root).addScaledVector(_dir, d)
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

const LOD_NEAR = 26
const LOD_FAR = 30

export class PlayerRig {
  readonly root = new THREE.Group()
  private body: THREE.SkinnedMesh
  private glow: THREE.SkinnedMesh
  private bones: THREE.Bone[] = []
  private geo: BodyGeoEntry
  private L: Layout
  private lod: 0 | 1 = 0
  private weaponMount = new THREE.Group()
  private weaponBody: THREE.Mesh
  private weaponGlow: THREE.Mesh
  private weapon: WeaponGeo
  private currentWeaponId: WeaponId
  private shadow: THREE.Mesh
  private ring: THREE.Mesh
  private team: Team
  private isBoss: boolean

  private smoothYaw: number
  private smoothPitch: number
  private smoothVx = 0
  private smoothVz = 0
  private phase = 0
  private moveBlend = 0
  private crouchBlend = 0
  private proneBlend = 0
  private airBlend = 0
  private aimBlend = 0
  private adsBlend = 0
  private combatTimer = 0
  private hitFlash = 0
  private flinch = 0
  private flinchSide = 1
  private fireRecoil = 0
  private downSince = -1
  private downBlend = 0
  private kneelBlend = 0
  private isDownedHidden = false
  private frame = 0
  private pendingDt = 0
  private idleSeed: number

  constructor(player: PlayerState) {
    this.team = player.team
    this.isBoss = Boolean(player.isBoss)
    this.smoothYaw = player.yaw
    this.smoothPitch = player.pitch
    this.currentWeaponId = player.weapon
    const look = lookForPlayer(player)
    this.idleSeed = (hashString(player.id) % 1000) / 1000
    this.geo = bodyGeometry(look)
    this.L = this.geo.layout

    // Skeleton in bind pose.
    const pos = bonePositions(this.L)
    for (let i = 0; i < BONE_COUNT; i++) {
      const b = new THREE.Bone()
      const parent = BONE_PARENT[i]
      if (parent >= 0) {
        b.position.set(pos[i][0] - pos[parent][0], pos[i][1] - pos[parent][1], pos[i][2] - pos[parent][2])
        this.bones[parent].add(b)
      } else {
        b.position.set(pos[i][0], pos[i][1], pos[i][2])
      }
      this.bones.push(b)
    }
    this.bones[0].updateMatrixWorld(true)
    const skeleton = new THREE.Skeleton(this.bones)

    this.body = new THREE.SkinnedMesh(this.geo.hi.body, MAT.body)
    this.glow = new THREE.SkinnedMesh(this.geo.hi.glow, MAT.glow)
    this.body.add(this.bones[0])
    this.body.bind(skeleton)
    this.glow.bind(skeleton, this.body.bindMatrix)
    const bounds = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.7)
    this.body.boundingSphere = bounds
    this.glow.boundingSphere = bounds.clone()
    this.body.add(this.glow)

    this.weapon = weaponGeometry(this.currentWeaponId)
    this.weaponBody = new THREE.Mesh(this.weapon.body, MAT.weapon)
    this.weaponGlow = new THREE.Mesh(this.weapon.glow, MAT.glow)
    this.weaponMount.add(this.weaponBody, this.weaponGlow)
    this.weaponMount.matrixAutoUpdate = false
    this.bones[B.CHEST].add(this.weaponMount)

    const scale = this.isBoss ? 1.3 : 1
    this.root.scale.setScalar(scale)
    this.root.add(this.body)

    this.shadow = new THREE.Mesh(SHADOW_GEO, MAT.shadow)
    this.shadow.position.y = 0.03
    this.ring = new THREE.Mesh(RING_GEO, this.isBoss ? MAT.ring.boss : MAT.ring[this.team])
    this.ring.position.y = 0.045
    this.root.add(this.shadow, this.ring)
  }

  /** Advances the materials every rig shares (respawn-shield pulse). Call once a frame. */
  static tickShared(time: number): void {
    const t = 0.5 + 0.5 * Math.sin(time * 16)
    MAT.pulse.color.setRGB(0.55 + t * 0.45, 0.9 + t * 0.1, 1)
  }

  triggerHitFlash(fromX?: number, fromZ?: number): void {
    this.hitFlash = 0.12
    this.flinch = 1
    this.combatTimer = 2.5
    if (fromX !== undefined && fromZ !== undefined) {
      const dx = fromX - this.root.position.x
      const dz = fromZ - this.root.position.z
      const rightX = Math.cos(this.smoothYaw)
      const rightZ = -Math.sin(this.smoothYaw)
      this.flinchSide = dx * rightX + dz * rightZ >= 0 ? -1 : 1
    }
  }

  triggerFireRecoil(): void {
    this.fireRecoil = 1
    this.combatTimer = 2.5
  }

  getMuzzleWorldPos(): Vec3 {
    this.root.updateMatrixWorld(true)
    _v1.copy(this.weapon.muzzle)
    this.weaponBody.localToWorld(_v1)
    return [_v1.x, _v1.y, _v1.z]
  }

  get hidden(): boolean {
    return this.isDownedHidden
  }

  private setWeapon(id: WeaponId): void {
    this.currentWeaponId = id
    this.weapon = weaponGeometry(id)
    this.weaponBody.geometry = this.weapon.body
    this.weaponGlow.geometry = this.weapon.glow
  }

  private setLod(level: 0 | 1): void {
    if (level === this.lod) return
    this.lod = level
    const g = level === 0 ? this.geo.hi : this.geo.lo
    this.body.geometry = g.body
    this.glow.geometry = g.glow
  }

  update(player: PlayerState, dt: number, time: number, cameraPos: THREE.Vector3, _radarRevealed: boolean): void {
    const safeDt = Math.max(0.001, Math.min(0.05, dt))

    // Smooth follow of the simulated position and aim.
    const dx = player.x - this.root.position.x
    const dy = player.y - this.root.position.y
    const dz = player.z - this.root.position.z
    const prevX = this.root.position.x
    const prevZ = this.root.position.z
    if (dx * dx + dy * dy + dz * dz > 20) {
      this.root.position.set(player.x, player.y, player.z)
      this.smoothYaw = player.yaw
      this.smoothPitch = player.pitch
    } else {
      const a = 1 - Math.exp(-22 * safeDt)
      this.root.position.x += dx * a
      this.root.position.y += dy * a
      this.root.position.z += dz * a
      const aa = 1 - Math.exp(-16 * safeDt)
      this.smoothYaw = wrapAngle(this.smoothYaw + wrapAngle(player.yaw - this.smoothYaw) * aa)
      this.smoothPitch += (player.pitch - this.smoothPitch) * aa
    }
    this.root.rotation.y = this.smoothYaw
    const visVx = (this.root.position.x - prevX) / safeDt
    const visVz = (this.root.position.z - prevZ) / safeDt
    const useSim = Math.hypot(player.vx, player.vz) > 0.05
    const va = 1 - Math.exp(-12 * safeDt)
    this.smoothVx += ((useSim ? player.vx : visVx) - this.smoothVx) * va
    this.smoothVz += ((useSim ? player.vz : visVz) - this.smoothVz) * va

    if (player.weapon !== this.currentWeaponId) this.setWeapon(player.weapon)

    // Level of detail and update rate by distance.
    const dist = this.root.position.distanceTo(cameraPos)
    if (dist > LOD_FAR) this.setLod(1)
    else if (dist < LOD_NEAR) this.setLod(0)
    this.frame++
    this.pendingDt += safeDt
    const every = dist > 70 ? 3 : dist > 40 ? 2 : 1
    const downed = player.vestState === 'disabled'
    if (!downed && this.downSince < 0 && this.frame % every !== 0) return
    const step = Math.min(0.1, this.pendingDt)
    this.pendingDt = 0

    this.hitFlash = Math.max(0, this.hitFlash - step)
    this.flinch = Math.max(0, this.flinch - step * 4.2)
    this.fireRecoil = Math.max(0, this.fireRecoil - step * 7.5)
    this.combatTimer = Math.max(0, this.combatTimer - step)

    // Tagged-out timeline.
    if (downed) {
      if (this.downSince < 0) {
        this.downSince = time
        this.flinch = 1
      }
    } else if (this.downSince >= 0) {
      this.downSince = -1
      this.downBlend = 0
      this.kneelBlend = 0
    }
    const downT = this.downSince >= 0 ? time - this.downSince : 0
    if (downed && downT > 1.75) {
      this.isDownedHidden = true
      this.root.visible = false
      return
    }
    this.isDownedHidden = false
    this.root.visible = true
    this.shadow.visible = true
    this.ring.visible = !downed

    this.pose(player, step, time, downed, downT)
    this.paint(player, time, downed, downT)
  }

  private paint(player: PlayerState, time: number, downed: boolean, downT: number): void {
    let mat: THREE.Material = MAT.glow
    if (downed) {
      // Vest strobes when tagged, then goes dark.
      mat = downT < 0.55 && Math.floor(downT * 14) % 2 === 0 ? MAT.flash : MAT.dim
    } else if (this.hitFlash > 0) {
      mat = MAT.flash
    } else if (player.invulnTimer > 0) {
      mat = MAT.pulse
    } else if (player.isBoss && player.armor > 0) {
      mat = MAT.shield
    } else if (player.isBoss && (player.bossPhase ?? 1) >= 2) {
      mat = Math.sin(time * 12) > -0.2 ? MAT.rage : MAT.glow
    }
    this.glow.material = mat
    this.weaponGlow.material = downed ? MAT.dim : MAT.glow
  }

  private pose(player: PlayerState, dt: number, time: number, downed: boolean, downT: number): void {
    const L = this.L
    const bones = this.bones

    // Local velocity.
    const yaw = this.smoothYaw
    const fwdX = -Math.sin(yaw)
    const fwdZ = -Math.cos(yaw)
    const rightX = Math.cos(yaw)
    const rightZ = -Math.sin(yaw)
    const vf = downed ? 0 : this.smoothVx * fwdX + this.smoothVz * fwdZ
    const vr = downed ? 0 : this.smoothVx * rightX + this.smoothVz * rightZ
    const speed = Math.hypot(vf, vr)

    const k = (rate: number) => 1 - Math.exp(-rate * dt)
    this.moveBlend += ((speed > 0.45 ? 1 : 0) - this.moveBlend) * k(10)
    this.crouchBlend += ((player.stance === 'crouch' && !downed ? 1 : 0) - this.crouchBlend) * k(14)
    this.proneBlend += ((player.stance === 'prone' && !downed ? 1 : 0) - this.proneBlend) * k(10)
    this.airBlend += ((!player.grounded && !downed ? 1 : 0) - this.airBlend) * k(12)
    const aiming = !downed && (player.ads || this.combatTimer > 0 || player.isBoss === true)
    this.aimBlend += ((aiming ? 1 : 0) - this.aimBlend) * k(9)
    this.adsBlend += ((player.ads && !downed ? 1 : 0) - this.adsBlend) * k(12)
    this.downBlend += ((downed ? 1 : 0) - this.downBlend) * k(16)
    this.kneelBlend += ((downed && downT > 0.75 ? 1 : 0) - this.kneelBlend) * k(6)
    const prone = this.proneBlend
    const crouch = this.crouchBlend * (1 - prone)
    const kneel = this.kneelBlend

    // Gait: feet move on a cycle sized to speed (allowing a little slide at a sprint).
    const stride = Math.min(0.42, 0.1 + speed * 0.05) * (1 - crouch * 0.35)
    const freq = Math.min(3.1, speed / Math.max(0.2, 4 * stride) * 0.62)
    this.phase += Math.PI * 2 * freq * dt
    const mvx = speed > 0.01 ? vr / speed : 0 // local +x = right
    const mvz = speed > 0.01 ? -vf / speed : 0 // local +z = back
    const mb = this.moveBlend * (1 - this.airBlend) * (1 - prone)

    // Hips.
    const bob = Math.abs(Math.sin(this.phase)) * 0.05 * mb
    const breath = Math.sin(time * 2.1 + this.idleSeed * 6) * 0.006
    let hipsY = L.hipsY - 0.02 * mb + bob + breath
    hipsY += (0.58 * L.hs - hipsY) * crouch
    hipsY += (0.5 * L.hs - hipsY) * kneel
    const proneY = 0.2
    hipsY += (proneY - hipsY) * prone
    const hipsZ = prone * 0.28
    // Legs swing toward the direction of travel while the chest keeps facing the aim.
    const strafeYaw = Math.max(-0.55, Math.min(0.55, Math.atan2(vr, Math.max(0.4, Math.abs(vf))) * 0.55)) * mb * (vf >= -0.3 ? 1 : -1)
    const roll = Math.sin(this.phase) * 0.05 * mb
    _hipsPos.set(0, hipsY, hipsZ)
    _eA.set(-prone * 1.48 - 0.06 * mb * (vf > 2 ? 1 : 0), strafeYaw, roll)
    _hipsQ.setFromEuler(_eA)
    bones[B.HIPS].position.copy(_hipsPos)
    bones[B.HIPS].quaternion.copy(_hipsQ)

    // Spine and chest: bladed rifle stance, lean, flinch.
    const blade = -0.28 * this.aimBlend * (1 - prone) * (1 - this.downBlend)
    const lean = Math.max(0, Math.min(1, (vf - 3) / 6)) * 0.18 * (1 - prone) + crouch * 0.22
    const flinchBack = this.flinch * 0.22
    bones[B.SPINE].rotation.set(-lean * 0.5 + flinchBack * 0.4 - kneel * 0.15, -strafeYaw * 0.5 + blade * 0.5, -roll * 0.6)
    bones[B.CHEST].rotation.set(
      -lean * 0.5 + flinchBack + prone * 0.05,
      -strafeYaw * 0.5 + blade * 0.5 + this.flinch * this.flinchSide * 0.18,
      this.flinch * this.flinchSide * 0.1,
    )
    bones[B.NECK].rotation.set(0, -blade * 0.5, 0)
    const pitch = Math.max(-1.0, Math.min(1.0, this.smoothPitch))
    const headPitch = downed ? 0.35 * kneel + 0.1 : pitch * 0.7 + lean + prone * 1.25 - flinchBack * 0.5
    bones[B.HEAD].rotation.set(headPitch, -blade * 0.5, 0)

    // Chest model matrix (to place the blaster in model space and convert to chest space).
    _mChest.compose(_hipsPos, _hipsQ, _one)
    _mTmp.compose(bones[B.SPINE].position, bones[B.SPINE].quaternion.setFromEuler(bones[B.SPINE].rotation), _one)
    _mChest.multiply(_mTmp)
    _mTmp.compose(bones[B.CHEST].position, bones[B.CHEST].quaternion.setFromEuler(bones[B.CHEST].rotation), _one)
    _mChest.multiply(_mTmp)

    // Blaster pose in model space: aimed, low-ready, or raised overhead when tagged out.
    const eyeY = L.headY + 0.11 * L.hs
    const pivotY = L.shoulderY
    const recoil = this.fireRecoil
    // Aimed (hip to ADS).
    const ay = pivotY - 0.06 + (eyeY - 0.075 - (pivotY - 0.06)) * this.adsBlend
    const ax = 0.12 - 0.07 * this.adsBlend
    const az = -0.32 + recoil * 0.05
    const pitchAim = pitch + recoil * 0.08
    _v1.set(ax, ay - pivotY, az - 0.0)
    _v1.applyAxisAngle(_ax.set(1, 0, 0), pitchAim)
    _wPos.set(_v1.x, _v1.y + pivotY, _v1.z)
    _wQ.setFromAxisAngle(_ax.set(1, 0, 0), pitchAim)
    // Low ready.
    _wPos2.set(0.1, pivotY - 0.24, -0.27)
    _wQ2.setFromAxisAngle(_ax.set(1, 0, 0), -0.55)
    const aimW = this.aimBlend
    _wPos2.lerp(_wPos, aimW)
    _wQ2.slerp(_wQ, aimW)
    // Prone: the blaster rests forward near the floor.
    if (prone > 0.01) {
      _wPos.set(0.08, proneY + 0.22, hipsZ - 0.95)
      _wQ.setFromAxisAngle(_ax.set(1, 0, 0), pitch * 0.5)
      _wPos2.lerp(_wPos, prone)
      _wQ2.slerp(_wQ, prone)
    }
    // Tagged out: blaster held up over the head.
    if (this.downBlend > 0.01) {
      _wPos.set(0.0, L.headY + 0.36 * L.hs - kneel * (L.hipsY - 0.5 * L.hs), -0.08)
      _wQ.setFromEuler(_eA.set(0, Math.PI / 2, 0))
      _wPos2.lerp(_wPos, this.downBlend)
      _wQ2.slerp(_wQ, this.downBlend)
    }
    _mWeapon.compose(_wPos2, _wQ2, _one)
    _mInv.copy(_mChest).invert()
    this.weaponMount.matrix.multiplyMatrices(_mInv, _mWeapon)
    this.weaponMount.matrixWorldNeedsUpdate = true

    // Arms: IK onto the grips (in chest space).
    _gripR.copy(this.weapon.rightGrip).applyMatrix4(this.weaponMount.matrix)
    _gripL.copy(this.weapon.leftGrip).applyMatrix4(this.weaponMount.matrix)
    this.solveArm(B.UARM_R, B.FARM_R, B.HAND_R, _gripR, 1)
    this.solveArm(B.UARM_L, B.FARM_L, B.HAND_L, _gripL, -1)

    // Legs: feet placed in model space, solved in hips space.
    const lift = Math.min(0.2, 0.08 + speed * 0.014)
    const pL = this.phase
    const pR = this.phase + Math.PI
    const footBase = (side: -1 | 1, ph: number, out: THREE.Vector3) => {
      const along = stride * Math.cos(ph) * mb
      const up = Math.max(0, -Math.sin(ph)) * lift * mb
      const stagger = side < 0 ? -0.06 : 0.05
      out.set(side * (L.hipX + 0.02) + mvx * along, L.ankleY + up, stagger * (1 - mb) + mvz * along)
      // Crouch: one knee forward, one back.
      out.z += crouch * (side < 0 ? -0.2 : 0.24)
      out.y += crouch * (side < 0 ? 0 : 0.02)
      // Kneel (tagged out): left foot forward, right knee down.
      out.z += kneel * (side < 0 ? -0.24 : 0.32)
      // Airborne tuck.
      out.y += this.airBlend * (side < 0 ? 0.28 : 0.14)
      out.z += this.airBlend * (side < 0 ? -0.08 : 0.1)
    }
    footBase(-1, pL, _footL)
    footBase(1, pR, _footR)
    this.solveLeg(B.THIGH_L, B.SHIN_L, B.FOOT_L, _footL, -1, prone, time)
    this.solveLeg(B.THIGH_R, B.SHIN_R, B.FOOT_R, _footR, 1, prone, time)
  }

  private solveArm(ua: number, fa: number, ha: number, gripChest: THREE.Vector3, side: -1 | 1): void {
    const L = this.L
    const bones = this.bones
    // Shoulder position in chest space is the upper-arm bone's offset.
    _v2.copy(bones[ua].position)
    // The wrist sits a little behind the grip point.
    _v3.copy(gripChest)
    _pole.set(side * 0.55, -0.8, 0.35).normalize()
    solveTwoBone(_v2, _v3, L.upperArm, L.foreArm + 0.04, _pole, _elbow, _end)
    _dir.subVectors(_elbow, _v2).normalize()
    aimQuat(_dir, _pole, _qA) // upper arm in chest space
    bones[ua].quaternion.copy(_qA)
    _dir.subVectors(_end, _elbow).normalize()
    aimQuat(_dir, _pole, _qB) // forearm in chest space
    _qInv.copy(_qA).invert()
    bones[fa].quaternion.copy(_qInv).multiply(_qB)
    bones[fa].position.set(0, -L.upperArm, 0)
    bones[ha].quaternion.identity()
  }

  private solveLeg(th: number, sh: number, ft: number, footModel: THREE.Vector3, side: -1 | 1, prone: number, time: number): void {
    const L = this.L
    const bones = this.bones
    // Foot target into hips space.
    _qInv.copy(_hipsQ).invert()
    _v3.copy(footModel).sub(_hipsPos).applyQuaternion(_qInv)
    if (prone > 0.01) {
      // Prone: legs trail straight back with a small crawl.
      _v1.set(side * (L.hipX + 0.06), -(L.hipsY - L.ankleY) + 0.06, 0.02 + Math.sin(time * 5 + side) * 0.03 * Math.min(1, Math.hypot(this.smoothVx, this.smoothVz)))
      _v3.lerp(_v1, prone)
    }
    _v2.copy(bones[th].position)
    _pole.set(side * 0.12, 0, -1).normalize()
    solveTwoBone(_v2, _v3, L.thigh, L.shin, _pole, _elbow, _end)
    _dir.subVectors(_elbow, _v2).normalize()
    aimQuat(_dir, _pole, _qA)
    bones[th].quaternion.copy(_qA)
    _dir.subVectors(_end, _elbow).normalize()
    aimQuat(_dir, _pole, _qB)
    _qInv.copy(_qA).invert()
    bones[sh].quaternion.copy(_qInv).multiply(_qB)
    // Keep the foot flat on the ground (pointing down and back when prone).
    _qC.copy(_hipsQ).multiply(_qB).invert()
    _qA.setFromAxisAngle(_ax.set(1, 0, 0), prone * -1.2)
    bones[ft].quaternion.copy(_qC).multiply(_qA)
  }

  dispose(): void {
    // Geometry and materials are shared across rigs and live for the session.
    this.body.skeleton.dispose()
  }
}
