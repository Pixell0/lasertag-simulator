// Local two-worker preview (Freebuff Realtime helper + Lasertag Simulator Worker) with deterministic teardown.
import { spawn } from 'node:child_process'

const appPort = process.env.PORT || '8787'
const helper = spawn(
  'npx',
  ['wrangler', 'dev', '--local', '-c', 'freebuff-realtime/wrangler.jsonc', '--port', '0', '--inspector-port', '0'],
  { stdio: ['ignore', 'pipe', 'pipe'] },
)

let app
let stopping = false
const stop = () => {
  if (stopping) return
  stopping = true
  helper.kill('SIGTERM')
  app?.kill('SIGTERM')
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
helper.on('exit', (code) => {
  if (!stopping) {
    process.exitCode = code || 1
    stop()
  }
})

try {
  await new Promise((resolve, reject) => {
    let out = ''
    const timer = setTimeout(() => reject(new Error('Realtime helper timed out starting.')), 30_000)
    helper.stdout.on('data', (chunk) => {
      process.stdout.write(chunk)
      out = (out + String(chunk)).slice(-4000)
      if (/Ready on https?:\/\//.test(out)) {
        clearTimeout(timer)
        resolve()
      }
    })
    helper.stderr.on('data', (chunk) => process.stderr.write(chunk))
    helper.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    helper.once('exit', () => {
      clearTimeout(timer)
      reject(new Error('Realtime helper exited before ready.'))
    })
  })

  app = spawn(
    'npx',
    ['wrangler', 'dev', '--local', '-c', 'wrangler.jsonc', '--port', appPort, '--inspector-port', '0'],
    { stdio: 'inherit' },
  )
  app.on('exit', (code) => {
    if (!stopping) {
      process.exitCode = code || 0
      stop()
    }
  })
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err))
  process.exitCode = 1
  stop()
}
