import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { BOARD_MISSIONS, BOARDS, MISSION_DIFFICULTY_MUL, matchPoints, missionScore } from '../src/game/boards'
import { createDefaultProfile } from '../src/game/campaign'
import { mergeProfiles } from '../src/game/profileMerge'
import { CAMPAIGN_DIFFICULTIES, STORY_MISSIONS } from '../src/game/story'
import { createWorkerHandler, type Env, type WorkerD1Database, type WorkerD1PreparedStatement } from '../src/worker/index'
import { FREEBUFF_GAME_TOKEN_ISSUER, FREEBUFF_GAME_TOKEN_TYP, type JwkSet } from '../src/worker/verify-game-token'

const ORIGIN = 'http://127.0.0.1:8787'

/** A real SQLite database behind the D1 surface the Worker uses, so the SQL itself is exercised. */
function sqliteD1(db = new Database(':memory:')): WorkerD1Database & { raw: Database } {
  const make = (sql: string, params: unknown[] = []): WorkerD1PreparedStatement => ({
    bind: (...values: unknown[]) => make(sql, values),
    first: async <T>() => (db.query(sql).get(...(params as never[])) as T | null) ?? null,
    all: async <T>() => ({ results: db.query(sql).all(...(params as never[])) as T[] }),
    run: async () => db.query(sql).run(...(params as never[])),
  })
  return {
    raw: db,
    prepare: (sql: string) => make(sql),
    batch: async (stmts: WorkerD1PreparedStatement[]) => {
      const out: unknown[] = []
      for (const s of stmts) out.push(await s.run())
      return out
    },
  }
}

function harness(jwks?: JwkSet) {
  let now = 1_800_000_000_000
  const db = sqliteD1()
  const env: Env = { APP_ORIGIN: ORIGIN, DB: db }
  const handle = createWorkerHandler({ nowMs: () => now, jwks })
  const call = (path: string, init: { method?: string; token?: string; body?: unknown } = {}) =>
    handle(
      new Request(`${ORIGIN}${path}`, {
        method: init.method ?? 'GET',
        headers: {
          'Content-Type': 'application/json',
          Origin: ORIGIN,
          ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
      env,
    )
  const guest = async (displayName: string) => {
    const res = await call('/api/session', { method: 'POST', body: { handle: `h_${displayName}`, displayName } })
    return ((await res.json()) as { token: string }).token
  }
  /** Exchanges a Community bridge token for a Worker session, as the game does when embedded. */
  const bridged = async (bridgeToken: string) => {
    const res = await call('/api/session', { method: 'POST', body: { bridgeToken } })
    return { status: res.status, ...((await res.json()) as { token: string; playerId: string; handle: string; authenticated: boolean }) }
  }
  return {
    db,
    call,
    guest,
    bridged,
    nowMs: () => now,
    advance: (sec: number) => {
      now += sec * 1000
    },
  }
}

/** A test signing key and a Community-style RS256 bridge token minter (never a real account or key). */
async function testSigner() {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
  const pub = await crypto.subtle.exportKey('jwk', keyPair.publicKey)
  const jwks: JwkSet = { keys: [{ ...pub, kid: 'test-kid', alg: 'RS256', use: 'sig' }] }
  const b64u = (bytes: Uint8Array) => {
    let str = ''
    for (const b of bytes) str += String.fromCharCode(b)
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
  const mint = async (nowMs: number, claims: { sub: string; handle: string; name: string }) => {
    const enc = new TextEncoder()
    const nowSec = Math.floor(nowMs / 1000)
    const header = b64u(enc.encode(JSON.stringify({ alg: 'RS256', typ: FREEBUFF_GAME_TOKEN_TYP, kid: 'test-kid' })))
    const payload = b64u(
      enc.encode(
        JSON.stringify({
          iss: FREEBUFF_GAME_TOKEN_ISSUER,
          aud: ORIGIN,
          postId: '01a2441e-c5c8-71c2-9a23-59f2c2afb993',
          iat: nowSec - 5,
          exp: nowSec + 600,
          ...claims,
        }),
      ),
    )
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, enc.encode(`${header}.${payload}`)))
    return `${header}.${payload}.${b64u(sig)}`
  }
  return { jwks, mint }
}

const MATCH = {
  kind: 'match',
  mode: 'tdm',
  mapId: 'cyber-maze',
  tags: 12,
  assists: 3,
  bankshots: 2,
  objective: 0,
  durationSec: 180,
  won: true,
}

type BoardJson = {
  total: number
  entries: Array<{ rank: number; name: string; score: number; detail: number; you: boolean }>
  me: { rank: number; score: number; detail: number } | null
}

describe('Leaderboards: real players only, server-scored runs', () => {
  test('a fresh board is empty: no seeded, bot or sample rows', async () => {
    const h = harness()
    for (const b of BOARDS) {
      const res = await h.call(`/api/leaderboard?board=${b.id}`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as BoardJson
      expect(body.entries).toEqual([])
      expect(body.total).toBe(0)
    }
    expect((await h.call('/api/leaderboard?board=not-a-board')).status).toBe(404)
  })

  test('rows a past build seeded are removed when the database is opened', async () => {
    const h = harness()
    h.db.raw.run(
      'CREATE TABLE scores (player_id TEXT NOT NULL, board TEXT NOT NULL, handle TEXT NOT NULL, display_name TEXT NOT NULL, score INTEGER NOT NULL, elo INTEGER NOT NULL, win_streak INTEGER NOT NULL, bankshots INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (player_id, board))',
    )
    h.db.raw.run("INSERT INTO scores VALUES ('rival-echo', 'global', 'echo_77', 'echo_77', 3420, 1640, 7, 42, 1)")
    h.db.raw.run("INSERT INTO scores VALUES ('guest:real', 'global', 'pilot_ab', 'Ace', 900, 1150, 0, 0, 2)")
    const body = (await (await h.call('/api/leaderboard?board=global')).json()) as BoardJson
    expect(body.entries.map((e) => e.name)).toEqual(['Ace'])
  })

  test('a match posts its recomputed points to its mode and map boards', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    const res = await h.call('/api/leaderboard', { method: 'POST', token, body: { ...MATCH, name: 'Ace' } })
    expect(res.status).toBe(200)
    const expected = matchPoints({ tags: 12, assists: 3, bankshots: 2, objectiveScore: 0 })
    const posted = (await res.json()) as { results: Array<{ board: string; best: number; rank: number }> }
    expect(posted.results.map((r) => r.board).sort()).toEqual(['map-cyber-maze', 'mode-tdm'])
    expect(posted.results.every((r) => r.best === expected && r.rank === 1)).toBe(true)

    const board = (await (await h.call('/api/leaderboard?board=mode-tdm', { token })).json()) as BoardJson
    expect(board.entries).toEqual([{ rank: 1, name: 'Ace', score: expected, detail: 12, you: true }])
    expect(board.me).toEqual({ rank: 1, score: expected, detail: 12 })
    // Other modes and maps are untouched.
    expect(((await (await h.call('/api/leaderboard?board=mode-ctf')).json()) as BoardJson).total).toBe(0)
  })

  test('out-of-bounds or inconsistent runs are refused', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    const bad = [
      { ...MATCH, tags: 151 },
      { ...MATCH, bankshots: 13 },
      { ...MATCH, durationSec: 5 },
      { ...MATCH, tags: 30, durationSec: 25 },
      { ...MATCH, mode: 'battle-royale' },
      { ...MATCH, mapId: 'moon' },
      { ...MATCH, tags: 2.5 },
      { kind: 'mission', missionId: 'm9-nope', difficulty: 'normal', kills: 5, bankshots: 0, deaths: 0, elapsedSec: 200 },
      { kind: 'mission', missionId: 'm1-pillar-of-neon', difficulty: 'godlike', kills: 5, bankshots: 0, deaths: 0, elapsedSec: 200 },
      { kind: 'mission', missionId: 'm1-pillar-of-neon', difficulty: 'normal', kills: 5, bankshots: 0, deaths: 0, elapsedSec: 10 },
      { kind: 'career', xp: -5, wins: 0 },
      { board: 'global', score: 999_999 },
    ]
    for (const body of bad) {
      const res = await h.call('/api/leaderboard', { method: 'POST', token, body })
      expect(res.status).toBe(400)
    }
    expect((await h.call('/api/leaderboard', { method: 'POST', body: MATCH })).status).toBe(401)
  })

  test('submissions are rate limited per player and kind', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    expect((await h.call('/api/leaderboard', { method: 'POST', token, body: MATCH })).status).toBe(200)
    h.advance(5)
    expect((await h.call('/api/leaderboard', { method: 'POST', token, body: MATCH })).status).toBe(429)
    // A different kind has its own window.
    expect((await h.call('/api/leaderboard', { method: 'POST', token, body: { kind: 'career', xp: 400, wins: 1 } })).status).toBe(200)
    h.advance(11)
    expect((await h.call('/api/leaderboard', { method: 'POST', token, body: MATCH })).status).toBe(200)
  })

  test('each player keeps only their best; a better run replaces it and its detail', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    await h.call('/api/leaderboard', { method: 'POST', token, body: MATCH })
    h.advance(20)
    const worse = await h.call('/api/leaderboard', { method: 'POST', token, body: { ...MATCH, tags: 3, assists: 0, bankshots: 0 } })
    expect(((await worse.json()) as { results: Array<{ improved: boolean }> }).results[0].improved).toBe(false)
    let board = (await (await h.call('/api/leaderboard?board=mode-tdm')).json()) as BoardJson
    expect(board.entries).toHaveLength(1)
    expect(board.entries[0].score).toBe(matchPoints({ tags: 12, assists: 3, bankshots: 2, objectiveScore: 0 }))
    expect(board.entries[0].detail).toBe(12)

    h.advance(20)
    await h.call('/api/leaderboard', { method: 'POST', token, body: { ...MATCH, tags: 20, assists: 0, bankshots: 0 } })
    board = (await (await h.call('/api/leaderboard?board=mode-tdm')).json()) as BoardJson
    expect(board.entries).toHaveLength(1)
    expect(board.entries[0]).toMatchObject({ score: 2000, detail: 20 })
  })

  test('mission boards rank the server-computed mission score and keep the clear time', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    const run = { kind: 'mission', missionId: 'm2-silent-conduit', difficulty: 'heroic', kills: 18, bankshots: 2, deaths: 1, elapsedSec: 190 }
    expect((await h.call('/api/leaderboard', { method: 'POST', token, body: run })).status).toBe(200)
    const board = (await (await h.call('/api/leaderboard?board=mission-2')).json()) as BoardJson
    expect(board.entries[0]).toMatchObject({
      score: missionScore({ ...run, difficulty: 'heroic', parTimeSec: 205 }),
      detail: 190,
    })
  })

  test('career XP can only climb by what play can earn between saves', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    await h.call('/api/leaderboard', { method: 'POST', token, body: { kind: 'career', xp: 4_000_000, wins: 3 } })
    let board = (await (await h.call('/api/leaderboard?board=global')).json()) as BoardJson
    expect(board.entries[0].score).toBe(25_000)
    h.advance(10)
    await h.call('/api/leaderboard', { method: 'POST', token, body: { kind: 'career', xp: 26_000, wins: 4 } })
    board = (await (await h.call('/api/leaderboard?board=global')).json()) as BoardJson
    expect(board.entries[0]).toMatchObject({ score: 26_000, detail: 4 })
  })

  test('another player sees the first player’s score and their own rank; names never show an email', async () => {
    const h = harness()
    const first = await h.guest('First')
    const second = await h.guest('Second')
    await h.call('/api/leaderboard', { method: 'POST', token: first, body: { ...MATCH, name: 'ace@example.com' } })
    await h.call('/api/leaderboard', { method: 'POST', token: second, body: { ...MATCH, tags: 5, assists: 0, bankshots: 0, name: 'Second' } })

    const seen = (await (await h.call('/api/leaderboard?board=mode-tdm', { token: second })).json()) as BoardJson
    expect(seen.entries.map((e) => e.rank)).toEqual([1, 2])
    expect(seen.entries[0].you).toBe(false)
    expect(seen.entries[0].name).not.toContain('@')
    expect(seen.entries[0].name).toBe('aceexample.com')
    expect(seen.entries[1]).toMatchObject({ name: 'Second', you: true })
    expect(seen.me?.rank).toBe(2)
    expect(JSON.stringify(seen)).not.toContain('guest:')
  })
})

describe('Profiles: saved on the server, merged without losing progress', () => {
  test('save then load round-trips the profile for that player only', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    const other = await h.guest('Other')
    const profile = createDefaultProfile('guest:ace', 'h_Ace', 'Ace')
    profile.xp = 640
    profile.unlockedWeapons.push('arc-smg')
    profile.storyProgress = { 'm1-pillar-of-neon': { cleared: true, bestDifficulty: 'heroic', bestTimeSec: 170, bestScore: 2100, medals: 3 } }
    profile.savedAt = 100
    expect((await h.call('/api/profile', { method: 'POST', token, body: { profile } })).status).toBe(200)

    const loaded = (await (await h.call('/api/profile', { token })).json()) as { profile: typeof profile }
    expect(loaded.profile.xp).toBe(640)
    expect(loaded.profile.unlockedWeapons).toContain('arc-smg')
    expect(loaded.profile.storyProgress?.['m1-pillar-of-neon']?.bestScore).toBe(2100)
    expect(loaded.profile.settings).toEqual(profile.settings)

    const theirs = (await (await h.call('/api/profile', { token: other })).json()) as { profile: unknown }
    expect(theirs.profile).toBeNull()
    expect((await h.call('/api/profile')).status).toBe(401)
  })

  test('a stale save never rolls progress back, while newer preferences win', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    const ahead = createDefaultProfile('p', 'h', 'Ace')
    ahead.xp = 1500
    ahead.matches = 9
    ahead.unlockedWeapons.push('nova-burst')
    ahead.storyProgress = { 'm1-pillar-of-neon': { cleared: true, bestDifficulty: 'legendary', bestTimeSec: 200, bestScore: 3000, medals: 2 } }
    ahead.settings.fov = 90
    ahead.savedAt = 100
    await h.call('/api/profile', { method: 'POST', token, body: { profile: ahead } })

    const stale = createDefaultProfile('p', 'h', 'Ace')
    stale.xp = 300
    stale.matches = 2
    stale.unlockedWeapons.push('arc-smg')
    stale.storyProgress = { 'm1-pillar-of-neon': { cleared: true, bestDifficulty: 'normal', bestTimeSec: 150, bestScore: 1200, medals: 3 } }
    stale.settings.fov = 75
    stale.savedAt = 200
    await h.call('/api/profile', { method: 'POST', token, body: { profile: stale } })

    const { profile } = (await (await h.call('/api/profile', { token })).json()) as { profile: typeof ahead }
    expect(profile.xp).toBe(1500)
    expect(profile.matches).toBe(9)
    expect(profile.unlockedWeapons).toEqual(expect.arrayContaining(['nova-burst', 'arc-smg']))
    expect(profile.storyProgress?.['m1-pillar-of-neon']).toEqual({
      cleared: true,
      bestDifficulty: 'legendary',
      bestTimeSec: 150,
      bestScore: 3000,
      medals: 3,
    })
    expect(profile.settings.fov).toBe(75)
  })

  test('mergeProfiles fills missing fields from the default and keeps both sides’ unlocks', () => {
    const base = createDefaultProfile('p', 'h', 'Pilot')
    const merged = mergeProfiles(base, { xp: 50, unlockedSkins: ['gold-pulse'] }, null)
    expect(merged.xp).toBe(50)
    expect(merged.unlockedSkins).toEqual(expect.arrayContaining(['carbon-obsidian', 'gold-pulse']))
    expect(merged.equippedLoadout).toEqual(base.equippedLoadout)
    expect(merged.settings).toEqual(base.settings)
  })
})

describe('Freebuff accounts: bridged identity, persistent guests, guest to account', () => {
  test('a bridged session is its own fb:<sub> player, saved and ranked under its Freebuff name', async () => {
    const signer = await testSigner()
    const h = harness(signer.jwks)
    const bridge = await signer.mint(h.nowMs(), { sub: 'user_test_0001', handle: 'pixel_ace', name: 'Pixel Ace' })
    const account = await h.bridged(bridge)
    expect(account).toMatchObject({ status: 200, playerId: 'fb:user_test_0001', handle: 'pixel_ace', authenticated: true })

    const profile = createDefaultProfile('fb:user_test_0001', 'pixel_ace', 'pixel_ace')
    profile.xp = 777
    await h.call('/api/profile', { method: 'POST', token: account.token, body: { profile } })
    const loaded = (await (await h.call('/api/profile', { token: account.token })).json()) as { profile: typeof profile }
    expect(loaded.profile.xp).toBe(777)

    // The board shows the Freebuff handle, whatever callsign the client sends.
    await h.call('/api/leaderboard', { method: 'POST', token: account.token, body: { ...MATCH, name: 'Someone Else' } })
    const board = (await (await h.call('/api/leaderboard?board=mode-tdm', { token: account.token })).json()) as BoardJson
    expect(board.entries[0]).toMatchObject({ name: 'pixel_ace', you: true })

    // The resumed session is the same account (the game stores no account token; Community re-signs it).
    const resumed = await h.call('/api/session', { method: 'POST', token: account.token, body: {} })
    expect(((await resumed.json()) as { playerId: string }).playerId).toBe('fb:user_test_0001')
  })

  test('a returning guest resumes the same identity and progress with its saved token', async () => {
    const h = harness()
    const token = await h.guest('Ace')
    const first = (await (await h.call('/api/session', { method: 'POST', token, body: {} })).json()) as { playerId: string; token: string }
    const profile = createDefaultProfile(first.playerId, 'h_Ace', 'Ace')
    profile.xp = 410
    await h.call('/api/profile', { method: 'POST', token, body: { profile } })
    h.advance(3 * 86_400)
    const again = (await (await h.call('/api/session', { method: 'POST', token, body: { handle: 'new_guest' } })).json()) as {
      playerId: string
      token: string
    }
    expect(again.playerId).toBe(first.playerId)
    expect(again.token).toBe(token)
    const loaded = (await (await h.call('/api/profile', { token: again.token })).json()) as { profile: typeof profile }
    expect(loaded.profile.xp).toBe(410)
  })

  test('guest progress and best scores move to the account once, without losing either side', async () => {
    const signer = await testSigner()
    const h = harness(signer.jwks)
    const guestToken = await h.guest('GuestAce')
    const guestProfile = createDefaultProfile('guest', 'h_GuestAce', 'GuestAce')
    guestProfile.xp = 900
    guestProfile.matches = 6
    guestProfile.unlockedWeapons.push('arc-smg')
    guestProfile.storyProgress = { 'm1-pillar-of-neon': { cleared: true, bestDifficulty: 'normal', bestTimeSec: 160, bestScore: 1800, medals: 3 } }
    guestProfile.savedAt = 50
    await h.call('/api/profile', { method: 'POST', token: guestToken, body: { profile: guestProfile } })
    await h.call('/api/leaderboard', { method: 'POST', token: guestToken, body: MATCH }) // mode-tdm + map-cyber-maze
    const guestTdm = matchPoints({ tags: 12, assists: 3, bankshots: 2, objectiveScore: 0 })

    const account = await h.bridged(await signer.mint(h.nowMs(), { sub: 'user_test_0002', handle: 'pixel_ace', name: 'Pixel Ace' }))
    const accountProfile = createDefaultProfile('fb:user_test_0002', 'pixel_ace', 'pixel_ace')
    accountProfile.xp = 300
    accountProfile.unlockedWeapons.push('nova-burst')
    accountProfile.storyProgress = { 'm2-silent-conduit': { cleared: true, bestDifficulty: 'heroic', bestTimeSec: 200, bestScore: 2500, medals: 2 } }
    accountProfile.savedAt = 100
    await h.call('/api/profile', { method: 'POST', token: account.token, body: { profile: accountProfile } })
    // The account already beats the guest on Cyber Maze, but has no TDM score.
    await h.call('/api/leaderboard', {
      method: 'POST',
      token: account.token,
      body: { ...MATCH, mode: 'ctf', tags: 30, assists: 0, bankshots: 0, durationSec: 200 },
    })

    // A guest session cannot claim anything.
    expect((await h.call('/api/account/claim-guest', { method: 'POST', token: guestToken, body: { guestToken } })).status).toBe(403)

    const claim = await h.call('/api/account/claim-guest', { method: 'POST', token: account.token, body: { guestToken } })
    expect(claim.status).toBe(200)
    const claimBody = (await claim.json()) as { claimed: boolean; already: boolean; boardsMoved: number }
    expect(claimBody).toMatchObject({ claimed: true, already: false, boardsMoved: 2 })

    const { profile } = (await (await h.call('/api/profile', { token: account.token })).json()) as { profile: typeof accountProfile }
    expect(profile.xp).toBe(900)
    expect(profile.unlockedWeapons).toEqual(expect.arrayContaining(['arc-smg', 'nova-burst']))
    expect(Object.keys(profile.storyProgress ?? {}).sort()).toEqual(['m1-pillar-of-neon', 'm2-silent-conduit'])
    expect(profile.handle).toBe('pixel_ace')

    const tdm = (await (await h.call('/api/leaderboard?board=mode-tdm', { token: account.token })).json()) as BoardJson
    expect(tdm.entries).toEqual([{ rank: 1, name: 'pixel_ace', score: guestTdm, detail: 12, you: true }])
    const maze = (await (await h.call('/api/leaderboard?board=map-cyber-maze')).json()) as BoardJson
    expect(maze.entries).toHaveLength(1)
    expect(maze.entries[0]).toMatchObject({ name: 'pixel_ace', score: 3000 })

    // Once: the same guest cannot be merged again, here or into another account.
    const again = (await (
      await h.call('/api/account/claim-guest', { method: 'POST', token: account.token, body: { guestToken } })
    ).json()) as { claimed: boolean; already: boolean }
    expect(again).toMatchObject({ claimed: false, already: true })
    const other = await h.bridged(await signer.mint(h.nowMs(), { sub: 'user_test_0003', handle: 'other_one', name: 'Other' }))
    const stolen = (await (
      await h.call('/api/account/claim-guest', { method: 'POST', token: other.token, body: { guestToken } })
    ).json()) as { claimed: boolean; already: boolean }
    expect(stolen).toMatchObject({ claimed: false, already: true })
    expect(((await (await h.call('/api/profile', { token: other.token })).json()) as { profile: unknown }).profile).toBeNull()
  })
})

describe('Board definitions stay in step with the game', () => {
  test('mission boards match the story missions and difficulty multipliers', () => {
    expect(BOARD_MISSIONS.map((m) => [m.id, m.number, m.parTimeSec])).toEqual(
      STORY_MISSIONS.map((m) => [m.id, m.number, m.parTimeSec]),
    )
    for (const [diff, cfg] of Object.entries(CAMPAIGN_DIFFICULTIES)) {
      expect(MISSION_DIFFICULTY_MUL[diff as keyof typeof MISSION_DIFFICULTY_MUL]).toBe(cfg.xpMultiplier)
    }
  })
})
