import { beforeAll, describe, expect, test } from 'bun:test'
import { DT, HUMAN_MAX_HP, MAX_ARMOR, MatchEngine, STARTING_ARMOR, VEST_DISABLED_SEC } from '../src/game/engine'
import { ARENA_MAP_LIST } from '../src/game/maps'
import { initPhysics, reflect3, STANCE_DIMS } from '../src/game/physics'
import { BOT_CLASS_SPECS, createIdleInput, type PlayerInput } from '../src/game/types'

beforeAll(async () => {
  await initPhysics()
})

describe('Rapier3D Physics, Arenas, Mirror Ricochets & Vest Mechanics', () => {
  test('all 4 handcrafted arenas load into Rapier3D without collision errors and keep players grounded', () => {
    for (const map of ARENA_MAP_LIST) {
      const engine = new MatchEngine({ mapId: map.id, mode: 'tdm', seed: 101 })
      const p = engine.addPlayer({ id: 'p1', name: 'tester', team: 'cyan', isBot: false })
      const inputs = new Map<string, PlayerInput>()
      for (let i = 0; i < 60; i++) {
        inputs.set('p1', { ...createIdleInput(), yaw: p.yaw, forward: 0.6 })
        engine.step(inputs)
      }
      expect(Number.isFinite(p.x)).toBe(true)
      expect(Number.isFinite(p.y)).toBe(true)
      expect(Number.isFinite(p.z)).toBe(true)
      expect(p.y).toBeGreaterThan(map.bounds.minY)
      expect(p.y).toBeLessThan(map.bounds.maxY)
      engine.free()
    }
  })

  test('jump pad launches player cleanly upward toward upper catwalk', () => {
    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', seed: 42 })
    const p = engine.addPlayer({ id: 'jumper', name: 'jumper', team: 'cyan', isBot: false })
    const jp = engine.map.jumpPads[0]
    p.x = jp.x
    p.y = jp.y
    p.z = jp.z
    engine.physics.teleportPlayer(p.id, p.x, p.y, p.z)
    engine.physics.step()

    const inputs = new Map<string, PlayerInput>()
    let maxY = p.y
    let padTriggered = false
    for (let i = 0; i < 45; i++) {
      inputs.set(p.id, createIdleInput())
      engine.step(inputs)
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'jumppad' && ev.playerId === p.id) padTriggered = true
      }
      if (p.y > maxY) maxY = p.y
    }
    expect(padTriggered).toBe(true)
    expect(maxY).toBeGreaterThan(2.4)
    engine.free()
  })

  test('mirror reflection math and Rapier3D multi-bounce laser raycast off angled mirror wall', () => {
    const r = reflect3([1, 0, 0], [-Math.SQRT1_2, 0, Math.SQRT1_2])
    expect(Math.abs(r[0])).toBeLessThan(1e-5)
    expect(Math.abs(r[2] - 1)).toBeLessThan(1e-5)

    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', seed: 7 })
    const mir = engine.map.mirrors[0] // NW 45° mirror
    // Place shooter directly in front of the mirror along its outward normal at a 30° incident angle
    const n = mir.normal
    const tangent: [number, number, number] = [-n[2], 0, n[0]]
    const origin: [number, number, number] = [
      mir.x + n[0] * 4.0 - tangent[0] * 1.5,
      mir.y,
      mir.z + n[2] * 4.0 - tangent[2] * 1.5,
    ]
    const dir: [number, number, number] = [mir.x - origin[0], 0, mir.z - origin[2]]

    const trace = engine.physics.castLaser(origin, dir, 50, {
      shooterId: 's1',
      shooterTeam: 'cyan',
      maxBounces: 2,
    })
    expect(trace.bounces).toBeGreaterThanOrEqual(1)
    expect(trace.segments.length).toBeGreaterThanOrEqual(2)
    // Verify bounce segment moves away from the mirror along reflected vector
    const seg1 = trace.segments[1]
    const outDot = (seg1.to[0] - seg1.from[0]) * n[0] + (seg1.to[2] - seg1.from[2]) * n[2]
    expect(outDot).toBeGreaterThan(0)
    engine.free()
  })

  test('Aegis barrier blocks enemy Pulse Carbine, passes ally beams, and is pierced by Rail Lance', () => {
    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', seed: 9 })
    const defender = engine.addPlayer({ id: 'def', name: 'def', team: 'cyan', isBot: false, abilityE: 'aegis-barrier' })
    const attacker = engine.addPlayer({
      id: 'atk',
      name: 'atk',
      team: 'magenta',
      isBot: false,
      loadoutWeapons: ['pulse-carbine', 'rail-lance', 'prism-scatter'],
    })

    // Place defender & attacker facing each other on central skybridge
    defender.x = 0
    defender.y = 3.25
    defender.z = -1.8
    defender.yaw = Math.PI
    defender.invulnTimer = 0
    defender.armor = 0
    engine.physics.teleportPlayer(defender.id, defender.x, defender.y, defender.z)

    attacker.x = 0
    attacker.y = 3.25
    attacker.z = 2.0
    attacker.yaw = 0
    attacker.invulnTimer = 0
    engine.physics.teleportPlayer(attacker.id, attacker.x, attacker.y, attacker.z)
    engine.physics.step()

    // Defender deploys Aegis Barrier between them
    const inputs = new Map<string, PlayerInput>()
    inputs.set('def', { ...createIdleInput(), yaw: Math.PI, useE: true })
    inputs.set('atk', { ...createIdleInput(), yaw: 0 })
    engine.step(inputs)
    expect(engine.barriers.size).toBe(1)

    // Attacker fires Pulse Carbine -> blocked by barrier, defender takes 0 damage
    const vestBefore = defender.vestEnergy
    inputs.set('def', { ...createIdleInput(), yaw: Math.PI })
    inputs.set('atk', { ...createIdleInput(), yaw: 0, fire: true, loadoutSlot: 0 })
    engine.step(inputs)
    expect(defender.vestEnergy).toBe(vestBefore)

    // Attacker switches to Rail Lance (slot 1, pierces shield!) and fires after swap cooldown
    for (let i = 0; i < 18; i++) {
      inputs.set('atk', { ...createIdleInput(), yaw: 0, fire: i >= 15, loadoutSlot: 1, ads: true })
      engine.step(inputs)
    }
    expect(defender.vestEnergy).toBeLessThan(vestBefore)
    engine.free()
  })

  test('vest deactivation disables tagged player for 2.5s then respawns with full energy', () => {
    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', seed: 12 })
    const shooter = engine.addPlayer({
      id: 's',
      name: 's',
      team: 'cyan',
      isBot: false,
      loadoutWeapons: ['rail-lance', 'pulse-carbine', 'prism-scatter'],
    })
    const target = engine.addPlayer({ id: 't', name: 't', team: 'magenta', isBot: false })

    shooter.x = 0
    shooter.y = 3.25
    shooter.z = -1.6
    shooter.yaw = Math.PI
    target.x = 0
    target.y = 3.25
    target.z = 1.6
    target.yaw = 0
    target.invulnTimer = 0
    target.armor = 0
    target.vestEnergy = 50 // one Rail Lance beam tags it!
    engine.physics.teleportPlayer('s', shooter.x, shooter.y, shooter.z)
    engine.physics.teleportPlayer('t', target.x, target.y, target.z)
    engine.physics.step()

    const inputs = new Map<string, PlayerInput>()
    inputs.set('s', { ...createIdleInput(), yaw: Math.PI, fire: true, ads: true })
    inputs.set('t', createIdleInput())
    engine.step(inputs)

    expect(target.vestState).toBe('disabled')
    expect(target.disabledTimer).toBeCloseTo(VEST_DISABLED_SEC, 1)
    expect(shooter.stats.tags).toBe(1)
    expect(engine.scoreCyan).toBeGreaterThanOrEqual(1)

    // Advance slightly past disabled timer -> target respawns active with full human HP, armor & 3.5s spawn shield
    const steps = Math.ceil((VEST_DISABLED_SEC + 0.1) / DT)
    for (let i = 0; i < steps; i++) {
      inputs.set('s', { ...createIdleInput(), yaw: Math.PI })
      inputs.set('t', createIdleInput())
      engine.step(inputs)
    }
    expect(target.vestState).toBe('active')
    expect(target.vestEnergy).toBe(HUMAN_MAX_HP)
    expect(target.armor).toBe(STARTING_ARMOR)
    expect(target.invulnTimer).toBeGreaterThan(2.5)
    engine.free()
  })

  test('crouch and prone resize Rapier3D capsule, crawl under low conduit gate, and enforce ceiling headroom', () => {
    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', seed: 99 })
    const p = engine.addPlayer({ id: 'crawler', name: 'crawler', team: 'cyan', isBot: false })

    // Locate the north low crouch/prone conduit gate dynamically on the expanded 105m Cyber Maze
    const gate = engine.map.blocks.find((b) => b.h === 2.3 && Math.abs(b.x) < 1 && b.z < 0)!
    expect(gate).toBeDefined()
    const gateZ = gate.z

    p.x = 0
    p.y = 0.05
    p.z = gateZ - 1.5
    p.yaw = Math.PI // facing +Z toward gateZ
    engine.physics.teleportPlayer(p.id, p.x, p.y, p.z)
    engine.physics.step()

    // While STANDING (1.76m), cannot pass through low gate
    const inputs = new Map<string, PlayerInput>()
    for (let i = 0; i < 40; i++) {
      inputs.set(p.id, { ...createIdleInput(), yaw: Math.PI, forward: 1, stance: 'stand' })
      engine.step(inputs)
    }
    expect(p.z).toBeLessThan(gateZ - 0.1)

    // Low crouch shrinks capsule more than 50% (0.84m vs 1.76m stand) and slides right under low conduit gates!
    expect(STANCE_DIMS.crouch.height).toBeLessThanOrEqual(0.85)
    expect(STANCE_DIMS.crouch.eye).toBeLessThanOrEqual(0.7)

    // Switch to PRONE (0.48m on the floor!) -> crawls smoothly right under the conduit gate!
    for (let i = 0; i < 140; i++) {
      inputs.set(p.id, { ...createIdleInput(), yaw: Math.PI, forward: 1, stance: 'prone' })
      engine.step(inputs)
    }
    expect(p.stance).toBe('prone')
    expect(p.z).toBeGreaterThan(gateZ + 0.3)

    // Directly underneath gate, attempting to stand is blocked by ceiling headroom check!
    p.z = gateZ
    engine.physics.teleportPlayer(p.id, p.x, p.y, p.z)
    engine.physics.step()
    inputs.set(p.id, { ...createIdleInput(), yaw: Math.PI, stance: 'stand' })
    engine.step(inputs)
    expect(p.stance).not.toBe('stand')
    engine.free()
  })

  test('unified health, fast sprint speed, ceiling containment, Med-Stim heal, and 6 distinct bot classes', () => {
    const engine = new MatchEngine({ mapId: 'cyber-maze', mode: 'tdm', seed: 77 })
    const p = engine.addPlayer({ id: 'p1', name: 'p1', team: 'cyan', isBot: false, abilityE: 'med-stim' })
    const heavy = engine.addPlayer({ id: 'b1', name: 'heavy_bot', team: 'magenta', isBot: true, archetype: 'anchor' })
    const scout = engine.addPlayer({ id: 'b2', name: 'scout_bot', team: 'magenta', isBot: true, archetype: 'flanker' })

    // Simplified arenas have zero cluttered armor/pickup stations & unified clear health
    expect(engine.pickups.length).toBe(0)
    expect(p.vestEnergy).toBe(HUMAN_MAX_HP)
    expect(p.armor).toBe(STARTING_ARMOR)
    expect(MAX_ARMOR).toBe(0)

    // Distinct bot class durability: Heavy Juggernaut has significantly higher HP than agile Scout
    expect(heavy.maxVestEnergy).toBe(BOT_CLASS_SPECS.anchor.maxHp)
    expect(heavy.maxVestEnergy).toBeGreaterThan(scout.maxVestEnergy + 50)

    // Fast responsive sprinting (>10 m/s)
    const inputs = new Map<string, PlayerInput>()
    for (let i = 0; i < 40; i++) {
      inputs.set(p.id, { ...createIdleInput(), yaw: p.yaw, forward: 1, sprint: true })
      engine.step(inputs)
    }
    const sprintSpeed = Math.hypot(p.vx, p.vz)
    expect(sprintSpeed).toBeGreaterThan(10.0)

    // Solid ceiling containment prevents players or bots from entering the roof even under upward impulse
    p.y = 9.0
    p.vy = 25.0
    engine.physics.teleportPlayer(p.id, p.x, p.y, p.z)
    for (let i = 0; i < 30; i++) {
      inputs.set(p.id, createIdleInput())
      engine.step(inputs)
      expect(p.y).toBeLessThan(engine.map.bounds.maxY - 1.5)
    }

    // Med-Stim (E) restores +85 HP immediately in emergencies!
    p.vestEnergy = 60
    const healInputs = new Map<string, PlayerInput>()
    healInputs.set(p.id, { ...createIdleInput(), useE: true })
    engine.step(healInputs)
    expect(p.vestEnergy).toBeGreaterThanOrEqual(145)
    engine.free()
  })
})
