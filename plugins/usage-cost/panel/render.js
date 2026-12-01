// Pure rendering for the cost panel: snapshot in, markup out. Tested in Node.

const HUES = ['sky', 'lavender', 'mint', 'peach', 'pink', 'aqua', 'sage', 'coral']

export const PERIODS = [
  ['today', '오늘'],
  ['week', '7일'],
  ['all', '최근 14일'],
  ['date', '날짜별']
]

export function escape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function usd(value) {
  if (value >= 1000) return '$' + Math.round(value).toLocaleString('en-US')
  if (value >= 100) return '$' + value.toFixed(0)
  if (value >= 10) return '$' + value.toFixed(1)
  return '$' + value.toFixed(2)
}

export function krw(value, rate) {
  if (!rate) return ''
  const won = value * rate
  if (won >= 10000) return '₩' + (won / 10000).toFixed(won >= 1000000 ? 0 : 1) + '만'
  return '₩' + Math.round(won).toLocaleString('ko-KR')
}

export function ago(at, now) {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 60) return seconds + '초 전'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return minutes + '분 전'
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours + '시간 전'
  return Math.round(hours / 24) + '일 전'
}

function compact(value) {
  if (value >= 1e9) return (value / 1e9).toFixed(1) + 'B'
  if (value >= 1e6) return (value / 1e6).toFixed(1) + 'M'
  if (value >= 1e3) return (value / 1e3).toFixed(1) + 'k'
  return String(value)
}

/** A session without a title reads as its folder and a short id. */
export function nameOf(session) {
  if (session.title) return session.title
  const folder = session.cwd ? session.cwd.replace(/\/+$/, '').split('/').pop() : null
  return (folder ? folder + ' · ' : '') + session.id.slice(0, 8)
}

/** codex · gpt-6.2-sol · medium */
export function runOf(session) {
  return [session.agent, session.model, session.effort].filter(Boolean).join(' · ')
}

function amount(value, rate, big) {
  const won = krw(value, rate)
  return '<span class="amount' + (big ? ' big' : '') + '">' + usd(value) + '</span>' + (won ? '<span class="won">' + won + '</span>' : '')
}

/** A stable hue per model so the bar and the list match. */
export function hueOf(models) {
  const map = {}
  models.forEach((model, index) => {
    map[model.model] = HUES[index % HUES.length]
  })
  return map
}

/** The share of a part, as a percent with one decimal. */
function share(part, total) {
  return total ? ((part / total) * 100).toFixed(1) + '%' : '0%'
}

/**
 * A 100% stacked bar: the full width is the total, each model a segment sized by its share, with a
 * 2px gap between segments. Hovering a segment names the model, its cost and share.
 */
/** What the session bars add up: cost, tokens (input with cache, plus output) or the user's turns. */
export const MEASURES = [
  ['usd', '비용'],
  ['tokens', '토큰'],
  ['turns', '대화']
]

const measureOf = (name) => (MEASURES.some(([key]) => key === name) ? name : 'usd')

/** One value in a measure: $2.40, 12.3M 토큰, 대화 4. */
export function figure(value, measure) {
  if (measure === 'tokens') return compact(value) + ' 토큰'
  if (measure === 'turns') return '대화 ' + value.toLocaleString('en-US')
  return usd(value)
}

/**
 * A 100% stacked bar: the full width is the total, each model a segment sized by its share of the
 * measure, with a 2px gap between segments. Hovering a segment names the model, its value and share.
 */
export function modelBar(models, total, hues, label = '모델별 비용 비율', measure = 'usd') {
  const parts = models.filter((model) => (model[measure] ?? 0) > 0)
  if (!total || !parts.length) return '<div class="stack empty" aria-hidden="true"></div>'
  const segments = parts
    .map((model) => {
      const value = model[measure]
      const tip = model.model + ' ' + figure(value, measure) + ' (' + share(value, total) + ')'
      return '<span class="seg hue-' + (hues[model.model] ?? 'idle') + '" style="flex-grow:' + value.toFixed(6) + '" title="' + escape(tip) + '"></span>'
    })
    .join('')
  const summary = parts.map((model) => model.model + ' ' + share(model[measure], total)).join(', ')
  return '<div class="stack" role="img" aria-label="' + escape(label + ': ' + summary) + '">' + segments + '</div>'
}

/** Every model with its colour, in the same order the bars stack them. */
export function legend(models, hues) {
  if (!models.length) return ''
  return (
    '<div class="legend">' +
    models.map((model) => '<span class="key"><span class="dot hue-' + (hues[model.model] ?? 'idle') + '"></span>' + escape(model.model) + '</span>').join('') +
    '</div>'
  )
}


/** 대화 12 · 요청 340 */
export function countsOf(item) {
  const parts = []
  if (item.turns) parts.push('대화 ' + item.turns.toLocaleString('en-US'))
  if (item.requests) parts.push('요청 ' + item.requests.toLocaleString('en-US'))
  return parts.join(' · ')
}

/** The legend with each model's amount, for a single total such as today. */
function amountLegend(models, hues) {
  const parts = models.filter((model) => model.usd > 0)
  if (!parts.length) return ''
  return '<div class="legend">' + parts.map((model) => '<span class="key"><span class="dot hue-' + (hues[model.model] ?? 'idle') + '"></span>' + escape(model.model) + ' <b>' + usd(model.usd) + '</b></span>').join('') + '</div>'
}

function current(snapshot, now) {
  const session = snapshot.current
  const rate = snapshot.rate?.krw
  if (!snapshot.workspace) return '<section class="block"><h2>이 세션</h2><p class="note">선택한 작업공간이 없어요.</p></section>'
  if (!session) {
    return '<section class="block"><h2>이 세션</h2><p class="note">' + escape(snapshot.workspace.name) + '에서 기록된 세션이 없어요.</p></section>'
  }
  let html = '<section class="block current"><h2>이 세션</h2>'
  html += '<div class="title">' + escape(nameOf(session)) + '</div>'
  html += '<div class="figure">' + amount(session.usd, rate, true) + '</div>'
  const meta = [runOf(session), '세션 전체 · 오늘 ' + usd(session.today)]
  if (session.subagents) meta.push('서브에이전트 ' + session.subagents)
  if (session.lastAt) meta.push(ago(session.lastAt, now))
  html += '<div class="meta">' + escape(meta.join(' · ')) + '</div>'
  if (session.how === 'newest') html += '<div class="meta">Orca 터미널 세션이 아니라 이 작업공간에서 가장 최근에 활동한 세션이에요.</div>'
  return html + '</section>'
}

function today(snapshot, hues, now) {
  const period = snapshot.periods.today
  const rate = snapshot.rate?.krw
  const entry = (snapshot.days ?? []).find((day) => day.day === snapshot.day)
  let html = '<section class="block today-card"><div class="fline"><span class="flabel">오늘 ' + escape(snapshot.day.slice(5).replace('-', '/')) + '</span>' + amount(period.usd, rate, true) + '</div>'
  html += modelBar(period.byModel, period.usd, hues, '오늘 모델별 비율')
  html += amountLegend(period.byModel, hues)
  const meta = [entry ? countsOf(entry) : '', snapshot.rate ? '환율 ₩' + Math.round(snapshot.rate.krw).toLocaleString('ko-KR') : '환율을 아직 받지 못했어요', '갱신 ' + ago(snapshot.generatedAt, now)]
  return html + '<div class="meta">' + escape(meta.filter(Boolean).join(' · ')) + '</div></section>'
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
export const VISIBLE_DAYS = 5

function dayLabel(key) {
  const [, month, date] = key.split('-')
  return Number(month) + '/' + Number(date)
}

function dayName(key, todayKey) {
  if (key === todayKey) return '오늘'
  return dayLabel(key) + ' (' + WEEKDAYS[new Date(key + 'T00:00:00Z').getUTCDay()] + ')'
}

/** A donut of the models' shares, 2 units of gap between slices, starting at 12 o'clock. */
export function donut(models, total, hues, label) {
  const parts = models.filter((model) => model.usd > 0)
  const ring = '<circle class="donut-track" cx="21" cy="21" r="15.915" />'
  if (!total || !parts.length) return '<svg class="donut" viewBox="0 0 42 42" role="img" aria-label="' + escape(label) + ': 사용 없음">' + ring + '</svg>'
  const gap = parts.length > 1 ? 1 : 0
  let start = 0
  const slices = parts
    .map((model) => {
      const length = (model.usd / total) * 100
      const shown = Math.max(length - gap, 0.4)
      const slice = '<circle class="slice" data-model="' + escape(model.model) + '" cx="21" cy="21" r="15.915" stroke="var(--' + (hues[model.model] ?? 'track') + ')" stroke-dasharray="' + shown.toFixed(3) + ' ' + (100 - shown).toFixed(3) + '" stroke-dashoffset="' + (25 - start).toFixed(3) + '"><title>' + escape(model.model + ' ' + usd(model.usd) + ' (' + share(model.usd, total) + ')') + '</title></circle>'
      start += length
      return slice
    })
    .join('')
  const summary = parts.map((model) => model.model + ' ' + share(model.usd, total)).join(', ')
  return '<svg class="donut" viewBox="0 0 42 42" role="img" aria-label="' + escape(label + ': ' + summary) + '">' + ring + slices + '</svg>'
}

/** The window of VISIBLE_DAYS days ending at ui.dayEnd (an index into days; defaults to today). */
export function dayWindow(days, ui) {
  const last = days.length - 1
  const end = Math.min(last, Math.max(Math.min(VISIBLE_DAYS, days.length) - 1, Number.isInteger(ui.dayEnd) ? ui.dayEnd : last))
  return { start: Math.max(0, end - VISIBLE_DAYS + 1), end, last }
}

/** Five days at a time, stacked by model; a picked day opens its model donut. */
export function daily(snapshot, hues, ui) {
  const days = snapshot.days ?? []
  if (!days.length) return '<p class="note">날짜별 기록이 없어요.</p>'
  const rate = snapshot.rate?.krw
  const { start, end, last } = dayWindow(days, ui)
  const shown = days.slice(start, end + 1)
  const picked = shown.find((entry) => entry.day === ui.day) ?? shown[shown.length - 1]
  const max = Math.max(...shown.map((entry) => entry.usd), 0.01)
  const total = days.reduce((sum, entry) => sum + entry.usd, 0)
  const active = days.filter((entry) => entry.usd > 0)
  const order = snapshot.periods.all.byModel.map((model) => model.model)

  let html = '<section class="block"><h2>날짜별 · 전체 세션 합계</h2>'
  html += '<div class="fline"><span class="flabel">최근 ' + days.length + '일</span>' + amount(total, rate, false) + '</div>'
  if (active.length) html += '<div class="meta">하루 평균 ' + usd(total / active.length) + ' (사용한 ' + active.length + '일 기준)</div>'
  const used = new Set(shown.flatMap((entry) => entry.byModel.filter((model) => model.usd > 0).map((model) => model.model)))
  html += '<div class="daynav"><button class="nav" data-shift="-1" aria-label="이전 날짜"' + (start === 0 ? ' disabled' : '') + '>‹</button>'
  html += '<span class="range">' + dayLabel(shown[0].day) + ' – ' + dayLabel(shown[shown.length - 1].day) + '</span>'
  html += '<button class="nav" data-shift="1" aria-label="다음 날짜"' + (end === last ? ' disabled' : '') + '>›</button></div>'
  html += '<div class="chart" role="group" aria-label="하루 비용, 모델별로 쌓음. 날짜를 누르면 모델별 도넛이 열려요">'
  for (const entry of shown) {
    const height = (entry.usd / max) * 100
    const parts = entry.byModel.filter((model) => model.usd > 0).sort((a, b) => order.indexOf(a.model) - order.indexOf(b.model))
    const segments = parts
      .map((model) => '<span class="hue-' + (hues[model.model] ?? 'idle') + '" style="flex-grow:' + model.usd.toFixed(6) + '" title="' + escape(dayLabel(entry.day) + ' ' + model.model + ' ' + usd(model.usd) + ' (' + share(model.usd, entry.usd) + ')') + '"></span>')
      .join('')
    const classes = ['col', entry.day === snapshot.day ? 'today' : '', entry === picked ? 'picked' : ''].filter(Boolean).join(' ')
    html += '<button class="' + classes + '" data-day="' + entry.day + '" aria-pressed="' + (entry === picked) + '" title="' + escape(dayName(entry.day, snapshot.day) + ' ' + usd(entry.usd)) + '">'
    html += '<span class="value">' + (entry.usd ? usd(entry.usd) : '') + '</span>'
    html += '<span class="bar" style="height:' + height.toFixed(1) + '%">' + segments + '</span>'
    html += '<span class="tick">' + (entry.day === snapshot.day ? '오늘' : dayLabel(entry.day)) + '</span></button>'
  }
  html += '</div>'
  html += legend(snapshot.periods.all.byModel.filter((model) => used.has(model.model)), hues)
  html += '</section>'

  html += '<section class="block"><h2>' + escape(dayName(picked.day, snapshot.day)) + ' · 모델별</h2>'
  html += '<div class="donut-wrap">' + donut(picked.byModel, picked.usd, hues, dayName(picked.day, snapshot.day) + ' 모델별 비율')
  // The whole day shows by default; hovering a slice swaps in that model's figures.
  html += '<div class="donut-sum"><div class="detail shown" data-detail="">' + amount(picked.usd, rate, true) + '<div class="meta">' + escape(countsOf(picked) || '사용 없음') + '</div></div>'
  for (const model of picked.byModel.filter((item) => item.usd > 0)) {
    html += '<div class="detail" data-detail="' + escape(model.model) + '"><div class="dname"><span class="dot hue-' + (hues[model.model] ?? 'idle') + '"></span>' + escape(model.model) + ' <span class="share">' + share(model.usd, picked.usd) + '</span></div>'
    html += amount(model.usd, rate, true)
    html += '<div class="meta">대화 ' + (model.turns ?? 0).toLocaleString('en-US') + ' · 토큰 ' + compact(model.tokens ?? 0) + ' · 요청 ' + (model.requests ?? 0).toLocaleString('en-US') + '</div></div>'
  }
  html += '</div></div>'
  html += '<div class="rows">'
  for (const model of picked.byModel.filter((item) => item.usd > 0)) {
    html += '<div class="mrow pick" data-model="' + escape(model.model) + '"><span class="dot hue-' + (hues[model.model] ?? 'idle') + '"></span><span class="mname">' + escape(model.model) + ' <span class="share">' + share(model.usd, picked.usd) + ' · 요청 ' + model.requests.toLocaleString('en-US') + '</span></span>' + amount(model.usd, rate, false) + '</div>'
  }
  return html + '</div></section>'
}

function periodTabs(key) {
  return '<nav class="tabs small" aria-label="기간">' + PERIODS.map(([name, text]) => '<button data-period="' + name + '" aria-pressed="' + (name === key) + '">' + text + '</button>').join('') + '</nav>'
}

/**
 * A month calendar for picking one day. Days outside what was read are disabled; days with use get
 * a dot. ui.month (YYYY-MM) is the month shown, else the picked day's, else today's.
 */
export function calendar(snapshot, ui) {
  const days = snapshot.days ?? []
  const used = new Map(days.map((entry) => [entry.day, entry.usd]))
  const first = days[0]?.day ?? snapshot.day
  const month = /^\d{4}-\d{2}$/.test(ui.month ?? '') ? ui.month : (ui.date ?? snapshot.day).slice(0, 7)
  const [year, mon] = month.split('-').map(Number)
  const start = new Date(Date.UTC(year, mon - 1, 1))
  const count = new Date(Date.UTC(year, mon, 0)).getUTCDate()
  const shift = (delta) => new Date(Date.UTC(year, mon - 1 + delta, 1)).toISOString().slice(0, 7)
  const canBack = shift(-1) >= first.slice(0, 7)
  const canNext = shift(1) <= snapshot.day.slice(0, 7)
  let html = '<section class="block calendar"><div class="calhead">'
  html += '<button class="nav" data-month="' + shift(-1) + '" aria-label="이전 달"' + (canBack ? '' : ' disabled') + '>‹</button>'
  html += '<span class="range">' + year + '년 ' + mon + '월</span>'
  html += '<button class="nav" data-month="' + shift(1) + '" aria-label="다음 달"' + (canNext ? '' : ' disabled') + '>›</button></div>'
  html += '<div class="calgrid" role="grid">' + WEEKDAYS.map((name) => '<span class="wd">' + name + '</span>').join('')
  for (let blank = 0; blank < start.getUTCDay(); blank++) html += '<span></span>'
  for (let date = 1; date <= count; date++) {
    const key = month + '-' + String(date).padStart(2, '0')
    const inRange = key >= first && key <= snapshot.day
    const spent = used.get(key) ?? 0
    const classes = ['cday', key === ui.date ? 'picked' : '', key === snapshot.day ? 'today' : '', spent > 0 ? 'used' : ''].filter(Boolean).join(' ')
    const tip = inRange ? dayLabel(key) + ' ' + usd(spent) : '읽어 둔 범위(최근 14일) 밖이에요'
    html += '<button class="' + classes + '" data-date="' + key + '" aria-pressed="' + (key === ui.date) + '" title="' + escape(tip) + '"' + (inRange ? '' : ' disabled') + '>' + date + '</button>'
  }
  return html + '</div></section>'
}

function switcher(label, data, current) {
  return '<span class="switch"><span class="switch-label">' + label + '</span><nav class="segmented" aria-label="' + label + '">' + MEASURES.map(([key, text]) => '<button data-' + data + '="' + key + '" aria-pressed="' + (key === current) + '">' + text + '</button>').join('') + '</nav></span>'
}

const PER_PROJECT = 3

/** Sessions grouped by project, biggest project first, each with its model bar and counts. */
/** The headline figure of a row: cost with won, or a count with its unit. */
function headline(value, measure, rate) {
  if (measure === 'usd') return amount(value, rate, false)
  if (measure === 'tokens') return '<span class="amount">' + compact(value) + '</span><span class="won">토큰</span>'
  return '<span class="amount">' + value.toLocaleString('en-US') + '</span><span class="won">대화</span>'
}

/** Sessions grouped by project, biggest project first in the chosen measure, each with its model bar and counts. */
export function sessions(snapshot, period, hues, ui, now) {
  const list = period.sessions
  if (!list.length) return ''
  const rate = snapshot.rate?.krw
  const measure = measureOf(ui.measure)
  const valueOf = (item) => item[measure] ?? 0
  // Order stays put while the measure changes, so rows can be compared; it changes only with ui.sort.
  const sort = measureOf(ui.sort)
  const rank = (a, b) => (b[sort] ?? 0) - (a[sort] ?? 0) || b.usd - a.usd
  const groups = new Map()
  for (const session of list) {
    const name = session.project ?? '(폴더 없음)'
    const group = groups.get(name) ?? { name, usd: 0, tokens: 0, turns: 0, requests: 0, sessions: [], models: new Map() }
    for (const key of ['usd', 'tokens', 'turns', 'requests']) group[key] += session[key] ?? 0
    group.sessions.push(session)
    for (const model of session.byModel ?? []) {
      const entry = group.models.get(model.model) ?? { model: model.model, usd: 0, tokens: 0, turns: 0 }
      for (const key of ['usd', 'tokens', 'turns']) entry[key] += model[key] ?? 0
      group.models.set(model.model, entry)
    }
    groups.set(name, group)
  }
  const open = new Set(ui.openProjects ?? [])
  const unit = MEASURES.find(([key]) => key === measure)[1]
  let html = ''
  const used = snapshot.periods.all.byModel.filter((model) => list.some((session) => (session.byModel ?? []).some((part) => part.model === model.model && (part[measure] ?? 0) > 0)))
  html += legend(used, hues)
  if (measure === 'turns') html += '<p class="note">대화는 그 대화에서 처음 답한 모델로 세요. 서브에이전트에게 준 지시는 대화로 세지 않아요.</p>'
  for (const group of [...groups.values()].sort(rank)) {
    const models = [...group.models.values()].sort((a, b) => valueOf(b) - valueOf(a))
    html += '<section class="block project"><div class="sline"><span class="pname">' + escape(group.name) + '</span>' + headline(valueOf(group), measure, rate) + '</div>'
    html += modelBar(models, valueOf(group), hues, group.name + ' 모델별 ' + unit + ' 비율', measure)
    const counts = measure === 'usd' ? countsOf(group) : [usd(group.usd), measure === 'turns' ? compact(group.tokens) + ' 토큰' : countsOf(group)].join(' · ')
    html += '<div class="meta">세션 ' + group.sessions.length + ' · ' + escape(counts) + '</div><div class="rows">'
    const ordered = [...group.sessions].sort(rank)
    const shown = open.has(group.name) ? ordered : ordered.slice(0, PER_PROJECT)
    for (const session of shown) {
      const mine = snapshot.current && snapshot.current.agent === session.agent && snapshot.current.id === session.id
      html += '<div class="srow' + (mine ? ' mine' : '') + '">'
      html += '<div class="sline"><span class="sname">' + escape(nameOf(session)) + '</span>' + headline(valueOf(session), measure, rate) + '</div>'
      html += modelBar(session.byModel ?? [], valueOf(session), hues, nameOf(session) + ' 모델별 ' + unit + ' 비율', measure)
      const whole = ui.period !== 'all' && session.total > session.usd + 0.005 ? '세션 전체 ' + usd(session.total) : null
      const others = measure === 'usd' ? [countsOf(session), whole] : measure === 'tokens' ? [usd(session.usd), countsOf(session)] : [usd(session.usd), compact(session.tokens ?? 0) + ' 토큰', session.requests ? '요청 ' + session.requests.toLocaleString('en-US') : null]
      const rest = [...others, session.subagents ? '서브에이전트 ' + session.subagents : null, ago(session.lastAt, now)].filter(Boolean).join(' · ')
      html += '<div class="meta"><span class="run">' + escape(runOf(session)) + '</span> · ' + escape(rest) + '</div></div>'
    }
    html += '</div>'
    if (group.sessions.length > shown.length) html += '<button class="link" data-project="' + escape(group.name) + '">나머지 ' + (group.sessions.length - shown.length) + '개 보기</button>'
    html += '</section>'
  }
  return html
}

/** Small per-request costs keep two significant digits: $0.0021. */
function perRequest(value) {
  return value >= 0.01 ? usd(value) : '$' + value.toPrecision(2)
}

export function models(snapshot, period, hues) {
  const list = period.byModel
  if (!list.length) return ''
  const rate = snapshot.rate?.krw
  let html = '<section class="block">' + modelBar(list, period.usd, hues, '기간 전체 모델별 비율') + '<div class="rows">'
  for (const model of list) {
    const hit = model.tokens.input ? Math.round((model.tokens.cached / model.tokens.input) * 100) : 0
    html += '<div class="mrow"><span class="dot hue-' + (hues[model.model] ?? 'idle') + '"></span><span class="mname">' + escape(model.model) + (model.priced ? '' : ' <em>단가 없음</em>') + ' <span class="share">' + share(model.usd, period.usd) + '</span></span>' + amount(model.usd, rate, false) + '</div>'
    const each = model.requests ? ' · 요청당 ' + perRequest(model.usd / model.requests) : ''
    html += '<div class="meta indent">요청 ' + (model.requests ?? 0).toLocaleString('en-US') + each + '</div>'
    html += '<div class="meta indent">입력 ' + compact(model.tokens.input) + ' · 캐시 ' + hit + '% · 출력 ' + compact(model.tokens.output) + '</div>'
  }
  return html + '</div></section>'
}

export const TABS = [
  ['days', '날짜별'],
  ['sessions', '세션별'],
  ['models', '모델별']
]

/** ui: { tab, period, date, month, dayCost, measure, sort, dayEnd, day, openProjects } */
export function render(snapshot, ui, now = Date.now()) {
  // A worker from an older version may still answer with another shape while Orca reloads it.
  if (!snapshot || !snapshot.periods) return '<main class="body"><p class="note">불러오는 중…</p></main>'
  const tab = TABS.some(([name]) => name === ui.tab) ? ui.tab : 'days'
  const key = PERIODS.some(([name]) => name === ui.period) ? ui.period : 'today'
  // A picked day is fetched from the worker into ui.dayCost; until then the panel says it is loading.
  const dated = key === 'date' && ui.date && ui.dayCost?.day === ui.date ? ui.dayCost.period : null
  const empty = { usd: 0, byModel: [], sessions: [] }
  const period = key === 'date' ? dated ?? empty : snapshot.periods[key]
  const label = key === 'date' ? (ui.date ? dayName(ui.date, snapshot.day) : '고른 날짜에') : PERIODS.find(([name]) => name === key)[1]
  const hues = hueOf(snapshot.periods.all.byModel)
  let body = '<header><h1>Usage Cost</h1><button class="ghost" data-refresh>새로고침</button></header>'
  if (snapshot.error) body += '<div class="alert">' + escape(snapshot.error) + '</div>'
  body += current(snapshot, now)
  body += today(snapshot, hues, now)
  body += '<nav class="tabs main" aria-label="보기">' + TABS.map(([name, text]) => '<button data-tab="' + name + '" aria-pressed="' + (name === tab) + '">' + text + '</button>').join('') + '</nav>'
  if (tab === 'days') body += daily(snapshot, hues, ui)
  else {
    body += '<div class="toolbar">' + periodTabs(key) + '</div>'
    if (tab === 'sessions') body += '<div class="toolbar switches">' + switcher('표시', 'measure', measureOf(ui.measure)) + switcher('정렬', 'sort', measureOf(ui.sort)) + '</div>'
    if (key === 'date') {
      body += calendar(snapshot, ui)
      if (ui.date && !dated) body += '<p class="note">' + escape(label) + ' 기록을 불러오는 중…</p>'
      else if (!ui.date) body += '<p class="note">캘린더에서 날짜를 골라 주세요.</p>'
      else if (dated) body += '<div class="fline picked-day"><span class="flabel">' + escape(label) + '</span>' + amount(dated.usd, snapshot.rate?.krw, false) + '</div>'
    }
    if (!period.sessions.length && (key !== 'date' || dated)) body += '<p class="note">' + escape(label) + ' 기록된 사용량이 없어요.</p>'
    body += tab === 'sessions' ? sessions(snapshot, period, hues, ui, now) : models(snapshot, period, hues)
  }
  if (snapshot.unpriced.length) body += '<p class="note">단가가 없어 0으로 센 모델: ' + escape(snapshot.unpriced.join(', ')) + '</p>'
  body += '<p class="note">API 정가로 환산한 값이에요. 실제 청구나 9router 같은 다른 도구와 금액이 다를 수 있어요. 대화는 사용자가 보낸 요청, 요청은 모델 API 호출 수예요. 최근 14일 안에 활동한 세션만 읽어요.' + (snapshot.rate ? ' 환율 출처 ' + escape(snapshot.rate.source) + '.' : '') + '</p>'
  return '<main class="body">' + body + '</main>'
}

