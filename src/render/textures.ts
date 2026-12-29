import * as THREE from 'three'

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  return [c, ctx]
}

function finalizeTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeatX, repeatY)
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}

export interface ArenaTextures {
  floor: THREE.CanvasTexture
  wall: THREE.CanvasTexture
  pillar: THREE.CanvasTexture
  bridge: THREE.CanvasTexture
  ramp: THREE.CanvasTexture
  sniperDeck: THREE.CanvasTexture
  mirror: THREE.CanvasTexture
  jumpPad: THREE.CanvasTexture
  shield: THREE.CanvasTexture
  crate: THREE.CanvasTexture
  container: THREE.CanvasTexture
  concrete: THREE.CanvasTexture
  grate: THREE.CanvasTexture
  dispose(): void
}

/** Campaign arena surfaces: cargo crates, corrugated containers, concrete, catwalk grating. */
function createCampaignTextures(): { crate: THREE.CanvasTexture; container: THREE.CanvasTexture; concrete: THREE.CanvasTexture; grate: THREE.CanvasTexture } {
  // Crate: framed panels with a stencil stripe (tinted per material).
  const [cc, cctx] = makeCanvas(256, 256)
  cctx.fillStyle = '#a7a39a'
  cctx.fillRect(0, 0, 256, 256)
  cctx.fillStyle = '#8f8a80'
  for (let y = 0; y < 256; y += 32) cctx.fillRect(0, y, 256, 3)
  cctx.strokeStyle = '#6c675e'
  cctx.lineWidth = 14
  cctx.strokeRect(7, 7, 242, 242)
  cctx.lineWidth = 9
  cctx.beginPath()
  cctx.moveTo(14, 14)
  cctx.lineTo(242, 242)
  cctx.stroke()
  cctx.fillStyle = 'rgba(30, 30, 30, 0.55)'
  cctx.fillRect(40, 104, 176, 18)
  const crate = finalizeTexture(cc, 1, 1)

  // Container: vertical corrugation with a top rail.
  const [kc, kctx] = makeCanvas(256, 256)
  kctx.fillStyle = '#b8b3ab'
  kctx.fillRect(0, 0, 256, 256)
  for (let x = 0; x < 256; x += 16) {
    const g = kctx.createLinearGradient(x, 0, x + 16, 0)
    g.addColorStop(0, 'rgba(0,0,0,0.22)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.18)')
    g.addColorStop(1, 'rgba(0,0,0,0.22)')
    kctx.fillStyle = g
    kctx.fillRect(x, 0, 16, 256)
  }
  kctx.fillStyle = 'rgba(20,20,20,0.45)'
  kctx.fillRect(0, 0, 256, 10)
  kctx.fillRect(0, 246, 256, 10)
  const container = finalizeTexture(kc, 1, 1)

  // Concrete: speckled slabs with expansion joints.
  const [oc, octx] = makeCanvas(256, 256)
  octx.fillStyle = '#6d7077'
  octx.fillRect(0, 0, 256, 256)
  let seed = 7
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let i = 0; i < 1400; i++) {
    const v = 90 + Math.floor(rnd() * 50)
    octx.fillStyle = `rgba(${v},${v + 2},${v + 6},0.5)`
    octx.fillRect(rnd() * 256, rnd() * 256, 2, 2)
  }
  octx.fillStyle = 'rgba(25,27,32,0.6)'
  octx.fillRect(0, 0, 256, 3)
  octx.fillRect(0, 0, 3, 256)
  octx.fillStyle = 'rgba(255, 200, 60, 0.35)'
  octx.fillRect(0, 124, 256, 3)
  const concrete = finalizeTexture(oc, 1, 1)

  // Grate: steel grid with glowing edge.
  const [gc, gctx] = makeCanvas(256, 256)
  gctx.fillStyle = '#20283a'
  gctx.fillRect(0, 0, 256, 256)
  gctx.strokeStyle = '#4a5878'
  gctx.lineWidth = 5
  for (let p = 0; p <= 256; p += 32) {
    gctx.beginPath()
    gctx.moveTo(p, 0)
    gctx.lineTo(p, 256)
    gctx.moveTo(0, p)
    gctx.lineTo(256, p)
    gctx.stroke()
  }
  gctx.strokeStyle = 'rgba(0, 236, 255, 0.45)'
  gctx.lineWidth = 4
  gctx.strokeRect(2, 2, 252, 252)
  const grate = finalizeTexture(gc, 1, 1)
  return { crate, container, concrete, grate }
}

/** Generates crisp, high-contrast 512x512 procedural architectural textures at startup. */
export function createArenaTextures(): ArenaTextures {
  // 1. Bright slate-carbon floor with clear tactical grid & geometric corner accents
  const [fc, fctx] = makeCanvas(512, 512)
  fctx.fillStyle = '#1b243c'
  fctx.fillRect(0, 0, 512, 512)
  // Subtle recessed inner tile plate for sharp architectural clarity
  fctx.fillStyle = '#1f2a46'
  fctx.fillRect(14, 14, 484, 484)
  fctx.strokeStyle = 'rgba(255, 255, 255, 0.05)'
  fctx.lineWidth = 2
  for (let i = -512; i < 1024; i += 32) {
    fctx.beginPath()
    fctx.moveTo(i, 0)
    fctx.lineTo(i + 512, 512)
    fctx.stroke()
  }
  // Sub-grid dividers
  fctx.strokeStyle = 'rgba(92, 168, 255, 0.25)'
  fctx.lineWidth = 2
  for (let p = 128; p < 512; p += 128) {
    fctx.beginPath()
    fctx.moveTo(p, 0)
    fctx.lineTo(p, 512)
    fctx.moveTo(0, p)
    fctx.lineTo(512, p)
    fctx.stroke()
  }
  // Crisp outer glowing tile seam
  fctx.strokeStyle = 'rgba(0, 236, 255, 0.55)'
  fctx.lineWidth = 4
  fctx.strokeRect(2, 2, 508, 508)
  // Corner L-brackets
  fctx.fillStyle = '#00f5ff'
  fctx.fillRect(4, 4, 24, 6)
  fctx.fillRect(4, 4, 6, 24)
  fctx.fillStyle = '#ff48df'
  fctx.fillRect(484, 502, 24, 6)
  fctx.fillRect(502, 484, 6, 24)
  const floor = finalizeTexture(fc, 1, 1)

  // 2. Crisp illuminated slate-titanium wall panels with beveled seams & LED strips
  const [wc, wctx] = makeCanvas(512, 512)
  const wg = wctx.createLinearGradient(0, 0, 0, 512)
  wg.addColorStop(0, '#2e3c62')
  wg.addColorStop(0.5, '#243050')
  wg.addColorStop(1, '#1d2742')
  wctx.fillStyle = wg
  wctx.fillRect(0, 0, 512, 512)
  // Crisp beveled panel framing
  wctx.strokeStyle = '#3f5282'
  wctx.lineWidth = 6
  wctx.strokeRect(8, 8, 496, 240)
  wctx.strokeRect(8, 264, 496, 240)
  // Top & bottom architectural accent grooves
  wctx.fillStyle = 'rgba(0, 245, 255, 0.32)'
  wctx.fillRect(0, 108, 512, 8)
  wctx.fillStyle = 'rgba(255, 72, 223, 0.28)'
  wctx.fillRect(0, 396, 512, 10)
  // Geometric tactical chevrons
  wctx.fillStyle = 'rgba(130, 210, 255, 0.16)'
  for (let x = 24; x < 480; x += 84) {
    wctx.beginPath()
    wctx.moveTo(x, 380)
    wctx.lineTo(x + 38, 336)
    wctx.lineTo(x + 62, 336)
    wctx.lineTo(x + 24, 380)
    wctx.closePath()
    wctx.fill()
  }
  // Panel rivets
  wctx.fillStyle = '#5d73aa'
  for (const rx of [28, 484]) {
    for (const ry of [28, 224, 286, 484]) {
      wctx.beginPath()
      wctx.arc(rx, ry, 5, 0, Math.PI * 2)
      wctx.fill()
    }
  }
  const wall = finalizeTexture(wc, 1, 1)

  // 3. High-contrast structural pillar with yellow-black tactical hazard band
  const [pc, pctx] = makeCanvas(512, 512)
  pctx.fillStyle = '#2d3b5f'
  pctx.fillRect(0, 0, 512, 512)
  pctx.strokeStyle = '#4a5f94'
  pctx.lineWidth = 6
  pctx.strokeRect(10, 10, 492, 492)
  // Glowing vertical cyan center channel
  pctx.fillStyle = 'rgba(0, 245, 255, 0.5)'
  pctx.fillRect(244, 20, 24, 310)
  // High-visibility hazard stripe near bottom
  pctx.save()
  pctx.beginPath()
  pctx.rect(0, 355, 512, 72)
  pctx.clip()
  pctx.fillStyle = '#1b2238'
  pctx.fillRect(0, 355, 512, 72)
  pctx.fillStyle = 'rgba(255, 230, 0, 0.72)'
  for (let i = -128; i < 640; i += 64) {
    pctx.beginPath()
    pctx.moveTo(i, 428)
    pctx.lineTo(i + 28, 428)
    pctx.lineTo(i + 62, 355)
    pctx.lineTo(i + 34, 355)
    pctx.closePath()
    pctx.fill()
  }
  pctx.restore()
  const pillar = finalizeTexture(pc, 1, 1)

  // 4. Catwalk / Bridge perforated steel grate
  const [bc, bctx] = makeCanvas(256, 256)
  bctx.fillStyle = '#283659'
  bctx.fillRect(0, 0, 256, 256)
  bctx.strokeStyle = 'rgba(0, 245, 255, 0.48)'
  bctx.lineWidth = 4
  bctx.strokeRect(2, 2, 252, 252)
  bctx.fillStyle = '#151d33'
  for (let y = 20; y < 240; y += 36) {
    for (let x = 20; x < 240; x += 36) {
      bctx.fillRect(x, y, 18, 18)
    }
  }
  const bridge = finalizeTexture(bc, 1, 1)

  // 5. Walkable Ramp with luminous upward tread chevrons so ramps read immediately!
  const [rc, rctx] = makeCanvas(256, 256)
  rctx.fillStyle = '#26355a'
  rctx.fillRect(0, 0, 256, 256)
  rctx.strokeStyle = '#476199'
  rctx.lineWidth = 4
  rctx.strokeRect(4, 4, 248, 248)
  for (let y = 24; y < 256; y += 64) {
    rctx.fillStyle = 'rgba(0, 245, 255, 0.45)'
    rctx.fillRect(18, y, 220, 8)
    rctx.fillStyle = 'rgba(255, 230, 0, 0.35)'
    rctx.fillRect(18, y + 14, 220, 4)
  }
  const ramp = finalizeTexture(rc, 1, 1)

  // 6. Elevated Sniper Watchtower Deck tile (gold-rimmed tactical carbon plate)
  const [sdc, sdctx] = makeCanvas(256, 256)
  sdctx.fillStyle = '#253252'
  sdctx.fillRect(0, 0, 256, 256)
  sdctx.strokeStyle = 'rgba(255, 230, 0, 0.65)'
  sdctx.lineWidth = 4
  sdctx.strokeRect(4, 4, 248, 248)
  sdctx.strokeStyle = 'rgba(0, 245, 255, 0.3)'
  sdctx.lineWidth = 2
  sdctx.beginPath()
  sdctx.moveTo(0, 128)
  sdctx.lineTo(256, 128)
  sdctx.moveTo(128, 0)
  sdctx.lineTo(128, 256)
  sdctx.stroke()
  sdctx.strokeStyle = 'rgba(255, 230, 0, 0.5)'
  sdctx.beginPath()
  sdctx.arc(128, 128, 44, 0, Math.PI * 2)
  sdctx.stroke()
  const sniperDeck = finalizeTexture(sdc, 1, 1)

  // 7. Chrome Mirror Ricochet Wall texture
  const [mc, mctx] = makeCanvas(512, 512)
  const mg = mctx.createLinearGradient(0, 0, 512, 512)
  mg.addColorStop(0, '#d8fbff')
  mg.addColorStop(0.28, '#6fa5d4')
  mg.addColorStop(0.5, '#ffffff')
  mg.addColorStop(0.74, '#5a8bbd')
  mg.addColorStop(1, '#baf6ff')
  mctx.fillStyle = mg
  mctx.fillRect(0, 0, 512, 512)
  mctx.fillStyle = 'rgba(255,255,255,0.58)'
  mctx.beginPath()
  mctx.moveTo(75, 0)
  mctx.lineTo(185, 0)
  mctx.lineTo(0, 185)
  mctx.lineTo(0, 75)
  mctx.closePath()
  mctx.fill()
  mctx.beginPath()
  mctx.moveTo(350, 0)
  mctx.lineTo(425, 0)
  mctx.lineTo(0, 425)
  mctx.lineTo(0, 350)
  mctx.closePath()
  mctx.fill()
  mctx.strokeStyle = 'rgba(255, 230, 0, 0.92)'
  mctx.lineWidth = 10
  mctx.strokeRect(12, 12, 488, 488)
  mctx.strokeStyle = 'rgba(0, 245, 255, 0.9)'
  mctx.lineWidth = 5
  mctx.beginPath()
  mctx.moveTo(200, 256)
  mctx.lineTo(256, 200)
  mctx.lineTo(312, 256)
  mctx.lineTo(256, 312)
  mctx.closePath()
  mctx.stroke()
  const mirror = finalizeTexture(mc, 1, 1)

  // 8. Jump Pad texture
  const [jc, jctx] = makeCanvas(256, 256)
  jctx.fillStyle = '#0d2236'
  jctx.fillRect(0, 0, 256, 256)
  for (const [r, col, w] of [
    [118, '#00f5ff', 9],
    [90, '#6dff3b', 7],
    [60, '#ffe600', 5],
  ] as const) {
    jctx.strokeStyle = col
    jctx.lineWidth = w
    jctx.beginPath()
    jctx.arc(128, 128, r, 0, Math.PI * 2)
    jctx.stroke()
  }
  jctx.strokeStyle = '#ffffff'
  jctx.lineWidth = 10
  jctx.lineCap = 'round'
  for (const cy of [154, 118]) {
    jctx.beginPath()
    jctx.moveTo(86, cy + 16)
    jctx.lineTo(128, cy - 18)
    jctx.lineTo(170, cy + 16)
    jctx.stroke()
  }
  const jumpPad = finalizeTexture(jc, 1, 1)

  // 9. Holographic Aegis Shield hex-grid texture
  const [sc, sctx] = makeCanvas(128, 128)
  sctx.clearRect(0, 0, 128, 128)
  sctx.fillStyle = 'rgba(255,255,255,0.2)'
  sctx.fillRect(0, 0, 128, 128)
  sctx.strokeStyle = 'rgba(255,255,255,0.82)'
  sctx.lineWidth = 2
  const step = 24
  for (let y = 0; y <= 128; y += step) {
    sctx.beginPath()
    sctx.moveTo(0, y)
    sctx.lineTo(128, y)
    sctx.stroke()
  }
  for (let x = 0; x <= 128; x += step) {
    sctx.beginPath()
    sctx.moveTo(x, 0)
    sctx.lineTo(x, 128)
    sctx.stroke()
  }
  const shield = finalizeTexture(sc, 2, 2)

  const campaign = createCampaignTextures()
  return {
    floor,
    wall,
    pillar,
    bridge,
    ramp,
    sniperDeck,
    mirror,
    jumpPad,
    shield,
    ...campaign,
    dispose() {
      campaign.crate.dispose()
      campaign.container.dispose()
      campaign.concrete.dispose()
      campaign.grate.dispose()
      floor.dispose()
      wall.dispose()
      pillar.dispose()
      bridge.dispose()
      ramp.dispose()
      sniperDeck.dispose()
      mirror.dispose()
      jumpPad.dispose()
      shield.dispose()
    },
  }
}

export function createSectorSignTexture(label: string, colorHex: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 112)
  const hex = '#' + colorHex.toString(16).padStart(6, '0')
  ctx.fillStyle = 'rgba(14, 20, 42, 0.92)'
  ctx.fillRect(0, 0, 512, 112)
  ctx.strokeStyle = hex
  ctx.lineWidth = 6
  ctx.strokeRect(4, 4, 504, 104)
  ctx.fillStyle = hex
  ctx.fillRect(14, 16, 12, 80)
  ctx.font = '900 34px "Inter", "Segoe UI", system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = hex
  ctx.shadowBlur = 14
  ctx.fillStyle = '#ffffff'
  ctx.fillText(label, 264, 58)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

export function createNameTagTexture(name: string, teamHex: number, isHuman: boolean): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 54)
  const hex = '#' + teamHex.toString(16).padStart(6, '0')
  ctx.clearRect(0, 0, 256, 54)
  ctx.fillStyle = 'rgba(10, 16, 34, 0.84)'
  ctx.beginPath()
  ctx.roundRect(12, 6, 232, 42, 10)
  ctx.fill()
  ctx.strokeStyle = hex
  ctx.lineWidth = 2.5
  ctx.stroke()
  ctx.fillStyle = hex
  ctx.beginPath()
  ctx.arc(32, 27, 6, 0, Math.PI * 2)
  ctx.fill()
  ctx.font = '700 22px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = isHuman ? '#ffffff' : '#e6f4ff'
  ctx.fillText(name.slice(0, 15), 48, 28)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

export function createPickupLabelTexture(label: string, colorHex: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 48)
  const hex = '#' + colorHex.toString(16).padStart(6, '0')
  ctx.clearRect(0, 0, 256, 48)
  ctx.fillStyle = 'rgba(10, 16, 34, 0.86)'
  ctx.beginPath()
  ctx.roundRect(8, 4, 240, 40, 8)
  ctx.fill()
  ctx.strokeStyle = hex
  ctx.lineWidth = 2.5
  ctx.stroke()
  ctx.font = '800 18px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffffff'
  ctx.fillText(label.slice(0, 18), 128, 25)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}
