#!/usr/bin/env node
// Copies shared/ into each plugin's src/shared/. With --check, fails when a copy differs instead.
// Orca installs only a plugin's own folder, so shared code has to live inside it.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGINS = ['session-monitoring', 'usage-cost', 'run-timeline']
const HEADER = '// Copied from shared/ by scripts/sync-shared.mjs. Edit shared/, not this file.\n'
const check = process.argv.includes('--check')

const sources = readdirSync(join(root, 'shared')).filter((name) => name.endsWith('.ts'))
let stale = []
for (const plugin of PLUGINS) {
  const target = join(root, 'plugins', plugin, 'src', 'shared')
  for (const name of sources) {
    const body = HEADER + readFileSync(join(root, 'shared', name), 'utf8')
    const file = join(target, name)
    const current = existsSync(file) ? readFileSync(file, 'utf8') : null
    if (current === body) continue
    if (check) {
      stale.push(join('plugins', plugin, 'src', 'shared', name))
      continue
    }
    mkdirSync(target, { recursive: true })
    writeFileSync(file, body)
    console.log('updated ' + join('plugins', plugin, 'src', 'shared', name))
  }
}
if (stale.length) {
  console.error('shared copies are out of date; run node scripts/sync-shared.mjs:\n' + stale.join('\n'))
  process.exit(1)
}

