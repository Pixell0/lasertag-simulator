import { createRealtimeTicket } from '../../freebuff-realtime/server.js'
import { mergeProfiles } from '../game/profileMerge'
import { claimGuest, createD1ClaimStore, createMemoryClaimStore, ensureAccountSchema, type ClaimStore } from './accounts'
import {
  createD1ScoreStore,
  createMemoryScoreStore,
  ensureLeaderboardSchema,
  lookupBoard,
  readBoard,
  submitRun,
  type ScoreStore,
} from './leaderboard'
import {
  FREEBUFF_FRAME_ANCESTORS_CSP,
  createGameSessionStore,
  extractBearerToken,
  isLoopbackRequest,
  isSameOriginWrite,
  resolveExpectedOrigin,
  type JwkSet,
  type MinimalD1Database,
} from './verify-game-token'

export interface WorkerFetcher {
  fetch(request: Request): Promise<Response>
}

export interface WorkerD1PreparedStatement {
  bind(...values: unknown[]): WorkerD1PreparedStatement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<unknown>
}

export interface WorkerD1Database extends MinimalD1Database {
  prepare(query: string): WorkerD1PreparedStatement
  batch(statements: WorkerD1PreparedStatement[]): Promise<unknown[]>
}

export interface Env {
  ASSETS?: WorkerFetcher
  DB?: WorkerD1Database
  REALTIME?: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } }
  APP_ORIGIN?: string
  ADMIN_METRICS_SECRET?: string
}

const REALTIME_PATH = '/.well-known/freebuff/realtime'
const GAME_ID = 'neon-pulse'
const GAME_VERSION = '1.0.0'
const ROOM_RE = /^(public-[1-8]|room-[A-Z0-9]{4,8}|world-[a-z0-9-]{2,24})$/
const FRAME_ANCESTORS_CSP = FREEBUFF_FRAME_ANCESTORS_CSP

export interface WorkerHandlerOptions {
  jwks?: JwkSet
  jwksUrl?: string
  fetchImpl?: typeof fetch
  nowMs?: () => number
}

// In-memory fallback store used when DB binding is unavailable (e.g. isolated unit tests)
const memStore = {
  rooms: new Map<string, { room: string; mode: string; mapId: string; humans: number; bots: number; updatedAt: number }>(),
  scores: createMemoryScoreStore(),
  claims: createMemoryClaimStore(),
  profiles: new Map<string, string>(),
  feedback: [] as Array<{ context: string; vote: string; tags: string[]; note: string; at: number }>,
  telemetry: [] as Array<{ name: string; at: number; data: Record<string, unknown> }>,
}

const PROFILE_MAX_BYTES = 16_384

function scoreStore(env: Env): ScoreStore {
  return env.DB ? createD1ScoreStore(env.DB) : memStore.scores
}

function claimStore(env: Env): ClaimStore {
  return env.DB ? createD1ClaimStore(env.DB) : memStore.claims
}

function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

async function loadProfile(env: Env, playerId: string): Promise<Record<string, unknown> | null> {
  const raw = env.DB
    ? (await env.DB.prepare('SELECT payload FROM profiles WHERE player_id = ?').bind(playerId).first<{ payload: string }>())
        ?.payload
    : memStore.profiles.get(playerId)
  if (!raw) return null
  try {
    return asObject(JSON.parse(raw))
  } catch {
    return null
  }
}

/** Returns false (and stores nothing) when the profile is over the size cap. */
async function storeProfile(env: Env, playerId: string, profile: Record<string, unknown>): Promise<boolean> {
  const serialized = JSON.stringify(profile)
  if (serialized.length > PROFILE_MAX_BYTES) return false
  if (env.DB) {
    await env.DB.prepare(
      'INSERT INTO profiles (player_id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(player_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
    )
      .bind(playerId, serialized, Date.now())
      .run()
  } else {
    memStore.profiles.set(playerId, serialized)
  }
  return true
}

const initializedDbs = new WeakMap<WorkerD1Database, Promise<void>>()

function initDb(db: WorkerD1Database): Promise<void> {
  let pending = initializedDbs.get(db)
  if (!pending) {
    pending = db
      .batch([
        db.prepare(
          'CREATE TABLE IF NOT EXISTS rooms (room TEXT PRIMARY KEY, mode TEXT NOT NULL, map_id TEXT NOT NULL, humans INTEGER NOT NULL, bots INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
        ),
        db.prepare(
          'CREATE TABLE IF NOT EXISTS scores (player_id TEXT NOT NULL, board TEXT NOT NULL, handle TEXT NOT NULL, display_name TEXT NOT NULL, score INTEGER NOT NULL, elo INTEGER NOT NULL, win_streak INTEGER NOT NULL, bankshots INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (player_id, board))',
        ),
        db.prepare('CREATE INDEX IF NOT EXISTS scores_board_rank ON scores(board, score DESC)'),
        db.prepare(
          'CREATE TABLE IF NOT EXISTS profiles (player_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL)',
        ),
        db.prepare(
          'CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, player_id TEXT NOT NULL, context TEXT NOT NULL, vote TEXT NOT NULL, tags TEXT NOT NULL, note TEXT NOT NULL, created_at INTEGER NOT NULL)',
        ),
        db.prepare(
          'CREATE TABLE IF NOT EXISTS telemetry_events (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, player_id TEXT NOT NULL, name TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL)',
        ),
        db.prepare(
          'CREATE TABLE IF NOT EXISTS human_play_profiles (id TEXT PRIMARY KEY, player_id TEXT NOT NULL, mode TEXT NOT NULL, map_id TEXT NOT NULL, avg_reaction_ms REAL NOT NULL, hit_accuracy_pct REAL NOT NULL, jump_pad_usage REAL NOT NULL, strafe_speed REAL NOT NULL, preferred_range REAL NOT NULL, ads_ratio REAL NOT NULL, created_at INTEGER NOT NULL)',
        ),
      ])
      .then(() => ensureLeaderboardSchema(db))
      .then(() => ensureAccountSchema(db))
      // Boards hold real players only; clear any rows a past build may have seeded.
      .then(() => db.prepare("DELETE FROM scores WHERE player_id LIKE 'rival-%'").run())
      .then(() => undefined)
      .catch((err: unknown) => {
        initializedDbs.delete(db)
        throw err
      })
    initializedDbs.set(db, pending)
  }
  return pending
}

function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': FRAME_ANCESTORS_CSP,
    },
  })
}

/** False unless the secret is set and matches; compared as SHA-256 digests, in constant time. */
async function metricsSecretMatches(
  provided: string | null | undefined,
  secret: string | undefined,
): Promise<boolean> {
  if (!secret || !provided) return false
  const encoder = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(secret)),
  ])
  const x = new Uint8Array(a)
  const y = new Uint8Array(b)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!
  return diff === 0
}

async function readBoundedJson<T>(request: Request, maxBytes = 16_384): Promise<T | null> {
  if (!request.body) return null
  const reader = request.body.getReader()
  let total = 0
  let text = ''
  const decoder = new TextDecoder()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return JSON.parse(text) as T
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

function attachFramingHeaders(response: Response): Response {
  if (response.status === 101) return response
  const headers = new Headers(response.headers)
  headers.delete('X-Frame-Options')
  headers.set('Content-Security-Policy', FRAME_ANCESTORS_CSP)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export function createWorkerHandler(options?: WorkerHandlerOptions) {
  const sessionStore = createGameSessionStore({
    ttlMs: 30 * 86_400_000,
    guestPrefix: 'pilot',
    jwks: options?.jwks,
    jwksUrl: options?.jwksUrl,
    fetchImpl: options?.fetchImpl,
    nowMs: options?.nowMs,
  })

  return async function handle(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    const expectedOrigin = resolveExpectedOrigin(request, env)

    // Loopback WebSocket proxy for local Freebuff Realtime helper
    if (
      path === REALTIME_PATH &&
      isLoopbackRequest(request) &&
      env.REALTIME &&
      request.method === 'GET' &&
      request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    ) {
      return env.REALTIME.get(env.REALTIME.idFromName('hub')).fetch(request)
    }

    if (path === '/healthz') {
      return jsonResponse({
        ok: true,
        gameId: GAME_ID,
        version: GAME_VERSION,
        realtime: Boolean(env.REALTIME),
        db: Boolean(env.DB),
      })
    }

    if (!path.startsWith('/api/')) {
      if (env.ASSETS) {
        const assetRes = await env.ASSETS.fetch(request)
        return attachFramingHeaders(assetRes)
      }
      return jsonResponse({ error: 'Not found.' }, 404)
    }

    if (env.DB) await initDb(env.DB)

    // Strict same-origin check for mutating API routes
    if (request.method !== 'GET' && !isSameOriginWrite(request, expectedOrigin)) {
      return jsonResponse({ error: 'Cross-origin request refused.' }, 403)
    }

    // POST /api/session — Instant guest OR cryptographically verified Freebuff RS256 bridge session
    if (path === '/api/session') {
      if (request.method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405)
      const body = (await readBoundedJson<{ bridgeToken?: string; handle?: string; displayName?: string }>(request, 8192)) ?? {}

      const existingBearer = extractBearerToken(request)
      if (existingBearer && !body.bridgeToken) {
        const existingUser = await sessionStore.authenticateRequest(request, expectedOrigin, env.DB)
        if (existingUser) {
          return jsonResponse({
            playerId: existingUser.playerId,
            handle: existingUser.handle,
            displayName: existingUser.displayName,
            authenticated: existingUser.authenticated,
            token: existingBearer,
          })
        }
      }

      const issued = await sessionStore.issueSession(
        {
          bridgeToken: typeof body.bridgeToken === 'string' ? body.bridgeToken : undefined,
          handle: typeof body.handle === 'string' ? body.handle : undefined,
          displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
        },
        expectedOrigin,
        env.DB,
      )
      if (!issued.ok) {
        return jsonResponse({ error: issued.error }, issued.status)
      }
      return jsonResponse({
        playerId: issued.user.playerId,
        handle: issued.user.handle,
        displayName: issued.user.displayName,
        authenticated: issued.user.authenticated,
        token: issued.token,
      })
    }

  // Public read endpoints (can also include optional Bearer auth)
  if (path === '/api/rooms' && request.method === 'GET') {
    const cutoff = Date.now() - 45_000
    if (env.DB) {
      const rows = await env.DB.prepare(
        'SELECT room, mode, map_id, humans, bots, updated_at FROM rooms WHERE updated_at > ? ORDER BY humans DESC, updated_at DESC LIMIT 20',
      )
        .bind(cutoff)
        .all<{ room: string; mode: string; map_id: string; humans: number; bots: number; updated_at: number }>()
      return jsonResponse({
        rooms: rows.results.map((r) => ({
          room: r.room,
          mode: r.mode,
          mapId: r.map_id,
          humans: r.humans,
          bots: r.bots,
          maxPlayers: 10,
          updatedAt: r.updated_at,
        })),
      })
    }
    const rooms = [...memStore.rooms.values()]
      .filter((r) => r.updatedAt > cutoff)
      .map((r) => ({ ...r, maxPlayers: 10 }))
    return jsonResponse({ rooms })
  }

  // GET /api/leaderboard?board=<id> — real players' bests; `me` when a Bearer token is sent
  if (path === '/api/leaderboard' && request.method === 'GET') {
    const board = lookupBoard(url.searchParams.get('board') || 'global')
    if (!board) return jsonResponse({ error: 'Unknown board.' }, 404)
    const viewer = extractBearerToken(request)
      ? await sessionStore.authenticateRequest(request, expectedOrigin, env.DB)
      : null
    return jsonResponse(await readBoard(scoreStore(env), board, viewer))
  }

  if (path === '/api/admin/metrics' && request.method === 'GET') {
    if (!(await metricsSecretMatches(request.headers.get('x-metrics-secret'), env.ADMIN_METRICS_SECRET))) {
      return jsonResponse({ error: 'Unauthorized.' }, 401)
    }
    const dayAgo = Date.now() - 86_400_000
    if (env.DB) {
      const plays = await env.DB.prepare("SELECT COUNT(*) AS c FROM telemetry_events WHERE name = 'match_end' AND created_at > ?")
        .bind(dayAgo)
        .first<{ c: number }>()
      const uniquePlayers = await env.DB.prepare('SELECT COUNT(DISTINCT player_id) AS c FROM telemetry_events WHERE created_at > ?')
        .bind(dayAgo)
        .first<{ c: number }>()
      const fbRows = await env.DB.prepare(
        'SELECT context, SUM(CASE WHEN vote = "up" THEN 1 ELSE 0 END) AS up, SUM(CASE WHEN vote = "down" THEN 1 ELSE 0 END) AS down FROM feedback GROUP BY context LIMIT 30',
      ).all<{ context: string; up: number; down: number }>()
      const styleAvg = await env.DB.prepare(
        'SELECT AVG(avg_reaction_ms) AS reaction, AVG(hit_accuracy_pct) AS acc, AVG(preferred_range) AS range, AVG(ads_ratio) AS ads FROM human_play_profiles WHERE created_at > ?',
      )
        .bind(dayAgo)
        .first<{ reaction: number | null; acc: number | null; range: number | null; ads: number | null }>()
      return jsonResponse({
        gameId: GAME_ID,
        windowHours: 24,
        plays24h: plays?.c ?? 0,
        uniquePlayers24h: uniquePlayers?.c ?? 0,
        feedbackByContext: fbRows.results,
        humanStyleAverages: styleAvg,
      })
    }
    return jsonResponse({
      gameId: GAME_ID,
      windowHours: 24,
      plays24h: memStore.telemetry.filter((e) => e.name === 'match_end').length,
      feedbackCount: memStore.feedback.length,
    })
  }

    // All remaining /api/* routes REQUIRE Authorization: Bearer <token>
    const session = await sessionStore.authenticateRequest(request, expectedOrigin, env.DB)
    if (!session) {
      return jsonResponse({ error: 'Valid Authorization Bearer token required.' }, 401)
    }

    // POST /api/realtime/ticket
    if (path === '/api/realtime/ticket') {
      if (request.method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405)
      if (!env.REALTIME) return jsonResponse({ error: 'Realtime is not enabled.' }, 503)
      if (!expectedOrigin) return jsonResponse({ error: 'Untrusted site origin.' }, 403)
      const body = await readBoundedJson<{ room?: string }>(request, 512)
      if (!body || typeof body.room !== 'string' || !ROOM_RE.test(body.room)) {
        return jsonResponse({ error: 'Invalid room name.' }, 400)
      }
      try {
        const ticket = await createRealtimeTicket(env, {
          room: body.room,
          userId: session.playerId,
          origin: expectedOrigin,
          publish: true,
          presence: true,
        })
        if (isLoopbackRequest(request)) {
          const sock = new URL(ticket.websocketUrl)
          const app = new URL(expectedOrigin)
          sock.protocol = app.protocol === 'https:' ? 'wss:' : 'ws:'
          sock.host = app.host
          ticket.websocketUrl = sock.href
        }
        return jsonResponse(ticket)
      } catch {
        return jsonResponse({ error: 'Realtime hub unavailable.' }, 503)
      }
    }

  // POST /api/rooms/heartbeat
  if (path === '/api/rooms/heartbeat' && request.method === 'POST') {
    const body = await readBoundedJson<{ room?: string; mode?: string; mapId?: string; humans?: number; bots?: number }>(request, 1024)
    if (!body || typeof body.room !== 'string' || !ROOM_RE.test(body.room)) {
      return jsonResponse({ error: 'Invalid room.' }, 400)
    }
    const mode = typeof body.mode === 'string' ? body.mode.slice(0, 12) : 'tdm'
    const mapId = typeof body.mapId === 'string' ? body.mapId.slice(0, 24) : 'cyber-maze'
    const humans = Math.max(0, Math.min(10, Math.floor(Number(body.humans) || 1)))
    const bots = Math.max(0, Math.min(10, Math.floor(Number(body.bots) || 0)))
    const now = Date.now()
    if (env.DB) {
      await env.DB.prepare(
        'INSERT INTO rooms (room, mode, map_id, humans, bots, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(room) DO UPDATE SET mode = excluded.mode, map_id = excluded.map_id, humans = excluded.humans, bots = excluded.bots, updated_at = excluded.updated_at',
      )
        .bind(body.room, mode, mapId, humans, bots, now)
        .run()
    } else {
      memStore.rooms.set(body.room, { room: body.room, mode, mapId, humans, bots, updatedAt: now })
    }
    return jsonResponse({ ok: true })
  }

  // POST /api/leaderboard — one finished run; the Worker re-scores it and keeps each player's best
  if (path === '/api/leaderboard' && request.method === 'POST') {
    const body = await readBoundedJson<Record<string, unknown>>(request, 2048)
    const result = await submitRun(scoreStore(env), session, body, options?.nowMs?.() ?? Date.now())
    return jsonResponse(result.body, result.status)
  }

  // GET/POST /api/profile
  if (path === '/api/profile') {
    if (request.method === 'GET') {
      return jsonResponse({ profile: await loadProfile(env, session.playerId) })
    }
    if (request.method === 'POST') {
      const body = await readBoundedJson<{ profile?: unknown }>(request, PROFILE_MAX_BYTES)
      const incoming = asObject(body?.profile)
      if (!incoming) return jsonResponse({ error: 'Expected profile object.' }, 400)
      // Merge with the stored copy so a stale tab or device never rolls progress back.
      const merged = mergeProfiles({}, await loadProfile(env, session.playerId), incoming)
      if (!(await storeProfile(env, session.playerId, merged))) {
        return jsonResponse({ error: 'Profile too large.' }, 413)
      }
      return jsonResponse({ ok: true, profile: merged })
    }
    return jsonResponse({ error: 'Method not allowed.' }, 405)
  }

  // POST /api/account/claim-guest — a signed-in Freebuff player takes over this browser's guest
  // progress and best scores, once per guest; neither side loses anything.
  if (path === '/api/account/claim-guest' && request.method === 'POST') {
    if (!session.authenticated || !session.playerId.startsWith('fb:')) {
      return jsonResponse({ error: 'Sign in with Freebuff to claim guest progress.' }, 403)
    }
    const body = await readBoundedJson<{ guestToken?: unknown; guestProfile?: unknown }>(request, PROFILE_MAX_BYTES + 1024)
    let guestId: string | null = null
    if (typeof body?.guestToken === 'string' && body.guestToken.length <= 256) {
      const guest = await sessionStore.authenticateRequest(
        new Request(request.url, { headers: { Authorization: `Bearer ${body.guestToken}` } }),
        expectedOrigin,
        env.DB,
      )
      if (guest && !guest.authenticated && guest.playerId.startsWith('guest:')) guestId = guest.playerId
    }
    const result = await claimGuest(
      {
        scores: scoreStore(env),
        claims: claimStore(env),
        loadProfile: (id) => loadProfile(env, id),
        storeProfile: (id, profile) => storeProfile(env, id, profile),
      },
      { playerId: session.playerId, handle: session.handle },
      guestId,
      asObject(body?.guestProfile),
      options?.nowMs?.() ?? Date.now(),
    )
    return jsonResponse({ ok: true, ...result })
  }

  // POST /api/feedback
  if (path === '/api/feedback' && request.method === 'POST') {
    const body = await readBoundedJson<{ context?: string; vote?: string; tags?: string[]; note?: string }>(request, 2048)
    if (!body || typeof body.context !== 'string' || (body.vote !== 'up' && body.vote !== 'down')) {
      return jsonResponse({ error: 'Invalid feedback payload.' }, 400)
    }
    const context = body.context.slice(0, 64)
    const tags = Array.isArray(body.tags) ? body.tags.filter((t) => typeof t === 'string').slice(0, 8) : []
    const note = typeof body.note === 'string' ? body.note.slice(0, 240) : ''
    const now = Date.now()
    if (env.DB) {
      await env.DB.prepare(
        'INSERT INTO feedback (id, player_id, context, vote, tags, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
        .bind(crypto.randomUUID(), session.playerId, context, body.vote, JSON.stringify(tags), note, now)
        .run()
    } else {
      memStore.feedback.push({ context, vote: body.vote, tags, note, at: now })
    }
    return jsonResponse({ ok: true })
  }

  // POST /api/telemetry
  if (path === '/api/telemetry' && request.method === 'POST') {
    const body = await readBoundedJson<{
      sessionId?: string
      events?: Array<{ name?: string; at?: number; data?: Record<string, unknown> }>
    }>(request, 16_384)
    if (!body || !Array.isArray(body.events)) {
      return jsonResponse({ error: 'Invalid telemetry payload.' }, 400)
    }
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 64) : 'unknown'
    const events = body.events.slice(0, 30)
    const now = Date.now()

    for (const ev of events) {
      if (typeof ev?.name !== 'string') continue
      const data = ev.data && typeof ev.data === 'object' ? ev.data : {}
      if (env.DB) {
        await env.DB.prepare(
          'INSERT INTO telemetry_events (id, session_id, player_id, name, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
          .bind(crypto.randomUUID(), sessionId, session.playerId, ev.name.slice(0, 32), JSON.stringify(data), now)
          .run()
        if (ev.name === 'human_style') {
          await env.DB.prepare(
            'INSERT INTO human_play_profiles (id, player_id, mode, map_id, avg_reaction_ms, hit_accuracy_pct, jump_pad_usage, strafe_speed, preferred_range, ads_ratio, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
            .bind(
              crypto.randomUUID(),
              session.playerId,
              String(data.mode ?? 'tdm').slice(0, 16),
              String(data.mapId ?? 'cyber-maze').slice(0, 24),
              Number(data.avgReactionMs) || 240,
              Number(data.hitAccuracyPct) || 35,
              Number(data.jumpPadUsage) || 0,
              Number(data.strafeSpeed) || 6.0,
              Number(data.preferredRange) || 14,
              Number(data.adsRatio) || 0.25,
              now,
            )
            .run()
        }
      } else {
        memStore.telemetry.push({ name: ev.name, at: now, data })
      }
    }
    return jsonResponse({ ok: true, ingested: events.length })
  }

  return jsonResponse({ error: 'Not found.' }, 404)
  }
}

export const handleRequest = createWorkerHandler()

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env)
  },
}
