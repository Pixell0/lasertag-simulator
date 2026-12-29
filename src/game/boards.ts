/**
 * Leaderboards: the boards the home screen shows and the scoring rules the
 * Worker re-applies to every submission. Pure data and math (no DOM, no
 * Three.js) so the client and the Worker share one definition.
 */
import type { CampaignDifficulty, GameMode, MapId } from './types'

export type BoardGroup = 'career' | 'modes' | 'maps' | 'missions'

export interface BoardDef {
  id: string
  group: BoardGroup
  /** Full name, e.g. "Team Deathmatch". */
  label: string
  /** Chip label, e.g. "TDM". */
  short: string
  /** What the score column ranks. */
  scoreLabel: string
  /** The secondary column kept with each player's best. */
  detail: 'wins' | 'tags' | 'time'
}

/** Career XP keeps the original `global` board id so existing rows carry over. */
export const CAREER_BOARD = 'global'

export const MODE_BOARD: Record<GameMode, string> = {
  tdm: 'mode-tdm',
  ctf: 'mode-ctf',
  koth: 'mode-koth',
  dom: 'mode-dom',
}

export const MAP_BOARD: Record<MapId, string> = {
  'cyber-maze': 'map-cyber-maze',
  'prism-vault': 'map-prism-vault',
  'skyline-deck': 'map-skyline-deck',
  'reactor-core': 'map-reactor-core',
}

/** Mirrors STORY_MISSIONS (ids and par times); tests keep the two in step. */
export const BOARD_MISSIONS: ReadonlyArray<{ id: string; number: number; title: string; parTimeSec: number }> = [
  { id: 'm1-pillar-of-neon', number: 1, title: 'Neon Cup', parTimeSec: 185 },
  { id: 'm2-silent-conduit', number: 2, title: 'Dockside Heist', parTimeSec: 205 },
  { id: 'm3-two-mirrors', number: 3, title: 'Two Mirrors', parTimeSec: 215 },
  { id: 'm4-skyline-assault', number: 4, title: 'Skyline Assault', parTimeSec: 225 },
  { id: 'm5-maw-of-the-core', number: 5, title: 'The Maw of the Core', parTimeSec: 235 },
  { id: 'm6-halo-of-light', number: 6, title: 'Halo of Light', parTimeSec: 265 },
]

export function missionBoardId(missionNumber: number): string {
  return `mission-${missionNumber}`
}

const MODE_NAMES: Record<GameMode, [string, string]> = {
  tdm: ['Team Deathmatch', 'TDM'],
  ctf: ['Capture the Flag', 'CTF'],
  koth: ['King of the Hill', 'Hill'],
  dom: ['Domination', 'Zones'],
}

const MAP_NAMES: Record<MapId, string> = {
  'cyber-maze': 'Cyber Maze',
  'prism-vault': 'Prism Vault',
  'skyline-deck': 'Skyline Deck',
  'reactor-core': 'Reactor Core',
}

export const BOARDS: readonly BoardDef[] = [
  { id: CAREER_BOARD, group: 'career', label: 'Career XP', short: 'XP', scoreLabel: 'XP', detail: 'wins' },
  ...(Object.keys(MODE_BOARD) as GameMode[]).map(
    (mode): BoardDef => ({
      id: MODE_BOARD[mode],
      group: 'modes',
      label: MODE_NAMES[mode][0],
      short: MODE_NAMES[mode][1],
      scoreLabel: 'Best round',
      detail: 'tags',
    }),
  ),
  ...(Object.keys(MAP_BOARD) as MapId[]).map(
    (mapId): BoardDef => ({
      id: MAP_BOARD[mapId],
      group: 'maps',
      label: MAP_NAMES[mapId],
      short: MAP_NAMES[mapId].split(' ')[0],
      scoreLabel: 'Best round',
      detail: 'tags',
    }),
  ),
  ...BOARD_MISSIONS.map(
    (m): BoardDef => ({
      id: missionBoardId(m.number),
      group: 'missions',
      label: `0${m.number} · ${m.title}`,
      short: `M0${m.number}`,
      scoreLabel: 'Best score',
      detail: 'time',
    }),
  ),
]

export const BOARD_BY_ID: ReadonlyMap<string, BoardDef> = new Map(BOARDS.map((b) => [b.id, b]))

export const BOARD_GROUPS: ReadonlyArray<{ id: BoardGroup; label: string }> = [
  { id: 'modes', label: 'Modes' },
  { id: 'maps', label: 'Maps' },
  { id: 'missions', label: 'Campaign' },
  { id: 'career', label: 'Career' },
]

// ==================== Scoring rules (re-applied by the Worker) ====================

/** Round points, exactly as the end-of-round table shows them. */
export function matchPoints(stats: { tags: number; assists: number; bankshots: number; objectiveScore: number }): number {
  return stats.tags * 100 + stats.assists * 40 + stats.bankshots * 50 + Math.round(stats.objectiveScore)
}

/** Story mission score multiplier per difficulty (same as the campaign's XP multiplier). */
export const MISSION_DIFFICULTY_MUL: Record<CampaignDifficulty, number> = {
  normal: 1.0,
  heroic: 1.4,
  legendary: 2.0,
}

export function missionScore(opts: {
  kills: number
  bankshots: number
  elapsedSec: number
  parTimeSec: number
  deaths: number
  difficulty: CampaignDifficulty
}): number {
  const timeBonus = Math.max(0, Math.round((opts.parTimeSec - opts.elapsedSec) * 8))
  const base = opts.kills * 120 + opts.bankshots * 75 + timeBonus + Math.max(0, 400 - opts.deaths * 100)
  return Math.max(100, Math.round(base * MISSION_DIFFICULTY_MUL[opts.difficulty]))
}

/** Sanity bounds for what one run can report. */
export const RUN_LIMITS = {
  match: { minSec: 20, maxSec: 1800, maxTags: 150, maxAssists: 150, maxObjective: 4000 },
  mission: { minSec: 30, maxSec: 3600, maxKills: 250, maxDeaths: 99 },
  career: { maxXp: 5_000_000, maxStep: 25_000, maxWins: 100_000 },
  /** Seconds a player must wait between two submissions of one kind. */
  cooldownSec: { match: 15, mission: 20, career: 5 },
} as const

export type RunSubmission =
  | {
      kind: 'match'
      mode: GameMode
      mapId: MapId
      tags: number
      assists: number
      bankshots: number
      objective: number
      durationSec: number
      won: boolean
    }
  | {
      kind: 'mission'
      missionId: string
      difficulty: CampaignDifficulty
      kills: number
      bankshots: number
      deaths: number
      elapsedSec: number
    }
  | { kind: 'career'; xp: number; wins: number }

export function formatBoardDetail(board: BoardDef, detail: number): string {
  if (board.detail === 'time') {
    const s = Math.max(0, Math.round(detail))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }
  if (board.detail === 'wins') return `${detail} ${detail === 1 ? 'win' : 'wins'}`
  return `${detail} ${detail === 1 ? 'tag' : 'tags'}`
}
