/**
 * The campaign's hand-built arenas: a multi-level warehouse with catwalks, a mirror
 * arcade, a rooftop course, a reactor with sweeping lasers, a laned stadium and the
 * final boss arena. Each is built from blocks; the nav graph and cover spots are
 * generated from that geometry (navgen.ts), and missions refer to named landmarks.
 *
 * Only `import type` from maps.ts: maps.ts imports this module, so a value import
 * would be a cycle.
 */
import type {
  ArenaBlock,
  ArenaMapDef,
  ArenaSpotlight,
  BlockMaterial,
  HazardDef,
  JumpPadDef,
  MirrorWall,
  NavNode,
  RotatingShieldDef,
  SectorMarker,
  SpawnPoint,
} from './maps'
import { ArenaGeometry, generateCoverSpots, generateNavGraph } from './navgen'
import type { CampaignMapId, Vec3 } from './types'

const GRAVITY = 23.0
const DEG = Math.PI / 180

type Trim = 'trim_cyan' | 'trim_magenta' | 'trim_gold' | 'trim_lime'

class ArenaBuilder {
  readonly blocks: ArenaBlock[] = []
  readonly mirrors: MirrorWall[] = []
  readonly pads: JumpPadDef[] = []
  readonly links: Array<{ a: Vec3; b: Vec3; jump?: boolean }> = []
  readonly extra: Array<{ pos: Vec3; tag?: NavNode['tag'] }> = []
  readonly landmarks: Record<string, Vec3> = {}
  readonly spotlights: ArenaSpotlight[] = []
  readonly sectors: SectorMarker[] = []
  readonly hazards: HazardDef[] = []

  constructor(
    readonly halfW: number,
    readonly halfD: number,
    readonly wallH: number,
    floor: BlockMaterial = 'floor',
    /** Open sky: a low parapet you can see over, an invisible wall above it, and a skyline beyond. */
    openSky = false,
  ) {
    this.blocks.push({ x: 0, y: -0.5, z: 0, w: halfW * 2 + 2, h: 1, d: halfD * 2 + 2, material: floor })
    const t = 1.4
    const visH = openSky ? 1.2 : wallH
    const y = visH / 2
    this.blocks.push(
      { x: 0, y, z: -halfD - t / 2, w: halfW * 2 + t * 2, h: visH, d: t, material: 'wall' },
      { x: 0, y, z: halfD + t / 2, w: halfW * 2 + t * 2, h: visH, d: t, material: 'wall' },
      { x: -halfW - t / 2, y, z: 0, w: t, h: visH, d: halfD * 2, material: 'wall' },
      { x: halfW + t / 2, y, z: 0, w: t, h: visH, d: halfD * 2, material: 'wall' },
      { x: 0, y: 1.15, z: -halfD + 0.08, w: halfW * 2, h: 0.14, d: 0.12, material: 'trim_cyan', collidable: false },
      { x: 0, y: 1.15, z: halfD - 0.08, w: halfW * 2, h: 0.14, d: 0.12, material: 'trim_magenta', collidable: false },
    )
    if (openSky) {
      // Invisible barrier above the parapet.
      const hy = visH + (wallH - visH) / 2
      const hh = wallH - visH
      this.blocks.push(
        { x: 0, y: hy, z: -halfD - t / 2, w: halfW * 2 + t * 2, h: hh, d: t, material: 'invisible' },
        { x: 0, y: hy, z: halfD + t / 2, w: halfW * 2 + t * 2, h: hh, d: t, material: 'invisible' },
        { x: -halfW - t / 2, y: hy, z: 0, w: t, h: hh, d: halfD * 2, material: 'invisible' },
        { x: halfW + t / 2, y: hy, z: 0, w: t, h: hh, d: halfD * 2, material: 'invisible' },
      )
      // A ring of distant towers (decor, no collision).
      let k = 0
      for (let ang = 0; ang < Math.PI * 2; ang += Math.PI / 9) {
        const r = Math.max(halfW, halfD) + 24 + (k % 3) * 9
        const h = 16 + ((k * 37) % 5) * 7
        const w = 9 + (k % 4) * 3
        this.blocks.push({ x: Math.cos(ang) * r * (halfW / Math.max(halfW, halfD) + 0.35), y: h / 2 - 6, z: Math.sin(ang) * r, w, h, d: w, ry: ang, material: 'wall', collidable: false })
        k++
      }
    }
  }

  /** A box standing on `base`. */
  box(x: number, base: number, z: number, w: number, h: number, d: number, material: BlockMaterial, ry = 0, collidable = true): this {
    this.blocks.push({ x, y: base + h / 2, z, w, h, d, ry: ry || undefined, material, collidable: collidable ? undefined : false })
    return this
  }

  /** A walkable slab whose top is at `top`. */
  slab(x: number, z: number, w: number, d: number, top: number, material: BlockMaterial = 'bridge', thick = 0.4): this {
    this.blocks.push({ x, y: top - thick / 2, z, w, h: thick, d, material })
    return this
  }

  /** A wall from (x1, z1) to (x2, z2). */
  wall(x1: number, z1: number, x2: number, z2: number, h: number, t = 0.5, base = 0, material: BlockMaterial = 'wall'): this {
    const len = Math.hypot(x2 - x1, z2 - z1)
    const ry = Math.atan2(-(z2 - z1), x2 - x1)
    this.blocks.push({ x: (x1 + x2) / 2, y: base + h / 2, z: (z1 + z2) / 2, w: len, h, d: t, ry: ry || undefined, material })
    return this
  }

  /** Glow trim strip along a wall top or ledge (no collision). */
  trim(x1: number, z1: number, x2: number, z2: number, y: number, mat: Trim): this {
    const len = Math.hypot(x2 - x1, z2 - z1)
    const ry = Math.atan2(-(z2 - z1), x2 - x1)
    this.blocks.push({ x: (x1 + x2) / 2, y, z: (z1 + z2) / 2, w: len, h: 0.1, d: 0.14, ry: ry || undefined, material: mat, collidable: false })
    return this
  }

  /** Waist-high glass railing (crouch cover) on a ledge at height `top`. */
  rail(x1: number, z1: number, x2: number, z2: number, top: number): this {
    return this.wall(x1, z1, x2, z2, 1.0, 0.16, top, 'glass')
  }

  crate(x: number, z: number, base = 0, w = 1.5, h = 1.1, d = 1.5, ry = 0): this {
    return this.box(x, base, z, w, h, d, 'crate', ry)
  }

  /** A shipping container (2.6 m tall); `stack` adds a second on top. */
  container(x: number, z: number, along: 'x' | 'z', len = 7, stack = false, mat: BlockMaterial = 'container'): this {
    const w = along === 'x' ? len : 2.5
    const d = along === 'x' ? 2.5 : len
    this.box(x, 0, z, w, 2.6, d, mat)
    if (stack) this.box(x, 2.6, z, w, 2.6, d, mat === 'container' ? 'container_alt' : 'container')
    return this
  }

  /** A walkable ramp between two points; also links the nav graph across it. */
  ramp(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, width: number, material: BlockMaterial = 'ramp'): this {
    const dx = x2 - x1
    const dy = y2 - y1
    const dz = z2 - z1
    const horiz = Math.hypot(dx, dz)
    const length = Math.hypot(horiz, dy)
    const thickness = 0.36
    this.blocks.push({
      x: (x1 + x2) / 2,
      y: (y1 + y2) / 2 - thickness * 0.48,
      z: (z1 + z2) / 2,
      w: width,
      h: thickness,
      d: length + 0.65,
      rx: -Math.atan2(dy, horiz),
      ry: Math.atan2(dx, dz),
      material,
    })
    const ux = dx / horiz
    const uz = dz / horiz
    this.links.push({ a: [x1 - ux * 1.0, y1, z1 - uz * 1.0], b: [x2 + ux * 1.0, y2, z2 + uz * 1.0] })
    return this
  }

  mirror(id: string, x: number, y: number, z: number, w: number, h: number, yaw: number): this {
    this.mirrors.push({ id, x, y, z, w, h, thickness: 0.36, yaw, normal: [Math.sin(yaw), 0, Math.cos(yaw)] })
    return this
  }

  /** A jump pad at (x, y, z) that throws a player onto `to` on a ballistic arc. */
  pad(id: string, x: number, y: number, z: number, to: Vec3): this {
    const dx = to[0] - x
    const dz = to[2] - z
    const dist = Math.hypot(dx, dz)
    const rise = to[1] - y
    const apex = Math.max(0, rise) + 1.7
    const vy = Math.sqrt(2 * GRAVITY * apex)
    const t = vy / GRAVITY + Math.sqrt((2 * (apex - rise)) / GRAVITY)
    const vh = dist / t
    this.pads.push({
      id,
      x,
      y: y + 0.05,
      z,
      radius: 1.5,
      impulse: [(dx / dist) * vh, vy, (dz / dist) * vh],
      targetPos: to,
      ballistic: true,
    })
    this.links.push({ a: [x, y, z], b: to, jump: true })
    return this
  }

  mark(name: string, pos: Vec3, tag?: NavNode['tag']): this {
    this.landmarks[name] = pos
    this.extra.push({ pos, tag })
    return this
  }

  perch(name: string, pos: Vec3): this {
    return this.mark(name, pos, 'sniper_post')
  }

  lamp(x: number, z: number, color: number, y = 10.6): this {
    this.spotlights.push({ pos: [x, y, z], color, radius: 4, height: 8 })
    return this
  }

  sign(label: string, pos: Vec3, yaw: number, color: number): this {
    this.sectors.push({ label, pos, yaw, color })
    return this
  }

  finish(meta: {
    id: CampaignMapId
    name: string
    subtitle: string
    sky: [number, number, number]
    fog: [number, number]
    outdoor?: boolean
    spawns: { cyan: SpawnPoint[]; magenta: SpawnPoint[] }
    flags: { cyan: Vec3; magenta: Vec3 }
    zones: [Vec3, Vec3, Vec3]
    orbit: { center: Vec3; radius: number; height: number }
    rotatingShields?: RotatingShieldDef
    maxY?: number
  }): ArenaMapDef {
    const bounds = { minX: -this.halfW, maxX: this.halfW, minZ: -this.halfD, maxZ: this.halfD, minY: -2, maxY: meta.maxY ?? Math.min(12, this.wallH) }
    const geo = new ArenaGeometry(this.blocks, this.mirrors, this.pads)
    const navNodes = generateNavGraph(geo, { blocks: this.blocks, mirrors: this.mirrors, bounds, links: this.links, extra: this.extra })
    const coverSpots = generateCoverSpots(geo, this.blocks)
    const [a, b, c] = meta.zones
    return {
      id: meta.id,
      name: meta.name,
      subtitle: meta.subtitle,
      themeMode: 'tdm',
      bounds,
      skyTop: meta.sky[0],
      skyHorizon: meta.sky[1],
      fogColor: meta.sky[2],
      fogNear: meta.fog[0],
      fogFar: meta.fog[1],
      blocks: this.blocks,
      mirrors: this.mirrors,
      jumpPads: this.pads,
      pickups: [],
      rotatingShields: meta.rotatingShields,
      spawns: meta.spawns,
      flagBases: meta.flags,
      kothZones: [{ id: `${meta.id}-hill`, label: 'OBJECTIVE', pos: b, radius: 5 }],
      domZones: [
        { id: 'A', label: 'ALPHA', pos: a, radius: 5 },
        { id: 'B', label: 'BRAVO', pos: b, radius: 5 },
        { id: 'C', label: 'CHARLIE', pos: c, radius: 5 },
      ],
      spotlights: this.spotlights,
      sectors: this.sectors,
      navNodes,
      spectatorOrbit: meta.orbit,
      outdoor: meta.outdoor,
      landmarks: this.landmarks,
      hazards: this.hazards.length ? this.hazards : undefined,
      coverSpots,
    }
  }
}

function spawnRow(cx: number, y: number, cz: number, yaw: number, dx: number, dz: number): SpawnPoint[] {
  return [-2, -1, 0, 1, 2].map((i) => ({ pos: [cx + dx * i, y + 0.1, cz + dz * i] as Vec3, yaw }))
}

// ============================================================================
// 1. DOCKSIDE WAREHOUSE — office mezzanine, catwalks, container stacks, racks, loading bay
// ============================================================================
function buildWarehouse(): ArenaMapDef {
  const A = new ArenaBuilder(30, 44, 11.5, 'concrete')
  // Ceiling beams (decor).
  for (const z of [-30, -10, 10, 30]) A.box(0, 10.6, z, 60, 0.5, 0.8, 'ceiling', 0, false)

  // Office mezzanine (top 4.2) over the north office; player insertion point.
  A.slab(0, -39, 60, 10, 4.2, 'grate')
  // Office front wall under the mezzanine with four doorways.
  for (const [x1, x2] of [
    [-30, -22.6],
    [-19.4, -10.6],
    [-7.4, 7.4],
    [10.6, 19.4],
    [22.6, 30],
  ]) {
    A.wall(x1, -34.3, x2, -34.3, 3.8, 0.6)
  }
  A.trim(-30, -34.0, 30, -34.0, 3.7, 'trim_gold')
  for (const x of [-24, -12, 12, 24]) A.box(x, 0, -39, 0.8, 3.8, 0.8, 'pillar')
  // Office desks (crouch cover inside the office).
  A.crate(-16, -40.5, 0, 2.4, 1.0, 1.2).crate(-5, -38, 0, 2.4, 1.0, 1.2).crate(5, -41, 0, 2.4, 1.0, 1.2).crate(16, -38, 0, 2.4, 1.0, 1.2)
  A.crate(-27, -38.5, 0, 1.4, 1.0, 2.4).crate(27, -41, 0, 1.4, 1.0, 2.4)
  // Mezzanine railing (gap for the grand stair) and cover on top.
  A.rail(-25.5, -34.15, -2.3, -34.15, 4.2).rail(2.3, -34.15, 25.5, -34.15, 4.2)
  A.crate(-13, -40, 4.2, 2.0, 1.1, 1.4).crate(12, -41, 4.2, 2.0, 1.1, 1.4).crate(-8, -43, 4.2, 1.4, 1.1, 1.4)
  // Grand stair from the mezzanine down to the yard.
  A.ramp(0, 4.2, -34.4, 0, 0, -21.6, 4.0)

  // Catwalks along both long walls (top 4.2) and two cross bridges.
  A.slab(-27.75, -4, 4.5, 60, 4.2, 'grate').slab(27.75, -4, 4.5, 60, 4.2, 'grate')
  for (const s of [-1, 1]) {
    const x = s * 25.58
    A.rail(x, -34, x, -9.7, 4.2).rail(x, -6.3, x, 12.4, 4.2).rail(x, 15.6, x, 26, 4.2)
    A.trim(x, -34, x, 26, 4.25, s < 0 ? 'trim_cyan' : 'trim_magenta')
  }
  A.slab(0, -8, 51, 3, 4.2, 'grate').slab(0, 14, 51, 3, 4.2, 'grate')
  A.rail(-25.5, -9.42, -9.8, -9.42, 4.2).rail(-6.2, -9.42, 25.5, -9.42, 4.2).rail(-25.5, -6.58, 25.5, -6.58, 4.2)
  A.rail(-25.5, 12.58, 25.5, 12.58, 4.2).rail(-25.5, 15.42, 6.2, 15.42, 4.2).rail(9.8, 15.42, 25.5, 15.42, 4.2)
  // Ramps up to the bridges and down from the catwalks into the loading bay.
  A.ramp(-8, 0, -21.8, -8, 4.2, -9.4, 3.2)
  A.ramp(8, 0, 27.8, 8, 4.2, 15.4, 3.2)
  A.ramp(-27.75, 4.2, 25.9, -27.75, 0, 38.6, 3.8)
  A.ramp(27.75, 4.2, 25.9, 27.75, 0, 38.6, 3.8)

  // Office yard.
  A.box(-17, 0, -27, 2.2, 1.6, 3.2, 'container_alt')
  A.crate(-24, -28).crate(14, -29, 0, 1.8).crate(21, -25).crate(5, -27, 0, 2.4, 1.0, 1.2).crate(-12.5, -24.5, 0, 3.6, 1.1, 1.0)
  // Container stacks: three aisles and a cross aisle under the north bridge.
  A.container(-19, -14, 'z', 7, true)
  A.container(-19, -1, 'z', 7, false, 'container_alt')
  A.container(3.5, -16, 'z', 7, false, 'container_alt')
  A.container(-2.5, -1, 'x', 6.5)
  A.container(14, -15, 'x', 7, true, 'container_alt')
  A.container(19, -1, 'z', 7)
  A.crate(-12.5, -15).crate(10, -8).crate(-13, -3.5).crate(9.5, 1.5).crate(0, -10.5, 0, 2.2, 1.0, 1.2).crate(-24, -12).crate(24, -9)
  // Racks (tall shelving) and the long east-west lanes between them.
  A.box(-17, 0, 7, 10, 3.4, 1.2, 'pillar').box(2, 0, 7, 10, 3.4, 1.2, 'pillar')
  A.box(-6, 0, 21, 10, 3.4, 1.2, 'pillar').box(18, 0, 21, 9, 3.4, 1.2, 'pillar')
  A.crate(-18.5, 16.5).crate(14, 9.5).crate(-1, 14.5, 0, 2.2, 1.0, 1.2).crate(20, 15).crate(-14, 25.5).crate(13, 26)
  // Loading bay: dock platform (top 1.2), a parked truck, ramps.
  A.box(0, 0, 39, 32, 1.2, 10, 'concrete')
  A.ramp(0, 0, 29.6, 0, 1.2, 34.3, 6.0)
  A.ramp(-21.4, 0, 39, -15.9, 1.2, 39, 3.0)
  A.ramp(21.4, 0, 39, 15.9, 1.2, 39, 3.0)
  A.box(-8, 1.2, 40.5, 5.0, 3.2, 7.0, 'container')
  A.crate(6, 37, 1.2).crate(12.5, 41, 1.2, 1.6, 1.1, 2.4).crate(-1.5, 42.5, 1.2)
  A.crate(-11.5, 31).crate(11.5, 30.5).crate(-22, 32.5, 0, 1.8).crate(22, 31.5, 0, 1.8)
  A.trim(-16, 34.05, 16, 34.05, 1.25, 'trim_gold')

  // Mirrors: bank shots round the container corners and across the bay.
  A.mirror('wh-m1', -23.6, 1.7, -19.5, 3.8, 3.0, 45 * DEG)
  A.mirror('wh-m2', 23.6, 1.7, -19.5, 3.8, 3.0, -45 * DEG)
  A.mirror('wh-m3', -10.5, 1.7, 3.8, 3.6, 3.0, 40 * DEG)
  A.mirror('wh-m4', 10.5, 1.7, 3.8, 3.6, 3.0, -40 * DEG)
  A.mirror('wh-m5', -24.2, 1.7, 29.5, 3.6, 3.0, 135 * DEG)
  A.mirror('wh-m6', 24.2, 1.7, 29.5, 3.6, 3.0, -135 * DEG)

  for (const z of [-22, 0, 20]) A.lamp(-14, z, 0xffe9b0).lamp(14, z, 0xffe9b0)
  A.lamp(0, 38, 0xffb347)
  A.sign('OFFICE · MEZZANINE', [0, 7.4, -43.3], 0, 0x00f5ff)
  A.sign('LOADING BAY', [0, 7.4, 43.3], Math.PI, 0xffb347)

  A.mark('start', [0, 4.2, -41]).mark('yard', [6, 0, -24.5]).mark('stair-foot', [0, 0, -19])
  A.mark('cross-aisle', [-8, 0, -8]).mark('bridge-north', [0, 4.2, -8]).mark('bridge-south', [0, 4.2, 14])
  A.mark('manifest-w', [-27.75, 4.2, -17]).mark('manifest-e', [27.75, 4.2, 5]).mark('racks', [-5, 0, 14])
  A.mark('dock', [4, 1.2, 39]).mark('truck', [10, 1.2, 42])
  A.mark('e-office-w', [-21, 0, -38]).mark('e-office-e', [21, 0, -40]).mark('e-yard-w', [-22, 0, -24]).mark('e-yard-e', [20, 0, -29])
  A.mark('e-cont-w', [-23.5, 0, -7]).mark('e-cont-e', [23.5, 0, -6]).mark('e-cont-c', [7, 0, -5]).mark('e-cont-n', [9, 0, -19])
  A.mark('e-racks-w', [-21, 0, 14]).mark('e-racks-e', [21, 0, 13]).mark('e-racks-s', [-2, 0, 26])
  A.mark('e-cat-w', [-27.75, 4.2, 8]).mark('e-cat-e', [27.75, 4.2, 18])
  A.mark('e-bay-w', [-23, 0, 36]).mark('e-bay-e', [23, 0, 35]).mark('e-dock-w', [-12, 1.2, 36.5]).mark('e-dock-e', [12, 1.2, 37])
  A.perch('p-bridge-south', [-14, 4.2, 14]).perch('p-cat-e', [27.75, 4.2, 22]).perch('p-cat-w', [-27.75, 4.2, 22]).perch('p-bridge-north', [14, 4.2, -8])

  return A.finish({
    id: 'dockside-warehouse',
    name: 'Dockside Warehouse',
    subtitle: 'Office mezzanine, catwalks, container stacks and a loading bay',
    sky: [0x10141c, 0x262a33, 0x161a22],
    fog: [42, 150],
    spawns: { cyan: spawnRow(0, 4.2, -41.5, Math.PI, 3, 0), magenta: spawnRow(4, 1.2, 40, 0, 2.5, 0) },
    flags: { cyan: [0, 4.2, -40], magenta: [4, 1.2, 39] },
    zones: [
      [0, 0, -26],
      [0, 4.2, 14],
      [4, 1.2, 39],
    ],
    orbit: { center: [0, 3, 0], radius: 34, height: 12 },
  })
}

// ============================================================================
// 2. MIRROR ARCADE — four game rooms, cabinet lanes, a prize stage and mirror corners
// ============================================================================
function buildArcade(): ArenaMapDef {
  const A = new ArenaBuilder(36, 36, 10.5, 'floor')
  const H = 3.0
  // Four game rooms. Each side has one doorway; doorways are staggered so routes loop.
  const room = (sx: 1 | -1, sz: 1 | -1) => {
    const x0 = sx * 7
    const x1 = sx * 30
    const z0 = sz * 7
    const z1 = sz * 30
    // Outer side along x (by the perimeter ring): doorway in the middle.
    A.wall(x0, z1, sx * 17, z1, H, 0.5, 0, 'neon_wall').wall(sx * 21, z1, x1, z1, H, 0.5, 0, 'neon_wall')
    // Inner side along x (by the east-west corridor): doorway near the outer end.
    A.wall(x0, z0, sx * 22, z0, H, 0.5, 0, 'neon_wall').wall(sx * 26, z0, x1, z0, H, 0.5, 0, 'neon_wall')
    // Outer side along z (by the perimeter ring).
    A.wall(x1, z0, x1, sz * 12, H, 0.5, 0, 'neon_wall').wall(x1, sz * 16, x1, z1, H, 0.5, 0, 'neon_wall')
    // Inner side along z (by the north-south corridor): doorway in the middle.
    A.wall(x0, z0, x0, sz * 18, H, 0.5, 0, 'neon_wall').wall(x0, sz * 22, x0, z1, H, 0.5, 0, 'neon_wall')
    A.trim(x0, z0, x1, z0, H + 0.04, sz < 0 ? 'trim_cyan' : 'trim_magenta')
    A.trim(x0, z1, x1, z1, H + 0.04, sz < 0 ? 'trim_cyan' : 'trim_magenta')
    // Cabinets (tall cover) and a prize counter (low cover).
    for (const [cx, cz] of [
      [13, 12],
      [25, 12],
      [13, 25],
      [25, 25],
    ]) {
      A.box(sx * cx, 0, sz * cz, 1.1, 2.3, 1.1, 'neon_wall')
    }
    A.box(sx * 19, 0, sz * 14.5, 4.2, 1.1, 1.0, 'neon_wall')
    A.box(sx * 15, 0, sz * 19, 1.0, 1.1, 3.0, 'neon_wall')
    // A room mirror in the far corner.
    A.mirror(`ar-room-${sx}${sz}`, sx * 27.2, 1.6, sz * 27.2, 3.4, 2.8, Math.atan2(-sx, -sz))
  }
  room(-1, -1)
  room(1, -1)
  room(-1, 1)
  room(1, 1)

  // Prize stage in the centre (top 1.4) with four ramps and glass cover.
  A.box(0, 0, 0, 10, 1.4, 10, 'bridge')
  A.ramp(0, 0, -9.8, 0, 1.4, -5.15, 3.4).ramp(0, 0, 9.8, 0, 1.4, 5.15, 3.4)
  A.ramp(-9.8, 0, 0, -5.15, 1.4, 0, 3.4).ramp(9.8, 0, 0, 5.15, 1.4, 0, 3.4)
  A.wall(-3.6, -2.8, -1.4, -2.8, 1.0, 0.16, 1.4, 'glass').wall(1.4, 2.8, 3.6, 2.8, 1.0, 0.16, 1.4, 'glass')
  A.wall(-2.8, 1.4, -2.8, 3.6, 1.0, 0.16, 1.4, 'glass').wall(2.8, -3.6, 2.8, -1.4, 1.0, 0.16, 1.4, 'glass')
  A.trim(-5, -5.02, 5, -5.02, 1.42, 'trim_gold').trim(-5, 5.02, 5, 5.02, 1.42, 'trim_gold')
  // Mirror pylons where the corridors meet the hall: shots bounce across the stage.
  for (const [x, z] of [
    [-4.6, -8.8],
    [4.6, 8.8],
    [-8.8, 4.6],
    [8.8, -4.6],
  ]) {
    A.mirror(`ar-stage-${x}${z}`, x, 1.6, z, 2.4, 3.0, Math.atan2(-x, -z))
  }

  // North and south balconies over the perimeter ring (top 4.2), sniper perches.
  for (const s of [-1, 1] as const) {
    A.slab(0, s * 33.5, 28, 5, 4.2, 'sniper_deck')
    A.rail(-14, s * 31.08, -2.1, s * 31.08, 4.2).rail(2.1, s * 31.08, 14, s * 31.08, 4.2)
    A.trim(-14, s * 31.0, 14, s * 31.0, 4.25, s < 0 ? 'trim_cyan' : 'trim_magenta')
    A.ramp(0, 4.2, s * 31.0, 0, 0, s * 19.5, 3.4)
    A.crate(-9, s * 34.5, 4.2, 1.6, 1.0, 1.2).crate(9, s * 34.5, 4.2, 1.6, 1.0, 1.2)
  }
  // Cabinet lanes (tall cover) in the four corridors, staggered so lanes weave.
  for (const [x, z] of [
    [-4.8, -26],
    [4.8, -21],
    [-4.8, -15],
    [4.8, -11.5],
    [4.8, 26],
    [-4.8, 21],
    [4.8, 15],
    [-4.8, 11.5],
    [-26, -4.8],
    [-21, 4.8],
    [-15, -4.8],
    [-11.5, 4.8],
    [26, 4.8],
    [21, -4.8],
    [15, 4.8],
    [11.5, -4.8],
  ]) {
    A.box(x, 0, z, 1.1, 2.3, 1.1, 'neon_wall')
  }
  // Corner mirrors in the perimeter ring.
  for (const [x, z] of [
    [-33.4, -33.4],
    [33.4, -33.4],
    [-33.4, 33.4],
    [33.4, 33.4],
  ]) {
    A.mirror(`ar-corner-${x}${z}`, x, 1.6, z, 3.6, 3.0, Math.atan2(-x, -z))
  }

  for (const [x, z] of [
    [-19, -19],
    [19, -19],
    [-19, 19],
    [19, 19],
  ]) {
    A.lamp(x, z, x * z < 0 ? 0xff2bd6 : 0x00f5ff, 9.8)
  }
  A.lamp(0, 0, 0xffe600, 9.8)
  A.sign('PRIZE STAGE', [0, 6.5, -35.3], 0, 0xffe600)
  A.sign('HIGH SCORES', [0, 6.5, 35.3], Math.PI, 0xff2bd6)

  A.mark('start', [-20, 0, -33.5]).mark('stage', [0, 1.4, 0]).mark('exit', [21, 0, 33.5])
  A.mark('t-nw', [-19, 0, -21]).mark('t-ne', [21, 0, -19]).mark('t-sw', [-21, 0, 19]).mark('t-se', [19, 0, 21])
  A.mark('n-corridor', [0, 0, -14]).mark('s-corridor', [0, 0, 14]).mark('w-corridor', [-14, 0, 0]).mark('e-corridor', [14, 0, 0])
  A.mark('e-ring-ne', [33.5, 0, -20]).mark('e-ring-se', [33.5, 0, 20]).mark('e-ring-sw', [-33.5, 0, 20]).mark('e-ring-s', [0, 0, 33.5])
  A.mark('e-hall-n', [-8, 0, -10]).mark('e-hall-s', [8, 0, 10])
  A.perch('balcony-n', [-5.5, 4.2, -33]).perch('balcony-s', [5.5, 4.2, 33]).perch('balcony-s2', [-5.5, 4.2, 33])

  return A.finish({
    id: 'mirror-arcade',
    name: 'Mirror Arcade',
    subtitle: 'Four game rooms, cabinet lanes, a prize stage and mirrors on every corner',
    sky: [0x140a1e, 0x2a1240, 0x1a0c26],
    fog: [36, 125],
    spawns: { cyan: spawnRow(-20, 0, -33.5, Math.PI, 2.5, 0), magenta: spawnRow(20, 0, 33.5, 0, 2.5, 0) },
    flags: { cyan: [-20, 0, -33.5], magenta: [20, 0, 33.5] },
    zones: [
      [-19, 0, -21],
      [0, 1.4, 0],
      [19, 0, 21],
    ],
    orbit: { center: [0, 2, 0], radius: 30, height: 11 },
  })
}

// ============================================================================
// 3. ROOFTOP RUN — six rooftops at different heights, plank bridges, alleys below
// ============================================================================
function buildRooftops(): ArenaMapDef {
  const A = new ArenaBuilder(32, 52, 12, 'concrete', true)
  const building = (x0: number, x1: number, z0: number, z1: number, top: number) => {
    A.box((x0 + x1) / 2, 0, (z0 + z1) / 2, x1 - x0, top - 0.3, z1 - z0, 'wall')
    A.slab((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, top, 'concrete', 0.3)
    A.trim(x0, z0, x1, z0, top + 0.02, 'trim_gold').trim(x0, z1, x1, z1, top + 0.02, 'trim_gold')
  }
  building(-30, -8, -50, -32, 6.0) // A: start
  building(2, 30, -50, -30, 4.5) // B
  building(-30, -10, -22, 2, 7.0) // C: high roof
  building(6, 30, -14, 8, 5.0) // D
  building(-30, -6, 12, 32, 4.0) // E
  building(2, 30, 18, 50, 6.0) // F: helipad

  // Plank bridges and stair ramps between roofs.
  A.ramp(-7.9, 6.0, -41, 1.9, 4.5, -41, 2.6, 'bridge') // A-B
  A.ramp(-20, 6.0, -31.9, -20, 7.0, -21.9, 2.6, 'bridge') // A-C
  A.ramp(18, 4.5, -29.9, 18, 5.0, -13.9, 2.6, 'bridge') // B-D
  A.ramp(-9.9, 7.0, -8, 5.9, 5.0, -8, 2.6, 'bridge') // C-D
  A.ramp(-20, 7.0, 1.9, -20, 4.0, 11.9, 2.8, 'bridge') // C-E
  A.ramp(18, 5.0, 7.9, 18, 6.0, 17.9, 2.6, 'bridge') // D-F
  A.ramp(-5.9, 4.0, 24, 1.9, 6.0, 24, 2.6, 'bridge') // E-F
  // Fire escapes from the alleys.
  A.ramp(26.5, 0, -16.2, 26.5, 4.5, -29.9, 2.6) // street -> B
  A.ramp(-24, 0, 44.6, -24, 4.0, 32.1, 2.6) // street -> E
  A.ramp(-28, 0, -24.8, -28, 6.0, -32.1, 2.4) // street -> A (steep service stair)
  // Jump pads from the street.
  A.pad('rt-pad-f', -2, 0, 40, [6, 6.0, 40])
  A.pad('rt-pad-c', -1, 0, -12, [-13, 7.0, -12])
  A.pad('rt-pad-d', 2, 0, 0, [10, 5.0, 0])

  // Roof cover: AC units, sheds, skylights, water tanks.
  const ac = (x: number, z: number, top: number) => A.box(x, top, z, 1.8, 1.2, 1.4, 'container_alt')
  const shed = (x: number, z: number, top: number, w = 3, d = 3) => A.box(x, top, z, w, 2.6, d, 'container')
  ac(-24, -45, 6.0)
  ac(-14, -38, 6.0)
  shed(-26, -36, 6.0)
  A.box(-12, 6.0, -46, 3.2, 0.8, 2.0, 'glass')
  ac(8, -44, 4.5)
  ac(24, -36, 4.5)
  shed(12, -34, 4.5, 4, 2.6)
  A.box(26, 4.5, -46, 2.4, 3.2, 2.4, 'pillar') // water tank
  ac(-25, -16, 7.0)
  ac(-15, -4, 7.0)
  shed(-24, -2, 7.0)
  A.box(-14, 7.0, -17, 3.4, 0.8, 2.2, 'glass')
  ac(12, -9, 5.0)
  ac(25, 2, 5.0)
  shed(22, -10, 5.0, 3.6, 3)
  A.box(12, 5.0, 4, 3.0, 0.8, 2.0, 'glass')
  ac(-24, 16, 4.0)
  ac(-12, 27, 4.0)
  shed(-25, 27, 4.0)
  A.box(-14, 4.0, 18, 3.2, 0.8, 2.0, 'glass')
  ac(8, 22, 6.0)
  ac(26, 46, 6.0)
  shed(25, 24, 6.0)
  A.box(8, 6.0, 46, 2.4, 3.2, 2.4, 'pillar')
  // Helipad (decal) on roof F.
  A.box(16, 6.0, 36, 11, 0.06, 11, 'sniper_deck', 0, false)
  A.trim(10.5, 30.5, 21.5, 30.5, 6.08, 'trim_lime').trim(10.5, 41.5, 21.5, 41.5, 6.08, 'trim_lime')
  // Street cover: cars and dumpsters.
  for (const [x, z, ry] of [
    [-3, -44, 0],
    [-2, -22, 0.3],
    [0, 12, 0],
    [-3, 34, -0.2],
    [29, -22, 0],
    [-20, -27, 1.57],
    [-20, 8, 1.57],
    [20, 13, 1.57],
  ]) {
    A.box(x, 0, z, 1.9, 1.4, 4.2, 'container_alt', ry)
  }
  A.crate(4, -26, 0, 1.6, 1.3, 2.4).crate(-6, 6, 0, 1.6, 1.3, 2.4).crate(-28, 40).crate(28, 14)
  // Billboards are mirrors: bank shots between roofs.
  A.mirror('rt-bill-c', -29.2, 9.0, -10, 7, 3.4, 90 * DEG)
  A.mirror('rt-bill-b', 29.2, 7.2, -42, 6, 3.4, -90 * DEG)
  A.mirror('rt-bill-e', -29.2, 6.2, 22, 6, 3.4, 90 * DEG)
  A.mirror('rt-bill-f', 29.2, 8.2, 30, 6, 3.4, -90 * DEG)
  A.mirror('rt-street', 15, 1.6, -22, 4, 3.0, 20 * DEG)

  A.sign('ROOF A', [-19, 8.5, -51.3], 0, 0x00f5ff)
  A.sign('HELIPAD', [16, 9.0, 51.3], Math.PI, 0x6dff3b)

  A.mark('start', [-20, 6.0, -45]).mark('a-south', [-20, 6.0, -35]).mark('c-north', [-20, 7.0, -18]).mark('c-east', [-13, 7.0, -8])
  A.mark('d-west', [9, 5.0, -8]).mark('d-north', [18, 5.0, -11]).mark('d-south', [18, 5.0, 5]).mark('f-north', [18, 6.0, 21]).mark('helipad', [16, 6.0, 36])
  A.mark('street-mid', [0, 0, -5]).mark('street-n', [-3, 0, -28]).mark('street-s', [-1, 0, 28])
  A.mark('e-b-west', [6, 4.5, -38]).mark('e-b-east', [22, 4.5, -42]).mark('e-c-south', [-22, 7.0, -6]).mark('e-d-east', [26, 5.0, -4])
  A.mark('e-e-mid', [-18, 4.0, 22]).mark('e-f-east', [26, 6.0, 34]).mark('e-f-south', [14, 6.0, 46]).mark('e-street-e', [4, 0, 13])
  A.perch('p-b-corner', [27, 4.5, -32]).perch('p-c-sw', [-27, 7.0, 0]).perch('p-f-ne', [27, 6.0, 20]).perch('p-e-south', [-26, 4.0, 30])

  return A.finish({
    id: 'rooftop-run',
    name: 'Rooftop Run',
    subtitle: 'Six rooftops at different heights, plank bridges and alleys below',
    sky: [0x1a2350, 0x7a4f7c, 0x3d3463],
    fog: [70, 210],
    outdoor: true,
    spawns: { cyan: spawnRow(-19, 6.0, -48, Math.PI, 2.5, 0), magenta: spawnRow(16, 6.0, 44, 0, 2.5, 0) },
    flags: { cyan: [-20, 6.0, -45], magenta: [16, 6.0, 36] },
    zones: [
      [-20, 7.0, -10],
      [18, 5.0, -2],
      [16, 6.0, 36],
    ],
    orbit: { center: [0, 6, 0], radius: 40, height: 18 },
  })
}

// ============================================================================
// 4. REACTOR DEPTHS — core ring, radial bridges, balconies and sweeping floor lasers
// ============================================================================
function buildReactor(): ArenaMapDef {
  const A = new ArenaBuilder(40, 40, 11.5, 'floor')
  // Reactor core column (octagonal prism, not walkable).
  A.box(0, 0, 0, 8.4, 11.5, 8.4, 'neon_wall').box(0, 0, 0, 8.4, 11.5, 8.4, 'neon_wall', 45 * DEG)
  // Inner ring catwalk (top 3.6), eight segments.
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4
    A.blocks.push({ x: 8.6 * Math.cos(a), y: 3.4, z: 8.6 * Math.sin(a), w: 4.4, h: 0.4, d: 8.4, ry: -a, material: 'grate' })
  }
  // Ring supports.
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4 + Math.PI / 8
    A.box(10.2 * Math.cos(a), 0, 10.2 * Math.sin(a), 0.7, 3.2, 0.7, 'pillar')
  }
  // Radial bridges to the four balconies.
  A.slab(0, -21, 3.2, 21, 3.6, 'grate').slab(0, 21, 3.2, 21, 3.6, 'grate')
  A.slab(-21, 0, 21, 3.2, 3.6, 'grate').slab(21, 0, 21, 3.2, 3.6, 'grate')
  // Balconies along the walls (top 3.6) with ramps down at one end each.
  A.slab(0, -35.5, 26, 9, 3.6, 'sniper_deck').slab(0, 35.5, 26, 9, 3.6, 'sniper_deck')
  A.slab(-35.5, 0, 9, 26, 3.6, 'sniper_deck').slab(35.5, 0, 9, 26, 3.6, 'sniper_deck')
  A.ramp(13.2, 3.6, -36, 25, 0, -36, 3.4).ramp(-13.2, 3.6, 36, -25, 0, 36, 3.4)
  A.ramp(-36, 3.6, -13.2, -36, 0, -25, 3.4).ramp(36, 3.6, 13.2, 36, 0, 25, 3.4)
  for (const [x1, z1, x2, z2] of [
    [-13, -31.1, -1.8, -31.1],
    [1.8, -31.1, 13, -31.1],
    [-13, 31.1, -1.8, 31.1],
    [1.8, 31.1, 13, 31.1],
    [-31.1, -13, -31.1, -1.8],
    [-31.1, 1.8, -31.1, 13],
    [31.1, -13, 31.1, -1.8],
    [31.1, 1.8, 31.1, 13],
  ]) {
    A.rail(x1, z1, x2, z2, 3.6)
  }
  // Floor: coolant pipes (low cover), valve housings, a few tall tanks.
  for (const [x, z, w, d] of [
    [-20, -14, 7, 1.0],
    [20, 14, 7, 1.0],
    [14, -20, 1.0, 7],
    [-14, 20, 1.0, 7],
    [-27, -6, 1.0, 6],
    [27, 6, 1.0, 6],
    [6, 27, 6, 1.0],
    [-6, -27, 6, 1.0],
  ]) {
    A.box(x, 0, z, w, 1.05, d, 'container_alt')
  }
  for (const [x, z] of [
    [-24, -24],
    [24, -24],
    [-24, 24],
    [24, 24],
  ]) {
    A.box(x + Math.sign(x) * 4.2, 0, z - Math.sign(z) * 1.5, 2.2, 3.0, 2.2, 'pillar')
    A.crate(x - Math.sign(x) * 3.2, z + Math.sign(z) * 3.4, 0, 2.2, 1.1, 1.2)
  }
  for (const [x, z] of [
    [-18, 30],
    [30, -18],
    [-30, 18],
    [18, -30],
  ]) {
    A.box(x, 0, z, 2.6, 3.2, 2.6, 'container')
  }
  // Rotating cover shields ride the inner ring.
  const shields: RotatingShieldDef = { radius: 8.6, y: 3.6 + 1.1, w: 2.6, h: 2.2, d: 0.5, count: 4, angularSpeed: 0.18 }
  // Sweeping lasers on the floor: one low (jump it), one chest-high (crouch under it).
  A.hazards.push(
    { id: 'rx-low', center: [0, 0, 0], innerRadius: 11.5, length: 27, y: 0.45, angularSpeed: 0.21, phase: 0, damage: 32 },
    { id: 'rx-high', center: [0, 0, 0], innerRadius: 11.5, length: 27, y: 1.25, angularSpeed: -0.16, phase: Math.PI, damage: 32 },
  )
  // Mirrors on the balconies and floor.
  A.mirror('rx-m-n', -9, 5.3, -38.6, 4, 3.0, 0).mirror('rx-m-s', 9, 5.3, 38.6, 4, 3.0, Math.PI)
  A.mirror('rx-m-w', -38.6, 5.3, 9, 4, 3.0, 90 * DEG).mirror('rx-m-e', 38.6, 5.3, -9, 4, 3.0, -90 * DEG)
  A.mirror('rx-f-ne', 31, 1.6, -31, 3.6, 3.0, -135 * DEG).mirror('rx-f-sw', -31, 1.6, 31, 3.6, 3.0, 45 * DEG)

  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4
    A.lamp(24 * Math.cos(a), 24 * Math.sin(a), 0x22d3ee)
  }
  A.lamp(0, -20, 0xff3b58).lamp(0, 20, 0xff3b58)
  A.sign('REACTOR DEPTHS · CORE 7', [0, 7.5, -39.3], 0, 0x22d3ee)

  A.mark('start', [-33, 0, -33]).mark('v-ne', [25, 0, -25]).mark('v-se', [25, 0, 25]).mark('v-sw', [-25, 0, 25])
  A.mark('ring-n', [0, 3.6, -8.6]).mark('ring-s', [0, 3.6, 8.6]).mark('ring-e', [8.6, 3.6, 0]).mark('ring-w', [-8.6, 3.6, 0])
  A.mark('bal-n', [0, 3.6, -35]).mark('bal-s', [0, 3.6, 35]).mark('bal-e', [35, 3.6, 0]).mark('bal-w', [-35, 3.6, 0])
  A.mark('floor-n', [0, 0, -24]).mark('floor-s', [0, 0, 24]).mark('floor-e', [24, 0, 0]).mark('floor-w', [-24, 0, 0])
  A.mark('e-ne-1', [30, 0, -10]).mark('e-se-1', [10, 0, 30]).mark('e-sw-1', [-30, 0, 10]).mark('e-nw-1', [-10, 0, -30])
  A.perch('p-bal-e', [36, 3.6, -8]).perch('p-bal-s', [8, 3.6, 36]).perch('p-bal-n', [8, 3.6, -36]).perch('p-bal-w', [-36, 3.6, 8])

  return A.finish({
    id: 'reactor-depths',
    name: 'Reactor Depths',
    subtitle: 'A core ring with moving shields, radial bridges and sweeping floor lasers',
    sky: [0x081418, 0x0f2a33, 0x0b1d24],
    fog: [40, 140],
    spawns: { cyan: spawnRow(-33, 0, -33, Math.PI * 0.75, 1.6, -1.6), magenta: spawnRow(30, 0, 30, -Math.PI * 0.25, 1.6, -1.6) },
    flags: { cyan: [-33, 0, -33], magenta: [25, 0, 25] },
    zones: [
      [25, 0, -25],
      [0, 3.6, -8.6],
      [-25, 0, 25],
    ],
    orbit: { center: [0, 4, 0], radius: 32, height: 13 },
    rotatingShields: shields,
  })
}

// ============================================================================
// 5. STADIUM LANES — three lanes split by barriers, terraced stands, a commentator booth
// ============================================================================
function buildStadium(): ArenaMapDef {
  const A = new ArenaBuilder(36, 52, 12, 'floor')
  // Lane barriers (low cover) with gates.
  for (const x of [-8, 8]) {
    for (const [z1, z2] of [
      [-42, -30],
      [-24, -10],
      [-4, 4],
      [10, 24],
      [30, 42],
    ]) {
      A.wall(x, z1, x, z2, 1.2, 0.5, 0, 'neon_wall')
    }
    A.trim(x, -42, x, 42, 1.25, x < 0 ? 'trim_cyan' : 'trim_magenta')
  }
  // West lane: pillars. East lane: crate clusters. Centre lane: crouch gates and low blocks.
  for (const z of [-34, -18, 18, 34]) A.box(-14, 0, z, 1.6, 3.2, 1.6, 'pillar')
  A.box(-20, 0, -10, 1.6, 3.2, 1.6, 'pillar').box(-12, 0, 8, 1.6, 3.2, 1.6, 'pillar')
  for (const [x, z] of [
    [14, -33],
    [12, -16],
    [20, -8],
    [13, 10],
    [19, 20],
    [13, 38],
  ]) {
    A.crate(x, z, 0, 2.0, 1.1, 1.6).crate(x + 1.6, z + 1.6, 0, 1.4, 1.1, 1.4)
  }
  // Crouch gates across the centre lane; the south one leaves a gap for the trophy cart.
  A.box(0, 1.2, -20, 15.5, 2.0, 0.8, 'neon_wall')
  A.trim(-7.6, -20, 7.6, -20, 1.18, 'trim_lime')
  A.box(-4.6, 1.2, 20, 6.3, 2.0, 0.8, 'neon_wall').box(4.6, 1.2, 20, 6.3, 2.0, 0.8, 'neon_wall')
  A.trim(-7.6, 20, -1.5, 20, 1.18, 'trim_lime').trim(1.5, 20, 7.6, 20, 1.18, 'trim_lime')
  A.box(-4, 0, -9, 1.6, 1.1, 1.0, 'crate').box(4, 0, 9, 1.6, 1.1, 1.0, 'crate').box(4, 0, -30, 1.6, 1.1, 1.0, 'crate').box(-4, 0, 30, 1.6, 1.1, 1.0, 'crate')
  // Stands on both long sides: a lower terrace (top 1.6) and an upper concourse (top 3.6),
  // each reached by aisle ramps from the pitch.
  for (const s of [-1, 1] as const) {
    A.box(s * 26.25, 0, 0, 4.5, 1.6, 92, 'seat').box(s * 32.25, 0, 0, 7.5, 3.6, 92, 'seat')
    for (const z of [-32, 0, 32]) {
      A.ramp(s * 19.8, 0, z - 4, s * 24.2, 1.6, z - 4, 2.6)
      A.ramp(s * 17.4, 0, z + 3, s * 28.7, 3.6, z + 3, 2.6)
    }
    A.trim(s * 24.02, -46, s * 24.02, 46, 1.62, 'trim_gold')
    A.trim(s * 28.52, -46, s * 28.52, 46, 3.62, 'trim_gold')
  }
  // Commentator booth at the north end (top 5.0), glass front, ramps at both sides.
  A.slab(0, -48.5, 16, 7, 5.0, 'sniper_deck')
  A.rail(-8, -45.08, 8, -45.08, 5.0)
  A.box(0, 5.0, -51.5, 16, 2.6, 0.4, 'wall')
  A.ramp(-8.2, 5.0, -48.5, -19, 0, -48.5, 3.0).ramp(8.2, 5.0, -48.5, 19, 0, -48.5, 3.0)
  // End-zone bounce boards (mirrors) and goal frames.
  A.mirror('st-n-w', -16, 1.8, -44.5, 5, 3.2, 25 * DEG).mirror('st-n-e', 16, 1.8, -44.5, 5, 3.2, -25 * DEG)
  A.mirror('st-s-w', -16, 1.8, 44.5, 5, 3.2, 155 * DEG).mirror('st-s-e', 16, 1.8, 44.5, 5, 3.2, -155 * DEG)
  A.mirror('st-mid-w', -21.5, 1.8, 12, 3.6, 3.0, 90 * DEG).mirror('st-mid-e', 21.5, 1.8, -12, 3.6, 3.0, -90 * DEG)
  A.box(0, 0, 47, 8, 3.2, 0.6, 'neon_wall')
  A.trim(-4, 46.6, 4, 46.6, 3.25, 'trim_magenta')

  for (const z of [-30, 0, 30]) A.lamp(-24, z, 0xffffff, 11.2).lamp(24, z, 0xffffff, 11.2)
  A.sign('NEON CUP FINAL', [0, 8.6, -51.3], 0, 0xffe600)

  A.mark('start', [0, 0, -42]).mark('booth', [0, 5.0, -48.5]).mark('goal-south', [0, 0, 43])
  A.mark('lane-w', [-16, 0, 0]).mark('lane-c', [0, 0, 0]).mark('lane-e', [16, 0, 0])
  A.mark('cart-start', [0, 0, -38]).mark('cart-mid', [0, 0, 0]).mark('cart-end', [0, 0, 38])
  A.mark('e-lane-w-s', [-16, 0, 26]).mark('e-lane-e-s', [16, 0, 28]).mark('e-lane-c-s', [0, 0, 26]).mark('e-lane-w-n', [-17, 0, -26]).mark('e-lane-e-n', [17, 0, -24])
  A.mark('e-stand-w', [-26, 1.6, 14]).mark('e-stand-e', [26, 1.6, -14]).mark('e-goal-w', [-12, 0, 44]).mark('e-goal-e', [12, 0, 44])
  A.perch('p-stand-w-top', [-32, 3.6, 18]).perch('p-stand-e-top', [32, 3.6, -18]).perch('p-stand-e-s', [32, 3.6, 26]).perch('p-stand-w-n', [-32, 3.6, -22])

  return A.finish({
    id: 'stadium-lanes',
    name: 'Stadium Lanes',
    subtitle: 'Three lanes split by barriers, terraced stands and a commentator booth',
    sky: [0x0a1022, 0x23305a, 0x141c36],
    fog: [55, 180],
    outdoor: true,
    spawns: { cyan: spawnRow(0, 0, -42, Math.PI, 3, 0), magenta: spawnRow(0, 0, 43, 0, 3, 0) },
    flags: { cyan: [0, 0, -42], magenta: [0, 0, 43] },
    zones: [
      [-16, 0, 0],
      [0, 0, 0],
      [16, 0, 0],
    ],
    orbit: { center: [0, 3, 0], radius: 40, height: 16 },
  })
}

// ============================================================================
// 6. APEX ARENA — the final boss: a dais ringed by mirror pylons, pillars and a high walkway
// ============================================================================
function buildApex(): ArenaMapDef {
  const A = new ArenaBuilder(36, 36, 12, 'floor')
  // Central dais (top 1.6) with four ramps.
  A.box(0, 0, 0, 12, 1.6, 12, 'sniper_deck')
  A.ramp(0, 0, -11, 0, 1.6, -6.15, 3.4).ramp(0, 0, 11, 0, 1.6, 6.15, 3.4)
  A.ramp(-11, 0, 0, -6.15, 1.6, 0, 3.4).ramp(11, 0, 0, 6.15, 1.6, 0, 3.4)
  A.trim(-6, -6.02, 6, -6.02, 1.63, 'trim_gold').trim(-6, 6.02, 6, 6.02, 1.63, 'trim_gold')
  A.wall(-4, -3.2, -1.8, -3.2, 1.0, 0.16, 1.6, 'glass').wall(1.8, 3.2, 4, 3.2, 1.0, 0.16, 1.6, 'glass')
  // Mirror pylons facing the dais diagonally.
  for (const [x, z] of [
    [-9.5, -9.5],
    [9.5, -9.5],
    [-9.5, 9.5],
    [9.5, 9.5],
  ]) {
    A.mirror(`ax-pylon-${x}${z}`, x, 1.8, z, 3.2, 3.4, Math.atan2(-x, -z))
  }
  // Ring of pillars.
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4 + Math.PI / 8
    A.box(18 * Math.cos(a), 0, 18 * Math.sin(a), 2.0, 4.2, 2.0, 'pillar', -a)
  }
  // Low cover between pillars.
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2
    A.box(23 * Math.cos(a), 0, 23 * Math.sin(a), 3.6, 1.1, 1.0, 'crate', -a + Math.PI / 2)
  }
  // High walkway along the walls (top 3.4) with ramps and jump pads.
  A.slab(0, -32.5, 72, 7, 3.4, 'grate').slab(0, 32.5, 72, 7, 3.4, 'grate')
  A.slab(-32.5, 0, 7, 58, 3.4, 'grate').slab(32.5, 0, 7, 58, 3.4, 'grate')
  A.rail(-29, -29.1, 14.2, -29.1, 3.4).rail(17.8, -29.1, 29, -29.1, 3.4)
  A.rail(-29, 29.1, -17.8, 29.1, 3.4).rail(-14.2, 29.1, 29, 29.1, 3.4)
  A.rail(-29.1, -29, -29.1, -17.8, 3.4).rail(-29.1, -14.2, -29.1, 10, 3.4).rail(-29.1, 14, -29.1, 29, 3.4)
  A.rail(29.1, -29, 29.1, -14, 3.4).rail(29.1, -10, 29.1, 14.2, 3.4).rail(29.1, 17.8, 29.1, 29, 3.4)
  for (const s of [-1, 1] as const) A.trim(-29, s * 29.0, 29, s * 29.0, 3.45, 'trim_gold')
  A.ramp(16, 0, -18.5, 16, 3.4, -28.9, 3.0).ramp(-16, 0, 18.5, -16, 3.4, 28.9, 3.0)
  A.ramp(-18.5, 0, -16, -28.9, 3.4, -16, 3.0).ramp(18.5, 0, 16, 28.9, 3.4, 16, 3.0)
  A.pad('ax-pad-nw', -22, 0, -22, [-31, 3.4, -31]).pad('ax-pad-se', 22, 0, 22, [31, 3.4, 31])
  A.pad('ax-pad-ne', 23, 0, -12, [32.5, 3.4, -12]).pad('ax-pad-sw', -23, 0, 12, [-32.5, 3.4, 12])
  // Sweeping beams around the dais — switched on in the boss's last phase.
  A.hazards.push(
    { id: 'ax-low', center: [0, 0, 0], innerRadius: 9.5, length: 19.5, y: 0.45, angularSpeed: 0.26, phase: 0, damage: 30, startOff: true },
    { id: 'ax-high', center: [0, 0, 0], innerRadius: 9.5, length: 19.5, y: 1.25, angularSpeed: -0.2, phase: Math.PI / 2, damage: 30, startOff: true },
  )
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4
    A.lamp(20 * Math.cos(a), 20 * Math.sin(a), 0xffd166, 11.2)
  }
  A.lamp(0, 0, 0xffffff, 11.2)
  A.sign('APEX ARENA', [0, 7.8, -35.3], 0, 0xffd166)

  A.mark('start', [0, 0, -32]).mark('gate', [0, 0, -26]).mark('dais', [0, 1.6, 0])
  A.mark('ring-n', [0, 0, -20]).mark('ring-s', [0, 0, 20]).mark('ring-e', [20, 0, 0]).mark('ring-w', [-20, 0, 0])
  A.mark('walk-ne', [26, 3.4, -32.5]).mark('walk-nw', [-26, 3.4, -32.5]).mark('walk-se', [32.5, 3.4, 24]).mark('walk-sw', [-32.5, 3.4, 24]).mark('walk-s', [0, 3.4, 32.5])
  A.mark('e-ring-ne', [14, 0, -14]).mark('e-ring-se', [14, 0, 14]).mark('e-ring-sw', [-14, 0, 14]).mark('e-ring-nw', [-14, 0, -14])
  A.perch('p-walk-e', [32.5, 3.4, -4]).perch('p-walk-w', [-32.5, 3.4, 4]).perch('p-walk-s', [-10, 3.4, 32.5]).perch('p-walk-s2', [10, 3.4, 32.5])

  return A.finish({
    id: 'apex-arena',
    name: 'Apex Arena',
    subtitle: 'A dais ringed by mirror pylons, pillars and a high walkway',
    sky: [0x0b0f24, 0x2b2350, 0x14122c],
    fog: [46, 150],
    spawns: { cyan: spawnRow(0, 0, -32, Math.PI, 3, 0), magenta: spawnRow(0, 0, 26, 0, 3, 0) },
    flags: { cyan: [0, 0, -32], magenta: [0, 1.6, 0] },
    zones: [
      [-20, 0, 0],
      [0, 1.6, 0],
      [20, 0, 0],
    ],
    orbit: { center: [0, 3, 0], radius: 30, height: 13 },
  })
}

export function buildCampaignArenas(): Record<CampaignMapId, ArenaMapDef> {
  return {
    'dockside-warehouse': buildWarehouse(),
    'mirror-arcade': buildArcade(),
    'rooftop-run': buildRooftops(),
    'reactor-depths': buildReactor(),
    'stadium-lanes': buildStadium(),
    'apex-arena': buildApex(),
  }
}
