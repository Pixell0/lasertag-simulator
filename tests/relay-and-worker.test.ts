import { beforeAll, describe, expect, test } from 'bun:test'
import { initPhysics } from '../src/game/physics'
import { createIdleInput } from '../src/game/types'
import { electHost, NeonRelay, type RelayMember, type RelayTransport, type RoundEvent } from '../src/net/relay'
import { buildBoundedDeltaFrame, FRAME_BYTES, packInput, packKeyframe, unpackKeyframe, utf8Bytes } from '../src/net/wire'
import { HUMAN_MAX_HP, MatchEngine } from '../src/game/engine'
import { BOT_CLASS_SPECS } from '../src/game/types'
import { createWorkerHandler, handleRequest, type Env } from '../src/worker/index'
import { FREEBUFF_GAME_TOKEN_ISSUER, FREEBUFF_GAME_TOKEN_TYP, type JwkSet } from '../src/worker/verify-game-token'

beforeAll(async () => {
  await initPhysics()
})

class MockHub {
  private relays = new Map<string, { relay: NeonRelay; userId: string; connId: string; data: unknown }>()

  attach(connId: string, userId: string, create: (transport: RelayTransport) => NeonRelay): NeonRelay {
    const transport: RelayTransport = {
      presence: (data) => {
        const rec = this.relays.get(connId)
        if (!rec) return false
        rec.data = data
        this.broadcastPresence()
        return true
      },
      broadcast: (event, data) => {
        const bytes = utf8Bytes({ type: 'broadcast', event, data })
        if (bytes > 16_384) throw new Error(`Frame exceeded 16 KiB Realtime cap: ${bytes} bytes`)
        for (const [otherId, rec] of this.relays) {
          if (otherId === connId) continue
          rec.relay.receive({ type: 'broadcast', connectionId: connId, userId, event, data })
        }
        return true
      },
      close: () => {
        this.relays.delete(connId)
        this.broadcastPresence()
      },
    }
    const relay = create(transport)
    this.relays.set(connId, { relay, userId, connId, data: null })
    relay.receive({ type: 'ready', connectionId: connId, userId, expiresInMs: 300_000 })
    return relay
  }

  disconnect(connId: string): void {
    this.relays.delete(connId)
    this.broadcastPresence()
  }

  private broadcastPresence(): void {
    const members: RelayMember[] = [...this.relays.values()].map((r) => ({
      connectionId: r.connId,
      userId: r.userId,
      data: r.data,
    }))
    for (const r of this.relays.values()) {
      r.relay.receive({ type: 'presence', members })
    }
  }
}

describe('Realtime Relay: Host Election, Host Migration & Packet Bounds', () => {
  test('joiners decode people with the host engine\'s max health and bots with their class max', () => {
    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', seed: 3 })
    engine.addPlayer({ id: 'guest:host', name: 'Host', team: 'cyan', isBot: false })
    engine.addPlayer({ id: 'guest:joiner', name: 'Joiner', team: 'magenta', isBot: false })
    engine.addPlayer({ id: 'bot-heavy', name: 'Heavy', team: 'magenta', isBot: true, archetype: 'anchor' })
    const snap = unpackKeyframe(packKeyframe(engine.snapshot()))
    for (const id of ['guest:host', 'guest:joiner']) {
      const p = snap.players.find((x) => x.id === id)!
      expect(p.maxVestEnergy).toBe(HUMAN_MAX_HP)
      expect(p.vestEnergy).toBeLessThanOrEqual(p.maxVestEnergy)
      expect(p.maxArmor).toBe(0)
    }
    const heavy = snap.players.find((x) => x.id === 'bot-heavy')!
    expect(heavy.maxVestEnergy).toBe(BOT_CLASS_SPECS.anchor.maxHp)
    expect(heavy.maxArmor).toBe(BOT_CLASS_SPECS.anchor.maxArmor)
    engine.free()
  })

  test('electHost chooses smallest joinedAt, tiebreaks by connectionId, and deduplicates renewed sockets', () => {
    const members: RelayMember[] = [
      { connectionId: 'c-new', userId: 'u1', data: { session: 's1', generation: 'g2', revision: 2, joinedAt: 1000, name: 'Alice', loadout: ['pulse-carbine', 'prism-scatter', 'rail-lance'] } },
      { connectionId: 'c-old', userId: 'u1', data: { session: 's1', generation: 'g1', revision: 1, joinedAt: 1000, name: 'Alice', loadout: ['pulse-carbine', 'prism-scatter', 'rail-lance'] } },
      { connectionId: 'c-bob', userId: 'u2', data: { session: 's2', generation: 'g1', revision: 1, joinedAt: 1200, name: 'Bob', loadout: ['pulse-carbine', 'prism-scatter', 'rail-lance'] } },
    ]
    const res = electHost(members)
    expect(res.deduped.length).toBe(2)
    expect(res.host?.member.connectionId).toBe('c-new')
  })

  test('host migration preserves match state seamlessly when original host disconnects', () => {
    const hub = new MockHub()
    let now = 10_000

    const hostRelay = hub.attach(
      'conn-1',
      'user-1',
      (t) =>
        new NeonRelay(
          {
            room: 'room-K7M2',
            mapId: 'cyber-maze',
            mode: 'tdm',
            localPlayerId: 'user-1',
            localName: 'HostPlayer',
            localLoadout: ['pulse-carbine', 'prism-scatter', 'rail-lance'],
            joinedAt: 1000,
            seed: 55,
          },
          t,
          () => now,
        ),
    )

    const peerRelay = hub.attach(
      'conn-2',
      'user-2',
      (t) =>
        new NeonRelay(
          {
            room: 'room-K7M2',
            mapId: 'cyber-maze',
            mode: 'tdm',
            localPlayerId: 'user-2',
            localName: 'PeerPlayer',
            localLoadout: ['pulse-carbine', 'prism-scatter', 'rail-lance'],
            joinedAt: 2000,
            seed: 55,
          },
          t,
          () => now,
        ),
    )

    expect(hostRelay.getIsHost()).toBe(true)
    expect(peerRelay.getIsHost()).toBe(false)

    // Advance match on Host, mutate score, and flush keyframe + deltas to Peer
    for (let i = 0; i < 45; i++) {
      hostRelay.stepSimulation()
      now += 17
    }
    hostRelay.getEngine()!.scoreCyan = 17
    hostRelay.getEngine()!.scoreMagenta = 12
    now += 2500
    hostRelay.flushNetwork()

    expect(peerRelay.getSnapshot()?.scoreCyan).toBe(17)
    expect(peerRelay.getSnapshot()?.scoreMagenta).toBe(12)

    // Disconnect Host -> Peer automatically takes over as authoritative Host preserving scores & tick!
    const tickBefore = peerRelay.getSnapshot()!.tick
    hub.disconnect('conn-1')
    expect(peerRelay.getIsHost()).toBe(true)
    expect(peerRelay.getHostMigrations()).toBe(1)
    expect(peerRelay.getSnapshot()?.scoreCyan).toBe(17)
    expect(peerRelay.getSnapshot()?.scoreMagenta).toBe(12)

    // New host steps cleanly forward without resetting match
    peerRelay.stepSimulation()
    expect(peerRelay.getSnapshot()!.tick).toBeGreaterThan(tickBefore)

    hostRelay.close()
    peerRelay.close()
  })

  test('a player who joins finds their own seat in the host snapshot', () => {
    // A joiner looks itself up by its localPlayerId; seated under any other id it sat frozen.
    const hub = new MockHub()
    let now = 10_000
    const make = (conn: string, user: string, joinedAt: number) =>
      hub.attach(conn, user, (t) =>
        new NeonRelay(
          {
            room: 'room-SEAT',
            mapId: 'cyber-maze',
            mode: 'tdm',
            localPlayerId: user,
            localName: user,
            localLoadout: ['pulse-carbine', 'prism-scatter', 'rail-lance'],
            joinedAt,
            seed: 7,
          },
          t,
          () => now,
        ),
      )
    const host = make('conn-1', 'guest:host', 1000)
    const joiner = make('conn-2', 'guest:joiner', 2000)
    for (let i = 0; i < 10; i++) {
      host.stepSimulation()
      now += 17
    }
    now += 2500
    host.flushNetwork()
    const seat = joiner.getSnapshot()?.players.find((p) => p.id === 'guest:joiner')
    expect(seat).toBeDefined()
    expect(seat!.isBot).toBe(false)
    host.close()
    joiner.close()
  })

  test('the host publishes the ballot and the next round; votes reach everyone; nobody else can decide', () => {
    // Each player used to tally its own (partly random) votes and pick its own next map,
    // so a host and a joiner could start different rounds.
    const hub = new MockHub()
    const make = (conn: string, user: string, joinedAt: number) =>
      hub.attach(conn, user, (t) =>
        new NeonRelay(
          {
            room: 'public-1',
            mapId: 'cyber-maze',
            mode: 'tdm',
            localPlayerId: user,
            localName: user,
            localLoadout: ['pulse-carbine', 'prism-scatter', 'rail-lance'],
            joinedAt,
          },
          t,
        ),
      )
    const host = make('conn-1', 'guest:host', 1000)
    const joiner = make('conn-2', 'guest:joiner', 2000)
    const atHost: RoundEvent[] = []
    const atJoiner: RoundEvent[] = []
    host.onRoundEvent((e) => atHost.push(e))
    joiner.onRoundEvent((e) => atJoiner.push(e))
    expect(host.getIsHost()).toBe(true)
    expect(host.isJoiner()).toBe(false)
    expect(joiner.isJoiner()).toBe(true)

    const ballot = [
      { mapId: 'prism-vault' as const, mode: 'ctf' as const },
      { mapId: 'skyline-deck' as const, mode: 'koth' as const },
    ]
    host.sendBallot(ballot)
    expect(atJoiner).toEqual([{ type: 'ballot', options: ballot }])

    joiner.sendVote('skyline-deck', 'koth')
    expect(atHost).toEqual([{ type: 'vote', voterId: 'guest:joiner', mapId: 'skyline-deck', mode: 'koth' }])

    // A joiner can neither publish a ballot nor pick the next round.
    joiner.sendBallot([{ mapId: 'reactor-core', mode: 'dom' }])
    joiner.sendNextRound('reactor-core', 'dom')
    expect(atHost.filter((e) => e.type !== 'vote')).toEqual([])

    host.sendNextRound('skyline-deck', 'koth')
    expect(atJoiner.at(-1)).toEqual({ type: 'next', mapId: 'skyline-deck', mode: 'koth' })

    // A decision from any other connection, or naming an unknown map, is ignored.
    joiner.receive({ type: 'broadcast', connectionId: 'conn-9', userId: 'guest:x', event: 'rn', data: { c: ['cyber-maze', 'tdm'] } })
    joiner.receive({ type: 'broadcast', connectionId: 'conn-1', userId: 'guest:host', event: 'rn', data: { c: ['moon', 'tdm'] } })
    expect(atJoiner.filter((e) => e.type === 'next')).toHaveLength(1)
    host.close()
    joiner.close()
  })

  test('input packets <= 128 bytes and delta frames <= 12 KiB even with 10 players & 20 beams', () => {
    const pkt = packInput({ ...createIdleInput(), forward: 1, strafe: -0.75, yaw: 2.345, pitch: -0.412, fire: true, sprint: true })
    expect(utf8Bytes({ k: 'u1:sess-1234', i: pkt })).toBeLessThanOrEqual(128)

    const hub = new MockHub()
    const r = hub.attach(
      'c1',
      'u1',
      (t) =>
        new NeonRelay(
          {
            room: 'public-1',
            mapId: 'cyber-maze',
            mode: 'dom',
            localPlayerId: 'u1',
            localName: 'BenchHost',
            localLoadout: ['pulse-carbine', 'prism-scatter', 'rail-lance'],
          },
          t,
        ),
    )
    const snap = r.getSnapshot()!
    const fakeBeams = Array.from({ length: 24 }, (_, idx) => ({
      id: idx + 1,
      shooterId: snap.players[0].id,
      team: 'cyan' as const,
      weapon: 'rail-lance' as const,
      color: 0xffe600,
      segments: [
        { from: [0, 1.5, 0] as [number, number, number], to: [12.3, 1.8, -11.4] as [number, number, number], bounceIndex: 0 },
        { from: [12.3, 1.8, -11.4] as [number, number, number], to: [-8.1, 1.6, 9.2] as [number, number, number], bounceIndex: 1 },
      ],
      hitPoint: [-8.1, 1.6, 9.2] as [number, number, number],
      hitKind: 'player' as const,
      isBankshot: true,
      createdAt: 1.5,
    }))
    const delta = buildBoundedDeltaFrame(snap, fakeBeams)
    expect(utf8Bytes(delta)).toBeLessThanOrEqual(FRAME_BYTES)
    r.close()
  })
})

describe('Cloudflare Worker API: Framing Headers, Bearer Auth & RS256 JWKS Verification', () => {
  const baseEnv: Env = {
    APP_ORIGIN: 'http://127.0.0.1:8787',
  }

  test('GET /healthz sends frame-ancestors CSP and NEVER sets X-Frame-Options', async () => {
    const res = await handleRequest(new Request('http://127.0.0.1:8787/healthz'), baseEnv)
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Frame-Options')).toBeNull()
    expect(res.headers.get('Content-Security-Policy')).toContain('https://freebuff.com')
    const body = (await res.json()) as { ok: boolean; gameId: string }
    expect(body.ok).toBe(true)
    expect(body.gameId).toBe('neon-pulse')
  })

  test('GET /api/admin/metrics answers only when ADMIN_METRICS_SECRET is set and x-metrics-secret matches it', async () => {
    const read = (env: Env, secret?: string) =>
      handleRequest(
        new Request('http://127.0.0.1:8787/api/admin/metrics', {
          headers: secret ? { 'x-metrics-secret': secret } : {},
        }),
        env,
      )

    expect((await read(baseEnv)).status).toBe(401)
    expect((await read(baseEnv, 'anything')).status).toBe(401)

    const env: Env = { ...baseEnv, ADMIN_METRICS_SECRET: 'metrics-secret' }
    expect((await read(env)).status).toBe(401)
    expect((await read(env, 'wrong-secret')).status).toBe(401)
    expect((await read(env, 'metrics-secre')).status).toBe(401)
    const ok = await read(env, 'metrics-secret')
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { gameId: string }).gameId).toBe('neon-pulse')
  })

  test('Bearer token auth protects API routes and rejects missing/forged tokens', async () => {
    // Unauthenticated POST /api/feedback -> 401
    const unauth = await handleRequest(
      new Request('http://127.0.0.1:8787/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:8787' },
        body: JSON.stringify({ context: 'arena:cyber-maze:tdm', vote: 'up', tags: ['awesome_arena'] }),
      }),
      baseEnv,
    )
    expect(unauth.status).toBe(401)

    // Mint opaque Bearer session token via POST /api/session
    const sessRes = await handleRequest(
      new Request('http://127.0.0.1:8787/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:8787' },
        body: JSON.stringify({ handle: 'kira_test', displayName: 'Kira Test' }),
      }),
      baseEnv,
    )
    expect(sessRes.status).toBe(200)
    const { token, playerId, authenticated } = (await sessRes.json()) as {
      token: string
      playerId: string
      authenticated: boolean
    }
    expect(token.startsWith('fbs_')).toBe(true)
    expect(playerId.startsWith('guest:')).toBe(true)
    expect(authenticated).toBe(false)

    // Submit score with anti-tamper clamp + fetch leaderboard
    const scoreRes = await handleRequest(
      new Request('http://127.0.0.1:8787/api/leaderboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://127.0.0.1:8787',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ kind: 'career', xp: 999_999, wins: 5 }),
      }),
      baseEnv,
    )
    expect(scoreRes.status).toBe(200)
    const scoreBody = (await scoreRes.json()) as { results: Array<{ best: number }> }
    expect(scoreBody.results[0].best).toBe(25_000) // XP climbs at most one step per save

    // Submit feedback & telemetry with Bearer token
    const fbRes = await handleRequest(
      new Request('http://127.0.0.1:8787/api/feedback', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://127.0.0.1:8787',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ context: 'arena:cyber-maze:tdm', vote: 'up', tags: ['awesome_arena'], note: 'Crisp ricochets!' }),
      }),
      baseEnv,
    )
    expect(fbRes.status).toBe(200)

    const telRes = await handleRequest(
      new Request('http://127.0.0.1:8787/api/telemetry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://127.0.0.1:8787',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sessionId: 'sess-1',
          events: [{ name: 'human_style', at: Date.now(), data: { avgReactionMs: 220, hitAccuracyPct: 41.5 } }],
        }),
      }),
      baseEnv,
    )
    expect(telRes.status).toBe(200)

    // Invalid room name rejected by /api/realtime/ticket
    const fakeRealtimeEnv: Env = {
      ...baseEnv,
      REALTIME: {
        idFromName: () => 'hub',
        get: () => ({
          fetch: async () =>
            Response.json({ ticket: 'abc', expiresAt: Date.now() + 30_000, websocketUrl: 'ws://127.0.0.1:8788/.well-known/freebuff/realtime?ticket=abc' }),
        }),
      },
    }
    const badRoom = await handleRequest(
      new Request('http://127.0.0.1:8787/api/realtime/ticket', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://127.0.0.1:8787',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ room: '../bad room!' }),
      }),
      fakeRealtimeEnv,
    )
    expect(badRoom.status).toBe(400)

    const okRoom = await handleRequest(
      new Request('http://127.0.0.1:8787/api/realtime/ticket', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://127.0.0.1:8787',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ room: 'room-K7M2' }),
      }),
      fakeRealtimeEnv,
    )
    expect(okRoom.status).toBe(200)
    const ticketJson = (await okRoom.json()) as { websocketUrl: string }
    expect(ticketJson.websocketUrl).toContain('ws://127.0.0.1:8787/.well-known/freebuff/realtime')
  })

  test('RS256 JWKS verification accepts exact-origin Freebuff tokens and rejects wrong-audience or forged tokens', async () => {
    const keyPair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )
    const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey)
    const jwks: JwkSet = { keys: [{ ...pubJwk, kid: 'test-kid-1', alg: 'RS256', use: 'sig' }] }

    const b64u = (buf: Uint8Array): string => {
      let s = ''
      for (const b of buf) s += String.fromCharCode(b)
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    }
    const signJwt = async (payload: Record<string, unknown>, headerOverride?: Record<string, unknown>) => {
      const enc = new TextEncoder()
      const h = b64u(enc.encode(JSON.stringify({ alg: 'RS256', typ: FREEBUFF_GAME_TOKEN_TYP, kid: 'test-kid-1', ...headerOverride })))
      const p = b64u(enc.encode(JSON.stringify(payload)))
      const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, enc.encode(`${h}.${p}`)))
      return `${h}.${p}.${b64u(sig)}`
    }

    const nowMs = Date.now()
    const nowSec = Math.floor(nowMs / 1000)
    const prodOrigin = 'https://neon-pulse.freebuff.site'
    const prodEnv: Env = { APP_ORIGIN: prodOrigin }
    const handler = createWorkerHandler({ jwks, nowMs: () => nowMs })

    // 1. Valid exact-origin RS256 bridge token -> verified fb:<sub> session
    const validJwt = await signJwt({
      iss: FREEBUFF_GAME_TOKEN_ISSUER,
      aud: prodOrigin,
      sub: 'user_abc123456789',
      postId: '11111111-2222-3333-4444-555555555555',
      handle: 'victorxheng',
      name: 'Victor',
      iat: nowSec - 5,
      exp: nowSec + 600,
    })
    const okRes = await handler(
      new Request(`${prodOrigin}/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: prodOrigin },
        body: JSON.stringify({ bridgeToken: validJwt }),
      }),
      prodEnv,
    )
    expect(okRes.status).toBe(200)
    const okBody = (await okRes.json()) as { playerId: string; handle: string; authenticated: boolean; token: string }
    expect(okBody.playerId).toBe('fb:user_abc123456789')
    expect(okBody.handle).toBe('victorxheng')
    expect(okBody.authenticated).toBe(true)
    expect(okBody.token.startsWith('fbs_')).toBe(true)

    // 2. Wrong-site audience token -> rejected 401
    const otherSiteJwt = await signJwt({
      iss: FREEBUFF_GAME_TOKEN_ISSUER,
      aud: 'https://knightfall.freebuff.site',
      sub: 'user_abc123456789',
      postId: '11111111-2222-3333-4444-555555555555',
      handle: 'victorxheng',
      iat: nowSec - 5,
      exp: nowSec + 600,
    })
    const wrongAud = await handler(
      new Request(`${prodOrigin}/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: prodOrigin },
        body: JSON.stringify({ bridgeToken: otherSiteJwt }),
      }),
      prodEnv,
    )
    expect(wrongAud.status).toBe(401)

    // 3. Unsigned/forged JWT -> rejected 401
    const forgedJwt = `${validJwt.split('.')[0]}.${validJwt.split('.')[1]}.forged_sig`
    const forgedRes = await handler(
      new Request(`${prodOrigin}/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: prodOrigin },
        body: JSON.stringify({ bridgeToken: forgedJwt }),
      }),
      prodEnv,
    )
    expect(forgedRes.status).toBe(401)

    // 4. Cross-origin write -> rejected 403
    const crossOrigin = await handler(
      new Request(`${prodOrigin}/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
        body: JSON.stringify({}),
      }),
      prodEnv,
    )
    expect(crossOrigin.status).toBe(403)
  })
})
