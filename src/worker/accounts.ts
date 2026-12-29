/**
 * Guest to account: when a guest later plays signed in with Freebuff, their
 * guest progress and best scores move to the account. Each guest is claimed
 * once; profiles merge (nothing lost on either side) and board rows keep the
 * better of the two bests, so the player is never listed twice.
 */
import { mergeProfiles } from '../game/profileMerge'
import type { D1Like, ScoreStore } from './leaderboard'

export interface ClaimStore {
  /** The account a guest was merged into, if any. */
  claimedBy(guestId: string): Promise<string | null>
  record(guestId: string, accountId: string, at: number): Promise<void>
}

export async function ensureAccountSchema(db: D1Like): Promise<void> {
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS guest_claims (guest_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, claimed_at INTEGER NOT NULL)',
    )
    .run()
}

export function createD1ClaimStore(db: D1Like): ClaimStore {
  return {
    async claimedBy(guestId) {
      const r = await db.prepare('SELECT account_id FROM guest_claims WHERE guest_id = ?').bind(guestId).first<{ account_id: string }>()
      return r?.account_id ?? null
    },
    async record(guestId, accountId, at) {
      await db
        .prepare('INSERT OR IGNORE INTO guest_claims (guest_id, account_id, claimed_at) VALUES (?, ?, ?)')
        .bind(guestId, accountId, at)
        .run()
    },
  }
}

export function createMemoryClaimStore(): ClaimStore {
  const claims = new Map<string, string>()
  return {
    async claimedBy(guestId) {
      return claims.get(guestId) ?? null
    },
    async record(guestId, accountId) {
      if (!claims.has(guestId)) claims.set(guestId, accountId)
    },
  }
}

export interface ClaimDeps {
  scores: ScoreStore
  claims: ClaimStore
  loadProfile(playerId: string): Promise<Record<string, unknown> | null>
  storeProfile(playerId: string, profile: Record<string, unknown>): Promise<boolean>
}

export interface ClaimResult {
  /** True when this call merged a verified guest identity. */
  claimed: boolean
  /** True when that guest was merged before (nothing done again). */
  already: boolean
  boardsMoved: number
  profile: Record<string, unknown> | null
}

/**
 * `guestId` is a verified guest session's player id (or null when the browser
 * has only a local copy); `guestProfile` is that browser's local guest copy.
 */
export async function claimGuest(
  deps: ClaimDeps,
  account: { playerId: string; handle: string },
  guestId: string | null,
  guestProfile: Record<string, unknown> | null,
  nowMs: number,
): Promise<ClaimResult> {
  const accountProfile = await deps.loadProfile(account.playerId)
  if (guestId && (await deps.claims.claimedBy(guestId))) {
    return { claimed: false, already: true, boardsMoved: 0, profile: accountProfile }
  }

  const guestStored = guestId ? await deps.loadProfile(guestId) : null
  let profile = accountProfile
  if (guestStored || guestProfile) {
    const guestSide = mergeProfiles({}, guestStored, guestProfile)
    // The account's copy goes second so its preferences win a tie; progress is the union either way.
    profile = mergeProfiles({}, guestSide, accountProfile)
    // Identity fields belong to the account, never the guest.
    profile.playerId = account.playerId
    profile.handle = account.handle
    profile.displayName = account.handle
    if (!(await deps.storeProfile(account.playerId, profile))) profile = accountProfile
  }

  let boardsMoved = 0
  if (guestId) {
    for (const row of await deps.scores.listForPlayer(guestId)) {
      await deps.scores.upsertBest({ ...row, playerId: account.playerId, handle: account.handle, name: account.handle })
      boardsMoved++
    }
    await deps.scores.removePlayer(guestId)
    await deps.claims.record(guestId, account.playerId, nowMs)
  }
  return { claimed: Boolean(guestId), already: false, boardsMoved, profile }
}
