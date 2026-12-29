import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

function clean(dir) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (name.startsWith('.') || name.endsWith('.map')) {
      rmSync(full, { recursive: true, force: true })
      continue
    }
    if (statSync(full).isDirectory()) clean(full)
  }
}

clean(new URL('../dist/client', import.meta.url).pathname)
