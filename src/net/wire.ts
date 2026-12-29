import { HUMAN_MAX_HP, MAX_ARMOR } from '../game/engine'
import { ARENA_MAPS, isMultiplayerMap } from '../game/maps'
import {
  BOT_CLASS_SPECS,
  type BeamEvent,
  type BotArchetype,
  type GameMode,
  type MapId,
  type MatchSnapshot,
  type PickupState,
  type PlayerInput,
  type PlayerState,
  type Stance,
  type Team,
  type Vec3,
  type WeaponId,
} from '../game/types'

// Append only: the index (plus one) rides in flag bits 10-13.
const ARCHETYPE_ORDER: BotArchetype[] = ['flanker', 'mirror_sniper', 'anchor', 'entry', 'scout', 'pro_ace', 'medic', 'rusher']

/** Strict Freebuff Sites Realtime frame budget: <= 12 KiB (under 16 KiB hard limit). */
export const FRAME_BYTES = 12_000
/** Flush interval: 75 ms (~13.3 Hz, inside 12-15 Hz target and well under 20 fps limit). */
export const FLUSH_MS = 75
export const MAX_PLAYERS = 10
export const MAX_CHAT_LEN = 140
export const CHAT_COOLDOWN_MS = 1500
export const KEYFRAME_INTERVAL_MS = 2000

const encoder = new TextEncoder()

export function utf8Bytes(obj: unknown): number {
  return encoder.encode(JSON.stringify(obj)).length
}

/** Quantized peer input packet (~80-115 bytes JSON, strictly <= 128 bytes). */
export type CompactInputPacket = [
  f: number, // forward * 100
  s: number, // strafe * 100
  y: number, // yaw * 1000
  p: number, // pitch * 1000
  bits: number, // bit0..7: jump|sprint|slide|fire|ads|reload|useQ|useE; bit8..9: stance (0=stand,1=crouch,2=prone)
  slot: 0 | 1 | 2 | 3,
]

export function packInput(inp: PlayerInput): CompactInputPacket {
  let bits = 0
  if (inp.jump) bits |= 1
  if (inp.sprint) bits |= 2
  if (inp.slide) bits |= 4
  if (inp.fire) bits |= 8
  if (inp.ads) bits |= 16
  if (inp.reload) bits |= 32
  if (inp.useQ) bits |= 64
  if (inp.useE) bits |= 128
  if (inp.stance === 'crouch') bits |= 256
  else if (inp.stance === 'prone') bits |= 512
  return [
    Math.round(inp.forward * 100),
    Math.round(inp.strafe * 100),
    Math.round(inp.yaw * 1000),
    Math.round(inp.pitch * 1000),
    bits,
    inp.loadoutSlot,
  ]
}

export function unpackInput(pkt: CompactInputPacket): PlayerInput {
  const [f, s, y, p, bits, slot] = pkt
  const stance: Stance = bits & 512 ? 'prone' : bits & 256 ? 'crouch' : 'stand'
  return {
    forward: Math.max(-1, Math.min(1, f / 100)),
    strafe: Math.max(-1, Math.min(1, s / 100)),
    yaw: y / 1000,
    pitch: Math.max(-1.42, Math.min(1.42, p / 1000)),
    stance,
    jump: Boolean(bits & 1),
    sprint: Boolean(bits & 2),
    slide: Boolean(bits & 4),
    fire: Boolean(bits & 8),
    ads: Boolean(bits & 16),
    reload: Boolean(bits & 32),
    useQ: Boolean(bits & 64),
    useE: Boolean(bits & 128),
    loadoutSlot: slot === 1 || slot === 2 || slot === 3 ? slot : 0,
  }
}

/** Quantized player state tuple for 13 Hz delta snapshots. */
export type CompactPlayer = [
  id: string,
  name: string,
  team: 0 | 1,
  bot: 0 | 1,
  x: number,
  y: number,
  z: number,
  yaw: number,
  pitch: number,
  vest: number,
  armor: number,
  disabled: number, // tenths of sec
  weapon: WeaponId,
  ammo: number,
  flags: number, // bit0..7 + bit8=crouch, bit9=prone, bits10..13=bot archetype
  tags: number,
  tagged: number,
  bankshots: number,
  obj: number,
]

export type CompactBeam = [
  id: number,
  shooterId: string,
  team: 0 | 1,
  weapon: WeaponId,
  bank: 0 | 1,
  pts: number[],
]

export interface DeltaFrame {
  k: 'd'
  tick: number
  t: number
  sc: number
  sm: number
  tr: number
  fin: 0 | 1
  win: Team | 'draw' | null
  sa: number
  pkm: number // pickup active bitmask
  p: CompactPlayer[]
  b: CompactBeam[]
  fl?: [number, number, number, number, string | null, number, number, number, number, string | null]
  ko?: [number, number, number, number, number, string, number, 0 | 1, 0 | 1 | 2]
  dm?: Array<[string, number, 0 | 1 | 2, 0 | 1]>
}

export interface KeyframeMessage {
  k: 'kf'
  mapId: MapId
  mode: GameMode
  tick: number
  t: number
  sc: number
  sm: number
  sl: number
  tr: number
  fin: 0 | 1
  win: Team | 'draw' | null
  sa: number
  pkm: number
  p: CompactPlayer[]
  flags: MatchSnapshot['flags']
  koth: MatchSnapshot['koth']
  dom: MatchSnapshot['domZones']
  bar: MatchSnapshot['barriers']
  kf: MatchSnapshot['killFeed']
}

export function packPickupMask(pickups: PickupState[]): number {
  let mask = 0
  for (let i = 0; i < Math.min(30, pickups.length); i++) {
    if (pickups[i].active) mask |= 1 << i
  }
  return mask
}

export function packPlayer(p: PlayerState): CompactPlayer {
  let flags = 0
  if (p.ads) flags |= 1
  if (p.sprinting) flags |= 2
  if (p.slidingTimer > 0) flags |= 4
  if (p.overdriveTimer > 0) flags |= 8
  if (p.invulnTimer > 0) flags |= 16
  if (p.radarActiveTimer > 0) flags |= 32
  if (p.carryingFlag === 'cyan') flags |= 64
  if (p.carryingFlag === 'magenta') flags |= 128
  if (p.stance === 'crouch') flags |= 256
  else if (p.stance === 'prone') flags |= 512
  if (p.isBot && p.archetype) {
    const aIdx = ARCHETYPE_ORDER.indexOf(p.archetype)
    if (aIdx >= 0) flags |= (aIdx + 1) << 10
  }
  return [
    p.id,
    p.name.slice(0, 16),
    p.team === 'cyan' ? 0 : 1,
    p.isBot ? 1 : 0,
    Math.round(p.x * 100),
    Math.round(p.y * 100),
    Math.round(p.z * 100),
    Math.round(p.yaw * 1000),
    Math.round(p.pitch * 1000),
    Math.round(p.vestEnergy),
    Math.round(p.armor),
    Math.round(p.disabledTimer * 10),
    p.weapon,
    p.ammo,
    flags,
    p.stats.tags,
    p.stats.tagged,
    p.stats.bankshots,
    Math.round(p.stats.objectiveScore),
  ]
}

export function packKeyframe(snap: MatchSnapshot): KeyframeMessage {
  return {
    k: 'kf',
    mapId: isMultiplayerMap(snap.mapId) ? snap.mapId : 'cyber-maze',
    mode: snap.mode,
    tick: snap.tick,
    t: Math.round(snap.timeSec * 100) / 100,
    sc: snap.scoreCyan,
    sm: snap.scoreMagenta,
    sl: snap.scoreLimit,
    tr: Math.round(snap.timeRemaining * 10) / 10,
    fin: snap.finished ? 1 : 0,
    win: snap.winner,
    sa: Math.round(snap.shieldAngle * 1000),
    pkm: packPickupMask(snap.pickups),
    p: snap.players.slice(0, MAX_PLAYERS).map(packPlayer),
    flags: snap.flags,
    koth: snap.koth,
    dom: snap.domZones,
    bar: snap.barriers.slice(0, 8),
    kf: snap.killFeed.slice(0, 5),
  }
}

export function unpackKeyframe(kf: KeyframeMessage): MatchSnapshot {
  const players: PlayerState[] = kf.p.map((cp) => {
    const [
      id,
      name,
      teamBit,
      botBit,
      x,
      y,
      z,
      yaw,
      pitch,
      vest,
      armor,
      disabledTenths,
      weapon,
      ammo,
      flags,
      tags,
      tagged,
      bankshots,
      obj,
    ] = cp
    const team: Team = teamBit === 0 ? 'cyan' : 'magenta'
    const carryingFlag: Team | null = flags & 64 ? 'cyan' : flags & 128 ? 'magenta' : null
    const stance: Stance = flags & 512 ? 'prone' : flags & 256 ? 'crouch' : 'stand'
    const archBits = (flags >> 10) & 15
    const archetype = botBit === 1 && archBits >= 1 && archBits <= ARCHETYPE_ORDER.length ? ARCHETYPE_ORDER[archBits - 1] : undefined
    const spec = botBit === 1 ? BOT_CLASS_SPECS[archetype ?? 'entry'] : null
    return {
      id,
      name,
      team,
      isBot: botBit === 1,
      archetype,
      rank: 'Gold I',
      pingMs: 24,
      x: x / 100,
      y: y / 100,
      z: z / 100,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: yaw / 1000,
      pitch: pitch / 1000,
      stance,
      grounded: true,
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      sprinting: Boolean(flags & 2),
      slidingTimer: flags & 4 ? 0.2 : 0,
      slideCooldown: 0,
      dashTimer: 0,
      dashDir: [0, 0, -1],
      empSlowTimer: 0,
      armor,
      // People have the engine's human health and armor; bots their class's.
      maxArmor: spec ? spec.maxArmor : MAX_ARMOR,
      vestEnergy: vest,
      maxVestEnergy: spec ? spec.maxHp : HUMAN_MAX_HP,
      vestState: disabledTenths > 0 ? 'disabled' : 'active',
      disabledTimer: disabledTenths / 10,
      invulnTimer: flags & 16 ? 0.5 : 0,
      lastHitTime: -10,
      lastHitBy: null,
      lastHitFrom: null,
      weapon,
      loadoutSlot: 0,
      loadoutWeapons: ['pulse-carbine', 'helios-dmr', 'rail-lance'],
      pickupWeapon: null,
      pickupAmmo: 0,
      abilityQ: 'phase-dash',
      abilityE: 'med-stim',
      ammo,
      reloadTimer: 0,
      fireCooldown: 0,
      burstRemaining: 0,
      burstTimer: 0,
      ads: Boolean(flags & 1),
      cooldownQ: 0,
      cooldownE: 0,
      radarActiveTimer: flags & 32 ? 2.0 : 0,
      overdrive: flags & 8 ? 50 : 0,
      overdriveTimer: flags & 8 ? 3.0 : 0,
      vestColorHex: team === 'cyan' ? 0x00f5ff : 0xff2846,
      blasterSkin: 'carbon-obsidian',
      carryingFlag,
      stats: {
        tags,
        tagged,
        assists: 0,
        bankshots,
        objectiveScore: obj,
        pickupsCollected: 0,
        shotsFired: tags * 4,
        shotsHit: tags * 2,
        damageDealt: tags * 120,
        streak: 0,
        bestStreak: 0,
        survivalSec: kf.t,
        stuckRecoveries: 0,
      },
    }
  })

  const mapDef = ARENA_MAPS[kf.mapId]
  const pickups: PickupState[] = mapDef.pickups.map((pk, idx) => ({
    id: pk.id,
    kind: pk.kind,
    label: pk.label,
    x: pk.pos[0],
    y: pk.pos[1],
    z: pk.pos[2],
    weaponId: pk.weaponId,
    active: Boolean(kf.pkm & (1 << idx)),
    respawnTimer: 0,
    respawnSec: pk.respawnSec,
  }))

  return {
    tick: kf.tick,
    timeSec: kf.t,
    mapId: kf.mapId,
    mode: kf.mode,
    scoreCyan: kf.sc,
    scoreMagenta: kf.sm,
    scoreLimit: kf.sl,
    timeRemaining: kf.tr,
    finished: kf.fin === 1,
    winner: kf.win,
    players,
    pickups,
    barriers: kf.bar,
    sniperLasers: [],
    bolts: [],
    flags: kf.flags,
    koth: kf.koth,
    domZones: kf.dom,
    shieldAngle: kf.sa / 1000,
    killFeed: kf.kf,
  }
}

export function packBeam(beam: BeamEvent): CompactBeam {
  const pts: number[] = []
  for (let i = 0; i < beam.segments.length; i++) {
    const seg = beam.segments[i]
    if (i === 0) pts.push(Math.round(seg.from[0] * 100), Math.round(seg.from[1] * 100), Math.round(seg.from[2] * 100))
    pts.push(Math.round(seg.to[0] * 100), Math.round(seg.to[1] * 100), Math.round(seg.to[2] * 100))
  }
  return [beam.id, beam.shooterId, beam.team === 'cyan' ? 0 : 1, beam.weapon, beam.isBankshot ? 1 : 0, pts]
}

export function unpackBeam(cb: CompactBeam, nowSec: number): BeamEvent {
  const [id, shooterId, teamBit, weapon, bank, pts] = cb
  const segments: BeamEvent['segments'] = []
  for (let i = 0; i + 5 < pts.length; i += 3) {
    const from: Vec3 = [pts[i] / 100, pts[i + 1] / 100, pts[i + 2] / 100]
    const to: Vec3 = [pts[i + 3] / 100, pts[i + 4] / 100, pts[i + 5] / 100]
    segments.push({ from, to, bounceIndex: i / 3 })
  }
  const team: Team = teamBit === 0 ? 'cyan' : 'magenta'
  const last = segments[segments.length - 1]
  return {
    id,
    shooterId,
    team,
    weapon,
    color: bank ? 0xffe600 : team === 'cyan' ? 0x00f5ff : 0xff3248,
    segments,
    hitPoint: last ? last.to : null,
    hitKind: last ? 'wall' : 'none',
    isBankshot: Boolean(bank),
    createdAt: nowSec,
  }
}

export function buildBoundedDeltaFrame(snap: MatchSnapshot, recentBeams: BeamEvent[]): DeltaFrame {
  const frame: DeltaFrame = {
    k: 'd',
    tick: snap.tick,
    t: Math.round(snap.timeSec * 100) / 100,
    sc: snap.scoreCyan,
    sm: snap.scoreMagenta,
    tr: Math.round(snap.timeRemaining * 10) / 10,
    fin: snap.finished ? 1 : 0,
    win: snap.winner,
    sa: Math.round(snap.shieldAngle * 1000),
    pkm: packPickupMask(snap.pickups),
    p: snap.players.slice(0, MAX_PLAYERS).map(packPlayer),
    b: recentBeams.slice(-14).map(packBeam),
  }

  if (snap.mode === 'ctf') {
    const fc = snap.flags.cyan
    const fm = snap.flags.magenta
    frame.fl = [
      fc.status === 'home' ? 0 : fc.status === 'carried' ? 1 : 2,
      Math.round(fc.x * 100),
      Math.round(fc.y * 100),
      Math.round(fc.z * 100),
      fc.carrierId,
      fm.status === 'home' ? 0 : fm.status === 'carried' ? 1 : 2,
      Math.round(fm.x * 100),
      Math.round(fm.y * 100),
      Math.round(fm.z * 100),
      fm.carrierId,
    ]
  } else if (snap.mode === 'koth') {
    const k = snap.koth
    frame.ko = [
      k.activeIndex,
      Math.round(k.x * 100),
      Math.round(k.y * 100),
      Math.round(k.z * 100),
      Math.round(k.timeRemaining * 10) / 10,
      k.label,
      k.radius,
      k.contested ? 1 : 0,
      k.controller === 'cyan' ? 1 : k.controller === 'magenta' ? 2 : 0,
    ]
  } else if (snap.mode === 'dom') {
    frame.dm = snap.domZones.map((z) => [
      z.id,
      Math.round(z.progress),
      z.owner === 'cyan' ? 1 : z.owner === 'magenta' ? 2 : 0,
      z.contested ? 1 : 0,
    ])
  }

  while (frame.b.length > 0 && utf8Bytes(frame) > FRAME_BYTES) {
    frame.b.shift()
  }
  return frame
}

const BANNED_WORDS = ['fuck', 'shit', 'bitch', 'cunt', 'nigger', 'faggot', 'retard', 'slut']

export function sanitizeChatText(raw: string): string {
  let clean = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_CHAT_LEN)
  for (const w of BANNED_WORDS) {
    clean = clean.replace(new RegExp(`\\b${w}\\b`, 'gi'), '***')
  }
  return clean
}
