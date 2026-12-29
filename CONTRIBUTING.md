# Contributing to Lasertag Simulator

Thanks for your interest. This page is the short version.

## Ways to help

- **Report a bug.** Open an issue with the steps to reproduce, what you expected, and what happened. Add your browser and the arena or mode you played.
- **Fix a small problem.** Typo fixes, docs and small bug fixes can go straight to a pull request.
- **Build something.** New arenas, missions, blasters or bot roles are welcome. For larger changes, open an issue first so we can agree on the design. The "Remixing the campaign" section in the [README](README.md) lists the files you need.

## Setup

You need Git, Bun and Node.js.

```bash
git clone https://github.com/Pixell0/lasertag-simulator.git
cd lasertag-simulator
bun install
bun run dev
```

For the full local stack (Worker, realtime helper and local database), run `bun run dev:full`. See the README for all commands.

## Checks before you open a pull request

```bash
bun run typecheck
bun test
bun run build
```

If you change arenas, missions, difficulty or bots, also run `bun run sim` and compare the results with the numbers before your change.

## Pull request tips

- Keep one topic per pull request, and keep it small.
- Say what changed and why. Link the issue if one exists.
- Add or update a test when you change game logic (physics, ricochet, modes, bots, Worker code).
- Match the TypeScript style of the files around your change. Do not add a new dependency without a good reason.
- Do not commit secrets or local tool files. `.freebuff/`, `.cloud-attachments/`, `.wrangler/` and `node_modules/` are ignored by Git.

## License

By contributing, you agree that your contributions are licensed under the MIT License. See [LICENSE](LICENSE).
