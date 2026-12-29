import { buildCampaignArenas } from './campaignMaps'
import { ArenaGeometry, generateCoverSpots } from './navgen'
import type { ArenaId, MapId, PickupKind, Vec3, WeaponId } from './types'

export type BlockMaterial =
  | 'floor'
  | 'wall'
  | 'pillar'
  | 'bridge'
  | 'ramp'
  | 'glass'
  | 'trim_cyan'
  | 'trim_magenta'
  | 'trim_gold'
  | 'trim_lime'
  | 'ceiling'
  | 'sniper_deck'
  // Campaign arena materials
  | 'concrete'
  | 'crate'
  | 'container'
  | 'container_alt'
  | 'grate'
  | 'neon_wall'
  | 'seat'
  /** Collides but is never drawn (the open-sky boundary above a parapet). */
  | 'invisible'

export interface ArenaBlock {
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  rx?: number
  ry?: number
  rz?: number
  material: BlockMaterial
  collidable?: boolean // default true
}

export interface MirrorWall {
  id: string
  x: number
  y: number
  z: number
  w: number
  h: number
  thickness: number
  yaw: number // facing normal is (sin(yaw), 0, cos(yaw))
  normal: Vec3
}

export interface JumpPadDef {
  id: string
  x: number
  y: number
  z: number
  radius: number
  impulse: Vec3
  targetPos: Vec3
  /** Keep the launch velocity until landing (campaign pads aim at a landing spot). */
  ballistic?: boolean
}

export interface PickupSpawnDef {
  id: string
  kind: PickupKind
  label: string
  pos: Vec3
  respawnSec: number
  weaponId?: WeaponId
}

export interface RotatingShieldDef {
  radius: number
  y: number
  w: number
  h: number
  d: number
  count: number
  angularSpeed: number
}

export interface SpawnPoint {
  pos: Vec3
  yaw: number
}

export interface NavNode {
  id: number
  pos: Vec3
  neighbors: number[]
  jumpPadTo?: number
  tag?:
    | 'spawn_cyan'
    | 'spawn_magenta'
    | 'mid'
    | 'upper'
    | 'sniper_post'
    | 'tunnel'
    | 'mirror_vantage'
    | 'pickup'
    | 'zone_a'
    | 'zone_b'
    | 'zone_c'
    | 'flag_cyan'
    | 'flag_magenta'
}

export interface ArenaSpotlight {
  pos: Vec3
  color: number
  radius: number
  height: number
}

export interface SectorMarker {
  label: string
  pos: Vec3
  yaw: number
  color: number
}

/** A sweeping laser arm that rotates around `center` and tags anyone it touches. */
export interface HazardDef {
  id: string
  center: Vec3
  innerRadius: number
  length: number
  /** Height of the beam above the floor: low beams are jumped, chest-high beams are crouched under. */
  y: number
  angularSpeed: number
  phase: number
  damage: number
  /** Off until a mission stage switches the arena's hazards on. */
  startOff?: boolean
}

/** A spot next to cover, generated from the arena's blocks (see navgen.ts). */
export interface CoverSpot {
  pos: Vec3
  /** Unit vector from the cover toward the spot; threats on the far side are blocked. */
  normal: Vec3
  kind: 'low' | 'corner'
  /** For corner cover: where to step to peek. */
  peek?: Vec3
}

export interface ArenaMapDef {
  id: ArenaId
  name: string
  subtitle: string
  themeMode: 'tdm' | 'ctf' | 'koth' | 'dom'
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number }
  skyTop: number
  skyHorizon: number
  fogColor: number
  fogNear: number
  fogFar: number
  blocks: ArenaBlock[]
  mirrors: MirrorWall[]
  jumpPads: JumpPadDef[]
  pickups: PickupSpawnDef[]
  rotatingShields?: RotatingShieldDef
  spawns: { cyan: SpawnPoint[]; magenta: SpawnPoint[] }
  flagBases: { cyan: Vec3; magenta: Vec3 }
  kothZones: Array<{ id: string; label: string; pos: Vec3; radius: number }>
  domZones: Array<{ id: 'A' | 'B' | 'C'; label: string; pos: Vec3; radius: number }>
  spotlights: ArenaSpotlight[]
  sectors: SectorMarker[]
  navNodes: NavNode[]
  spectatorOrbit: { center: Vec3; radius: number; height: number }
  /** Open sky: no ceiling lamps. */
  outdoor?: boolean
  /** Named points that campaign missions refer to. */
  landmarks?: Record<string, Vec3>
  hazards?: HazardDef[]
  coverSpots?: CoverSpot[]
}

export function mirror(id: string, x: number, y: number, z: number, w: number, h: number, yaw: number): MirrorWall {
  return {
    id,
    x,
    y,
    z,
    w,
    h,
    thickness: 0.36,
    yaw,
    normal: [Math.sin(yaw), 0, Math.cos(yaw)],
  }
}

/** Builds a smooth walkable ramp from (x1, y1, z1) to (x2, y2, z2) with generous overlap so players never snag. */
export function rampBlock(
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  width: number,
  material: BlockMaterial = 'ramp',
): ArenaBlock {
  const dx = x2 - x1
  const dy = y2 - y1
  const dz = z2 - z1
  const horiz = Math.hypot(dx, dz)
  const length = Math.hypot(horiz, dy)
  const thickness = 0.36
  const yaw = Math.atan2(dx, dz)
  const pitch = -Math.atan2(dy, horiz)
  return {
    x: (x1 + x2) / 2,
    y: (y1 + y2) / 2 - thickness * 0.48,
    z: (z1 + z2) / 2,
    w: width,
    h: thickness,
    d: length + 0.65,
    rx: pitch,
    ry: yaw,
    material,
  }
}

/** Builds an elevated sniper watchtower post with waist-high glass cover & crouch/prone firing slots. */
function sniperTower(
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  trimMat: 'trim_cyan' | 'trim_magenta' | 'trim_gold' | 'trim_lime',
  openSide: 'north' | 'south' | 'east' | 'west',
): ArenaBlock[] {
  const out: ArenaBlock[] = [
    // Elevated sniper deck slab
    { x, y: y - 0.2, z, w, h: 0.4, d, material: 'sniper_deck' },
    // Support corner columns
    { x: x - w / 2 + 0.45, y: y / 2, z: z - d / 2 + 0.45, w: 0.7, h: y, d: 0.7, material: 'pillar' },
    { x: x + w / 2 - 0.45, y: y / 2, z: z - d / 2 + 0.45, w: 0.7, h: y, d: 0.7, material: 'pillar' },
    { x: x - w / 2 + 0.45, y: y / 2, z: z + d / 2 - 0.45, w: 0.7, h: y, d: 0.7, material: 'pillar' },
    { x: x + w / 2 - 0.45, y: y / 2, z: z + d / 2 - 0.45, w: 0.7, h: y, d: 0.7, material: 'pillar' },
    // Glowing tower rim trim
    { x, y: y + 0.02, z: z - d / 2, w, h: 0.12, d: 0.14, material: trimMat, collidable: false },
    { x, y: y + 0.02, z: z + d / 2, w, h: 0.12, d: 0.14, material: trimMat, collidable: false },
  ]
  // Crouch-height (0.85m) glass ballistic parapets with center sniper firing slits!
  if (openSide !== 'north') {
    out.push({ x: x - w * 0.28, y: y + 0.46, z: z - d / 2 + 0.14, w: w * 0.38, h: 0.88, d: 0.22, material: 'glass' })
    out.push({ x: x + w * 0.28, y: y + 0.46, z: z - d / 2 + 0.14, w: w * 0.38, h: 0.88, d: 0.22, material: 'glass' })
  }
  if (openSide !== 'south') {
    out.push({ x: x - w * 0.28, y: y + 0.46, z: z + d / 2 - 0.14, w: w * 0.38, h: 0.88, d: 0.22, material: 'glass' })
    out.push({ x: x + w * 0.28, y: y + 0.46, z: z + d / 2 - 0.14, w: w * 0.38, h: 0.88, d: 0.22, material: 'glass' })
  }
  if (openSide !== 'west') {
    out.push({ x: x - w / 2 + 0.14, y: y + 0.46, z: z - d * 0.28, w: 0.22, h: 0.88, d: d * 0.38, material: 'glass' })
    out.push({ x: x - w / 2 + 0.14, y: y + 0.46, z: z + d * 0.28, w: 0.22, h: 0.88, d: d * 0.38, material: 'glass' })
  }
  if (openSide !== 'east') {
    out.push({ x: x + w / 2 - 0.14, y: y + 0.46, z: z - d * 0.28, w: 0.22, h: 0.88, d: d * 0.38, material: 'glass' })
    out.push({ x: x + w / 2 - 0.14, y: y + 0.46, z: z + d * 0.28, w: 0.22, h: 0.88, d: d * 0.38, material: 'glass' })
  }
  return out
}

/** Low overhead neon beam barrier with 1.18m clearance underneath — crouch or crawl prone right under it! */
function crouchGate(x: number, z: number, width: number, yaw = 0, trimMat: 'trim_cyan' | 'trim_magenta' | 'trim_gold' | 'trim_lime' = 'trim_lime'): ArenaBlock[] {
  return [
    { x, y: 2.35, z, w: width, h: 2.3, d: 0.75, ry: yaw, material: 'wall' },
    { x, y: 1.24, z, w: width + 0.08, h: 0.12, d: 0.82, ry: yaw, material: trimMat, collidable: false },
  ]
}

export function perimeterWalls(halfW: number, halfD: number, height: number, floorY = 0): ArenaBlock[] {
  const t = 1.4
  const y = floorY + height / 2
  return [
    { x: 0, y, z: -halfD - t / 2, w: halfW * 2 + t * 2, h: height, d: t, material: 'wall' },
    { x: 0, y, z: halfD + t / 2, w: halfW * 2 + t * 2, h: height, d: t, material: 'wall' },
    { x: -halfW - t / 2, y, z: 0, w: t, h: height, d: halfD * 2, material: 'wall' },
    { x: halfW + t / 2, y, z: 0, w: t, h: height, d: halfD * 2, material: 'wall' },
    // Double glowing perimeter trim rails for crystal-clear spatial depth
    { x: 0, y: floorY + 1.15, z: -halfD + 0.08, w: halfW * 2, h: 0.16, d: 0.14, material: 'trim_cyan', collidable: false },
    { x: 0, y: floorY + 5.2, z: -halfD + 0.08, w: halfW * 2, h: 0.12, d: 0.14, material: 'trim_cyan', collidable: false },
    { x: 0, y: floorY + 1.15, z: halfD - 0.08, w: halfW * 2, h: 0.16, d: 0.14, material: 'trim_magenta', collidable: false },
    { x: 0, y: floorY + 5.2, z: halfD - 0.08, w: halfW * 2, h: 0.12, d: 0.14, material: 'trim_magenta', collidable: false },
    { x: -halfW + 0.08, y: floorY + 1.15, z: 0, w: 0.14, h: 0.16, d: halfD * 2, material: 'trim_gold', collidable: false },
    { x: halfW - 0.08, y: floorY + 1.15, z: 0, w: 0.14, h: 0.16, d: halfD * 2, material: 'trim_lime', collidable: false },
  ]
}

// ============================================================================
// ARENA 1: CYBER MAZE (Expanded 76x68m — Skybridge, 2 Sniper Posts, Crouch Gates, 6 Mirrors, Pickups)
// ============================================================================
function buildCyberMaze(): ArenaMapDef {
  const halfW = 38
  const halfD = 34
  const blocks: ArenaBlock[] = [
    { x: 0, y: -0.5, z: 0, w: halfW * 2 + 2, h: 1, d: halfD * 2 + 2, material: 'floor' },
    ...perimeterWalls(halfW, halfD, 13.5),
    // High illuminated architectural ceiling ribs (well above max jump apex)
    { x: 0, y: 13.2, z: -20, w: halfW * 2, h: 0.5, d: 0.9, material: 'ceiling', collidable: false },
    { x: 0, y: 13.2, z: 0, w: halfW * 2, h: 0.5, d: 0.9, material: 'ceiling', collidable: false },
    { x: 0, y: 13.2, z: 20, w: halfW * 2, h: 0.5, d: 0.9, material: 'ceiling', collidable: false },
    { x: 0, y: 12.9, z: -20, w: halfW * 1.7, h: 0.12, d: 0.18, material: 'trim_cyan', collidable: false },
    { x: 0, y: 12.9, z: 0, w: halfW * 1.7, h: 0.12, d: 0.18, material: 'trim_gold', collidable: false },
    { x: 0, y: 12.9, z: 20, w: halfW * 1.7, h: 0.12, d: 0.18, material: 'trim_magenta', collidable: false },

    // Grand Central Skybridge (y = 3.2m, 28m long x 7m wide)
    { x: 0, y: 3.0, z: 0, w: 28, h: 0.4, d: 7.0, material: 'bridge' },
    { x: 0, y: 3.24, z: -3.5, w: 28, h: 0.12, d: 0.14, material: 'trim_gold', collidable: false },
    { x: 0, y: 3.24, z: 3.5, w: 28, h: 0.12, d: 0.14, material: 'trim_gold', collidable: false },
    // Waist-high crouch cover glass on central bridge
    { x: -7.5, y: 3.68, z: -3.3, w: 6.0, h: 0.96, d: 0.24, material: 'glass' },
    { x: 7.5, y: 3.68, z: 3.3, w: 6.0, h: 0.96, d: 0.24, material: 'glass' },
    { x: 0, y: 3.68, z: 0, w: 3.4, h: 0.95, d: 1.2, material: 'pillar' },
    // Bridge support columns
    { x: -12.8, y: 1.5, z: -2.8, w: 1.0, h: 3.0, d: 1.0, material: 'pillar' },
    { x: -12.8, y: 1.5, z: 2.8, w: 1.0, h: 3.0, d: 1.0, material: 'pillar' },
    { x: 12.8, y: 1.5, z: -2.8, w: 1.0, h: 3.0, d: 1.0, material: 'pillar' },
    { x: 12.8, y: 1.5, z: 2.8, w: 1.0, h: 3.0, d: 1.0, material: 'pillar' },

    // Twin wide ramps up onto central bridge
    rampBlock(-22.5, 0, 0, -13.8, 3.2, 0, 5.0),
    rampBlock(22.5, 0, 0, 13.8, 3.2, 0, 5.0),

    // TWO ELEVATED SNIPER WATCHTOWER POSTS (West & East Overlooks at y = 5.6m!)
    ...sniperTower(-31.5, 5.6, 0, 8.2, 10.0, 'trim_gold', 'east'),
    ...sniperTower(31.5, 5.6, 0, 8.2, 10.0, 'trim_lime', 'west'),
    // Ramps connecting Skybridge outer approaches up to Sniper Posts
    rampBlock(-23.0, 0, -14.5, -31.5, 5.6, -5.0, 3.8),
    rampBlock(23.0, 0, 14.5, 31.5, 5.6, 5.0, 3.8),

    // Cyan North Wing — Multi-lane cover, pillars & crouch/prone under-gate!
    { x: 0, y: 1.9, z: -24.5, w: 12.0, h: 3.8, d: 1.1, material: 'wall' },
    { x: 0, y: 3.86, z: -24.5, w: 12.1, h: 0.14, d: 1.18, material: 'trim_cyan', collidable: false },
    { x: -16.0, y: 2.1, z: -18.5, w: 1.6, h: 4.2, d: 9.5, material: 'pillar' },
    { x: 16.0, y: 2.1, z: -18.5, w: 1.6, h: 4.2, d: 9.5, material: 'pillar' },
    { x: -8.5, y: 1.35, z: -13.5, w: 5.8, h: 2.7, d: 1.1, material: 'wall' },
    { x: 8.5, y: 1.35, z: -13.5, w: 5.8, h: 2.7, d: 1.1, material: 'wall' },
    // Crouch/prone waist cover bunkers (0.95m tall — duck behind or crouch-peek!)
    { x: -24.0, y: 0.48, z: -11.5, w: 4.5, h: 0.96, d: 0.9, material: 'pillar' },
    { x: 24.0, y: 0.48, z: -11.5, w: 4.5, h: 0.96, d: 0.9, material: 'pillar' },
    // Prone/Crouch Crawl-Under Conduit Gate (North Mid Flank!)
    ...crouchGate(0, -12.2, 6.2, 0, 'trim_cyan'),

    // Magenta South Wing — Symmetrical cover & crouch/prone under-gate!
    { x: 0, y: 1.9, z: 24.5, w: 12.0, h: 3.8, d: 1.1, material: 'wall' },
    { x: 0, y: 3.86, z: 24.5, w: 12.1, h: 0.14, d: 1.18, material: 'trim_magenta', collidable: false },
    { x: -16.0, y: 2.1, z: 18.5, w: 1.6, h: 4.2, d: 9.5, material: 'pillar' },
    { x: 16.0, y: 2.1, z: 18.5, w: 1.6, h: 4.2, d: 9.5, material: 'pillar' },
    { x: -8.5, y: 1.35, z: 13.5, w: 5.8, h: 2.7, d: 1.1, material: 'wall' },
    { x: 8.5, y: 1.35, z: 13.5, w: 5.8, h: 2.7, d: 1.1, material: 'wall' },
    { x: -24.0, y: 0.48, z: 11.5, w: 4.5, h: 0.96, d: 0.9, material: 'pillar' },
    { x: 24.0, y: 0.48, z: 11.5, w: 4.5, h: 0.96, d: 0.9, material: 'pillar' },
    ...crouchGate(0, 12.2, 6.2, 0, 'trim_magenta'),

    // Under-bridge central cover block
    { x: 0, y: 0.72, z: 0, w: 3.2, h: 1.44, d: 1.6, material: 'pillar' },
  ]

  // 6 Prominent Chrome Mirror Ricochet Walls
  const mirrors: MirrorWall[] = [
    mirror('m-nw', -26.5, 2.2, -23.5, 6.8, 4.2, Math.PI * 0.25),
    mirror('m-ne', 26.5, 2.2, -23.5, 6.8, 4.2, -Math.PI * 0.25),
    mirror('m-sw', -26.5, 2.2, 23.5, 6.8, 4.2, Math.PI * 0.75),
    mirror('m-se', 26.5, 2.2, 23.5, 6.8, 4.2, -Math.PI * 0.75),
    mirror('m-mid-w', -18.5, 2.2, -7.2, 5.4, 3.8, Math.PI * 0.35),
    mirror('m-mid-e', 18.5, 2.2, 7.2, 5.4, 3.8, -Math.PI * 0.65),
  ]

  // 4 Neon Jump Pads (2 to Skybridge, 2 up to Sniper Watchtowers!)
  const jumpPads: JumpPadDef[] = [
    { id: 'jp-north', x: 0, y: 0.05, z: -8.2, radius: 1.6, impulse: [0, 12.2, 6.8], targetPos: [0, 3.3, 0] },
    { id: 'jp-south', x: 0, y: 0.05, z: 8.2, radius: 1.6, impulse: [0, 12.2, -6.8], targetPos: [0, 3.3, 0] },
    { id: 'jp-tower-w', x: -24.0, y: 0.05, z: 0, radius: 1.55, impulse: [-6.4, 15.6, 0], targetPos: [-31.5, 5.7, 0] },
    { id: 'jp-tower-e', x: 24.0, y: 0.05, z: 0, radius: 1.55, impulse: [6.4, 15.6, 0], targetPos: [31.5, 5.7, 0] },
  ]

  // 8 Strategic Map Pickups (Armor, Over-Shield, Med-Cells, Overdrive, Ammo, Power Blasters!)
  const pickups: PickupSpawnDef[] = [
    { id: 'pk-mid-hyperion', kind: 'weapon', weaponId: 'hyperion-cannon', label: 'HYPERION CANNON', pos: [0, 3.3, 0], respawnSec: 28 },
    { id: 'pk-under-overshield', kind: 'overshield', label: 'TITAN SHIELD +100', pos: [0, 0.1, 3.0], respawnSec: 32 },
    { id: 'pk-tower-w-rail', kind: 'weapon', weaponId: 'rail-lance', label: 'RAIL LANCE', pos: [-31.5, 5.65, 0], respawnSec: 24 },
    { id: 'pk-tower-e-disk', kind: 'weapon', weaponId: 'ricochet-disk', label: 'RICOCHET DISK', pos: [31.5, 5.65, 0], respawnSec: 24 },
    { id: 'pk-armor-nw', kind: 'armor', label: 'ARMOR CORE +50', pos: [-16.0, 0.1, -9.5], respawnSec: 18 },
    { id: 'pk-armor-se', kind: 'armor', label: 'ARMOR CORE +50', pos: [16.0, 0.1, 9.5], respawnSec: 18 },
    { id: 'pk-med-ne', kind: 'medcell', label: 'VEST MED-CELL', pos: [12.0, 0.1, -18.5], respawnSec: 16 },
    { id: 'pk-od-sw', kind: 'overdrive', label: 'OVERDRIVE CELL', pos: [-12.0, 0.1, 18.5], respawnSec: 26 },
  ]

  const navNodes: NavNode[] = [
    { id: 0, pos: [0, 0, -29.5], neighbors: [1, 2], tag: 'flag_cyan' },
    { id: 1, pos: [-12.5, 0, -28.0], neighbors: [0, 3, 4], tag: 'spawn_cyan' },
    { id: 2, pos: [12.5, 0, -28.0], neighbors: [0, 5, 6], tag: 'spawn_cyan' },
    { id: 3, pos: [-24.5, 0, -18.0], neighbors: [1, 7, 8, 25], tag: 'mirror_vantage' },
    { id: 4, pos: [-7.5, 0, -18.5], neighbors: [1, 5, 9], tag: 'zone_a' },
    { id: 5, pos: [7.5, 0, -18.5], neighbors: [2, 4, 10], tag: 'zone_a' },
    { id: 6, pos: [24.5, 0, -18.0], neighbors: [2, 11, 12], tag: 'mirror_vantage' },
    { id: 7, pos: [-24.0, 0, 0], neighbors: [3, 8, 13, 25], jumpPadTo: 25 },
    { id: 8, pos: [-19.5, 0, 0], neighbors: [3, 7, 14, 13] }, // West bridge ramp foot
    { id: 9, pos: [0, 0, -8.2], neighbors: [4, 5, 10, 15], jumpPadTo: 15 },
    { id: 10, pos: [0, 0, -4.5], neighbors: [4, 5, 9, 16] },
    { id: 11, pos: [19.5, 0, 0], neighbors: [6, 12, 17, 18] }, // East bridge ramp foot
    { id: 12, pos: [24.0, 0, 0], neighbors: [6, 11, 18, 26], jumpPadTo: 26 },
    { id: 13, pos: [-24.5, 0, 18.0], neighbors: [7, 8, 21], tag: 'mirror_vantage' },
    { id: 14, pos: [-10.5, 3.25, 0], neighbors: [8, 15], tag: 'upper' },
    { id: 15, pos: [0, 3.25, 0], neighbors: [14, 17], tag: 'zone_b' },
    { id: 16, pos: [0, 0, 4.5], neighbors: [10, 19, 20, 24] },
    { id: 17, pos: [10.5, 3.25, 0], neighbors: [11, 15], tag: 'upper' },
    { id: 18, pos: [24.5, 0, 18.0], neighbors: [11, 12, 22, 26], tag: 'mirror_vantage' },
    { id: 19, pos: [-7.5, 0, 18.5], neighbors: [16, 20, 21], tag: 'zone_c' },
    { id: 20, pos: [7.5, 0, 18.5], neighbors: [16, 19, 22], tag: 'zone_c' },
    { id: 21, pos: [-12.5, 0, 28.0], neighbors: [13, 19, 23], tag: 'spawn_magenta' },
    { id: 22, pos: [12.5, 0, 28.0], neighbors: [18, 20, 23], tag: 'spawn_magenta' },
    { id: 23, pos: [0, 0, 29.5], neighbors: [21, 22], tag: 'flag_magenta' },
    { id: 24, pos: [0, 0, 8.2], neighbors: [16, 19, 20, 15], jumpPadTo: 15 },
    { id: 25, pos: [-31.5, 5.65, 0], neighbors: [3, 7], tag: 'sniper_post' },
    { id: 26, pos: [31.5, 5.65, 0], neighbors: [12, 18], tag: 'sniper_post' },
  ]

  return {
    id: 'cyber-maze',
    name: 'Cyber Maze',
    subtitle: 'Expanded 76×68m arena with twin sniper towers, crouch gates, and 6 mirrors',
    themeMode: 'tdm',
    bounds: { minX: -38, maxX: 38, minZ: -34, maxZ: 34, minY: -2, maxY: 11.2 },
    skyTop: 0x0d1734,
    skyHorizon: 0x1b2b59,
    fogColor: 0x111c3c,
    fogNear: 46,
    fogFar: 138,
    blocks,
    mirrors,
    jumpPads,
    pickups,
    spawns: {
      cyan: [
        { pos: [-12.5, 0.1, -30.0], yaw: Math.PI },
        { pos: [-4.5, 0.1, -30.5], yaw: Math.PI },
        { pos: [4.5, 0.1, -30.5], yaw: Math.PI },
        { pos: [12.5, 0.1, -30.0], yaw: Math.PI },
        { pos: [0, 0.1, -28.8], yaw: Math.PI },
      ],
      magenta: [
        { pos: [-12.5, 0.1, 30.0], yaw: 0 },
        { pos: [-4.5, 0.1, 30.5], yaw: 0 },
        { pos: [4.5, 0.1, 30.5], yaw: 0 },
        { pos: [12.5, 0.1, 30.0], yaw: 0 },
        { pos: [0, 0.1, 28.8], yaw: 0 },
      ],
    },
    flagBases: { cyan: [0, 0.1, -29.5], magenta: [0, 0.1, 29.5] },
    kothZones: [
      { id: 'hill-bridge', label: 'CENTRAL SKYBRIDGE', pos: [0, 3.25, 0], radius: 5.2 },
      { id: 'hill-west', label: 'WEST TOWER PLAZA', pos: [-22.0, 0.05, 0], radius: 5.2 },
      { id: 'hill-east', label: 'EAST TOWER PLAZA', pos: [22.0, 0.05, 0], radius: 5.2 },
      { id: 'hill-core', label: 'UNDER-BRIDGE VAULT', pos: [0, 0.05, -4.5], radius: 5.0 },
    ],
    domZones: [
      { id: 'A', label: 'NORTH LABYRINTH', pos: [0, 0.05, -18.5], radius: 5.0 },
      { id: 'B', label: 'CENTRAL SKYBRIDGE', pos: [0, 3.25, 0], radius: 5.2 },
      { id: 'C', label: 'SOUTH LABYRINTH', pos: [0, 0.05, 18.5], radius: 5.0 },
    ],
    spotlights: [
      { pos: [0, 11.1, 0], color: 0xffe600, radius: 5.2, height: 8.5 },
      { pos: [-31.5, 11.1, 0], color: 0xffe600, radius: 3.8, height: 6.2 },
      { pos: [31.5, 11.1, 0], color: 0x6dff3b, radius: 3.8, height: 6.2 },
      { pos: [-18, 11.1, -20], color: 0x00f5ff, radius: 4.2, height: 10.2 },
      { pos: [18, 11.1, -20], color: 0x00f5ff, radius: 4.2, height: 10.2 },
      { pos: [-18, 11.1, 20], color: 0xff2bd6, radius: 4.2, height: 10.2 },
      { pos: [18, 11.1, 20], color: 0xff2bd6, radius: 4.2, height: 10.2 },
    ],
    sectors: [
      { label: 'SECTOR 01 · CYAN CITADEL', pos: [0, 6.4, -33.8], yaw: 0, color: 0x00f5ff },
      { label: 'SECTOR 02 · MAGENTA CITADEL', pos: [0, 6.4, 33.8], yaw: Math.PI, color: 0xff2bd6 },
      { label: 'WEST SNIPER POST · 5.6M', pos: [-37.8, 7.6, 0], yaw: Math.PI / 2, color: 0xffe600 },
      { label: 'EAST SNIPER POST · 5.6M', pos: [37.8, 7.6, 0], yaw: -Math.PI / 2, color: 0x6dff3b },
    ],
    navNodes,
    spectatorOrbit: { center: [0, 3.0, 0], radius: 30, height: 13.0 },
  }
}

// ============================================================================
// ARENA 2: PRISM VAULT (Expanded 64x84m — Twin Fortresses, 4 Sniper Towers, Deep Tunnel, Pickups)
// ============================================================================
function buildPrismVault(): ArenaMapDef {
  const halfW = 32
  const halfD = 42
  const blocks: ArenaBlock[] = [
    // Floor split around glowing underground service tunnel (-4.5..4.5 in X, -14..14 in Z)
    { x: -18.5, y: -0.5, z: 0, w: 28.0, h: 1, d: halfD * 2 + 2, material: 'floor' },
    { x: 18.5, y: -0.5, z: 0, w: 28.0, h: 1, d: halfD * 2 + 2, material: 'floor' },
    { x: 0, y: -0.5, z: -29.0, w: 10.0, h: 1, d: 28.0, material: 'floor' },
    { x: 0, y: -0.5, z: 29.0, w: 10.0, h: 1, d: 28.0, material: 'floor' },
    // Mid platform above underground vault tunnel
    { x: 0, y: -0.22, z: 0, w: 9.2, h: 0.44, d: 11.0, material: 'bridge' },

    // Underground glowing service tunnel (y = -2.8)
    { x: 0, y: -3.3, z: 0, w: 10.4, h: 1, d: 34.0, material: 'floor' },
    { x: -4.8, y: -1.7, z: 0, w: 0.7, h: 2.9, d: 32.0, material: 'pillar' },
    { x: 4.8, y: -1.7, z: 0, w: 0.7, h: 2.9, d: 32.0, material: 'pillar' },
    { x: -4.3, y: -2.1, z: 0, w: 0.12, h: 0.16, d: 30.0, material: 'trim_lime', collidable: false },
    { x: 4.3, y: -2.1, z: 0, w: 0.12, h: 0.16, d: 30.0, material: 'trim_lime', collidable: false },
    rampBlock(0, 0, -15.5, 0, -2.8, -6.2, 6.0),
    rampBlock(0, 0, 15.5, 0, -2.8, 6.2, 6.0),

    ...perimeterWalls(halfW, halfD, 13.6),
    { x: 0, y: 13.4, z: -24, w: halfW * 2, h: 0.5, d: 0.9, material: 'ceiling', collidable: false },
    { x: 0, y: 13.4, z: 0, w: halfW * 2, h: 0.5, d: 0.9, material: 'ceiling', collidable: false },
    { x: 0, y: 13.4, z: 24, w: halfW * 2, h: 0.5, d: 0.9, material: 'ceiling', collidable: false },
    { x: 0, y: 13.1, z: -24, w: halfW * 1.7, h: 0.12, d: 0.18, material: 'trim_cyan', collidable: false },
    { x: 0, y: 13.1, z: 0, w: halfW * 1.7, h: 0.12, d: 0.18, material: 'trim_gold', collidable: false },
    { x: 0, y: 13.1, z: 24, w: halfW * 1.7, h: 0.12, d: 0.18, material: 'trim_magenta', collidable: false },

    // Cyan Fortress + Elevated Sniper Battlement Tower (y = 5.4m)
    { x: 0, y: 3.2, z: -34.0, w: 22.0, h: 0.4, d: 7.5, material: 'bridge' },
    { x: -11.0, y: 1.7, z: -30.5, w: 1.4, h: 3.4, d: 8.0, material: 'wall' },
    { x: 11.0, y: 1.7, z: -30.5, w: 1.4, h: 3.4, d: 8.0, material: 'wall' },
    { x: 0, y: 3.44, z: -30.2, w: 22.0, h: 0.14, d: 0.14, material: 'trim_cyan', collidable: false },
    rampBlock(-18.5, 0, -25.0, -11.2, 3.3, -33.5, 4.2),
    ...sniperTower(-20.0, 5.4, -22.0, 7.6, 7.6, 'trim_cyan', 'south'),
    rampBlock(-20.0, 0, -11.5, -20.0, 5.4, -18.2, 3.6),

    // Magenta Fortress + Elevated Sniper Battlement Tower (y = 5.4m)
    { x: 0, y: 3.2, z: 34.0, w: 22.0, h: 0.4, d: 7.5, material: 'bridge' },
    { x: -11.0, y: 1.7, z: 30.5, w: 1.4, h: 3.4, d: 8.0, material: 'wall' },
    { x: 11.0, y: 1.7, z: 30.5, w: 1.4, h: 3.4, d: 8.0, material: 'wall' },
    { x: 0, y: 3.44, z: 30.2, w: 22.0, h: 0.14, d: 0.14, material: 'trim_magenta', collidable: false },
    rampBlock(18.5, 0, 25.0, 11.2, 3.3, 33.5, 4.2),
    ...sniperTower(20.0, 5.4, 22.0, 7.6, 7.6, 'trim_magenta', 'north'),
    rampBlock(20.0, 0, 11.5, 20.0, 5.4, 18.2, 3.6),

    // High Side Sniper Catwalks along East & West flanks (y = 3.4m, 34m long)
    { x: -26.5, y: 3.2, z: 0, w: 5.5, h: 0.4, d: 34.0, material: 'bridge' },
    { x: 26.5, y: 3.2, z: 0, w: 5.5, h: 0.4, d: 34.0, material: 'bridge' },
    { x: -23.8, y: 3.8, z: 0, w: 0.24, h: 0.92, d: 16.0, material: 'glass' },
    { x: 23.8, y: 3.8, z: 0, w: 0.24, h: 0.92, d: 16.0, material: 'glass' },
    rampBlock(-26.5, 0, -25.0, -26.5, 3.35, -16.8, 4.4),
    rampBlock(26.5, 0, 25.0, 26.5, 3.35, 16.8, 4.4),

    // Mid-arena vault pillars & waist crouch barriers
    { x: -11.5, y: 2.3, z: -10.5, w: 2.2, h: 4.6, d: 2.2, material: 'pillar' },
    { x: 11.5, y: 2.3, z: -10.5, w: 2.2, h: 4.6, d: 2.2, material: 'pillar' },
    { x: -11.5, y: 2.3, z: 10.5, w: 2.2, h: 4.6, d: 2.2, material: 'pillar' },
    { x: 11.5, y: 2.3, z: 10.5, w: 2.2, h: 4.6, d: 2.2, material: 'pillar' },
    { x: -11.5, y: 0.48, z: 0, w: 1.1, h: 0.96, d: 5.2, material: 'pillar' },
    { x: 11.5, y: 0.48, z: 0, w: 1.1, h: 0.96, d: 5.2, material: 'pillar' },
  ]

  const mirrors: MirrorWall[] = [
    mirror('pv-m1', -17.5, 2.2, -17.0, 6.2, 4.0, Math.PI * 0.22),
    mirror('pv-m2', 17.5, 2.2, -17.0, 6.2, 4.0, -Math.PI * 0.22),
    mirror('pv-m3', -17.5, 2.2, 17.0, 6.2, 4.0, Math.PI * 0.78),
    mirror('pv-m4', 17.5, 2.2, 17.0, 6.2, 4.0, -Math.PI * 0.78),
  ]

  const jumpPads: JumpPadDef[] = [
    { id: 'pv-jp-w', x: -19.0, y: 0.05, z: 0, radius: 1.6, impulse: [-6.0, 12.6, 0], targetPos: [-26.5, 3.4, 0] },
    { id: 'pv-jp-e', x: 19.0, y: 0.05, z: 0, radius: 1.6, impulse: [6.0, 12.6, 0], targetPos: [26.5, 3.4, 0] },
    { id: 'pv-jp-tw', x: -13.0, y: 0.05, z: -22.0, radius: 1.5, impulse: [-5.6, 15.2, 0], targetPos: [-20.0, 5.5, -22.0] },
    { id: 'pv-jp-te', x: 13.0, y: 0.05, z: 22.0, radius: 1.5, impulse: [5.6, 15.2, 0], targetPos: [20.0, 5.5, 22.0] },
  ]

  const pickups: PickupSpawnDef[] = [
    { id: 'pv-pk-core', kind: 'overshield', label: 'TITAN SHIELD +100', pos: [0, 0.1, 0], respawnSec: 32 },
    { id: 'pv-pk-tun', kind: 'weapon', weaponId: 'hyperion-cannon', label: 'HYPERION CANNON', pos: [0, -2.75, 0], respawnSec: 30 },
    { id: 'pv-pk-snipe-n', kind: 'weapon', weaponId: 'rail-lance', label: 'RAIL LANCE', pos: [-20.0, 5.45, -22.0], respawnSec: 24 },
    { id: 'pv-pk-snipe-s', kind: 'weapon', weaponId: 'helios-dmr', label: 'HELIOS DMR', pos: [20.0, 5.45, 22.0], respawnSec: 22 },
    { id: 'pv-pk-arm-w', kind: 'armor', label: 'ARMOR CORE +50', pos: [-26.5, 3.45, 0], respawnSec: 18 },
    { id: 'pv-pk-arm-e', kind: 'armor', label: 'ARMOR CORE +50', pos: [26.5, 3.45, 0], respawnSec: 18 },
    { id: 'pv-pk-med-n', kind: 'medcell', label: 'VEST MED-CELL', pos: [14.0, 0.1, -24.0], respawnSec: 16 },
    { id: 'pv-pk-ammo-s', kind: 'ammo', label: 'AMMO & SKILLS', pos: [-14.0, 0.1, 24.0], respawnSec: 15 },
  ]

  const navNodes: NavNode[] = [
    { id: 0, pos: [0, 0, -35.0], neighbors: [1, 2, 3], tag: 'flag_cyan' },
    { id: 1, pos: [-14.5, 0, -34.0], neighbors: [0, 4, 5], tag: 'spawn_cyan' },
    { id: 2, pos: [14.5, 0, -34.0], neighbors: [0, 6, 7], tag: 'spawn_cyan' },
    { id: 3, pos: [0, 0, -20.0], neighbors: [0, 5, 6, 8], tag: 'zone_a' },
    { id: 4, pos: [-26.5, 0, -26.0], neighbors: [1, 9] },
    { id: 5, pos: [-14.5, 0, -14.5], neighbors: [1, 3, 10, 23], tag: 'mirror_vantage' },
    { id: 6, pos: [14.5, 0, -14.5], neighbors: [2, 3, 12], tag: 'mirror_vantage' },
    { id: 7, pos: [26.5, 0, -22.0], neighbors: [2, 6, 12] },
    { id: 8, pos: [0, -2.75, 0], neighbors: [3, 17], tag: 'tunnel' },
    { id: 9, pos: [-26.5, 3.45, 0], neighbors: [4, 15], tag: 'upper' },
    { id: 10, pos: [-19.0, 0, 0], neighbors: [5, 11, 14, 9], jumpPadTo: 9 },
    { id: 11, pos: [0, 0.05, 0], neighbors: [10, 12], tag: 'zone_b' },
    { id: 12, pos: [19.0, 0, 0], neighbors: [6, 7, 11, 16, 13], jumpPadTo: 13 },
    { id: 13, pos: [26.5, 3.45, 0], neighbors: [16, 19], tag: 'upper' },
    { id: 14, pos: [-14.5, 0, 14.5], neighbors: [10, 17, 20], tag: 'mirror_vantage' },
    { id: 15, pos: [-26.5, 0, 22.0], neighbors: [9, 14, 20] },
    { id: 16, pos: [14.5, 0, 14.5], neighbors: [12, 17, 21, 24], tag: 'mirror_vantage' },
    { id: 17, pos: [0, 0, 20.0], neighbors: [8, 14, 16, 22], tag: 'zone_c' },
    { id: 19, pos: [26.5, 0, 26.0], neighbors: [13, 21] },
    { id: 20, pos: [-14.5, 0, 34.0], neighbors: [14, 15, 22], tag: 'spawn_magenta' },
    { id: 21, pos: [14.5, 0, 34.0], neighbors: [16, 19, 22], tag: 'spawn_magenta' },
    { id: 22, pos: [0, 0, 35.0], neighbors: [17, 20, 21], tag: 'flag_magenta' },
    { id: 23, pos: [-20.0, 5.45, -22.0], neighbors: [5], tag: 'sniper_post' },
    { id: 24, pos: [20.0, 5.45, 22.0], neighbors: [16], tag: 'sniper_post' },
  ]

  return {
    id: 'prism-vault',
    name: 'Prism Vault',
    subtitle: 'Massive 64×84m CTF twin fortresses with sniper battlements and service tunnel',
    themeMode: 'ctf',
    bounds: { minX: -32, maxX: 32, minZ: -42, maxZ: 42, minY: -4.5, maxY: 11.4 },
    skyTop: 0x0e1635,
    skyHorizon: 0x202d5c,
    fogColor: 0x121c3e,
    fogNear: 50,
    fogFar: 148,
    blocks,
    mirrors,
    jumpPads,
    pickups,
    spawns: {
      cyan: [
        { pos: [-14.5, 0.1, -37.0], yaw: Math.PI },
        { pos: [-6.0, 0.1, -38.0], yaw: Math.PI },
        { pos: [6.0, 0.1, -38.0], yaw: Math.PI },
        { pos: [14.5, 0.1, -37.0], yaw: Math.PI },
        { pos: [0, 3.5, -34.8], yaw: Math.PI },
      ],
      magenta: [
        { pos: [-14.5, 0.1, 37.0], yaw: 0 },
        { pos: [-6.0, 0.1, 38.0], yaw: 0 },
        { pos: [6.0, 0.1, 38.0], yaw: 0 },
        { pos: [14.5, 0.1, 37.0], yaw: 0 },
        { pos: [0, 3.5, 34.8], yaw: 0 },
      ],
    },
    flagBases: { cyan: [0, 0.1, -35.0], magenta: [0, 0.1, 35.0] },
    kothZones: [
      { id: 'pv-core', label: 'VAULT CORE', pos: [0, 0.05, 0], radius: 5.5 },
      { id: 'pv-tunnel', label: 'SERVICE TUNNEL', pos: [0, -2.75, 0], radius: 4.5 },
      { id: 'pv-wcat', label: 'WEST CATWALK', pos: [-26.5, 3.45, 0], radius: 4.2 },
      { id: 'pv-ecat', label: 'EAST CATWALK', pos: [26.5, 3.45, 0], radius: 4.2 },
    ],
    domZones: [
      { id: 'A', label: 'CYAN GATE', pos: [0, 0.05, -20.0], radius: 5.0 },
      { id: 'B', label: 'PRISM BRIDGE', pos: [0, 0.05, 0], radius: 5.2 },
      { id: 'C', label: 'MAGENTA GATE', pos: [0, 0.05, 20.0], radius: 5.0 },
    ],
    spotlights: [
      { pos: [0, 11.6, -32], color: 0x00f5ff, radius: 5.0, height: 10.5 },
      { pos: [0, 11.6, 32], color: 0xff2bd6, radius: 5.0, height: 10.5 },
      { pos: [0, 11.6, 0], color: 0xffe600, radius: 5.5, height: 10.8 },
      { pos: [-26, 11.6, 0], color: 0x6dff3b, radius: 4.0, height: 8.2 },
      { pos: [26, 11.6, 0], color: 0x6dff3b, radius: 4.0, height: 8.2 },
    ],
    sectors: [
      { label: 'VAULT 01 · CYAN FORTRESS', pos: [0, 6.8, -41.8], yaw: 0, color: 0x00f5ff },
      { label: 'VAULT 02 · MAGENTA FORTRESS', pos: [0, 6.8, 41.8], yaw: Math.PI, color: 0xff2bd6 },
      { label: 'SNIPER CATWALK WEST', pos: [-31.8, 6.8, 0], yaw: Math.PI / 2, color: 0x6dff3b },
      { label: 'SNIPER CATWALK EAST', pos: [31.8, 6.8, 0], yaw: -Math.PI / 2, color: 0xffe600 },
    ],
    navNodes,
    spectatorOrbit: { center: [0, 3.2, 0], radius: 34, height: 14.5 },
  }
}

// ============================================================================
// ARENA 3: SKYLINE DECK (Expanded 76x72m — Open Neon Rooftop, Elevated Dome, Twin Sniper Towers)
// ============================================================================
function buildSkylineDeck(): ArenaMapDef {
  const halfW = 38
  const halfD = 36
  const blocks: ArenaBlock[] = [
    { x: 0, y: -0.5, z: 0, w: halfW * 2 + 2, h: 1, d: halfD * 2 + 2, material: 'floor' },
    // Glass skyline perimeter railings
    { x: 0, y: 1.8, z: -halfD - 0.35, w: halfW * 2 + 0.7, h: 3.6, d: 0.7, material: 'glass' },
    { x: 0, y: 1.8, z: halfD + 0.35, w: halfW * 2 + 0.7, h: 3.6, d: 0.7, material: 'glass' },
    { x: -halfW - 0.35, y: 1.8, z: 0, w: 0.7, h: 3.6, d: halfD * 2, material: 'glass' },
    { x: halfW + 0.35, y: 1.8, z: 0, w: 0.7, h: 3.6, d: halfD * 2, material: 'glass' },
    { x: 0, y: 3.65, z: -halfD, w: halfW * 2, h: 0.16, d: 0.2, material: 'trim_cyan', collidable: false },
    { x: 0, y: 3.65, z: halfD, w: halfW * 2, h: 0.16, d: 0.2, material: 'trim_magenta', collidable: false },

    // Distant cyberpunk skyline silhouette towers outside the rooftop (non-collidable vista!)
    { x: -58, y: 16, z: -42, w: 12, h: 48, d: 12, material: 'wall', collidable: false },
    { x: -58, y: 38, z: -42, w: 12.2, h: 0.4, d: 12.2, material: 'trim_cyan', collidable: false },
    { x: 60, y: 20, z: -36, w: 14, h: 56, d: 14, material: 'wall', collidable: false },
    { x: 60, y: 46, z: -36, w: 14.2, h: 0.4, d: 14.2, material: 'trim_magenta', collidable: false },
    { x: -55, y: 14, z: 46, w: 15, h: 42, d: 13, material: 'wall', collidable: false },
    { x: 56, y: 22, z: 44, w: 13, h: 60, d: 13, material: 'wall', collidable: false },
    { x: 56, y: 50, z: 44, w: 13.2, h: 0.4, d: 13.2, material: 'trim_gold', collidable: false },

    // Grand Central Elevated Sky Dome (y = 3.8m, 18x18m)
    { x: 0, y: 3.6, z: 0, w: 18.0, h: 0.42, d: 18.0, material: 'bridge' },
    { x: 0, y: 3.86, z: -9.0, w: 18.0, h: 0.14, d: 0.16, material: 'trim_gold', collidable: false },
    { x: 0, y: 3.86, z: 9.0, w: 18.0, h: 0.14, d: 0.16, material: 'trim_gold', collidable: false },
    // Glass tactical crouch shields on top of Sky Dome
    { x: -5.8, y: 4.35, z: -5.8, w: 4.2, h: 1.05, d: 0.25, ry: Math.PI / 4, material: 'glass' },
    { x: 5.8, y: 4.35, z: 5.8, w: 4.2, h: 1.05, d: 0.25, ry: Math.PI / 4, material: 'glass' },
    { x: -5.8, y: 4.35, z: 5.8, w: 4.2, h: 1.05, d: 0.25, ry: -Math.PI / 4, material: 'glass' },
    { x: 5.8, y: 4.35, z: -5.8, w: 4.2, h: 1.05, d: 0.25, ry: -Math.PI / 4, material: 'glass' },
    { x: -7.8, y: 1.8, z: -7.8, w: 1.3, h: 3.6, d: 1.3, material: 'pillar' },
    { x: 7.8, y: 1.8, z: -7.8, w: 1.3, h: 3.6, d: 1.3, material: 'pillar' },
    { x: -7.8, y: 1.8, z: 7.8, w: 1.3, h: 3.6, d: 1.3, material: 'pillar' },
    { x: 7.8, y: 1.8, z: 7.8, w: 1.3, h: 3.6, d: 1.3, material: 'pillar' },
    // Ramps up to central Sky Dome
    rampBlock(0, 0, -18.5, 0, 3.8, -8.8, 5.2),
    rampBlock(0, 0, 18.5, 0, 3.8, 8.8, 5.2),

    // Twin High Helipad Sniper Towers (West & East at y = 5.8m!)
    ...sniperTower(-29.0, 5.8, 0, 9.0, 11.0, 'trim_cyan', 'east'),
    ...sniperTower(29.0, 5.8, 0, 9.0, 11.0, 'trim_magenta', 'west'),
    rampBlock(-29.0, 0, -16.5, -29.0, 5.8, -5.4, 4.0),
    rampBlock(29.0, 0, 16.5, 29.0, 5.8, 5.4, 4.0),

    // Rooftop HVAC cover structures + low crouch barriers
    { x: -14.5, y: 1.25, z: -21.0, w: 6.8, h: 2.5, d: 1.5, material: 'wall' },
    { x: 14.5, y: 1.25, z: -21.0, w: 6.8, h: 2.5, d: 1.5, material: 'wall' },
    { x: -14.5, y: 1.25, z: 21.0, w: 6.8, h: 2.5, d: 1.5, material: 'wall' },
    { x: 14.5, y: 1.25, z: 21.0, w: 6.8, h: 2.5, d: 1.5, material: 'wall' },
    { x: -14.5, y: 0.48, z: -9.0, w: 4.4, h: 0.96, d: 0.85, material: 'pillar' },
    { x: 14.5, y: 0.48, z: 9.0, w: 4.4, h: 0.96, d: 0.85, material: 'pillar' },
  ]

  const mirrors: MirrorWall[] = [
    mirror('sk-m1', -26.5, 2.2, -25.5, 6.4, 4.0, Math.PI * 0.25),
    mirror('sk-m2', 26.5, 2.2, -25.5, 6.4, 4.0, -Math.PI * 0.25),
    mirror('sk-m3', -26.5, 2.2, 25.5, 6.4, 4.0, Math.PI * 0.75),
    mirror('sk-m4', 26.5, 2.2, 25.5, 6.4, 4.0, -Math.PI * 0.75),
  ]

  const jumpPads: JumpPadDef[] = [
    { id: 'sk-jp-w', x: -16.5, y: 0.05, z: 0, radius: 1.6, impulse: [7.2, 13.5, 0], targetPos: [0, 3.9, 0] },
    { id: 'sk-jp-e', x: 16.5, y: 0.05, z: 0, radius: 1.6, impulse: [-7.2, 13.5, 0], targetPos: [0, 3.9, 0] },
    { id: 'sk-jp-tw', x: -21.0, y: 0.05, z: 10.5, radius: 1.5, impulse: [-5.5, 15.8, -5.0], targetPos: [-29.0, 5.9, 0] },
    { id: 'sk-jp-te', x: 21.0, y: 0.05, z: -10.5, radius: 1.5, impulse: [5.5, 15.8, 5.0], targetPos: [29.0, 5.9, 0] },
  ]

  const pickups: PickupSpawnDef[] = [
    { id: 'sk-pk-dome', kind: 'overshield', label: 'TITAN SHIELD +100', pos: [0, 3.9, 0], respawnSec: 32 },
    { id: 'sk-pk-tw', kind: 'weapon', weaponId: 'rail-lance', label: 'RAIL LANCE', pos: [-29.0, 5.85, 0], respawnSec: 24 },
    { id: 'sk-pk-te', kind: 'weapon', weaponId: 'hyperion-cannon', label: 'HYPERION CANNON', pos: [29.0, 5.85, 0], respawnSec: 28 },
    { id: 'sk-pk-under', kind: 'overdrive', label: 'OVERDRIVE CELL', pos: [0, 0.1, 0], respawnSec: 26 },
    { id: 'sk-pk-arm-n', kind: 'armor', label: 'ARMOR CORE +50', pos: [-14.5, 0.1, -15.5], respawnSec: 18 },
    { id: 'sk-pk-arm-s', kind: 'armor', label: 'ARMOR CORE +50', pos: [14.5, 0.1, 15.5], respawnSec: 18 },
    { id: 'sk-pk-med-e', kind: 'medcell', label: 'VEST MED-CELL', pos: [18.0, 0.1, -16.0], respawnSec: 16 },
    { id: 'sk-pk-ammo-w', kind: 'ammo', label: 'AMMO & SKILLS', pos: [-18.0, 0.1, 16.0], respawnSec: 15 },
  ]

  const navNodes: NavNode[] = [
    { id: 0, pos: [0, 0, -31.0], neighbors: [1, 2, 3], tag: 'flag_cyan' },
    { id: 1, pos: [-14.5, 0, -29.5], neighbors: [0, 4], tag: 'spawn_cyan' },
    { id: 2, pos: [14.5, 0, -29.5], neighbors: [0, 5], tag: 'spawn_cyan' },
    { id: 3, pos: [0, 0, -18.5], neighbors: [0, 1, 2, 9], tag: 'zone_a' },
    { id: 4, pos: [-29.0, 0, -17.0], neighbors: [1, 6, 7], tag: 'mirror_vantage' },
    { id: 5, pos: [29.0, 0, -17.0], neighbors: [2, 8, 11], tag: 'mirror_vantage' },
    { id: 6, pos: [-29.0, 5.85, 0], neighbors: [4, 7, 12], tag: 'sniper_post' },
    { id: 7, pos: [-16.5, 0, 0], neighbors: [4, 6, 9, 12], jumpPadTo: 9 },
    { id: 8, pos: [16.5, 0, 0], neighbors: [5, 11, 9, 13], jumpPadTo: 9 },
    { id: 9, pos: [0, 3.85, 0], neighbors: [3, 14], tag: 'zone_b' },
    { id: 11, pos: [29.0, 5.85, 0], neighbors: [5, 8, 13], tag: 'sniper_post' },
    { id: 12, pos: [-29.0, 0, 17.0], neighbors: [6, 7, 15], tag: 'mirror_vantage' },
    { id: 13, pos: [29.0, 0, 17.0], neighbors: [8, 11, 16], tag: 'mirror_vantage' },
    { id: 14, pos: [0, 0, 18.5], neighbors: [9, 15, 16, 17], tag: 'zone_c' },
    { id: 15, pos: [-14.5, 0, 29.5], neighbors: [12, 14, 17], tag: 'spawn_magenta' },
    { id: 16, pos: [14.5, 0, 29.5], neighbors: [13, 14, 17], tag: 'spawn_magenta' },
    { id: 17, pos: [0, 0, 31.0], neighbors: [14, 15, 16], tag: 'flag_magenta' },
  ]

  return {
    id: 'skyline-deck',
    name: 'Skyline Deck',
    subtitle: 'Expansive 76×72m open neon rooftop with twin Sniper Helipads & Sky Dome',
    themeMode: 'koth',
    bounds: { minX: -38, maxX: 38, minZ: -36, maxZ: 36, minY: -2, maxY: 18 },
    skyTop: 0x101d42,
    skyHorizon: 0x263a72,
    fogColor: 0x16244c,
    fogNear: 52,
    fogFar: 160,
    blocks,
    mirrors,
    jumpPads,
    pickups,
    spawns: {
      cyan: [
        { pos: [-14.5, 0.1, -31.5], yaw: Math.PI },
        { pos: [-5.5, 0.1, -31.5], yaw: Math.PI },
        { pos: [5.5, 0.1, -31.5], yaw: Math.PI },
        { pos: [14.5, 0.1, -31.5], yaw: Math.PI },
        { pos: [0, 0.1, -30.5], yaw: Math.PI },
      ],
      magenta: [
        { pos: [-14.5, 0.1, 31.5], yaw: 0 },
        { pos: [-5.5, 0.1, 31.5], yaw: 0 },
        { pos: [5.5, 0.1, 31.5], yaw: 0 },
        { pos: [14.5, 0.1, 31.5], yaw: 0 },
        { pos: [0, 0.1, 30.5], yaw: 0 },
      ],
    },
    flagBases: { cyan: [0, 0.1, -31.0], magenta: [0, 0.1, 31.0] },
    kothZones: [
      { id: 'sk-dome', label: 'SKY DOME', pos: [0, 3.85, 0], radius: 5.8 },
      { id: 'sk-west', label: 'WEST SNIPER PAD', pos: [-29.0, 5.85, 0], radius: 4.6 },
      { id: 'sk-east', label: 'EAST SNIPER PAD', pos: [29.0, 5.85, 0], radius: 4.6 },
      { id: 'sk-under', label: 'UNDER-DOME PLAZA', pos: [0, 0.05, 0], radius: 5.5 },
    ],
    domZones: [
      { id: 'A', label: 'NORTH DECK', pos: [0, 0.05, -20.0], radius: 4.8 },
      { id: 'B', label: 'SKY DOME', pos: [0, 3.85, 0], radius: 5.8 },
      { id: 'C', label: 'SOUTH DECK', pos: [0, 0.05, 20.0], radius: 4.8 },
    ],
    spotlights: [
      { pos: [0, 14.5, 0], color: 0xffe600, radius: 6.2, height: 10.5 },
      { pos: [-29.0, 13.5, 0], color: 0x00f5ff, radius: 4.2, height: 8.2 },
      { pos: [29.0, 13.5, 0], color: 0xff2bd6, radius: 4.2, height: 8.2 },
    ],
    sectors: [
      { label: 'ROOFTOP 01 · CYAN PAD', pos: [0, 2.8, -35.6], yaw: 0, color: 0x00f5ff },
      { label: 'ROOFTOP 02 · MAGENTA PAD', pos: [0, 2.8, 35.6], yaw: Math.PI, color: 0xff2bd6 },
    ],
    navNodes,
    spectatorOrbit: { center: [0, 3.5, 0], radius: 33, height: 14.5 },
  }
}

// ============================================================================
// ARENA 4: REACTOR CORE (Expanded 64x64m — Multi-Ring Facility, Rotating Shields, 4 Sniper Perches)
// ============================================================================
function buildReactorCore(): ArenaMapDef {
  const halfW = 32
  const halfD = 32
  const blocks: ArenaBlock[] = [
    { x: 0, y: -0.5, z: 0, w: halfW * 2 + 2, h: 1, d: halfD * 2 + 2, material: 'floor' },
    ...perimeterWalls(halfW, halfD, 13.2),
    { x: 0, y: 13.0, z: -14, w: halfW * 2, h: 0.48, d: 0.85, material: 'ceiling', collidable: false },
    { x: 0, y: 13.0, z: 14, w: halfW * 2, h: 0.48, d: 0.85, material: 'ceiling', collidable: false },
    { x: 0, y: 12.7, z: -14, w: halfW * 1.6, h: 0.12, d: 0.16, material: 'trim_cyan', collidable: false },
    { x: 0, y: 12.7, z: 14, w: halfW * 1.6, h: 0.12, d: 0.16, material: 'trim_magenta', collidable: false },

    // Monumental Central Plasma Reactor Core
    { x: 0, y: 5.5, z: 0, w: 5.0, h: 11.0, d: 5.0, material: 'pillar' },
    { x: 0, y: 5.5, z: 0, w: 5.0, h: 11.0, d: 5.0, ry: Math.PI / 4, material: 'pillar' },
    { x: 0, y: 1.8, z: 0, w: 5.6, h: 0.18, d: 5.6, material: 'trim_gold', collidable: false },
    { x: 0, y: 4.8, z: 0, w: 5.6, h: 0.18, d: 5.6, material: 'trim_lime', collidable: false },
    { x: 0, y: 7.8, z: 0, w: 5.6, h: 0.18, d: 5.6, material: 'trim_cyan', collidable: false },

    // Elevated Cardinal Observation & Sniper Ring Decks (y = 4.6m)
    ...sniperTower(0, 4.6, -21.5, 16.0, 5.5, 'trim_cyan', 'south'),
    ...sniperTower(0, 4.6, 21.5, 16.0, 5.5, 'trim_magenta', 'north'),
    ...sniperTower(-21.5, 4.6, 0, 5.5, 16.0, 'trim_gold', 'east'),
    ...sniperTower(21.5, 4.6, 0, 5.5, 16.0, 'trim_lime', 'west'),

    // Four smooth ramps up to the Cardinal Sniper Decks
    rampBlock(-15.0, 0, -21.5, -8.0, 4.6, -21.5, 4.2),
    rampBlock(15.0, 0, 21.5, 8.0, 4.6, 21.5, 4.2),
    rampBlock(-21.5, 0, 15.0, -21.5, 4.6, 8.0, 4.2),
    rampBlock(21.5, 0, -15.0, 21.5, 4.6, -8.0, 4.2),

    // Diagonal tactical cover baffles + crouch cover
    { x: -11.5, y: 1.25, z: -11.5, w: 4.2, h: 2.5, d: 1.1, ry: Math.PI / 4, material: 'wall' },
    { x: 11.5, y: 1.25, z: -11.5, w: 4.2, h: 2.5, d: 1.1, ry: -Math.PI / 4, material: 'wall' },
    { x: -11.5, y: 1.25, z: 11.5, w: 4.2, h: 2.5, d: 1.1, ry: -Math.PI / 4, material: 'wall' },
    { x: 11.5, y: 1.25, z: 11.5, w: 4.2, h: 2.5, d: 1.1, ry: Math.PI / 4, material: 'wall' },
    { x: 0, y: 0.48, z: -12.5, w: 4.6, h: 0.96, d: 0.85, material: 'pillar' },
    { x: 0, y: 0.48, z: 12.5, w: 4.6, h: 0.96, d: 0.85, material: 'pillar' },
  ]

  const mirrors: MirrorWall[] = [
    mirror('rc-m1', -25.5, 2.2, -25.5, 6.2, 4.0, Math.PI * 0.25),
    mirror('rc-m2', 25.5, 2.2, -25.5, 6.2, 4.0, -Math.PI * 0.25),
    mirror('rc-m3', -25.5, 2.2, 25.5, 6.2, 4.0, Math.PI * 0.75),
    mirror('rc-m4', 25.5, 2.2, 25.5, 6.2, 4.0, -Math.PI * 0.75),
  ]

  const jumpPads: JumpPadDef[] = [
    { id: 'rc-jp-n', x: 0, y: 0.05, z: -15.0, radius: 1.55, impulse: [0, 14.2, -5.8], targetPos: [0, 4.7, -21.5] },
    { id: 'rc-jp-s', x: 0, y: 0.05, z: 15.0, radius: 1.55, impulse: [0, 14.2, 5.8], targetPos: [0, 4.7, 21.5] },
    { id: 'rc-jp-w', x: -15.0, y: 0.05, z: 0, radius: 1.55, impulse: [-5.8, 14.2, 0], targetPos: [-21.5, 4.7, 0] },
    { id: 'rc-jp-e', x: 15.0, y: 0.05, z: 0, radius: 1.55, impulse: [5.8, 14.2, 0], targetPos: [21.5, 4.7, 0] },
  ]

  const pickups: PickupSpawnDef[] = [
    { id: 'rc-pk-n', kind: 'weapon', weaponId: 'rail-lance', label: 'RAIL LANCE', pos: [0, 4.65, -21.5], respawnSec: 24 },
    { id: 'rc-pk-s', kind: 'weapon', weaponId: 'helios-dmr', label: 'HELIOS DMR', pos: [0, 4.65, 21.5], respawnSec: 22 },
    { id: 'rc-pk-w', kind: 'weapon', weaponId: 'hyperion-cannon', label: 'HYPERION CANNON', pos: [-21.5, 4.65, 0], respawnSec: 28 },
    { id: 'rc-pk-e', kind: 'overshield', label: 'TITAN SHIELD +100', pos: [21.5, 4.65, 0], respawnSec: 32 },
    { id: 'rc-pk-arm-nw', kind: 'armor', label: 'ARMOR CORE +50', pos: [-11.5, 0.1, -6.5], respawnSec: 18 },
    { id: 'rc-pk-arm-se', kind: 'armor', label: 'ARMOR CORE +50', pos: [11.5, 0.1, 6.5], respawnSec: 18 },
    { id: 'rc-pk-med-ne', kind: 'medcell', label: 'VEST MED-CELL', pos: [11.5, 0.1, -6.5], respawnSec: 16 },
    { id: 'rc-pk-od-sw', kind: 'overdrive', label: 'OVERDRIVE CELL', pos: [-11.5, 0.1, 6.5], respawnSec: 26 },
  ]

  const navNodes: NavNode[] = [
    { id: 0, pos: [0, 0, -28.0], neighbors: [1, 2, 3], tag: 'flag_cyan' },
    { id: 1, pos: [-17.5, 0, -24.0], neighbors: [0, 4, 5], tag: 'spawn_cyan' },
    { id: 2, pos: [17.5, 0, -24.0], neighbors: [0, 6, 7], tag: 'spawn_cyan' },
    { id: 3, pos: [0, 0, -15.0], neighbors: [0, 5, 6, 8], jumpPadTo: 8 },
    { id: 4, pos: [-24.0, 0, -15.0], neighbors: [1, 9], tag: 'mirror_vantage' },
    { id: 5, pos: [-10.5, 0, -5.5], neighbors: [1, 3, 9, 11], tag: 'zone_a' },
    { id: 6, pos: [10.5, 0, -5.5], neighbors: [2, 3, 10, 12], tag: 'zone_b' },
    { id: 7, pos: [24.0, 0, -15.0], neighbors: [2, 10], tag: 'mirror_vantage' },
    { id: 8, pos: [0, 4.65, -21.5], neighbors: [1, 2], tag: 'sniper_post' },
    { id: 9, pos: [-15.0, 0, 0], neighbors: [4, 5, 11, 13, 20], jumpPadTo: 20 },
    { id: 10, pos: [15.0, 0, 0], neighbors: [6, 7, 12, 14, 21], jumpPadTo: 21 },
    { id: 11, pos: [-10.5, 0, 5.5], neighbors: [5, 9, 13, 15], tag: 'zone_c' },
    { id: 12, pos: [10.5, 0, 5.5], neighbors: [6, 10, 14, 15] },
    { id: 13, pos: [-24.0, 0, 15.0], neighbors: [9, 11, 17], tag: 'mirror_vantage' },
    { id: 14, pos: [24.0, 0, 15.0], neighbors: [10, 12, 18], tag: 'mirror_vantage' },
    { id: 15, pos: [0, 0, 15.0], neighbors: [11, 12, 16, 19], jumpPadTo: 16 },
    { id: 16, pos: [0, 4.65, 21.5], neighbors: [17, 18], tag: 'sniper_post' },
    { id: 17, pos: [-17.5, 0, 24.0], neighbors: [13, 16, 19], tag: 'spawn_magenta' },
    { id: 18, pos: [17.5, 0, 24.0], neighbors: [14, 16, 19], tag: 'spawn_magenta' },
    { id: 19, pos: [0, 0, 28.0], neighbors: [15, 17, 18], tag: 'flag_magenta' },
    { id: 20, pos: [-21.5, 4.65, 0], neighbors: [4, 13], tag: 'sniper_post' },
    { id: 21, pos: [21.5, 4.65, 0], neighbors: [7, 14], tag: 'sniper_post' },
  ]

  return {
    id: 'reactor-core',
    name: 'Reactor Core',
    subtitle: 'Expanded 64×64m multi-ring reactor with rotating shields and 4 sniper perches',
    themeMode: 'dom',
    bounds: { minX: -32, maxX: 32, minZ: -32, maxZ: 32, minY: -2, maxY: 11.0 },
    skyTop: 0x131130,
    skyHorizon: 0x2a1f56,
    fogColor: 0x18143c,
    fogNear: 44,
    fogFar: 132,
    blocks,
    mirrors,
    jumpPads,
    pickups,
    rotatingShields: {
      radius: 8.2,
      y: 1.4,
      w: 3.4,
      h: 2.6,
      d: 0.48,
      count: 4,
      angularSpeed: 0.48,
    },
    spawns: {
      cyan: [
        { pos: [-17.5, 0.1, -28.0], yaw: Math.PI },
        { pos: [-7.5, 0.1, -28.5], yaw: Math.PI },
        { pos: [7.5, 0.1, -28.5], yaw: Math.PI },
        { pos: [17.5, 0.1, -28.0], yaw: Math.PI },
        { pos: [0, 4.7, -21.5], yaw: Math.PI },
      ],
      magenta: [
        { pos: [-17.5, 0.1, 28.0], yaw: 0 },
        { pos: [-7.5, 0.1, 28.5], yaw: 0 },
        { pos: [7.5, 0.1, 28.5], yaw: 0 },
        { pos: [17.5, 0.1, 28.0], yaw: 0 },
        { pos: [0, 4.7, 21.5], yaw: 0 },
      ],
    },
    flagBases: { cyan: [0, 0.1, -28.0], magenta: [0, 0.1, 28.0] },
    kothZones: [
      { id: 'rc-west', label: 'WEST TURBINE RING', pos: [-13.5, 0.05, 0], radius: 5.0 },
      { id: 'rc-east', label: 'EAST TURBINE RING', pos: [13.5, 0.05, 0], radius: 5.0 },
      { id: 'rc-north', label: 'NORTH SNIPER PERCH', pos: [0, 4.65, -21.5], radius: 4.5 },
      { id: 'rc-south', label: 'SOUTH SNIPER PERCH', pos: [0, 4.65, 21.5], radius: 4.5 },
    ],
    domZones: [
      { id: 'A', label: 'WEST TURBINE', pos: [-14.0, 0.05, 0], radius: 4.8 },
      { id: 'B', label: 'NORTH RING', pos: [0, 0.05, -14.0], radius: 4.8 },
      { id: 'C', label: 'EAST TURBINE', pos: [14.0, 0.05, 0], radius: 4.8 },
    ],
    spotlights: [
      { pos: [0, 10.8, 0], color: 0xffe600, radius: 5.8, height: 10.2 },
      { pos: [-18, 10.8, -18], color: 0x00f5ff, radius: 4.0, height: 10.0 },
      { pos: [18, 10.8, 18], color: 0xff2bd6, radius: 4.0, height: 10.0 },
      { pos: [18, 10.8, -18], color: 0x6dff3b, radius: 4.0, height: 10.0 },
      { pos: [-18, 10.8, 18], color: 0x6dff3b, radius: 4.0, height: 10.0 },
    ],
    sectors: [
      { label: 'REACTOR RING · CYAN', pos: [0, 6.8, -31.8], yaw: 0, color: 0x00f5ff },
      { label: 'REACTOR RING · MAGENTA', pos: [0, 6.8, 31.8], yaw: Math.PI, color: 0xff2bd6 },
    ],
    navNodes,
    spectatorOrbit: { center: [0, 3.0, 0], radius: 28, height: 12.8 },
  }
}

/**
 * Horizontally expands an arena by `S` (1.38×) while preserving exact vertical clearances
 * (sniper tower heights, 1.2m crouch-gate clearance, gentler ramp slopes, and exact jump-pad arcs)
 * and adding extra flank Med-Cell & Armor pickups so large-scale firefights stay well-supplied.
 */
function expandArenaHorizontally(map: ArenaMapDef, S = 1.38): ArenaMapDef {
  const blocks: ArenaBlock[] = map.blocks.map((b) => {
    const x = b.x * S
    const z = b.z * S
    if (b.rx && Math.abs(b.rx) > 0.01) {
      // Exact ramp slope recalculation: horizontal span scales by S, vertical rise stays unchanged -> gentler climb!
      const rawLen = Math.max(0.5, b.d - 0.65)
      const slope = -b.rx
      const horiz = rawLen * Math.cos(slope)
      const dy = rawLen * Math.sin(slope)
      const newHoriz = horiz * S
      const newLen = Math.hypot(newHoriz, dy) + 0.65
      const newRx = -Math.atan2(dy, newHoriz)
      return { ...b, x, z, w: b.w * S, d: newLen, rx: newRx }
    }
    if (b.collidable === false && (b.w <= 0.25 || b.d <= 0.25)) {
      return { ...b, x, z, w: b.w <= 0.25 ? b.w : b.w * S, d: b.d <= 0.25 ? b.d : b.d * S }
    }
    return { ...b, x, z, w: b.w * S, d: b.d * S }
  })

  const mirrors: MirrorWall[] = map.mirrors.map((m) => ({
    ...m,
    x: m.x * S,
    z: m.z * S,
    w: m.w * S,
  }))

  const jumpPads: JumpPadDef[] = map.jumpPads.map((jp) => ({
    ...jp,
    x: jp.x * S,
    z: jp.z * S,
    radius: Math.min(2.35, jp.radius * 1.25),
    impulse: [jp.impulse[0] * S, jp.impulse[1], jp.impulse[2] * S],
    targetPos: [jp.targetPos[0] * S, jp.targetPos[1], jp.targetPos[2] * S],
  }))

  // Keep arenas clean and focused (no cluttered armor/pickup stations)
  const pickups: PickupSpawnDef[] = []

  const widthM = Math.round((map.bounds.maxX - map.bounds.minX) * S)
  const depthM = Math.round((map.bounds.maxZ - map.bounds.minZ) * S)

  return {
    ...map,
    subtitle: map.subtitle.replace(/\d+×\d+m/, `${widthM}×${depthM}m`),
    bounds: {
      minX: map.bounds.minX * S,
      maxX: map.bounds.maxX * S,
      minZ: map.bounds.minZ * S,
      maxZ: map.bounds.maxZ * S,
      minY: map.bounds.minY,
      maxY: map.bounds.maxY,
    },
    fogNear: 76,
    fogFar: 255,
    blocks,
    mirrors,
    jumpPads,
    pickups,
    rotatingShields: map.rotatingShields
      ? {
          ...map.rotatingShields,
          radius: map.rotatingShields.radius * S,
          w: map.rotatingShields.w * S,
          angularSpeed: 0.2,
        }
      : undefined,
    spawns: {
      cyan: map.spawns.cyan.map((sp) => ({ pos: [sp.pos[0] * S, sp.pos[1], sp.pos[2] * S], yaw: sp.yaw })),
      magenta: map.spawns.magenta.map((sp) => ({ pos: [sp.pos[0] * S, sp.pos[1], sp.pos[2] * S], yaw: sp.yaw })),
    },
    flagBases: {
      cyan: [map.flagBases.cyan[0] * S, map.flagBases.cyan[1], map.flagBases.cyan[2] * S],
      magenta: [map.flagBases.magenta[0] * S, map.flagBases.magenta[1], map.flagBases.magenta[2] * S],
    },
    kothZones: map.kothZones.map((z) => ({
      ...z,
      pos: [z.pos[0] * S, z.pos[1], z.pos[2] * S],
      radius: z.radius * 1.22,
    })),
    domZones: map.domZones.map((z) => ({
      ...z,
      pos: [z.pos[0] * S, z.pos[1], z.pos[2] * S],
      radius: z.radius * 1.22,
    })),
    spotlights: map.spotlights.map((sp) => ({
      ...sp,
      pos: [sp.pos[0] * S, sp.pos[1], sp.pos[2] * S],
    })),
    sectors: map.sectors.map((sec) => ({
      ...sec,
      pos: [sec.pos[0] * S, sec.pos[1], sec.pos[2] * S],
    })),
    navNodes: map.navNodes.map((n) => ({
      ...n,
      pos: [n.pos[0] * S, n.pos[1], n.pos[2] * S],
    })),
    spectatorOrbit: {
      center: [map.spectatorOrbit.center[0] * S, map.spectatorOrbit.center[1], map.spectatorOrbit.center[2] * S],
      radius: map.spectatorOrbit.radius * 1.28,
      height: map.spectatorOrbit.height * 1.18,
    },
  }
}

/** Multiplayer arenas keep their hand-made nav graphs; cover spots are generated from the blocks. */
function withCover(map: ArenaMapDef): ArenaMapDef {
  return { ...map, coverSpots: generateCoverSpots(new ArenaGeometry(map.blocks, map.mirrors, map.jumpPads), map.blocks) }
}

const MULTIPLAYER_ARENAS: Record<MapId, ArenaMapDef> = {
  'cyber-maze': withCover(expandArenaHorizontally(buildCyberMaze(), 1.38)),
  'prism-vault': withCover(expandArenaHorizontally(buildPrismVault(), 1.38)),
  'skyline-deck': withCover(expandArenaHorizontally(buildSkylineDeck(), 1.38)),
  'reactor-core': withCover(expandArenaHorizontally(buildReactorCore(), 1.38)),
}

/** Every arena: the four multiplayer maps plus the campaign's hand-built arenas. */
export const ARENA_MAPS: Record<ArenaId, ArenaMapDef> = {
  ...MULTIPLAYER_ARENAS,
  ...buildCampaignArenas(),
}

/** Multiplayer arenas are the only ones the vote, map boards and the wire format know. */
export function isMultiplayerMap(id: ArenaId): id is MapId {
  return id in MULTIPLAYER_ARENAS
}

/** The multiplayer map rotation (campaign arenas are not in the vote). */
export const ARENA_MAP_LIST: ArenaMapDef[] = [
  ARENA_MAPS['cyber-maze'],
  ARENA_MAPS['prism-vault'],
  ARENA_MAPS['skyline-deck'],
  ARENA_MAPS['reactor-core'],
]
