import { beforeAll, describe, expect, test } from 'bun:test'
import {
  applyMatchOutcome,
  buildNextRoundVoteOptions,
  CAMPAIGN_TRIALS,
  computeRoundPoints,
  createDefaultProfile,
  levelProgressForXp,
  rankProgressForXp,
} from '../src/game/campaign'
import { DT, KOTH_ROTATE_SEC, MatchEngine } from '../src/game/engine'
import { initPhysics } from '../src/game/physics'
import { createIdleInput, type PlayerInput } from '../src/game/types'

beforeAll(async () => {
  await initPhysics()
})

describe('All 4 Game Modes & Pro Circuit Campaign Progression', () => {
  test('CTF: grab enemy Holo-Core, drop on tag, ally touch return, and base capture scoring', () => {
    const engine = new MatchEngine({ mapId: 'prism-vault', mode: 'ctf', scoreLimit: 3, seed: 20 })
    const runner = engine.addPlayer({ id: 'c1', name: 'cyan_run', team: 'cyan', isBot: false })
    const defender = engine.addPlayer({
      id: 'm1',
      name: 'mag_def',
      team: 'magenta',
      isBot: false,
      loadoutWeapons: ['rail-lance', 'pulse-carbine', 'prism-scatter'],
    })

    // 1. Cyan runner touches Magenta flag base -> grabs flag!
    const mBase = engine.map.flagBases.magenta
    runner.x = mBase[0]
    runner.y = mBase[1]
    runner.z = mBase[2]
    engine.physics.teleportPlayer(runner.id, runner.x, runner.y, runner.z)
    engine.step(new Map())
    expect(engine.flags.magenta.status).toBe('carried')
    expect(runner.carryingFlag).toBe('magenta')

    // 2. Carrier gets tagged from 5.5m away -> flag drops at carrier position!
    runner.invulnTimer = 0
    runner.armor = 0
    runner.vestEnergy = 40
    defender.x = mBase[0]
    defender.y = mBase[1]
    defender.z = mBase[2] - 5.5
    defender.yaw = Math.PI
    engine.physics.teleportPlayer(defender.id, defender.x, defender.y, defender.z)
    engine.physics.step()

    const inp = new Map<string, PlayerInput>()
    inp.set(defender.id, { ...createIdleInput(), yaw: Math.PI, fire: true, ads: true })
    engine.step(inp)
    expect(runner.vestState).toBe('disabled')
    expect(engine.flags.magenta.status).toBe('dropped')

    // 3. Magenta defender walks onto dropped flag -> instant return home!
    defender.x = engine.flags.magenta.x
    defender.y = engine.flags.magenta.y
    defender.z = engine.flags.magenta.z
    engine.physics.teleportPlayer(defender.id, defender.x, defender.y, defender.z)
    engine.step(new Map())
    expect(engine.flags.magenta.status).toBe('home')

    // 4. Respawn runner, grab again, carry all the way to Cyan home base -> CAPTURES (+1 score)!
    runner.vestState = 'active'
    runner.vestEnergy = 100
    runner.x = mBase[0]
    runner.y = mBase[1]
    runner.z = mBase[2]
    engine.physics.teleportPlayer(runner.id, runner.x, runner.y, runner.z)
    engine.step(new Map())
    expect(runner.carryingFlag).toBe('magenta')

    const cBase = engine.map.flagBases.cyan
    runner.x = cBase[0]
    runner.y = cBase[1]
    runner.z = cBase[2]
    engine.physics.teleportPlayer(runner.id, runner.x, runner.y, runner.z)
    engine.step(new Map())
    expect(engine.scoreCyan).toBe(1)
    expect(engine.flags.magenta.status).toBe('home')
    expect(runner.carryingFlag).toBeNull()
    engine.free()
  })

  test('KOTH: holding active neon hill scores points, contested pauses scoring, and hill rotates after 35s', () => {
    const engine = new MatchEngine({ mapId: 'skyline-deck', mode: 'koth', scoreLimit: 120, seed: 30 })
    const pCyan = engine.addPlayer({ id: 'c1', name: 'c1', team: 'cyan', isBot: false })
    const pMag = engine.addPlayer({ id: 'm1', name: 'm1', team: 'magenta', isBot: false })

    const hill0 = engine.koth
    pCyan.x = hill0.x
    pCyan.y = hill0.y
    pCyan.z = hill0.z
    engine.physics.teleportPlayer('c1', pCyan.x, pCyan.y, pCyan.z)
    // Move magenta outside hill
    pMag.x = -16
    pMag.y = 0.1
    pMag.z = 16
    engine.physics.teleportPlayer('m1', pMag.x, pMag.y, pMag.z)

    for (let i = 0; i < 120; i++) engine.step(new Map()) // 2 seconds
    expect(engine.scoreCyan).toBeGreaterThan(2.5)
    expect(engine.koth.controller).toBe('cyan')

    // Contest the hill -> scoring pauses
    const scoreBeforeContest = engine.scoreCyan
    pMag.x = hill0.x + 1.0
    pMag.y = hill0.y
    pMag.z = hill0.z
    engine.physics.teleportPlayer('m1', pMag.x, pMag.y, pMag.z)
    for (let i = 0; i < 60; i++) engine.step(new Map())
    expect(engine.koth.contested).toBe(true)
    expect(engine.scoreCyan).toBeCloseTo(scoreBeforeContest, 4)

    // Advance past 35s rotation timer -> active hill switches to next sector!
    const remainingTicks = Math.ceil((KOTH_ROTATE_SEC - 2.5) / DT)
    for (let i = 0; i < remainingTicks; i++) engine.step(new Map())
    expect(engine.koth.activeIndex).toBe(1)
    engine.free()
  })

  test('Domination: capturing Zone A assigns team control and ticks score continuously', () => {
    const engine = new MatchEngine({ mapId: 'reactor-core', mode: 'dom', scoreLimit: 150, seed: 40 })
    const p = engine.addPlayer({ id: 'c1', name: 'c1', team: 'cyan', isBot: false })
    const zoneA = engine.domZones[0]
    p.x = zoneA.x
    p.y = zoneA.y
    p.z = zoneA.z
    engine.physics.teleportPlayer('c1', p.x, p.y, p.z)

    // Stand in Zone A for 4.5 seconds -> captures to 100% and ticks Cyan score
    for (let i = 0; i < 270; i++) engine.step(new Map())
    expect(engine.domZones[0].owner).toBe('cyan')
    expect(engine.scoreCyan).toBeGreaterThan(0.5)
    engine.free()
  })

  test('Pro Circuit Campaign trials unlock blasters, skins, titles, and daily contract rewards', () => {
    const profile = createDefaultProfile('u1', 'ace_pilot', 'Ace Pilot')
    expect(profile.unlockedWeapons).not.toContain('arc-smg')
    expect(CAMPAIGN_TRIALS.length).toBe(6)

    const res1 = applyMatchOutcome(profile, {
      won: true,
      tags: 14,
      tagged: 5,
      bankshots: 3,
      objectiveScore: 150,
      trialId: 1,
    })
    expect(res1.trialCompleted).toBe(1)
    expect(profile.unlockedWeapons).toContain('arc-smg')
    expect(profile.completedTrials).toContain(1)
    expect(profile.xp).toBeGreaterThan(200)
    expect(profile.elo).toBeGreaterThan(1150)

    const res6 = applyMatchOutcome(profile, {
      won: true,
      tags: 18,
      tagged: 6,
      bankshots: 4,
      objectiveScore: 300,
      trialId: 6,
    })
    expect(res6.trialCompleted).toBe(6)
    expect(profile.unlockedSkins).toContain('apex-iridescent')
    expect(profile.unlockedTitles).toContain('Apex Champion')
  })

  test('round progression bars, point scoring, and next-round map/mode voting options', () => {
    const lv0 = levelProgressForXp(0)
    expect(lv0.level).toBe(1)
    expect(lv0.pct).toBe(0)

    const lvMid = levelProgressForXp(260)
    expect(lvMid.level).toBe(2)
    expect(lvMid.currentInLevel).toBe(60)
    expect(lvMid.pct).toBeGreaterThan(15)

    const rnk = rankProgressForXp(350)
    expect(rnk.rank).toBe('Silver II')
    expect(rnk.nextRank).toBe('Gold II')
    expect(rnk.remaining).toBe(150)
    expect(rnk.pct).toBe(50)

    const pts = computeRoundPoints({
      stats: {
        tags: 8,
        tagged: 3,
        assists: 2,
        bankshots: 1,
        objectiveScore: 75,
        pickupsCollected: 0,
        shotsFired: 40,
        shotsHit: 20,
        damageDealt: 900,
        streak: 2,
        bestStreak: 4,
        survivalSec: 120,
        stuckRecoveries: 0,
      },
    })
    expect(pts).toBe(8 * 100 + 2 * 40 + 1 * 50 + 75)

    const votes = buildNextRoundVoteOptions('cyber-maze', 'tdm', 0)
    expect(votes.length).toBe(3)
    for (const v of votes) {
      expect(v.mapId === 'cyber-maze' && v.mode === 'tdm').toBe(false)
    }
    expect(new Set(votes.map((v) => v.mapId)).size).toBe(3)
  })
})
