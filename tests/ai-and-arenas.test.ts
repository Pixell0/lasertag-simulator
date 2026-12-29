import { beforeAll, describe, expect, test } from 'bun:test'
import { BotDirector, skillFromScale } from '../src/game/bots'
import { DT, MatchEngine } from '../src/game/engine'
import { ARENA_MAPS, isMultiplayerMap } from '../src/game/maps'
import { initPhysics, STANCE_DIMS } from '../src/game/physics'
import { CAMPAIGN_DIFFICULTIES, CAMPAIGN_DIFFICULTY_LIST, missionThreatMul } from '../src/game/story'
import { createIdleInput, type CampaignMapId, type PlayerInput, type Vec3 } from '../src/game/types'
import { packKeyframe, unpackKeyframe } from '../src/net/wire'

beforeAll(async () => {
  await initPhysics()
})

const CAMPAIGN_ARENAS: CampaignMapId[] = ['dockside-warehouse', 'mirror-arcade', 'rooftop-run', 'reactor-depths', 'stadium-lanes', 'apex-arena']

function run(engine: MatchEngine, bots: BotDirector, seconds: number, human?: string, each?: () => void) {
  const inputs = new Map<string, PlayerInput>()
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    inputs.clear()
    bots.computeInputs(inputs)
    if (human) inputs.set(human, { ...createIdleInput(), yaw: engine.players.get(human)!.yaw })
    engine.step(inputs)
    engine.drainEvents()
    each?.()
  }
}

function put(engine: MatchEngine, id: string, p: Vec3, yaw = 0) {
  const pl = engine.players.get(id)!
  pl.x = p[0]
  pl.y = p[1] + 0.05
  pl.z = p[2]
  pl.yaw = yaw
  pl.invulnTimer = 0
  engine.physics.teleportPlayer(id, pl.x, pl.y, pl.z)
}

describe('Difficulty maths', () => {
  test('harder difficulty means faster reactions and better aim, and only a little more health', () => {
    const [n, h, l] = CAMPAIGN_DIFFICULTY_LIST
    const sn = skillFromScale(n.botSkillScale)
    const sh = skillFromScale(h.botSkillScale)
    const sl = skillFromScale(l.botSkillScale)
    expect(sn.reactionMul).toBeGreaterThan(sh.reactionMul)
    expect(sh.reactionMul).toBeGreaterThan(sl.reactionMul)
    expect(sn.aimErrMul).toBeGreaterThan(sh.aimErrMul)
    expect(sh.aimErrMul).toBeGreaterThan(sl.aimErrMul)
    expect(sn.sniperChargeSec).toBeGreaterThan(sl.sniperChargeSec)
    expect(sl.focusCap).toBeGreaterThan(sn.focusCap)
    expect(n.botDamageScale).toBeLessThan(h.botDamageScale)
    expect(h.botDamageScale).toBeLessThan(l.botDamageScale)
    expect(n.regenDelaySec).toBeLessThan(l.regenDelaySec)
    // Accuracy and reaction move a lot more than health does.
    expect(l.enemyHpMul / n.enemyHpMul).toBeLessThan(1.3)
    expect(sn.aimErrMul / sl.aimErrMul).toBeGreaterThan(1.8)
    // Multiplayer (scale 1.0) keeps the neutral profile.
    expect(skillFromScale(1).reactionMul).toBeCloseTo(1, 5)
    // The campaign ramps up mission by mission.
    for (let m = 1; m < 6; m++) expect(missionThreatMul(m + 1)).toBeGreaterThan(missionThreatMul(m))
    expect(CAMPAIGN_DIFFICULTIES.normal.maxLives).toBeNull()
  })
})

describe('Bot roles', () => {
  test('a sniper charges a visible laser before it fires', () => {
    const engine = new MatchEngine({ mapId: 'apex-arena', mode: 'tdm', storyMode: true, seed: 3 })
    const human = engine.addPlayer({ id: 'h', name: 'H', team: 'cyan', isBot: false, maxHp: 5000 })
    const sn = engine.addPlayer({ id: 's', name: 'S', team: 'magenta', isBot: true, archetype: 'mirror_sniper', loadoutWeapons: ['helios-dmr', 'rail-lance', 'pulse-carbine'] })
    put(engine, human.id, [8, 0, -4], Math.PI / 2)
    put(engine, sn.id, ARENA_MAPS['apex-arena'].landmarks!['p-walk-e'], Math.PI / 2)
    const bots = new BotDirector(engine, { skillScale: 1 })
    let maxChargeBeforeShot = 0
    let firstShotAt = -1
    run(engine, bots, 6, human.id, () => {
      const l = engine.sniperLasers.find((x) => x.shooterId === sn.id)
      if (sn.stats.shotsFired === 0 && l) maxChargeBeforeShot = Math.max(maxChargeBeforeShot, l.charge ?? 0)
      if (firstShotAt < 0 && sn.stats.shotsFired > 0) firstShotAt = engine.timeSec
    })
    expect(firstShotAt).toBeGreaterThan(skillFromScale(1).sniperChargeSec)
    expect(maxChargeBeforeShot).toBeGreaterThan(0.9)
    engine.free()
  })

  test('a medic tethers to a hurt ally and recharges it', () => {
    const engine = new MatchEngine({ mapId: 'dockside-warehouse', mode: 'tdm', storyMode: true, seed: 4 })
    const hurt = engine.addPlayer({ id: 't', name: 'T', team: 'magenta', isBot: true, archetype: 'entry', noAutoRespawn: true })
    const med = engine.addPlayer({ id: 'm', name: 'M', team: 'magenta', isBot: true, archetype: 'medic', noAutoRespawn: true })
    put(engine, hurt.id, [6, 0, -24.5])
    put(engine, med.id, [6, 0, -29])
    hurt.vestEnergy = 30
    const bots = new BotDirector(engine, { skillScale: 1 })
    let tethered = false
    run(engine, bots, 2, undefined, () => {
      if (engine.healBeams.some((b) => b.healerId === med.id && b.targetId === hurt.id)) tethered = true
    })
    expect(tethered).toBe(true)
    expect(hurt.vestEnergy).toBeGreaterThan(45)
    engine.free()
  })

  test('a rusher closes the distance fast', () => {
    const engine = new MatchEngine({ mapId: 'stadium-lanes', mode: 'tdm', storyMode: true, seed: 5 })
    const human = engine.addPlayer({ id: 'h', name: 'H', team: 'cyan', isBot: false, maxHp: 5000 })
    const r = engine.addPlayer({ id: 'r', name: 'R', team: 'magenta', isBot: true, archetype: 'rusher', loadoutWeapons: ['prism-scatter', 'arc-smg', 'pulse-carbine'] })
    const lm = ARENA_MAPS['stadium-lanes'].landmarks!
    put(engine, human.id, lm['e-lane-w-n'], Math.PI)
    put(engine, r.id, lm['lane-w'], 0)
    const start = Math.hypot(human.x - r.x, human.z - r.z)
    const bots = new BotDirector(engine, { skillScale: 1 })
    run(engine, bots, 5, human.id)
    expect(start).toBeGreaterThan(20)
    expect(Math.hypot(human.x - r.x, human.z - r.z)).toBeLessThan(12)
    engine.free()
  })

  test('a trooper takes cover that hides it from you at crouch height', () => {
    const engine = new MatchEngine({ mapId: 'dockside-warehouse', mode: 'tdm', storyMode: true, seed: 6 })
    const human = engine.addPlayer({ id: 'h', name: 'H', team: 'cyan', isBot: false, maxHp: 5000 })
    const t = engine.addPlayer({ id: 't', name: 'T', team: 'magenta', isBot: true, archetype: 'entry', noAutoRespawn: true, maxHp: 5000 })
    // Open yard with a waist-high pallet line between them.
    put(engine, human.id, [8, 0, -24], Math.PI / 2)
    put(engine, t.id, [-20, 0, -22], -Math.PI / 2)
    const bots = new BotDirector(engine, { skillScale: 1 })
    let hidden = false
    run(engine, bots, 7, human.id, () => {
      const spot = bots.coverOf(t.id)
      if (!spot || t.stance !== 'crouch') return
      if (Math.hypot(t.x - spot.pos[0], t.z - spot.pos[2]) > 1.1) return
      const eye: Vec3 = [human.x, human.y + STANCE_DIMS.stand.eye, human.z]
      if (!engine.physics.hasLineOfSight(eye, [t.x, t.y + 0.72, t.z])) hidden = true
    })
    expect(hidden).toBe(true)
    engine.free()
  })

  test('only so many bots may shoot one human at once (more on higher difficulty)', () => {
    for (const scale of [0.84, 1.24]) {
      const engine = new MatchEngine({ mapId: 'apex-arena', mode: 'tdm', storyMode: true, seed: 8 })
      const human = engine.addPlayer({ id: 'h', name: 'H', team: 'cyan', isBot: false, maxHp: 50000 })
      put(engine, human.id, [0, 1.6, 0])
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2
        const b = engine.addPlayer({ id: `b${i}`, name: `B${i}`, team: 'magenta', isBot: true, archetype: 'entry', noAutoRespawn: true })
        put(engine, b.id, [Math.cos(a) * 12, 0, Math.sin(a) * 12])
      }
      const bots = new BotDirector(engine, { skillScale: scale })
      let maxEngaged = 0
      run(engine, bots, 3, human.id, () => {
        maxEngaged = Math.max(maxEngaged, bots.engagedOn(human.id))
      })
      expect(maxEngaged).toBeLessThanOrEqual(bots.getSkill().focusCap)
      expect(maxEngaged).toBeGreaterThan(0)
      engine.free()
    }
  })

  test('new roles survive the multiplayer wire format', () => {
    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', seed: 9 })
    engine.addPlayer({ id: 'm', name: 'medic', team: 'cyan', isBot: true, archetype: 'medic' })
    engine.addPlayer({ id: 'r', name: 'rusher', team: 'magenta', isBot: true, archetype: 'rusher' })
    engine.addPlayer({ id: 's', name: 'sniper', team: 'magenta', isBot: true, archetype: 'mirror_sniper' })
    const snap = unpackKeyframe(packKeyframe(engine.snapshot()))
    expect(snap.players.find((p) => p.id === 'm')?.archetype).toBe('medic')
    expect(snap.players.find((p) => p.id === 'r')?.archetype).toBe('rusher')
    expect(snap.players.find((p) => p.id === 's')?.archetype).toBe('mirror_sniper')
    engine.free()
  })
})

describe('Campaign arenas', () => {
  test('campaign arenas stay out of the multiplayer map list', () => {
    for (const id of CAMPAIGN_ARENAS) expect(isMultiplayerMap(id)).toBe(false)
    expect(isMultiplayerMap('cyber-maze')).toBe(true)
  })

  test('every nav graph is connected and every ramp and jump pad works with real physics', () => {
    for (const id of CAMPAIGN_ARENAS) {
      const map = ARENA_MAPS[id]
      // Connected (undirected).
      const adj = map.navNodes.map(() => [] as number[])
      for (const n of map.navNodes) for (const nb of n.neighbors) {
        adj[n.id].push(nb)
        adj[nb].push(n.id)
      }
      const seen = new Set<number>([0])
      const stack = [0]
      while (stack.length) for (const nb of adj[stack.pop()!]) if (!seen.has(nb)) seen.add(nb), stack.push(nb)
      expect(seen.size).toBe(map.navNodes.length)
      expect(map.coverSpots!.length).toBeGreaterThan(100)

      // Walk every link between levels.
      const engine = new MatchEngine({ mapId: id, mode: 'tdm', storyMode: true, seed: 1 })
      const w = engine.addPlayer({ id: 'w', name: 'W', team: 'cyan', isBot: true, archetype: 'anchor' })
      const inputs = new Map<string, PlayerInput>()
      for (const n of map.navNodes) {
        for (const nb of n.neighbors) {
          const B = map.navNodes[nb].pos
          if (Math.abs(B[1] - n.pos[1]) < 0.5) continue
          put(engine, w.id, n.pos)
          w.vx = w.vy = w.vz = 0
          let ok = false
          for (let t = 0; t < 8 / DT && !ok; t++) {
            const inp = createIdleInput()
            inp.yaw = Math.atan2(-(B[0] - w.x), -(B[2] - w.z))
            inp.forward = 1
            inputs.set(w.id, inp)
            engine.step(inputs)
            ok = Math.hypot(B[0] - w.x, B[2] - w.z) < 1.3 && Math.abs(w.y - B[1]) < 1
          }
          if (!ok) throw new Error(`${id}: cannot walk ${n.id} (${n.pos.join(',')}) -> ${nb} (${B.join(',')})`)
        }
      }
      engine.free()
    }
  })
})
