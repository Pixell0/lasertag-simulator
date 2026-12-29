import * as THREE from 'three'
import type { PlayerState, Team, WeaponId } from '../game/types'
import { BLASTER_SKINS, WEAPONS } from '../game/weapons'
import { lookForPlayer } from './playerMesh'

/**
 * First-person composed 3D weapon viewmodel supporting all 6 distinct laser blasters,
 * recoil kick, ADS alignment, glowing charge coils, reload/overheat vent animations,
 * and a live diegetic ammo readout screen mounted right on the back of the gun!
 */
export class WeaponViewModel {
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(64, 1, 0.01, 10)
  private rig = new THREE.Group()
  private gunGroup = new THREE.Group()
  private muzzleFlash: THREE.Mesh
  private rotaryRing: THREE.Mesh | null = null
  private ventMeshes: THREE.Mesh[] = []
  private screenCanvas: HTMLCanvasElement
  private screenCtx: CanvasRenderingContext2D
  private screenTex: THREE.CanvasTexture
  private lastScreenKey = ''

  private currentWeapon: WeaponId | null = null
  private currentSkin = ''
  private hands = new THREE.Group()
  private handsKey = ''
  private leftHand = new THREE.Group()
  private handMats: THREE.Material[] = []
  private recoil = 0
  private muzzleTimer = 0
  private adsBlend = 0
  private walkCycle = 0
  private swapDip = 0

  constructor() {
    this.scene.add(new THREE.HemisphereLight(0xa8dcff, 0x1a1230, 2.2))
    const key = new THREE.DirectionalLight(0xffffff, 2.6)
    key.position.set(-1.5, 2.8, 2.0)
    this.scene.add(key)
    const rim = new THREE.PointLight(0x00f5ff, 2.0, 5)
    rim.position.set(0.6, 0.5, -0.4)
    this.scene.add(rim)

    this.screenCanvas = document.createElement('canvas')
    this.screenCanvas.width = 128
    this.screenCanvas.height = 64
    this.screenCtx = this.screenCanvas.getContext('2d')!
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas)
    this.screenTex.colorSpace = THREE.SRGBColorSpace

    this.muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.065, 0),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
      }),
    )
    this.muzzleFlash.position.set(0, 0.015, -0.54)
    this.muzzleFlash.visible = false

    this.rig.position.set(0.24, -0.21, -0.44)
    this.rig.add(this.gunGroup, this.hands)
    this.scene.add(this.rig)
  }

  /** Gloved hands on the grip and the fore-end, with sleeves in your shirt colour and a team wrist sensor. */
  private buildHands(player: PlayerState): void {
    const key = `${player.id}|${player.team}`
    if (key === this.handsKey) return
    this.handsKey = key
    this.hands.clear()
    this.leftHand.clear()
    for (const m of this.handMats) m.dispose()
    const look = lookForPlayer({ id: player.id, name: player.name, team: player.team, isBot: false })
    const teamGlow: Record<Team, number> = { cyan: 0x00f0ff, magenta: 0xff2b4f }
    const glove = new THREE.MeshStandardMaterial({ color: 0x23262d, roughness: 0.7, metalness: 0.1 })
    const sleeve = new THREE.MeshStandardMaterial({ color: look.shirt, roughness: 0.85, metalness: 0 })
    const skin = new THREE.MeshStandardMaterial({ color: look.skin, roughness: 0.6, metalness: 0 })
    const glow = new THREE.MeshBasicMaterial({ color: teamGlow[player.team] })
    this.handMats = [glove, sleeve, skin, glow]
    const limb = (mat: THREE.Material, r: number, from: THREE.Vector3, to: THREE.Vector3, parent: THREE.Object3D) => {
      const dir = new THREE.Vector3().subVectors(to, from)
      const len = dir.length()
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.08, len, 10), mat)
      m.position.copy(from).addScaledVector(dir, 0.5)
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize())
      parent.add(m)
    }
    // Right hand wraps the pistol grip; forearm runs back and down out of frame.
    const rPalm = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.1, 0.1), glove)
    rPalm.position.set(0.005, -0.13, 0.115)
    rPalm.rotation.x = 0.25
    const rThumb = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.028, 0.07), glove)
    rThumb.position.set(-0.045, -0.085, 0.09)
    this.hands.add(rPalm, rThumb)
    const rWrist = new THREE.Vector3(0.02, -0.17, 0.17)
    const rCuff = new THREE.Vector3(0.05, -0.22, 0.24)
    const rElbow = new THREE.Vector3(0.16, -0.42, 0.62)
    limb(skin, 0.038, rWrist, rCuff, this.hands)
    limb(glow, 0.045, rCuff, new THREE.Vector3(0.056, -0.232, 0.255), this.hands)
    limb(sleeve, 0.05, rCuff, rElbow, this.hands)
    // Left hand under the fore-end.
    const lPalm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.12), glove)
    lPalm.position.set(-0.01, -0.07, 0)
    const lFingers = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.1), glove)
    lFingers.position.set(0.05, -0.04, 0)
    this.leftHand.add(lPalm, lFingers)
    const lWrist = new THREE.Vector3(-0.04, -0.1, 0.05)
    const lCuff = new THREE.Vector3(-0.08, -0.15, 0.13)
    limb(skin, 0.036, lWrist, lCuff, this.leftHand)
    limb(sleeve, 0.048, lCuff, new THREE.Vector3(-0.26, -0.4, 0.5), this.leftHand)
    this.hands.add(this.leftHand)
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
  }

  triggerFire(weapon: WeaponId): void {
    const wdef = WEAPONS[weapon]
    this.recoil = Math.min(0.24, this.recoil + wdef.recoilKick)
    this.muzzleTimer = 0.055
    ;(this.muzzleFlash.material as THREE.MeshBasicMaterial).color.setHex(wdef.color)
    this.muzzleFlash.visible = true
    this.muzzleFlash.rotation.z = Math.random() * Math.PI
  }

  private buildGunMesh(weapon: WeaponId, skinId: string): void {
    this.gunGroup.clear()
    this.ventMeshes = []
    this.rotaryRing = null
    this.swapDip = 1.0

    const wdef = WEAPONS[weapon]
    const skin = BLASTER_SKINS.find((s) => s.id === skinId) ?? BLASTER_SKINS[0]
    const accentHex = wdef.color

    const bodyMat = new THREE.MeshStandardMaterial({
      color: skin.body,
      roughness: 0.34,
      metalness: 0.68,
    })
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x0b0f1b,
      roughness: 0.5,
      metalness: 0.55,
    })
    const glowMat = new THREE.MeshBasicMaterial({ color: accentHex })
    const ventMat = new THREE.MeshStandardMaterial({
      color: 0x222940,
      emissive: accentHex,
      emissiveIntensity: 0.35,
      roughness: 0.3,
    })

    // Base grip + receiver
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.13, 0.44), bodyMat)
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.18, 0.095), darkMat)
    grip.position.set(0, -0.12, 0.12)
    grip.rotation.x = 0.25
    this.gunGroup.add(receiver, grip)

    // Diegetic glowing ammo screen on the rear face of the blaster!
    const screenFrame = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.056, 0.015), darkMat)
    screenFrame.position.set(0, 0.025, 0.224)
    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.088, 0.044),
      new THREE.MeshBasicMaterial({ map: this.screenTex }),
    )
    screenMesh.position.set(0, 0.025, 0.233)
    this.gunGroup.add(screenFrame, screenMesh)

    // Side overheat vents (glow hot during reload!)
    for (const sx of [-0.06, 0.06]) {
      for (let i = 0; i < 3; i++) {
        const vent = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.042, 0.032), ventMat)
        vent.position.set(sx, 0.01, -0.02 - i * 0.055)
        this.gunGroup.add(vent)
        this.ventMeshes.push(vent)
      }
    }

    // Distinct silhouette per weapon!
    let muzzleZ = -0.45
    if (weapon === 'pulse-carbine') {
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.075, 0.36), darkMat)
      barrel.position.set(0, 0.01, -0.34)
      const coilL = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.018, 0.42), glowMat)
      coilL.position.set(-0.058, 0.045, -0.18)
      const coilR = coilL.clone()
      coilR.position.x = 0.058
      // Open-window low-profile reflex side brackets (never obstructs target!)
      const sightL = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.036, 0.036), darkMat)
      sightL.position.set(-0.044, 0.082, 0.05)
      const sightR = sightL.clone()
      sightR.position.x = 0.044
      this.gunGroup.add(barrel, coilL, coilR, sightL, sightR)
      muzzleZ = -0.54
    } else if (weapon === 'prism-scatter') {
      // Wide dual-prism shotgun emitter
      const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.34), bodyMat)
      shroud.position.set(0, 0.005, -0.28)
      const finL = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.09, 0.28), glowMat)
      finL.position.set(-0.09, 0.005, -0.29)
      const finR = finL.clone()
      finR.position.x = 0.09
      const prism = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), glowMat)
      prism.position.set(0, 0.01, -0.46)
      this.gunGroup.add(shroud, finL, finR, prism)
      muzzleZ = -0.52
    } else if (weapon === 'rail-lance') {
      // Long twin-rail sniper lance with accelerator rings
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.028, 0.62), bodyMat)
      topRail.position.set(0, 0.048, -0.42)
      const botRail = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.028, 0.62), bodyMat)
      botRail.position.set(0, -0.022, -0.42)
      const coreRod = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.6, 8), glowMat)
      coreRod.rotation.x = Math.PI / 2
      coreRod.position.set(0, 0.013, -0.42)
      for (const rz of [-0.26, -0.44, -0.62]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.008, 6, 12), glowMat)
        ring.position.set(0, 0.013, rz)
        this.gunGroup.add(ring)
      }
      const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.2, 10), darkMat)
      scope.rotation.x = Math.PI / 2
      scope.position.set(0, 0.105, 0.02)
      this.gunGroup.add(topRail, botRail, coreRod, scope)
      muzzleZ = -0.76
    } else if (weapon === 'arc-smg') {
      // Compact rapid-fire arc sub-blaster
      const nose = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.2), darkMat)
      nose.position.set(0, 0.01, -0.28)
      const mag = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.17, 0.06), glowMat)
      mag.position.set(0, -0.11, -0.14)
      mag.rotation.x = -0.22
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.018, 0.36), glowMat)
      stripe.position.set(0, 0.068, -0.1)
      this.gunGroup.add(nose, mag, stripe)
      muzzleZ = -0.42
    } else if (weapon === 'ricochet-disk') {
      // Futuristic spinning disk halo emitter!
      const forkL = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.04, 0.32), bodyMat)
      forkL.position.set(-0.068, 0.01, -0.32)
      const forkR = forkL.clone()
      forkR.position.x = 0.068
      this.rotaryRing = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.014, 8, 18), glowMat)
      this.rotaryRing.rotation.x = Math.PI / 2
      this.rotaryRing.position.set(0, 0.01, -0.38)
      this.gunGroup.add(forkL, forkR, this.rotaryRing)
      muzzleZ = -0.48
    } else if (weapon === 'helios-dmr') {
      // Sleek semi-auto precision marksman rifle with orange-gold rails & dual-ring holo optic
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.56, 8), darkMat)
      barrel.rotation.x = Math.PI / 2
      barrel.position.set(0, 0.02, -0.44)
      const railL = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.02, 0.48), glowMat)
      railL.position.set(-0.048, 0.032, -0.3)
      const railR = railL.clone()
      railR.position.x = 0.048
      const optic = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.16, 10), darkMat)
      optic.rotation.x = Math.PI / 2
      optic.position.set(0, 0.1, -0.02)
      const opticRing = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.006, 6, 12), glowMat)
      opticRing.position.set(0, 0.1, -0.1)
      this.gunGroup.add(barrel, railL, railR, optic, opticRing)
      muzzleZ = -0.72
    } else if (weapon === 'hyperion-cannon') {
      // Heavy twin-core plasma power lance with wide glowing heat-sink fins!
      const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.52), bodyMat)
      shroud.position.set(0, 0.01, -0.34)
      const coreL = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.62, 8), glowMat)
      coreL.rotation.x = Math.PI / 2
      coreL.position.set(-0.048, 0.015, -0.44)
      const coreR = coreL.clone()
      coreR.position.x = 0.048
      const finTop = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.016, 0.36), glowMat)
      finTop.position.set(0, 0.09, -0.34)
      this.gunGroup.add(shroud, coreL, coreR, finTop)
      muzzleZ = -0.76
    } else {
      // Nova Burst tri-lens EMP carbine
      const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.36), darkMat)
      shroud.position.set(0, 0.01, -0.34)
      for (const [lx, ly] of [
        [0, 0.04],
        [-0.036, -0.015],
        [0.036, -0.015],
      ]) {
        const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.4, 8), glowMat)
        lens.rotation.x = Math.PI / 2
        lens.position.set(lx, ly, -0.34)
        this.gunGroup.add(lens)
      }
      this.gunGroup.add(shroud)
      muzzleZ = -0.56
    }

    this.muzzleFlash.position.set(0, 0.015, muzzleZ)
    this.gunGroup.add(this.muzzleFlash)
  }

  private updateDiegeticScreen(player: PlayerState): void {
    const wdef = WEAPONS[player.weapon]
    const reloading = player.reloadTimer > 0
    const od = player.overdriveTimer > 0
    const key = `${player.weapon}|${player.ammo}|${reloading ? 1 : 0}|${od ? 1 : 0}`
    if (key === this.lastScreenKey) return
    this.lastScreenKey = key

    const ctx = this.screenCtx
    const hex = '#' + (od ? 0xffe600 : wdef.color).toString(16).padStart(6, '0')
    ctx.fillStyle = '#050814'
    ctx.fillRect(0, 0, 128, 64)
    ctx.strokeStyle = hex
    ctx.lineWidth = 3
    ctx.strokeRect(2, 2, 124, 60)

    if (reloading) {
      ctx.fillStyle = '#ffe600'
      ctx.font = '900 20px monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('VENTING', 64, 34)
    } else {
      ctx.fillStyle = player.ammo <= Math.ceil(wdef.magSize * 0.25) ? '#ff3864' : hex
      ctx.font = '900 34px monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(player.ammo).padStart(2, '0'), 64, 28)
      // Mini energy bar at bottom
      const frac = player.ammo / Math.max(1, wdef.magSize)
      ctx.fillStyle = 'rgba(255,255,255,0.16)'
      ctx.fillRect(12, 48, 104, 8)
      ctx.fillStyle = hex
      ctx.fillRect(12, 48, Math.round(104 * frac), 8)
    }
    this.screenTex.needsUpdate = true
  }

  update(player: PlayerState, dt: number, time: number): void {
    this.buildHands(player)
    if (player.weapon !== this.currentWeapon || player.blasterSkin !== this.currentSkin) {
      this.currentWeapon = player.weapon
      this.currentSkin = player.blasterSkin
      this.buildGunMesh(player.weapon, player.blasterSkin)
      // Support hand sits under the fore-end: further out on long guns.
      const w = player.weapon
      this.leftHand.position.set(0, 0, w === 'rail-lance' || w === 'helios-dmr' ? -0.34 : w === 'arc-smg' || w === 'ricochet-disk' ? -0.2 : -0.26)
    }

    this.updateDiegeticScreen(player)

    this.recoil = Math.max(0, this.recoil - dt * 1.15)
    this.swapDip = Math.max(0, this.swapDip - dt * 4.5)
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt
      if (this.muzzleTimer <= 0) this.muzzleFlash.visible = false
    }

    const targetAds = player.ads ? 1 : 0
    this.adsBlend += (targetAds - this.adsBlend) * Math.min(1, dt * 14)

    const speed = Math.hypot(player.vx, player.vz)
    if (player.grounded) this.walkCycle += speed * dt * 1.55
    const bobAmp = (player.grounded ? Math.min(1, speed / 7) : 0.1) * (1 - this.adsBlend * 0.78)
    const bobX = Math.cos(this.walkCycle) * 0.014 * bobAmp
    const bobY = Math.abs(Math.sin(this.walkCycle)) * 0.018 * bobAmp

    // Interpolate between hipfire right-hand pose and clean unobstructed low-barrel Reflex ADS pose!
    const hipX = 0.24
    const hipY = -0.21
    const hipZ = -0.44
    const adsX = 0.0
    const adsY = -0.195
    const adsZ = -0.34

    const reloadPhase = player.reloadTimer > 0 ? Math.sin((player.reloadTimer / WEAPONS[player.weapon].reloadSec) * Math.PI) : 0
    const slideTilt = player.slidingTimer > 0 ? -0.32 : player.stance === 'crouch' && !player.ads ? -0.09 : 0
    const crouchDrop = player.stance === 'crouch' && !player.ads ? -0.025 : 0
    const sprintTilt = player.sprinting && !player.ads ? 0.16 : 0

    this.rig.position.set(
      hipX + (adsX - hipX) * this.adsBlend + bobX,
      hipY + (adsY - hipY) * this.adsBlend - bobY + crouchDrop - this.swapDip * 0.25 - reloadPhase * 0.12,
      hipZ + (adsZ - hipZ) * this.adsBlend + this.recoil * 0.45,
    )
    this.rig.rotation.set(
      this.recoil * 1.15 - reloadPhase * 0.42 - sprintTilt * 0.5,
      -sprintTilt * 0.9,
      slideTilt + reloadPhase * 0.35,
    )

    if (this.rotaryRing) {
      this.rotaryRing.rotation.z = time * (5 + this.recoil * 40)
    }
    for (const v of this.ventMeshes) {
      const m = v.material as THREE.MeshStandardMaterial
      m.emissiveIntensity = reloadPhase > 0.05 ? 2.6 : 0.35 + this.recoil * 8
    }
  }

  /**
   * Computes the exact world-space position matching the 3D blaster's barrel muzzle tip
   * on screen so first-person laser beams visibly erupt straight from the gun instead of the camera eye.
   */
  getWorldMuzzlePos(worldCamera: THREE.PerspectiveCamera, scopedIn: boolean): [number, number, number] {
    worldCamera.updateMatrixWorld()
    const d = 0.85
    let lx: number
    let ly: number
    if (scopedIn) {
      lx = 0.04
      ly = -0.11
    } else {
      const vx = this.rig.position.x + this.muzzleFlash.position.x
      const vy = this.rig.position.y + this.muzzleFlash.position.y
      const vz = this.rig.position.z + this.muzzleFlash.position.z
      const worldTan = Math.tan(THREE.MathUtils.degToRad(worldCamera.fov * 0.5))
      const vmTan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))
      const scale = (worldTan / Math.max(0.01, vmTan)) * (d / Math.max(0.25, -vz))
      lx = vx * scale
      ly = vy * scale
    }
    const worldPt = new THREE.Vector3(lx, ly, -d).applyMatrix4(worldCamera.matrixWorld)
    return [worldPt.x, worldPt.y, worldPt.z]
  }

  dispose(): void {
    this.screenTex.dispose()
    for (const m of this.handMats) m.dispose()
  }
}
