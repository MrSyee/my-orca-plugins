import { assert, test } from 'orca/testing'
import { dayOf, sumUsage } from './totals'
import type { FileUsage } from './usage'

const KST = 9
const NOW = Date.parse('2026-12-01T03:00:00Z')
const day = dayOf(NOW, KST)

test('a local day starts at local midnight', () => {
  assert.equal(day.key, '2026-12-01')
  assert.equal(new Date(day.start).toISOString(), '2026-11-30T15:00:00.000Z')
})

const tokens = (input: number, cached: number, output: number) => ({ input, cached, cacheWrite: 0, output })

const files: FileUsage[] = [
  {
    agent: 'codex',
    id: 'parent',
    parent: null,
    cwd: '/repo',
    title: null,
    rows: [
      { at: Date.parse('2026-11-30T14:59:00Z'), model: 'gpt-6.2-sol', tokens: tokens(1_000_000, 0, 0) },
      { at: Date.parse('2026-11-30T15:01:00Z'), model: 'gpt-6.2-sol', tokens: tokens(1_000_000, 0, 0) }
    ]
  },
  {
    agent: 'codex',
    id: 'child',
    parent: 'parent',
    cwd: '/repo',
    title: null,
    rows: [{ at: Date.parse('2026-12-01T01:00:00Z'), model: 'gpt-6-luna', tokens: tokens(1_000_000, 0, 0) }]
  },
  {
    agent: 'claude',
    id: 'c1',
    parent: null,
    cwd: '/other',
    title: '리뷰',
    rows: [{ at: Date.parse('2026-12-01T02:00:00Z'), model: 'mystery-model', tokens: tokens(5, 0, 5) }]
  }
]

test('sums today only, rolls subagents into their parent session and lists unpriced models', () => {
  const totals = sumUsage(files, day, new Map([['parent', '부모 세션']]))
  assert.ok(Math.abs(totals.today.usd - 2.1) < 1e-9, String(totals.today.usd))
  assert.deepEqual(totals.today.byModel.map((model) => [model.model, Number(model.usd.toFixed(2)), model.priced]), [
    ['gpt-6.2-sol', 2, true],
    ['gpt-6-luna', 0.1, true],
    ['mystery-model', 0, false]
  ])
  const parent = totals.today.sessions[0]
  assert.equal(parent.title, '부모 세션')
  assert.equal(parent.subagents, 1)
  assert.ok(Math.abs(parent.usd - 2.1) < 1e-9)
  assert.ok(Math.abs((totals.sessionTotals.get('codex:parent') ?? 0) - 4.1) < 1e-9, 'all-time total includes yesterday')
  assert.equal(totals.topOf('codex', 'child'), 'codex:parent')
  assert.deepEqual(totals.unpriced, ['mystery-model'])
})

