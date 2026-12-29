const result = await Bun.build({
  entrypoints: ['./src/worker/index.ts'],
  outdir: './dist/worker',
  target: 'browser',
  format: 'esm',
  minify: true,
})

if (!result.success) {
  console.error('Worker build failed:', result.logs)
  process.exit(1)
}

export {}
