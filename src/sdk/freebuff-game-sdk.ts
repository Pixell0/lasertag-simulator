import type { RunSubmission } from '../game/boards'
import type { HumanStyleSample, PlayerProfile } from '../game/types'

export const PROTOCOL_VERSION = 'fb-game-v1' as const

export interface BridgePlayer {
  authenticated: boolean
  userId: string
  handle: string
  displayName: string
  avatarUrl: string | null
  league: 'bronze' | 'silver' | 'gold' | null
  token: string | null
  tokenExpiresAt: number | null
}

export interface SyncParams {
  room?: string
  code?: string
  mode?: string
  level?: string
  world?: string
  team?: string
  seed?: string
}

export interface TelemetryEvent {
  name:
    | 'session_start'
    | 'level_start'
    | 'level_complete'
    | 'level_fail'
    | 'match_end'
    | 'invite_copied'
    | 'invite_joined'
    | 'perf_sample'
    | 'human_style'
  at: number
  data: Record<string, string | number | boolean>
}

export interface LeaderboardEntry {
  rank: number
  name: string
  score: number
  detail: number
  you: boolean
}

export interface LeaderboardView {
  board: string
  label: string
  scoreLabel: string
  total: number
  entries: LeaderboardEntry[]
  me: { rank: number; score: number; detail: number } | null
}

export interface RunResult {
  board: string
  score: number
  best: number
  improved: boolean
  rank: number
}

export interface PublicRoomSummary {
  room: string
  mode: string
  mapId: string
  humans: number
  bots: number
  maxPlayers: number
  updatedAt: number
}

const ALLOWED_PARAM_KEYS = new Set(['room', 'code', 'mode', 'level', 'world', 'team', 'seed'])
const PARAM_VALUE_RE = /^[a-zA-Z0-9_-]{1,32}$/

export function isTrustedBridgeOrigin(origin: string): boolean {
  try {
    const u = new URL(origin)
    if (u.protocol === 'https:' && (u.hostname === 'freebuff.com' || u.hostname.endsWith('.freebuff.com'))) {
      return true
    }
    if (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    ) {
      return true
    }
    return false
  } catch {
    return false
  }
}

export function sanitizeParams(params: Record<string, string | undefined>): Record<string, string> {
  const clean: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) {
    if (!ALLOWED_PARAM_KEYS.has(k) || typeof v !== 'string') continue
    if (PARAM_VALUE_RE.test(v)) clean[k] = v
  }
  return clean
}

function safeStorageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** This browser's guest session token (only ever a guest's; account sessions come from the bridge). */
const SESSION_KEY = 'neon-pulse-session'
const NAME_KEY = 'neon-pulse-name'
/** The guest's local progress; a signed-in player's copy lives under `${PROFILE_KEY}@<playerId>`. */
const PROFILE_KEY = 'neon-pulse-profile'
/** Which guest this browser already handed to a Freebuff account (claimed once). */
const CLAIM_KEY = 'neon-pulse-guest-claimed'

export interface GuestClaimResult {
  claimed: boolean
  already: boolean
  boardsMoved: number
  profile: Partial<PlayerProfile> | null
}

function safeStorageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Blocked in restricted cross-origin iframes — memory token remains primary
  }
}

/**
 * Self-contained Freebuff Community Bridge SDK (`fb-game-v1`) + Worker API client.
 * - Never relies on cookies (all `/api/*` calls use `Authorization: Bearer <token>`).
 * - Automatically extracts & strips `#fb_auth=...&fs=1&post=...` from URL hash.
 * - Falls back cleanly to instant guest play within 600ms if standalone or offline.
 */
export class FreebuffGameSDK {
  readonly gameId: string
  readonly version: string
  readonly sessionId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `s-${Date.now()}`
  readonly embedded: boolean

  postId: string | null = null
  communityUrl: string | null = null
  subscribed = false
  wantsAutoFullscreen = false
  initialParams: Record<string, string> = {}
  player: BridgePlayer

  private parentOrigin = '*'
  /** A Freebuff bridge JWT waiting to be exchanged for a Worker session. */
  private bridgeToken: string | null = null
  private hasSavedName = false
  private initDone = false
  private sessionPlayerId: string | null = null
  private sessionListeners: Array<(player: BridgePlayer) => void> = []
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private telemetryQueue: TelemetryEvent[] = []
  private telemetryInterval: ReturnType<typeof setInterval> | null = null
  private copyResolver: ((res: { ok: boolean; url: string }) => void) | null = null
  private listeners: Array<() => void> = []

  constructor(opts: { gameId: string; version: string }) {
    this.gameId = opts.gameId
    this.version = opts.version
    this.embedded = typeof window !== 'undefined' && window.parent !== window

    const savedName = typeof window !== 'undefined' ? safeStorageGet(NAME_KEY) : null
    this.hasSavedName = Boolean(savedName)
    const guestDigits = Math.floor(1000 + Math.random() * 9000)
    this.player = {
      authenticated: false,
      userId: `guest_${guestDigits}`,
      handle: `pilot_${guestDigits}`,
      displayName: savedName || `Pilot_${guestDigits}`,
      avatarUrl: null,
      league: null,
      token: null,
      tokenExpiresAt: null,
    }

    if (typeof window !== 'undefined') {
      this.parseUrlBootstrap()
      window.addEventListener('message', this.handleMessage)
      this.telemetryInterval = setInterval(() => {
        void this.flushTelemetry()
      }, 30_000)
    }
  }

  onChange(fn: () => void): () => void {
    this.listeners.push(fn)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn)
    }
  }

  private emitChange(): void {
    for (const fn of this.listeners) fn()
  }

  /** Fires whenever the Worker session's player changes: the first session, or a sign-in arriving late. */
  onSessionChange(fn: (player: BridgePlayer) => void): () => void {
    this.sessionListeners.push(fn)
    return () => {
      this.sessionListeners = this.sessionListeners.filter((l) => l !== fn)
    }
  }

  private parseUrlBootstrap(): void {
    const search = new URLSearchParams(window.location.search)
    for (const k of ALLOWED_PARAM_KEYS) {
      const val = search.get(k)
      if (val && PARAM_VALUE_RE.test(val)) this.initialParams[k] = val
    }
    if (search.get('autofs') === '1') this.wantsAutoFullscreen = true

    const rawHash = window.location.hash.replace(/^#/, '')
    if (!rawHash) return
    const hashParams = new URLSearchParams(rawHash)
    const fbAuth = hashParams.get('fb_auth')
    const fs = hashParams.get('fs')
    const post = hashParams.get('post')
    if (fs === '1') this.wantsAutoFullscreen = true
    if (post && PARAM_VALUE_RE.test(post)) {
      this.postId = post
      this.communityUrl = `https://freebuff.com/community/p/${post}`
    }
    for (const k of ALLOWED_PARAM_KEYS) {
      const val = hashParams.get(k)
      if (val && PARAM_VALUE_RE.test(val)) this.initialParams[k] = val
    }
    if (fbAuth) {
      this.bridgeToken = fbAuth
      this.player.token = fbAuth
      this.player.authenticated = true
      this.player.tokenExpiresAt = Date.now() + 14 * 60_000
      // Immediately strip `#fb_auth=...` from URL bar so token never leaks into history or copied links!
      const cleanUrl = `${window.location.pathname}${window.location.search}`
      try {
        window.history.replaceState(null, '', cleanUrl)
      } catch {}
    }
  }

  /** Performs iframe bridge handshake (600ms budget) and Worker session exchange; never blocks gameplay. */
  async init(): Promise<BridgePlayer> {
    if (typeof window === 'undefined') return this.player

    if (this.embedded) {
      const initDone = new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => resolve(false), 600)
        const unsub = this.onChange(() => {
          if (this.postId || this.player.authenticated) {
            clearTimeout(timeout)
            unsub()
            resolve(true)
          }
        })
      })
      window.parent.postMessage(
        {
          protocol: PROTOCOL_VERSION,
          type: 'fb:ready',
          gameId: this.gameId,
          version: this.version,
          capabilities: ['multiplayer', 'fullscreen', 'scores', 'feedback', 'notifications'],
        },
        '*',
      )
      await initDone
    }

    // Exchange bridge token (or request instant guest bearer token) from our Worker
    await this.establishWorkerSession()
    this.initDone = true
    this.trackEvent('session_start', {
      embedded: this.embedded,
      authenticated: this.player.authenticated,
      hasRoomParam: Boolean(this.initialParams.room || this.initialParams.code),
    })
    return this.player
  }

  /**
   * Exchanges a bridge token for a Worker session, or resumes this browser's
   * saved session so a guest keeps the same identity (and server progress)
   * across reloads.
   */
  private async establishWorkerSession(): Promise<void> {
    const bridge = this.bridgeToken
    const stored = bridge ? null : safeStorageGet(SESSION_KEY)
    try {
      const resp = await fetch('/api/session', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...(stored ? { Authorization: `Bearer ${stored}` } : {}) },
        body: JSON.stringify({
          bridgeToken: bridge ?? undefined,
          handle: this.player.handle,
          displayName: this.player.displayName,
        }),
      })
      if (!resp.ok) {
        if (bridge) {
          // The Worker refused the bridge token (expired, other site): play on as this browser's guest.
          if (this.bridgeToken === bridge) this.bridgeToken = null
          this.player.authenticated = false
          this.player.token = null
          return this.establishWorkerSession()
        }
        return
      }
      const data = (await resp.json()) as {
        playerId?: string
        handle?: string
        displayName?: string
        token?: string
        authenticated?: boolean
        expiresAt?: number
      }
      if (data.playerId) this.player.userId = data.playerId
      if (data.handle) this.player.handle = data.handle
      // A guest's callsign is whatever they last typed here, not the name at sign-up.
      if (data.displayName && (data.authenticated || !this.hasSavedName)) this.player.displayName = data.displayName
      if (data.token) {
        this.player.token = data.token
        // Only a guest session is kept: a returning guest resumes it; accounts come back through the bridge.
        if (!data.authenticated) safeStorageSet(SESSION_KEY, data.token)
        if (bridge && this.bridgeToken === bridge) this.bridgeToken = null
      }
      if (typeof data.authenticated === 'boolean') this.player.authenticated = data.authenticated
      if (data.expiresAt) this.player.tokenExpiresAt = data.expiresAt
      this.emitChange()
      if (data.playerId && data.playerId !== this.sessionPlayerId) {
        this.sessionPlayerId = data.playerId
        for (const fn of this.sessionListeners) fn(this.player)
      }
    } catch {
      // Offline / Vite-only dev fallback: keep local guest identity
    }
  }

  setDisplayName(name: string): void {
    const clean = name.trim().slice(0, 20)
    if (!clean) return
    this.player.displayName = clean
    this.hasSavedName = true
    safeStorageSet(NAME_KEY, clean)
    this.emitChange()
  }

  getAuthHeaders(): Record<string, string> {
    if (!this.player.token) return {}
    return { Authorization: `Bearer ${this.player.token}` }
  }

  private handleMessage = (ev: MessageEvent): void => {
    if (!isTrustedBridgeOrigin(ev.origin)) return
    const msg = ev.data as Record<string, unknown> | null
    if (!msg || msg.protocol !== PROTOCOL_VERSION || typeof msg.type !== 'string') return
    this.parentOrigin = ev.origin

    if (msg.type === 'fb:init') {
      if (typeof msg.postId === 'string') this.postId = msg.postId
      if (typeof msg.communityUrl === 'string') this.communityUrl = msg.communityUrl
      if (typeof msg.subscribed === 'boolean') this.subscribed = msg.subscribed
      if (msg.params && typeof msg.params === 'object') {
        const clean = sanitizeParams(msg.params as Record<string, string>)
        this.initialParams = { ...this.initialParams, ...clean }
      }
      const p = msg.player as Partial<BridgePlayer> | undefined
      if (p) {
        if (typeof p.token === 'string' && p.token) this.bridgeToken = p.token
        this.player = {
          authenticated: Boolean(p.authenticated),
          userId: p.userId || this.player.userId,
          handle: p.handle || this.player.handle,
          displayName: p.displayName || this.player.displayName,
          avatarUrl: p.avatarUrl ?? null,
          league: p.league ?? null,
          token: p.token ?? this.player.token,
          tokenExpiresAt: p.tokenExpiresAt ?? null,
        }
        this.scheduleTokenRefresh()
        // Community can sign the player in after the start-up handshake: switch identity then.
        if (this.initDone && this.bridgeToken) void this.establishWorkerSession()
      }
      this.emitChange()
    } else if (msg.type === 'fb:token') {
      if (typeof msg.token === 'string') {
        this.bridgeToken = msg.token
        this.player.token = msg.token
        this.player.tokenExpiresAt = typeof msg.tokenExpiresAt === 'number' ? msg.tokenExpiresAt : Date.now() + 14 * 60_000
        this.scheduleTokenRefresh()
        void this.establishWorkerSession()
      }
    } else if (msg.type === 'fb:copy-result') {
      this.copyResolver?.({ ok: Boolean(msg.ok), url: typeof msg.url === 'string' ? msg.url : '' })
      this.copyResolver = null
    } else if (msg.type === 'fb:subscribed') {
      this.subscribed = Boolean(msg.subscribed)
      this.emitChange()
    }
  }

  private scheduleTokenRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    if (!this.embedded || !this.player.tokenExpiresAt) return
    const ms = Math.max(15_000, this.player.tokenExpiresAt - Date.now() - 120_000)
    this.refreshTimer = setTimeout(() => {
      window.parent.postMessage({ protocol: PROTOCOL_VERSION, type: 'fb:refresh-token' }, this.parentOrigin)
    }, ms)
  }

  private postParent(payload: Record<string, unknown>): void {
    if (!this.embedded || typeof window === 'undefined') return
    window.parent.postMessage({ protocol: PROTOCOL_VERSION, ...payload }, this.parentOrigin)
  }

  syncParams(params: SyncParams): void {
    const clean = sanitizeParams(params as Record<string, string | undefined>)
    if (this.embedded) {
      this.postParent({ type: 'fb:sync-params', params: clean })
    } else if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      for (const k of ALLOWED_PARAM_KEYS) url.searchParams.delete(k)
      for (const [k, v] of Object.entries(clean)) url.searchParams.set(k, v)
      try {
        window.history.replaceState(null, '', `${url.pathname}${url.search}`)
      } catch {}
    }
  }

  buildInviteUrl(params: SyncParams): string {
    const clean = sanitizeParams(params as Record<string, string | undefined>)
    const base = this.communityUrl || (typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : 'https://freebuff.com')
    const url = new URL(base)
    for (const [k, v] of Object.entries(clean)) url.searchParams.set(k, v)
    return url.toString()
  }

  async copyInviteLink(params: SyncParams): Promise<{ ok: boolean; url: string }> {
    const clean = sanitizeParams(params as Record<string, string | undefined>)
    const fallbackUrl = this.buildInviteUrl(clean)
    this.trackEvent('invite_copied', { room: clean.room ?? '', mode: clean.mode ?? '' })

    if (this.embedded) {
      const bridgeRes = await new Promise<{ ok: boolean; url: string }>((resolve) => {
        const t = setTimeout(() => {
          this.copyResolver = null
          resolve({ ok: false, url: fallbackUrl })
        }, 700)
        this.copyResolver = (res) => {
          clearTimeout(t)
          resolve(res)
        }
        this.postParent({ type: 'fb:copy-invite', params: clean })
      })
      if (bridgeRes.ok) return { ok: true, url: bridgeRes.url || fallbackUrl }
    }

    try {
      await navigator.clipboard.writeText(fallbackUrl)
      return { ok: true, url: fallbackUrl }
    } catch {
      try {
        const ta = document.createElement('textarea')
        ta.value = fallbackUrl
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        ta.remove()
        return { ok: true, url: fallbackUrl }
      } catch {
        return { ok: false, url: fallbackUrl }
      }
    }
  }

  requestFullscreen(mode: 'inline' | 'new-tab' = 'inline'): void {
    if (this.embedded) {
      this.postParent({ type: 'fb:request-fullscreen', mode })
      if (mode === 'inline' && document.documentElement.requestFullscreen) {
        void document.documentElement.requestFullscreen().catch(() => {})
      }
      return
    }
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {})
    } else {
      void document.exitFullscreen?.().catch(() => {})
    }
  }

  /** Tells the Freebuff Community page about a score (the Worker boards are separate). */
  reportBridgeScore(input: { board: string; score: number; metricLabel?: string }): void {
    this.postParent({
      type: 'fb:report-score',
      board: input.board,
      score: input.score,
      sortOrder: 'desc',
      metricLabel: input.metricLabel ?? 'Score',
    })
  }

  /** Posts one finished run; the Worker re-scores it and returns the player's best per board. */
  async submitRun(run: RunSubmission, name: string): Promise<RunResult[] | null> {
    if (!this.player.token) return null
    try {
      const resp = await fetch('/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.getAuthHeaders() },
        body: JSON.stringify({ ...run, name }),
      })
      if (!resp.ok) return null
      const data = (await resp.json()) as { results?: RunResult[] }
      return data.results ?? []
    } catch {
      return null
    }
  }

  reportProgress(input: {
    chapter?: string
    level?: string
    completed?: boolean
    xpDelta?: number
    prizeId?: string
    prizeLabel?: string
  }): void {
    this.postParent({ type: 'fb:report-progress', ...input })
  }

  async submitFeedback(input: {
    context: string
    vote: 'up' | 'down'
    tags: string[]
    note?: string
  }): Promise<boolean> {
    this.postParent({ type: 'fb:feedback', ...input })
    try {
      const resp = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.getAuthHeaders() },
        body: JSON.stringify(input),
      })
      return resp.ok
    } catch {
      return false
    }
  }

  promptSubscribe(reason: string): void {
    this.postParent({ type: 'fb:subscribe-prompt', reason })
    this.subscribed = true
    this.emitChange()
  }

  trackEvent(name: TelemetryEvent['name'], data: Record<string, string | number | boolean>): void {
    this.telemetryQueue.push({ name, at: Date.now(), data })
    if (this.telemetryQueue.length >= 20) void this.flushTelemetry()
  }

  trackHumanStyle(sample: HumanStyleSample, mode: string, mapId: string): void {
    this.trackEvent('human_style', {
      mode,
      mapId,
      avgReactionMs: sample.avgReactionMs,
      hitAccuracyPct: sample.hitAccuracyPct,
      jumpPadUsage: sample.jumpPadUsage,
      strafeSpeed: sample.strafeSpeed,
      preferredRange: sample.preferredRange,
      adsRatio: sample.adsRatio,
      bankshotRate: sample.bankshotRate,
      abilityUses: sample.abilityUses,
    })
  }

  async flushTelemetry(): Promise<void> {
    if (this.telemetryQueue.length === 0) return
    const batch = this.telemetryQueue.splice(0, 25)
    this.postParent({ type: 'fb:telemetry', sessionId: this.sessionId, events: batch })
    try {
      await fetch('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.getAuthHeaders() },
        body: JSON.stringify({ sessionId: this.sessionId, events: batch }),
      })
    } catch {}
  }

  async fetchLeaderboard(board: string): Promise<LeaderboardView | null> {
    try {
      const resp = await fetch(`/api/leaderboard?board=${encodeURIComponent(board)}`, {
        headers: this.getAuthHeaders(),
        cache: 'no-store',
      })
      if (!resp.ok) return null
      return (await resp.json()) as LeaderboardView
    } catch {
      return null
    }
  }

  async fetchRooms(): Promise<PublicRoomSummary[]> {
    try {
      const resp = await fetch('/api/rooms', { headers: this.getAuthHeaders(), cache: 'no-store' })
      if (!resp.ok) return []
      const data = (await resp.json()) as { rooms?: PublicRoomSummary[] }
      return data.rooms ?? []
    } catch {
      return []
    }
  }

  async sendRoomHeartbeat(room: string, mode: string, mapId: string, humans: number, bots: number): Promise<void> {
    try {
      await fetch('/api/rooms/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.getAuthHeaders() },
        body: JSON.stringify({ room, mode, mapId, humans, bots }),
      })
    } catch {}
  }

  private localProfileKey(): string {
    return this.player.authenticated ? `${PROFILE_KEY}@${this.player.userId}` : PROFILE_KEY
  }

  private readLocal(key: string): Partial<PlayerProfile> | null {
    const local = safeStorageGet(key)
    if (!local) return null
    try {
      const parsed = JSON.parse(local) as unknown
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Partial<PlayerProfile>) : null
    } catch {
      return null
    }
  }

  /** This browser's saved copy for the current player (the guest's until a session says otherwise). */
  loadLocalProfile(): Partial<PlayerProfile> | null {
    return this.readLocal(this.localProfileKey())
  }

  /**
   * Signed in: hands this browser's guest progress and best scores to the account, once per guest.
   * Returns null when there is nothing to hand over or it was handed over before.
   */
  async claimGuestProgress(): Promise<GuestClaimResult | null> {
    if (!this.player.authenticated || !this.player.token) return null
    const guestToken = safeStorageGet(SESSION_KEY)
    const guestProfile = this.readLocal(PROFILE_KEY)
    if (!guestToken && !guestProfile) return null
    const marker = guestToken ? `t:${guestToken.slice(-16)}` : 'local'
    if (safeStorageGet(CLAIM_KEY) === marker) return null
    try {
      const resp = await fetch('/api/account/claim-guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.getAuthHeaders() },
        body: JSON.stringify({ guestToken: guestToken ?? undefined, guestProfile: guestProfile ?? undefined }),
      })
      if (!resp.ok) return null
      const data = (await resp.json()) as GuestClaimResult
      safeStorageSet(CLAIM_KEY, marker)
      return data
    } catch {
      return null
    }
  }

  /** The server's copy for this player, or null when there is none or it can't be reached. */
  async loadServerProfile(): Promise<Partial<PlayerProfile> | null> {
    if (!this.player.token) return null
    try {
      const resp = await fetch('/api/profile', { headers: this.getAuthHeaders(), cache: 'no-store' })
      if (!resp.ok) return null
      const data = (await resp.json()) as { profile?: Partial<PlayerProfile> | null }
      return data.profile && typeof data.profile === 'object' ? data.profile : null
    } catch {
      return null
    }
  }

  /** Writes the local copy at once and the server copy (merged there with what it holds). */
  async saveProfile(profile: PlayerProfile, opts?: { keepalive?: boolean }): Promise<boolean> {
    safeStorageSet(this.localProfileKey(), JSON.stringify(profile))
    if (!this.player.token) return false
    try {
      const resp = await fetch('/api/profile', {
        method: 'POST',
        keepalive: opts?.keepalive,
        headers: { 'Content-Type': 'application/json', ...this.getAuthHeaders() },
        body: JSON.stringify({ profile }),
      })
      return resp.ok
    } catch {
      return false
    }
  }

  dispose(): void {
    if (typeof window !== 'undefined') window.removeEventListener('message', this.handleMessage)
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    if (this.telemetryInterval) clearInterval(this.telemetryInterval)
    void this.flushTelemetry()
  }
}
