import { assert, test } from 'orca/testing'
import { dayOf, lastDays, projectOf, rollUp } from './totals'
import type { FileUsage } from './usage'

const KST = 9
const NOW = Date.parse('2026-12-01T03:00:00Z')
const day = dayOf(NOW, KST)

test('a local day starts at local midnight, and a week ends today', () => {
  assert.equal(day.key, '2026-12-01')
  assert.equal(new Date(day.start).toISOString(), '2026-11-30T15:00:00.000Z')
  assert.equal(new Date(lastDays(day, 7).start).toISOString(), '2026-11-24T15:00:00.000Z')
})

const tokens = (input: number, cached: number, output: number) => ({ input, cached, cacheWrite: 0, output })

const files: FileUsage[] = [
  {
    agent: 'codex',
    id: 'parent',
    parent: null,
    cwd: '/repo',
    title: null,
    turns: [{ at: Date.parse('2026-11-20T00:00:00Z'), model: 'gpt-6.2-sol' }, { at: Date.parse('2026-11-30T15:00:00Z'), model: 'gpt-6.2-sol' }, { at: Date.parse('2026-12-01T00:30:00Z'), model: null }],
    rows: [
      { at: Date.parse('2026-11-20T00:00:00Z'), model: 'gpt-6.2-sol', effort: 'high', tokens: tokens(1_000_000, 0, 0) },
      { at: Date.parse('2026-11-30T14:59:00Z'), model: 'gpt-6.2-sol', effort: 'medium', tokens: tokens(1_000_000, 0, 0) },
      { at: Date.parse('2026-11-30T15:01:00Z'), model: 'gpt-6.2-sol', effort: 'medium', tokens: tokens(1_000_000, 0, 0) }
    ]
  },
  {
    agent: 'codex',
    id: 'child',
    parent: 'parent',
    cwd: '/repo',
    title: null,
    turns: [{ at: Date.parse('2026-12-01T01:00:00Z'), model: 'gpt-6-luna' }],
    rows: [{ at: Date.parse('2026-12-01T01:00:00Z'), model: 'gpt-6-luna', effort: 'low', tokens: tokens(1_000_000, 0, 0) }]
  },
  {
    agent: 'claude',
    id: 'c1',
    parent: null,
    cwd: '/other',
    title: '리뷰',
    turns: [],
    rows: [{ at: Date.parse('2026-12-01T02:00:00Z'), model: 'mystery-model', effort: null, tokens: tokens(5, 0, 5) }]
  }
]

test('sums a period, rolls subagents into their parent and keeps the whole-session total', () => {
  const rollup = rollUp(files, new Map([['parent', '부모 세션']]))
  const today = rollup.period(day)
  assert.deepEqual(today.byModel[0].listRates, { input: 2, cached: 0.1, output: 10 })
  const unpricedModel = today.byModel.find((model) => !model.priced)
  assert.ok(unpricedModel)
  assert.equal(Object.hasOwn(unpricedModel, 'listRates'), false)
  assert.ok(Math.abs(today.usd - 2.1) < 1e-9, String(today.usd))
  assert.deepEqual(today.byModel.map((model) => [model.model, Number(model.usd.toFixed(2)), model.priced]), [
    ['gpt-6.2-sol', 2, true],
    ['gpt-6-luna', 0.1, true],
    ['mystery-model', 0, false]
  ])
  const parent = today.sessions[0]
  assert.equal(parent.title, '부모 세션')
  assert.equal(parent.model, 'gpt-6.2-sol', "the parent's own latest call, not the subagent's luna")
  assert.equal(parent.effort, 'medium')
  assert.equal(parent.subagents, 1)
  assert.deepEqual(parent.byModel.map((model) => [model.model, Number(model.usd.toFixed(2))]), [
    ['gpt-6.2-sol', 2],
    ['gpt-6-luna', 0.1]
  ], 'the subagent luna call counts toward its parent session')
  assert.ok(Math.abs(parent.usd - 2.1) < 1e-9)
  assert.ok(Math.abs(parent.total - 6.1) < 1e-9, 'total covers every read row')
  assert.equal(parent.project, 'repo')
  assert.equal(parent.turns, 2, "today's prompts of the parent only; the subagent's prompt came from the parent")
  assert.equal(parent.requests, 2, 'one own call today plus the subagent call')
  assert.deepEqual(parent.byModel.map((model) => model.requests), [1, 1])
  assert.equal(parent.tokens, 2_000_000, 'input plus output of its own call and the subagent call')
  assert.deepEqual(parent.byModel.map((model) => [model.model, model.tokens, model.turns]), [
    ['gpt-6.2-sol', 1_000_000, 2],
    ['gpt-6-luna', 1_000_000, 0]
  ], 'a turn without a model falls back to the session model; subagent prompts are not turns')
  assert.deepEqual(today.byModel.map((model) => model.requests), [1, 1, 1])
  assert.equal(rollup.topOf('codex', 'child'), 'codex:parent')
  assert.deepEqual(rollup.unpriced, ['mystery-model'])

  const week = rollup.period(lastDays(day, 7))
  assert.ok(Math.abs(week.usd - 4.1) < 1e-9, 'the week leaves out 11-20')
  const all = rollup.period({ start: 0, end: Number.MAX_SAFE_INTEGER })
  assert.ok(Math.abs(all.usd - 6.1) < 1e-9)
})

test('adds every session together per local day', () => {
  const days = rollUp(files, new Map()).daily(day, 3)
  assert.deepEqual(days.map((entry) => entry.day), ['2026-11-29', '2026-11-30', '2026-12-01'])
  assert.deepEqual(days.map((entry) => Number(entry.usd.toFixed(2))), [0, 2, 2.1], '14:59Z on 11-30 is 23:59 local, still 11-30')
  assert.deepEqual(days.map((entry) => entry.requests), [0, 1, 3])
  assert.deepEqual(days.map((entry) => entry.turns), [0, 0, 2], 'subagent prompts are not user turns')
  assert.deepEqual(days[2].byModel.map((model) => [model.model, model.turns, model.tokens]), [
    ['gpt-6.2-sol', 2, 1_000_000],
    ['gpt-6-luna', 0, 1_000_000],
    ['mystery-model', 0, 10]
  ], 'a turn without a model takes the session model')
  assert.deepEqual(days[2].byModel.map((model) => model.model), ['gpt-6.2-sol', 'gpt-6-luna', 'mystery-model'])
})

test('turns keep only requests in the selected window and reconcile with the session', () => {
  const [parent, child] = files
  const rollup = rollUp([{
    ...parent,
    rows: [
      ...parent.rows.map((row, i) => ({ ...row, turnIndex: i < 2 ? 0 : 1 })),
      { at: day.start + 2, turnIndex: 0, model: 'gpt-6.2-sol', effort: 'high', tokens: tokens(1_000_000, 0, 0) },
      { at: day.start + 2, turnIndex: 1, model: 'gpt-6.1-terra', effort: 'medium', tokens: tokens(1_000_000, 0, 0) },
      { at: day.start + 3, turnIndex: 1, model: 'unknown', effort: null, tokens: tokens(100, 0, 0) }
    ]
  }, { ...child, rows: child.rows.map((row) => ({ ...row, turnIndex: 0 })) }], new Map())
  const session = rollup.period(day).sessions[0]
  const result = rollup.turns('codex:parent', day)
  assert.deepEqual(result.turns.map((turn) => [turn.at, turn.usd, turn.requests]), [
    [parent.turns[2].at, 0, 0], [parent.turns[1].at, 3, 3], [parent.turns[0].at, 2, 1]
  ])
  assert.deepEqual(result.turns[1].models.map(({ model, priced }) => [model, priced]), [
    ['gpt-6.2-sol', true], ['gpt-6.1-terra', true], ['unknown', false]
  ])
  assert.deepEqual(result.unassigned.map(({ model, requests }) => [model, requests]), [['gpt-6-luna', 1]])
  const sum = [...result.turns, ...result.unassigned]
  assert.equal(sum.reduce((total, entry) => total + entry.requests, 0), session.requests)
  assert.equal(sum.reduce((total, entry) => total + entry.usd, 0), session.usd)
})

test('turns carry cache reads, net savings and cache-write premiums without mixing in unassigned calls', () => {
  const [parent, child] = files
  const rollup = rollUp([{
    ...parent,
    rows: [
      { at: day.start - 1, turnIndex: 1, model: 'gpt-6.2-sol', effort: 'high', tokens: tokens(1_000_000, 1_000_000, 0) },
      { at: day.start + 1, turnIndex: 1, model: 'gpt-6.2-sol', effort: 'high', tokens: tokens(1_000_000, 800_000, 0) },
      { at: day.start + 2, turnIndex: 1, model: 'gpt-6.2-sol', effort: 'high', tokens: tokens(200_000, 0, 0) },
      { at: day.start + 3, turnIndex: 1, model: 'claude-opus-5.5', effort: null, tokens: { ...tokens(200_000, 0, 0), cacheWrite: 100_000 } },
      { at: day.start + 4, turnIndex: 1, model: 'unknown', effort: null, tokens: tokens(100, 50, 0) }
    ]
  }, child], new Map())
  const result = rollup.turns('codex:parent', day)
  const turn = result.turns.find((entry) => entry.requests === 4)
  assert.ok(turn)
  assert.deepEqual(turn.models.map(({ model, input, cached }) => [model, input, cached]), [
    ['claude-opus-5.5', 200_000, 0], ['gpt-6.2-sol', 1_200_000, 800_000], ['unknown', 100, 50]
  ])
  assert.ok(Math.abs((turn.models[0].cacheSavingsUsd ?? 0) + 0.1) < 1e-9)
  assert.ok(Math.abs((turn.models[1].cacheSavingsUsd ?? 0) - 1.52) < 1e-9)
  assert.equal(turn.models[2].cacheSavingsUsd, undefined)
  assert.equal(result.unassigned[0].input, 1_000_000)
})

test('preserves cache reads and total input in daily and session shares', () => {
  const withCache = files.map((file) => ({
    ...file,
    rows: file.rows.map((row) => row.at >= day.start && file.id === 'child'
      ? { ...row, tokens: { ...row.tokens, cached: 600_000, cacheWrite: 100_000 } }
      : row)
  }))
  const rollup = rollUp(withCache, new Map())
  const session = rollup.period(day).sessions.find((entry) => entry.id === 'parent')
  const sessionModel = session?.byModel.find((entry) => entry.model === 'gpt-6-luna')
  const dayModel = rollup.daily(day, 1)[0].byModel.find((entry) => entry.model === 'gpt-6-luna')
  assert.equal(sessionModel?.input, 1_000_000)
  assert.equal(sessionModel?.cached, 600_000, 'cache writes are not hits')
  assert.deepEqual(dayModel && [dayModel.input, dayModel.cached], [1_000_000, 600_000])
  assert.ok(Math.abs((sessionModel?.cacheSavingsUsd ?? 0) - 0.054) < 1e-9)
  assert.equal(dayModel?.cacheSavingsUsd, sessionModel?.cacheSavingsUsd)
  const periodModels = rollup.period(day).byModel
  assert.equal(periodModels.find((model) => model.model === 'gpt-6-luna')?.cacheSavingsUsd, dayModel?.cacheSavingsUsd)
  assert.equal(periodModels.find((model) => model.model === 'mystery-model')?.cacheSavingsUsd, undefined)
})

test('folds worktrees into their project', () => {
  assert.equal(projectOf('/Users/me/workspace/platform-poc'), 'platform-poc')
  assert.equal(projectOf('/Users/me/workspace/agent-dashboard/.worktrees/eval-view'), 'agent-dashboard')
  assert.equal(projectOf('/Users/me/.codex/worktrees/ab12/agent-service/sub'), 'agent-service')
  assert.equal(projectOf('/Users/me/orca/workspaces/agent-dashboard/draft-4324'), 'agent-dashboard')
  assert.equal(projectOf(null), '(폴더 없음)')
})

