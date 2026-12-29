import { beforeAll, describe, expect, test } from 'bun:test'
import { BotDirector, fillMatchWithBots } from '../src/game/bots'
import { MatchEngine } from '../src/game/engine'
import { initPhysics } from '../src/game/physics'
import { createIdleInput, type GameMode, type MapId, type PlayerInput } from '../src/game/types'

beforeAll(async () => {
  await initPhysics()
})

function simulateBotMatch(mapId: MapId, mode: GameMode, seconds: number, seed: number) {
  const engine = new MatchEngine({ mapId, mode, scoreLimit: 200, timeLimitSec: seconds + 10, seed })
  fillMatchWithBots(engine, { targetPerTeam: 5 })
  const bots = new BotDirector(engine, { skillScale: 1.0 })
  const inputs = new Map<string, PlayerInput>()

  let maxYReached = 0
  let jumpPadTriggers = 0
  let totalTags = 0
  let totalBankshots = 0

  const ticks = seconds * 60
  for (let t = 0; t < ticks; t++) {
    inputs.clear()
    bots.computeInputs(inputs)
    engine.step(inputs)
    for (const ev of engine.drainEvents()) {
      if (ev.type === 'jumppad') jumpPadTriggers++
      if (ev.type === 'tag') {
        totalTags++
        if (ev.item.isBankshot) totalBankshots++
      }
    }
    for (const p of engine.players.values()) {
      if (p.y > maxYReached) maxYReached = p.y
    }
  }

  const players = [...engine.players.values()]
  const totalShots = players.reduce((a, p) => a + p.stats.shotsFired, 0)
  const totalHits = players.reduce((a, p) => a + p.stats.shotsHit, 0)
  const totalObj = players.reduce((a, p) => a + p.stats.objectiveScore, 0)
  const accuracy = totalShots > 0 ? totalHits / totalShots : 0
  const maxStuck = Math.max(...players.map((p) => p.stats.stuckRecoveries))

  const summary = {
    scoreCyan: Math.floor(engine.scoreCyan),
    scoreMagenta: Math.floor(engine.scoreMagenta),
    totalTags,
    totalBankshots,
    totalShots,
    accuracy,
    totalObj,
    maxYReached,
    jumpPadTriggers,
    maxStuck,
    cyanTags: players.filter((p) => p.team === 'cyan').reduce((a, p) => a + p.stats.tags, 0),
    magentaTags: players.filter((p) => p.team === 'magenta').reduce((a, p) => a + p.stats.tags, 0),
  }

  engine.free()
  return summary
}

describe('Headless 5v5 Smart Bot Simulations Across Arenas & Modes', () => {
  test('Cyber Maze TDM: 5v5 bots navigate verticality, engage cleanly, score tags with human-like accuracy', () => {
    const s = simulateBotMatch('cyber-maze', 'tdm', 60, 1337)
    expect(s.totalTags).toBeGreaterThanOrEqual(5)
    expect(s.cyanTags).toBeGreaterThan(0)
    expect(s.magentaTags).toBeGreaterThan(0)
    // Bots climb ramps or use jump pads onto the y=3.2 bridge or y=5.6 sniper towers!
    expect(s.maxYReached).toBeGreaterThan(2.5)
    // Human-like accuracy (not 0% blind and not 99% aimbot!)
    expect(s.accuracy).toBeGreaterThan(0.08)
    expect(s.accuracy).toBeLessThan(0.88)
  })

  test('Skyline Deck KOTH: 5v5 bots contest rotating neon hill and score objective points', () => {
    const s = simulateBotMatch('skyline-deck', 'koth', 40, 2026)
    expect(s.scoreCyan + s.scoreMagenta).toBeGreaterThan(5)
    expect(s.totalObj).toBeGreaterThan(25)
    expect(s.maxYReached).toBeGreaterThan(2.5)
  })

  test('Reactor Core Domination: 5v5 bots navigate rotating shields and capture Zones A/B/C', () => {
    const s = simulateBotMatch('reactor-core', 'dom', 40, 4040)
    expect(s.totalObj).toBeGreaterThan(30)
    expect(s.totalTags).toBeGreaterThanOrEqual(4)
  })

  test('Prism Vault CTF: 5v5 bots push fortresses, fight over flags, and earn objective points', () => {
    const s = simulateBotMatch('prism-vault', 'ctf', 60, 8888)
    expect(s.totalTags).toBeGreaterThanOrEqual(3)
    expect(s.totalObj).toBeGreaterThan(0)
  })

  test('bot aim locks onto stationary targets well but tracking degrades when human actively dodges', () => {
    const runDuel = (dodging: boolean) => {
      const engine = new MatchEngine({ mapId: 'skyline-deck', mode: 'tdm', scoreLimit: 200, timeLimitSec: 60, seed: 515 })
      const human = engine.addPlayer({ id: 'human', name: 'pilot', team: 'cyan', isBot: false })
      const bot = engine.addPlayer({
        id: 'bot-1',
        name: 'troy_pulse',
        team: 'magenta',
        isBot: true,
        archetype: 'entry',
        loadoutWeapons: ['pulse-carbine', 'pulse-carbine', 'pulse-carbine'],
      })
      human.x = 0
      human.y = 0.05
      human.z = -14
      human.yaw = Math.PI
      human.invulnTimer = 0
      human.maxVestEnergy = 2000
      human.vestEnergy = 2000

      bot.x = 0
      bot.y = 0.05
      bot.z = 8
      bot.yaw = 0
      bot.invulnTimer = 0
      engine.physics.teleportPlayer(human.id, human.x, human.y, human.z)
      engine.physics.teleportPlayer(bot.id, bot.x, bot.y, bot.z)
      engine.physics.step()

      const bots = new BotDirector(engine, { skillScale: 1.0 })
      const inputs = new Map<string, PlayerInput>()
      for (let t = 0; t < 300; t++) {
        inputs.clear()
        bots.computeInputs(inputs)
        const strafeDir = Math.floor(t / 35) % 2 === 0 ? 1 : -1
        inputs.set(
          human.id,
          dodging
            ? { ...createIdleInput(), yaw: Math.PI, strafe: strafeDir, sprint: true, jump: t % 55 === 10 }
            : { ...createIdleInput(), yaw: Math.PI },
        )
        engine.step(inputs)
      }
      const damageTaken = 2000 - human.vestEnergy
      const acc = bot.stats.shotsFired > 0 ? bot.stats.shotsHit / bot.stats.shotsFired : 0
      engine.free()
      return { damageTaken, acc, shots: bot.stats.shotsFired }
    }

    const still = runDuel(false)
    const dodging = runDuel(true)
    expect(still.shots).toBeGreaterThan(5)
    expect(still.damageTaken).toBeGreaterThan(dodging.damageTaken)
    expect(still.acc).toBeGreaterThan(dodging.acc)
  })
})
