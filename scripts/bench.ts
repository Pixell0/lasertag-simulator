// Headless 60-second 10-player Rapier3D physics + tactical bot benchmark (`bun run bench`).
// Target budget: < 4.0 ms per physics/sim step so 60 FPS (16.7 ms frame) stays smooth even on mobile.

import { BotDirector, fillMatchWithBots } from '../src/game/bots'
import { MatchEngine } from '../src/game/engine'
import { initPhysics } from '../src/game/physics'
import type { PlayerInput } from '../src/game/types'

await initPhysics()

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

function runBench(mapId: 'cyber-maze' | 'reactor-core', mode: 'tdm' | 'dom', seconds: number) {
  const tBuild = performance.now()
  const engine = new MatchEngine({ mapId, mode, scoreLimit: 500, timeLimitSec: seconds + 10, seed: 2026 })
  fillMatchWithBots(engine, { targetPerTeam: 5 })
  const bots = new BotDirector(engine, { skillScale: 1.0 })
  const buildMs = performance.now() - tBuild

  const inputs = new Map<string, PlayerInput>()
  const stepTimes: number[] = []
  let tags = 0
  let bankshots = 0

  const totalTicks = seconds * 60
  for (let i = 0; i < totalTicks; i++) {
    const t0 = performance.now()
    inputs.clear()
    bots.computeInputs(inputs)
    engine.step(inputs)
    for (const ev of engine.drainEvents()) {
      if (ev.type === 'tag') {
        tags++
        if (ev.item.isBankshot) bankshots++
      }
    }
    stepTimes.push(performance.now() - t0)
  }

  engine.free()
  const sorted = [...stepTimes].sort((a, b) => a - b)
  const avg = stepTimes.reduce((a, b) => a + b, 0) / stepTimes.length
  const med = percentile(sorted, 0.5)
  const p95 = percentile(sorted, 0.95)
  const p99 = percentile(sorted, 0.99)
  const worst = sorted[sorted.length - 1]
  console.log(
    `[${mapId} · ${mode.toUpperCase()} · ${seconds}s · 10 players] build ${buildMs.toFixed(1)} ms | step avg ${avg.toFixed(2)} ms, median ${med.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, p99 ${p99.toFixed(2)} ms, worst ${worst.toFixed(2)} ms | tags=${tags}, bankshots=${bankshots}`,
  )
  return { avg, med, p95 }
}

const mainBench = runBench('cyber-maze', 'tdm', 60)
const cqbBench = runBench('reactor-core', 'dom', 20)

if (mainBench.p95 > 4.0 || cqbBench.p95 > 4.0) {
  console.error(`Performance budget exceeded: p95 must stay < 4.0 ms/step!`)
  process.exit(1)
}
console.log('Bench passed: 60s 10-player Rapier3D + bot ticks stayed well under 4.0 ms/step.')
