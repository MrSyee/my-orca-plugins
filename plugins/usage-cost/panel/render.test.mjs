import { assert, test } from 'orca/testing'
import { escape, hueOf, krw, nameOf, render, usd } from './render.js'

const NOW = Date.parse('2026-12-01T05:00:00Z')
const tokens = { input: 1000, cached: 800, cacheWrite: 0, output: 50 }
const snapshot = {
  generatedAt: NOW - 2000,
  day: '2026-12-01',
  workspace: { name: 'platform-poc', path: '/repo' },
  current: { agent: 'codex', id: 'a', title: '<4359 리뷰>', cwd: '/repo', usd: 12.5, today: 3.2, lastAt: NOW - 60000, subagents: 2, how: 'terminal' },
  today: {
    usd: 40,
    byModel: [
      { model: 'claude-opus-5.5', usd: 30, tokens, priced: true },
      { model: 'mystery', usd: 0, tokens, priced: false },
      { model: 'gpt-6.2-sol', usd: 10, tokens, priced: true }
    ],
    sessions: [
      { agent: 'codex', id: 'a', title: '<4359 리뷰>', cwd: '/repo', usd: 3.2, lastAt: NOW - 60000, subagents: 2 },
      ...Array.from({ length: 7 }, (_, index) => ({ agent: 'claude', id: 'id-' + index, title: null, cwd: null, usd: 1, lastAt: NOW, subagents: 0 }))
    ]
  },
  rate: { krw: 1400, source: 'open.er-api.com', fetchedAt: NOW },
  unpriced: ['mystery'],
  error: null
}

test('formats money and escapes titles', () => {
  assert.equal(usd(0.5), '$0.50')
  assert.equal(krw(40, 1400), '₩5.6만')
  assert.equal(escape('<a>'), '&lt;a&gt;')
  assert.equal(nameOf({ title: null, cwd: '/Users/me/workspace/platform-poc/', id: '01a22f03-e37b' }), 'platform-poc · 01a22f03')
})

test('shows the current session at the top and today in the footer', () => {
  const html = render(snapshot, { allSessions: false }, NOW)
  const current = html.indexOf('이 세션')
  const footer = html.indexOf('<footer>')
  assert.ok(current > -1 && footer > current)
  assert.ok(html.includes('&lt;4359 리뷰&gt;'))
  assert.ok(html.slice(footer).includes('$40.0'))
  assert.ok(html.slice(footer).includes('₩5.6만'))
  assert.ok(html.includes('서브에이전트 2'))
  assert.ok(html.includes('나머지 2개 보기'))
  assert.ok(html.includes('단가 없음'))
  assert.ok(!html.includes('가장 최근에 활동한 세션'))
})

test('keeps one hue per model across the bar and the list', () => {
  const hues = hueOf(snapshot.today.byModel)
  assert.equal(hues['claude-opus-5.5'], 'sky')
  assert.equal(hues['gpt-6.2-sol'], 'mint')
})

test('explains a fallback session and a missing workspace', () => {
  const newest = render({ ...snapshot, current: { ...snapshot.current, how: 'newest' } }, { allSessions: true }, NOW)
  assert.ok(newest.includes('가장 최근에 활동한 세션'))
  assert.ok(!newest.includes('나머지'))
  const none = render({ ...snapshot, workspace: null, current: null, rate: null }, { allSessions: false }, NOW)
  assert.ok(none.includes('선택한 작업공간이 없어요.'))
  assert.ok(none.includes('환율을 아직 받지 못했어요'))
})

