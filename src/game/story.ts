import { missionScore } from './boards'
import { ARENA_MAPS, type ArenaMapDef } from './maps'
import { rankForXp } from './campaign'
import type {
  AbilityId,
  ArenaId,
  BotArchetype,
  CampaignDifficulty,
  PlayerProfile,
  StoryMissionRecord,
  StoryStageKind,
  Vec3,
  WeaponId,
} from './types'
import { WEAPON_LIST } from './weapons'

export interface DifficultyConfig {
  id: CampaignDifficulty
  label: string
  tagline: string
  enemyHpMul: number
  bossHpMul: number
  bossShieldMul: number
  /** Drives bot reaction time, aim error, focus cap, sniper charge and medic healing (see bots.ts). */
  botSkillScale: number
  botDamageScale: number
  /** Your health regeneration: seconds out of fire before it starts, then HP per second. */
  regenDelaySec: number
  regenPerSec: number
  /** Extra units added to every wave and reinforcement group. */
  extraPerWave: number
  maxLives: number | null // null = unlimited checkpoint respawns
  xpMultiplier: number
  order: number
}

/**
 * Difficulty mostly changes how well enemies fight (reaction, accuracy, how many may focus you,
 * sniper charge time, medic healing), and only a little how much health they have.
 */
export const CAMPAIGN_DIFFICULTIES: Record<CampaignDifficulty, DifficultyConfig> = {
  normal: {
    id: 'normal',
    label: 'Normal',
    tagline: 'Unlimited checkpoint respawns · slower, less accurate enemies · 1.0x XP',
    enemyHpMul: 0.9,
    bossHpMul: 0.9,
    bossShieldMul: 0.85,
    botSkillScale: 0.84,
    botDamageScale: 1.0,
    regenDelaySec: 2.5,
    regenPerSec: 44,
    extraPerWave: 0,
    maxLives: null,
    xpMultiplier: 1.0,
    order: 1,
  },
  heroic: {
    id: 'heroic',
    label: 'Heroic',
    tagline: '5 Fireteam lives · sharper aim, faster snipers, slower regen · 1.4x XP',
    enemyHpMul: 1.0,
    bossHpMul: 1.1,
    bossShieldMul: 1.05,
    botSkillScale: 1.04,
    botDamageScale: 1.6,
    regenDelaySec: 4.2,
    regenPerSec: 26,
    extraPerWave: 0,
    maxLives: 5,
    xpMultiplier: 1.4,
    order: 2,
  },
  legendary: {
    id: 'legendary',
    label: 'Legendary',
    tagline: '3 Fireteam lives · elite reactions, bigger waves, slow regen · 2.0x XP',
    enemyHpMul: 1.1,
    bossHpMul: 1.25,
    bossShieldMul: 1.2,
    botSkillScale: 1.24,
    botDamageScale: 1.7,
    regenDelaySec: 4.5,
    regenPerSec: 24,
    extraPerWave: 1,
    maxLives: 3,
    xpMultiplier: 2.0,
    order: 3,
  },
}

export const CAMPAIGN_DIFFICULTY_LIST: DifficultyConfig[] = [
  CAMPAIGN_DIFFICULTIES.normal,
  CAMPAIGN_DIFFICULTIES.heroic,
  CAMPAIGN_DIFFICULTIES.legendary,
]

export type LandmarkRef =
  | { kind: 'nav'; nodeId: number }
  | { kind: 'dom'; index: number }
  | { kind: 'koth'; index: number }
  | { kind: 'flag'; team: 'cyan' | 'magenta' }
  | { kind: 'spawn'; team: 'cyan' | 'magenta'; index: number }
  | { kind: 'mark'; id: string }

export function resolveLandmark(map: ArenaMapDef, ref: LandmarkRef): Vec3 {
  if (ref.kind === 'mark') {
    const p = map.landmarks?.[ref.id]
    if (p) return [p[0], p[1], p[2]]
  } else if (ref.kind === 'nav') {
    const n = map.navNodes.find((x) => x.id === ref.nodeId)
    if (n) return [n.pos[0], n.pos[1] + 0.08, n.pos[2]]
  } else if (ref.kind === 'dom') {
    const z = map.domZones[ref.index]
    if (z) return [z.pos[0], z.pos[1], z.pos[2]]
  } else if (ref.kind === 'koth') {
    const z = map.kothZones[ref.index]
    if (z) return [z.pos[0], z.pos[1], z.pos[2]]
  } else if (ref.kind === 'flag') {
    const f = map.flagBases[ref.team]
    return [f[0], f[1], f[2]]
  } else if (ref.kind === 'spawn') {
    const sp = map.spawns[ref.team][ref.index % map.spawns[ref.team].length]
    return [sp.pos[0], sp.pos[1], sp.pos[2]]
  }
  const fallback = map.spawns.cyan[0].pos
  return [fallback[0], fallback[1], fallback[2]]
}

export interface StoryCommsCue {
  speaker: string
  role: string
  text: string
  tone: 'ai' | 'ally' | 'boss' | 'warning'
  durationSec?: number
}

export interface StoryAllySpec {
  id: string
  name: string
  squadTag: string
  archetype: BotArchetype
  weapons: [WeaponId, WeaponId, WeaponId]
  abilityQ: AbilityId
  abilityE: AbilityId
  hp: number
}

export interface StoryEnemySpec {
  name: string
  archetype: BotArchetype
  /** Defaults to the role's standard kit. */
  weapons?: [WeaponId, WeaponId, WeaponId]
  spawn: LandmarkRef
  hp?: number
  armor?: number
  abilityQ?: AbilityId
  abilityE?: AbilityId
  /** Push the objective instead of holding the spawn point. */
  push?: boolean
}

/** Timed or progress-triggered reinforcements. */
export interface StoryWaveDef {
  /** Seconds into the stage. */
  atSec?: number
  /** Stage progress 0..1 (escort distance, capture share). */
  atProgress?: number
  units: StoryEnemySpec[]
  comms?: StoryCommsCue
}

export interface StoryPointDef {
  at: LandmarkRef
  label: string
  /** Seconds standing in the ring to capture (scaled by difficulty). */
  sec?: number
  radius?: number
}

export interface StoryBossPhaseDef {
  /** Starts when the boss's remaining health + shield falls to this share. */
  atPct: number
  comms?: StoryCommsCue
  /** Share of max shield restored when the phase starts. */
  shieldSurge?: number
  overdriveSec?: number
  spawn?: StoryEnemySpec[]
  /** Switch the arena's sweeping lasers on (true) or off (false). */
  hazards?: boolean
  /** The boss relocates here. */
  moveTo?: LandmarkRef
  /** The boss cannot be hurt while this phase's spawned units are alive (Warden shield). */
  guarded?: boolean
}

export interface StoryBossSpec {
  name: string
  title: string
  archetype: BotArchetype
  weapons: [WeaponId, WeaponId, WeaponId]
  spawn: LandmarkRef
  baseHp: number
  baseShield: number
  shieldRegenDelaySec?: number
  abilityQ?: AbilityId
  abilityE?: AbilityId
  introComms: StoryCommsCue
  /** Phases after the first. */
  phases: StoryBossPhaseDef[]
  defeatComms: StoryCommsCue
}

export interface StoryStageDef {
  id: string
  kind: StoryStageKind
  label: string
  detail: string
  waypoint: LandmarkRef
  waypointLabel: string
  radius: number
  holdSec?: number
  checkpoint?: boolean
  checkpointSpawn?: LandmarkRef
  checkpointYaw?: number
  introComms?: StoryCommsCue
  midComms?: StoryCommsCue
  enemies?: StoryEnemySpec[]
  reinforcements?: StoryEnemySpec[]
  boss?: StoryBossSpec
  /** capture: every point must be held in turn (any order). */
  points?: StoryPointDef[]
  /** escort: the payload's route, starting at the waypoint. */
  route?: LandmarkRef[]
  escortSpeed?: number
  /** survive: seconds to hold out. */
  surviveSec?: number
  waves?: StoryWaveDef[]
  /** survive/hold: the defended objective's integrity; enemies in the ring drain it. 0 fails the mission. */
  integrity?: number
  /** Turn the arena's sweeping lasers on or off for this stage. */
  hazards?: boolean
}

export interface StoryMissionDef {
  id: string
  number: number
  chapter: string
  title: string
  operation: string
  mapId: ArenaId
  parTimeSec: number
  briefing: string
  enemyIntel: string
  epilogueComms: StoryCommsCue
  playerSpawn: LandmarkRef
  playerStartYaw: number
  allies: StoryAllySpec[]
  stages: StoryStageDef[]
  xpReward: number
  rewardLabel: string
  unlockWeapon?: WeaponId
  unlockSkin?: string
  unlockTitle?: string
}

/** Enemy damage ramps through the campaign: mission 1 hits at 72%, mission 6 at 112%. */
export function missionThreatMul(missionNumber: number): number {
  return 0.72 + 0.08 * (Math.max(1, Math.min(6, missionNumber)) - 1)
}

/** Each role's standard kit. */
export const ROLE_LOADOUT: Record<BotArchetype, { weapons: [WeaponId, WeaponId, WeaponId]; abilityQ: AbilityId; abilityE: AbilityId }> = {
  entry: { weapons: ['pulse-carbine', 'arc-smg', 'helios-dmr'], abilityQ: 'phase-dash', abilityE: 'med-stim' },
  flanker: { weapons: ['arc-smg', 'prism-scatter', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'med-stim' },
  anchor: { weapons: ['nova-burst', 'pulse-carbine', 'prism-scatter'], abilityQ: 'phase-dash', abilityE: 'aegis-barrier' },
  mirror_sniper: { weapons: ['helios-dmr', 'rail-lance', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'med-stim' },
  medic: { weapons: ['pulse-carbine', 'arc-smg', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'med-stim' },
  rusher: { weapons: ['prism-scatter', 'arc-smg', 'pulse-carbine'], abilityQ: 'phase-dash', abilityE: 'med-stim' },
  scout: { weapons: ['pulse-carbine', 'helios-dmr', 'arc-smg'], abilityQ: 'phase-dash', abilityE: 'pulse-radar' },
  pro_ace: { weapons: ['pulse-carbine', 'helios-dmr', 'prism-scatter'], abilityQ: 'phase-dash', abilityE: 'aegis-barrier' },
}

const mark = (id: string): LandmarkRef => ({ kind: 'mark', id })

/** Shorthand for an enemy: role, name, spawn mark. */
function u(archetype: BotArchetype, name: string, at: string, extra?: Partial<StoryEnemySpec>): StoryEnemySpec {
  return { name, archetype, spawn: mark(at), ...extra }
}
const trooper = (n: string, at: string, x?: Partial<StoryEnemySpec>) => u('entry', `Trooper ${n}`, at, x)
const scout = (n: string, at: string, x?: Partial<StoryEnemySpec>) => u('flanker', `Scout ${n}`, at, x)
const heavy = (n: string, at: string, x?: Partial<StoryEnemySpec>) => u('anchor', `Heavy ${n}`, at, x)
const sniper = (n: string, at: string, x?: Partial<StoryEnemySpec>) => u('mirror_sniper', `Sniper ${n}`, at, x)
const medic = (n: string, at: string, x?: Partial<StoryEnemySpec>) => u('medic', `Medic ${n}`, at, x)
const rusher = (n: string, at: string, x?: Partial<StoryEnemySpec>) => u('rusher', `Rusher ${n}`, at, x)
const tactician = (n: string, at: string, x?: Partial<StoryEnemySpec>) => u('scout', `Tactician ${n}`, at, x)

const VEGA = (text: string, durationSec = 5, tone: StoryCommsCue['tone'] = 'ai'): StoryCommsCue => ({ speaker: 'VEGA', role: 'Tactical AI', text, tone, durationSec })
const VANCE = (text: string, durationSec = 4.6): StoryCommsCue => ({ speaker: 'SGT. VANCE', role: 'Fireteam Cobalt', text, tone: 'ally', durationSec })
const KIRA = (text: string, durationSec = 4.6): StoryCommsCue => ({ speaker: 'CPL. KIRA', role: 'Fireteam Cobalt', text, tone: 'ally', durationSec })

const ALLY_VANCE: StoryAllySpec = {
  id: 'ally-vance',
  name: 'SGT. VANCE',
  squadTag: 'FIRETEAM',
  archetype: 'entry',
  weapons: ['pulse-carbine', 'helios-dmr', 'prism-scatter'],
  abilityQ: 'phase-dash',
  abilityE: 'med-stim',
  hp: 210,
}

const ALLY_KIRA: StoryAllySpec = {
  id: 'ally-kira',
  name: 'CPL. KIRA',
  squadTag: 'FIRETEAM',
  archetype: 'scout',
  weapons: ['helios-dmr', 'pulse-carbine', 'arc-smg'],
  abilityQ: 'phase-dash',
  abilityE: 'pulse-radar',
  hp: 195,
}

const ALLY_TALA: StoryAllySpec = {
  id: 'ally-tala',
  name: 'SPC. TALA',
  squadTag: 'FIRETEAM',
  archetype: 'anchor',
  weapons: ['nova-burst', 'pulse-carbine', 'prism-scatter'],
  abilityQ: 'phase-dash',
  abilityE: 'aegis-barrier',
  hp: 235,
}

/**
 * Operation: Prism Eclipse — six missions, each on its own hand-built arena.
 * Mission ids, numbers, par times and rewards are kept from the first campaign so saved
 * progress, unlocks and the mission leaderboards carry over.
 */
export const STORY_MISSIONS: StoryMissionDef[] = [
  // ------------------------------------------------------------------ 01
  {
    id: 'm1-pillar-of-neon',
    number: 1,
    chapter: 'Chapter I · First Contact',
    title: 'Neon Cup',
    operation: 'Operation: Prism Eclipse',
    mapId: 'stadium-lanes',
    parTimeSec: 185,
    briefing:
      'Obsidian Syndicate raiders took the Neon Cup stadium mid-final. Take back the three lanes with Fireteam Cobalt, push the trophy cart to their goal line, and clear the end zone.',
    enemyIntel: 'Troopers and Scouts hold the lanes · a Heavy guards the goal',
    epilogueComms: VEGA('Stadium uplink is ours again. The raiders were broadcasting to a warehouse on the docks — that is where we go next.'),
    playerSpawn: mark('start'),
    playerStartYaw: Math.PI,
    allies: [ALLY_VANCE, ALLY_KIRA],
    stages: [
      {
        id: 'm1-s1-lanes',
        kind: 'capture',
        label: 'Take the three lanes',
        detail: 'Stand in each lane ring until it turns cyan. Lane barriers are waist-high cover.',
        waypoint: mark('lane-c'),
        waypointLabel: 'LANE',
        radius: 4.5,
        points: [
          { at: mark('lane-w'), label: 'WEST LANE', sec: 5 },
          { at: mark('lane-c'), label: 'CENTRE LANE', sec: 5 },
          { at: mark('lane-e'), label: 'EAST LANE', sec: 5 },
        ],
        introComms: VEGA('Three lane rings, three raider squads. Crouch behind the barriers, peek, and take the rings one at a time.', 5.4),
        midComms: VANCE('Scouts flanking down the wings — watch the gates!'),
        enemies: [trooper('A1', 'e-lane-w-n'), trooper('A2', 'e-lane-e-n'), scout('A3', 'e-lane-c-s'), trooper('A4', 'e-stand-w')],
        reinforcements: [scout('B1', 'e-lane-w-s', { push: true }), trooper('B2', 'e-lane-e-s', { push: true })],
      },
      {
        id: 'm1-s2-cart',
        kind: 'escort',
        label: 'Push the trophy cart',
        detail: 'The cart rolls while you walk beside it and stops when raiders are near it.',
        waypoint: mark('cart-mid'),
        waypointLabel: 'TROPHY CART',
        radius: 6,
        route: [mark('cart-mid'), mark('cart-end')],
        escortSpeed: 2.4,
        checkpoint: true,
        checkpointSpawn: mark('lane-c'),
        checkpointYaw: Math.PI,
        introComms: KIRA('Cart is live. Stay on it — it stalls if they get close.'),
        waves: [
          { atProgress: 0.15, units: [trooper('C1', 'e-goal-w', { push: true }), trooper('C2', 'e-lane-c-s', { push: true })] },
          {
            atProgress: 0.55,
            units: [heavy('C3', 'e-goal-e', { push: true }), scout('C4', 'e-lane-w-s', { push: true })],
            comms: VEGA('A Heavy just walked onto the pitch. Its armor glows blue — break it, then it goes down fast.', 5, 'warning'),
          },
        ],
      },
      {
        id: 'm1-s3-endzone',
        kind: 'clear',
        label: 'Clear the end zone',
        detail: 'Tag every raider left on the pitch',
        waypoint: mark('goal-south'),
        waypointLabel: 'END ZONE',
        radius: 8,
        checkpoint: true,
        checkpointSpawn: mark('cart-mid'),
        checkpointYaw: Math.PI,
        enemies: [trooper('D1', 'e-goal-w'), scout('D2', 'e-goal-e')],
        introComms: VANCE('Last of them are dug in at the goal. Finish it!'),
      },
      {
        id: 'm1-s4-booth',
        kind: 'extract',
        label: 'Broadcast from the booth',
        detail: 'Climb to the commentator booth at the north end',
        waypoint: mark('booth'),
        waypointLabel: 'BOOTH',
        radius: 5,
        checkpoint: true,
        checkpointSpawn: mark('lane-c'),
        checkpointYaw: 0,
        introComms: VEGA('Pitch is clear. Up the ramps to the booth so I can patch into their broadcast.'),
      },
    ],
    xpReward: 260,
    rewardLabel: 'Arc SMG + Vanguard title',
    unlockWeapon: 'arc-smg',
    unlockTitle: 'Vanguard',
  },
  // ------------------------------------------------------------------ 02
  {
    id: 'm2-silent-conduit',
    number: 2,
    chapter: 'Chapter II · The Docks',
    title: 'Dockside Heist',
    operation: 'Operation: Prism Eclipse',
    mapId: 'dockside-warehouse',
    parTimeSec: 205,
    briefing:
      'The broadcast leads to a dockside warehouse. Come down from the office mezzanine, clear the container stacks, pull two shipping manifests from the catwalk terminals, then hold the loading bay until the truck is ready.',
    enemyIntel: 'First Snipers and Medics · Heavy in the last wave',
    epilogueComms: VEGA('The manifests list one more drop: an old arcade downtown. Mirrors everywhere — bring your bank shots.'),
    playerSpawn: mark('start'),
    playerStartYaw: Math.PI,
    allies: [ALLY_VANCE, ALLY_KIRA],
    stages: [
      {
        id: 'm2-s1-stairs',
        kind: 'reach',
        label: 'Down into the warehouse',
        detail: 'Take the grand stair to the yard',
        waypoint: mark('stair-foot'),
        waypointLabel: 'STAIR FOOT',
        radius: 5,
        introComms: VEGA('Office mezzanine is clear. Raiders in the yard below — the railing is crouch cover if you want to shoot down first.', 5.4),
        enemies: [trooper('Y1', 'e-yard-w'), trooper('Y2', 'e-yard-e')],
      },
      {
        id: 'm2-s2-stacks',
        kind: 'clear',
        label: 'Clear the container stacks',
        detail: 'A Medic is keeping them topped up — tag the Medic first',
        waypoint: mark('cross-aisle'),
        waypointLabel: 'STACKS',
        radius: 8,
        checkpoint: true,
        checkpointSpawn: mark('stair-foot'),
        checkpointYaw: Math.PI,
        introComms: KIRA('Medic in the stacks — mint pack on its back. If you see a green tether, shoot whoever is holding it.', 5),
        enemies: [trooper('S1', 'e-cont-w'), trooper('S2', 'e-cont-c'), scout('S3', 'e-cont-e'), medic('S4', 'e-cont-n')],
      },
      {
        id: 'm2-s3-manifests',
        kind: 'capture',
        label: 'Download the manifests',
        detail: 'Hold each catwalk terminal. A Sniper watches the bridge: break line of sight when its laser brightens.',
        waypoint: mark('manifest-w'),
        waypointLabel: 'TERMINAL',
        radius: 3.4,
        points: [
          { at: mark('manifest-w'), label: 'WEST TERMINAL', sec: 6 },
          { at: mark('manifest-e'), label: 'EAST TERMINAL', sec: 6 },
        ],
        checkpoint: true,
        checkpointSpawn: mark('cross-aisle'),
        checkpointYaw: Math.PI,
        introComms: VEGA('Sniper on the south bridge. Its laser charges before every shot — when it turns bright, get behind something.', 5.6, 'warning'),
        midComms: VANCE('More of them coming up from the racks!'),
        enemies: [sniper('M1', 'p-bridge-south'), trooper('M2', 'e-cat-e'), tactician('M3', 'e-racks-w')],
        reinforcements: [trooper('M4', 'e-racks-e', { push: true }), scout('M5', 'e-racks-s', { push: true })],
      },
      {
        id: 'm2-s4-bay',
        kind: 'survive',
        label: 'Hold the loading bay',
        detail: 'Keep raiders out of the dock ring while the truck starts',
        waypoint: mark('dock'),
        waypointLabel: 'DOCK',
        radius: 7,
        surviveSec: 45,
        integrity: 100,
        checkpoint: true,
        checkpointSpawn: mark('racks'),
        checkpointYaw: Math.PI,
        introComms: VEGA('Truck needs 45 seconds. If they stand in the dock ring unopposed, the uplink fails — keep them out.', 5.4),
        waves: [
          { atSec: 0, units: [trooper('W1', 'e-bay-w', { push: true }), trooper('W2', 'e-bay-e', { push: true })] },
          { atSec: 14, units: [scout('W3', 'e-racks-w', { push: true }), scout('W4', 'e-racks-e', { push: true }), medic('W5', 'e-racks-s', { push: true })] },
          {
            atSec: 28,
            units: [heavy('W6', 'e-racks-s', { push: true }), trooper('W7', 'e-cat-w', { push: true })],
            comms: VEGA('Heavy inbound with suppressing fire. Its near misses stop your regen — stay in cover until the burst ends.', 5.4, 'warning'),
          },
        ],
      },
      {
        id: 'm2-s5-truck',
        kind: 'extract',
        label: 'Into the truck',
        detail: 'Get to the truck on the dock',
        waypoint: mark('truck'),
        waypointLabel: 'TRUCK',
        radius: 4,
        introComms: VANCE('Engine is running — move!'),
      },
    ],
    xpReward: 320,
    rewardLabel: 'Prism Chrome finish + Vault Breaker title',
    unlockSkin: 'prism-chrome',
    unlockTitle: 'Vault Breaker',
  },
  // ------------------------------------------------------------------ 03
  {
    id: 'm3-two-mirrors',
    number: 3,
    chapter: 'Chapter III · Shattered Glass',
    title: 'Two Mirrors',
    operation: 'Operation: Prism Eclipse',
    mapId: 'mirror-arcade',
    parTimeSec: 215,
    briefing:
      'The Syndicate relays its orders through prize terminals in an old mirror arcade. Hack three terminals in the game rooms, then corner the Mirror Striker on the prize stage. Every corner has a mirror: bank your shots round them.',
    enemyIntel: 'Rushers in the game rooms · Snipers on the balconies · Boss: Mirror Striker',
    epilogueComms: VEGA('The Striker was carrying a courier key. The real data is moving across the rooftops tonight.'),
    playerSpawn: mark('start'),
    playerStartYaw: Math.PI,
    allies: [ALLY_VANCE, ALLY_KIRA],
    stages: [
      {
        id: 'm3-s1-corridor',
        kind: 'reach',
        label: 'Into the north corridor',
        detail: 'Cabinets are tall cover; the corner mirrors let you shoot round them',
        waypoint: mark('n-corridor'),
        waypointLabel: 'CORRIDOR',
        radius: 5,
        introComms: VEGA('Mirrors bounce lasers. A bank shot that tags someone does more damage — aim at the mirror, not the corner.', 5.4),
        enemies: [sniper('A1', 'balcony-s'), trooper('A2', 'e-hall-n')],
      },
      {
        id: 'm3-s2-terminals',
        kind: 'capture',
        label: 'Hack three prize terminals',
        detail: 'Rushers wait in the game rooms — back off and shoot as they close',
        waypoint: mark('t-nw'),
        waypointLabel: 'TERMINAL',
        radius: 3.6,
        points: [
          { at: mark('t-nw'), label: 'NORTH-WEST', sec: 5 },
          { at: mark('t-ne'), label: 'NORTH-EAST', sec: 5 },
          { at: mark('t-sw'), label: 'SOUTH-WEST', sec: 5 },
        ],
        checkpoint: true,
        checkpointSpawn: mark('n-corridor'),
        checkpointYaw: Math.PI,
        introComms: KIRA('Rushers in the rooms. They sprint straight at you with scatter guns — keep your distance.', 5),
        midComms: VEGA('Two more terminals... and more Rushers coming from the south ring.', 4.6, 'warning'),
        enemies: [rusher('R1', 't-ne'), trooper('R2', 'w-corridor'), medic('R3', 'e-hall-s'), trooper('R4', 'e-corridor'), heavy('R4b', 's-corridor'), sniper('R4c', 'balcony-s2')],
        reinforcements: [rusher('R5', 'e-ring-sw', { push: true }), rusher('R6', 'e-ring-ne', { push: true }), scout('R7', 's-corridor', { push: true }), trooper('R8', 'e-ring-se', { push: true })],
      },
      {
        id: 'm3-s3-boss',
        kind: 'boss',
        label: 'Defeat the Mirror Striker',
        detail: 'Her charged shots are telegraphed — break line of sight, then punish',
        waypoint: mark('stage'),
        waypointLabel: 'MIRROR STRIKER',
        radius: 6,
        checkpoint: true,
        checkpointSpawn: mark('n-corridor'),
        checkpointYaw: Math.PI,
        enemies: [trooper('B1', 'e-hall-s'), trooper('B1b', 'e-hall-n')],
        boss: {
          name: 'MIRROR STRIKER',
          title: 'Syndicate Marksman',
          archetype: 'mirror_sniper',
          weapons: ['helios-dmr', 'rail-lance', 'pulse-carbine'],
          spawn: mark('stage'),
          baseHp: 620,
          baseShield: 260,
          shieldRegenDelaySec: 5.5,
          abilityQ: 'phase-dash',
          abilityE: 'aegis-barrier',
          introComms: { speaker: 'MIRROR STRIKER', role: 'Syndicate Marksman', text: 'Every mirror in here is mine. Step onto my stage.', tone: 'boss', durationSec: 4.8 },
          phases: [
            {
              atPct: 0.6,
              shieldSurge: 0.4,
              moveTo: mark('balcony-s'),
              spawn: [rusher('B2', 'e-ring-s', { push: true }), rusher('B3', 'e-ring-sw', { push: true })],
              comms: VEGA('She is falling back to the south balcony and sending Rushers. Bank off the corridor mirrors to reach her.', 5.2, 'warning'),
            },
            {
              atPct: 0.3,
              overdriveSec: 12,
              guarded: true,
              spawn: [medic('B4', 's-corridor', { push: true }), medic('B5', 'e-ring-s', { push: true })],
              comms: KIRA('Two Medics are holding her shield up — she cannot be hurt until they drop!'),
            },
          ],
          defeatComms: VANCE('Striker is down! Nice shooting.'),
        },
      },
      {
        id: 'm3-s4-exit',
        kind: 'extract',
        label: 'Out through the south ring',
        detail: 'Reach the south-east exit',
        waypoint: mark('exit'),
        waypointLabel: 'EXIT',
        radius: 5,
        checkpoint: true,
        checkpointSpawn: mark('stage'),
        checkpointYaw: 0,
        introComms: VEGA('Exit is lit in the south-east ring. Go.'),
      },
    ],
    xpReward: 380,
    rewardLabel: 'Ricochet Disk + Mirror Slayer title',
    unlockWeapon: 'ricochet-disk',
    unlockTitle: 'Mirror Slayer',
  },
  // ------------------------------------------------------------------ 04
  {
    id: 'm4-skyline-assault',
    number: 4,
    chapter: 'Chapter IV · Above the Clouds',
    title: 'Skyline Assault',
    operation: 'Operation: Prism Eclipse',
    mapId: 'rooftop-run',
    parTimeSec: 225,
    briefing:
      'A Cobalt courier drone is carrying the decryption key across the rooftops. Escort it roof to roof — it only flies while you are close and stalls when raiders are near — then hold the helipad and take down the Skyline Ace.',
    enemyIntel: 'Snipers on far roofs · Rushers up the fire escapes · Boss: Skyline Ace',
    epilogueComms: VEGA('Key decrypted. It opens the reactor under Sector 7 — the Syndicate is running something in the core.'),
    playerSpawn: mark('start'),
    playerStartYaw: Math.PI,
    allies: [ALLY_VANCE, ALLY_KIRA, ALLY_TALA],
    stages: [
      {
        id: 'm4-s1-drone',
        kind: 'escort',
        label: 'Escort the courier drone',
        detail: 'Stay close to keep it flying; the plank bridges are the chokepoints',
        waypoint: mark('start'),
        waypointLabel: 'DRONE',
        radius: 7,
        route: [mark('start'), mark('a-south'), mark('c-north'), mark('c-east'), mark('d-west'), mark('d-south'), mark('f-north'), mark('helipad')],
        escortSpeed: 2.6,
        introComms: VEGA('Drone is airborne. Snipers on the far roofs — the billboards are mirrors, use them.', 5.2),
        enemies: [sniper('S1', 'p-b-corner'), trooper('S2', 'e-c-south'), scout('S3', 'street-n')],
        waves: [
          {
            atProgress: 0.25,
            units: [rusher('E1', 'street-mid', { push: true }), rusher('E2', 'street-n', { push: true }), trooper('E3', 'e-d-east'), sniper('E3b', 'p-c-sw')],
            comms: KIRA('Rushers coming up the fire escapes!'),
          },
          {
            atProgress: 0.55,
            units: [sniper('E4', 'p-f-ne'), trooper('E5', 'e-f-east'), medic('E6', 'e-f-south'), heavy('E6b', 'd-south', { push: true })],
          },
          { atProgress: 0.8, units: [rusher('E7', 'e-street-e', { push: true }), scout('E8', 'street-s', { push: true })] },
        ],
      },
      {
        id: 'm4-s2-helipad',
        kind: 'survive',
        label: 'Hold the helipad',
        detail: 'Keep them off the pad while the drone uploads',
        waypoint: mark('helipad'),
        waypointLabel: 'HELIPAD',
        radius: 7,
        surviveSec: 40,
        integrity: 100,
        checkpoint: true,
        checkpointSpawn: mark('f-north'),
        checkpointYaw: Math.PI,
        introComms: VEGA('Upload running. Forty seconds. They will come from the plank bridges and the street pad.', 5),
        waves: [
          { atSec: 0, units: [trooper('H1', 'e-e-mid', { push: true }), scout('H2', 'street-s', { push: true })] },
          { atSec: 12, units: [rusher('H3', 'e-street-e', { push: true }), heavy('H4', 'd-south', { push: true })] },
          { atSec: 24, units: [trooper('H5', 'e-f-south', { push: true }), medic('H6', 'e-e-mid', { push: true }), rusher('H7', 'street-s', { push: true })] },
        ],
      },
      {
        id: 'm4-s3-ace',
        kind: 'boss',
        label: 'Down the Skyline Ace',
        detail: 'Fast and slippery: make it come to you',
        waypoint: mark('d-south'),
        waypointLabel: 'SKYLINE ACE',
        radius: 7,
        checkpoint: true,
        checkpointSpawn: mark('helipad'),
        checkpointYaw: 0,
        boss: {
          name: 'SKYLINE ACE',
          title: 'Syndicate Flanker',
          archetype: 'flanker',
          weapons: ['arc-smg', 'prism-scatter', 'pulse-carbine'],
          spawn: mark('d-south'),
          baseHp: 560,
          baseShield: 220,
          shieldRegenDelaySec: 5,
          abilityQ: 'phase-dash',
          abilityE: 'med-stim',
          introComms: { speaker: 'SKYLINE ACE', role: 'Syndicate Flanker', text: 'You will never see me coming, pilot.', tone: 'boss', durationSec: 4.4 },
          phases: [
            {
              atPct: 0.5,
              shieldSurge: 0.45,
              overdriveSec: 12,
              guarded: true,
              spawn: [sniper('A1', 'p-e-south'), sniper('A2', 'p-c-sw')],
              comms: VEGA('Two snipers are covering the Ace and its shield is locked until they fall. Watch for their lasers.', 5.2, 'warning'),
            },
          ],
          defeatComms: KIRA('Ace is down! Grounded for good.'),
        },
      },
      {
        id: 'm4-s4-street',
        kind: 'extract',
        label: 'Drop to the street',
        detail: 'The van is waiting in the south street',
        waypoint: mark('street-s'),
        waypointLabel: 'VAN',
        radius: 5,
        checkpoint: true,
        checkpointSpawn: mark('helipad'),
        checkpointYaw: 0,
        introComms: VANCE('Down the fire escape or the pad — van is in the south street.'),
      },
    ],
    xpReward: 440,
    rewardLabel: 'Gold Pulse finish + Skyline Ace title',
    unlockSkin: 'gold-pulse',
    unlockTitle: 'Skyline Ace',
  },
  // ------------------------------------------------------------------ 05
  {
    id: 'm5-maw-of-the-core',
    number: 5,
    chapter: 'Chapter V · Critical Mass',
    title: 'The Maw of the Core',
    operation: 'Operation: Prism Eclipse',
    mapId: 'reactor-depths',
    parTimeSec: 235,
    briefing:
      'Reactor 7 is running hot. Open three coolant valves on the reactor floor while the sweep lasers turn — jump the low beam, crouch under the high one — then stop the Core Colossus on the inner ring before its Medics make it unkillable.',
    enemyIntel: 'Sweeping lasers · Medics and Heavies · Boss: Core Colossus',
    epilogueComms: VEGA('Core is stable. The Colossus logs point to the Apex Arena — High Archon Nyx is waiting for us.'),
    playerSpawn: mark('start'),
    playerStartYaw: Math.PI * 0.75,
    allies: [ALLY_VANCE, ALLY_TALA],
    stages: [
      {
        id: 'm5-s1-floor',
        kind: 'reach',
        label: 'Down onto the reactor floor',
        detail: 'Watch the sweep lasers: jump the low one, crouch under the high one',
        waypoint: mark('floor-w'),
        waypointLabel: 'FLOOR',
        radius: 6,
        hazards: true,
        introComms: VEGA('Two sweep lasers on the floor. Low beam: jump it. Chest-high beam: crouch. They hurt everyone, theirs too.', 5.6, 'warning'),
        enemies: [trooper('F1', 'e-nw-1'), scout('F2', 'e-sw-1')],
      },
      {
        id: 'm5-s2-valves',
        kind: 'capture',
        label: 'Open three coolant valves',
        detail: 'Hold each valve ring. Medics heal their squad — tag them first.',
        waypoint: mark('v-sw'),
        waypointLabel: 'VALVE',
        radius: 4.2,
        points: [
          { at: mark('v-sw'), label: 'VALVE SW', sec: 6 },
          { at: mark('v-se'), label: 'VALVE SE', sec: 6 },
          { at: mark('v-ne'), label: 'VALVE NE', sec: 6 },
        ],
        checkpoint: true,
        checkpointSpawn: mark('floor-w'),
        checkpointYaw: 0,
        introComms: VANCE('Medic with a Heavy by the south-east valve. Medic first, or that Heavy never drops.'),
        midComms: VEGA('Pressure dropping. They are throwing Rushers at the last valve.', 4.4, 'warning'),
        enemies: [heavy('V1', 'e-se-1'), medic('V2', 'floor-s'), trooper('V3', 'e-ne-1'), sniper('V4', 'p-bal-e'), tactician('V5', 'floor-e')],
        reinforcements: [rusher('V6', 'floor-n', { push: true }), rusher('V7', 'bal-e', { push: true }), trooper('V8', 'e-ne-1', { push: true })],
      },
      {
        id: 'm5-s3-colossus',
        kind: 'boss',
        label: 'Stop the Core Colossus',
        detail: 'Break its shield, then keep the pressure on so it cannot recharge',
        waypoint: mark('ring-n'),
        waypointLabel: 'CORE COLOSSUS',
        radius: 7,
        checkpoint: true,
        checkpointSpawn: mark('bal-n'),
        checkpointYaw: Math.PI,
        boss: {
          name: 'CORE COLOSSUS',
          title: 'Syndicate Heavy',
          archetype: 'anchor',
          weapons: ['nova-burst', 'pulse-carbine', 'prism-scatter'],
          spawn: mark('ring-n'),
          baseHp: 820,
          baseShield: 340,
          shieldRegenDelaySec: 6,
          abilityQ: 'phase-dash',
          abilityE: 'aegis-barrier',
          introComms: { speaker: 'CORE COLOSSUS', role: 'Syndicate Heavy', text: 'This core burns at my command. Come up onto the ring.', tone: 'boss', durationSec: 4.8 },
          phases: [
            {
              atPct: 0.6,
              shieldSurge: 0.5,
              guarded: true,
              spawn: [medic('C1', 'ring-e', { push: true }), medic('C2', 'ring-w', { push: true })],
              comms: VEGA('Two Medics on the ring are tethered to the Colossus. Cut the tethers — drop the Medics!', 5, 'warning'),
            },
            {
              atPct: 0.3,
              overdriveSec: 14,
              spawn: [rusher('C3', 'bal-e', { push: true }), rusher('C4', 'bal-w', { push: true })],
              comms: VANCE('It is overcharging — Rushers on the bridges, hold the line!'),
            },
          ],
          defeatComms: VANCE('Colossus is down! Core is ours.'),
        },
      },
      {
        id: 'm5-s4-out',
        kind: 'extract',
        label: 'Out of the reactor',
        detail: 'Back to the north-west entry',
        waypoint: mark('start'),
        waypointLabel: 'EXIT',
        radius: 5,
        checkpoint: true,
        checkpointSpawn: mark('bal-w'),
        checkpointYaw: 0,
        introComms: VEGA('Lasers are still sweeping. Mind them on the way out.'),
      },
    ],
    xpReward: 520,
    rewardLabel: 'Nova Burst + Core Breaker title',
    unlockWeapon: 'nova-burst',
    unlockTitle: 'Core Breaker',
  },
  // ------------------------------------------------------------------ 06
  {
    id: 'm6-halo-of-light',
    number: 6,
    chapter: 'Chapter VI · Halo of Light',
    title: 'Halo of Light',
    operation: 'Operation: Prism Eclipse',
    mapId: 'apex-arena',
    parTimeSec: 265,
    briefing:
      'High Archon Nyx holds the Apex Arena. Break the gate guard, survive the gauntlet in the pillar ring, then bring down Nyx on the dais: Wardens will heal him, and in his last stand the floor lasers come on.',
    enemyIntel: 'Every role · Boss: High Archon Nyx (three phases)',
    epilogueComms: VEGA('Nyx is down and the Syndicate network with him. Operation Prism Eclipse: complete. Outstanding work, pilot.'),
    playerSpawn: mark('start'),
    playerStartYaw: Math.PI,
    allies: [ALLY_VANCE, ALLY_KIRA, ALLY_TALA],
    stages: [
      {
        id: 'm6-s1-gate',
        kind: 'clear',
        label: 'Break the gate guard',
        detail: 'Tag the squad holding the north gate',
        waypoint: mark('gate'),
        waypointLabel: 'GATE',
        radius: 8,
        hazards: false,
        introComms: VEGA('Gate squad ahead, a Sniper on the east walkway. The mirror pylons around the dais bounce shots across the floor.', 5.4),
        enemies: [trooper('G1', 'ring-n'), heavy('G2', 'e-ring-nw'), scout('G3', 'e-ring-ne'), sniper('G4', 'p-walk-e'), medic('G5', 'ring-w'), rusher('G6', 'e-ring-se')],
      },
      {
        id: 'm6-s2-gauntlet',
        kind: 'survive',
        label: 'Survive the gauntlet',
        detail: 'Hold the north ring beacon while the Archon throws squads at you',
        waypoint: mark('ring-n'),
        waypointLabel: 'BEACON',
        radius: 7,
        surviveSec: 45,
        integrity: 100,
        checkpoint: true,
        checkpointSpawn: mark('gate'),
        checkpointYaw: Math.PI,
        introComms: { speaker: 'HIGH ARCHON NYX', role: 'Syndicate Archon', text: 'Hold your little light if you can, pilot.', tone: 'boss', durationSec: 4.4 },
        waves: [
          { atSec: 0, units: [rusher('W1', 'e-ring-ne', { push: true }), trooper('W2', 'e-ring-nw', { push: true }), trooper('W2b', 'ring-e', { push: true })] },
          { atSec: 12, units: [scout('W3', 'ring-e', { push: true }), scout('W4', 'ring-w', { push: true }), sniper('W5', 'p-walk-s'), tactician('W5b', 'ring-s', { push: true })] },
          { atSec: 24, units: [heavy('W6', 'dais', { push: true }), medic('W7', 'e-ring-se', { push: true }), rusher('W8', 'e-ring-sw', { push: true }), rusher('W9', 'e-ring-nw', { push: true })] },
        ],
      },
      {
        id: 'm6-s3-nyx',
        kind: 'boss',
        label: 'Defeat High Archon Nyx',
        detail: 'Three phases: duel, Wardens, last stand',
        waypoint: mark('dais'),
        waypointLabel: 'HIGH ARCHON NYX',
        radius: 8,
        checkpoint: true,
        checkpointSpawn: mark('ring-n'),
        checkpointYaw: Math.PI,
        boss: {
          name: 'HIGH ARCHON NYX',
          title: 'Syndicate Archon',
          archetype: 'pro_ace',
          weapons: ['nova-burst', 'helios-dmr', 'prism-scatter'],
          spawn: mark('dais'),
          baseHp: 1000,
          baseShield: 380,
          shieldRegenDelaySec: 6,
          abilityQ: 'phase-dash',
          abilityE: 'aegis-barrier',
          introComms: { speaker: 'HIGH ARCHON NYX', role: 'Syndicate Archon', text: 'You came all this way to lose in my arena.', tone: 'boss', durationSec: 4.6 },
          phases: [
            {
              atPct: 0.66,
              shieldSurge: 0.5,
              guarded: true,
              spawn: [medic('Warden A', 'walk-ne'), medic('Warden B', 'walk-nw')],
              comms: VEGA('Prism Wardens on the high walkway have locked Nyx behind a shield. Get up there — ramps or jump pads — and drop them.', 5.6, 'warning'),
            },
            {
              atPct: 0.62,
              spawn: [trooper('N0', 'e-ring-ne', { push: true }), sniper('N1', 'p-walk-s2')],
            },
            {
              atPct: 0.3,
              overdriveSec: 16,
              hazards: true,
              spawn: [rusher('N2', 'e-ring-se', { push: true }), rusher('N3', 'e-ring-sw', { push: true }), scout('N4', 'ring-w', { push: true })],
              comms: { speaker: 'HIGH ARCHON NYX', role: 'Syndicate Archon', text: 'Then burn with me! Light the floor!', tone: 'boss', durationSec: 4.2 },
            },
          ],
          defeatComms: VANCE('Nyx is down! It is over — get to the gate!', 4.6),
        },
      },
      {
        id: 'm6-s4-escape',
        kind: 'extract',
        label: 'Escape through the north gate',
        detail: 'The floor lasers are still running',
        waypoint: mark('start'),
        waypointLabel: 'GATE',
        radius: 5,
        checkpoint: true,
        checkpointSpawn: mark('dais'),
        checkpointYaw: 0,
        introComms: VEGA('Arena is coming apart. North gate, now.', 4.4, 'warning'),
      },
    ],
    xpReward: 700,
    rewardLabel: 'Hyperion Cannon + Apex Iridescent + Legend of the Ring',
    unlockWeapon: 'hyperion-cannon',
    unlockSkin: 'apex-iridescent',
    unlockTitle: 'Legend of the Ring',
  },
]

export function getStoryMission(id: string): StoryMissionDef {
  return STORY_MISSIONS.find((m) => m.id === id) ?? STORY_MISSIONS[0]
}

export function getNextStoryMission(currentId: string): StoryMissionDef | null {
  const idx = STORY_MISSIONS.findIndex((m) => m.id === currentId)
  if (idx < 0 || idx + 1 >= STORY_MISSIONS.length) return null
  return STORY_MISSIONS[idx + 1]
}

export function getRecommendedMission(profile: PlayerProfile): StoryMissionDef {
  const prog = profile.storyProgress ?? {}
  for (const m of STORY_MISSIONS) {
    if (!prog[m.id]?.cleared) return m
  }
  return STORY_MISSIONS[STORY_MISSIONS.length - 1]
}

export function countClearedStoryMissions(profile: PlayerProfile): number {
  const prog = profile.storyProgress ?? {}
  let n = 0
  for (const m of STORY_MISSIONS) {
    if (prog[m.id]?.cleared) n++
  }
  return n
}

export function computeStoryMedals(elapsedSec: number, parTimeSec: number, deaths: number): 1 | 2 | 3 {
  if (elapsedSec <= parTimeSec && deaths <= 1) return 3
  if (elapsedSec <= parTimeSec * 1.25 || deaths <= 2) return 2
  return 1
}

export function computeStoryScore(opts: {
  kills: number
  bankshots: number
  elapsedSec: number
  parTimeSec: number
  deaths: number
  difficulty: CampaignDifficulty
}): number {
  return missionScore(opts)
}

export interface StoryMissionOutcomeResult {
  xpGained: number
  score: number
  medals: 1 | 2 | 3
  firstClear: boolean
  newUnlocks: string[]
}

export function applyStoryMissionOutcome(
  profile: PlayerProfile,
  opts: {
    mission: StoryMissionDef
    difficulty: CampaignDifficulty
    won: boolean
    kills: number
    deaths: number
    bankshots: number
    elapsedSec: number
  },
): StoryMissionOutcomeResult {
  const diff = CAMPAIGN_DIFFICULTIES[opts.difficulty]
  if (!profile.storyProgress) profile.storyProgress = {}

  profile.matches++
  profile.totalTags += opts.kills
  profile.totalBankshots += opts.bankshots
  profile.preferredDifficulty = opts.difficulty

  const newUnlocks: string[] = []
  let xpGained = Math.round((opts.kills * 10 + opts.bankshots * 18) * diff.xpMultiplier)
  let medals: 1 | 2 | 3 = 1
  let firstClear = false
  const score = computeStoryScore({
    kills: opts.kills,
    bankshots: opts.bankshots,
    elapsedSec: opts.elapsedSec,
    parTimeSec: opts.mission.parTimeSec,
    deaths: opts.deaths,
    difficulty: opts.difficulty,
  })

  if (opts.won) {
    profile.wins++
    medals = computeStoryMedals(opts.elapsedSec, opts.mission.parTimeSec, opts.deaths)
    const prev = profile.storyProgress[opts.mission.id]
    firstClear = !prev?.cleared
    xpGained += Math.round((firstClear ? opts.mission.xpReward : opts.mission.xpReward * 0.55) * diff.xpMultiplier)

    const bestDiff: CampaignDifficulty =
      prev && CAMPAIGN_DIFFICULTIES[prev.bestDifficulty].order > diff.order ? prev.bestDifficulty : opts.difficulty
    const record: StoryMissionRecord = {
      cleared: true,
      bestDifficulty: bestDiff,
      bestTimeSec: prev ? Math.min(prev.bestTimeSec, Math.round(opts.elapsedSec)) : Math.round(opts.elapsedSec),
      bestScore: prev ? Math.max(prev.bestScore, score) : score,
      medals: prev ? (Math.max(prev.medals, medals) as 1 | 2 | 3) : medals,
    }
    profile.storyProgress[opts.mission.id] = record

    if (opts.mission.unlockWeapon && !profile.unlockedWeapons.includes(opts.mission.unlockWeapon)) {
      profile.unlockedWeapons.push(opts.mission.unlockWeapon)
      const wName = WEAPON_LIST.find((w) => w.id === opts.mission.unlockWeapon)?.name ?? opts.mission.unlockWeapon
      newUnlocks.push(wName)
    }
    if (opts.mission.unlockSkin && !profile.unlockedSkins.includes(opts.mission.unlockSkin)) {
      profile.unlockedSkins.push(opts.mission.unlockSkin)
      newUnlocks.push(`${opts.mission.unlockSkin} finish`)
    }
    if (opts.mission.unlockTitle && !profile.unlockedTitles.includes(opts.mission.unlockTitle)) {
      profile.unlockedTitles.push(opts.mission.unlockTitle)
      newUnlocks.push(`"${opts.mission.unlockTitle}" title`)
    }
  } else {
    xpGained = Math.max(25, Math.round(xpGained * 0.75))
  }

  profile.xp += xpGained
  profile.rank = rankForXp(profile.xp)

  // Also unlock XP-threshold blasters seamlessly
  for (const w of WEAPON_LIST) {
    if (w.unlockXp > 0 && profile.xp >= w.unlockXp && !profile.unlockedWeapons.includes(w.id)) {
      profile.unlockedWeapons.push(w.id)
      newUnlocks.push(w.name)
    }
  }

  return { xpGained, score, medals, firstClear, newUnlocks }
}

/** Every landmark a mission refers to (spawns, waypoints, capture points, routes, waves, boss phases). */
export function missionLandmarkRefs(mission: StoryMissionDef): LandmarkRef[] {
  const refs: LandmarkRef[] = [mission.playerSpawn]
  for (const st of mission.stages) {
    refs.push(st.waypoint)
    if (st.checkpointSpawn) refs.push(st.checkpointSpawn)
    for (const e of st.enemies ?? []) refs.push(e.spawn)
    for (const r of st.reinforcements ?? []) refs.push(r.spawn)
    for (const p of st.points ?? []) refs.push(p.at)
    for (const r of st.route ?? []) refs.push(r)
    for (const w of st.waves ?? []) for (const e of w.units) refs.push(e.spawn)
    if (st.boss) {
      refs.push(st.boss.spawn)
      for (const ph of st.boss.phases) {
        if (ph.moveTo) refs.push(ph.moveTo)
        for (const e of ph.spawn ?? []) refs.push(e.spawn)
      }
    }
  }
  return refs
}

export function validateMissionLandmarks(mission: StoryMissionDef): boolean {
  const map = ARENA_MAPS[mission.mapId]
  const inBounds = (p: Vec3) =>
    p[0] >= map.bounds.minX &&
    p[0] <= map.bounds.maxX &&
    p[2] >= map.bounds.minZ &&
    p[2] <= map.bounds.maxZ &&
    p[1] >= map.bounds.minY &&
    p[1] <= map.bounds.maxY
  for (const ref of missionLandmarkRefs(mission)) {
    if (ref.kind === 'mark' && !map.landmarks?.[ref.id]) return false
    if (!inBounds(resolveLandmark(map, ref))) return false
  }
  return true
}
