import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createCostMonitor } from './worker'
import { resetUsage } from './core/usage'

const line = (value: unknown) => JSON.stringify(value) + '\n'
const NOW = Date.parse('2026-12-01T03:00:00Z')

test('shows the focused workspace session cost in the status bar and today in the snapshot', async () => {
  resetUsage()
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-home-'))
  const dir = path.join(home, '.codex', 'sessions', '2026', '12', '01')
  await fs.mkdir(dir, { recursive: true })
  const usage = { input_tokens: 1_000_000, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 1_000_000 }
  await fs.writeFile(
    path.join(dir, 'rollout-2026-12-01T10-00-00-01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81.jsonl'),
    line({ timestamp: '2026-12-01T01:00:00Z', type: 'session_meta', payload: { id: '01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81', cwd: '/repo/sub' } }) +
      line({ timestamp: '2026-12-01T01:00:01Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }) +
      line({ timestamp: '2026-12-01T01:00:02Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage, last_token_usage: usage } } }),
    'utf8'
  )
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'main', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'main', project: 'demo', path: '/repo', branch: 'main', hostId: 'local' }], truncated: false },
      'agents.list': { agents: [] },
      'statusBar.update': { ok: true }
    }
  })
  let fetched = 0
  const worker = await mountWorker({ default: (orca) => {
    const monitor = createCostMonitor(orca, {
      roots: { codexHome: path.join(home, '.codex'), claudeHome: path.join(home, '.claude') },
      fetcher: async () => {
        fetched++
        return { rates: { KRW: 1400 } }
      },
      offsetHours: 9,
      now: () => NOW
    })
    void monitor.refresh()
  } }, { host })
  const snapshot = await worker.request('cost.refresh')
  assert.equal(snapshot.day, '2026-12-01')
  assert.ok(Math.abs(snapshot.today.usd - 2) < 1e-9)
  assert.equal(snapshot.current?.how, 'newest')
  assert.equal(snapshot.rate?.krw, 1400)
  assert.equal(fetched, 1, 'the rate is fetched once and then kept')
  const bar = host.callsOf('statusBar.update').at(-1) as { text?: string }
  assert.equal(bar.text, '이 세션 $2.00 · ₩2,800')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

