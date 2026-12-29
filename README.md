# Lasertag Simulator

Laser tag arena. Bounce your shots. Play at [neon-pulse.freebuff.site](https://neon-pulse.freebuff.site) (the template folder, worker name, D1 database and storage keys keep the `neon-pulse` id so saves carry over).

A 3D first-person arcade laser tag game built with **Three.js**, **Rapier3D (`@dimforge/rapier3d-simd-compat`)**, **Cloudflare Workers + D1**, and **Freebuff Sites Realtime**.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/01-lobby.jpg" alt="Live lobby over the Cyber Maze arena" width="480"><br><sub><b>Live lobby</b> — enter the live lobby, or create or join a private room.</sub></td>
    <td width="50%"><img src="docs/screenshots/02-cyber-maze-action.jpg" alt="Cyber Maze team deathmatch in progress" width="480"><br><sub><b>Cyber Maze TDM</b> — 5v5 team deathmatch with the Pulse Carbine, abilities and 200 HP.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/03-skyline-deck-koth.jpg" alt="Skyline Deck King of the Hill" width="480"><br><sub><b>Skyline Deck KOTH</b> — King of the Hill on the open rooftop arena. A bot charges a sniper shot.</sub></td>
    <td><img src="docs/screenshots/04-reflex-sight.jpg" alt="Holographic reflex sight on the Pulse Carbine" width="480"><br><sub><b>Reflex sight</b> — clear holographic sight, with a friendly ally on the right.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/05-sniper-scope.jpg" alt="Rail Lance 3.6x sniper scope" width="480"><br><sub><b>Rail Lance scope</b> — 3.6× scope that pierces barriers and bounces off mirrors.</sub></td>
    <td><img src="docs/screenshots/06-armory.jpg" alt="Armory screen with blaster loadout slots" width="480"><br><sub><b>Armory</b> — pick three blaster slots and unlock the rest with XP.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/07-round-end-vote.jpg" alt="Round end scoreboard and map vote" width="480"><br><sub><b>Round end</b> — scoreboard, XP and Elo change, and the vote for the next map and mode.</sub></td>
    <td><img src="docs/screenshots/08-campaign-mission-select.jpg" alt="Story campaign mission select" width="480"><br><sub><b>Story campaign</b> — Operation: Prism Eclipse, six missions, three difficulties.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/09-campaign-mission-action.jpg" alt="Campaign mission with allied fireteam" width="480"><br><sub><b>Campaign mission</b> — allied fireteam, mission objectives, radio callouts and checkpoints.</sub></td>
    <td></td>
  </tr>
</table>

## Features

- **4 Expanded Multi-Level Arenas**: Cyber Maze (`105×94m`, twin Sniper Watchtowers, crouch conduit gates & angled Mirror Ricochet Walls), Prism Vault (`88×116m`, symmetrical CTF twin forts, sniper catwalks & underground service tunnel), Skyline Deck (`105×99m`, open twilight-cyber rooftop course with perimeter sniper posts & glass cover), and Reactor Core (`88×88m`, multi-ring reactor with cardinal sniper perches & calm rotating cover shields).
- **4 Multiplayer Modes**: Team Deathmatch (5v5), Capture the Flag, King of the Hill, and Domination Zones (A / B / C), in one live public lobby or a private room, with an end-of-round map and mode vote that the room's host settles for everyone.
- **Story Campaign (Operation: Prism Eclipse)**: 6 missions, each on its own hand-built arena — Dockside Warehouse (office mezzanine, catwalks, container stacks, loading bay), Mirror Arcade (game rooms, cabinet lanes, mirrors on every corner), Rooftop Run (six roofs at different heights over a skyline, plank bridges, alleys), Reactor Depths (core ring with moving shields, sweeping floor lasers you jump or crouch under), Stadium Lanes (three lanes, terraced stands, a commentator booth) and the Apex Arena (the final boss). Objectives beyond "tag N": capture points that stall while contested, an escort payload that only moves while you walk with it, survive stages whose defended objective fails the mission if raiders hold its ring, and phased bosses (some phases lock the boss behind a shield until its Medic guards fall). Allied fireteam, radio comms, checkpoints and star ratings, on Normal, Heroic (5 lives) or Legendary (3 lives). Difficulty changes enemy reaction, accuracy, damage, how many may focus you, sniper charge time, your health regen and (Legendary) wave size; enemy health changes only a little.
- **8 Distinct Laser Blasters + Clear Optics**: Pulse Carbine, Prism Scatter, Rail Lance (3.6× scoped shield-piercing double-mirror bounce), Helios DMR (2.2× scoped marksman rifle), Arc SMG, Ricochet Disk-Beam (3-bounce plasma disks), Nova Burst (EMP slow), and Hyperion Beam Cannon (arena Weapon Rack heavy power lance), paired with an unobstructed **Holographic Reflex Sight** on all non-sniper blasters and precision scopes on sniper rifles.
- **Health, Stances & Damage Feedback**: every player has 200 HP and no armor; health regenerates quickly after 2.5 s out of combat. Stand / Crouch (`C` / `Ctrl`) / Prone (`Z` / `X`) resize the Rapier3D capsule with headroom checks. A tag disables you for 3 s, then you respawn with a 3.5 s spawn shield. Directional hit arcs, a low-health pulse, floating damage numbers and an Eliminated countdown. Med-cells and Titan Shield pickups refill health.
- **4 Active Abilities, any two on `Q` and `E`**: Tactical Dash, Med-Stim Surge (+85 HP), Pulse Radar and Aegis Barrier. Defaults: Dash on `Q`, Med-Stim on `E`.
- **People, not robots**: every player is a procedurally built person — varied builds, skin tones, hair and headgear, a laser tag vest with team-coloured sensors — on an 18-bone skeleton with IK feet and arms: idle, run, strafe, crouch, prone, aim, a hit flinch and a tagged-out reaction (the vest strobes and they raise the blaster overhead). One skinned body plus one glow mesh per player, geometry cached per look and level of detail, about six draw calls a player. Your first-person view shows gloved hands on the blaster.
- **8 Bot Roles that fight differently**: Scout (fast, fragile, flanks out of your sight), Heavy (armored, slow, long bursts; its near misses stall your regen), Sniper (holds a perch; every shot charges a laser that thickens and turns white before it fires), Medic (tethers to hurt allies and recharges them — tag it first), Rusher (closes in and dashes, scatter gun), Trooper (takes cover, stays down, peeks and fires), Tactician (radar-pings you for the squad) and Captain (calls the squad's focus target). Bots share sightings, cap how many shoot one human at once, react with a human delay and aim with error, never a snap. Bots are always labelled AI and never counted as online players.
- **Leaderboards on the home screen**: one board per mode (best round points), per map (best round points), per campaign mission (best mission score, with clear time) and career XP. Only real players' bests from D1: the Worker re-scores each run from its stats, bounds every stat, rate limits submissions and keeps each player's best.
- **Accounts and progress that saves**: inside Freebuff Community the game plays as the player's Freebuff account (the `fb-game-v1` bridge token is verified by the Worker; the player is `fb:<sub>` and shows by their Freebuff handle). Signed out, or opened directly on the site, it plays as this browser's guest, whose session token is kept so a returning guest gets the same identity back. XP, rank, unlocks, campaign records, loadout and settings live in this browser and in the Worker's D1 `profiles` table for that identity; the copies merge without losing progress. The first time a guest plays signed in, their progress and best scores move to the account (`POST /api/account/claim-guest`, once per guest).
- **Freebuff Community Bridge (`fb-game-v1`) & Realtime Multiplayer**: Auto-account identity, Bearer-token Worker API, URL param syncing & one-click friend invite links, and a host-authoritative relay with seamless host migration.

## Commands

```bash
bun install
bun run dev          # Vite frontend dev server
bun run dev:full     # Two-process local Wrangler (Realtime helper + Worker); PORT=<n> picks the app port
bun run typecheck    # Client + Worker strict TypeScript check
bun test             # Headless physics, ricochet, modes, bot roles, campaign arenas & missions, Worker/relay tests
bun run bench        # 60s 10-player Rapier3D + bot tick benchmark (<4ms/step)
bun run sim          # Plays every mission with a headless pilot; completion rate, clear time and tag-outs per difficulty
                     #   bun run sim -- --runs 10 --skill casual --mission m3-two-mirrors --difficulty heroic
bun run build        # Production client + Worker bundle
```

`GET /api/admin/metrics` answers only when the `ADMIN_METRICS_SECRET` secret is set and the request's `x-metrics-secret` header matches it; otherwise it returns 401.

## Remixing the campaign

- **Arenas** live in `src/game/campaignMaps.ts`. Each is built with `ArenaBuilder` from boxes, walls, ramps, mirrors and jump pads, plus named `mark()` landmarks that missions refer to and `perch()` spots for snipers. You never place nav nodes or cover by hand: `navgen.ts` samples nodes on every walkable surface, links what a capsule can walk, adds ramp and jump-pad links, and finds cover beside waist-high blocks and at the corners of tall ones. `tests/ai-and-arenas.test.ts` walks every ramp and jump pad with real physics, so a broken ramp fails the tests.
- **Missions** live in `src/game/story.ts`. A stage is one of `reach`, `clear`, `hold`, `capture` (points), `escort` (route), `survive` (seconds, waves, objective integrity), `boss` (phases with spawns, shield surges, hazards, relocation and `guarded` shield gates) or `extract`. Enemies are role shorthands (`trooper('A1', 'mark')`) that hold their spawn unless `push: true`. Keep mission ids, numbers and par times stable: saves and the mission boards key on them, and `boards.ts` mirrors them (a test keeps the two in step).
- **Difficulty** is `CAMPAIGN_DIFFICULTIES` in `story.ts` plus `skillFromScale` in `bots.ts`; `missionThreatMul` ramps enemy damage from mission 1 to 6. After changing any of it, run `bun run sim` and compare.
- **Dev builds** expose `window.__neon` (start a mission, freeze bots, set the camera) for headless screenshots; production builds strip it.

## Contributing

Contributions are welcome: bug reports, doc fixes, new arenas, missions, blasters and bot roles. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks to run and pull request tips.

## License

MIT. See [LICENSE](LICENSE).
