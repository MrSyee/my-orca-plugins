// Pure rendering for the cost panel: snapshot in, markup out. Tested in Node.

const HUES = ['sky', 'lavender', 'mint', 'peach', 'pink', 'aqua', 'sage', 'coral']

export const PERIODS = [
  ['today', '오늘'],
  ['week', '7일'],
  ['all', '최근 14일']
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

function modelBar(models, total, hues) {
  if (!total) return ''
  const segments = models
    .filter((model) => model.usd > 0)
    .map((model) => '<span class="seg hue-' + hues[model.model] + '" style="width:' + ((model.usd / total) * 100).toFixed(2) + '%" title="' + escape(model.model) + '"></span>')
    .join('')
  return '<div class="stack" role="img" aria-label="모델별 비용 비율">' + segments + '</div>'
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

function sessions(snapshot, period, ui, now) {
  const list = period.sessions
  if (!list.length) return ''
  const rate = snapshot.rate?.krw
  const shown = ui.allSessions ? list : list.slice(0, 6)
  const max = list[0].usd || 1
  let html = '<section class="block"><h2>세션</h2><div class="rows">'
  for (const session of shown) {
    const mine = snapshot.current && snapshot.current.agent === session.agent && snapshot.current.id === session.id
    html += '<div class="srow' + (mine ? ' mine' : '') + '">'
    html += '<div class="sline"><span class="sname">' + escape(nameOf(session)) + '</span>' + amount(session.usd, rate, false) + '</div>'
    html += '<div class="meter"><span class="fill hue-' + (mine ? 'lavender' : 'sky') + '" style="width:' + Math.max(2, (session.usd / max) * 100).toFixed(1) + '%"></span></div>'
    const whole = ui.period !== 'all' && session.total > session.usd + 0.005 ? '세션 전체 ' + usd(session.total) : null
    html += '<div class="meta"><span class="run">' + escape(runOf(session)) + '</span> · ' + escape([whole, session.subagents ? '서브에이전트 ' + session.subagents : null, ago(session.lastAt, now)].filter(Boolean).join(' · ')) + '</div>'
    html += '</div>'
  }
  html += '</div>'
  if (list.length > shown.length) html += '<button class="link" data-more>나머지 ' + (list.length - shown.length) + '개 보기</button>'
  return html + '</section>'
}

function models(snapshot, period, hues) {
  const list = period.byModel
  if (!list.length) return ''
  const rate = snapshot.rate?.krw
  let html = '<section class="block"><h2>모델별</h2>' + modelBar(list, period.usd, hues) + '<div class="rows">'
  for (const model of list) {
    const hit = model.tokens.input ? Math.round((model.tokens.cached / model.tokens.input) * 100) : 0
    html += '<div class="mrow"><span class="dot hue-' + hues[model.model] + '"></span><span class="mname">' + escape(model.model) + (model.priced ? '' : ' <em>단가 없음</em>') + '</span>' + amount(model.usd, rate, false) + '</div>'
    html += '<div class="meta indent">입력 ' + compact(model.tokens.input) + ' · 캐시 ' + hit + '% · 출력 ' + compact(model.tokens.output) + '</div>'
  }
  return html + '</div></section>'
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']

function dayLabel(key) {
  const [, month, date] = key.split('-')
  return Number(month) + '/' + Number(date)
}

/** Every session added together per day: stacked bars by model, then the daily list. */
export function daily(snapshot, hues, ui) {
  const days = snapshot.days ?? []
  if (!days.length) return ''
  const rate = snapshot.rate?.krw
  const max = Math.max(...days.map((entry) => entry.usd), 0.01)
  const total = days.reduce((sum, entry) => sum + entry.usd, 0)
  const active = days.filter((entry) => entry.usd > 0)
  let html = '<section class="block"><h2>날짜별 · 전체 세션 합계</h2>'
  html += '<div class="fline daily-sum"><span class="flabel">최근 ' + days.length + '일</span>' + amount(total, rate, false) + '</div>'
  if (active.length) html += '<div class="meta">하루 평균 ' + usd(total / active.length) + ' (사용한 ' + active.length + '일 기준)</div>'
  html += '<div class="chart" role="img" aria-label="최근 ' + days.length + '일 하루 비용">'
  for (const entry of days) {
    const height = (entry.usd / max) * 100
    const today = entry.day === snapshot.day
    const segments = entry.byModel
      .filter((model) => model.usd > 0)
      .map((model) => '<span class="hue-' + (hues[model.model] ?? 'idle') + '" style="flex-basis:' + ((model.usd / entry.usd) * 100).toFixed(2) + '%"></span>')
      .join('')
    html += '<div class="col' + (today ? ' today' : '') + '" title="' + escape(dayLabel(entry.day) + ' ' + usd(entry.usd)) + '">'
    html += '<div class="bar" style="height:' + height.toFixed(1) + '%">' + segments + '</div>'
    html += '<span class="tick">' + (today ? '오늘' : Number(entry.day.slice(8))) + '</span></div>'
  }
  html += '</div><div class="rows dlist">'
  const list = [...days].reverse().filter((entry) => entry.usd > 0)
  const shown = ui.allDays ? list : list.slice(0, 7)
  for (const entry of shown) {
    const weekday = WEEKDAYS[new Date(entry.day + 'T00:00:00Z').getUTCDay()]
    const label = entry.day === snapshot.day ? '오늘' : dayLabel(entry.day) + ' (' + weekday + ')'
    html += '<div class="mrow"><span class="mname">' + label + '</span>' + amount(entry.usd, rate, false) + '</div>'
  }
  html += '</div>'
  if (list.length > shown.length) html += '<button class="link" data-days>나머지 ' + (list.length - shown.length) + '일 보기</button>'
  return html + '</section>'
}

/** ui: { allSessions: boolean, period: 'today' | 'week' | 'all' } */
export function render(snapshot, ui, now = Date.now()) {
  // A worker from an older version may still answer with another shape while Orca reloads it.
  if (!snapshot || !snapshot.periods) return '<main class="body"><p class="note">불러오는 중…</p></main>'
  const key = PERIODS.some(([name]) => name === ui.period) ? ui.period : 'today'
  const period = snapshot.periods[key]
  const label = PERIODS.find(([name]) => name === key)[1]
  const hues = hueOf(snapshot.periods.all.byModel)
  const rate = snapshot.rate?.krw
  let body = '<header><h1>Usage Cost</h1><button class="ghost" data-refresh>새로고침</button></header>'
  if (snapshot.error) body += '<div class="alert">' + escape(snapshot.error) + '</div>'
  body += current(snapshot, now)
  body += daily(snapshot, hues, ui)
  body += '<nav class="tabs" aria-label="기간">' + PERIODS.map(([name, text]) => '<button data-period="' + name + '" aria-pressed="' + (name === key) + '">' + text + '</button>').join('') + '</nav>'
  if (!period.sessions.length) body += '<p class="note">' + label + ' 기록된 사용량이 없어요.</p>'
  body += sessions(snapshot, period, ui, now)
  body += models(snapshot, period, hues)
  if (snapshot.unpriced.length) body += '<p class="note">단가가 없어 0으로 센 모델: ' + escape(snapshot.unpriced.join(', ')) + '</p>'
  body += '<p class="note">API 정가로 환산한 값이에요. Copilot 같은 구독 요금의 실제 청구와는 달라요. 9router 같은 다른 도구와도 단가 기준이 달라 금액이 다를 수 있어요. 최근 14일 안에 활동한 세션만 읽어요.</p>'

  const today = snapshot.periods.today
  let foot = '<footer><div class="fline"><span class="flabel">오늘 ' + escape(snapshot.day.slice(5).replace('-', '/')) + '</span>' + amount(today.usd, rate, true) + '</div>'
  foot += modelBar(today.byModel, today.usd, hues)
  foot += '<div class="meta">' + (snapshot.rate ? '환율 ₩' + Math.round(snapshot.rate.krw).toLocaleString('ko-KR') + ' · ' + escape(snapshot.rate.source) : '환율을 아직 받지 못했어요') + ' · 갱신 ' + ago(snapshot.generatedAt, now) + '</div></footer>'
  return '<main class="body">' + body + '</main>' + foot
}

