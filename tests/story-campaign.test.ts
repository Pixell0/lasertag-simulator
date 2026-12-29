import { beforeAll, describe, expect, test } from 'bun:test'
import { BotDirector } from '../src/game/bots'
import { createDefaultProfile } from '../src/game/campaign'
import { DT, MatchEngine } from '../src/game/engine'
import { ARENA_MAPS } from '../src/game/maps'
import { initPhysics } from '../src/game/physics'
import {
  applyStoryMissionOutcome,
  CAMPAIGN_DIFFICULTIES,
  computeStoryMedals,
  countClearedStoryMissions,
  getNextStoryMission,
  getRecommendedMission,
  getStoryMission,
  missionLandmarkRefs,
  resolveLandmark,
  STORY_MISSIONS,
  validateMissionLandmarks,
} from '../src/game/story'
import { StoryDirector } from '../src/game/storyDirector'
import { createIdleInput, type PlayerInput, type Vec3 } from '../src/game/types'

beforeAll(async () => {
  await initPhysics()
})

describe('Story Campaign (Operation: Prism Eclipse)', () => {
  const tickAll = (engine: MatchEngine, director: StoryDirector, n = 1) => {
    const empty = new Map<string, PlayerInput>()
    for (let i = 0; i < n; i++) {
      engine.step(empty)
      director.step()
    }
  }
  const place = (engine: MatchEngine, id: string, p: Vec3) => {
    const pl = engine.players.get(id)!
    pl.x = p[0]
    pl.y = p[1] + 0.05
    pl.z = p[2]
    pl.vx = pl.vy = pl.vz = 0
    engine.physics.teleportPlayer(id, pl.x, pl.y, pl.z)
  }
  const tagAll = (engine: MatchEngine, team: 'magenta' | 'cyan', except?: string) => {
    for (const p of engine.players.values()) {
      if (p.team !== team || p.id === except || p.vestState !== 'active') continue
      p.vestState = 'disabled'
      p.vestEnergy = 0
      p.disabledTimer = 1
    }
  }
  const freezeAllies = (engine: MatchEngine) => {
    // Keep the scripted test deterministic: the Fireteam stays home.
    for (const p of engine.players.values()) if (p.team === 'cyan' && p.isBot) engine.removePlayer(p.id)
  }

  test('six missions, each on its own hand-built arena, with every landmark on the nav graph', () => {
    expect(STORY_MISSIONS.length).toBe(6)
    const maps = new Set(STORY_MISSIONS.map((m) => m.mapId))
    expect(maps.size).toBe(6)
    const kinds = new Set<string>()
    const roles = new Set<string>()
    for (const m of STORY_MISSIONS) {
      expect(validateMissionLandmarks(m)).toBe(true)
      expect(m.allies.length).toBeGreaterThanOrEqual(2)
      expect(new Set(m.stages.map((s) => s.kind)).size).toBeGreaterThanOrEqual(3)
      const map = ARENA_MAPS[m.mapId]
      for (const ref of missionLandmarkRefs(m)) {
        const p = resolveLandmark(map, ref)
        const nearest = Math.min(...map.navNodes.map((n) => Math.hypot(n.pos[0] - p[0], (n.pos[1] - p[1]) * 3, n.pos[2] - p[2])))
        expect(nearest).toBeLessThan(2.5)
      }
      for (const st of m.stages) {
        kinds.add(st.kind)
        for (const e of [...(st.enemies ?? []), ...(st.reinforcements ?? []), ...(st.waves ?? []).flatMap((w) => w.units)]) roles.add(e.archetype)
        if (st.kind === 'capture') expect((st.points ?? []).length).toBeGreaterThanOrEqual(2)
        if (st.kind === 'escort') expect((st.route ?? []).length).toBeGreaterThanOrEqual(2)
        if (st.kind === 'survive') expect(st.surviveSec ?? 0).toBeGreaterThan(20)
        if (st.boss) {
          const pcts = st.boss.phases.map((ph) => ph.atPct)
          expect([...pcts].sort((a, b) => b - a)).toEqual(pcts)
        }
      }
      expect(m.stages[m.stages.length - 1].kind).toBe('extract')
    }
    for (const k of ['capture', 'escort', 'survive', 'boss', 'clear', 'reach', 'extract']) expect(kinds.has(k)).toBe(true)
    for (const r of ['flanker', 'anchor', 'mirror_sniper', 'medic', 'rusher', 'entry']) expect(roles.has(r)).toBe(true)
    // The finale has a three-phase boss.
    const finale = STORY_MISSIONS[STORY_MISSIONS.length - 1]
    expect(finale.stages.find((s) => s.boss)?.boss?.phases.length).toBeGreaterThanOrEqual(2)
  })

  test('Mission 01: capture all lanes, escort the cart (only while you walk with it), clear, extract', () => {
    const mission = getStoryMission('m1-pillar-of-neon')
    const engine = new MatchEngine({ mapId: mission.mapId, mode: 'tdm', storyMode: true, seed: 77 })
    const lp = engine.addPlayer({ id: 'pilot', name: 'Pilot', team: 'cyan', isBot: false })
    const director = new StoryDirector(engine, new BotDirector(engine, { skillScale: 0.9 }), mission, 'normal', lp.id)
    freezeAllies(engine)
    const map = ARENA_MAPS[mission.mapId]
    expect(engine.storyHud?.stageKind).toBe('capture')
    expect(engine.storyHud?.markers?.length).toBe(3)

    // Capturing needs the ring clear of raiders and time spent inside.
    tagAll(engine, 'magenta')
    tickAll(engine, director, 2)
    const points = mission.stages[0].points!
    for (const pt of points) {
      place(engine, lp.id, resolveLandmark(map, pt.at))
      tickAll(engine, director, Math.ceil((pt.sec! + 0.3) / DT))
      tagAll(engine, 'magenta')
    }
    expect(director.currentStageIndex).toBe(1)
    expect(engine.storyHud?.stageKind).toBe('escort')
    expect(engine.storyHud?.checkpointIndex).toBe(1)

    // The cart does not move while you are away from it.
    place(engine, lp.id, resolveLandmark(map, { kind: 'mark', id: 'booth' }))
    tickAll(engine, director, 120)
    expect(engine.storyHud?.escort?.progress ?? 1).toBe(0)
    // Walk with it (teleport alongside each tick) until it arrives.
    for (let i = 0; i < 60 * 40 && director.currentStageIndex === 1; i++) {
      const es = engine.storyHud!.escort!
      tagAll(engine, 'magenta')
      place(engine, lp.id, [es.pos[0] + 1.5, 0, es.pos[2]])
      tickAll(engine, director, 1)
    }
    expect(director.currentStageIndex).toBe(2)
    expect(engine.storyHud?.stageKind).toBe('clear')
    tagAll(engine, 'magenta')
    tickAll(engine, director, 3)
    expect(engine.storyHud?.stageKind).toBe('extract')
    place(engine, lp.id, resolveLandmark(map, mission.stages[3].waypoint))
    tickAll(engine, director, 2)
    expect(director.missionOutcome).toBe('victory')
    expect(engine.winner).toBe('cyan')
    engine.free()
  })

  test('survive stages fail the mission when raiders hold the ring unopposed', () => {
    const mission = getStoryMission('m2-silent-conduit')
    const engine = new MatchEngine({ mapId: mission.mapId, mode: 'tdm', storyMode: true, seed: 5 })
    const lp = engine.addPlayer({ id: 'pilot', name: 'Pilot', team: 'cyan', isBot: false })
    const director = new StoryDirector(engine, new BotDirector(engine), mission, 'normal', lp.id)
    freezeAllies(engine)
    const map = ARENA_MAPS[mission.mapId]
    const surviveIdx = mission.stages.findIndex((s) => s.kind === 'survive')
    // Skip ahead stage by stage.
    for (let guard = 0; guard < 20 && director.currentStageIndex < surviveIdx; guard++) {
      const st = mission.stages[director.currentStageIndex]
      tagAll(engine, 'magenta')
      if (st.kind === 'capture') {
        for (const pt of st.points!) {
          place(engine, lp.id, resolveLandmark(map, pt.at))
          tickAll(engine, director, Math.ceil((pt.sec! + 0.3) / DT))
          tagAll(engine, 'magenta')
        }
      } else {
        place(engine, lp.id, resolveLandmark(map, st.waypoint))
      }
      tickAll(engine, director, 3)
    }
    expect(engine.storyHud?.stageKind).toBe('survive')
    expect(engine.storyHud?.integrity?.value).toBe(100)
    expect(engine.storyHud?.timerSec).toBeGreaterThan(30)

    // Player far away; every raider walks into the dock ring.
    place(engine, lp.id, resolveLandmark(map, { kind: 'mark', id: 'start' }))
    const dock = resolveLandmark(map, mission.stages[surviveIdx].waypoint)
    for (let i = 0; i < 60 * 30 && director.missionOutcome === 'playing'; i++) {
      for (const p of engine.players.values()) if (p.team === 'magenta' && p.vestState === 'active') place(engine, p.id, dock)
      tickAll(engine, director, 1)
    }
    expect(director.missionOutcome).toBe('defeat')
    expect(engine.storyHud?.failReason).toBe('Objective lost')
    engine.free()
  })

  test('Warden-guarded boss phase: the boss cannot be hurt until its guards are tagged', () => {
    const mission = getStoryMission('m5-maw-of-the-core')
    const engine = new MatchEngine({ mapId: mission.mapId, mode: 'tdm', storyMode: true, seed: 21 })
    const lp = engine.addPlayer({ id: 'pilot', name: 'Pilot', team: 'cyan', isBot: false })
    const director = new StoryDirector(engine, new BotDirector(engine), mission, 'normal', lp.id)
    freezeAllies(engine)
    const map = ARENA_MAPS[mission.mapId]
    const bossIdx = mission.stages.findIndex((s) => s.kind === 'boss')
    for (let guard = 0; guard < 20 && director.currentStageIndex < bossIdx; guard++) {
      const st = mission.stages[director.currentStageIndex]
      tagAll(engine, 'magenta')
      if (st.kind === 'capture') {
        const idx = director.currentStageIndex
        for (const pt of st.points!) {
          if (director.currentStageIndex !== idx) break
          place(engine, lp.id, resolveLandmark(map, pt.at))
          tickAll(engine, director, Math.ceil((pt.sec! + 0.3) / DT))
          if (director.currentStageIndex === idx) tagAll(engine, 'magenta')
        }
        continue
      } else {
        place(engine, lp.id, resolveLandmark(map, st.waypoint))
      }
      tickAll(engine, director, 3)
    }
    expect(engine.storyHud?.stageKind).toBe('boss')
    const boss = [...engine.players.values()].find((p) => p.isBoss)!
    expect(engine.storyHud?.boss?.phaseCount).toBe(3)
    // Knock the boss to the guarded phase.
    boss.armor = 0
    boss.vestEnergy = boss.maxVestEnergy * 0.5
    tickAll(engine, director, 2)
    expect(engine.storyHud?.boss?.phase).toBe(2)
    expect(engine.storyHud?.boss?.guarded).toBe(true)
    expect(boss.invulnTimer).toBeGreaterThan(0)
    // The HUD points at a guard, not the boss.
    expect(engine.storyHud?.waypointLabel.startsWith('GUARD')).toBe(true)
    const guards = [...engine.players.values()].filter((p) => p.archetype === 'medic' && p.vestState === 'active')
    expect(guards.length).toBeGreaterThanOrEqual(2)
    for (const g of guards) {
      g.vestState = 'disabled'
      g.vestEnergy = 0
    }
    tickAll(engine, director, 30)
    expect(engine.storyHud?.boss?.guarded).toBeFalsy()
    expect(boss.invulnTimer).toBe(0)
    engine.free()
  })

  test('Legendary enforces 3 lives and fails the mission when they run out', () => {
    const mission = getStoryMission('m5-maw-of-the-core')
    const engNorm = new MatchEngine({ mapId: mission.mapId, mode: 'tdm', storyMode: true, seed: 11 })
    const pNorm = engNorm.addPlayer({ id: 'p1', name: 'P1', team: 'cyan', isBot: false })
    const dirNorm = new StoryDirector(engNorm, new BotDirector(engNorm), mission, 'normal', pNorm.id)

    const engLeg = new MatchEngine({ mapId: mission.mapId, mode: 'tdm', storyMode: true, seed: 11 })
    const pLeg = engLeg.addPlayer({ id: 'p2', name: 'P2', team: 'cyan', isBot: false })
    const dirLeg = new StoryDirector(engLeg, new BotDirector(engLeg), mission, 'legendary', pLeg.id)

    expect(CAMPAIGN_DIFFICULTIES.legendary.bossHpMul).toBeGreaterThan(CAMPAIGN_DIFFICULTIES.normal.bossHpMul)
    expect(engLeg.storyHud?.maxLives).toBe(3)
    expect(engLeg.storyHud?.livesRemaining).toBe(3)
    expect(engNorm.storyHud?.maxLives).toBeNull()
    // Legendary slows your health regeneration.
    expect(engLeg.humanRegenDelaySec).toBeGreaterThan(engNorm.humanRegenDelaySec)
    expect(engLeg.humanRegenPerSec).toBeLessThan(engNorm.humanRegenPerSec)

    pLeg.stats.tagged = 1
    engLeg.step(new Map())
    dirLeg.step()
    expect(engLeg.storyHud?.livesRemaining).toBe(2)
    expect(dirLeg.missionOutcome).toBe('playing')

    pLeg.stats.tagged = 3
    engLeg.step(new Map())
    dirLeg.step()
    expect(engLeg.storyHud?.livesRemaining).toBe(0)
    expect(dirLeg.missionOutcome).toBe('defeat')
    expect(engLeg.finished).toBe(true)
    expect(engLeg.winner).toBe('magenta')

    void dirNorm
    engNorm.free()
    engLeg.free()
  })

  test('Boss Energy Shield regenerates out of combat like Halo Elites', () => {
    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', storyMode: true, seed: 99 })
    const boss = engine.addPlayer({
      id: 'boss-test',
      name: 'WARDEN',
      team: 'magenta',
      isBot: true,
      archetype: 'anchor',
      maxHp: 350,
      startArmor: 150,
      maxArmor: 150,
      isBoss: true,
      noAutoRespawn: true,
      bossShieldRegenDelay: 2.0,
    })

    boss.armor = 20
    boss.lastHitTime = engine.timeSec
    // Advance 3 seconds with no hits -> shield regenerates cleanly!
    for (let i = 0; i < Math.ceil(3.0 / DT); i++) {
      engine.step(new Map([[boss.id, createIdleInput()]]))
    }
    expect(boss.armor).toBeGreaterThan(35)
    engine.free()
  })

  test('Story progression persists medals, highest difficulty cleared, next mission recommendation, and unlocks', () => {
    const profile = createDefaultProfile('spartan-u1', 'chief', 'Spartan-07')
    expect(countClearedStoryMissions(profile)).toBe(0)
    expect(getRecommendedMission(profile).id).toBe('m1-pillar-of-neon')
    expect(computeStoryMedals(140, 185, 0)).toBe(3)
    expect(computeStoryMedals(210, 185, 1)).toBe(2)
    expect(computeStoryMedals(300, 185, 4)).toBe(1)

    const m1 = getStoryMission('m1-pillar-of-neon')
    const r1 = applyStoryMissionOutcome(profile, {
      mission: m1,
      difficulty: 'normal',
      won: true,
      kills: 15,
      deaths: 1,
      bankshots: 2,
      elapsedSec: 155,
    })
    expect(r1.firstClear).toBe(true)
    expect(r1.medals).toBe(3)
    expect(profile.unlockedWeapons).toContain('arc-smg')
    expect(profile.unlockedTitles).toContain('Vanguard')
    expect(countClearedStoryMissions(profile)).toBe(1)
    expect(getRecommendedMission(profile).id).toBe('m2-silent-conduit')
    expect(getNextStoryMission(m1.id)?.id).toBe('m2-silent-conduit')

    // Replaying Mission 01 on Legendary upgrades bestDifficulty without losing bestTime!
    const r1Leg = applyStoryMissionOutcome(profile, {
      mission: m1,
      difficulty: 'legendary',
      won: true,
      kills: 18,
      deaths: 2,
      bankshots: 1,
      elapsedSec: 190,
    })
    expect(r1Leg.firstClear).toBe(false)
    expect(profile.storyProgress?.[m1.id]?.bestDifficulty).toBe('legendary')
    expect(profile.storyProgress?.[m1.id]?.bestTimeSec).toBe(155)
    expect(profile.storyProgress?.[m1.id]?.medals).toBe(3)

    // Clearing Finale Mission 06 unlocks Hyperion Cannon + Apex Iridescent + Legend of the Ring!
    const m6 = getStoryMission('m6-halo-of-light')
    applyStoryMissionOutcome(profile, {
      mission: m6,
      difficulty: 'heroic',
      won: true,
      kills: 24,
      deaths: 1,
      bankshots: 3,
      elapsedSec: 230,
    })
    expect(profile.unlockedWeapons).toContain('hyperion-cannon')
    expect(profile.unlockedSkins).toContain('apex-iridescent')
    expect(profile.unlockedTitles).toContain('Legend of the Ring')
    expect(getNextStoryMission(m6.id)).toBeNull()
  })
})
