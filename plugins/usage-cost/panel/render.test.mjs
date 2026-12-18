import { assert, test } from 'orca/testing'
import { calendar, countsOf, daily, figure, dayWindow, donut, escape, hueOf, krw, legend, modelBar, nameOf, render, runOf, usd } from './render.js'

const NOW = Date.parse('2026-12-01T05:00:00Z')
const tokens = { input: 1000, cached: 800, cacheWrite: 0, output: 50 }
const models = [
  { model: 'claude-opus-5.5', usd: 30, tokens, priced: true, requests: 60 },
  { model: 'mystery', usd: 0, tokens, priced: false, requests: 1 },
  { model: 'gpt-6.2-sol', usd: 10, tokens, priced: true, requests: 40 }
]
const session = (id, usd, total, extra = {}) => ({ agent: 'codex', id, title: null, cwd: null, project: 'misc', model: 'gpt-6.2-sol', effort: 'medium', usd, byModel: [{ model: 'gpt-6.2-sol', usd, requests: 3, tokens: 1000, turns: 1 }], turns: 1, requests: 3, tokens: 1000, total, lastAt: NOW - 60000, subagents: 0, ...extra })
const today = {
  usd: 40,
  byModel: models,
  sessions: [
    session('a', 3.2, 12.5, { title: '<4359 리뷰>', cwd: '/repo', project: 'repo', subagents: 2, turns: 4, requests: 25, tokens: 3_000_000, byModel: [{ model: 'claude-opus-5.5', usd: 2.4, requests: 20, tokens: 1_000_000, turns: 1 }, { model: 'gpt-6.2-sol', usd: 0.8, requests: 5, tokens: 2_000_000, turns: 3 }] }),
    ...Array.from({ length: 7 }, (_, i) => session('id-' + i, 1, 1))
  ]
}
const snapshot = {
  generatedAt: NOW - 2000,
  day: '2026-12-01',
  workspace: { name: 'platform-poc', path: '/repo' },
  current: { ...today.sessions[0], usd: 12.5, today: 3.2, how: 'terminal' },
  periods: { today, week: { usd: 90, byModel: models, sessions: [session('a', 9, 12.5)] }, all: { usd: 120, byModel: models, sessions: [session('a', 12.5, 12.5)] } },
  rate: { krw: 1400, source: 'open.er-api.com', fetchedAt: NOW },
  days: [
    ...Array.from({ length: 5 }, (_, i) => ({ day: '2026-11-2' + (3 + i), usd: i, turns: i, requests: i, byModel: i ? [{ model: 'gpt-6.2-sol', usd: i, requests: i }] : [] })),
    { day: '2026-11-28', usd: 0, turns: 0, requests: 0, byModel: [] },
    { day: '2026-11-29', usd: 0, turns: 0, requests: 0, byModel: [] },
    { day: '2026-11-30', usd: 80, turns: 9, requests: 300, byModel: [{ model: 'claude-opus-5.5', usd: 60, requests: 200, tokens: 12_000_000, turns: 6 }, { model: 'gpt-6.2-sol', usd: 20, requests: 100, tokens: 3_000_000, turns: 3 }] },
    { day: '2026-12-01', usd: 40, turns: 5, requests: 60, byModel: [{ model: 'claude-opus-5.5', usd: 40, requests: 60 }] }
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

test('puts this session, then today with each model and its amount, above the tabs', () => {
  const html = render(snapshot, { tab: 'days' }, NOW)
  assert.ok(html.indexOf('이 세션') < html.indexOf('today-card'))
  assert.ok(html.indexOf('today-card') < html.indexOf('aria-label="보기"'))
  assert.ok(html.includes('&lt;4359 리뷰&gt;'))
  assert.ok(html.includes('세션 전체 · 오늘 $3.20'))
  assert.ok(html.includes('claude-opus-5.5 <b>$30.0</b>'), "today's legend names each model's amount")
  assert.ok(html.includes('mystery <b>$0.00</b>'), 'zero-cost models with requests still appear in the legend')
  assert.ok(html.includes('대화 5 · 요청 60'))
  assert.ok(html.includes('₩5.6만'))
  assert.ok(!html.includes('<footer>'))
})

test('shows five days at a time and pages through them', () => {
  const days = snapshot.days
  assert.deepEqual(dayWindow(days, {}), { start: 4, end: 8, last: 8 })
  assert.deepEqual(dayWindow(days, { dayEnd: 3 }), { start: 0, end: 4, last: 8 })
  assert.deepEqual(dayWindow(days, { dayEnd: -10 }), { start: 0, end: 4, last: 8 }, 'clamps at the oldest page')
  const html = daily(snapshot, hueOf(snapshot.periods.all.byModel), {})
  assert.equal((html.match(/data-day="/g) ?? []).length, 5)
  assert.ok(html.includes('11/27 – 12/1'))
  assert.ok(html.includes('data-shift="1" aria-label="다음 날짜" disabled'))
  assert.ok(!html.includes('data-shift="-1" aria-label="이전 날짜" disabled'))
  assert.ok(html.includes('최근 9일'))
  assert.ok(html.includes('style="height:100.0%"'), 'the biggest shown day fills the chart')
  assert.ok(html.includes('11/30 claude-opus-5.5 $60.0 (75.0%)'))
})

test('a picked day opens its model donut, today by default', () => {
  const hues = hueOf(snapshot.periods.all.byModel)
  assert.ok(daily(snapshot, hues, {}).includes('오늘 · 모델별'))
  const html = daily(snapshot, hues, { day: '2026-11-30' })
  assert.ok(html.includes('11/30 (월) · 모델별'))
  assert.ok(html.includes('data-day="2026-11-30" aria-pressed="true"'))
  assert.ok(html.includes('대화 9 · 요청 300'))
  assert.ok(html.includes('75.0% · 요청 200'))
  assert.ok(html.includes('class="slice" data-model="claude-opus-5.5"'), 'slices name their model for hover')
  assert.ok(html.includes('data-detail="claude-opus-5.5"'))
  assert.ok(html.includes('class="mrow pick" data-model="claude-opus-5.5"'), 'list rows hover like their slice')
  assert.ok(html.includes('대화 6 · 토큰 12.0M · 요청 200'), "hover shows the model's turns, tokens and requests")
  assert.ok(html.includes('class="detail shown" data-detail=""'), 'the whole day shows until a slice is hovered')
  const ring = donut([{ model: 'claude-opus-5.5', usd: 60 }, { model: 'gpt-6.2-sol', usd: 20 }], 80, hues, '11/30')
  assert.equal((ring.match(/stroke-dasharray/g) ?? []).length, 2)
  assert.ok(ring.includes('stroke-dasharray="74.000 26.000"'), '75% less the slice gap')
  assert.ok(ring.includes('aria-label="11/30: claude-opus-5.5 75.0%, gpt-6.2-sol 25.0%"'))
  assert.ok(donut([], 0, hues, 'x').includes('사용 없음'))
  const withZero = {
    ...snapshot,
    days: snapshot.days.map((entry) =>
      entry.day === '2026-11-30'
        ? { ...entry, byModel: [...entry.byModel, { model: 'deepseek-v4.1-flash', usd: 0, requests: 12, tokens: 500_000, turns: 2 }] }
        : entry
    )
  }
  const zeroHtml = daily(withZero, hueOf([...snapshot.periods.all.byModel, { model: 'deepseek-v4.1-flash' }]), { day: '2026-11-30' })
  assert.ok(zeroHtml.includes('data-detail="deepseek-v4.1-flash"'))
  assert.ok(zeroHtml.includes('class="mrow pick" data-model="deepseek-v4.1-flash"'))
  assert.ok(zeroHtml.includes('요청 12'))
})

test('groups sessions by project with turn and request counts', () => {
  const html = render(snapshot, { tab: 'sessions', period: 'today' }, NOW)
  assert.ok(html.includes('data-period="today" aria-pressed="true"'))
  assert.ok(html.indexOf('<span class="pname">misc</span>') < html.indexOf('<span class="pname">repo</span>'), 'biggest project first')
  assert.ok(html.includes('세션 7 · 대화 7 · 요청 21'), 'misc folds seven sessions')
  assert.ok(html.includes('대화 4 · 요청 25 · 세션 전체 $12.5 · 서브에이전트 2'))
  assert.ok(html.includes('data-project="misc"') && html.includes('나머지 4개 보기'))
  const open = render(snapshot, { tab: 'sessions', period: 'today', openProjects: ['misc'] }, NOW)
  assert.ok(!open.includes('나머지 4개 보기'))
  const all = render(snapshot, { tab: 'sessions', period: 'all' }, NOW)
  assert.ok(!all.includes('세션 전체 $'), 'no separate total when the period is everything')
})

test('only the selected session expands into model costs and unassigned requests', () => {
  const ui = { tab: 'sessions', period: 'today' }
  const collapsed = render(snapshot, ui, NOW)
  assert.ok(collapsed.includes('data-session="a" data-agent="codex" aria-expanded="false"'))
  assert.ok(!collapsed.includes('대화 턴별 추정 비용'))
  const model = { model: 'gpt-6.1-terra', effort: 'high', usd: 0.007, requests: 2, priced: true, input: 900, cached: 900, cacheSavingsUsd: 0.001 }
  const turn = { at: NOW, promptPreview: '이 <모델> 확인해줘', usd: model.usd, requests: 3, models: [model, { model: '<unknown>', effort: null, usd: 0, requests: 1, priced: false, input: 100, cached: 0 }] }
  const unassigned = { ...model, input: 100, cached: 0, usd: 0.01, cacheSavingsUsd: -0.002 }
  const expanded = render(snapshot, { ...ui, openSession: { agent: 'codex', id: 'a', data: { turns: [turn, turn], unassigned: [unassigned] }, limit: 1 } }, NOW)
  assert.ok(expanded.includes('data-session="a" data-agent="codex" aria-expanded="true"'))
  assert.ok(expanded.includes('gpt-6.1-terra · high'))
  assert.ok(expanded.includes('<div class="turn-prompt">이 &lt;모델&gt; 확인해줘</div>'))
  assert.equal((expanded.match(/class="turn-prompt/g) ?? []).length, 1, 'no input preview on the unassigned row')
  assert.ok(expanded.includes('요청 2 · $0.0070'))
  assert.ok(expanded.includes('$0.0070 · ₩10 (일부만)'))
  assert.ok(expanded.includes('요청 3 · 캐시 히트 90% · 캐시로 $0.0010 (₩1) · 12.5% 절감 (단가 확인분)'))
  assert.ok(expanded.includes('캐시 히트 0% · 캐시로 $0.0020 (₩3) · 25.0% 추가 비용'))
  assert.ok(expanded.includes('&lt;unknown&gt;') && expanded.includes('단가 없음'))
  assert.ok(expanded.includes('이전 대화 더 보기 (1개 남음)'))
  assert.ok(expanded.includes('턴 미분류'))
  assert.equal((expanded.match(/대화 턴별 추정 비용/g) ?? []).length, 1)
})

test('shows token-weighted cache hit rates in the donut, sessions and models', () => {
  const byModel = [
    { model: 'claude-opus-5.5', usd: 30, requests: 2, input: 900, cached: 900, cacheSavingsUsd: 12 },
    { model: 'gpt-6.2-sol', usd: 10, requests: 1, input: 100, cached: 0, cacheSavingsUsd: -2 }
  ]
  const day = { day: snapshot.day, usd: 40, requests: 3, byModel }
  const views = { ...snapshot, days: [day] }
  const chart = daily(views, hueOf(models), {})
  assert.ok(chart.includes('요청 3 · 캐시 히트 90%'))
  assert.ok(chart.includes('75.0% · 요청 2 · 캐시 히트 100%'))
  assert.ok(chart.includes('토큰 0 · 요청 2 · 캐시 히트 100%'), 'hover details include the rate')
  assert.ok(chart.includes('25.0% · 요청 1 · 캐시 히트 0%'), 'zero hits are not missing data')
  assert.ok(chart.includes('요청 3 · 캐시 히트 90% · 캐시로 $10.0 (₩1.4만) · 20.0% 절감'))
  assert.ok(chart.includes('캐시 히트 0% · 캐시로 $2.00 (₩2,800) · 25.0% 추가 비용'))

  const sessions = byModel.map((model, index) => session('cache-' + index, model.usd, model.usd, { project: 'same', byModel: [model] }))
  const period = { ...today, sessions, byModel: models.map((model) => ({ ...model, cacheSavingsUsd: byModel.find((part) => part.model === model.model)?.cacheSavingsUsd })) }
  const view = { ...snapshot, periods: { ...snapshot.periods, today: period } }
  const list = render(view, { tab: 'sessions', period: 'today' }, NOW)
  assert.ok(list.includes('세션 2 · 대화 2 · 요청 6 · 캐시 히트 90%'))
  assert.ok(list.includes('요청 3 · 캐시 히트 100%'))
  assert.ok(list.includes('요청 3 · 캐시 히트 0%'))
  assert.ok(list.includes('세션 2 · 대화 2 · 요청 6 · 캐시 히트 90% · 캐시로 $10.0 (₩1.4만) · 20.0% 절감'))
  assert.ok(list.includes('<div class="meta">캐시로 $10.0 (₩1.4만) · 20.0% 절감</div>'), 'today card shows net savings')
  assert.ok(render(view, { tab: 'models', period: 'today' }, NOW).includes('캐시 히트 80% · 출력 50 · 캐시로 $12.0 (₩1.7만) · 28.6% 절감'))
})

test('yesterday is next to today and shows only yesterday without opening the calendar', () => {
  const view = { ...snapshot, periods: { ...snapshot.periods, yesterday: {
    usd: 80, byModel: models, sessions: [session('z', 80, 90, { title: '어제 작업', project: 'repo' })]
  } } }
  const html = render(view, { tab: 'sessions', period: 'yesterday' }, NOW)
  assert.ok(html.includes('data-period="today" aria-pressed="false">오늘</button><button data-period="yesterday" aria-pressed="true">어제</button>'))
  assert.ok(html.includes('어제 작업'))
  assert.ok(!html.includes('id-0'))
  assert.ok(!html.includes('class="block calendar"'))
  assert.ok(render(snapshot, { tab: 'sessions', period: 'yesterday' }, NOW).includes('어제 기록된 사용량이 없어요.'))
})

test('models list average costs per request and per million input and output tokens', () => {
  const html = render(snapshot, { tab: 'models', period: 'today' }, NOW)
  assert.ok(html.includes('요청 60 · 사용 평균(추정): 요청당 $0.50'))
  assert.ok(html.includes('단가 없음'))
  assert.equal(countsOf({ turns: 0, requests: 2 }), '요청 2')
  const priced = { ...models[0], usd: 6, tokens: { input: 800_000, cached: 600_000, cacheWrite: 0, output: 200_000 }, listRates: { input: 1.5, cached: 0.075, output: 7.5 } }
  const averages = render({ ...snapshot, periods: { ...snapshot.periods, today: { ...snapshot.periods.today, byModel: [priced, models[1]] } } }, { tab: 'models', period: 'today' }, NOW)
  assert.ok(averages.includes('요청당 $0.10 · 100만 토큰당 $6.00'))
  assert.ok(averages.includes('사용 평균(추정): 요청당 $0.10'))
  assert.ok(averages.includes('공식 기본 단가(100만 토큰당): 입력 $1.50 · 캐시 읽기 $0.075 · 출력 $7.50'))
  assert.equal((averages.match(/공식 기본 단가\(100만 토큰당\)/g) ?? []).length, 1)
  assert.ok(!averages.includes('100만 토큰당 $0.0'))
  const tiny = render({ ...snapshot, periods: { ...snapshot.periods, today: { ...snapshot.periods.today, byModel: [{ ...models[0], usd: 0.3, requests: 146 }] } } }, { tab: 'models', period: 'today' }, NOW)
  assert.ok(tiny.includes('요청당 $0.0021'))
})

test('keeps one hue per model and draws 100% stacked bars', () => {
  const hues = hueOf(snapshot.periods.all.byModel)
  assert.equal(hues['claude-opus-5.5'], 'sky')
  assert.equal(hues['gpt-6.2-sol'], 'mint')
  const bar = modelBar([{ model: 'claude-opus-5.5', usd: 2.4 }, { model: 'gpt-6.2-sol', usd: 0.8 }], 3.2, hues)
  assert.ok(bar.includes('flex-grow:2.400000') && bar.includes('flex-grow:0.800000'))
  assert.ok(bar.includes('claude-opus-5.5 $2.40 (75.0%)'))
  assert.ok(modelBar([], 0, hues).includes('stack empty'))
  assert.equal(legend([], hues), '')
})

test('explains a fallback session, an empty period and a missing workspace', () => {
  assert.ok(render({ today: {} }, {}, NOW).includes('불러오는 중'))
  const newest = render({ ...snapshot, current: { ...snapshot.current, how: 'newest' } }, { tab: 'sessions', period: 'today' }, NOW)
  assert.ok(newest.includes('가장 최근에 활동한 세션'))
  const empty = { usd: 0, byModel: [], sessions: [] }
  const none = render({ ...snapshot, workspace: null, current: null, rate: null, periods: { today: empty, week: empty, all: empty } }, { tab: 'models', period: 'bogus' }, NOW)
  assert.ok(none.includes('선택한 작업공간이 없어요.'))
  assert.ok(none.includes('오늘 기록된 사용량이 없어요.'))
  assert.ok(none.includes('환율을 아직 받지 못했어요'))
})

test('switches the session bars between cost, tokens and turns', () => {
  assert.equal(figure(1_500_000, 'tokens'), '1.5M 토큰')
  assert.equal(figure(4, 'turns'), '대화 4')
  const cost = render(snapshot, { tab: 'sessions', period: 'today' }, NOW)
  assert.ok(cost.includes('data-measure="usd" aria-pressed="true"'))
  assert.ok(!render(snapshot, { tab: 'models', period: 'today' }, NOW).includes('data-measure'), 'only the session tab switches')

  const tokens = render(snapshot, { tab: 'sessions', period: 'today', measure: 'tokens' }, NOW)
  assert.ok(tokens.indexOf('<span class="pname">misc</span>') < tokens.indexOf('<span class="pname">repo</span>'), 'still in cost order while showing tokens')
  assert.ok(tokens.includes('data-sort="usd" aria-pressed="true"'))
  const byTokens = render(snapshot, { tab: 'sessions', period: 'today', measure: 'usd', sort: 'tokens' }, NOW)
  assert.ok(byTokens.indexOf('<span class="pname">repo</span>') < byTokens.indexOf('<span class="pname">misc</span>'), 'repo has more tokens than misc')
  assert.ok(byTokens.includes('<span class="amount">$3.20</span>'), 'sorting by tokens still shows cost')
  assert.ok(tokens.includes('<span class="amount">3.0M</span><span class="won">토큰</span>'))
  assert.ok(tokens.includes('gpt-6.2-sol 2.0M 토큰 (66.7%)'), 'segments follow token shares')
  assert.ok(tokens.includes('$3.20 · 대화 4 · 요청 25'), 'cost moves into the detail line')

  const turns = render(snapshot, { tab: 'sessions', period: 'today', measure: 'turns' }, NOW)
  assert.ok(turns.includes('<span class="amount">4</span><span class="won">대화</span>'))
  assert.ok(turns.includes('gpt-6.2-sol 대화 3 (75.0%)'))
  assert.ok(turns.includes('처음 답한 모델로'))
})

test('날짜별 picks one day from a calendar and lists that day’s sessions', () => {
  const html = render(snapshot, { tab: 'sessions', period: 'date' }, NOW)
  assert.ok(html.includes('data-period="date" aria-pressed="true">날짜별'))
  assert.ok(html.includes('캘린더에서 날짜를 골라 주세요.'))
  const cal = calendar(snapshot, { date: '2026-11-30' })
  assert.ok(cal.includes('2026년 11월'), "the picked day's month")
  assert.ok(cal.includes('data-date="2026-11-30" aria-pressed="true"'))
  assert.ok(cal.includes('class="cday picked used" data-date="2026-11-30"'), 'days with use carry a dot')
  assert.ok(cal.includes('data-date="2026-11-22" aria-pressed="false" title="읽어 둔 범위(최근 14일) 밖이에요" disabled'), 'days before the read range are disabled')
  assert.ok(cal.includes('data-month="2026-12" aria-label="다음 달">'), 'December holds today')
  assert.ok(cal.includes('data-month="2026-10" aria-label="이전 달" disabled'))
  assert.ok(calendar(snapshot, { month: '2026-12' }).includes('data-date="2026-12-02" aria-pressed="false" title="읽어 둔 범위(최근 14일) 밖이에요" disabled'), 'the future is disabled')

  const loading = render(snapshot, { tab: 'sessions', period: 'date', date: '2026-11-30' }, NOW)
  assert.ok(loading.includes('11/30 (월) 기록을 불러오는 중'))
  const day = { usd: 80, byModel: models, sessions: [session('z', 80, 90, { title: '11월 30일 작업', project: 'repo' })] }
  const loaded = render(snapshot, { tab: 'sessions', period: 'date', date: '2026-11-30', dayCost: { day: '2026-11-30', period: day } }, NOW)
  assert.ok(loaded.includes('11월 30일 작업'))
  assert.ok(loaded.includes('<span class="flabel">11/30 (월)</span><span class="amount">$80.0</span>'))
  const stale = render(snapshot, { tab: 'sessions', period: 'date', date: '2026-11-29', dayCost: { day: '2026-11-30', period: day } }, NOW)
  assert.ok(!stale.includes('11월 30일 작업'), 'an answer for another day is not shown')
})
