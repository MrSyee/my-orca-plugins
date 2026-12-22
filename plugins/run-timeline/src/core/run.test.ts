import { assert, test } from 'orca/testing'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { liveSteps, readRun, resetRuns } from './run'

const line = (value: unknown) => JSON.stringify(value) + '\n'
const t = (s: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, s)).toISOString()

test('reads Codex turns with tool, thinking and reply steps, and only appended lines later', async () => {
  resetRuns()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'run-'))
  const file = path.join(dir, 'rollout-2026-12-01T09-00-00-01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81.jsonl')
  await fs.writeFile(
    file,
    line({ timestamp: t(0), type: 'session_meta', payload: { id: 'abc', cwd: '/repo/.worktrees/x' } }) +
      line({ timestamp: t(1), type: 'event_msg', payload: { type: 'task_started', turn_id: 'T1' } }) +
      line({ timestamp: t(1), type: 'event_msg', payload: { type: 'user_message', turn_id: 'T1', message: ' 테스트\n 돌려줘 ' } }) +
      line({ timestamp: t(3), type: 'response_item', payload: { type: 'reasoning' } }) +
      line({ timestamp: t(3), type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c1' } }) +
      line({ timestamp: t(5), type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: 'Process exited with code 1' } }) +
      line({ timestamp: t(6), type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'c2' } }),
    'utf8'
  )
  let run = await readRun(file, 'codex')
  assert.equal(run?.id, 'abc')
  assert.equal(run?.turns[0].prompt, '테스트 돌려줘')
  assert.deepEqual(run?.turns[0].steps.map((s) => [s.kind, s.name, s.end === null, s.error === true]), [
    ['thinking', 'thinking', false, false],
    ['tool', 'exec_command', false, true],
    ['tool', 'exec', true, false]
  ])

  await fs.writeFile(
    file,
    (await fs.readFile(file, 'utf8')) +
    line({ timestamp: t(8), type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'c2', output: [] } }) +
      line({ timestamp: t(10), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [] } }) +
      line({ timestamp: t(10), type: 'event_msg', payload: { type: 'task_complete', turn_id: 'T1' } }),
    'utf8'
  )
  run = await readRun(file, 'codex')
  const turn = run?.turns[0]
  assert.equal(turn?.end, Date.parse(t(10)))
  assert.deepEqual(turn?.steps.slice(-2).map((s) => [s.name, (s.end ?? 0) - s.start]), [['exec', 2000], ['response', 2000]])
})

test('reads Claude Code tool_use and tool_result pairs, skipping subagent lines', async () => {
  resetRuns()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'run-'))
  const file = path.join(dir, 's1.jsonl')
  const assistant = (s: number, content: unknown[], extra = {}) => line({ timestamp: t(s), type: 'assistant', sessionId: 's1', message: { content, ...extra } })
  await fs.writeFile(
    file,
    line({ timestamp: t(0), type: 'user', sessionId: 's1', cwd: '/repo', message: { content: '빌드해줘' } }) +
      assistant(2, [{ type: 'thinking' }]) +
      assistant(2, [{ type: 'tool_use', id: 'u1', name: 'Bash' }]) +
      line({ timestamp: t(3), type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 'side', name: 'Read' }] } }) +
      line({ timestamp: t(4), type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', is_error: true }] } }) +
      assistant(5, [{ type: 'text' }], { stop_reason: 'end_turn' }),
    'utf8'
  )
  const run = await readRun(file, 'claude')
  assert.equal(run?.turns.length, 1)
  assert.equal(run?.turns[0].prompt, '빌드해줘')
  assert.deepEqual(run?.turns[0].steps.map((s) => [s.name, (s.end ?? 0) - s.start, s.error === true]), [
    ['thinking', 2000, false],
    ['Bash', 2000, true],
    ['response', 1000, false]
  ])
  assert.equal(run?.turns[0].end, Date.parse(t(5)))
})

test('prices Astra and Claude 5.6 per call and keeps internal DeepSeek free', async () => {
  resetRuns()
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'run-')), 'rollout.jsonl')
  const call = (model: string, input: number) => line({
    timestamp: t(1), type: 'token_usage_record',
    payload: { model, usage: { input_tokens: input, cached_input_tokens: 200_000, cache_write_input_tokens: 50_000, output_tokens: 10_000 } }
  })
  await fs.writeFile(file,
    line({ timestamp: t(0), type: 'session_meta', payload: { id: 'price' } }) +
    line({ timestamp: t(0), type: 'event_msg', payload: { type: 'task_started' } }) +
    call('openai/gpt-6.3-astra', 272_000) + call('gpt-6.3-astra', 272_001) +
    call('claude-opus-5-6', 1_000_000) + call('claude-sonnet-5-6', 1_000_000) +
    call('deepseek-v4.1-flash', 300_000) + call('unknown', 300_000), 'utf8')
  const run = await readRun(file, 'codex')
  assert.deepEqual(run?.turns[0].usages.map(u => u.usd), [1.156, 2.112016, 3.49, 1.745, 0, null])
})

test('gives each model call to the steps it produced', async () => {
  resetRuns()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'run-'))
  const usage = (input: number, cached: number, output: number) => ({ input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, total_tokens: input + output })
  const codex = path.join(dir, 'rollout-2026-12-01T09-00-00-01a22a07-b9b3-79b1-bb4b-2b49ae3b2a82.jsonl')
  await fs.writeFile(
    codex,
    line({ timestamp: t(0), type: 'session_meta', payload: { id: 'c' } }) +
      line({ timestamp: t(0), type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }) +
      line({ timestamp: t(0), type: 'event_msg', payload: { type: 'task_started' } }) +
      line({ timestamp: t(1), type: 'response_item', payload: { type: 'reasoning' } }) +
      line({ timestamp: t(1), type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'a' } }) +
      line({ timestamp: t(1), type: 'token_usage_record', payload: { model: 'gpt-6.2-sol', usage: usage(1_000_000, 0, 0) } }) +
      line({ timestamp: t(2), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage(1_000_000, 0, 0), last_token_usage: usage(1_000_000, 0, 0) } } }) +
      line({ timestamp: t(3), type: 'response_item', payload: { type: 'function_call_output', call_id: 'a', output: '' } }) +
      line({ timestamp: t(4), type: 'response_item', payload: { type: 'message', role: 'assistant' } }) +
      line({ timestamp: t(4), type: 'token_usage_record', payload: { model: 'gpt-6.2-sol', usage: usage(1000, 800, 100) } }),
    'utf8'
  )
  const run = await readRun(codex, 'codex')
  const turn = run?.turns[0]
  assert.deepEqual(turn?.steps.map((s) => s.call), [1, 1, 2])
  assert.equal(turn?.usages.length, 2)
  assert.equal(turn?.usages[0].usd, 2)
  assert.equal(turn?.steps[2].usage?.tokens.cached, 800)

  const claude = path.join(dir, 's2.jsonl')
  const msg = (s: number, block: unknown) => line({ timestamp: t(s), type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', content: [block], usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 0, output_tokens: 5 } } })
  await fs.writeFile(claude, line({ timestamp: t(0), type: 'user', sessionId: 's2', message: { content: 'go' } }) + msg(1, { type: 'thinking' }) + msg(1, { type: 'tool_use', id: 'u', name: 'Bash' }), 'utf8')
  const claudeRun = await readRun(claude, 'claude')
  assert.equal(claudeRun?.turns[0].usages.length, 1)
  assert.deepEqual(claudeRun?.turns[0].steps.map((s) => s.call), [1, 1])
  assert.equal(claudeRun?.turns[0].usages[0].tokens.input, 100)
})

test('an open turn waiting on the model shows a live thinking step', () => {
  const run = { file: '', agent: 'codex' as const, id: 'x', parent: null, cwd: null, title: null, lastAt: 5, turns: [{ start: 1, end: null, prompt: '', usages: [], steps: [{ kind: 'tool' as const, name: 'read', start: 2, end: 4 }] }] }
  assert.deepEqual(liveSteps(run, 0).at(-1), { kind: 'thinking', name: 'thinking', start: 4, end: null })
})
