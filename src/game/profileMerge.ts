/**
 * Merges two saved copies of a player's profile (this browser's and the
 * server's) without losing progress from either: counters and unlocks keep the
 * larger value or the union, campaign records keep each mission's best, and
 * preferences (loadout, settings, callsign) come from the copy saved last.
 *
 * Pure and dependency-free so the Worker applies the same merge on every save.
 */
import type { CampaignDifficulty, PlayerProfile, StoryMissionRecord } from './types'

type LooseProfile = Partial<PlayerProfile>

const DIFFICULTY_ORDER: Record<CampaignDifficulty, number> = { normal: 1, heroic: 2, legendary: 3 }

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

function union<T extends string | number>(a: readonly T[], b: readonly T[]): T[] {
  const out = [...a]
  for (const x of b) if (!out.includes(x)) out.push(x)
  return out
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function cleanRecord(v: unknown): StoryMissionRecord | null {
  if (!isRecord(v) || v.cleared !== true) return null
  const diff = v.bestDifficulty
  if (diff !== 'normal' && diff !== 'heroic' && diff !== 'legendary') return null
  const medals = Math.max(1, Math.min(3, Math.round(num(v.medals, 1)))) as 1 | 2 | 3
  return {
    cleared: true,
    bestDifficulty: diff,
    bestTimeSec: Math.max(0, Math.round(num(v.bestTimeSec, 0))),
    bestScore: Math.max(0, Math.round(num(v.bestScore, 0))),
    medals,
  }
}

function mergeRecord(a: StoryMissionRecord | null, b: StoryMissionRecord | null): StoryMissionRecord | null {
  if (!a) return b
  if (!b) return a
  return {
    cleared: true,
    bestDifficulty:
      DIFFICULTY_ORDER[a.bestDifficulty] >= DIFFICULTY_ORDER[b.bestDifficulty] ? a.bestDifficulty : b.bestDifficulty,
    bestTimeSec: a.bestTimeSec > 0 && b.bestTimeSec > 0 ? Math.min(a.bestTimeSec, b.bestTimeSec) : Math.max(a.bestTimeSec, b.bestTimeSec),
    bestScore: Math.max(a.bestScore, b.bestScore),
    medals: Math.max(a.medals, b.medals) as 1 | 2 | 3,
  }
}

/**
 * Returns a profile holding everything either copy earned. `base` supplies any
 * field neither copy has (pass a default profile on the client).
 */
export function mergeProfiles<T extends LooseProfile>(base: T, a: LooseProfile | null | undefined, b: LooseProfile | null | undefined): T & { savedAt: number } {
  const left: LooseProfile = isRecord(a) ? a : {}
  const right: LooseProfile = isRecord(b) ? b : {}
  const leftAt = num(left.savedAt, 0)
  const rightAt = num(right.savedAt, 0)
  // Preferences follow the copy saved last; on a tie the second argument wins.
  const newer = rightAt >= leftAt ? right : left
  const older = newer === right ? left : right
  // Run state (Elo, streak, today's contract) follows the copy that has played more.
  const played = num(right.matches) >= num(left.matches) ? right : left

  const out: Record<string, unknown> = { ...base, ...older, ...newer }

  const maxOf = (key: keyof PlayerProfile) => {
    out[key] = Math.max(num(left[key], 0), num(right[key], 0), num(base[key], 0))
  }
  for (const k of ['xp', 'wins', 'matches', 'totalTags', 'totalBankshots', 'bestWinStreak', 'loginStreak'] as const) {
    maxOf(k)
  }
  const higherXp = num(right.xp) >= num(left.xp) ? right : left
  if (typeof higherXp.rank === 'string') out.rank = higherXp.rank
  for (const k of ['elo', 'winStreak', 'dailyContract', 'lastLoginDate'] as const) {
    if (played[k] !== undefined) out[k] = played[k]
  }

  out.unlockedWeapons = union(union(strList(base.unlockedWeapons), strList(left.unlockedWeapons)), strList(right.unlockedWeapons))
  out.unlockedSkins = union(union(strList(base.unlockedSkins), strList(left.unlockedSkins)), strList(right.unlockedSkins))
  out.unlockedTitles = union(union(strList(base.unlockedTitles), strList(left.unlockedTitles)), strList(right.unlockedTitles))
  const trialsOf = (p: LooseProfile) => (Array.isArray(p.completedTrials) ? p.completedTrials.filter((x) => typeof x === 'number') : [])
  out.completedTrials = union(union(trialsOf(base), trialsOf(left)), trialsOf(right))

  const story: Record<string, StoryMissionRecord> = {}
  const leftStory = isRecord(left.storyProgress) ? left.storyProgress : {}
  const rightStory = isRecord(right.storyProgress) ? right.storyProgress : {}
  for (const id of new Set([...Object.keys(leftStory), ...Object.keys(rightStory)])) {
    const merged = mergeRecord(cleanRecord(leftStory[id]), cleanRecord(rightStory[id]))
    if (merged) story[id] = merged
  }
  out.storyProgress = story

  const baseSettings = isRecord(base.settings) ? base.settings : {}
  const olderSettings = isRecord(older.settings) ? older.settings : {}
  const newerSettings = isRecord(newer.settings) ? newer.settings : {}
  out.settings = { ...baseSettings, ...olderSettings, ...newerSettings }

  out.savedAt = Math.max(leftAt, rightAt)
  return out as T & { savedAt: number }
}
