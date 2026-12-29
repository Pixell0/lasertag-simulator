import * as THREE from 'three'
import { ARENA_MAPS } from '../game/maps'
import { STANCE_DIMS } from '../game/physics'
import {
  BOT_CLASS_SPECS,
  type ArenaId,
  type MatchEvent,
  type MatchSnapshot,
  type PlayerState,
  type QualityTier,
  type Vec3,
} from '../game/types'
import { WEAPONS } from '../game/weapons'
import { ArenaRenderer } from './arena'
import { EffectsRenderer } from './fx'
import { PlayerRig } from './playerMesh'
import { createArenaTextures, type ArenaTextures } from './textures'
import { WeaponViewModel } from './viewmodel'

export interface ProjectedMarker {
  id: string
  label: string
  color: string
  x: number
  y: number
  dist: number
  visible: boolean
}

export interface ProjectedPlayerMarker {
  id: string
  name: string
  roleLabel: string
  isEnemy: boolean
  hpPct: number
  armorPct: number
  x: number
  y: number
  dist: number
  visible: boolean
  radarRevealed: boolean
}

/**
 * Illuminated cyberpunk Three.js WebGL renderer for Lasertag Simulator.
 * Features a gradient twilight-cyber skybox dome, bright multi-directional arena lighting,
 * sub-frame interpolated FPS camera (smooth Stand / Crouch / Prone eye transitions + sniper scope),
 * live spectator fly-through, and automatic graphics tier scaling.
 */
export class NeonScene {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(82, 1, 0.08, 320)
  readonly viewModel = new WeaponViewModel()
  readonly fx = new EffectsRenderer()

  private textures: ArenaTextures
  private arena: ArenaRenderer | null = null
  private currentMapId: ArenaId | null = null
  private playerRigs = new Map<string, PlayerRig>()
  private skyMesh: THREE.Mesh
  private dirLight: THREE.DirectionalLight
  private time = 0
  private baseFov = 82
  private fovNow = 82
  private smoothEyeY: number | null = null
  private eliminatedRoll = 0
  private lastScopedIn = false
  private lastSpectator = true
  private shake = 0
  private quality: QualityTier = 'high'
  private lowFpsSec = 0
  private projVec = new THREE.Vector3()
  private losCache = new Map<string, { at: number; visible: boolean }>()

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.28
    this.renderer.autoClear = false

    // Bright, crisp, GPU-efficient twilight-cyber lighting (zero redundant overlapping point lights!)
    this.scene.add(new THREE.HemisphereLight(0xd2e9ff, 0x4b5f94, 2.5))

    this.dirLight = new THREE.DirectionalLight(0xf6fbff, 2.55)
    this.dirLight.position.set(34, 62, 28)
    this.dirLight.shadow.mapSize.set(1024, 1024)
    Object.assign(this.dirLight.shadow.camera, {
      left: -72,
      right: 72,
      top: 72,
      bottom: -72,
      near: 2,
      far: 185,
    })
    this.dirLight.shadow.bias = -0.0005
    this.dirLight.shadow.normalBias = 0.04
    this.scene.add(this.dirLight)

    // Backfill rim directional light so shadow sides remain sharp and readable
    const rimLight = new THREE.DirectionalLight(0x9ad4ff, 1.45)
    rimLight.position.set(-36, 40, -32)
    this.scene.add(rimLight)

    // Two team-base architectural accent lights (fast fragment shader, high spatial clarity)
    const ptCyan = new THREE.PointLight(0x00f5ff, 36, 95, 1.35)
    ptCyan.position.set(0, 12.5, -44)
    const ptMag = new THREE.PointLight(0xff3b58, 36, 95, 1.35)
    ptMag.position.set(0, 12.5, 44)
    this.scene.add(ptCyan, ptMag)

    this.skyMesh = this.makeSkyDome()
    this.scene.add(this.skyMesh)

    this.textures = createArenaTextures()
    this.scene.add(this.fx.group)

    this.camera.rotation.order = 'YXZ'
    const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (navigator.maxTouchPoints ?? 0) > 1
    this.setQuality(isMobile ? 'balanced' : 'high')
    this.resize()
    window.addEventListener('resize', () => this.resize())
  }

  /** Gradient cyberpunk twilight sky dome with subtle glowing horizon band. */
  private makeSkyDome(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(240, 24, 14)
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x0d1734) },
        uHorizon: { value: new THREE.Color(0x1f3164) },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uTop, pow(h, 0.55));
          float band = exp(-abs(vDir.y - 0.03) * 16.0);
          col += vec3(0.06, 0.24, 0.36) * band;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.renderOrder = -10
    mesh.frustumCulled = false
    return mesh
  }

  setFov(fov: number): void {
    this.baseFov = Math.max(68, Math.min(105, fov))
  }

  setQuality(tier: QualityTier): void {
    this.quality = tier
    const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (navigator.maxTouchPoints ?? 0) > 1
    const rawDpr = window.devicePixelRatio || 1
    const maxDpr = tier === 'performance' ? 1.0 : tier === 'balanced' || isMobile ? 1.25 : 1.5
    this.renderer.setPixelRatio(Math.min(rawDpr, maxDpr))
    const shadows = tier === 'high' && !isMobile
    this.renderer.shadowMap.enabled = shadows
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    // Static arena architecture shadows only need baking once per map load (0 per-frame shadow GPU cost!)
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.shadowMap.needsUpdate = shadows
    this.dirLight.castShadow = shadows
  }

  getQuality(): QualityTier {
    return this.quality
  }

  autoScaleCheck(fps: number, dt: number): QualityTier | null {
    if (fps > 0 && fps < 32 && this.quality !== 'performance') {
      this.lowFpsSec += dt
      if (this.lowFpsSec >= 3.5) {
        this.lowFpsSec = 0
        const next: QualityTier = this.quality === 'high' ? 'balanced' : 'performance'
        this.setQuality(next)
        return next
      }
    } else {
      this.lowFpsSec = Math.max(0, this.lowFpsSec - dt * 0.5)
    }
    return null
  }

  resize(): void {
    const w = window.innerWidth
    const h = window.innerHeight
    this.renderer.setSize(w, h, false)
    const aspect = w / Math.max(1, h)
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
    this.viewModel.resize(aspect)
  }

  loadMap(mapId: ArenaId): void {
    if (this.currentMapId === mapId && this.arena) return
    if (this.arena) {
      this.scene.remove(this.arena.group)
      this.arena.dispose()
    }
    for (const rig of this.playerRigs.values()) {
      this.scene.remove(rig.root)
      rig.dispose()
    }
    this.playerRigs.clear()
    this.fx.clear()
    this.smoothEyeY = null
    this.eliminatedRoll = 0

    const map = ARENA_MAPS[mapId]
    this.currentMapId = mapId
    this.scene.background = new THREE.Color(map.fogColor)
    this.scene.fog = new THREE.Fog(map.fogColor, map.fogNear, map.fogFar)
    const skyUniforms = (this.skyMesh.material as THREE.ShaderMaterial).uniforms
    skyUniforms.uTop.value.setHex(map.skyTop)
    skyUniforms.uHorizon.value.setHex(map.skyHorizon)
    this.arena = new ArenaRenderer(map, this.textures)
    this.scene.add(this.arena.group)
    this.losCache.clear()
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true
    }
  }

  addShake(amount: number): void {
    this.shake = Math.min(0.18, this.shake + amount)
  }

  consumeEvents(events: MatchEvent[], localId: string | null): void {
    for (const ev of events) {
      if (ev.type === 'beam') {
        const isLocalShot = !this.lastSpectator && localId !== null && ev.beam.shooterId === localId
        if (isLocalShot && ev.beam.segments.length > 0) {
          // Route first-person beam visually from the 3D gun's exact muzzle tip while keeping exact hitscan target!
          const muzzle = this.viewModel.getWorldMuzzlePos(this.camera, this.lastScopedIn)
          const firstSeg = ev.beam.segments[0]
          const visualBeam = {
            ...ev.beam,
            segments: [{ ...firstSeg, from: muzzle }, ...ev.beam.segments.slice(1)],
          }
          this.fx.spawnBeam(visualBeam, true)
          this.viewModel.triggerFire(ev.beam.weapon)
          this.addShake(ev.beam.weapon === 'rail-lance' || ev.beam.weapon === 'hyperion-cannon' ? 0.036 : 0.01)
        } else {
          const shooterRig = this.playerRigs.get(ev.beam.shooterId)
          if (shooterRig && !shooterRig.hidden && ev.beam.segments.length > 0) {
            shooterRig.triggerFireRecoil()
            const muzzle = shooterRig.getMuzzleWorldPos()
            const firstSeg = ev.beam.segments[0]
            this.fx.spawnBeam(
              { ...ev.beam, segments: [{ ...firstSeg, from: muzzle }, ...ev.beam.segments.slice(1)] },
              false,
            )
          } else {
            this.fx.spawnBeam(ev.beam, false)
          }
        }
      } else if (ev.type === 'hit') {
        const rig = this.playerRigs.get(ev.victimId)
        rig?.triggerHitFlash(ev.fromPos[0], ev.fromPos[2])
        if (ev.armorHit) this.fx.spawnSparks(ev.pos, 0x38a8ff, 8)
        if (ev.victimId === localId) this.addShake(0.055)
      } else if (ev.type === 'tag') {
        this.fx.spawnRing(ev.pos, ev.item.taggerTeam === 'cyan' ? 0x00f5ff : 0xff2846, 3.0, 0.38)
        this.fx.spawnSparks(ev.pos, 0xffffff, 22)
      } else if (ev.type === 'pickup') {
        this.fx.spawnRing(ev.pos, 0x6dff3b, 2.2, 0.34)
        this.fx.spawnSparks(ev.pos, 0xffe600, 12)
      } else if (ev.type === 'heal') {
        this.fx.spawnRing(ev.pos, 0x2ee66b, 2.4, 0.38)
        this.fx.spawnSparks(ev.pos, 0x6dff3b, 14)
      } else if (ev.type === 'jumppad') {
        this.fx.spawnRing(ev.pos, 0x6dff3b, 2.5, 0.36)
      } else if (ev.type === 'dash') {
        this.fx.spawnDashTrail(ev.from, ev.to, ev.team)
      } else if (ev.type === 'radar') {
        this.fx.spawnRadarWave(ev.pulse)
      }
    }
  }

  render(
    snap: MatchSnapshot,
    localPlayer: PlayerState | null,
    spectator: boolean,
    dt: number,
    interpLocalPos?: Vec3 | null,
  ): void {
    this.time += dt
    this.loadMap(snap.mapId)
    this.arena?.update(snap, this.time, this.camera.position)

    let scopedIn = false
    this.lastSpectator = spectator || !localPlayer
    if (spectator || !localPlayer) {
      const orb = ARENA_MAPS[snap.mapId].spectatorOrbit
      const angle = this.time * 0.21
      const cx = orb.center[0] + Math.cos(angle) * orb.radius
      const cz = orb.center[2] + Math.sin(angle) * orb.radius
      const cy = orb.height + Math.sin(this.time * 0.5) * 1.6
      this.camera.position.set(cx, cy, cz)
      this.camera.lookAt(orb.center[0], orb.center[1], orb.center[2])
      if (Math.abs(this.fovNow - 76) > 0.2) {
        this.fovNow = 76
        this.camera.fov = 76
        this.camera.updateProjectionMatrix()
      }
    } else {
      const lx = interpLocalPos ? interpLocalPos[0] : localPlayer.x
      const ly = interpLocalPos ? interpLocalPos[1] : localPlayer.y
      const lz = interpLocalPos ? interpLocalPos[2] : localPlayer.z

      const isDown = localPlayer.vestState === 'disabled'
      const eyeOffset = isDown
        ? 0.38
        : localPlayer.slidingTimer > 0
          ? 0.88
          : STANCE_DIMS[localPlayer.stance].eye
      const targetEyeY = ly + eyeOffset
      if (this.smoothEyeY === null || Math.abs(this.smoothEyeY - targetEyeY) > 2.6) {
        this.smoothEyeY = targetEyeY
      } else {
        this.smoothEyeY += (targetEyeY - this.smoothEyeY) * Math.min(1, dt * (isDown ? 8 : 18))
      }

      const targetRoll = isDown ? 0.24 : localPlayer.slidingTimer > 0 ? -0.07 : 0
      this.eliminatedRoll += (targetRoll - this.eliminatedRoll) * Math.min(1, dt * 10)

      this.shake = Math.max(0, this.shake - dt * 0.45)
      const sx = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0
      const sy = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0

      this.camera.position.set(lx + sx, this.smoothEyeY + sy, lz)
      if (isDown && localPlayer.lastHitFrom) {
        // Gently pan downed camera toward attacker so you immediately see who got you!
        const dx = localPlayer.lastHitFrom[0] - lx
        const dz = localPlayer.lastHitFrom[2] - lz
        const dy = localPlayer.lastHitFrom[1] - this.smoothEyeY
        const dist = Math.max(0.5, Math.hypot(dx, dz))
        this.camera.rotation.y = Math.atan2(-dx, -dz)
        this.camera.rotation.x = Math.max(-0.4, Math.min(0.45, Math.atan2(dy, dist)))
      } else {
        this.camera.rotation.y = localPlayer.yaw
        this.camera.rotation.x = localPlayer.pitch
      }
      this.camera.rotation.z = this.eliminatedRoll

      const wdef = WEAPONS[localPlayer.weapon]
      scopedIn = localPlayer.ads && wdef.hasScope && localPlayer.vestState === 'active'
      this.lastScopedIn = scopedIn
      let targetFov = this.baseFov
      if (localPlayer.ads) targetFov *= wdef.adsFovMul
      else if (localPlayer.sprinting || localPlayer.dashTimer > 0) targetFov *= 1.11
      if (localPlayer.overdriveTimer > 0) targetFov += 4
      if (Math.abs(targetFov - this.fovNow) > 0.06) {
        this.fovNow += (targetFov - this.fovNow) * Math.min(1, dt * 14)
        this.camera.fov = this.fovNow
        this.camera.updateProjectionMatrix()
      }
    }

    this.skyMesh.position.copy(this.camera.position)

    // Sync player rigs
    PlayerRig.tickShared(this.time)
    const radarUp = !spectator && !!localPlayer && localPlayer.radarActiveTimer > 0
    const seenPlayers = new Set<string>()
    for (const p of snap.players) {
      if (!spectator && localPlayer && p.id === localPlayer.id) continue
      seenPlayers.add(p.id)
      let rig = this.playerRigs.get(p.id)
      if (!rig) {
        rig = new PlayerRig(p)
        rig.root.position.set(p.x, p.y, p.z)
        this.playerRigs.set(p.id, rig)
        this.scene.add(rig.root)
      }
      const revealed = radarUp && localPlayer !== null && p.team !== localPlayer.team
      rig.update(p, dt, this.time, this.camera.position, revealed)
    }
    for (const [id, rig] of this.playerRigs) {
      if (!seenPlayers.has(id)) {
        this.scene.remove(rig.root)
        rig.dispose()
        this.playerRigs.delete(id)
      }
    }

    this.fx.syncBolts(snap.bolts, this.time)
    this.fx.syncSniperLasers(snap.sniperLasers, this.time)
    this.fx.syncHealBeams(snap.healBeams ?? [], this.time)
    this.fx.update(dt, this.camera.position)

    this.renderer.clear()
    this.renderer.render(this.scene, this.camera)
    if (!spectator && localPlayer && localPlayer.vestState === 'active' && !scopedIn) {
      this.viewModel.update(localPlayer, dt, this.time)
      this.renderer.clearDepth()
      this.renderer.render(this.viewModel.scene, this.viewModel.camera)
    }
  }

  projectObjectives(snap: MatchSnapshot): ProjectedMarker[] {
    const w = window.innerWidth
    const h = window.innerHeight
    const v = this.projVec

    // Story Campaign Halo Nav Diamond Marker (edge-clamped so you NEVER lose your objective!)
    const storyWp = snap.story?.waypoint
    if (snap.story && storyWp && snap.story.outcome === 'playing') {
      const st = snap.story
      const wp = storyWp
      const col = st.waypointColor === 'gold' ? '#fbbf24' : st.waypointColor === 'crimson' ? '#ff3b6b' : '#22d3ee'
      const label =
        st.stageKind === 'hold'
          ? `${st.waypointLabel} (${Math.round(st.progress * 100)}%)`
          : st.waypointLabel
      v.set(wp[0], wp[1] + 2.6, wp[2])
      const dist = Math.round(v.distanceTo(this.camera.position))
      v.project(this.camera)
      const behind = v.z > 1
      let nx = behind ? -v.x : v.x
      let ny = behind ? -v.y : v.y
      if (behind || Math.abs(nx) > 0.9 || Math.abs(ny) > 0.86) {
        const mag = Math.max(0.001, Math.hypot(nx, ny))
        nx = (nx / mag) * 0.86
        ny = (ny / mag) * 0.8
      }
      const out: ProjectedMarker[] = [
        {
          id: 'story-nav',
          label: `◆ ${label}`,
          color: col,
          x: (nx * 0.5 + 0.5) * w,
          y: (-ny * 0.5 + 0.5) * h,
          dist,
          visible: true,
        },
      ]
      // Other capture points and guards: labelled where they are on screen (not edge-clamped).
      for (const m of st.markers ?? []) {
        if (m.pos[0] === wp[0] && m.pos[2] === wp[2]) continue
        v.set(m.pos[0], m.pos[1] + (m.radius < 2 ? 2.9 : 2.4), m.pos[2])
        const d = Math.round(v.distanceTo(this.camera.position))
        v.project(this.camera)
        const onScreen = v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1
        const mc = m.radius < 2 ? '#ff3b6b' : m.state === 'done' ? '#22d3ee' : '#e2e8f0'
        out.push({
          id: `story-${m.id}`,
          label: m.state === 'done' ? `✓ ${m.label}` : m.label,
          color: mc,
          x: (v.x * 0.5 + 0.5) * w,
          y: (-v.y * 0.5 + 0.5) * h,
          dist: d,
          visible: onScreen,
        })
      }
      return out
    }

    const items: Array<{ id: string; label: string; color: string; pos: Vec3 }> = []
    if (snap.mode === 'ctf') {
      items.push({
        id: 'flag-cyan',
        label: snap.flags.cyan.status === 'carried' ? 'CYAN CORE (TAKEN)' : 'CYAN CORE',
        color: '#00f5ff',
        pos: [snap.flags.cyan.x, snap.flags.cyan.y + 2.5, snap.flags.cyan.z],
      })
      items.push({
        id: 'flag-magenta',
        label: snap.flags.magenta.status === 'carried' ? 'CRIMSON CORE (TAKEN)' : 'CRIMSON CORE',
        color: '#ff3b58',
        pos: [snap.flags.magenta.x, snap.flags.magenta.y + 2.5, snap.flags.magenta.z],
      })
    } else if (snap.mode === 'koth') {
      items.push({
        id: 'koth',
        label: `Hill ${snap.koth.label}`,
        color: snap.koth.controller === 'cyan' ? '#38bdf8' : snap.koth.controller === 'magenta' ? '#e5485b' : '#eab308',
        pos: [snap.koth.x, snap.koth.y + 2.6, snap.koth.z],
      })
    } else if (snap.mode === 'dom') {
      for (const z of snap.domZones) {
        items.push({
          id: `dom-${z.id}`,
          label: `ZONE ${z.id}`,
          color: z.owner === 'cyan' ? '#00f5ff' : z.owner === 'magenta' ? '#ff3b58' : '#e2ecff',
          pos: [z.x, z.y + 2.5, z.z],
        })
      }
    }

    return items.map((it) => {
      v.set(it.pos[0], it.pos[1], it.pos[2])
      const dist = Math.round(v.distanceTo(this.camera.position))
      v.project(this.camera)
      const visible = v.z < 1 && v.x >= -1.05 && v.x <= 1.05 && v.y >= -1.05 && v.y <= 1.05
      return {
        id: it.id,
        label: it.label,
        color: it.color,
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        dist,
        visible,
      }
    })
  }

  /** Projects a 3D world point to 2D viewport coordinates for crisp floating damage numbers. */
  projectWorldPoint(pos: Vec3): { x: number; y: number; visible: boolean } {
    const v = this.projVec.set(pos[0], pos[1], pos[2])
    v.project(this.camera)
    const visible = v.z < 1 && v.x >= -1.0 && v.x <= 1.0 && v.y >= -1.0 && v.y <= 1.0
    return {
      x: (v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-v.y * 0.5 + 0.5) * window.innerHeight,
      visible,
    }
  }

  /** Projects crisp overhead HUD plates for enemies and allies (strictly LoS-checked & cached to prevent roof/wall bleed and save CPU!). */
  projectPlayerMarkers(
    snap: MatchSnapshot,
    localPlayer: PlayerState | null,
    hasLos?: (from: Vec3, to: Vec3) => boolean,
  ): ProjectedPlayerMarker[] {
    if (!localPlayer) return []
    const w = window.innerWidth
    const h = window.innerHeight
    const v = this.projVec
    const camPos: Vec3 = [this.camera.position.x, this.camera.position.y, this.camera.position.z]
    const radarUp = localPlayer.radarActiveTimer > 0
    const nowMs = performance.now()
    const out: ProjectedPlayerMarker[] = []

    for (const p of snap.players) {
      if (p.id === localPlayer.id || p.vestState !== 'active') continue
      const isEnemy = p.team !== localPlayer.team
      // Use smoothed rig position so nameplates glide identically with avatars at 60 FPS!
      const rig = this.playerRigs.get(p.id)
      const px = rig ? rig.root.position.x : p.x
      const py = rig ? rig.root.position.y : p.y
      const pz = rig ? rig.root.position.z : p.z
      const headH = STANCE_DIMS[p.stance].height + (p.isBoss ? 0.85 : 0.34)
      v.set(px, py + headH, pz)
      const dist = Math.round(v.distanceTo(this.camera.position))
      if (dist > 68) continue

      v.project(this.camera)
      if (v.z >= 1 || v.x < -0.96 || v.x > 0.96 || v.y < -0.92 || v.y > 0.96) {
        continue
      }

      // Strict Line-of-Sight check for BOTH enemies & allies (zero wall/roof bleed; radar only reveals close enemies <= 26m)
      let canSee = isEnemy && radarUp && dist <= 26
      if (!canSee && hasLos) {
        const cached = this.losCache.get(p.id)
        if (cached && nowMs - cached.at < 75) {
          canSee = cached.visible
        } else {
          canSee =
            hasLos(camPos, [p.x, p.y + STANCE_DIMS[p.stance].height * 0.65, p.z]) ||
            hasLos(camPos, [p.x, p.y + STANCE_DIMS[p.stance].height * 0.9, p.z])
          this.losCache.set(p.id, { at: nowMs, visible: canSee })
        }
      } else if (!hasLos) {
        canSee = true
      }
      if (!canSee) continue

      const roleLabel = p.isBoss
        ? 'BOSS'
        : p.squadTag
          ? p.squadTag
          : p.isBot
            ? BOT_CLASS_SPECS[p.archetype ?? 'entry'].roleLabel
            : 'PLAYER'
      out.push({
        id: p.id,
        name: p.name,
        roleLabel,
        isEnemy,
        hpPct: Math.max(0, Math.min(100, Math.round((p.vestEnergy / Math.max(1, p.maxVestEnergy)) * 100))),
        armorPct: p.maxArmor > 0 ? Math.max(0, Math.min(100, Math.round((p.armor / p.maxArmor) * 100))) : 0,
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        dist,
        visible: true,
        radarRevealed: isEnemy && radarUp,
      })
    }
    return out
  }

  dispose(): void {
    this.arena?.dispose()
    this.textures.dispose()
    this.fx.dispose()
    this.viewModel.dispose()
    this.skyMesh.geometry.dispose()
    ;(this.skyMesh.material as THREE.Material).dispose()
    this.renderer.dispose()
  }
}
