import { BotDirector, fillMatchWithBots } from '../game/bots'
import { MatchEngine } from '../game/engine'
import { ARENA_MAPS } from '../game/maps'
import {
  createIdleInput,
  type BeamEvent,
  type ChatMessage,
  type GameMode,
  type MapId,
  type MatchEvent,
  type MatchSnapshot,
  type PlayerInput,
  type Team,
  type WeaponId,
} from '../game/types'
import { WEAPONS } from '../game/weapons'
import {
  buildBoundedDeltaFrame,
  CHAT_COOLDOWN_MS,
  FRAME_BYTES,
  KEYFRAME_INTERVAL_MS,
  MAX_PLAYERS,
  packInput,
  packKeyframe,
  sanitizeChatText,
  unpackBeam,
  unpackInput,
  unpackKeyframe,
  utf8Bytes,
  type CompactInputPacket,
  type DeltaFrame,
  type KeyframeMessage,
} from './wire'

export interface RelayMember {
  connectionId: string
  userId: string
  data: unknown
}

export type RelayTransportMessage =
  | { type: 'ready'; connectionId: string; userId: string; expiresInMs?: number }
  | { type: 'presence'; members: RelayMember[] }
  | { type: 'broadcast'; connectionId: string | null; userId: string | null; event: string; data: unknown }

/**
 * End-of-round voting travels through the room so every player lands on the
 * same next round: anyone may vote, and only the host may publish the ballot
 * and the decision.
 */
export type RoundEvent =
  | { type: 'ballot'; options: Array<{ mapId: MapId; mode: GameMode }> }
  | { type: 'vote'; voterId: string; mapId: MapId; mode: GameMode }
  | { type: 'next'; mapId: MapId; mode: GameMode }

const ROUND_MODES = new Set<GameMode>(['tdm', 'ctf', 'koth', 'dom'])

function parseRoundChoice(raw: unknown): { mapId: MapId; mode: GameMode } | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null
  const [mapId, mode] = raw
  if (typeof mapId !== 'string' || !(mapId in ARENA_MAPS)) return null
  if (typeof mode !== 'string' || !ROUND_MODES.has(mode as GameMode)) return null
  return { mapId: mapId as MapId, mode: mode as GameMode }
}

export interface RelayTransport {
  broadcast(event: string, data: unknown): boolean
  presence(data: unknown): boolean
  close(): void
}

export interface PresenceIdentity {
  session: string
  generation: string
  revision: number
  joinedAt: number
  name: string
  loadout: [WeaponId, WeaponId, WeaponId]
  /**
   * The id this player looks itself up by in a snapshot (its `localPlayerId`).
   * The host seats a peer under it; without it a joiner never found its own
   * seat and sat frozen as a spectator.
   */
  playerId?: string
}

function parseIdentity(m: RelayMember): PresenceIdentity | null {
  const d = m.data as Partial<PresenceIdentity> | null
  if (
    !d ||
    typeof d.session !== 'string' ||
    typeof d.generation !== 'string' ||
    !Number.isSafeInteger(d.revision) ||
    typeof d.joinedAt !== 'number' ||
    typeof d.name !== 'string'
  ) {
    return null
  }
  return {
    session: d.session,
    generation: d.generation,
    revision: d.revision!,
    joinedAt: d.joinedAt,
    name: d.name.slice(0, 18),
    loadout:
      Array.isArray(d.loadout) && d.loadout.length === 3
        ? (d.loadout as [WeaponId, WeaponId, WeaponId])
        : ['pulse-carbine', 'prism-scatter', 'rail-lance'],
    ...(typeof d.playerId === 'string' && d.playerId.length > 0 && d.playerId.length <= 96
      ? { playerId: d.playerId }
      : {}),
  }
}

export function memberSessionKey(member: RelayMember, id: PresenceIdentity): string {
  return `${member.userId}:${id.session}`
}

/**
 * Deterministic Host Election:
 * Deduplicates renewing sockets by (userId, session) keeping highest revision,
 * then picks the member with smallest `joinedAt` (tie-break: lexicographical `connectionId`).
 */
export function electHost(members: RelayMember[]): {
  deduped: Array<{ member: RelayMember; identity: PresenceIdentity; key: string }>
  host: { member: RelayMember; identity: PresenceIdentity; key: string } | null
} {
  const byKey = new Map<string, { member: RelayMember; identity: PresenceIdentity; key: string }>()
  for (const m of members) {
    const id = parseIdentity(m)
    if (!id) continue
    const k = memberSessionKey(m, id)
    const prev = byKey.get(k)
    if (!prev || id.revision > prev.identity.revision) {
      byKey.set(k, { member: m, identity: id, key: k })
    }
  }
  const deduped = [...byKey.values()].sort((a, b) => {
    if (a.identity.joinedAt !== b.identity.joinedAt) return a.identity.joinedAt - b.identity.joinedAt
    return a.member.connectionId.localeCompare(b.member.connectionId)
  })
  return { deduped, host: deduped[0] ?? null }
}

export interface NeonRelayOptions {
  room: string
  mapId: MapId
  mode: GameMode
  localPlayerId: string
  localName: string
  localLoadout: [WeaponId, WeaponId, WeaponId]
  scoreLimit?: number
  timeLimitSec?: number
  botSkill?: number
  seed?: number
  joinedAt?: number
}

/**
 * Host-Authoritative Action Relay with Automatic Deterministic Host Election,
 * Seamless Host Migration (<500ms takeover from latest keyframe), 10-player human+bot
 * seat management, <=12 KiB delta framing, and 5-minute ticket renewal continuity.
 */
export class NeonRelay {
  readonly session = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `sess-${Date.now()}`
  readonly joinedAt: number

  private generation = ''
  private revision = 0
  private selfConnId = ''
  private selfUserId = ''
  private announced = false
  private connected = false
  private closed = false

  private isHost = false
  private hostConnId: string | null = null
  private hostSessionKey: string | null = null
  private hostMigrationCount = 0

  private engine: MatchEngine | null = null
  private bots: BotDirector | null = null
  private peerInputs = new Map<string, PlayerInput>() // playerId -> latest input
  private peerKeyToPlayerId = new Map<string, string>() // sessionKey -> playerId
  private pendingBeams: BeamEvent[] = []

  private lastSnapshot: MatchSnapshot | null = null
  private lastKeyframe: MatchSnapshot | null = null
  private lastKeyframeSentAt = 0
  private lastChatSentAt = 0
  private localInput: PlayerInput = createIdleInput()

  private onEventsCb: (events: MatchEvent[]) => void = () => {}
  private onChatCb: (msg: ChatMessage) => void = () => {}
  private onHostChangeCb: (isHost: boolean, migrations: number) => void = () => {}
  private onRoundCb: (ev: RoundEvent) => void = () => {}

  constructor(
    readonly options: NeonRelayOptions,
    private transport: RelayTransport,
    private now: () => number = Date.now,
  ) {
    this.joinedAt = options.joinedAt ?? now()
  }

  onEvents(cb: (events: MatchEvent[]) => void): void {
    this.onEventsCb = cb
  }

  onChat(cb: (msg: ChatMessage) => void): void {
    this.onChatCb = cb
  }

  onHostChange(cb: (isHost: boolean, migrations: number) => void): void {
    this.onHostChangeCb = cb
  }

  onRoundEvent(cb: (ev: RoundEvent) => void): void {
    this.onRoundCb = cb
  }

  getIsHost(): boolean {
    return this.isHost
  }

  /** Another player hosts this room, so they decide the next round. */
  isJoiner(): boolean {
    return !this.isHost && this.hostConnId !== null
  }

  /** Host only: the next-round choices every player votes on. */
  sendBallot(options: ReadonlyArray<{ mapId: MapId; mode: GameMode }>): void {
    if (!this.isHost || this.closed) return
    this.transport.broadcast('rb', { o: options.slice(0, 4).map((o) => [o.mapId, o.mode]) })
  }

  sendVote(mapId: MapId, mode: GameMode): void {
    if (this.closed) return
    this.transport.broadcast('rv', { c: [mapId, mode] })
  }

  /** Host only: the round everyone moves to next. */
  sendNextRound(mapId: MapId, mode: GameMode): void {
    if (!this.isHost || this.closed) return
    this.transport.broadcast('rn', { c: [mapId, mode] })
  }

  getHostMigrations(): number {
    return this.hostMigrationCount
  }

  getSnapshot(): MatchSnapshot | null {
    if (this.lastSnapshot) return this.lastSnapshot
    if (this.isHost && this.engine) return this.engine.snapshot()
    return null
  }

  getEngine(): MatchEngine | null {
    return this.engine
  }

  setLocalInput(inp: PlayerInput): void {
    this.localInput = { ...inp }
  }

  /** Receives raw messages from Freebuff Realtime (`ready`, `presence`, `broadcast`). */
  receive(msg: RelayTransportMessage): void {
    if (this.closed) return

    if (msg.type === 'ready') {
      this.selfConnId = msg.connectionId
      this.selfUserId = msg.userId
      this.generation = `${this.revision + 1}-${Math.floor(Math.random() * 1e6)}`
      this.revision++
      this.connected = true
      this.announced = false
      // Preserve existing MatchEngine & keyframe seamlessly across 5-minute ticket renewal!
      this.announcePresence()
      return
    }

    if (!this.connected) return

    if (msg.type === 'presence') {
      const { deduped, host } = electHost(msg.members)
      if (!host) return

      const selfKey = `${this.selfUserId}:${this.session}`
      const weAreHost = host.key === selfKey
      const prevHostKey = this.hostSessionKey
      const wasHost = this.isHost

      this.hostConnId = host.member.connectionId
      this.hostSessionKey = host.key
      this.isHost = weAreHost

      if (prevHostKey && prevHostKey !== host.key) {
        this.hostMigrationCount++
      }

      if (weAreHost) {
        if (!this.engine) {
          this.bootstrapHostEngine()
        }
        this.reconcileHumanSeats(deduped, selfKey)
        if (!wasHost) {
          this.onHostChangeCb(true, this.hostMigrationCount)
          // Immediately push a keyframe so peers know the new host is live
          this.broadcastKeyframe()
        }
      } else if (wasHost) {
        this.onHostChangeCb(false, this.hostMigrationCount)
      }
      return
    }

    if (msg.type === 'broadcast') {
      if (msg.event === 'chat') {
        // Ignore our own echoed broadcast — already emitted locally in sendChat / stepSimulation
        if (msg.connectionId && msg.connectionId === this.selfConnId) return
        const c = msg.data as Partial<ChatMessage> | null
        if (c && typeof c.text === 'string' && typeof c.senderName === 'string') {
          const clean = sanitizeChatText(c.text)
          if (clean) {
            this.onChatCb({
              id: typeof c.id === 'string' ? c.id : `c-${this.now()}`,
              at: typeof c.at === 'number' ? c.at : this.now(),
              senderId: msg.userId ?? c.senderId ?? 'peer',
              senderName: c.senderName.slice(0, 18),
              team: c.team === 'cyan' || c.team === 'magenta' ? c.team : 'all',
              text: clean,
              isBot: Boolean(c.isBot),
            })
          }
        }
        return
      }

      if (msg.event === 'rv' || msg.event === 'rb' || msg.event === 'rn') {
        if (msg.connectionId && msg.connectionId === this.selfConnId) return
        const fromHost = msg.connectionId !== null && msg.connectionId === this.hostConnId
        const d = msg.data as { c?: unknown; o?: unknown } | null
        if (msg.event === 'rv') {
          const choice = parseRoundChoice(d?.c)
          const voterId = msg.userId ?? msg.connectionId
          if (choice && voterId) this.onRoundCb({ type: 'vote', voterId, ...choice })
        } else if (fromHost && msg.event === 'rb' && Array.isArray(d?.o)) {
          const options = d.o.map(parseRoundChoice).filter((c): c is { mapId: MapId; mode: GameMode } => c !== null)
          if (options.length > 0) this.onRoundCb({ type: 'ballot', options: options.slice(0, 4) })
        } else if (fromHost && msg.event === 'rn') {
          const choice = parseRoundChoice(d?.c)
          if (choice) this.onRoundCb({ type: 'next', ...choice })
        }
        return
      }

      if (msg.event === 'in' && this.isHost && this.engine && msg.connectionId) {
        // Peer input packet routed to host
        const pkt = msg.data as { k?: string; i?: CompactInputPacket } | null
        if (pkt && typeof pkt.k === 'string' && Array.isArray(pkt.i) && pkt.i.length === 6) {
          const playerId = this.peerKeyToPlayerId.get(pkt.k)
          if (playerId) {
            this.peerInputs.set(playerId, unpackInput(pkt.i))
          }
        }
        return
      }

      if (!this.isHost && msg.connectionId === this.hostConnId) {
        if (msg.event === 'kf') {
          const kf = msg.data as KeyframeMessage | null
          if (kf?.k === 'kf' && Array.isArray(kf.p)) {
            const snap = unpackKeyframe(kf)
            this.lastKeyframe = snap
            this.lastSnapshot = snap
          }
        } else if (msg.event === 'd') {
          const delta = msg.data as DeltaFrame | null
          if (delta?.k === 'd') {
            this.applyDeltaOnClient(delta)
          }
        }
      }
    }
  }

  private announcePresence(): void {
    if (!this.connected) return
    const payload: PresenceIdentity = {
      session: this.session,
      generation: this.generation,
      revision: this.revision,
      joinedAt: this.joinedAt,
      name: this.options.localName.slice(0, 18),
      loadout: this.options.localLoadout,
      playerId: this.options.localPlayerId,
    }
    this.announced = this.transport.presence(payload)
  }

  private bootstrapHostEngine(): void {
    this.engine = new MatchEngine({
      mapId: this.options.mapId,
      mode: this.options.mode,
      scoreLimit: this.options.scoreLimit,
      timeLimitSec: this.options.timeLimitSec,
      seed: this.options.seed,
    })
    this.bots = new BotDirector(this.engine, { skillScale: this.options.botSkill ?? 1.0 })

    if (this.lastKeyframe) {
      // Seamless host migration: restore match right where the previous host left off!
      this.engine.restoreSnapshot(this.lastKeyframe)
    } else {
      // Brand new match: seat local player + fill remaining seats with smart bots
      this.engine.addPlayer({
        id: this.options.localPlayerId,
        name: this.options.localName,
        team: 'cyan',
        isBot: false,
        rank: 'Gold II',
        loadoutWeapons: this.options.localLoadout,
      })
      fillMatchWithBots(this.engine, { targetPerTeam: Math.floor(MAX_PLAYERS / 2) })
    }
    this.lastSnapshot = this.engine.snapshot()
  }

  /** Seats every connected human peer (replacing a bot seamlessly) and refills with bots on leave. */
  private reconcileHumanSeats(
    deduped: Array<{ member: RelayMember; identity: PresenceIdentity; key: string }>,
    selfKey: string,
  ): void {
    if (!this.engine) return
    const activeKeys = new Set(deduped.map((d) => d.key))
    this.peerKeyToPlayerId.set(selfKey, this.options.localPlayerId)

    // Remove disconnected remote humans
    for (const [k, pid] of [...this.peerKeyToPlayerId.entries()]) {
      if (k === selfKey) continue
      if (!activeKeys.has(k)) {
        this.engine.removePlayer(pid)
        this.peerInputs.delete(pid)
        this.peerKeyToPlayerId.delete(k)
      }
    }

    // Add newly arrived remote humans (yielding a bot slot on the smaller human team)
    for (const entry of deduped) {
      if (entry.key === selfKey || this.peerKeyToPlayerId.has(entry.key)) continue
      const humanCount = [...this.engine.players.values()].filter((p) => !p.isBot).length
      if (humanCount >= MAX_PLAYERS) continue

      let cyanHumans = 0
      let magHumans = 0
      for (const p of this.engine.players.values()) {
        if (p.isBot) continue
        if (p.team === 'cyan') cyanHumans++
        else magHumans++
      }
      const team: Team = cyanHumans <= magHumans ? 'cyan' : 'magenta'
      // Yield one bot on that team if room is already at capacity
      const botToReplace = [...this.engine.players.values()].find((p) => p.isBot && p.team === team)
      if (botToReplace) this.engine.removePlayer(botToReplace.id)

      // Seat them under the id they look for; never over a player already seated.
      const claimed = entry.identity.playerId
      const pid =
        claimed && !this.engine.players.has(claimed)
          ? claimed
          : `peer-${entry.identity.session.slice(0, 8)}`
      this.peerKeyToPlayerId.set(entry.key, pid)
      this.engine.addPlayer({
        id: pid,
        name: entry.identity.name,
        team,
        isBot: false,
        rank: 'Gold I',
        loadoutWeapons: entry.identity.loadout,
      })
    }

    // Ensure room stays filled to 5v5 with smart bots
    fillMatchWithBots(this.engine, { targetPerTeam: Math.floor(MAX_PLAYERS / 2) })
  }

  /** Step simulation at 60 Hz (authoritative when Host; light prediction when Client). */
  stepSimulation(): void {
    if (this.closed) return
    if (this.isHost && this.engine && this.bots) {
      const inputs = new Map<string, PlayerInput>()
      this.bots.computeInputs(inputs)
      inputs.set(this.options.localPlayerId, this.localInput)
      for (const [pid, pinp] of this.peerInputs) {
        inputs.set(pid, pinp)
      }
      this.engine.step(inputs)
      const evs = this.engine.drainEvents()
      const nonChatEvents: MatchEvent[] = []
      for (const ev of evs) {
        if (ev.type === 'beam') this.pendingBeams.push(ev.beam)
        if (ev.type === 'chat') {
          this.onChatCb(ev.msg)
          this.transport.broadcast('chat', ev.msg)
        } else {
          nonChatEvents.push(ev)
        }
      }
      if (nonChatEvents.length > 0) this.onEventsCb(nonChatEvents)
      this.lastSnapshot = this.engine.snapshot()
    }
  }

  /** Called at ~13.3 Hz (every 75ms) to flush bounded network frames (<= 12 KiB). */
  flushNetwork(): void {
    if (this.closed || !this.connected) return
    if (!this.announced) {
      this.announcePresence()
      return
    }

    if (this.isHost && this.engine) {
      const snap = this.engine.snapshot()
      const delta = buildBoundedDeltaFrame(snap, this.pendingBeams)
      this.pendingBeams = []
      if (utf8Bytes(delta) <= FRAME_BYTES) {
        this.transport.broadcast('d', delta)
      }
      const t = this.now()
      if (t - this.lastKeyframeSentAt >= KEYFRAME_INTERVAL_MS) {
        this.broadcastKeyframe()
      }
    } else if (this.hostConnId) {
      const selfKey = `${this.selfUserId}:${this.session}`
      const payload = { k: selfKey, i: packInput(this.localInput) }
      this.transport.broadcast('in', payload)
    }
  }

  private broadcastKeyframe(): void {
    if (!this.engine) return
    const snap = this.engine.snapshot()
    this.lastKeyframe = snap
    const kf = packKeyframe(snap)
    if (utf8Bytes(kf) > FRAME_BYTES) {
      kf.kf = kf.kf.slice(0, 2)
      kf.bar = kf.bar.slice(0, 4)
    }
    if (utf8Bytes(kf) <= FRAME_BYTES) {
      this.transport.broadcast('kf', kf)
      this.lastKeyframeSentAt = this.now()
    }
  }

  private applyDeltaOnClient(delta: DeltaFrame): void {
    const base = this.lastSnapshot
    if (!base) return

    const dtSnap = Math.max(0.03, Math.min(0.25, delta.t - base.timeSec))
    const byId = new Map(base.players.map((p) => [p.id, p]))
    const nextPlayers = delta.p.map((cp) => {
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
      const prev = byId.get(id)
      const team: Team = teamBit === 0 ? 'cyan' : 'magenta'
      const carryingFlag: Team | null = flags & 64 ? 'cyan' : flags & 128 ? 'magenta' : null
      const stance = (flags & 512 ? 'prone' : flags & 256 ? 'crouch' : 'stand') as 'stand' | 'crouch' | 'prone'
      const nx = x / 100
      const ny = y / 100
      const nz = z / 100
      const movedJump = prev ? Math.hypot(nx - prev.x, ny - prev.y, nz - prev.z) : 0
      const vx = prev && movedJump < 5 ? (nx - prev.x) / dtSnap : 0
      const vy = prev && movedJump < 5 ? (ny - prev.y) / dtSnap : 0
      const vz = prev && movedJump < 5 ? (nz - prev.z) / dtSnap : 0
      return {
        ...(prev ?? {
          rank: 'Gold I',
          pingMs: 28,
          vx: 0,
          vy: 0,
          vz: 0,
          grounded: true,
          coyoteTimer: 0,
          jumpBufferTimer: 0,
          slideCooldown: 0,
          dashTimer: 0,
          dashDir: [0, 0, -1] as [number, number, number],
          empSlowTimer: 0,
          maxArmor: 0,
          maxVestEnergy: 200,
          lastHitTime: -10,
          lastHitBy: null,
          lastHitFrom: null,
          loadoutSlot: 0 as const,
          loadoutWeapons: ['pulse-carbine', 'helios-dmr', 'rail-lance'] as [WeaponId, WeaponId, WeaponId],
          pickupWeapon: null,
          pickupAmmo: 0,
          abilityQ: 'phase-dash' as const,
          abilityE: 'med-stim' as const,
          reloadTimer: 0,
          fireCooldown: 0,
          burstRemaining: 0,
          burstTimer: 0,
          cooldownQ: 0,
          cooldownE: 0,
          overdrive: 0,
          vestColorHex: team === 'cyan' ? 0x00f5ff : 0xff2846,
          blasterSkin: 'carbon-obsidian',
          stats: {
            tags: 0,
            tagged: 0,
            assists: 0,
            bankshots: 0,
            objectiveScore: 0,
            pickupsCollected: 0,
            shotsFired: 0,
            shotsHit: 0,
            damageDealt: 0,
            streak: 0,
            bestStreak: 0,
            survivalSec: 0,
            stuckRecoveries: 0,
          },
        }),
        id,
        name,
        team,
        isBot: botBit === 1,
        x: nx,
        y: ny,
        z: nz,
        vx,
        vy,
        vz,
        grounded: Math.abs(vy) < 0.65,
        yaw: yaw / 1000,
        pitch: pitch / 1000,
        stance,
        armor,
        vestEnergy: vest,
        vestState: (disabledTenths > 0 ? 'disabled' : 'active') as 'active' | 'disabled',
        disabledTimer: disabledTenths / 10,
        weapon: WEAPONS[weapon] ? weapon : 'pulse-carbine',
        ammo,
        ads: Boolean(flags & 1),
        sprinting: Boolean(flags & 2),
        slidingTimer: flags & 4 ? 0.2 : 0,
        overdriveTimer: flags & 8 ? 3.0 : 0,
        invulnTimer: flags & 16 ? 0.5 : 0,
        radarActiveTimer: flags & 32 ? 2.0 : 0,
        carryingFlag,
        stats: {
          ...(prev?.stats ?? {
            assists: 0,
            pickupsCollected: 0,
            shotsFired: 0,
            shotsHit: 0,
            damageDealt: 0,
            streak: 0,
            bestStreak: 0,
            survivalSec: 0,
            stuckRecoveries: 0,
          }),
          tags,
          tagged,
          bankshots,
          objectiveScore: obj,
        },
      }
    })

    const nextSnap: MatchSnapshot = {
      ...base,
      tick: delta.tick,
      timeSec: delta.t,
      scoreCyan: delta.sc,
      scoreMagenta: delta.sm,
      timeRemaining: delta.tr,
      finished: delta.fin === 1,
      winner: delta.win,
      shieldAngle: delta.sa / 1000,
      players: nextPlayers,
      pickups: base.pickups.map((pk, idx) => ({ ...pk, active: Boolean(delta.pkm & (1 << idx)) })),
    }

    if (delta.fl) {
      const [cs, cx, cy, cz, cc, ms, mx, my, mz, mc] = delta.fl
      nextSnap.flags = {
        cyan: {
          team: 'cyan',
          status: cs === 0 ? 'home' : cs === 1 ? 'carried' : 'dropped',
          x: cx / 100,
          y: cy / 100,
          z: cz / 100,
          carrierId: cc,
          dropTimer: 0,
        },
        magenta: {
          team: 'magenta',
          status: ms === 0 ? 'home' : ms === 1 ? 'carried' : 'dropped',
          x: mx / 100,
          y: my / 100,
          z: mz / 100,
          carrierId: mc,
          dropTimer: 0,
        },
      }
    }

    if (delta.ko) {
      const [idx, kx, ky, kz, tr, label, rad, cont, ctrl] = delta.ko
      nextSnap.koth = {
        ...base.koth,
        activeIndex: idx,
        x: kx / 100,
        y: ky / 100,
        z: kz / 100,
        timeRemaining: tr,
        label,
        radius: rad,
        contested: cont === 1,
        controller: ctrl === 1 ? 'cyan' : ctrl === 2 ? 'magenta' : null,
      }
    }

    if (delta.dm) {
      nextSnap.domZones = base.domZones.map((z, i) => {
        const d = delta.dm![i]
        if (!d) return z
        return {
          ...z,
          progress: d[1],
          owner: d[2] === 1 ? 'cyan' : d[2] === 2 ? 'magenta' : null,
          contested: d[3] === 1,
        }
      })
    }

    this.lastSnapshot = nextSnap

    if (delta.b.length > 0) {
      const evs: MatchEvent[] = delta.b.map((cb) => ({
        type: 'beam',
        beam: unpackBeam(cb, delta.t),
      }))
      this.onEventsCb(evs)
    }
  }

  sendChat(text: string, team: Team | 'all' = 'all'): ChatMessage | null {
    const t = this.now()
    if (t - this.lastChatSentAt < CHAT_COOLDOWN_MS) return null
    const clean = sanitizeChatText(text)
    if (!clean) return null
    this.lastChatSentAt = t
    const msg: ChatMessage = {
      id: `u-${t}-${Math.floor(Math.random() * 9999)}`,
      at: t,
      senderId: this.options.localPlayerId,
      senderName: this.options.localName,
      team,
      text: clean,
      isBot: false,
    }
    this.transport.broadcast('chat', msg)
    this.onChatCb(msg)
    return msg
  }

  close(): void {
    this.closed = true
    this.engine?.free()
    this.engine = null
    this.transport.close()
  }
}
