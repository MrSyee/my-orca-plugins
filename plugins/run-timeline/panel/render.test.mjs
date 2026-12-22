import { assert, test } from 'orca/testing'
import { contentBody, duration, hoverCard, layout, render, usd } from './render.js'

test('distinguishes free calls from unpriced and sub-cent calls', () => {
  assert.equal(usd(0), '$0.00')
  assert.equal(usd(null), '가격 없음')
  assert.equal(usd(0.001), '<$0.01')
})

const now = Date.now()
const session = (id, state, host = 'local') => ({ host, agent: 'codex', id, title: 'T ' + id, cwd: '/repo', project: 'repo', parent: null, state, turns: 1, startedAt: now - 60000, lastAt: now - 1000, now: state === 'running' ? 'exec' : null })

test('durations read like the reference design', () => {
  assert.equal(duration(3), '3ms')
  assert.equal(duration(1700), '1.7s')
  assert.equal(duration(25 * 60000 + 53000), '25m 53s')
  assert.equal(duration(51 * 60000 + 59600), '51m 59s')
})

test('hidden earlier steps leave room for the break mark on the left', () => {
  const steps = [{ start: 0, end: 10 }, { start: 90, end: 100 }]
  const [first, second] = layout(steps, 3, 100)
  assert.equal(first.left, 6)
  assert.ok(second.left + second.width <= 100.001)
})

test('lists sessions collapsed, running first and idle newest first', () => {
  const sessions = [{ ...session('old', 'idle'), lastAt: now - 9000 }, session('new', 'idle'), session('run', 'running')]
  const html = render({ generatedAt: now, hosts: ['local'], sessions, focused: null, error: null }, { selected: null, host: 'all', allIdle: false }, null)
  assert.ok(html.indexOf('T run') < html.indexOf('T new'))
  assert.ok(html.indexOf('T new') < html.indexOf('T old'))
  assert.ok(!html.includes('class="turns"'))
  assert.ok(!html.includes('aria-expanded="true"'))
})

test('an expanded session lists its newest turn first and opens only that one', () => {
  const turn = (index) => ({ index, start: now - 9000, end: now, prompt: 'p' + index, steps: 0, tools: 0, errors: 0, calls: 0, tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0 }, usd: null })
  const snapshot = { generatedAt: now, hosts: ['local'], sessions: [session('a', 'idle')], focused: null, error: null }
  const detail = { ...snapshot.sessions[0], turnList: [turn(0), turn(1)], lastSteps: [] }
  const html = render(snapshot, { selected: 'local|codex|a', host: 'all', openTurn: 1, steps: [], shown: 5 }, detail)
  assert.ok(html.indexOf('Turn 2') < html.indexOf('Turn 1'))
  assert.equal(html.split('class="turn open"').length, 2)
  assert.ok(html.indexOf('class="turn open"') < html.indexOf('Turn 2'))
})

test('renders session groups, host tabs, folded steps and a live bar', () => {
  const snapshot = { generatedAt: now, hosts: ['local', 'gpu102'], sessions: [session('a', 'running', 'gpu102'), session('b', 'idle')], focused: null, error: null }
  const steps = Array.from({ length: 8 }, (_, i) => ({ kind: 'tool', name: 'exec_command', start: now - 8000 + i * 1000, end: now - 7500 + i * 1000 }))
  steps.push({ kind: 'thinking', name: 'thinking', start: now - 500, end: null })
  const detail = { ...snapshot.sessions[0], turnList: [{ index: 0, start: now - 9000, end: null, prompt: '<배포> 점검', steps: 9, tools: 8, errors: 0, calls: 0, tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0 }, usd: null }], lastSteps: steps }
  const html = render(snapshot, { selected: 'gpu102|codex|a', host: 'all', allIdle: false, openTurn: 0, steps, shown: 5 }, detail)
  assert.ok(html.includes('진행 중 (1)'))
  assert.ok(html.includes('대기·완료 (1)'))
  assert.ok(html.includes('>gpu102<'))
  assert.ok(html.includes('이전 4개 더 보기'))
  assert.ok(html.includes('bar thinking live'))
  assert.ok(html.includes('&lt;배포&gt;'))
})

test('hover card shows the call behind a step, and the turn row its total', () => {
  const usage = { model: 'gpt-6.2-sol', tokens: { input: 34711, cached: 9130, cacheWrite: 0, output: 213 }, usd: 0.05 }
  const card = hoverCard({ kind: 'tool', name: 'exec', call: 3, usage }, 1700, 2)
  assert.ok(card.includes('호출 #3 · gpt-6.2-sol'))
  assert.ok(card.includes('<b>35k</b>'))
  assert.ok(card.includes('9.1k (26%)'))
  assert.ok(card.includes('$0.05'))
  assert.ok(card.includes('단계 2개와 공유'))
  assert.ok(hoverCard({ kind: 'thinking', name: 'thinking' }, 5, 0).includes('모델 호출 기록 없음'))

  const snapshot = { generatedAt: now, hosts: ['local'], sessions: [session('a', 'idle')], focused: null, error: null }
  const detail = { ...snapshot.sessions[0], turnList: [{ index: 0, start: now - 9000, end: now, prompt: 'p', steps: 2, tools: 1, errors: 0, calls: 2, tokens: { input: 12000, cached: 9000, cacheWrite: 0, output: 500 }, usd: 1.234 }], lastSteps: [] }
  const html = render(snapshot, { selected: 'local|codex|a', host: 'all', openTurn: null, steps: null, shown: 5 }, detail)
  assert.ok(html.includes('13k tok · $1.23'))
})

test('an opened step shows its full text in place of the hover card, escaped', () => {
  const snapshot = { generatedAt: now, hosts: ['local'], sessions: [session('a', 'idle')], focused: null, error: null }
  const steps = [{ kind: 'tool', name: 'exec', start: now - 2000, end: now - 1000, index: 0 }]
  const turn = { index: 0, start: now - 3000, end: now, prompt: 'p', steps: 1, tools: 1, errors: 0, calls: 0, tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0 }, usd: null }
  const detail = { ...snapshot.sessions[0], turnList: [turn], lastSteps: steps }
  const content = { title: 'exec', parts: [{ label: '입력', text: 'echo "<b>"', code: true }, { label: '출력', text: 'x'.repeat(10), code: true, total: 90000 }], note: null }
  const html = render(snapshot, { selected: 'local|codex|a', host: 'all', openTurn: 0, steps, shown: 5, openStep: 0, content, promptContent: { parts: [{ label: '요청 전문', text: '전체 요청', code: false }], note: null } }, detail)
  assert.ok(html.includes('<pre>echo &quot;&lt;b&gt;&quot;</pre>'))
  assert.ok(html.includes('전체 90k자'))
  assert.ok(html.includes('data-close'))
  assert.ok(!html.includes('class="tip"'))
  assert.ok(html.includes('class="content prompt-full"'))
  assert.ok(html.includes('전체 요청'))
  assert.ok(!html.includes('data-prompt'))
  assert.ok(contentBody(null).includes('불러오는 중'))

  const closed = render(snapshot, { selected: 'local|codex|a', host: 'all', openTurn: null, steps: null, shown: 5, promptContent: { parts: [{ label: '요청 전문', text: '전체 요청', code: false }], note: null } }, detail)
  assert.ok(!closed.includes('class="content prompt-full"'))
  assert.ok(!closed.includes('전체 요청'))
})
