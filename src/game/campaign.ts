import { matchPoints } from './boards'
import { ARENA_MAPS } from './maps'
import type { GameMode, MapId, PlayerProfile, PlayerState, WeaponId } from './types'
import { DEFAULT_LOADOUTS, WEAPON_LIST } from './weapons'

export interface CampaignTrial {
  id: number
  title: string
  squadName: string
  squadMembers: string[]
  briefing: string
  mapId: MapId
  mode: GameMode
  scoreLimit: number
  timeLimitSec: number
  botSkill: number
  xpReward: number
  unlockWeapon?: WeaponId
  unlockSkin?: string
  unlockVestHex?: number
  unlockTitle?: string
  rewardLabel: string
}

export const CAMPAIGN_TRIALS: CampaignTrial[] = [
  {
    id: 1,
    title: 'Trial 01 · Neon Induction',
    squadName: 'Neon Vipers',
    squadMembers: ['viper_kai', 'viper_zoe', 'viper_jax', 'viper_mira', 'viper_dax'],
    briefing: 'Enter Cyber Maze and out-tag the Neon Vipers to earn your Pro Circuit license and unlock the Arc SMG.',
    mapId: 'cyber-maze',
    mode: 'tdm',
    scoreLimit: 18,
    timeLimitSec: 210,
    botSkill: 0.72,
    xpReward: 180,
    unlockWeapon: 'arc-smg',
    unlockVestHex: 0x6dff3b,
    rewardLabel: 'Arc SMG + Viper Lime Vest',
  },
  {
    id: 2,
    title: 'Trial 02 · Vault Heist',
    squadName: 'Prism Syndicate',
    squadMembers: ['prism_kira', 'prism_sol', 'prism_vex', 'prism_nyx', 'prism_reo'],
    briefing: 'Breach Prism Vault via the underground tunnel or sniper catwalks and capture 2 Holo-Cores.',
    mapId: 'prism-vault',
    mode: 'ctf',
    scoreLimit: 2,
    timeLimitSec: 270,
    botSkill: 0.8,
    xpReward: 220,
    unlockSkin: 'prism-chrome',
    unlockTitle: 'Vault Runner',
    rewardLabel: 'Prism Chrome Skin + "Vault Runner" Title',
  },
  {
    id: 3,
    title: 'Trial 03 · Mirror Protocol',
    squadName: 'Mirror Lancers',
    squadMembers: ['lancer_lumen', 'lancer_ash', 'lancer_vera', 'lancer_kade', 'lancer_ori'],
    briefing: 'Control rotating neon hills in Cyber Maze while countering the Mirror Lancers bankshot squad.',
    mapId: 'cyber-maze',
    mode: 'koth',
    scoreLimit: 75,
    timeLimitSec: 240,
    botSkill: 0.86,
    xpReward: 260,
    unlockWeapon: 'ricochet-disk',
    rewardLabel: 'Ricochet Disk-Beam Blaster',
  },
  {
    id: 4,
    title: 'Trial 04 · Skyline Command',
    squadName: 'Skyline Strikers',
    squadMembers: ['sky_troy', 'sky_lin', 'sky_ryo', 'sky_echo', 'sky_soren'],
    briefing: 'Use bounce pads and glass cover to lock down Zones A, B, and C across Skyline Deck.',
    mapId: 'skyline-deck',
    mode: 'dom',
    scoreLimit: 95,
    timeLimitSec: 260,
    botSkill: 0.92,
    xpReward: 300,
    unlockSkin: 'gold-pulse',
    unlockTitle: 'Deck Commander',
    rewardLabel: 'Gold Pulse Skin + "Deck Commander" Title',
  },
  {
    id: 5,
    title: 'Trial 05 · Core Meltdown',
    squadName: 'Core Breakers',
    squadMembers: ['core_zeta', 'core_bryn', 'core_flux', 'core_tessa', 'core_arc'],
    briefing: 'Survive relentless CQB around Reactor Core’s rotating shields to unlock the EMP Nova Burst.',
    mapId: 'reactor-core',
    mode: 'tdm',
    scoreLimit: 24,
    timeLimitSec: 240,
    botSkill: 0.98,
    xpReward: 340,
    unlockWeapon: 'nova-burst',
    unlockVestHex: 0xffe600,
    rewardLabel: 'Nova Burst + Solar Gold Vest',
  },
  {
    id: 6,
    title: 'Trial 06 · Apex Circuit Finals',
    squadName: 'Apex Circuit Champions',
    squadMembers: ['apex_echo', 'apex_kira', 'apex_vortex', 'apex_nova', 'apex_zeno'],
    briefing: 'Grand Finals in Prism Vault: defeat the reigning Apex Circuit Champions in full 3-capture CTF!',
    mapId: 'prism-vault',
    mode: 'ctf',
    scoreLimit: 3,
    timeLimitSec: 360,
    botSkill: 1.06,
    xpReward: 500,
    unlockSkin: 'apex-iridescent',
    unlockTitle: 'Apex Champion',
    rewardLabel: 'Apex Iridescent Skin + "Apex Champion" Title',
  },
]

export function todayDateString(): string {
  return new Date().toISOString().slice(0, 10)
}

export const MODE_LABELS: Record<GameMode, string> = {
  tdm: 'Team Deathmatch',
  ctf: 'Capture the Flag',
  koth: 'King of the Hill',
  dom: 'Domination',
}

export const MODE_SHORT_LABELS: Record<GameMode, string> = {
  tdm: 'TDM',
  ctf: 'CTF',
  koth: 'Hill',
  dom: 'Zones',
}

export const RANK_TIERS: Array<{ name: string; minXp: number }> = [
  { name: 'Bronze I', minXp: 0 },
  { name: 'Silver II', minXp: 200 },
  { name: 'Gold II', minXp: 500 },
  { name: 'Platinum II', minXp: 900 },
  { name: 'Diamond I', minXp: 1400 },
  { name: 'Neon Apex', minXp: 2200 },
]

export function rankForXp(xp: number): string {
  for (let i = RANK_TIERS.length - 1; i >= 0; i--) {
    if (xp >= RANK_TIERS[i].minXp) return RANK_TIERS[i].name
  }
  return RANK_TIERS[0].name
}

export interface LevelProgress {
  level: number
  currentInLevel: number
  neededForNext: number
  remaining: number
  pct: number
}

/** Progressive player level derived cleanly from total XP. */
export function levelProgressForXp(xp: number): LevelProgress {
  let rem = Math.max(0, Math.floor(xp))
  let level = 1
  let need = 200
  while (rem >= need && level < 99) {
    rem -= need
    level++
    need = 200 + (level - 1) * 80
  }
  return {
    level,
    currentInLevel: rem,
    neededForNext: need,
    remaining: Math.max(0, need - rem),
    pct: Math.min(100, Math.round((rem / Math.max(1, need)) * 100)),
  }
}

export interface RankProgress {
  rank: string
  nextRank: string | null
  currentInTier: number
  neededForNext: number
  remaining: number
  pct: number
}

/** Rank tier progression bar derived cleanly from total XP. */
export function rankProgressForXp(xp: number): RankProgress {
  const safeXp = Math.max(0, Math.floor(xp))
  let idx = 0
  for (let i = RANK_TIERS.length - 1; i >= 0; i--) {
    if (safeXp >= RANK_TIERS[i].minXp) {
      idx = i
      break
    }
  }
  const cur = RANK_TIERS[idx]
  const next = RANK_TIERS[idx + 1] ?? null
  if (!next) {
    return {
      rank: cur.name,
      nextRank: null,
      currentInTier: safeXp - cur.minXp,
      neededForNext: 1,
      remaining: 0,
      pct: 100,
    }
  }
  const span = Math.max(1, next.minXp - cur.minXp)
  const inTier = Math.max(0, safeXp - cur.minXp)
  return {
    rank: cur.name,
    nextRank: next.name,
    currentInTier: inTier,
    neededForNext: span,
    remaining: Math.max(0, next.minXp - safeXp),
    pct: Math.min(100, Math.round((inTier / span) * 100)),
  }
}

/** Unified round score points shown on the end-of-round leaderboard. */
export function computeRoundPoints(p: Pick<PlayerState, 'stats'>): number {
  return matchPoints(p.stats)
}

export interface NextRoundVoteOption {
  id: string
  mapId: MapId
  mapName: string
  mode: GameMode
  modeLabel: string
  modeShort: string
}

const VOTE_ROTATION_POOL: Array<{ mapId: MapId; mode: GameMode }> = [
  { mapId: 'cyber-maze', mode: 'tdm' },
  { mapId: 'prism-vault', mode: 'ctf' },
  { mapId: 'skyline-deck', mode: 'koth' },
  { mapId: 'reactor-core', mode: 'dom' },
  { mapId: 'skyline-deck', mode: 'tdm' },
  { mapId: 'cyber-maze', mode: 'koth' },
  { mapId: 'reactor-core', mode: 'tdm' },
  { mapId: 'prism-vault', mode: 'dom' },
]

/** Builds 3 distinct map + mode ballot choices for end-of-round voting. */
export function buildNextRoundVoteOptions(
  currentMap: MapId,
  currentMode: GameMode,
  roundIndex = 0,
): NextRoundVoteOption[] {
  const candidates = VOTE_ROTATION_POOL.filter(
    (c) => !(c.mapId === currentMap && c.mode === currentMode),
  )
  const picked: Array<{ mapId: MapId; mode: GameMode }> = []
  const usedMaps = new Set<MapId>()
  const start = ((roundIndex % candidates.length) + candidates.length) % candidates.length

  // First pass: prefer 3 distinct maps for maximum variety
  for (let i = 0; i < candidates.length && picked.length < 3; i++) {
    const c = candidates[(start + i) % candidates.length]
    if (!usedMaps.has(c.mapId)) {
      usedMaps.add(c.mapId)
      picked.push(c)
    }
  }
  for (let i = 0; i < candidates.length && picked.length < 3; i++) {
    const c = candidates[(start + i) % candidates.length]
    if (!picked.includes(c)) picked.push(c)
  }

  return picked.map((c, idx) => ({
    id: `vote-${idx}-${c.mapId}-${c.mode}`,
    mapId: c.mapId,
    mapName: ARENA_MAPS[c.mapId].name,
    mode: c.mode,
    modeLabel: MODE_LABELS[c.mode],
    modeShort: MODE_SHORT_LABELS[c.mode],
  }))
}

export function makeDailyContract(date: string): PlayerProfile['dailyContract'] {
  const hash = [...date].reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  const kinds: Array<PlayerProfile['dailyContract']['kind']> = ['tags', 'bankshots', 'objectives', 'wins']
  const kind = kinds[hash % kinds.length]
  if (kind === 'bankshots') {
    return { date, kind, label: 'Score 2 Mirror Bankshots', target: 2, progress: 0, claimed: false, xpReward: 160 }
  }
  if (kind === 'wins') {
    return { date, kind, label: 'Win 2 Arena Matches', target: 2, progress: 0, claimed: false, xpReward: 180 }
  }
  if (kind === 'objectives') {
    return { date, kind, label: 'Earn 120 Objective Points', target: 120, progress: 0, claimed: false, xpReward: 150 }
  }
  return { date, kind: 'tags', label: 'Tag 12 Opponents', target: 12, progress: 0, claimed: false, xpReward: 140 }
}

export function createDefaultProfile(playerId = 'guest', handle = 'pilot_01', displayName = 'Neon Pilot'): PlayerProfile {
  const today = todayDateString()
  return {
    playerId,
    handle,
    displayName,
    xp: 0,
    rank: 'Bronze I',
    elo: 1150,
    wins: 0,
    matches: 0,
    totalTags: 0,
    totalBankshots: 0,
    winStreak: 0,
    bestWinStreak: 0,
    unlockedWeapons: ['pulse-carbine', 'prism-scatter', 'rail-lance', 'helios-dmr'],
    unlockedSkins: ['carbon-obsidian'],
    unlockedTitles: ['Arena Rookie'],
    completedTrials: [],
    storyProgress: {},
    preferredDifficulty: 'normal',
    equippedLoadout: [DEFAULT_LOADOUTS[0].weapon, DEFAULT_LOADOUTS[1].weapon, DEFAULT_LOADOUTS[2].weapon],
    equippedAbilityQ: 'phase-dash',
    equippedAbilityE: 'med-stim',
    equippedSkin: 'carbon-obsidian',
    equippedVestColor: 0x00f5ff,
    equippedTitle: 'Arena Rookie',
    dailyContract: makeDailyContract(today),
    loginStreak: 1,
    lastLoginDate: today,
    settings: {
      sensitivity: 1.0,
      fov: 82,
      volume: 0.55,
      music: true,
      quality: 'high',
      autoFireTouch: true,
    },
  }
}

export interface MatchRewardSummary {
  xpGained: number
  eloDelta: number
  newUnlocks: string[]
  contractCompleted: boolean
  trialCompleted: number | null
}

/** Applies post-match XP, Elo, weapon/skin/trial unlocks, and daily contract progress. */
export function applyMatchOutcome(
  profile: PlayerProfile,
  outcome: {
    won: boolean
    tags: number
    tagged: number
    bankshots: number
    objectiveScore: number
    trialId?: number | null
  },
): MatchRewardSummary {
  const today = todayDateString()
  if (profile.dailyContract.date !== today) {
    profile.dailyContract = makeDailyContract(today)
  }
  if (profile.lastLoginDate !== today) {
    profile.loginStreak = Math.min(30, profile.loginStreak + 1)
    profile.lastLoginDate = today
  }

  let xp = 45 + outcome.tags * 14 + outcome.bankshots * 25 + Math.round(outcome.objectiveScore * 0.4)
  if (outcome.won) xp += 85

  const newUnlocks: string[] = []
  let trialCompleted: number | null = null

  if (outcome.won && outcome.trialId) {
    const trial = CAMPAIGN_TRIALS.find((t) => t.id === outcome.trialId)
    if (trial && !profile.completedTrials.includes(trial.id)) {
      profile.completedTrials.push(trial.id)
      trialCompleted = trial.id
      xp += trial.xpReward
      if (trial.unlockWeapon && !profile.unlockedWeapons.includes(trial.unlockWeapon)) {
        profile.unlockedWeapons.push(trial.unlockWeapon)
        newUnlocks.push(trial.unlockWeapon)
      }
      if (trial.unlockSkin && !profile.unlockedSkins.includes(trial.unlockSkin)) {
        profile.unlockedSkins.push(trial.unlockSkin)
        newUnlocks.push(trial.unlockSkin)
      }
      if (trial.unlockTitle && !profile.unlockedTitles.includes(trial.unlockTitle)) {
        profile.unlockedTitles.push(trial.unlockTitle)
        newUnlocks.push(trial.unlockTitle)
      }
    }
  }

  // Daily contract progress
  let contractCompleted = false
  if (!profile.dailyContract.claimed) {
    const delta =
      profile.dailyContract.kind === 'tags'
        ? outcome.tags
        : profile.dailyContract.kind === 'bankshots'
          ? outcome.bankshots
          : profile.dailyContract.kind === 'objectives'
            ? Math.round(outcome.objectiveScore)
            : outcome.won
              ? 1
              : 0
    profile.dailyContract.progress = Math.min(profile.dailyContract.target, profile.dailyContract.progress + delta)
    if (profile.dailyContract.progress >= profile.dailyContract.target) {
      profile.dailyContract.claimed = true
      contractCompleted = true
      xp += profile.dailyContract.xpReward
    }
  }

  profile.xp += xp
  profile.rank = rankForXp(profile.xp)
  profile.matches++
  profile.totalTags += outcome.tags
  profile.totalBankshots += outcome.bankshots
  if (outcome.won) {
    profile.wins++
    profile.winStreak++
    if (profile.winStreak > profile.bestWinStreak) profile.bestWinStreak = profile.winStreak
  } else {
    profile.winStreak = 0
  }

  const eloDelta = outcome.won
    ? Math.max(12, Math.min(34, 22 + outcome.tags - outcome.tagged))
    : Math.min(-6, Math.max(-22, -14 + Math.floor((outcome.tags - outcome.tagged) / 2)))
  profile.elo = Math.max(800, profile.elo + eloDelta)

  // Check XP-based blaster unlocks
  for (const w of WEAPON_LIST) {
    if (profile.xp >= w.unlockXp && !profile.unlockedWeapons.includes(w.id)) {
      profile.unlockedWeapons.push(w.id)
      newUnlocks.push(w.name)
    }
  }

  return { xpGained: xp, eloDelta, newUnlocks, contractCompleted, trialCompleted }
}
