import { assert, test } from 'orca/testing'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readUsage, resetUsage } from './usage'

const line = (value: unknown) => JSON.stringify(value) + '\n'

function totals(input: number, cached: number, output: number) {
  return { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output }
}

test('excludes inherited Codex totals but keeps the baseline for later calls', async () => {
  resetUsage()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-'))
  const file = path.join(dir, 'rollout.jsonl')
  const count = (info: object) => line({
    timestamp: '2026-12-21T00:00:00Z', type: 'event_msg', payload: { type: 'token_count', info }
  })
  const first = count({
    total_token_usage: { ...totals(26_929_941, 25_150_226, 174_142), cache_write_input_tokens: 132_614 },
    last_token_usage: { ...totals(132_617, 130_730, 367), cache_write_input_tokens: 1884 }
  })
  await fs.writeFile(file,
    line({ type: 'session_meta', payload: { id: 'fresh' } }) +
    line({ type: 'turn_context', payload: { model: 'gpt-6.3-astra' } }) +
    first + first + count({
      total_token_usage: { ...totals(27_062_959, 25_282_840, 174_337), cache_write_input_tokens: 133_015 }
    }), 'utf8')
  const usage = await readUsage(file, 'codex')
  assert.deepEqual(usage?.rows.map(row => row.tokens), [
    { input: 132_617, cached: 130_730, cacheWrite: 1884, output: 367 },
    { input: 133_018, cached: 132_614, cacheWrite: 401, output: 195 }
  ])
})

test('turns Codex cumulative totals into per-call rows and reads only appended lines', async () => {
  resetUsage()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-'))
  const file = path.join(dir, 'rollout-2026-12-01T09-00-00-01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81.jsonl')
  await fs.writeFile(
    file,
    line({ timestamp: '2026-12-01T00:00:00Z', type: 'session_meta', payload: { id: '01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81', cwd: '/repo' } }) +
      line({ timestamp: '2026-12-01T00:00:01Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol', effort: 'medium' } }) +
      line({ timestamp: '2026-12-01T00:00:01Z', type: 'event_msg', payload: { type: 'task_started', turn_id: 'first' } }) +
      line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Injected context' }] } }) +
      line({ type: 'event_msg', payload: { type: 'item_completed', turn_id: 'previous', item: { type: 'UserMessage', content: [{ type: 'text', text: 'Wrong turn' }] } } }) +
      line({ type: 'event_msg', payload: { type: 'item_completed', turn_id: 'first', item: { type: 'UserMessage', content: [{ type: 'text', text: '  변경사항\n 확인해줘 ' }, { type: 'local_image', path: '/private/a.png' }] } } }) +
      line({ timestamp: '2026-12-01T00:00:02Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: totals(1000, 800, 50), last_token_usage: totals(1000, 800, 50) } } }) +
      line({ timestamp: '2026-12-01T00:00:03Z', type: 'session_meta', payload: { id: 'parent-meta-repeated', cwd: '/other' } }),
    'utf8'
  )
  let usage = await readUsage(file, 'codex')
  assert.equal(usage?.id, '01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81')
  assert.equal(usage?.cwd, '/repo')
  assert.deepEqual(usage?.rows.map((row) => row.tokens), [{ input: 1000, cached: 800, cacheWrite: 0, output: 50 }])
  assert.equal(usage?.rows[0].effort, 'medium')
  assert.equal(usage?.rows[0].turnIndex, 0)
  assert.deepEqual(usage?.turns, [{ at: Date.parse('2026-12-01T00:00:01Z'), model: 'gpt-6.2-sol', promptPreview: '변경사항 확인해줘' }])

  await fs.writeFile(
    file,
    (await fs.readFile(file, 'utf8')) +
    line({ type: 'event_msg', payload: { type: 'user_message', turn_id: 'first', message: '추가 지시' } }) +
      line({ timestamp: '2026-12-01T00:01:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: totals(2500, 2000, 80), last_token_usage: totals(1500, 1200, 30) } } }) +
      line({ timestamp: '2026-12-01T00:02:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: totals(400, 300, 10), last_token_usage: totals(400, 300, 10) } } }),
    'utf8'
  )
  usage = await readUsage(file, 'codex')
  assert.deepEqual(usage?.rows.map((row) => row.tokens.input), [1000, 1500, 400], 'a drop in totals falls back to the last call')
  assert.deepEqual(usage?.rows.map((row) => row.turnIndex), [0, 0, 0], 'appended calls keep the open turn')

  await fs.writeFile(file,
    (await fs.readFile(file, 'utf8')) +
    line({ timestamp: '2026-12-01T00:02:01Z', type: 'event_msg', payload: { type: 'task_complete' } }) +
    line({ timestamp: '2026-12-01T00:02:02Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: totals(450, 300, 10) } } }) +
    line({ timestamp: '2026-12-01T00:02:03Z', type: 'event_msg', payload: { type: 'task_started' } }) +
    line({ type: 'event_msg', payload: { type: 'user_message', message: '🧪'.repeat(96) + 'truncated' } }) +
    line({ timestamp: '2026-12-01T00:02:04Z', type: 'turn_context', payload: { model: 'gpt-6.1-terra', effort: 'high' } }) +
    line({ timestamp: '2026-12-01T00:02:05Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: totals(500, 300, 10) } } }),
    'utf8')
  usage = await readUsage(file, 'codex')
  assert.deepEqual(usage?.rows.slice(-2).map((row) => [row.turnIndex, row.model, row.effort]), [
    [undefined, 'gpt-6.2-sol', 'medium'], [1, 'gpt-6.1-terra', 'high']
  ])
  assert.deepEqual(usage?.turns.map((turn) => turn.promptPreview), ['변경사항 확인해줘', '🧪'.repeat(96) + '…'])
})

test('counts each Claude API message once and folds cache tokens into input', async () => {
  resetUsage()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-'))
  const file = path.join(dir, 'fa1786ff-d8a2-4303-a62b-fb46c48a9490.jsonl')
  const usage = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 20 }
  const message = { id: 'msg_1', model: 'claude-opus-5-5', usage }
  await fs.writeFile(
    file,
    line({ type: 'ai-title', aiTitle: '리뷰' }) +
      line({ type: 'user', timestamp: '2026-11-30T23:59:00Z', message: { role: 'user', content: [{ type: 'text', text: '이 변경\n리뷰해줘' }, { type: 'image', source: { data: 'image bytes' } }] } }) +
      line({ type: 'user', timestamp: '2026-11-30T23:59:30Z', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } }) +
      line({ type: 'user', timestamp: '2026-11-30T23:59:35Z', isMeta: true, message: { role: 'user', content: 'Injected context' } }) +
      line({ type: 'user', timestamp: '2026-11-30T23:59:40Z', isSidechain: true, message: { role: 'user', content: '서브에이전트 지시' } }) +
      line({ type: 'api-request', params: { model: 'claude-opus-5.5', output_config: { effort: 'high' } } }) +
      line({ type: 'assistant', timestamp: '2026-12-01T00:00:00Z', cwd: '/repo', message: { ...message, content: [{ type: 'thinking' }] } }) +
      line({ type: 'assistant', timestamp: '2026-12-01T00:00:00Z', cwd: '/repo', message: { ...message, content: [{ type: 'text' }] } }) +
      line({ type: 'assistant', timestamp: '2026-12-01T00:00:05Z', message: { id: 'msg_2', model: '<synthetic>', usage } }),
    'utf8'
  )
  const read = await readUsage(file, 'claude')
  assert.equal(read?.id, 'fa1786ff-d8a2-4303-a62b-fb46c48a9490')
  assert.equal(read?.title, '리뷰')
  assert.deepEqual(read?.rows.map((row) => row.tokens), [{ input: 1010, cached: 900, cacheWrite: 100, output: 20 }])
  assert.equal(read?.rows[0].effort, 'high')
  assert.equal(read?.rows[0].turnIndex, 0)
  assert.deepEqual(read?.turns, [{ at: Date.parse('2026-11-30T23:59:00Z'), model: 'claude-opus-5-5', promptPreview: '이 변경 리뷰해줘' }], 'tool results and sidechain prompts are not turns; the first answer names the model')
})

