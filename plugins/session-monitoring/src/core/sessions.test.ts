import { assert, test } from 'orca/testing'
import { parseClaude, parseCodex, STALL_MS } from './sessions'

const T0 = Date.parse('2026-11-30T02:00:00.000Z')
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString()
const line = (value: unknown) => JSON.stringify(value)

function codex(minutes: number, type: string, payload: Record<string, unknown>) {
  return line({ timestamp: at(minutes), type, payload })
}

const MODEL = codex(0, 'turn_context', { model: 'gpt-6.2-sol', effort: 'medium' })
const STARTED = codex(0, 'event_msg', { type: 'task_started', turn_id: 't1' })
const COMMAND = codex(1, 'event_msg', {
  type: 'item_completed',
  item: { type: 'CommandExecution', command: ['/bin/zsh', '-lc', 'go test ./...'], exit_code: 1 }
})
const MESSAGE = codex(2, 'event_msg', {
  type: 'item_completed',
  item: { type: 'AgentMessage', content: [{ type: 'Text', text: '테스트 실패 원인을 보고 있어요.' }] }
})

test('a Codex turn that is still writing is working', () => {
  const result = parseCodex([MODEL, STARTED, COMMAND, MESSAGE], T0 + 3 * 60_000)
  assert.equal(result.state, 'working')
  assert.equal(result.model, 'gpt-6.2-sol medium')
  assert.equal(result.lastMessage, '테스트 실패 원인을 보고 있어요.')
  assert.deepEqual(result.recent, ['$ go test ./... (exit 1)'])
  assert.equal(result.turnStartedAt, T0)
})

test('a Codex turn open with no record for the stall window is stalled', () => {
  const result = parseCodex([STARTED, MESSAGE], T0 + 2 * 60_000 + STALL_MS + 1)
  assert.equal(result.state, 'stalled')
})

test('a completed Codex turn is idle and keeps the reported stage', () => {
  const done = codex(5, 'event_msg', {
    type: 'task_complete',
    last_agent_message: 'STAGE: gate2\nMR !229 머지 승인을 요청해요.'
  })
  const result = parseCodex([STARTED, MESSAGE, done], T0 + 60 * 60_000)
  assert.equal(result.state, 'idle')
  assert.equal(result.reportedStage, 'gate2')
  assert.equal(result.turnStartedAt, null)
})

test('an interrupted Codex turn is aborted', () => {
  const aborted = codex(3, 'event_msg', { type: 'turn_aborted', reason: 'interrupted' })
  assert.equal(parseCodex([STARTED, MESSAGE, aborted], T0 + 4 * 60_000).state, 'aborted')
})

test('a Claude Code transcript reads turns, tools and the title', () => {
  const lines = [
    line({ type: 'ai-title', aiTitle: '리뷰 반영' }),
    line({ type: 'user', timestamp: at(0), message: { role: 'user', content: '리뷰 반영해줘' } }),
    line({
      type: 'assistant',
      timestamp: at(1),
      message: {
        model: 'claude-opus-5-5',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }]
      }
    }),
    line({ type: 'user', timestamp: at(2), message: { role: 'user', content: [{ type: 'tool_result' }] } })
  ]
  const working = parseClaude(lines, T0 + 3 * 60_000)
  assert.equal(working.state, 'working')
  assert.equal(working.title, '리뷰 반영')
  assert.equal(working.model, 'claude-opus-5-5')
  assert.deepEqual(working.recent, ['Bash npm test'])

  const ended = parseClaude(
    [
      ...lines,
      line({
        type: 'assistant',
        timestamp: at(4),
        message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'STAGE: review\n반영했어요.' }] }
      })
    ],
    T0 + 90 * 60_000
  )
  assert.equal(ended.state, 'idle')
  assert.equal(ended.reportedStage, 'review')
  assert.equal(ended.lastMessage, 'STAGE: review 반영했어요.')
})

