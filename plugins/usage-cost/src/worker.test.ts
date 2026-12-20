import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createCostMonitor } from './worker'
import { dayOf } from './core/totals'
import { resetUsage } from './core/usage'

const line = (value: unknown) => JSON.stringify(value) + '\n'
const OFFSET_HOURS = 9
// Fix the time of day so fixtures stay on the intended day when the tests run near midnight.
const NOW = dayOf(Date.now(), OFFSET_HOURS).start + 12 * 3_600_000
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString()
const MILLION = { input_tokens: 1_000_000, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 1_000_000 }

/** One Codex session in /repo/sub that spent 1M gpt-6.2-sol input tokens ($2) minutesAgo. */
async function session(home: string, id: string, minutesAgo: number): Promise<void> {
  const dir = path.join(home, '.codex', 'sessions', '2026', '12', '01')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(
    path.join(dir, 'rollout-2026-12-01T10-00-00-' + id + '.jsonl'),
    line({ timestamp: iso(minutesAgo + 1), type: 'session_meta', payload: { id, cwd: '/repo/sub' } }) +
      line({ timestamp: iso(minutesAgo + 1), type: 'event_msg', payload: { type: 'task_started' } }) +
      line({ timestamp: iso(minutesAgo + 1), type: 'event_msg', payload: { type: 'user_message', message: '테스트 돌려줘' } }) +
      line({ timestamp: iso(minutesAgo + 1), type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }) +
      line({ timestamp: iso(minutesAgo), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: MILLION, last_token_usage: MILLION } } }),
    'utf8'
  )
}

async function mount(home: string, agents: { sessionId: string; stateStartedAt: number }[], extraRootsDir?: string) {
  resetUsage()
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'main', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'main', project: 'demo', path: '/repo', branch: 'main', hostId: 'local' }], truncated: false },
      'agents.list': { agents: agents.map((agent) => ({ terminalId: 't1', title: null, agent: 'codex', state: 'waiting', task: null, ...agent })) },
      'statusBar.update': { ok: true }
    }
  })
  let fetched = 0
  const worker = await mountWorker(
    {
      default: (orca) => {
        void createCostMonitor(orca, {
          roots: { codexHome: path.join(home, '.codex'), claudeHome: path.join(home, '.claude') },
          extraRootsDir,
          fetcher: async () => {
            fetched++
            return { rates: { KRW: 1400 } }
          },
          now: () => NOW,
          offsetHours: OFFSET_HOURS
        }).refresh()
      }
    },
    { host }
  )
  return { host, worker, fetched: () => fetched }
}

const A = '01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81'
const B = '01a22b8a-07ff-70a0-a42d-0ae6de3b198f'

test('falls back to the newest session in the workspace and fetches the rate once', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-home-'))
  await session(home, A, 5)
  const { host, worker, fetched } = await mount(home, [])
  const snapshot = await worker.request('cost.refresh')
  assert.ok(Math.abs(snapshot.periods.today.usd - 2) < 1e-9)
  assert.ok(Math.abs(snapshot.periods.all.usd - 2) < 1e-9)
  assert.equal(snapshot.days.length, 14)
  assert.ok(Math.abs(snapshot.days[13].usd - 2) < 1e-9, 'today is the last day')
  assert.equal(snapshot.current?.how, 'newest')
  assert.equal(snapshot.rate?.krw, 1400)
  assert.equal(fetched(), 1, 'the rate is fetched once and then kept')
  const bar = host.callsOf('statusBar.update').at(-1) as { text?: string }
  assert.equal(bar.text, '이 세션 $2.00 · ₩2,800')
  const day = await worker.request('cost.day', { day: snapshot.day })
  assert.ok(Math.abs(day.usd - 2) < 1e-9, 'a picked day sums the sessions of that day')
  assert.equal(day.sessions[0]?.id, A)
  const turns = await worker.request('cost.turns', { agent: 'codex', id: A, period: 'today', day: null })
  assert.deepEqual(turns, { turns: [{ at: Date.parse(iso(6)), usd: 2, requests: 1, promptPreview: '테스트 돌려줘', models: [{ model: 'gpt-6.2-sol', effort: null, usd: 2, requests: 1, priced: true, input: 1_000_000, cached: 0, cacheSavingsUsd: 0 }] }], unassigned: [] })
  assert.ok(!JSON.stringify(snapshot).includes('테스트 돌려줘'), 'prompt previews are sent only on the detail request')
  assert.deepEqual(await worker.request('cost.turns', { agent: 'codex', id: A, period: 'date', day: snapshot.day }), turns)
  assert.deepEqual(await worker.request('cost.turns', { agent: 'codex', id: A, period: 'yesterday', day: null }), { turns: [], unassigned: [] })
  assert.equal((await worker.request('cost.day', { day: '2000-01-01' })).sessions.length, 0)
  await assert.rejects(worker.request('cost.day', { day: 'yesterday' }))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('an unresponsive rate service cannot block this refresh or the next one', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-home-'))
  await session(home, A, 2)
  let now = NOW
  const worker = await mountWorker({
    default: (orca) => {
      createCostMonitor(orca, {
        roots: { codexHome: path.join(home, '.codex'), claudeHome: path.join(home, '.claude') },
        now: () => now, offsetHours: OFFSET_HOURS, rateTimeoutMs: 10,
        fetcher: () => new Promise(() => {})
      })
    }
  }, { host: mockHost({ results: { 'statusBar.update': { ok: true } } }) })
  assert.equal((await worker.request('cost.refresh')).periods.today.usd, 2)
  now += 86_400_000
  assert.equal((await worker.request('cost.refresh')).periods.yesterday.usd, 2)
  await worker.deactivate()
})

test('a quiet Orca terminal session yields to a busier one in the same folder', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-home-'))
  await session(home, A, 2)
  await session(home, B, 120)
  const stale = await mount(home, [{ sessionId: B, stateStartedAt: NOW - 120 * 60_000 }])
  assert.equal((await stale.worker.request('cost.refresh')).current?.id, A)
  await stale.worker.deactivate()

  const fresh = await mount(home, [{ sessionId: A, stateStartedAt: NOW }])
  const snapshot = await fresh.worker.request('cost.refresh')
  assert.equal(snapshot.current?.id, A)
  assert.equal(snapshot.current?.how, 'terminal')
  await fresh.worker.deactivate()
})

test('yesterday stops at local midnight and matches the calendar selection', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-home-'))
  await session(home, A, 12 * 60 + 1)
  await session(home, B, 12 * 60)
  const { worker } = await mount(home, [])
  const snapshot = await worker.request('cost.refresh')
  assert.deepEqual(snapshot.periods.yesterday.sessions.map(({ id }) => id), [A])
  assert.deepEqual(snapshot.periods.today.sessions.map(({ id }) => id), [B])
  const yesterday = snapshot.days.at(-2)
  assert.ok(yesterday)
  assert.deepEqual(snapshot.periods.yesterday, await worker.request('cost.day', { day: yesterday.day }))
  await worker.deactivate()
})

test('sums sessions mirrored under extraRootsDir alongside local roots', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-home-'))
  const extra = path.join(home, 'remote-usage')
  const remoteCodex = path.join(extra, 'gpu102', 'codex')
  await session(home, A, 5)
  const remoteDir = path.join(remoteCodex, 'sessions', '2026', '12', '01')
  await fs.mkdir(remoteDir, { recursive: true })
  await fs.writeFile(
    path.join(remoteDir, 'rollout-2026-12-01T10-00-00-' + B + '.jsonl'),
    line({ timestamp: iso(4), type: 'session_meta', payload: { id: B, cwd: '/home/remote/repo' } }) +
      line({ timestamp: iso(4), type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }) +
      line({ timestamp: iso(3), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: MILLION, last_token_usage: MILLION } } }),
    'utf8'
  )
  await fs.writeFile(
    path.join(remoteCodex, 'session_index.jsonl'),
    line({ id: B, thread_name: '원격 GPU-102 작업' }),
    'utf8'
  )
  const { worker } = await mount(home, [], extra)
  const snapshot = await worker.request('cost.refresh')
  assert.ok(Math.abs(snapshot.periods.today.usd - 4) < 1e-9)
  const remoteSession = snapshot.periods.today.sessions.find(({ id }) => id === B)
  assert.equal(remoteSession?.title, '원격 GPU-102 작업')
  await worker.deactivate()
})

test('posts a lightweight cost.changed notification instead of the full snapshot', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-home-'))
  await session(home, A, 5)
  const { worker } = await mount(home, [])
  const snapshot = await worker.request('cost.refresh')
  const posted = worker.posts.filter(({ event }) => event === 'cost.changed')
  assert.ok(posted.length >= 1)
  assert.deepEqual(posted.at(-1)?.payload, { generatedAt: snapshot.generatedAt, day: snapshot.day })
  await worker.deactivate()
})

