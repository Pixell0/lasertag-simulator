import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { ArenaMapDef, BlockMaterial } from '../game/maps'
import { eulerYXZToQuat } from '../game/physics'
import type { AegisBarrier, MatchSnapshot, PickupKind, Team } from '../game/types'
import { createPickupLabelTexture, createSectorSignTexture, type ArenaTextures } from './textures'

const TEAM_HEX: Record<Team, number> = {
  cyan: 0x00f5ff,
  magenta: 0xff2846,
}

const PICKUP_COLOR: Record<PickupKind, number> = {
  armor: 0x38a8ff,
  overshield: 0xffe600,
  medcell: 0x6dff3b,
  overdrive: 0xff2bd6,
  ammo: 0x00f5ff,
  weapon: 0xff5a6e,
}

interface PickupVisual {
  root: THREE.Group
  holo: THREE.Group
  ring: THREE.Mesh
  label: THREE.Sprite
}

/**
 * Renders the static illuminated arena (merged by material for minimal draw calls),
 * angled Chrome Mirror Walls, Sniper Towers, cheap additive spotlight fog cones,
 * pulsing jump pads, spinning 3D Map Pickups, rotating Reactor shields, Aegis barriers,
 * CTF Holo-Core flags, and KOTH/Domination zones.
 */
export class ArenaRenderer {
  readonly group = new THREE.Group()
  private disposables: Array<{ dispose(): void }> = []
  private rotatingShieldMeshes: THREE.Mesh[] = []
  private jumpPadRings: THREE.Mesh[] = []
  private pickupVisuals = new Map<string, PickupVisual>()
  private flagMeshes: Record<Team, { root: THREE.Group; crystal: THREE.Mesh; beacon: THREE.Mesh }>
  private kothGroup: THREE.Group
  private kothRing: THREE.Mesh
  private kothFill: THREE.Mesh
  private storyGroup: THREE.Group
  private storyRing: THREE.Mesh
  private storyFill: THREE.Mesh
  private storyBeam: THREE.Mesh
  private storyDiamond: THREE.Mesh
  private domVisuals = new Map<string, { root: THREE.Group; ring: THREE.Mesh; beam: THREE.Mesh }>()
  private barrierMeshes = new Map<number, THREE.Group>()
  private hazardMeshes: Array<{ beam: THREE.Mesh; core: THREE.Mesh; hub: THREE.Mesh }> = []
  private markerPool: Array<{ root: THREE.Group; ring: THREE.Mesh; fill: THREE.Mesh; gem: THREE.Mesh }> = []
  private payload: { root: THREE.Group; body: THREE.Mesh; halo: THREE.Mesh; ring: THREE.Mesh } | null = null

  constructor(
    readonly map: ArenaMapDef,
    private textures: ArenaTextures,
  ) {
    this.buildStaticGeometry()
    this.buildMirrors()
    this.buildSpotlights()
    this.buildJumpPads()
    this.buildPickups()
    this.buildSectorSigns()
    this.buildRotatingShields()
    this.buildHazards()

    this.flagMeshes = {
      cyan: this.makeFlagMesh('cyan'),
      magenta: this.makeFlagMesh('magenta'),
    }
    this.group.add(this.flagMeshes.cyan.root, this.flagMeshes.magenta.root)

    this.kothGroup = new THREE.Group()
    this.kothRing = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 0.3, 36, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffe600,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    )
    this.kothRing.position.y = 0.22
    this.kothFill = new THREE.Mesh(
      new THREE.CircleGeometry(1, 36),
      new THREE.MeshBasicMaterial({
        color: 0xffe600,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    )
    this.kothFill.rotation.x = -Math.PI / 2
    this.kothFill.position.y = 0.04
    this.kothGroup.add(this.kothRing, this.kothFill)
    this.kothGroup.visible = false
    this.group.add(this.kothGroup)

    // Reusable 3D holographic Halo-style Story Mission Waypoint & Capture Ring (0 per-frame allocs!)
    this.storyGroup = new THREE.Group()
    const sRingGeo = new THREE.RingGeometry(0.88, 1.0, 40)
    sRingGeo.rotateX(-Math.PI / 2)
    const sRingMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.storyRing = new THREE.Mesh(sRingGeo, sRingMat)
    this.storyRing.position.y = 0.08

    const sFillGeo = new THREE.CircleGeometry(0.92, 40)
    sFillGeo.rotateX(-Math.PI / 2)
    const sFillMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.storyFill = new THREE.Mesh(sFillGeo, sFillMat)
    this.storyFill.position.y = 0.05

    const sBeamGeo = new THREE.CylinderGeometry(0.18, 0.42, 11.5, 18, 1, true)
    const sBeamMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.storyBeam = new THREE.Mesh(sBeamGeo, sBeamMat)
    this.storyBeam.position.y = 5.75

    const sDiamondGeo = new THREE.OctahedronGeometry(0.55, 0)
    const sDiamondMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.storyDiamond = new THREE.Mesh(sDiamondGeo, sDiamondMat)
    this.storyDiamond.position.y = 2.8

    this.disposables.push(sRingGeo, sRingMat, sFillGeo, sFillMat, sBeamGeo, sBeamMat, sDiamondGeo, sDiamondMat)
    this.storyGroup.add(this.storyRing, this.storyFill, this.storyBeam, this.storyDiamond)
    this.storyGroup.visible = false
    this.group.add(this.storyGroup)

    for (const z of map.domZones) {
      const root = new THREE.Group()
      root.position.set(z.pos[0], z.pos[1], z.pos[2])
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(z.radius - 0.38, z.radius, 36),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.8,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.y = 0.05
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(z.radius * 0.96, z.radius * 0.96, 2.5, 28, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      )
      beam.position.y = 1.25
      root.add(ring, beam)
      root.visible = false
      this.group.add(root)
      this.domVisuals.set(z.id, { root, ring, beam })
    }
  }

  private buildStaticGeometry(): void {
    const buckets = new Map<BlockMaterial, THREE.BufferGeometry[]>()
    const q = new THREE.Quaternion()
    const m = new THREE.Matrix4()
    const pos = new THREE.Vector3()
    const scl = new THREE.Vector3(1, 1, 1)

    for (const b of this.map.blocks) {
      if (b.material === 'invisible') continue
      const g = new THREE.BoxGeometry(b.w, b.h, b.d)
      const uv = g.getAttribute('uv')
      const norm = g.getAttribute('normal')
      for (let i = 0; i < uv.count; i++) {
        const nx = Math.abs(norm.getX(i))
        const ny = Math.abs(norm.getY(i))
        const uScale = nx > 0.5 ? b.d : b.w
        const vScale = ny > 0.5 ? b.d : b.h
        const tile = b.material === 'floor' ? 4.5 : b.material === 'sniper_deck' ? 3.0 : b.material === 'crate' ? 1.4 : b.material === 'concrete' ? 5 : 3.6
        uv.setXY(i, (uv.getX(i) * uScale) / tile, (uv.getY(i) * vScale) / tile)
      }
      const rq = eulerYXZToQuat(b.rx ?? 0, b.ry ?? 0, b.rz ?? 0)
      q.set(rq.x, rq.y, rq.z, rq.w)
      pos.set(b.x, b.y, b.z)
      m.compose(pos, q, scl)
      g.applyMatrix4(m)

      let list = buckets.get(b.material)
      if (!list) {
        list = []
        buckets.set(b.material, list)
      }
      list.push(g)
    }

    const materials: Record<BlockMaterial, THREE.Material> = {
      floor: new THREE.MeshStandardMaterial({
        map: this.textures.floor,
        roughness: 0.34,
        metalness: 0.25,
      }),
      wall: new THREE.MeshStandardMaterial({
        map: this.textures.wall,
        roughness: 0.54,
        metalness: 0.25,
      }),
      pillar: new THREE.MeshStandardMaterial({
        map: this.textures.pillar,
        roughness: 0.45,
        metalness: 0.35,
      }),
      bridge: new THREE.MeshStandardMaterial({
        map: this.textures.bridge,
        roughness: 0.4,
        metalness: 0.45,
      }),
      ramp: new THREE.MeshStandardMaterial({
        map: this.textures.ramp,
        roughness: 0.42,
        metalness: 0.4,
      }),
      sniper_deck: new THREE.MeshStandardMaterial({
        map: this.textures.sniperDeck,
        roughness: 0.38,
        metalness: 0.48,
      }),
      glass: new THREE.MeshStandardMaterial({
        color: 0x56d8ff,
        emissive: 0x16527a,
        emissiveIntensity: 0.5,
        transparent: true,
        opacity: 0.32,
        roughness: 0.14,
        metalness: 0.12,
      }),
      trim_cyan: new THREE.MeshBasicMaterial({ color: 0x00f5ff }),
      trim_magenta: new THREE.MeshBasicMaterial({ color: 0xff2846 }),
      trim_gold: new THREE.MeshBasicMaterial({ color: 0xffe600 }),
      trim_lime: new THREE.MeshBasicMaterial({ color: 0x6dff3b }),
      ceiling: new THREE.MeshStandardMaterial({ color: 0x1c2745, roughness: 0.65, metalness: 0.4 }),
      concrete: new THREE.MeshStandardMaterial({ map: this.textures.concrete, color: 0x8c919c, roughness: 0.86, metalness: 0.05 }),
      crate: new THREE.MeshStandardMaterial({ map: this.textures.crate, color: 0xd08a3c, roughness: 0.7, metalness: 0.05 }),
      container: new THREE.MeshStandardMaterial({ map: this.textures.container, color: 0xb8442e, roughness: 0.55, metalness: 0.35 }),
      container_alt: new THREE.MeshStandardMaterial({ map: this.textures.container, color: 0x2f7d8a, roughness: 0.55, metalness: 0.35 }),
      grate: new THREE.MeshStandardMaterial({ map: this.textures.grate, roughness: 0.4, metalness: 0.6 }),
      neon_wall: new THREE.MeshStandardMaterial({
        map: this.textures.wall,
        color: 0x9a7cff,
        emissive: 0x2a0f4a,
        emissiveIntensity: 0.6,
        roughness: 0.45,
        metalness: 0.3,
      }),
      seat: new THREE.MeshStandardMaterial({ map: this.textures.container, color: 0x3a5bd0, roughness: 0.6, metalness: 0.2 }),
      invisible: new THREE.MeshBasicMaterial({ visible: false }),
    }

    for (const mat of Object.values(materials)) this.disposables.push(mat)

    for (const [matKey, geoms] of buckets) {
      if (!geoms.length) continue
      const merged = mergeGeometries(geoms, false)
      for (const g of geoms) g.dispose()
      if (!merged) continue
      const mesh = new THREE.Mesh(merged, materials[matKey])
      const casts =
        matKey === 'wall' ||
        matKey === 'pillar' ||
        matKey === 'bridge' ||
        matKey === 'sniper_deck' ||
        matKey === 'container' ||
        matKey === 'container_alt' ||
        matKey === 'crate' ||
        matKey === 'grate'
      mesh.castShadow = casts
      mesh.receiveShadow =
        matKey === 'floor' ||
        matKey === 'bridge' ||
        matKey === 'ramp' ||
        matKey === 'wall' ||
        matKey === 'sniper_deck' ||
        matKey === 'concrete' ||
        matKey === 'grate' ||
        matKey === 'seat'
      this.group.add(mesh)
      this.disposables.push(merged)
    }
  }

  private buildMirrors(): void {
    const faceMat = new THREE.MeshStandardMaterial({
      map: this.textures.mirror,
      emissive: 0x2a6c8c,
      emissiveIntensity: 0.65,
      roughness: 0.06,
      metalness: 0.92,
    })
    const frameMat = new THREE.MeshBasicMaterial({ color: 0xffe600 })
    const backMat = new THREE.MeshStandardMaterial({ color: 0x202d4c, roughness: 0.55, metalness: 0.45 })
    this.disposables.push(faceMat, frameMat, backMat)

    for (const mir of this.map.mirrors) {
      const root = new THREE.Group()
      root.position.set(mir.x, mir.y, mir.z)
      root.rotation.y = mir.yaw

      const panelGeo = new THREE.BoxGeometry(mir.w, mir.h, mir.thickness)
      const panel = new THREE.Mesh(panelGeo, [backMat, backMat, frameMat, frameMat, faceMat, faceMat])
      root.add(panel)

      const barTop = new THREE.Mesh(new THREE.BoxGeometry(mir.w + 0.18, 0.14, mir.thickness + 0.14), frameMat)
      barTop.position.y = mir.h / 2 + 0.04
      const barBot = barTop.clone()
      barBot.position.y = -mir.h / 2 - 0.04
      const barL = new THREE.Mesh(new THREE.BoxGeometry(0.14, mir.h + 0.18, mir.thickness + 0.14), frameMat)
      barL.position.x = -mir.w / 2 - 0.04
      const barR = barL.clone()
      barR.position.x = mir.w / 2 + 0.04
      root.add(barTop, barBot, barL, barR)

      this.group.add(root)
      this.disposables.push(panelGeo)
    }
  }

  private buildSpotlights(): void {
    // Open-air rooftop has twilight skybox — no floating ceiling fixtures in mid-air!
    if (this.map.id === 'skyline-deck' || this.map.outdoor) return
    // Clean illuminated ceiling fixture lamps only (zero hazy/ghostly floating fog cones!)
    for (const sp of this.map.spotlights) {
      const lampGeo = new THREE.CylinderGeometry(0.75, 0.88, 0.2, 12)
      const lampMat = new THREE.MeshBasicMaterial({ color: sp.color })
      const lamp = new THREE.Mesh(lampGeo, lampMat)
      lamp.position.set(sp.pos[0], sp.pos[1], sp.pos[2])
      this.group.add(lamp)
      this.disposables.push(lampGeo, lampMat)
    }
  }

  private buildJumpPads(): void {
    const padMat = new THREE.MeshBasicMaterial({ map: this.textures.jumpPad })
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x6dff3b,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.disposables.push(padMat, ringMat)

    for (const jp of this.map.jumpPads) {
      const discGeo = new THREE.CylinderGeometry(jp.radius, jp.radius * 1.08, 0.16, 24)
      const disc = new THREE.Mesh(discGeo, padMat)
      disc.position.set(jp.x, jp.y + 0.05, jp.z)
      this.group.add(disc)

      const ringGeo = new THREE.TorusGeometry(jp.radius * 0.84, 0.07, 8, 24)
      const ring = new THREE.Mesh(ringGeo, ringMat)
      ring.rotation.x = Math.PI / 2
      ring.position.set(jp.x, jp.y + 0.25, jp.z)
      ring.userData.baseY = jp.y + 0.2
      this.group.add(ring)
      this.jumpPadRings.push(ring)
      this.disposables.push(discGeo, ringGeo)
    }
  }

  /** Builds glowing 3D map pickup pedestals for armor, overshields, medcells, overdrive, ammo & power weapons! */
  private buildPickups(): void {
    const baseGeo = new THREE.CylinderGeometry(0.95, 1.08, 0.12, 6)
    const ringGeo = new THREE.RingGeometry(0.72, 0.92, 6)
    this.disposables.push(baseGeo, ringGeo)

    for (const pk of this.map.pickups) {
      const color = PICKUP_COLOR[pk.kind]
      const root = new THREE.Group()
      root.position.set(pk.pos[0], pk.pos[1], pk.pos[2])

      const pad = new THREE.Mesh(
        baseGeo,
        new THREE.MeshStandardMaterial({ color: 0x1b2642, roughness: 0.4, metalness: 0.6 }),
      )
      pad.position.y = 0.06
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.y = 0.13
      root.add(pad, ring)

      // Distinct 3D spinning hologram icon per pickup type
      const holo = new THREE.Group()
      holo.position.y = 1.05
      const glowMat = new THREE.MeshBasicMaterial({ color })
      const wireMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        wireframe: true,
        transparent: true,
        opacity: 0.45,
      })
      if (pk.kind === 'armor' || pk.kind === 'overshield') {
        const prism = new THREE.Mesh(new THREE.OctahedronGeometry(pk.kind === 'overshield' ? 0.46 : 0.36, 0), glowMat)
        prism.scale.set(1.0, 1.25, 0.55)
        const halo = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.04, 6, 18), wireMat)
        holo.add(prism, halo)
      } else if (pk.kind === 'medcell') {
        const barH = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.2, 0.18), glowMat)
        const barV = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.18), glowMat)
        holo.add(barH, barV)
      } else if (pk.kind === 'overdrive') {
        const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 0), glowMat)
        const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(0.48, 0), wireMat)
        holo.add(core, shell)
      } else if (pk.kind === 'ammo') {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.34, 0.38), glowMat)
        const trim = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.1, 0.42), wireMat)
        holo.add(box, trim)
      } else {
        // Floating 3D Power Blaster silhouette!
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.92), glowMat)
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.72), wireMat)
        rail.position.y = 0.12
        holo.add(body, rail)
      }
      root.add(holo)

      const labelTex = createPickupLabelTexture(pk.label, color)
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, transparent: true }))
      label.position.set(0, 1.85, 0)
      label.scale.set(1.9, 0.36, 1)
      root.add(label)

      this.group.add(root)
      this.pickupVisuals.set(pk.id, { root, holo, ring, label })
      this.disposables.push(labelTex)
    }
  }

  private buildSectorSigns(): void {
    for (const sec of this.map.sectors) {
      const tex = createSectorSignTexture(sec.label, sec.color)
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true })
      const geo = new THREE.PlaneGeometry(8.8, 1.92)
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.set(sec.pos[0], sec.pos[1], sec.pos[2])
      mesh.rotation.y = sec.yaw
      this.group.add(mesh)
      this.disposables.push(tex, mat, geo)
    }
  }

  private buildRotatingShields(): void {
    const def = this.map.rotatingShields
    if (!def) return
    const geo = new THREE.BoxGeometry(def.w, def.h, def.d)
    const mat = new THREE.MeshStandardMaterial({
      color: 0x2c3960,
      emissive: 0xff2bd6,
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.65,
    })
    const stripGeo = new THREE.BoxGeometry(def.w + 0.06, 0.14, def.d + 0.06)
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xffe600 })
    this.disposables.push(geo, mat, stripGeo, stripMat)

    for (let i = 0; i < def.count; i++) {
      const mesh = new THREE.Mesh(geo, mat)
      const strip = new THREE.Mesh(stripGeo, stripMat)
      strip.position.y = def.h / 2 - 0.15
      mesh.add(strip)
      this.group.add(mesh)
      this.rotatingShieldMeshes.push(mesh)
    }
  }

  /** Sweeping laser arms (reactor floor, apex last stand). */
  private buildHazards(): void {
    const defs = this.map.hazards
    if (!defs) return
    for (const h of defs) {
      const beamGeo = new THREE.BoxGeometry(h.length, 0.07, 0.07)
      beamGeo.translate(h.innerRadius + h.length / 2, 0, 0)
      const glowGeo = new THREE.BoxGeometry(h.length, 0.26, 0.26)
      glowGeo.translate(h.innerRadius + h.length / 2, 0, 0)
      const beamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
      const glowMat = new THREE.MeshBasicMaterial({
        color: 0xff2846,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const beam = new THREE.Mesh(beamGeo, beamMat)
      const core = new THREE.Mesh(glowGeo, glowMat)
      const hubGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.3, 12)
      const hub = new THREE.Mesh(hubGeo, glowMat)
      const root = new THREE.Group()
      root.position.set(h.center[0], h.center[1] + h.y, h.center[2])
      hub.position.x = h.innerRadius
      root.add(beam, core, hub)
      this.group.add(root)
      beam.userData.root = root
      this.hazardMeshes.push({ beam, core, hub })
      this.disposables.push(beamGeo, glowGeo, beamMat, glowMat, hubGeo)
    }
  }

  private ensureMarkers(n: number): void {
    while (this.markerPool.length < n) {
      const root = new THREE.Group()
      const ringGeo = new THREE.RingGeometry(0.9, 1.0, 40)
      ringGeo.rotateX(-Math.PI / 2)
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      const fillGeo = new THREE.CircleGeometry(0.9, 40)
      fillGeo.rotateX(-Math.PI / 2)
      const fillMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.16, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      const gemGeo = new THREE.OctahedronGeometry(0.32, 0)
      const gemMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
      const ring = new THREE.Mesh(ringGeo, ringMat)
      ring.position.y = 0.08
      const fill = new THREE.Mesh(fillGeo, fillMat)
      fill.position.y = 0.06
      const gem = new THREE.Mesh(gemGeo, gemMat)
      root.add(ring, fill, gem)
      root.visible = false
      this.group.add(root)
      this.markerPool.push({ root, ring, fill, gem })
      this.disposables.push(ringGeo, ringMat, fillGeo, fillMat, gemGeo, gemMat)
    }
  }

  /** The escort payload: a hovering courier drone or a trophy cart. */
  private ensurePayload(): NonNullable<ArenaRenderer['payload']> {
    if (this.payload) return this.payload
    const root = new THREE.Group()
    const bodyGeo = new THREE.BoxGeometry(1.3, 0.55, 1.7)
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3a4a6e, emissive: 0x1a2a4a, emissiveIntensity: 0.8, roughness: 0.35, metalness: 0.5 })
    const body = new THREE.Mesh(bodyGeo, bodyMat)
    body.position.y = 0.45
    const haloGeo = new THREE.TorusGeometry(1.15, 0.09, 8, 32)
    haloGeo.rotateX(Math.PI / 2)
    const haloMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, toneMapped: false })
    const halo = new THREE.Mesh(haloGeo, haloMat)
    halo.position.y = 0.78
    const coreGeo = new THREE.OctahedronGeometry(0.4, 0)
    const core = new THREE.Mesh(coreGeo, haloMat)
    core.position.y = 1.25
    // A light column down to the floor so you can see where it is from anywhere.
    const columnGeo = new THREE.CylinderGeometry(0.12, 0.3, 14, 10, 1, true)
    columnGeo.translate(0, -6.6, 0)
    const columnMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.22, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    const column = new THREE.Mesh(columnGeo, columnMat)
    column.scale.y = 1
    const ringGeo = new THREE.RingGeometry(0.94, 1.0, 48)
    ringGeo.rotateX(-Math.PI / 2)
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    const ring = new THREE.Mesh(ringGeo, ringMat)
    root.add(body, halo, core, ring, column)
    this.group.add(root)
    this.disposables.push(bodyGeo, bodyMat, haloGeo, haloMat, coreGeo, ringGeo, ringMat, columnGeo, columnMat)
    this.payload = { root, body, halo, ring }
    return this.payload
  }

  private makeFlagMesh(team: Team): { root: THREE.Group; crystal: THREE.Mesh; beacon: THREE.Mesh } {
    const color = TEAM_HEX[team]
    const root = new THREE.Group()
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), new THREE.MeshBasicMaterial({ color }))
    crystal.position.y = 1.55
    const wire = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.7, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.6 }),
    )
    crystal.add(wire)
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.4, 6.2, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    )
    beacon.position.y = 3.1
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.05, 0.14, 18),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5 }),
    )
    base.position.y = 0.07
    root.add(crystal, beacon, base)
    root.visible = false
    return { root, crystal, beacon }
  }

  update(snap: MatchSnapshot, time: number, cameraPos?: THREE.Vector3): void {
    for (let i = 0; i < this.jumpPadRings.length; i++) {
      const ring = this.jumpPadRings[i]
      const phase = (time * 1.45 + i * 0.5) % 1
      ring.position.y = (ring.userData.baseY as number) + phase * 1.75
      ring.scale.setScalar(0.82 + phase * 0.35)
      ;(ring.material as THREE.MeshBasicMaterial).opacity = (1 - phase) * 0.78
    }

    // Animate & toggle Map Pickups
    for (const pk of snap.pickups) {
      const vis = this.pickupVisuals.get(pk.id)
      if (!vis) continue
      vis.holo.visible = pk.active
      vis.label.visible = pk.active
      ;(vis.ring.material as THREE.MeshBasicMaterial).opacity = pk.active ? 0.9 : 0.22
      if (pk.active) {
        vis.holo.rotation.y = time * 2.1
        vis.holo.position.y = 1.0 + Math.sin(time * 3.4 + pk.x) * 0.16
      }
    }

    if (this.map.rotatingShields && this.rotatingShieldMeshes.length > 0) {
      const def = this.map.rotatingShields
      for (let i = 0; i < this.rotatingShieldMeshes.length; i++) {
        const mesh = this.rotatingShieldMeshes[i]
        const angle = snap.shieldAngle + (i / def.count) * Math.PI * 2
        mesh.position.set(Math.cos(angle) * def.radius, def.y, Math.sin(angle) * def.radius)
        mesh.rotation.y = -angle + Math.PI / 2
      }
    }

    const inStory = Boolean(snap.story)
    const showFlags = !inStory && snap.mode === 'ctf'
    for (const team of ['cyan', 'magenta'] as const) {
      const f = snap.flags[team]
      const vis = this.flagMeshes[team]
      vis.root.visible = showFlags
      if (showFlags) {
        vis.root.position.set(f.x, f.y, f.z)
        vis.crystal.rotation.y = time * 2.4
        vis.crystal.position.y = (f.status === 'carried' ? 0.95 : 1.55) + Math.sin(time * 4) * 0.16
        vis.beacon.visible = f.status !== 'carried'
      }
    }

    if (!inStory && snap.mode === 'koth') {
      this.kothGroup.visible = true
      this.kothGroup.position.set(snap.koth.x, snap.koth.y, snap.koth.z)
      this.kothGroup.scale.set(snap.koth.radius, 1, snap.koth.radius)
      const col = snap.koth.contested
        ? 0xff5a36
        : snap.koth.controller === 'cyan'
          ? 0x00f5ff
          : snap.koth.controller === 'magenta'
            ? 0xff2bd6
            : 0xffe600
      ;(this.kothRing.material as THREE.MeshBasicMaterial).color.setHex(col)
      ;(this.kothFill.material as THREE.MeshBasicMaterial).color.setHex(col)
      this.kothRing.position.y = 0.25 + Math.sin(time * 3.5) * 0.12
    } else {
      this.kothGroup.visible = false
    }

    const showDom = !inStory && snap.mode === 'dom'
    for (const z of snap.domZones) {
      const vis = this.domVisuals.get(z.id)
      if (!vis) continue
      vis.root.visible = showDom
      if (!showDom) continue
      const col = z.contested
        ? 0xffe600
        : z.owner === 'cyan'
          ? 0x00f5ff
          : z.owner === 'magenta'
            ? 0xff2bd6
            : 0xc2d4f5
      ;(vis.ring.material as THREE.MeshBasicMaterial).color.setHex(col)
      ;(vis.beam.material as THREE.MeshBasicMaterial).color.setHex(col)
      ;(vis.beam.material as THREE.MeshBasicMaterial).opacity = z.owner ? 0.2 : 0.1
    }

    // Sweeping lasers.
    for (let i = 0; i < this.hazardMeshes.length; i++) {
      const hm = this.hazardMeshes[i]
      const hs = snap.hazards?.[i]
      const root = hm.beam.userData.root as THREE.Group
      root.visible = Boolean(hs)
      if (!hs) continue
      root.rotation.y = -hs.angle
      hm.beam.visible = hs.on
      ;(hm.core.material as THREE.MeshBasicMaterial).opacity = hs.on ? 0.35 + 0.2 * Math.sin(time * 18 + i) : 0.06
    }

    const st = snap.story
    // Secondary markers: capture points, guards.
    const markers = st && st.outcome === 'playing' ? (st.markers ?? []) : []
    this.ensureMarkers(markers.length)
    for (let i = 0; i < this.markerPool.length; i++) {
      const mk = this.markerPool[i]
      const m = markers[i]
      mk.root.visible = Boolean(m)
      if (!m) continue
      const isGuard = m.radius < 2
      mk.root.position.set(m.pos[0], m.pos[1], m.pos[2])
      const hex = isGuard ? 0xff3b6b : m.state === 'done' ? 0x22d3ee : m.state === 'active' ? 0xfbbf24 : 0xe2e8f0
      ;(mk.ring.material as THREE.MeshBasicMaterial).color.setHex(hex)
      ;(mk.fill.material as THREE.MeshBasicMaterial).color.setHex(hex)
      ;(mk.gem.material as THREE.MeshBasicMaterial).color.setHex(hex)
      mk.ring.visible = !isGuard
      mk.fill.visible = !isGuard
      mk.ring.scale.set(m.radius, 1, m.radius)
      mk.fill.scale.set(m.radius, 1, m.radius)
      ;(mk.fill.material as THREE.MeshBasicMaterial).opacity = m.state === 'done' ? 0.2 : 0.08 + m.progress * 0.3
      mk.gem.position.y = (isGuard ? 2.6 : 2.2) + Math.sin(time * 3 + i) * 0.15
      mk.gem.rotation.y = time * 2
    }

    // Escort payload.
    const es = st && st.outcome === 'playing' ? st.escort : null
    if (es) {
      const pl = this.ensurePayload()
      pl.root.visible = true
      pl.root.position.set(es.pos[0], es.pos[1] + (es.pos[1] > 1 ? Math.sin(time * 2.4) * 0.12 : 0), es.pos[2])
      const hex = es.contested ? 0xff3b6b : es.moving ? 0xfbbf24 : 0xe2e8f0
      ;(pl.halo.material as THREE.MeshBasicMaterial).color.setHex(hex)
      ;(pl.ring.material as THREE.MeshBasicMaterial).color.setHex(hex)
      pl.halo.rotation.y = time * (es.moving ? 4 : 1)
      pl.ring.scale.setScalar(st?.waypointRadius ?? 6)
      pl.ring.position.y = -(es.pos[1] - (st?.waypoint?.[1] ?? es.pos[1])) + 0.08
    } else if (this.payload) {
      this.payload.root.visible = false
    }

    // Story Campaign 3D Holographic Waypoint Beacon & Capture Ring
    if (st && st.waypoint && st.outcome === 'playing') {
      this.storyGroup.visible = true
      this.storyGroup.position.set(st.waypoint[0], st.waypoint[1], st.waypoint[2])
      const hex = st.waypointColor === 'gold' ? 0xfbbf24 : st.waypointColor === 'crimson' ? 0xff3b6b : 0x22d3ee
      // Capture points draw their own rings; the escort payload carries its own.
      const isZone = (st.stageKind === 'hold' || st.stageKind === 'reach' || st.stageKind === 'extract' || st.stageKind === 'survive') && !st.markers
      const ringRadius = isZone ? Math.max(2.6, st.waypointRadius) : 1.7
      const pulse = 1 + Math.sin(time * 3.8) * 0.04
      this.storyRing.scale.set(ringRadius * pulse, ringRadius * pulse, 1)
      this.storyFill.scale.set(ringRadius, ringRadius, 1)
      this.storyRing.visible = isZone
      this.storyFill.visible = isZone
      this.storyBeam.visible = isZone
      ;(this.storyRing.material as THREE.MeshBasicMaterial).color.setHex(hex)
      ;(this.storyFill.material as THREE.MeshBasicMaterial).color.setHex(hex)
      ;(this.storyFill.material as THREE.MeshBasicMaterial).opacity =
        st.stageKind === 'hold' ? 0.14 + st.progress * 0.26 : 0.15
      ;(this.storyBeam.material as THREE.MeshBasicMaterial).color.setHex(hex)
      ;(this.storyBeam.material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.08 * Math.sin(time * 4.2)
      ;(this.storyDiamond.material as THREE.MeshBasicMaterial).color.setHex(hex)
      this.storyDiamond.position.y = (isZone ? 2.8 : 3.2) + Math.sin(time * 3.4) * 0.28
      this.storyDiamond.rotation.y = time * 2.2
      // On a hostile or boss up close, the floating diamond just hides them: the HUD label is enough.
      const camDist = cameraPos ? cameraPos.distanceTo(this.storyGroup.position) : 99
      this.storyDiamond.visible = isZone || camDist > 16
    } else {
      this.storyGroup.visible = false
    }

    this.syncBarriers(snap.barriers)
  }

  private syncBarriers(barriers: AegisBarrier[]): void {
    const alive = new Set<number>()
    for (const b of barriers) {
      alive.add(b.id)
      let g = this.barrierMeshes.get(b.id)
      if (!g) {
        g = new THREE.Group()
        const color = TEAM_HEX[b.team]
        const pane = new THREE.Mesh(
          new THREE.BoxGeometry(b.width, b.height, 0.1),
          new THREE.MeshBasicMaterial({
            color,
            map: this.textures.shield,
            transparent: true,
            opacity: 0.36,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        )
        pane.position.y = b.height / 2
        const frame = new THREE.Mesh(new THREE.BoxGeometry(b.width + 0.08, 0.12, 0.16), new THREE.MeshBasicMaterial({ color }))
        frame.position.y = 0.06
        const top = frame.clone()
        top.position.y = b.height
        g.add(pane, frame, top)
        g.position.set(b.x, b.y, b.z)
        g.rotation.y = b.yaw
        this.group.add(g)
        this.barrierMeshes.set(b.id, g)
      }
      const hpRatio = Math.max(0.25, b.hp / b.maxHp)
      const paneMat = (g.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial
      paneMat.opacity = 0.18 + hpRatio * 0.28
    }
    for (const [id, g] of this.barrierMeshes) {
      if (!alive.has(id)) {
        this.group.remove(g)
        this.barrierMeshes.delete(id)
      }
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose()
    this.disposables = []
  }
}
