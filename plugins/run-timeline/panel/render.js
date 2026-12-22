// Pure rendering for the timeline panel: data in, markup out. Tested in Node.

export const SHOWN = 5
const MORE = 20
/** Left part of the track kept for the break mark when earlier steps are hidden. */
const CUT = 6

export function escape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '-'
  if (ms < 1000) return Math.round(ms) + 'ms'
  const s = ms / 1000
  if (s < 60) return (s < 10 ? s.toFixed(1) : Math.round(s)) + 's'
  const m = Math.floor(s / 60)
  if (m < 60) return m + 'm ' + Math.floor(s % 60) + 's'
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
}

export function ago(at, now) {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return '방금'
  if (s < 3600) return Math.floor(s / 60) + '분 전'
  if (s < 86400) return Math.floor(s / 3600) + '시간 전'
  return Math.floor(s / 86400) + '일 전'
}

export const refOf = (s) => s.host + '|' + s.agent + '|' + s.id

export function count(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k'
  return String(n)
}

export function usd(value) {
  if (value === null || value === undefined) return '가격 없음'
  if (value === 0) return '$0.00'
  if (value < 0.01) return '<$0.01'
  return '$' + value.toFixed(value >= 10 ? 1 : 2)
}

/** The hover card of one bar: the model call behind the step, and the time it took. */
export function hoverCard(step, ms, shared) {
  let html = '<span class="tip"><span class="th"><b>' + escape(step.name) + '</b><span>' + duration(ms) + '</span></span>'
  const usage = step.usage
  if (!usage) return html + '<span class="tl">모델 호출 기록 없음</span></span>'
  const t = usage.tokens
  html += '<span class="tl">호출 #' + step.call + ' · ' + escape(usage.model) + '</span>' +
    '<span class="tg"><span>입력</span><b>' + count(t.input) + '</b><span>캐시</span><b>' + count(t.cached) + (t.input ? ' (' + Math.round((t.cached / t.input) * 100) + '%)' : '') + '</b>' +
    (t.cacheWrite ? '<span>캐시 쓰기</span><b>' + count(t.cacheWrite) + '</b>' : '') +
    '<span>출력</span><b>' + count(t.output) + '</b><span>비용</span><b>' + usd(usage.usd) + '</b></span>'
  if (shared > 1) html += '<span class="tl">이 호출이 만든 단계 ' + shared + '개와 공유</span>'
  return html + '</span>'
}
const STATE = { running: '진행 중', stalled: '멈춤', idle: '대기·완료' }

/** Full content of a clicked step or prompt, read from the session file on demand. */
export function contentBody(content) {
  if (!content) return '<div class="note">원문을 불러오는 중…</div>'
  if (content.error) return '<div class="alert">' + escape(content.error) + '</div>'
  let html = ''
  for (const part of content.parts) {
    html += '<div class="part"><div class="plabel">' + escape(part.label) +
      (part.total ? ' <span class="tl">· 앞 ' + count(part.text.length) + '자만 표시 (전체 ' + count(part.total) + '자)</span>' : '') + '</div>' +
      (part.code ? '<pre>' + escape(part.text) + '</pre>' : '<div class="prose">' + escape(part.text) + '</div>') + '</div>'
  }
  if (content.note) html += '<div class="note">' + escape(content.note) + '</div>'
  return html
}

function contentPane(content, step, ms, shared) {
  const usage = step.usage
  const meta = duration(ms) + (usage ? ' · 호출 #' + step.call + ' ' + escape(usage.model) + ' · 입력 ' + count(usage.tokens.input) +
    ' (캐시 ' + count(usage.tokens.cached) + ') · 출력 ' + count(usage.tokens.output) + ' · ' + usd(usage.usd) + (shared > 1 ? ' · ' + shared + '단계 공유' : '') : '')
  return '<div class="content"><div class="chead"><b>' + escape(step.name) + '</b><span class="tl">' + meta + '</span>' +
    '<button class="ghost close" data-close>닫기</button></div>' + contentBody(content) + '</div>'
}

function hostBadge(host) {
  return host === 'local' ? '' : '<span class="host">' + escape(host) + '</span>'
}

function sessionLine(s, now) {
  return '<span class="dot ' + s.state + '"></span><span class="stitle">' + escape(s.title ?? s.id) + '</span>' +
    '<span class="smeta">' + hostBadge(s.host) + escape(s.project) + ' · ' + (s.agent === 'codex' ? 'Codex' : 'Claude') + ' · ' + ago(s.lastAt, now) + '</span>'
}

/** Positions the shown steps on one time axis; the hidden earlier steps collapse into the break mark. */
export function layout(steps, hidden, now) {
  if (!steps.length) return []
  const from = steps[0].start
  const to = Math.max(...steps.map((step) => step.end ?? now), from + 1)
  const base = hidden ? CUT : 0
  const span = 100 - base
  return steps.map((step) => {
    const end = step.end ?? now
    const left = base + ((step.start - from) / (to - from)) * span
    const width = Math.max(1.2, ((end - step.start) / (to - from)) * span)
    return { step, left: Math.min(left, 100 - 1.2), width: Math.min(width, 100 - Math.min(left, 100 - 1.2)), ms: end - step.start }
  })
}

function stepRows(steps, shown, now, ui) {
  const visible = steps.slice(-shown)
  const hidden = steps.length - visible.length
  let html = ''
  if (hidden) {
    const skipped = visible[0].start - steps[0].start
    html += '<button class="more" data-more>이전 ' + hidden + '개 더 보기 · ≈ ' + duration(skipped) + ' 생략</button>'
  }
  for (const [i, { step, left, width, ms }] of layout(visible, hidden, now).entries()) {
    const index = step.index ?? hidden + i
    const live = step.end === null
    const cls = 'bar ' + step.kind + (step.error ? ' error' : '') + (live ? ' live' : '')
    const shared = step.call ? steps.filter((other) => other.call === step.call).length : 0
    html += '<div class="step' + (ui.openStep === index ? ' pinned' : '') + '" tabindex="0" data-step="' + index + '"><span class="sdot ' + step.kind + (step.error ? ' error' : '') + '"></span>' +
      '<span class="sname" title="' + escape(step.name) + '">' + escape(step.name) + '</span>' +
      '<span class="track">' + (hidden ? '<span class="cut">≀</span>' : '') +
      '<span class="' + cls + '" style="left:' + left.toFixed(2) + '%;width:' + width.toFixed(2) + '%"></span></span>' +
      '<span class="dur' + (live ? ' live-text' : '') + '">' + duration(ms) + '</span>' + (ui.openStep === index ? '' : hoverCard(step, ms, shared)) + '</div>' +
      (ui.openStep === index ? contentPane(ui.content, step, ms, shared) : '')
  }
  return html
}

function turnRow(turn, ui, now) {
  const open = ui.openTurn === turn.index
  const live = turn.end === null
  const ms = (turn.end ?? now) - turn.start
  let html = '<section class="turn' + (open ? ' open' : '') + (live ? ' running' : '') + '">' +
    '<button class="thead" data-turn="' + turn.index + '"><span class="caret">' + (open ? '▾' : '›') + '</span>' +
    '<b>Turn ' + (turn.index + 1) + '</b>' + (live ? '<span class="pulse"></span>' : '') +
    '<span class="prompt">' + escape(turn.prompt || '(입력 없음)') + '</span>' +
    '<span class="tmeta" title="모델 호출 ' + turn.calls + '번 · 입력 ' + count(turn.tokens.input) + ' (캐시 ' + count(turn.tokens.cached) + ') · 출력 ' + count(turn.tokens.output) + '">' +
    turn.steps + '개 · ' + duration(ms) + (turn.calls ? ' · ' + count(turn.tokens.input + turn.tokens.output) + ' tok · ' + usd(turn.usd) : '') +
    (turn.errors ? ' · <span class="err">실패 ' + turn.errors + '</span>' : '') + '</span></button>'
  if (open) {
    if (turn.prompt || ui.promptContent) {
      html += '<div class="content prompt-full">' + contentBody(ui.promptContent) + '</div>'
    }
    html += '<div class="steps">' + (ui.steps ? stepRows(ui.steps, ui.shown, now, ui) || '<div class="note">기록된 단계가 없어요.</div>' : '<div class="note">불러오는 중…</div>') + '</div>'
  }
  return html + '</section>'
}

/** The open session's state line and its turns, newest first. */
function sessionBody(ui, detail, now) {
  if (!detail) return '<div class="note">불러오는 중…</div>'
  return '<div class="info">' + escape(STATE[detail.state]) + (detail.now ? ' · 지금 <code>' + escape(detail.now) + '</code>' : '') +
    ' · ' + detail.turnList.length + '턴 · <span title="' + escape(detail.cwd ?? '') + '">' + escape(detail.cwd ?? '') + '</span></div>' +
    '<div class="turns">' + detail.turnList.toReversed().map((turn) => turnRow(turn, ui, now)).join('') + '</div>'
}

/** Every session as a collapsed card, grouped by state; the selected one is expanded in place. */
function sessionList(snapshot, ui, detail, now) {
  const groups = [['running', '진행 중'], ['stalled', '멈춤'], ['idle', '대기·완료']]
  const all = snapshot.sessions.filter((s) => ui.host === 'all' || s.host === ui.host)
  if (!all.length) return '<div class="note">최근 2일 안에 기록된 세션이 없어요.</div>'
  let html = ''
  for (const [state, label] of groups) {
    // Running sessions keep their place while they work, so they sort by start, not last record.
    const key = state === 'running' ? 'startedAt' : 'lastAt'
    const list = all.filter((s) => s.state === state).sort((a, b) => b[key] - a[key])
    if (!list.length) continue
    const limit = state === 'idle' && !ui.allIdle ? 8 : list.length
    const visible = list.filter((s, i) => i < limit || refOf(s) === ui.selected)
    html += '<div class="group">' + label + ' (' + list.length + ')</div>'
    for (const s of visible) {
      const open = ui.selected === refOf(s)
      html += '<section class="session' + (open ? ' open' : '') + '"><button class="pick" data-pick="' + escape(refOf(s)) + '" aria-expanded="' + open + '">' +
        sessionLine(s, snapshot.generatedAt) + '<span class="chev">' + (open ? '▾' : '›') + '</span></button>' +
        (open ? '<div class="sbody">' + sessionBody(ui, detail, now) + '</div>' : '') + '</section>'
    }
    if (visible.length < list.length) html += '<button class="more" data-allidle>잠든 세션 ' + (list.length - visible.length) + '개 펼치기</button>'
  }
  return html
}

export function render(snapshot, ui, detail) {
  if (!snapshot) return '<div class="note">세션을 읽는 중…</div>'
  const now = Date.now()
  const running = snapshot.sessions.filter((s) => s.state === 'running').length
  let html = '<header>'
  html += '<span class="count" title="진행 중인 세션"><span class="dot running"></span>' + running + '</span>'
  html += '<button class="ghost" data-refresh title="새로고침">↻</button></header>'
  if (snapshot.hosts.length > 1) {
    html += '<nav class="hosts">' + ['all', ...snapshot.hosts].map((host) =>
      '<button data-host="' + escape(host) + '" aria-pressed="' + (ui.host === host) + '">' + (host === 'all' ? '전체' : escape(host)) + '</button>').join('') + '</nav>'
  }
  if (snapshot.error) html += '<div class="alert">' + escape(snapshot.error) + '</div>'
  return html + sessionList(snapshot, ui, detail, now)
}

export const nextShown = (shown) => shown + MORE
