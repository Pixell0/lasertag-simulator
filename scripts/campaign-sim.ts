// Headless campaign difficulty sim (`bun run sim`).
// Plays every story mission with the PlayerPilot in the human slot and reports, per
// mission and difficulty: completion rate, median clear time, tag-outs and timeouts.
//
//   bun run sim                                  all missions, 3 difficulties, 6 runs each
//   bun run sim -- --runs 10 --skill casual      more runs, a weaker pilot
//   bun run sim -- --mission m1-pillar-of-neon   one mission
//   bun run sim -- --json out.json               also write the raw results

import { BotDirector } from '../src/game/bots'
import { MatchEngine } from '../src/game/engine'
import { initPhysics } from '../src/game/physics'
import { createRng } from '../src/game/engine'
import { PILOT_SKILLS, PlayerPilot } from '../src/game/pilot'
import { CAMPAIGN_DIFFICULTIES, STORY_MISSIONS, type StoryMissionDef } from '../src/game/story'
import { StoryDirector } from '../src/game/storyDirector'
import type { CampaignDifficulty, PlayerInput } from '../src/game/types'
import { DEFAULT_LOADOUTS } from '../src/game/weapons'

await initPhysics()

const args = process.argv.slice(2)
const arg = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const runs = Number(arg('runs') ?? 6)
const skillName = (arg('skill') ?? 'average') as keyof typeof PILOT_SKILLS
const skill = PILOT_SKILLS[skillName] ?? PILOT_SKILLS.average
const onlyMission = arg('mission')
const onlyDiff = arg('difficulty') as CampaignDifficulty | undefined
const jsonOut = arg('json')
const capSec = Number(arg('cap') ?? 900)

export interface SimRun {
  missionId: string
  difficulty: CampaignDifficulty
  seed: number
  outcome: 'victory' | 'defeat' | 'timeout'
  elapsedSec: number
  deaths: number
  kills: number
  stageReached: number
  stages: number
  stuckStage?: string
}

function runOnce(mission: StoryMissionDef, difficulty: CampaignDifficulty, seed: number): SimRun {
  const diff = CAMPAIGN_DIFFICULTIES[difficulty]
  const engine = new MatchEngine({ mapId: mission.mapId, mode: 'tdm', storyMode: true, botDamageScale: diff.botDamageScale, seed })
  const lp = engine.addPlayer({
    id: 'pilot',
    name: 'Pilot',
    team: 'cyan',
    isBot: false,
    loadoutWeapons: [DEFAULT_LOADOUTS[0].weapon, DEFAULT_LOADOUTS[1].weapon, DEFAULT_LOADOUTS[2].weapon],
    abilityQ: 'phase-dash',
    abilityE: 'med-stim',
  })
  const bots = new BotDirector(engine, { skillScale: diff.botSkillScale })
  const director = new StoryDirector(engine, bots, mission, difficulty, lp.id)
  const pilot = new PlayerPilot(engine, lp.id, skill, createRng(seed * 7 + 3))
  const inputs = new Map<string, PlayerInput>()
  const maxTicks = Math.round(capSec * 60)
  let t = 0
  for (; t < maxTicks && director.missionOutcome === 'playing'; t++) {
    inputs.clear()
    bots.computeInputs(inputs)
    inputs.set(lp.id, pilot.computeInput())
    engine.step(inputs)
    director.step()
    engine.drainEvents()
  }
  const hud = engine.storyHud
  const outcome = director.missionOutcome === 'playing' ? 'timeout' : director.missionOutcome
  const res: SimRun = {
    missionId: mission.id,
    difficulty,
    seed,
    outcome,
    elapsedSec: Math.round(t / 60),
    deaths: lp.stats.tagged,
    kills: lp.stats.tags,
    stageReached: director.currentStageIndex,
    stages: mission.stages.length,
    stuckStage: outcome === 'victory' ? undefined : director.currentStage.id,
  }
  engine.free()
  return res
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

const all: SimRun[] = []
const diffs: CampaignDifficulty[] = onlyDiff ? [onlyDiff] : ['normal', 'heroic', 'legendary']
const missions = STORY_MISSIONS.filter((m) => !onlyMission || m.id === onlyMission)
console.log(`Campaign sim · pilot=${skill.label} · ${runs} runs per cell · cap ${capSec}s`)
console.log('mission'.padEnd(26) + diffs.map((d) => d.padEnd(34)).join(''))
for (const m of missions) {
  let line = `${String(m.number).padStart(2, '0')} ${m.title}`.slice(0, 25).padEnd(26)
  for (const d of diffs) {
    const cell: SimRun[] = []
    for (let i = 0; i < runs; i++) {
      const r = runOnce(m, d, 1000 + i * 97 + m.number * 13)
      cell.push(r)
      all.push(r)
    }
    const wins = cell.filter((r) => r.outcome === 'victory')
    const timeouts = cell.filter((r) => r.outcome === 'timeout').length
    const rate = Math.round((wins.length / cell.length) * 100)
    const t = wins.length ? fmt(median(wins.map((r) => r.elapsedSec))) : '--'
    const deaths = median(cell.map((r) => r.deaths))
    line += `${String(rate).padStart(3)}% ${t.padStart(5)} par ${fmt(m.parTimeSec)} d${deaths}${timeouts ? ` to${timeouts}` : ''}`.padEnd(34)
  }
  console.log(line)
}
const stuck = all.filter((r) => r.outcome !== 'victory')
if (stuck.length) {
  const byStage = new Map<string, number>()
  for (const r of stuck) byStage.set(`${r.stuckStage} (${r.outcome})`, (byStage.get(`${r.stuckStage} (${r.outcome})`) ?? 0) + 1)
  console.log('\nWhere failed runs ended:')
  for (const [k, v] of [...byStage].sort((a, b) => b[1] - a[1])) console.log(`  ${v}× ${k}`)
}
if (jsonOut) {
  await Bun.write(jsonOut, JSON.stringify({ skill: skill.label, runs, results: all }, null, 2))
  console.log(`\nWrote ${jsonOut}`)
}
