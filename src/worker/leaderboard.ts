/**
 * Leaderboard storage and submission rules. Every board row is a real
 * player's best: nothing is seeded, and the Worker recomputes each score from
 * the run's reported stats after checking them against sane bounds.
 */
import {
  BOARD_BY_ID,
  BOARD_MISSIONS,
  CAREER_BOARD,
  MAP_BOARD,
  MODE_BOARD,
  matchPoints,
  missionBoardId,
  missionScore,
  RUN_LIMITS,
  type BoardDef,
  type RunSubmission,
} from '../game/boards'
import type { CampaignDifficulty, GameMode, MapId } from '../game/types'

export interface ScoreRow {
  playerId: string
  board: string
  handle: string
  name: string
  score: number
  detail: number
  updatedAt: number
}

export interface ScoreStore {
  get(board: string, playerId: string): Promise<ScoreRow | null>
  /** Keeps the higher score (and its detail) when the player already has a row. */
  upsertBest(row: ScoreRow): Promise<void>
  top(board: string, limit: number): Promise<ScoreRow[]>
  /** Players strictly ahead of (score, updatedAt): higher score, or equal and earlier. */
  countAhead(board: string, score: number, updatedAt: number): Promise<number>
  count(board: string): Promise<number>
  /** Every board row one player holds. */
  listForPlayer(playerId: string): Promise<ScoreRow[]>
  removePlayer(playerId: string): Promise<void>
  lastSubmitAt(playerId: string, kind: string): Promise<number | null>
  markSubmit(playerId: string, kind: string, at: number): Promise<void>
}

export interface LeaderboardSession {
  playerId: string
  handle: string
  displayName: string
  authenticated: boolean
}

// ==================== D1 store ====================

interface D1Statement {
  bind(...values: unknown[]): D1Statement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<unknown>
}

export interface D1Like {
  prepare(query: string): D1Statement
}

/** Schema the leaderboard needs on top of the original `scores` table. */
export async function ensureLeaderboardSchema(db: D1Like): Promise<void> {
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS score_limits (player_id TEXT NOT NULL, kind TEXT NOT NULL, last_at INTEGER NOT NULL, PRIMARY KEY (player_id, kind))',
    )
    .run()
  try {
    await db.prepare('ALTER TABLE scores ADD COLUMN detail INTEGER NOT NULL DEFAULT 0').run()
  } catch {
    // Column already exists.
  }
}

interface ScoreDbRow {
  player_id: string
  board: string
  handle: string
  display_name: string
  score: number
  detail: number
  updated_at: number
}

function fromDb(r: ScoreDbRow): ScoreRow {
  return {
    playerId: r.player_id,
    board: r.board,
    handle: r.handle,
    name: r.display_name,
    score: r.score,
    detail: r.detail ?? 0,
    updatedAt: r.updated_at,
  }
}

const SELECT_COLS = 'player_id, board, handle, display_name, score, detail, updated_at'

export function createD1ScoreStore(db: D1Like): ScoreStore {
  return {
    async get(board, playerId) {
      const r = await db
        .prepare(`SELECT ${SELECT_COLS} FROM scores WHERE board = ? AND player_id = ?`)
        .bind(board, playerId)
        .first<ScoreDbRow>()
      return r ? fromDb(r) : null
    },
    async upsertBest(row) {
      await db
        .prepare(
          `INSERT INTO scores (player_id, board, handle, display_name, score, elo, win_streak, bankshots, updated_at, detail)
           VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)
           ON CONFLICT(player_id, board) DO UPDATE SET
             handle = excluded.handle,
             display_name = excluded.display_name,
             detail = CASE WHEN excluded.score > scores.score THEN excluded.detail ELSE scores.detail END,
             updated_at = CASE WHEN excluded.score > scores.score THEN excluded.updated_at ELSE scores.updated_at END,
             score = MAX(scores.score, excluded.score)`,
        )
        .bind(row.playerId, row.board, row.handle, row.name, row.score, row.updatedAt, row.detail)
        .run()
    },
    async top(board, limit) {
      const rows = await db
        .prepare(`SELECT ${SELECT_COLS} FROM scores WHERE board = ? AND score > 0 ORDER BY score DESC, updated_at ASC LIMIT ?`)
        .bind(board, limit)
        .all<ScoreDbRow>()
      return rows.results.map(fromDb)
    },
    async countAhead(board, score, updatedAt) {
      const r = await db
        .prepare('SELECT COUNT(*) AS c FROM scores WHERE board = ? AND (score > ? OR (score = ? AND updated_at < ?))')
        .bind(board, score, score, updatedAt)
        .first<{ c: number }>()
      return r?.c ?? 0
    },
    async count(board) {
      const r = await db.prepare('SELECT COUNT(*) AS c FROM scores WHERE board = ? AND score > 0').bind(board).first<{ c: number }>()
      return r?.c ?? 0
    },
    async listForPlayer(playerId) {
      const rows = await db.prepare(`SELECT ${SELECT_COLS} FROM scores WHERE player_id = ?`).bind(playerId).all<ScoreDbRow>()
      return rows.results.map(fromDb)
    },
    async removePlayer(playerId) {
      await db.prepare('DELETE FROM scores WHERE player_id = ?').bind(playerId).run()
    },
    async lastSubmitAt(playerId, kind) {
      const r = await db
        .prepare('SELECT last_at FROM score_limits WHERE player_id = ? AND kind = ?')
        .bind(playerId, kind)
        .first<{ last_at: number }>()
      return r ? r.last_at : null
    },
    async markSubmit(playerId, kind, at) {
      await db
        .prepare(
          'INSERT INTO score_limits (player_id, kind, last_at) VALUES (?, ?, ?) ON CONFLICT(player_id, kind) DO UPDATE SET last_at = excluded.last_at',
        )
        .bind(playerId, kind, at)
        .run()
    },
  }
}

// ==================== In-memory store (unit tests without D1) ====================

export function createMemoryScoreStore(): ScoreStore {
  const rows = new Map<string, ScoreRow>()
  const limits = new Map<string, number>()
  const sorted = (board: string) =>
    [...rows.values()]
      .filter((r) => r.board === board && r.score > 0)
      .sort((a, b) => b.score - a.score || a.updatedAt - b.updatedAt)
  return {
    async get(board, playerId) {
      return rows.get(`${board}|${playerId}`) ?? null
    },
    async upsertBest(row) {
      const key = `${row.board}|${row.playerId}`
      const prev = rows.get(key)
      if (!prev || row.score > prev.score) {
        rows.set(key, { ...row })
      } else {
        rows.set(key, { ...prev, handle: row.handle, name: row.name })
      }
    },
    async top(board, limit) {
      return sorted(board).slice(0, limit)
    },
    async countAhead(board, score, updatedAt) {
      return [...rows.values()].filter(
        (r) => r.board === board && (r.score > score || (r.score === score && r.updatedAt < updatedAt)),
      ).length
    },
    async count(board) {
      return sorted(board).length
    },
    async listForPlayer(playerId) {
      return [...rows.values()].filter((r) => r.playerId === playerId).map((r) => ({ ...r }))
    },
    async removePlayer(playerId) {
      for (const [key, r] of rows) if (r.playerId === playerId) rows.delete(key)
    },
    async lastSubmitAt(playerId, kind) {
      return limits.get(`${playerId}|${kind}`) ?? null
    },
    async markSubmit(playerId, kind, at) {
      limits.set(`${playerId}|${kind}`, at)
    },
  }
}

// ==================== Validation ====================

function int(v: unknown, min: number, max: number): number | null {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) return null
  return v
}

const MODES = new Set(Object.keys(MODE_BOARD))
const MAPS = new Set(Object.keys(MAP_BOARD))
const DIFFICULTIES = new Set(['normal', 'heroic', 'legendary'])

export function parseRunSubmission(body: unknown): { ok: true; run: RunSubmission } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Expected a run object.' }
  const b = body as Record<string, unknown>
  if (b.kind === 'match') {
    const L = RUN_LIMITS.match
    const durationSec = int(b.durationSec, L.minSec, L.maxSec)
    const tags = int(b.tags, 0, L.maxTags)
    const assists = int(b.assists, 0, L.maxAssists)
    const bankshots = int(b.bankshots, 0, L.maxTags)
    const objective = int(b.objective, 0, L.maxObjective)
    if (typeof b.mode !== 'string' || !MODES.has(b.mode)) return { ok: false, error: 'Unknown mode.' }
    if (typeof b.mapId !== 'string' || !MAPS.has(b.mapId)) return { ok: false, error: 'Unknown map.' }
    if (durationSec === null) return { ok: false, error: 'Round length out of range.' }
    if (tags === null || assists === null || bankshots === null || objective === null) {
      return { ok: false, error: 'Round stats out of range.' }
    }
    if (bankshots > tags) return { ok: false, error: 'More bankshots than tags.' }
    // A tag every second for the whole round is already beyond any real player.
    if (tags > durationSec) return { ok: false, error: 'More tags than seconds played.' }
    return {
      ok: true,
      run: {
        kind: 'match',
        mode: b.mode as GameMode,
        mapId: b.mapId as MapId,
        tags,
        assists,
        bankshots,
        objective,
        durationSec,
        won: b.won === true,
      },
    }
  }
  if (b.kind === 'mission') {
    const L = RUN_LIMITS.mission
    const mission = BOARD_MISSIONS.find((m) => m.id === b.missionId)
    if (!mission) return { ok: false, error: 'Unknown mission.' }
    if (typeof b.difficulty !== 'string' || !DIFFICULTIES.has(b.difficulty)) return { ok: false, error: 'Unknown difficulty.' }
    const elapsedSec = int(b.elapsedSec, L.minSec, L.maxSec)
    const kills = int(b.kills, 0, L.maxKills)
    const bankshots = int(b.bankshots, 0, L.maxKills)
    const deaths = int(b.deaths, 0, L.maxDeaths)
    if (elapsedSec === null) return { ok: false, error: 'Mission time out of range.' }
    if (kills === null || bankshots === null || deaths === null) return { ok: false, error: 'Mission stats out of range.' }
    if (bankshots > kills) return { ok: false, error: 'More bankshots than eliminations.' }
    if (kills > elapsedSec) return { ok: false, error: 'More eliminations than seconds played.' }
    return {
      ok: true,
      run: {
        kind: 'mission',
        missionId: mission.id,
        difficulty: b.difficulty as CampaignDifficulty,
        kills,
        bankshots,
        deaths,
        elapsedSec,
      },
    }
  }
  if (b.kind === 'career') {
    const L = RUN_LIMITS.career
    const xp = int(b.xp, 0, L.maxXp)
    const wins = int(b.wins, 0, L.maxWins)
    if (xp === null || wins === null) return { ok: false, error: 'Career stats out of range.' }
    return { ok: true, run: { kind: 'career', xp, wins } }
  }
  return { ok: false, error: 'Unknown run kind.' }
}

// ==================== Names ====================

const NAME_RE = /[^\p{L}\p{N} _.\-]/gu

/** A board shows handles and callsigns, never anything that looks like an email. */
export function boardName(session: LeaderboardSession, requested: unknown): string {
  if (session.authenticated) return session.handle
  const raw = typeof requested === 'string' ? requested : session.displayName
  const clean = raw.replace(NAME_RE, '').trim().slice(0, 20)
  return clean.length >= 2 ? clean : session.handle
}

function publicName(row: ScoreRow): string {
  if (row.playerId.startsWith('fb:')) return row.handle
  if (row.name.includes('@') || row.name.trim().length < 2) return row.handle
  return row.name
}

// ==================== Submit & read ====================

export interface SubmitResult {
  status: number
  body: Record<string, unknown>
}

export async function submitRun(
  store: ScoreStore,
  session: LeaderboardSession,
  body: unknown,
  nowMs: number,
): Promise<SubmitResult> {
  const parsed = parseRunSubmission(body)
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } }
  const run = parsed.run

  const cooldownMs = RUN_LIMITS.cooldownSec[run.kind] * 1000
  const last = await store.lastSubmitAt(session.playerId, run.kind)
  if (last !== null && nowMs - last < cooldownMs) {
    return {
      status: 429,
      body: { error: 'Too many score submissions.', retryAfterSec: Math.ceil((cooldownMs - (nowMs - last)) / 1000) },
    }
  }
  await store.markSubmit(session.playerId, run.kind, nowMs)

  const writes: Array<{ board: string; score: number; detail: number }> = []
  if (run.kind === 'match') {
    const points = matchPoints({
      tags: run.tags,
      assists: run.assists,
      bankshots: run.bankshots,
      objectiveScore: run.objective,
    })
    if (points > 0) {
      writes.push({ board: MODE_BOARD[run.mode], score: points, detail: run.tags })
      writes.push({ board: MAP_BOARD[run.mapId], score: points, detail: run.tags })
    }
  } else if (run.kind === 'mission') {
    const mission = BOARD_MISSIONS.find((m) => m.id === run.missionId)!
    writes.push({
      board: missionBoardId(mission.number),
      score: missionScore({ ...run, parTimeSec: mission.parTimeSec }),
      detail: run.elapsedSec,
    })
  } else {
    // XP only climbs by what play can earn between two saves.
    const prev = await store.get(CAREER_BOARD, session.playerId)
    const xp = Math.min(run.xp, (prev?.score ?? 0) + RUN_LIMITS.career.maxStep)
    if (xp > 0) writes.push({ board: CAREER_BOARD, score: xp, detail: run.wins })
  }

  const name = boardName(session, (body as { name?: unknown }).name)
  const results: Array<{ board: string; score: number; best: number; improved: boolean; rank: number }> = []
  for (const w of writes) {
    const prev = await store.get(w.board, session.playerId)
    await store.upsertBest({
      playerId: session.playerId,
      board: w.board,
      handle: session.handle,
      name,
      score: w.score,
      detail: w.detail,
      updatedAt: nowMs,
    })
    const now = await store.get(w.board, session.playerId)
    const best = now?.score ?? w.score
    results.push({
      board: w.board,
      score: w.score,
      best,
      improved: !prev || w.score > prev.score,
      rank: (await store.countAhead(w.board, best, now?.updatedAt ?? nowMs)) + 1,
    })
  }
  return { status: 200, body: { ok: true, results } }
}

export interface BoardView {
  board: string
  label: string
  scoreLabel: string
  total: number
  entries: Array<{ rank: number; name: string; score: number; detail: number; you: boolean }>
  me: { rank: number; score: number; detail: number } | null
}

export async function readBoard(
  store: ScoreStore,
  board: BoardDef,
  session: LeaderboardSession | null,
  limit = 10,
): Promise<BoardView> {
  const rows = await store.top(board.id, limit)
  let me: BoardView['me'] = null
  if (session) {
    const mine = await store.get(board.id, session.playerId)
    if (mine && mine.score > 0) {
      me = {
        rank: (await store.countAhead(board.id, mine.score, mine.updatedAt)) + 1,
        score: mine.score,
        detail: mine.detail,
      }
    }
  }
  return {
    board: board.id,
    label: board.label,
    scoreLabel: board.scoreLabel,
    total: await store.count(board.id),
    entries: rows.map((r, idx) => ({
      rank: idx + 1,
      name: publicName(r),
      score: r.score,
      detail: r.detail,
      you: session !== null && r.playerId === session.playerId,
    })),
    me,
  }
}

export function lookupBoard(id: unknown): BoardDef | null {
  return typeof id === 'string' ? (BOARD_BY_ID.get(id) ?? null) : null
}
