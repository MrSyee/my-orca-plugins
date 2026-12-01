import { assert, test } from 'orca/testing'
import { daily, escape, hueOf, krw, nameOf, render, runOf, usd } from './render.js'

const NOW = Date.parse('2026-12-01T05:00:00Z')
const tokens = { input: 1000, cached: 800, cacheWrite: 0, output: 50 }
const models = [
  { model: 'claude-opus-5.5', usd: 30, tokens, priced: true },
  { model: 'mystery', usd: 0, tokens, priced: false },
  { model: 'gpt-6.2-sol', usd: 10, tokens, priced: true }
]
const session = (id, usd, total, extra = {}) => ({ agent: 'codex', id, title: null, cwd: null, model: 'gpt-6.2-sol', effort: 'medium', usd, total, lastAt: NOW - 60000, subagents: 0, ...extra })
const today = {
  usd: 40,
  byModel: models,
  sessions: [session('a', 3.2, 12.5, { title: '<4359 리뷰>', cwd: '/repo', subagents: 2 }), ...Array.from({ length: 7 }, (_, i) => session('id-' + i, 1, 1))]
}
const snapshot = {
  generatedAt: NOW - 2000,
  day: '2026-12-01',
  workspace: { name: 'platform-poc', path: '/repo' },
  current: { ...today.sessions[0], usd: 12.5, today: 3.2, how: 'terminal' },
  periods: { today, week: { usd: 90, byModel: models, sessions: [session('a', 9, 12.5)] }, all: { usd: 120, byModel: models, sessions: [session('a', 12.5, 12.5)] } },
  rate: { krw: 1400, source: 'open.er-api.com', fetchedAt: NOW },
  days: [
    { day: '2026-11-29', usd: 0, byModel: [] },
    { day: '2026-11-30', usd: 80, byModel: [{ model: 'claude-opus-5.5', usd: 60 }, { model: 'gpt-6.2-sol', usd: 20 }] },
    { day: '2026-12-01', usd: 40, byModel: [{ model: 'claude-opus-5.5', usd: 40 }] }
  ],
  unpriced: ['mystery'],
  error: null
}

test('formats money and escapes titles', () => {
  assert.equal(usd(0.5), '$0.50')
  assert.equal(krw(40, 1400), '₩5.6만')
  assert.equal(escape('<a>'), '&lt;a&gt;')
  assert.equal(nameOf({ title: null, cwd: '/Users/me/workspace/platform-poc/', id: '01a22f03-e37b' }), 'platform-poc · 01a22f03')
  assert.equal(runOf({ agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }), 'codex · gpt-6.2-sol · medium')
  assert.equal(runOf({ agent: 'claude', model: 'claude-opus-5.5', effort: null }), 'claude · claude-opus-5.5')
})

test('shows the current session first and today in the footer whatever the period', () => {
  const html = render(snapshot, { allSessions: false, period: 'week' }, NOW)
  const footer = html.indexOf('<footer>')
  assert.ok(html.indexOf('이 세션') < footer)
  assert.ok(html.includes('&lt;4359 리뷰&gt;'))
  assert.ok(html.includes('세션 전체 · 오늘 $3.20'))
  assert.ok(html.includes('data-period="week" aria-pressed="true"'))
  assert.ok(html.includes('$9.00'), 'the week figure of the session')
  assert.ok(html.slice(footer).includes('$40.0'))
  assert.ok(html.slice(footer).includes('₩5.6만'))
})

test('today lists sessions with their whole-session total', () => {
  const html = render(snapshot, { allSessions: false, period: 'today' }, NOW)
  assert.ok(html.includes('<span class="run">codex · gpt-6.2-sol · medium</span>'))
  assert.ok(html.includes('세션 전체 $12.5'))
  assert.ok(html.includes('서브에이전트 2'))
  assert.ok(html.includes('나머지 2개 보기'))
  assert.ok(html.includes('단가 없음'))
  const all = render(snapshot, { allSessions: false, period: 'all' }, NOW)
  assert.ok(!all.includes('세션 전체 $'), 'no separate total when the period is everything')
})

test('keeps one hue per model across periods', () => {
  const hues = hueOf(snapshot.periods.all.byModel)
  assert.equal(hues['claude-opus-5.5'], 'sky')
  assert.equal(hues['gpt-6.2-sol'], 'mint')
})

test('adds every session per day with a chart and a newest-first list', () => {
  const html = daily(snapshot, hueOf(snapshot.periods.all.byModel), {})
  assert.ok(html.includes('최근 3일'))
  assert.ok(html.includes('$120'), 'three-day total')
  assert.ok(html.includes('하루 평균 $60.0 (사용한 2일 기준)'))
  assert.ok(html.includes('style="height:100.0%"'), 'the biggest day fills the chart')
  assert.ok(html.includes('style="height:50.0%"'))
  assert.ok(html.includes('hue-sky" style="flex-basis:75.00%'), 'Opus share of 11/30')
  assert.ok(html.indexOf('오늘</span>') < html.indexOf('11/30 (월)'), 'today first in the list')
  assert.ok(!html.includes('11/29 ('), 'days without use stay out of the list')
  const page = render(snapshot, { period: 'today' }, NOW)
  assert.ok(page.indexOf('날짜별 · 전체 세션 합계') < page.indexOf('aria-label="기간"'), 'daily totals come before the session tabs')
})

test('explains a fallback session, an empty period and a missing workspace', () => {
  assert.ok(render({ today: {} }, { period: 'today' }, NOW).includes('불러오는 중'), 'an older snapshot shape waits for the next one')
  const newest = render({ ...snapshot, current: { ...snapshot.current, how: 'newest' } }, { allSessions: true, period: 'today' }, NOW)
  assert.ok(newest.includes('가장 최근에 활동한 세션'))
  assert.ok(!newest.includes('나머지'))
  const empty = { usd: 0, byModel: [], sessions: [] }
  const none = render({ ...snapshot, workspace: null, current: null, rate: null, periods: { today: empty, week: empty, all: empty } }, { allSessions: false, period: 'bogus' }, NOW)
  assert.ok(none.includes('선택한 작업공간이 없어요.'))
  assert.ok(none.includes('오늘 기록된 사용량이 없어요.'))
  assert.ok(none.includes('환율을 아직 받지 못했어요'))
})

