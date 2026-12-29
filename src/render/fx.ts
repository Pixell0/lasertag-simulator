import * as THREE from 'three'
import type { BeamEvent, DiskBolt, HealBeam, RadarPulseEvent, SniperLaserTelegraph, Team, Vec3 } from '../game/types'

interface ActiveBeam {
  core: THREE.Mesh
  halo: THREE.Mesh
  baseCoreRadius: number
  baseHaloRadius: number
  len: number
  life: number
  maxLife: number
}

interface ActiveTracer {
  mesh: THREE.Mesh
  from: THREE.Vector3
  dir: THREE.Vector3
  totalLen: number
  traveled: number
  speed: number
  boltLen: number
}

interface ActiveRing {
  mesh: THREE.Mesh
  life: number
  maxLife: number
  maxScale: number
}

interface SparkParticle {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  maxLife: number
  color: THREE.Color
}

const UP = new THREE.Vector3(0, 1, 0)
const TMP_A = new THREE.Vector3()
const TMP_B = new THREE.Vector3()
const TMP_DIR = new THREE.Vector3()
const TMP_QUAT = new THREE.Quaternion()
const TMP_MAT = new THREE.Matrix4()
const TMP_POS = new THREE.Vector3()
const TMP_SCL = new THREE.Vector3()
const TMP_WHITE = new THREE.Color(0xffffff)

/**
 * High-performance laser tag VFX system:
 * - Dual-layer glowing beams (white-hot core + colored additive halo) with ricochet vertices
 * - Impact & mirror bounce expanding spark rings
 * - Single InstancedMesh spark particle pool (1 draw call for up to 240 sparks!)
 * - Phase Dash afterimages, Pulse Radar sonar domes, and Ricochet Disk-Beam bolts
 */
export class EffectsRenderer {
  readonly group = new THREE.Group()
  private beamGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true)
  private ringGeo = new THREE.RingGeometry(0.18, 0.34, 16)
  private sonarGeo = new THREE.RingGeometry(0.92, 1.0, 40)
  private boltGeo = new THREE.TorusGeometry(0.24, 0.06, 6, 14)

  private beams: ActiveBeam[] = []
  private tracers: ActiveTracer[] = []
  private rings: ActiveRing[] = []
  private sonarWaves: Array<{ mesh: THREE.Mesh; life: number; maxLife: number; targetRadius: number }> = []
  private sniperLaserMeshes: THREE.Mesh[] = []
  private healBeamMeshes: THREE.Mesh[] = []
  private boltMeshes = new Map<number, THREE.Mesh>()

  // Pooled InstancedMesh for sparks (1 draw call!)
  private readonly maxSparks = 240
  private sparks: SparkParticle[] = []
  private sparkInstanced: THREE.InstancedMesh

  constructor() {
    const sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.22)
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.sparkInstanced = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks)
    this.sparkInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.sparkInstanced.frustumCulled = false
    this.sparkInstanced.count = 0
    this.group.add(this.sparkInstanced)
  }

  spawnBeam(beam: BeamEvent, isFirstPerson = false): void {
    const isHeavy = beam.weapon === 'rail-lance' || beam.weapon === 'hyperion-cannon'
    const coreRadius = isHeavy ? 0.032 : isFirstPerson ? 0.022 : 0.016
    const haloRadius = isHeavy ? 0.1 : isFirstPerson ? 0.072 : 0.052
    const duration = isHeavy ? 0.36 : isFirstPerson ? 0.25 : 0.19

    for (let i = 0; i < beam.segments.length; i++) {
      const seg = beam.segments[i]
      TMP_A.set(seg.from[0], seg.from[1], seg.from[2])
      TMP_B.set(seg.to[0], seg.to[1], seg.to[2])
      TMP_DIR.subVectors(TMP_B, TMP_A)
      const len = TMP_DIR.length()
      if (len < 0.05) continue

      const unitDir = TMP_DIR.clone().divideScalar(len)
      const segColor = seg.bounceIndex > 0 ? 0xffe600 : beam.color
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const haloMat = new THREE.MeshBasicMaterial({
        color: segColor,
        transparent: true,
        opacity: isFirstPerson ? 0.78 : 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })

      const core = new THREE.Mesh(this.beamGeo, coreMat)
      const halo = new THREE.Mesh(this.beamGeo, haloMat)
      TMP_QUAT.setFromUnitVectors(UP, unitDir)

      const mid = TMP_A.clone().add(TMP_B).multiplyScalar(0.5)
      core.position.copy(mid)
      core.quaternion.copy(TMP_QUAT)
      core.scale.set(coreRadius, len, coreRadius)

      halo.position.copy(mid)
      halo.quaternion.copy(TMP_QUAT)
      halo.scale.set(haloRadius, len, haloRadius)

      this.group.add(core, halo)
      this.beams.push({
        core,
        halo,
        baseCoreRadius: coreRadius,
        baseHaloRadius: haloRadius,
        len,
        life: duration,
        maxLife: duration,
      })

      // Launch a silky-smooth fast-moving luminous photon bolt from the muzzle down the beam!
      if (len > 1.2) {
        const boltLen = Math.min(len * 0.45, isHeavy ? 5.2 : 3.2)
        const tracerMat = new THREE.MeshBasicMaterial({
          color: segColor,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
        const tracer = new THREE.Mesh(this.beamGeo, tracerMat)
        tracer.quaternion.copy(TMP_QUAT)
        tracer.scale.set(haloRadius * 1.15, boltLen, haloRadius * 1.15)
        tracer.position.copy(TMP_A).addScaledVector(unitDir, boltLen * 0.5)
        this.group.add(tracer)
        this.tracers.push({
          mesh: tracer,
          from: TMP_A.clone(),
          dir: unitDir,
          totalLen: len,
          traveled: 0,
          speed: Math.max(95, Math.min(260, len / 0.11)),
          boltLen,
        })
      }

      // Mirror ricochet flash ring at each bounce vertex!
      if (i < beam.segments.length - 1) {
        this.spawnRing(seg.to, 0xffe600, 1.85, 0.26)
        this.spawnSparks(seg.to, 0xffe600, 10)
      }
    }

    if (beam.hitPoint) {
      const hitCol = beam.hitKind === 'player' ? 0xffffff : beam.isBankshot ? 0xffe600 : beam.color
      this.spawnRing(beam.hitPoint, hitCol, beam.hitKind === 'player' ? 1.9 : 1.15, 0.22)
      this.spawnSparks(beam.hitPoint, hitCol, beam.hitKind === 'player' ? 14 : 7)
    }
  }

  spawnRing(pos: Vec3, colorHex: number, maxScale = 1.5, duration = 0.24): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const mesh = new THREE.Mesh(this.ringGeo, mat)
    mesh.position.set(pos[0], pos[1], pos[2])
    mesh.scale.setScalar(0.35)
    this.group.add(mesh)
    this.rings.push({ mesh, life: duration, maxLife: duration, maxScale })
  }

  spawnSparks(pos: Vec3, colorHex: number, count: number): void {
    const col = new THREE.Color(colorHex)
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= this.maxSparks) this.sparks.shift()
      const theta = Math.random() * Math.PI * 2
      const phi = (Math.random() - 0.35) * Math.PI
      const spd = 2.6 + Math.random() * 6.5
      this.sparks.push({
        x: pos[0],
        y: pos[1],
        z: pos[2],
        vx: Math.cos(theta) * Math.cos(phi) * spd,
        vy: Math.sin(phi) * spd + 1.4,
        vz: Math.sin(theta) * Math.cos(phi) * spd,
        life: 0.22 + Math.random() * 0.2,
        maxLife: 0.4,
        color: col,
      })
    }
  }

  spawnDashTrail(from: Vec3, to: Vec3, team: Team): void {
    // Crisp speed sparks along dash path (zero wireframe ghost boxes!)
    const color = team === 'cyan' ? 0x00f5ff : 0xff2846
    for (let i = 0; i < 3; i++) {
      const t = i / 3
      this.spawnSparks(
        [
          from[0] + (to[0] - from[0]) * t,
          from[1] + (to[1] - from[1]) * t,
          from[2] + (to[2] - from[2]) * t,
        ],
        color,
        5,
      )
    }
  }

  /** Renders thin pulsing sniper targeting laser sights so players spot watchtower snipers aiming at them! */
  syncSniperLasers(lasers: SniperLaserTelegraph[], time: number): void {
    while (this.sniperLaserMeshes.length < lasers.length) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff2846,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const mesh = new THREE.Mesh(this.beamGeo, mat)
      this.group.add(mesh)
      this.sniperLaserMeshes.push(mesh)
    }
    for (let i = 0; i < this.sniperLaserMeshes.length; i++) {
      const mesh = this.sniperLaserMeshes[i]
      if (i >= lasers.length) {
        mesh.visible = false
        continue
      }
      const l = lasers[i]
      TMP_A.set(l.from[0], l.from[1], l.from[2])
      TMP_B.set(l.to[0], l.to[1], l.to[2])
      TMP_DIR.subVectors(TMP_B, TMP_A)
      const len = TMP_DIR.length()
      if (len < 0.2) {
        mesh.visible = false
        continue
      }
      mesh.visible = true
      TMP_QUAT.setFromUnitVectors(UP, TMP_DIR.clone().divideScalar(len))
      mesh.position.copy(TMP_A).add(TMP_B).multiplyScalar(0.5)
      mesh.quaternion.copy(TMP_QUAT)
      // Charge-up tell: the laser thickens and turns white-hot just before the shot.
      const charge = l.charge ?? 0.5
      const width = 0.012 + charge * charge * 0.05
      mesh.scale.set(width, len, width)
      const mat = mesh.material as THREE.MeshBasicMaterial
      mat.color.setHex(l.team === 'cyan' ? 0x00f5ff : 0xff2846)
      if (charge > 0.75) mat.color.lerp(TMP_WHITE, (charge - 0.75) * 3.2)
      const flicker = charge > 0.85 ? 0.5 + 0.5 * Math.sin(time * 60) : 1
      mat.opacity = (0.3 + charge * 0.65) * flicker
    }
  }

  /** Medic tethers: a pulsing mint beam from the medic to whoever it is recharging. */
  syncHealBeams(beams: HealBeam[], time: number): void {
    while (this.healBeamMeshes.length < beams.length) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false })
      const mesh = new THREE.Mesh(this.beamGeo, mat)
      this.group.add(mesh)
      this.healBeamMeshes.push(mesh)
    }
    for (let i = 0; i < this.healBeamMeshes.length; i++) {
      const mesh = this.healBeamMeshes[i]
      const b = beams[i]
      if (!b) {
        mesh.visible = false
        continue
      }
      TMP_A.set(b.from[0], b.from[1], b.from[2])
      TMP_B.set(b.to[0], b.to[1], b.to[2])
      TMP_DIR.subVectors(TMP_B, TMP_A)
      const len = TMP_DIR.length()
      if (len < 0.2) {
        mesh.visible = false
        continue
      }
      mesh.visible = true
      TMP_QUAT.setFromUnitVectors(UP, TMP_DIR.divideScalar(len))
      mesh.position.copy(TMP_A).add(TMP_B).multiplyScalar(0.5)
      mesh.quaternion.copy(TMP_QUAT)
      const w = 0.04 + 0.015 * Math.sin(time * 10 + i)
      mesh.scale.set(w, len, w)
      ;(mesh.material as THREE.MeshBasicMaterial).opacity = 0.45 + 0.25 * Math.sin(time * 8 + i)
    }
  }

  spawnRadarWave(pulse: RadarPulseEvent): void {
    // Crisp floor-hugging sonar ring (zero floating wireframe domes!)
    const mat = new THREE.MeshBasicMaterial({
      color: 0x6dff3b,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const mesh = new THREE.Mesh(this.sonarGeo, mat)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(pulse.origin[0], Math.max(0.14, pulse.origin[1] - 0.85), pulse.origin[2])
    mesh.scale.setScalar(0.8)
    this.group.add(mesh)
    this.sonarWaves.push({ mesh, life: 0.9, maxLife: 0.9, targetRadius: pulse.radius })
  }

  syncBolts(bolts: DiskBolt[], time: number): void {
    const seen = new Set<number>()
    for (const b of bolts) {
      seen.add(b.id)
      let mesh = this.boltMeshes.get(b.id)
      if (!mesh) {
        mesh = new THREE.Mesh(
          this.boltGeo,
          new THREE.MeshBasicMaterial({
            color: b.color,
            blending: THREE.AdditiveBlending,
          }),
        )
        mesh.rotation.x = Math.PI / 2
        this.group.add(mesh)
        this.boltMeshes.set(b.id, mesh)
      }
      mesh.position.set(b.x, b.y, b.z)
      mesh.rotation.z = time * 18
      ;(mesh.material as THREE.MeshBasicMaterial).color.setHex(b.color)
    }
    for (const [id, mesh] of this.boltMeshes) {
      if (!seen.has(id)) {
        this.group.remove(mesh)
        ;(mesh.material as THREE.Material).dispose()
        this.boltMeshes.delete(id)
      }
    }
  }

  update(dt: number, cameraPos: THREE.Vector3): void {
    // Beams — smooth quadratic ease-out opacity + gentle radius taper
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i]
      b.life -= dt
      if (b.life <= 0) {
        this.group.remove(b.core, b.halo)
        ;(b.core.material as THREE.Material).dispose()
        ;(b.halo.material as THREE.Material).dispose()
        this.beams.splice(i, 1)
        continue
      }
      const k = b.life / b.maxLife
      const ease = k * k
      ;(b.core.material as THREE.MeshBasicMaterial).opacity = ease
      ;(b.halo.material as THREE.MeshBasicMaterial).opacity = ease * 0.72
      const coreR = b.baseCoreRadius * (0.35 + 0.65 * k)
      const haloR = b.baseHaloRadius * (0.55 + 0.65 * k)
      b.core.scale.set(coreR, b.len, coreR)
      b.halo.scale.set(haloR, b.len, haloR)
    }

    // Smooth traveling photon tracers gliding from gun muzzle -> hit point!
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i]
      tr.traveled += tr.speed * dt
      if (tr.traveled >= tr.totalLen) {
        this.group.remove(tr.mesh)
        ;(tr.mesh.material as THREE.Material).dispose()
        this.tracers.splice(i, 1)
        continue
      }
      const head = Math.min(tr.totalLen, tr.traveled + tr.boltLen)
      const tail = Math.max(0, head - tr.boltLen)
      const segLen = Math.max(0.15, head - tail)
      const midDist = (head + tail) * 0.5
      tr.mesh.position.copy(tr.from).addScaledVector(tr.dir, midDist)
      tr.mesh.scale.y = segLen
      const fade = 1 - Math.max(0, (tr.traveled / tr.totalLen - 0.65) / 0.35)
      ;(tr.mesh.material as THREE.MeshBasicMaterial).opacity = fade * 0.95
    }

    // Impact & mirror rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]
      r.life -= dt
      if (r.life <= 0) {
        this.group.remove(r.mesh)
        ;(r.mesh.material as THREE.Material).dispose()
        this.rings.splice(i, 1)
        continue
      }
      const progress = 1 - r.life / r.maxLife
      r.mesh.lookAt(cameraPos)
      r.mesh.scale.setScalar(0.35 + progress * r.maxScale)
      ;(r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - progress) * 0.9
    }

    // Pulse Radar sonar domes
    for (let i = this.sonarWaves.length - 1; i >= 0; i--) {
      const s = this.sonarWaves[i]
      s.life -= dt
      if (s.life <= 0) {
        this.group.remove(s.mesh)
        ;(s.mesh.material as THREE.Material).dispose()
        this.sonarWaves.splice(i, 1)
        continue
      }
      const p = 1 - s.life / s.maxLife
      s.mesh.scale.setScalar(0.8 + p * s.targetRadius)
      ;(s.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.34
    }

    // Instanced spark update
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i]
      sp.life -= dt
      if (sp.life <= 0) {
        this.sparks.splice(i, 1)
        continue
      }
      sp.vy -= 12 * dt
      sp.x += sp.vx * dt
      sp.y += sp.vy * dt
      sp.z += sp.vz * dt
    }

    this.sparkInstanced.count = this.sparks.length
    for (let i = 0; i < this.sparks.length; i++) {
      const sp = this.sparks[i]
      // Sparks right at the camera (your own hit point) would fill the screen: fade them out.
      const camD = Math.hypot(sp.x - cameraPos.x, sp.y - cameraPos.y, sp.z - cameraPos.z)
      const near = Math.min(1, Math.max(0, (camD - 0.6) / 2.2))
      const k = Math.max(0.05, sp.life / sp.maxLife) * near
      TMP_POS.set(sp.x, sp.y, sp.z)
      TMP_QUAT.identity()
      TMP_SCL.set(k, k, k * 1.4)
      TMP_MAT.compose(TMP_POS, TMP_QUAT, TMP_SCL)
      this.sparkInstanced.setMatrixAt(i, TMP_MAT)
      this.sparkInstanced.setColorAt(i, sp.color)
    }
    if (this.sparks.length > 0) {
      this.sparkInstanced.instanceMatrix.needsUpdate = true
      if (this.sparkInstanced.instanceColor) this.sparkInstanced.instanceColor.needsUpdate = true
    }
  }

  clear(): void {
    for (const b of this.beams) {
      this.group.remove(b.core, b.halo)
      ;(b.core.material as THREE.Material).dispose()
      ;(b.halo.material as THREE.Material).dispose()
    }
    this.beams = []
    for (const tr of this.tracers) {
      this.group.remove(tr.mesh)
      ;(tr.mesh.material as THREE.Material).dispose()
    }
    this.tracers = []
    for (const r of this.rings) {
      this.group.remove(r.mesh)
      ;(r.mesh.material as THREE.Material).dispose()
    }
    this.rings = []
    for (const m of this.boltMeshes.values()) {
      this.group.remove(m)
      ;(m.material as THREE.Material).dispose()
    }
    this.boltMeshes.clear()
    for (const m of this.sniperLaserMeshes) {
      this.group.remove(m)
      ;(m.material as THREE.Material).dispose()
    }
    this.sniperLaserMeshes = []
    for (const m of this.healBeamMeshes) {
      this.group.remove(m)
      ;(m.material as THREE.Material).dispose()
    }
    this.healBeamMeshes = []
    this.sparks = []
    this.sparkInstanced.count = 0
  }

  dispose(): void {
    this.clear()
    this.beamGeo.dispose()
    this.ringGeo.dispose()
    this.sonarGeo.dispose()
    this.boltGeo.dispose()
    this.sparkInstanced.geometry.dispose()
    ;(this.sparkInstanced.material as THREE.Material).dispose()
  }
}
