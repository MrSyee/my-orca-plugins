import { assert, test } from 'orca/testing'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readRun, resetRuns } from './run'
import { PART_LIMIT, argumentsOf, promptContent, stepContent } from './content'

const line = (value: unknown) => JSON.stringify(value) + '\n'
const t = (s: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, s)).toISOString()

test('reads a Codex step and prompt back in full, with Korean text before them', async () => {
  resetRuns()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'content-'))
  const file = path.join(dir, 'rollout-2026-12-01T09-00-00-01a22a07-b9b3-79b1-bb4b-2b49ae3b2a83.jsonl')
  const long = '가'.repeat(PART_LIMIT + 10)
  await fs.writeFile(
    file,
    line({ timestamp: t(0), type: 'session_meta', payload: { id: 'c', cwd: '/한글/경로' } }) +
      line({ timestamp: t(0), type: 'event_msg', payload: { type: 'task_started' } }) +
      line({ timestamp: t(0), type: 'event_msg', payload: { type: 'user_message', message: '첫 줄\n둘째 줄 전체 요청이에요' } }) +
      line({ timestamp: t(1), type: 'response_item', payload: { type: 'reasoning', summary: [{ type: 'summary_text', text: '**계획** 파일을 먼저 본다' }] } }) +
      line({ timestamp: t(1), type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'a', arguments: JSON.stringify({ cmd: 'ls -la' }) } }) +
      line({ timestamp: t(2), type: 'response_item', payload: { type: 'function_call_output', call_id: 'a', output: '결과 ' + long } }) +
      line({ timestamp: t(3), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '다 했어요' }] } }),
    'utf8'
  )
  const run = await readRun(file, 'codex')
  const turn = run!.turns[0]
  const prompt = await promptContent(file, 'codex', turn.promptSrc)
  assert.equal(prompt.parts[0].text, '첫 줄\n둘째 줄 전체 요청이에요')
  const [thinking, tool, reply] = await Promise.all(turn.steps.map((step) => stepContent(file, 'codex', step)))
  assert.equal(thinking.parts[0].text, '**계획** 파일을 먼저 본다')
  assert.deepEqual(tool.parts.map((p) => [p.label, p.text.slice(0, 6), p.total]), [['입력', 'ls -la', undefined], ['출력', '결과 가가가', long.length + 3]])
  assert.equal(tool.parts[1].text.length, PART_LIMIT)
  assert.equal(reply.parts[0].text, '다 했어요')
})

test('reads a Claude Code tool_use input and its tool_result, and thinking text', async () => {
  resetRuns()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'content-'))
  const file = path.join(dir, 's3.jsonl')
  await fs.writeFile(
    file,
    line({ timestamp: t(0), type: 'user', sessionId: 's3', message: { content: [{ type: 'text', text: '테스트 돌려줘' }] } }) +
      line({ timestamp: t(1), type: 'assistant', message: { id: 'm', content: [{ type: 'thinking', thinking: '어떤 테스트일까' }, { type: 'tool_use', id: 'u', name: 'Bash', input: { command: 'npm test', description: 'run' } }] } }) +
      line({ timestamp: t(2), type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u', content: [{ type: 'text', text: '3 passed' }] }] } }),
    'utf8'
  )
  const run = await readRun(file, 'claude')
  const [thinking, tool] = await Promise.all(run!.turns[0].steps.map((step) => stepContent(file, 'claude', step)))
  assert.equal(thinking.parts[0].text, '어떤 테스트일까')
  assert.equal(tool.parts[0].text, JSON.stringify({ command: 'npm test', description: 'run' }, null, 2))
  assert.equal(tool.parts[1].text, '3 passed')
  assert.equal((await promptContent(file, 'claude', run!.turns[0].promptSrc)).parts[0].text, '테스트 돌려줘')
})

test('a running tool says its output is not there yet', async () => {
  const content = await stepContent('/nonexistent', 'codex', { kind: 'tool', name: 'exec', start: 0, end: null })
  assert.equal(content.note, '이 단계의 원문 위치가 기록되지 않았어요.')
  assert.equal(argumentsOf('{"code":"x = 1"}'), 'x = 1')
  assert.equal(argumentsOf('not json'), 'not json')
})
