export type Vec3 = [number, number, number]

export type Team = 'cyan' | 'magenta'

export type GameMode = 'tdm' | 'ctf' | 'koth' | 'dom'

export type CampaignDifficulty = 'normal' | 'heroic' | 'legendary'

export type StoryStageKind = 'reach' | 'clear' | 'hold' | 'boss' | 'extract' | 'capture' | 'escort' | 'survive'

/** Multiplayer arenas (the map vote, map boards and the wire format use these). */
export type MapId = 'cyber-maze' | 'prism-vault' | 'skyline-deck' | 'reactor-core'

/** Hand-built campaign arenas. They are only played in story missions. */
export type CampaignMapId =
  | 'dockside-warehouse'
  | 'mirror-arcade'
  | 'rooftop-run'
  | 'reactor-depths'
  | 'stadium-lanes'
  | 'apex-arena'

export type ArenaId = MapId | CampaignMapId

export type Stance = 'stand' | 'crouch' | 'prone'

export type WeaponId =
  | 'pulse-carbine'
  | 'prism-scatter'
  | 'rail-lance'
  | 'helios-dmr'
  | 'arc-smg'
  | 'ricochet-disk'
  | 'nova-burst'
  | 'hyperion-cannon'

export type AbilityId = 'phase-dash' | 'med-stim' | 'pulse-radar' | 'aegis-barrier'

export type PickupKind = 'armor' | 'overshield' | 'medcell' | 'overdrive' | 'ammo' | 'weapon'

/**
 * Bot roles. Ids are kept from the first release so saves and the wire format stay stable:
 * flanker = Scout, mirror_sniper = Sniper, anchor = Heavy, entry = Trooper,
 * scout = Tactician, pro_ace = Captain, medic = Medic, rusher = Rusher.
 */
export type BotArchetype = 'flanker' | 'mirror_sniper' | 'anchor' | 'entry' | 'scout' | 'pro_ace' | 'medic' | 'rusher'

export interface BotClassSpec {
  roleLabel: string
  maxHp: number
  startArmor: number
  maxArmor: number
  speedMul: number
  scaleX: number
  scaleY: number
  accentHex: number
}

export const BOT_CLASS_SPECS: Record<BotArchetype, BotClassSpec> = {
  // Scout: fast and fragile, flanks.
  flanker: {
    roleLabel: 'SCOUT',
    maxHp: 80,
    startArmor: 0,
    maxArmor: 0,
    speedMul: 0.98,
    scaleX: 0.92,
    scaleY: 0.97,
    accentHex: 0xff8c2b,
  },
  // Sniper: long range, holds an angle, charges every shot with a visible laser.
  mirror_sniper: {
    roleLabel: 'SNIPER',
    maxHp: 95,
    startArmor: 0,
    maxArmor: 0,
    speedMul: 0.72,
    scaleX: 0.96,
    scaleY: 1.02,
    accentHex: 0xffe600,
  },
  // Heavy: slow, armored, suppresses.
  anchor: {
    roleLabel: 'HEAVY',
    maxHp: 165,
    startArmor: 60,
    maxArmor: 60,
    speedMul: 0.6,
    scaleX: 1.14,
    scaleY: 1.04,
    accentHex: 0xff5a36,
  },
  entry: {
    roleLabel: 'TROOPER',
    maxHp: 115,
    startArmor: 0,
    maxArmor: 0,
    speedMul: 0.8,
    scaleX: 1.02,
    scaleY: 1.0,
    accentHex: 0xff2846,
  },
  scout: {
    roleLabel: 'TACTICIAN',
    maxHp: 110,
    startArmor: 0,
    maxArmor: 0,
    speedMul: 0.8,
    scaleX: 0.98,
    scaleY: 1.0,
    accentHex: 0x6dff3b,
  },
  pro_ace: {
    roleLabel: 'CAPTAIN',
    maxHp: 130,
    startArmor: 0,
    maxArmor: 0,
    speedMul: 0.82,
    scaleX: 1.06,
    scaleY: 1.03,
    accentHex: 0xffd166,
  },
  // Medic: heals and recharges nearby allies. Focus it first.
  medic: {
    roleLabel: 'MEDIC',
    maxHp: 95,
    startArmor: 0,
    maxArmor: 0,
    speedMul: 0.84,
    scaleX: 0.96,
    scaleY: 0.99,
    accentHex: 0x7dffb0,
  },
  // Rusher: closes in and bursts at short range.
  rusher: {
    roleLabel: 'RUSHER',
    maxHp: 120,
    startArmor: 0,
    maxArmor: 0,
    speedMul: 0.94,
    scaleX: 1.06,
    scaleY: 1.0,
    accentHex: 0xc77dff,
  },
}

export type VestState = 'active' | 'disabled'

export type QualityTier = 'high' | 'balanced' | 'performance'

export interface WeaponDef {
  id: WeaponId
  name: string
  tagline: string
  damage: number
  pellets: number
  rpm: number
  magSize: number
  reloadSec: number
  hipSpread: number
  adsSpread: number
  adsFovMul: number
  hasScope: boolean
  moveSpeedMul: number
  range: number
  maxBounces: number
  bounceAnyWall: boolean
  pierceShield: boolean
  armorShredMul: number
  empSlowSec: number
  burstCount: number
  burstIntervalSec: number
  boltSpeed: number // 0 = hitscan laser, >0 = bouncing plasma disk-beam bolt
  color: number
  unlockXp: number
  unlockHint: string
  recoilKick: number
}

export interface AbilityDef {
  id: AbilityId
  name: string
  keyHint: string
  description: string
  cooldownSec: number
  durationSec: number
  color: number
}

export interface LoadoutPreset {
  slot: 0 | 1 | 2
  name: string
  weapon: WeaponId
  abilityQ: AbilityId
  abilityE: AbilityId
}

export interface PlayerInput {
  forward: number // -1..1
  strafe: number // -1..1
  yaw: number
  pitch: number
  stance: Stance
  jump: boolean
  sprint: boolean
  slide: boolean
  fire: boolean
  ads: boolean
  reload: boolean
  useQ: boolean
  useE: boolean
  loadoutSlot: 0 | 1 | 2 | 3 // slot 3 = map pickup power weapon when held
}

export function createIdleInput(): PlayerInput {
  return {
    forward: 0,
    strafe: 0,
    yaw: 0,
    pitch: 0,
    stance: 'stand',
    jump: false,
    sprint: false,
    slide: false,
    fire: false,
    ads: false,
    reload: false,
    useQ: false,
    useE: false,
    loadoutSlot: 0,
  }
}

export interface PlayerStats {
  tags: number
  tagged: number
  assists: number
  bankshots: number
  objectiveScore: number
  pickupsCollected: number
  shotsFired: number
  shotsHit: number
  damageDealt: number
  streak: number
  bestStreak: number
  survivalSec: number
  stuckRecoveries: number
}

export interface PlayerState {
  id: string
  name: string
  team: Team
  isBot: boolean
  archetype?: BotArchetype
  rank: string
  pingMs: number
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  yaw: number
  pitch: number
  stance: Stance
  grounded: boolean
  coyoteTimer: number
  jumpBufferTimer: number
  sprinting: boolean
  slidingTimer: number
  slideCooldown: number
  dashTimer: number
  dashDir: Vec3
  empSlowTimer: number
  armor: number
  maxArmor: number
  vestEnergy: number
  maxVestEnergy: number
  vestState: VestState
  disabledTimer: number
  invulnTimer: number
  lastHitTime: number
  lastHitBy: string | null
  lastHitFrom: Vec3 | null
  lastKilledByName?: string
  lastKilledByRole?: string
  lastKilledByWeapon?: WeaponId
  weapon: WeaponId
  loadoutSlot: 0 | 1 | 2 | 3
  loadoutWeapons: [WeaponId, WeaponId, WeaponId]
  pickupWeapon: WeaponId | null
  pickupAmmo: number
  abilityQ: AbilityId
  abilityE: AbilityId
  ammo: number
  reloadTimer: number
  fireCooldown: number
  burstRemaining: number
  burstTimer: number
  ads: boolean
  cooldownQ: number
  cooldownE: number
  radarActiveTimer: number
  overdrive: number // 0..100
  overdriveTimer: number
  vestColorHex: number
  blasterSkin: string
  carryingFlag: Team | null
  noAutoRespawn?: boolean
  isBoss?: boolean
  bossTitle?: string
  bossPhase?: 1 | 2 | 3
  bossShieldRegenDelay?: number
  /** Seconds before an arena hazard can hit this player again. */
  hazardCooldown?: number
  /** Riding a campaign jump pad's arc: no air steering until landing. */
  padFlight?: boolean
  squadTag?: string
  stats: PlayerStats
}

export interface PickupState {
  id: string
  kind: PickupKind
  label: string
  x: number
  y: number
  z: number
  weaponId?: WeaponId
  active: boolean
  respawnTimer: number
  respawnSec: number
}

export interface BeamSegment {
  from: Vec3
  to: Vec3
  bounceIndex: number
}

export interface BeamEvent {
  id: number
  shooterId: string
  team: Team
  weapon: WeaponId
  color: number
  segments: BeamSegment[]
  hitPoint: Vec3 | null
  hitKind: 'none' | 'wall' | 'mirror' | 'shield' | 'player'
  isBankshot: boolean
  createdAt: number
}

export interface DiskBolt {
  id: number
  ownerId: string
  team: Team
  x: number
  y: number
  z: number
  dx: number
  dy: number
  dz: number
  speed: number
  damage: number
  bouncesLeft: number
  bouncesDone: number
  life: number
  color: number
  trail: Vec3[]
}

export interface AegisBarrier {
  id: number
  ownerId: string
  team: Team
  x: number
  y: number
  z: number
  yaw: number
  width: number
  height: number
  hp: number
  maxHp: number
  remainingSec: number
}

export interface SniperLaserTelegraph {
  shooterId: string
  team: Team
  from: Vec3
  to: Vec3
  /** 0..1 charge of a sniper shot; the shot fires at 1. */
  charge?: number
}

/** A medic's healing tether to an ally (solo and campaign only; not sent over the wire). */
export interface HealBeam {
  healerId: string
  targetId: string
  team: Team
  from: Vec3
  to: Vec3
}

export interface HazardState {
  angle: number
  on: boolean
}

export interface RadarPulseEvent {
  id: number
  ownerId: string
  team: Team
  origin: Vec3
  radius: number
  createdAt: number
}

export interface FlagState {
  team: Team
  status: 'home' | 'carried' | 'dropped'
  x: number
  y: number
  z: number
  carrierId: string | null
  dropTimer: number
}

export interface DomZoneState {
  id: 'A' | 'B' | 'C'
  label: string
  x: number
  y: number
  z: number
  radius: number
  owner: Team | null
  capturingTeam: Team | null
  progress: number // -100 (magenta) .. 0 (neutral) .. +100 (cyan)
  contested: boolean
}

export interface KothState {
  activeIndex: number
  nextIndex: number
  zoneId: string
  label: string
  x: number
  y: number
  z: number
  radius: number
  timeRemaining: number
  controller: Team | null
  contested: boolean
}

export interface KillFeedItem {
  id: number
  at: number
  taggerId: string
  taggerName: string
  taggerTeam: Team
  victimId: string
  victimName: string
  victimTeam: Team
  weapon: WeaponId
  isBankshot: boolean
  isHeadshot: boolean
  streakLabel?: string
}

export interface ChatMessage {
  id: string
  at: number
  senderId: string
  senderName: string
  team: Team | 'all'
  text: string
  isBot?: boolean
  isSystem?: boolean
}

export type MatchEvent =
  | { type: 'beam'; beam: BeamEvent }
  | { type: 'tag'; item: KillFeedItem; pos: Vec3 }
  | {
      type: 'hit'
      shooterId: string
      victimId: string
      damage: number
      armorHit: boolean
      armorBroken: boolean
      remainingHp: number
      remainingArmor: number
      bankshot: boolean
      headshot: boolean
      pos: Vec3
      fromPos: Vec3
    }
  | { type: 'pickup'; playerId: string; kind: PickupKind; label: string; pos: Vec3 }
  | { type: 'heal'; playerId: string; hpGain: number; armorGain: number; pos: Vec3 }
  | { type: 'jumppad'; playerId: string; pos: Vec3 }
  | { type: 'dash'; playerId: string; from: Vec3; to: Vec3; team: Team }
  | { type: 'radar'; pulse: RadarPulseEvent }
  | { type: 'barrier'; barrier: AegisBarrier }
  | { type: 'objective'; team: Team; text: string; kind: 'flag_grab' | 'flag_cap' | 'flag_return' | 'zone_cap' | 'hill_shift' | 'overdrive' }
  | { type: 'chat'; msg: ChatMessage }

export interface StoryCommsMessage {
  id: string
  speaker: string
  role: string
  text: string
  tone: 'ai' | 'ally' | 'boss' | 'warning'
  remainingSec: number
  durationSec: number
}

export interface StoryBossState {
  id: string
  name: string
  title: string
  hp: number
  maxHp: number
  shield: number
  maxShield: number
  phase: 1 | 2 | 3
  /** How many phases the fight has (1 when unset). */
  phaseCount?: number
  pos: Vec3
  /** Warden shield up: the boss cannot be hurt until its guards are tagged. */
  guarded?: boolean
}

/** A secondary objective marker: capture points, the escort payload, the defended zone. */
export interface StoryMarker {
  id: string
  pos: Vec3
  label: string
  radius: number
  state: 'open' | 'active' | 'done'
  progress: number
}

export interface StoryHudState {
  missionId: string
  missionNumber: number
  missionTitle: string
  chapterTitle: string
  difficulty: CampaignDifficulty
  stageIndex: number
  totalStages: number
  stageKind: StoryStageKind
  stageLabel: string
  stageDetail: string
  progress: number
  progressText: string
  waypoint: Vec3 | null
  waypointLabel: string
  waypointRadius: number
  waypointColor: 'cyan' | 'gold' | 'crimson'
  checkpointIndex: number
  checkpointFlashSec: number
  elapsedSec: number
  parTimeSec: number
  livesRemaining: number | null
  maxLives: number | null
  enemiesRemaining: number
  alliesAlive: number
  alliesTotal: number
  boss: StoryBossState | null
  comms: StoryCommsMessage | null
  outcome: 'playing' | 'victory' | 'defeat'
  failReason?: string
  /** Extra objective markers for capture, escort and survive stages. */
  markers?: StoryMarker[]
  /** Escort payload, when the stage has one. */
  escort?: { pos: Vec3; progress: number; moving: boolean; contested: boolean } | null
  /** Objective integrity (survive / hold with a defended uplink). Hitting 0 fails the mission. */
  integrity?: { value: number; max: number; label: string } | null
  /** Countdown for survive stages, in seconds. */
  timerSec?: number | null
  /** Wave counter for survive stages. */
  wave?: { index: number; total: number } | null
}

export interface StoryMissionRecord {
  cleared: boolean
  bestDifficulty: CampaignDifficulty
  bestTimeSec: number
  bestScore: number
  medals: 1 | 2 | 3
}

export interface MatchSnapshot {
  tick: number
  timeSec: number
  mapId: ArenaId
  mode: GameMode
  scoreCyan: number
  scoreMagenta: number
  scoreLimit: number
  timeRemaining: number
  finished: boolean
  winner: Team | 'draw' | null
  players: PlayerState[]
  pickups: PickupState[]
  barriers: AegisBarrier[]
  sniperLasers: SniperLaserTelegraph[]
  bolts: DiskBolt[]
  flags: Record<Team, FlagState>
  koth: KothState
  domZones: DomZoneState[]
  shieldAngle: number
  killFeed: KillFeedItem[]
  story?: StoryHudState | null
  healBeams?: HealBeam[]
  hazards?: HazardState[]
}

export interface PlayerProfile {
  playerId: string
  handle: string
  displayName: string
  xp: number
  rank: string
  elo: number
  wins: number
  matches: number
  totalTags: number
  totalBankshots: number
  winStreak: number
  bestWinStreak: number
  unlockedWeapons: WeaponId[]
  unlockedSkins: string[]
  unlockedTitles: string[]
  completedTrials: number[]
  storyProgress?: Record<string, StoryMissionRecord>
  preferredDifficulty?: CampaignDifficulty
  equippedLoadout: [WeaponId, WeaponId, WeaponId]
  equippedAbilityQ: AbilityId
  equippedAbilityE: AbilityId
  equippedSkin: string
  equippedVestColor: number
  equippedTitle: string
  dailyContract: {
    date: string
    kind: 'tags' | 'bankshots' | 'wins' | 'objectives'
    label: string
    target: number
    progress: number
    claimed: boolean
    xpReward: number
  }
  loginStreak: number
  lastLoginDate: string
  /** Epoch ms of the last local change; the newer copy's preferences win a merge. */
  savedAt?: number
  settings: {
    sensitivity: number
    fov: number
    volume: number
    music: boolean
    quality: QualityTier
    autoFireTouch: boolean
  }
}

export interface HumanStyleSample {
  avgReactionMs: number
  hitAccuracyPct: number
  jumpPadUsage: number
  strafeSpeed: number
  preferredRange: number
  adsRatio: number
  bankshotRate: number
  abilityUses: number
}
