/**
 * Nav-graph and cover generation for hand-built arenas, from block geometry alone
 * (no physics engine needed, so it runs when the map module loads).
 *
 * Nodes are sampled on a grid over every flat walkable surface, kept only where a
 * standing player fits, and linked when a capsule can walk straight between them on
 * the same level with floor underneath the whole way. Ramps and jump pads add explicit
 * links between levels. Cover spots are sampled around waist-high blocks (crouch cover)
 * and at the corners of tall blocks (peek cover).
 */
import type { ArenaBlock, CoverSpot, MirrorWall, NavNode } from './maps'
import type { Vec3 } from './types'

interface Box2 {
  cx: number
  cz: number
  hw: number
  hd: number
  cos: number
  sin: number
  bottom: number
  top: number
}

const STEP = 0.42
const HEAD = 1.85

function toBox(b: { x: number; y: number; z: number; w: number; h: number; d: number; ry?: number }): Box2 {
  const ry = b.ry ?? 0
  return {
    cx: b.x,
    cz: b.z,
    hw: b.w / 2,
    hd: b.d / 2,
    cos: Math.cos(ry),
    sin: Math.sin(ry),
    bottom: b.y - b.h / 2,
    top: b.y + b.h / 2,
  }
}

function mirrorBox(m: MirrorWall): Box2 {
  return toBox({ x: m.x, y: m.y, z: m.z, w: m.w, h: m.h, d: m.thickness, ry: m.yaw })
}

/** World XZ point into the box's local frame (Three.js Y rotation). */
function local(b: Box2, x: number, z: number): [number, number] {
  const dx = x - b.cx
  const dz = z - b.cz
  // Inverse of rotateY(ry): x' = x cos - z sin, z' = x sin + z cos
  return [dx * b.cos - dz * b.sin, dx * b.sin + dz * b.cos]
}

function insideXZ(b: Box2, x: number, z: number, pad: number): boolean {
  const [lx, lz] = local(b, x, z)
  return Math.abs(lx) <= b.hw + pad && Math.abs(lz) <= b.hd + pad
}

/** Does the XZ segment p->q pass within `pad` of the box footprint? */
function segmentHitsXZ(b: Box2, px: number, pz: number, qx: number, qz: number, pad: number): boolean {
  const [ax, az] = local(b, px, pz)
  const [bx, bz] = local(b, qx, qz)
  const hx = b.hw + pad
  const hz = b.hd + pad
  let t0 = 0
  let t1 = 1
  const dx = bx - ax
  const dz = bz - az
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }
  return clip(-dx, ax + hx) && clip(dx, hx - ax) && clip(-dz, az + hz) && clip(dz, hz - az) && t0 <= t1
}

export interface NavGenInput {
  blocks: ArenaBlock[]
  mirrors: MirrorWall[]
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number }
  /** Explicit links between levels: ramps (walk) and jump pads (launch from a to b). */
  links: Array<{ a: Vec3; b: Vec3; jump?: boolean }>
  /** Extra nodes to always include (perches, objective points). */
  extra?: Array<{ pos: Vec3; tag?: NavNode['tag'] }>
  spacing?: number
  maxLink?: number
}

export class ArenaGeometry {
  readonly flats: Box2[] = []
  readonly obstacles: Box2[] = []
  /** Jump pads: walking across one launches you, so walk links must go round them. */
  readonly pads: Array<{ x: number; y: number; z: number; r: number }> = []

  constructor(blocks: ArenaBlock[], mirrors: MirrorWall[], pads: Array<{ x: number; y: number; z: number; radius: number }> = []) {
    for (const p of pads) this.pads.push({ x: p.x, y: p.y, z: p.z, r: p.radius })
    for (const b of blocks) {
      if (b.collidable === false) continue
      const sloped = Math.abs(b.rx ?? 0) > 0.01 || Math.abs(b.rz ?? 0) > 0.01
      if (sloped) {
        // Ramps block whatever is under or beside them; they are walked only through explicit links.
        const pitch = Math.abs(b.rx ?? 0)
        const halfLen = b.d / 2
        const rise = halfLen * Math.sin(pitch) + (b.h / 2) * Math.cos(pitch)
        this.obstacles.push({
          cx: b.x,
          cz: b.z,
          hw: b.w / 2,
          hd: halfLen * Math.cos(pitch) + (b.h / 2) * Math.sin(pitch),
          cos: Math.cos(b.ry ?? 0),
          sin: Math.sin(b.ry ?? 0),
          bottom: b.y - rise,
          top: b.y + rise,
        })
        continue
      }
      const box = toBox(b)
      this.obstacles.push(box)
      if (b.w >= 1.6 && b.d >= 1.6) this.flats.push(box)
    }
    for (const m of mirrors) this.obstacles.push(mirrorBox(m))
  }

  /** Height of the walkable surface under (x, z) closest to `nearY` (within the step range), or null. */
  supportAt(x: number, z: number, nearY: number, pad = -0.05): number | null {
    let best: number | null = null
    for (const f of this.flats) {
      if (f.top < nearY - 0.5 || f.top > nearY + STEP + 0.05) continue
      if (!insideXZ(f, x, z, pad)) continue
      if (best === null || Math.abs(f.top - nearY) < Math.abs(best - nearY)) best = f.top
    }
    return best
  }

  /** Is (x, z) at height y covered by another surface within head height (a slab on a building body)? */
  covered(x: number, y: number, z: number): boolean {
    for (const f of this.flats) {
      if (f.top <= y + 0.05 || f.top > y + HEAD) continue
      if (insideXZ(f, x, z, 0)) return true
    }
    return false
  }

  /** Is there room for a standing player at (x, y, z)? */
  fits(x: number, y: number, z: number, radius = 0.45): boolean {
    for (const o of this.obstacles) {
      if (o.top <= y + STEP || o.bottom >= y + HEAD) continue
      if (insideXZ(o, x, z, radius)) return false
    }
    return true
  }

  /** Can a capsule walk straight from a to b (same level, floor all the way)? */
  walkable(a: Vec3, b: Vec3, radius = 0.42): boolean {
    const y = Math.min(a[1], b[1])
    if (Math.abs(a[1] - b[1]) > STEP + 0.05) return false
    for (const p of this.pads) {
      if (Math.abs(p.y - y) > 1) continue
      if (Math.hypot(a[0] - p.x, a[2] - p.z) < 0.6 || Math.hypot(b[0] - p.x, b[2] - p.z) < 0.6) continue
      const dx = b[0] - a[0]
      const dz = b[2] - a[2]
      const len2 = dx * dx + dz * dz
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.z - a[2]) * dz) / len2)) : 0
      if (Math.hypot(a[0] + dx * t - p.x, a[2] + dz * t - p.z) < p.r + radius) return false
    }
    for (const o of this.obstacles) {
      if (o.top <= y + STEP || o.bottom >= y + HEAD) continue
      if (segmentHitsXZ(o, a[0], a[2], b[0], b[2], radius)) return false
    }
    const len = Math.hypot(b[0] - a[0], b[2] - a[2])
    const n = Math.max(1, Math.ceil(len / 0.6))
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const x = a[0] + (b[0] - a[0]) * t
      const z = a[2] + (b[2] - a[2]) * t
      if (this.supportAt(x, z, y, 0.15) === null) return false
    }
    return true
  }

  /** Is the straight line between two eye points clear of blocks? (cheap visibility for cover tests) */
  lineClear(a: Vec3, b: Vec3): boolean {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const n = Math.max(2, Math.ceil(len / 0.35))
    for (let i = 1; i < n; i++) {
      const t = i / n
      const x = a[0] + (b[0] - a[0]) * t
      const y = a[1] + (b[1] - a[1]) * t
      const z = a[2] + (b[2] - a[2]) * t
      for (const o of this.obstacles) {
        if (y < o.bottom || y > o.top) continue
        if (insideXZ(o, x, z, 0)) return false
      }
    }
    return true
  }
}

/** Generates the nav graph for a hand-built arena. */
export function generateNavGraph(geo: ArenaGeometry, input: NavGenInput): NavNode[] {
  const spacing = input.spacing ?? 4.0
  const maxLink = input.maxLink ?? 10.5
  const pts: Array<{ pos: Vec3; tag?: NavNode['tag'] }> = []
  const near = (p: Vec3, min: number) =>
    pts.some((q) => Math.abs(q.pos[1] - p[1]) < 1.2 && Math.hypot(q.pos[0] - p[0], q.pos[2] - p[2]) < min)

  // Required nodes first: link ends, extras.
  const addRequired = (p: Vec3, tag?: NavNode['tag']) => {
    const existing = pts.find((q) => Math.abs(q.pos[1] - p[1]) < 0.6 && Math.hypot(q.pos[0] - p[0], q.pos[2] - p[2]) < 0.8)
    if (existing) {
      if (tag && !existing.tag) existing.tag = tag
      return
    }
    pts.push({ pos: [p[0], p[1], p[2]], tag })
  }
  for (const l of input.links) {
    addRequired(l.a)
    addRequired(l.b)
  }
  for (const e of input.extra ?? []) addRequired(e.pos, e.tag)

  // Samples on every flat surface, spaced evenly in the surface's own frame so narrow
  // catwalks and bridges get a line of nodes down their middle.
  for (const f of geo.flats) {
    const y = f.top
    if (y > 9) continue
    const spanX = Math.max(0, f.hw * 2 - 1.4)
    const spanZ = Math.max(0, f.hd * 2 - 1.4)
    const nx = Math.max(1, Math.floor(spanX / spacing) + 1)
    const nz = Math.max(1, Math.floor(spanZ / spacing) + 1)
    for (let i = 0; i < nx; i++) {
      for (let k = 0; k < nz; k++) {
        const lx = nx > 1 ? -spanX / 2 + (spanX * i) / (nx - 1) : 0
        const lz = nz > 1 ? -spanZ / 2 + (spanZ * k) / (nz - 1) : 0
        // Local to world (Three.js rotateY): x = lx cos + lz sin, z = -lx sin + lz cos
        const x = f.cx + lx * f.cos + lz * f.sin
        const z = f.cz - lx * f.sin + lz * f.cos
        if (x < input.bounds.minX + 0.5 || x > input.bounds.maxX - 0.5 || z < input.bounds.minZ + 0.5 || z > input.bounds.maxZ - 0.5) continue
        // The surface we stand on must be the top-most support here (not buried under another slab).
        if (geo.supportAt(x, z, y) !== y) continue
        if (geo.covered(x, y, z) || !geo.fits(x, y, z)) continue
        const p: Vec3 = [x, y, z]
        if (near(p, spacing * 0.55)) continue
        pts.push({ pos: p })
      }
    }
  }

  const nodes: NavNode[] = pts.map((p, i) => ({ id: i, pos: p.pos, neighbors: [], tag: p.tag ?? (p.pos[1] > 2.5 ? 'upper' : undefined) }))
  const link = (i: number, j: number) => {
    if (i === j) return
    if (!nodes[i].neighbors.includes(j)) nodes[i].neighbors.push(j)
  }
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i].pos
      const b = nodes[j].pos
      const d = Math.hypot(a[0] - b[0], a[2] - b[2])
      if (d > maxLink || d < 0.3) continue
      if (!geo.walkable(a, b)) continue
      link(i, j)
      link(j, i)
    }
  }
  const find = (p: Vec3) => {
    let best = 0
    let bd = Infinity
    for (const n of nodes) {
      const d = Math.hypot(n.pos[0] - p[0], (n.pos[1] - p[1]) * 3, n.pos[2] - p[2])
      if (d < bd) {
        bd = d
        best = n.id
      }
    }
    return best
  }
  for (const l of input.links) {
    const a = find(l.a)
    const b = find(l.b)
    if (l.jump) {
      // Standing on a pad launches you: its only way out is the jump itself.
      nodes[a].neighbors = [b]
      nodes[a].jumpPadTo = b
    } else {
      link(a, b)
      link(b, a)
    }
  }
  return pruneToMainComponent(nodes)
}

/** Drops nodes nobody can reach (crate tops, container roofs) and renumbers the rest. */
function pruneToMainComponent(nodes: NavNode[]): NavNode[] {
  const undirected = nodes.map(() => [] as number[])
  for (const n of nodes) {
    for (const nb of n.neighbors) {
      undirected[n.id].push(nb)
      undirected[nb].push(n.id)
    }
  }
  const comp = new Array<number>(nodes.length).fill(-1)
  const sizes: number[] = []
  for (const n of nodes) {
    if (comp[n.id] >= 0) continue
    const c = sizes.length
    sizes.push(0)
    const stack = [n.id]
    comp[n.id] = c
    while (stack.length) {
      const k = stack.pop()!
      sizes[c]++
      for (const nb of undirected[k]) {
        if (comp[nb] < 0) {
          comp[nb] = c
          stack.push(nb)
        }
      }
    }
  }
  let main = 0
  for (let c = 1; c < sizes.length; c++) if (sizes[c] > sizes[main]) main = c
  const remap = new Map<number, number>()
  const kept = nodes.filter((n) => comp[n.id] === main)
  kept.forEach((n, i) => remap.set(n.id, i))
  return kept.map((n) => ({
    id: remap.get(n.id)!,
    pos: n.pos,
    neighbors: n.neighbors.filter((nb) => remap.has(nb)).map((nb) => remap.get(nb)!),
    jumpPadTo: n.jumpPadTo !== undefined && remap.has(n.jumpPadTo) ? remap.get(n.jumpPadTo) : undefined,
    tag: n.tag,
  }))
}

/** Cover spots around waist-high blocks and at the corners of tall ones. */
export function generateCoverSpots(geo: ArenaGeometry, blocks: ArenaBlock[]): CoverSpot[] {
  const out: CoverSpot[] = []
  const add = (pos: Vec3, normal: Vec3, kind: 'low' | 'corner', peek?: Vec3) => {
    if (out.some((c) => Math.hypot(c.pos[0] - pos[0], c.pos[2] - pos[2]) < 1.3 && Math.abs(c.pos[1] - pos[1]) < 1)) return
    out.push({ pos, normal, kind, peek })
  }
  for (const b of blocks) {
    if (b.collidable === false) continue
    if (Math.abs(b.rx ?? 0) > 0.01 || Math.abs(b.rz ?? 0) > 0.01) continue
    const box = toBox(b)
    const floorY = geo.supportAt(b.x, b.z, box.bottom)
    if (floorY === null || Math.abs(floorY - box.bottom) > 0.2) continue
    const h = box.top - floorY
    const low = h >= 0.75 && h <= 1.45
    const tall = h >= 1.9
    if (!low && !tall) continue
    const ry = b.ry ?? 0
    const c = Math.cos(ry)
    const s = Math.sin(ry)
    // Local axes in world space (Three.js rotateY): x' = (cos, 0, -sin), z' = (sin, 0, cos)
    const ax: Vec3 = [c, 0, -s]
    const az: Vec3 = [s, 0, c]
    const faces: Array<{ n: Vec3; t: Vec3; half: number; off: number }> = [
      { n: ax, t: az, half: box.hd, off: box.hw },
      { n: [-ax[0], 0, -ax[2]], t: az, half: box.hd, off: box.hw },
      { n: az, t: ax, half: box.hw, off: box.hd },
      { n: [-az[0], 0, -az[2]], t: ax, half: box.hw, off: box.hd },
    ]
    for (const f of faces) {
      const base: Vec3 = [b.x + f.n[0] * (f.off + 0.62), floorY, b.z + f.n[2] * (f.off + 0.62)]
      if (low) {
        const count = Math.max(1, Math.floor((f.half * 2) / 1.7))
        for (let i = 0; i < count; i++) {
          const t = count === 1 ? 0 : -f.half + 0.6 + ((f.half * 2 - 1.2) * i) / (count - 1)
          const p: Vec3 = [base[0] + f.t[0] * t, floorY, base[2] + f.t[2] * t]
          if (!geo.fits(p[0], p[1], p[2], 0.38)) continue
          if (geo.supportAt(p[0], p[2], floorY, 0.1) === null) continue
          add(p, f.n, 'low')
        }
      } else if (f.half >= 0.6) {
        for (const sign of [-1, 1]) {
          const t = sign * (f.half - 0.45)
          const p: Vec3 = [base[0] + f.t[0] * t, floorY, base[2] + f.t[2] * t]
          const peek: Vec3 = [p[0] + f.t[0] * sign * 1.15, floorY, p[2] + f.t[2] * sign * 1.15]
          if (!geo.fits(p[0], p[1], p[2], 0.38) || !geo.fits(peek[0], peek[1], peek[2], 0.38)) continue
          if (geo.supportAt(p[0], p[2], floorY, 0.1) === null || geo.supportAt(peek[0], peek[2], floorY, 0.1) === null) continue
          add(p, f.n, 'corner', peek)
        }
      }
    }
  }
  return out
}
