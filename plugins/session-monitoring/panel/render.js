// Pure rendering for the HTML panel: snapshot in, markup out. No DOM access, so tests run in Node.

export const TRACK = ['planning', 'gate1', 'implementing', 'mr', 'review', 'gate2', 'merged', 'verified', 'done']

/** One pastel hue per stage; CSS maps each class to a light and a dark colour. */
export const STAGE_HUE = {
  todo: 'idle',
  planning: 'lavender',
  gate1: 'peach',
  implementing: 'sky',
  mr: 'aqua',
  review: 'pink',
  gate2: 'peach',
  merged: 'mint',
  verified: 'sage',
  done: 'sage',
  dropped: 'idle'
}

const STATE = {
  working: { text: '작업 중', hue: 'sky' },
  stalled: { text: '멈춤 의심', hue: 'coral' },
  idle: { text: '대기', hue: 'idle' },
  aborted: { text: '중단됨', hue: 'coral' },
  missing: { text: '기록 없음', hue: 'peach' }
}

export function escape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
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

function stageOf(task) {
  if (task.invalidStage) return { label: task.invalidStage + '?', hue: 'peach' }
  const stage = task.stage ?? (task.checked ? 'done' : 'todo')
  return { label: stage, hue: STAGE_HUE[stage] ?? 'idle' }
}

/** A step bar: one rounded segment per stage, filled up to the current one in that stage's hue. */
export function stageBar(stage) {
  const reached = TRACK.indexOf(stage)
  const cells = TRACK.map((step, index) => {
    const filled = index <= reached
    const current = index === reached
    return '<span class="step ' + (filled ? 'hue-' + STAGE_HUE[step] : 'empty') + (current ? ' now' : '') + '" title="' + step + '"></span>'
  }).join('')
  return '<div class="steps" role="img" aria-label="단계 ' + escape(stage) + '">' + cells + '</div>'
}

/** A stacked bar of finished, working, attention and waiting tasks. */
export function cardBar(counts) {
  if (!counts.total) return ''
  const parts = [
    ['done', counts.finished, 'mint'],
    ['working', counts.working, 'sky'],
    ['attention', counts.attention, 'peach']
  ]
  const segments = parts
    .filter(([, value]) => value > 0)
    .map(([, value, hue]) => '<span class="seg hue-' + hue + '" style="width:' + ((value / counts.total) * 100).toFixed(2) + '%"></span>')
    .join('')
  return '<div class="stack" role="img" aria-label="' + counts.finished + '/' + counts.total + ' 완료">' + segments + '</div>'
}

function chip(text, hue) {
  return '<span class="chip hue-' + hue + '">' + escape(text) + '</span>'
}

function detail(task, now) {
  const session = task.session
  const lines = []
  if (task.sessionRef) {
    const meta = [task.sessionRef.replace(/^(\w+):\s*([0-9a-z]{8}).*$/i, '$1:$2')]
    if (session?.title) meta.push(session.title)
    if (session?.model || task.model) meta.push(session?.model || task.model)
    lines.push('<div class="meta">세션 ' + escape(meta.join(' · ')) + '</div>')
  } else {
    lines.push('<div class="meta">카드에 세션이 적혀 있지 않아요.</div>')
  }
  if (session?.turnStartedAt) lines.push('<div class="meta">이번 턴 ' + ago(session.turnStartedAt, now).replace(' 전', '') + '째</div>')
  if (task.branch) lines.push('<div class="meta">브랜치 <code>' + escape(task.branch) + '</code></div>')
  if (task.mr) lines.push('<div class="meta">MR ' + escape(task.mr) + '</div>')
  if (task.unrecorded) lines.push('<div class="warn">워커 보고 ' + escape(task.unrecorded) + ' · 카드 ' + escape(task.stage) + '</div>')
  if (task.blocked) lines.push('<div class="warn">막힘: ' + escape(task.blocked) + '</div>')
  if (session?.lastMessage) lines.push('<div class="msg">' + escape(session.lastMessage) + '</div>')
  if (session?.recent?.length) lines.push('<div class="recent">' + session.recent.map((line) => '<div>' + escape(line) + '</div>').join('') + '</div>')
  if (task.card) lines.push('<button class="link" data-open="' + escape(task.card) + '">이슈 카드 열기</button>')
  return '<div class="detail">' + lines.join('') + '</div>'
}

function taskRow(card, task, ui, now) {
  const key = card.id + '/' + task.key
  const open = ui.opened === key
  const stage = stageOf(task)
  const session = task.session
  let html = '<div class="task' + (open ? ' open' : '') + '">'
  html += '<button class="row" data-toggle="' + escape(key) + '" aria-expanded="' + open + '">'
  html += '<span class="caret">' + (open ? '▾' : '▸') + '</span>'
  html += '<span class="title">' + escape(task.title) + '</span>'
  html += chip(stage.label, stage.hue)
  html += '</button>'
  if (!task.finished && task.stage && task.stage !== 'todo' && task.stage !== 'dropped') html += stageBar(task.stage)
  if (session && !task.finished) {
    const state = STATE[session.state] ?? STATE.idle
    html += '<div class="live">' + chip(state.text, state.hue)
    if (session.lastActivityAt) html += '<span class="time">' + ago(session.lastActivityAt, now) + '</span>'
    if (session.lastMessage) html += '<span class="last">' + escape(session.lastMessage) + '</span>'
    html += '</div>'
  } else if (task.blocked && !task.finished) {
    html += '<div class="live"><span class="last">⏸ ' + escape(task.blocked) + '</span></div>'
  }
  if (open) html += detail(task, now)
  return html + '</div>'
}

function cardSection(card, ui, now) {
  const { counts } = card
  const tasks = ui.filter === 'all' ? card.tasks : card.tasks.filter((task) => !task.finished)
  const hidden = card.tasks.length - tasks.length
  let html = '<section class="card">'
  html += '<div class="head"><span class="name">' + escape(card.title) + '</span><span class="count">' + counts.finished + '/' + counts.total + '</span></div>'
  html += '<div class="chips">'
  if (card.kind === 'control-tower') html += chip('control-tower', 'lavender')
  if (counts.working) html += chip('진행 ' + counts.working, 'sky')
  if (counts.attention) html += chip('확인 필요 ' + counts.attention, 'peach')
  if (counts.todo) html += chip('대기 ' + counts.todo, 'idle')
  if (card.copies > 1) html += '<span class="note">사본 ' + card.copies + '개 중 하나</span>'
  html += '</div>'
  html += cardBar(counts)
  if (tasks.length) html += '<div class="tasks">' + tasks.map((task) => taskRow(card, task, ui, now)).join('') + '</div>'
  else html += '<p class="note">' + (card.tasks.length ? '남은 작업이 없어요.' : '작업 체크리스트가 없어요.') + '</p>'
  if (hidden) html += '<p class="note">완료한 작업 ' + hidden + '개는 숨겼어요.</p>'
  html += '<button class="link" data-open="' + escape(card.path) + '">카드 열기</button>'
  return html + '</section>'
}

function alerts(snapshot) {
  if (!snapshot.alerts.length) return ''
  const shown = snapshot.alerts.slice(0, 4)
  let html = shown
    .map((alert) => '<div class="alert ' + alert.tone + '"><b>' + escape(alert.title) + '</b><span>' + escape(alert.body) + '</span></div>')
    .join('')
  if (snapshot.alerts.length > shown.length) html += '<p class="note">알림 ' + (snapshot.alerts.length - shown.length) + '개가 더 있어요.</p>'
  return '<div class="alerts">' + html + '</div>'
}

/** The whole panel body. ui: { filter: 'open' | 'all', opened: string | null } */
export function render(snapshot, ui, now = Date.now()) {
  if (!snapshot) return '<p class="note">불러오는 중…</p>'
  let html = '<header><div><h1>Session Monitoring</h1>'
  if (snapshot.workspace) html += '<div class="sub">' + escape(snapshot.workspace.name) + (snapshot.workspace.branch ? ' · ' + escape(snapshot.workspace.branch) : '') + '</div>'
  html += '</div><button class="ghost" data-refresh>새로고침</button></header>'
  if (snapshot.error) html += '<div class="alert warning"><span>' + escape(snapshot.error) + '</span></div>'
  html += alerts(snapshot)
  if (!snapshot.cards.length) {
    if (snapshot.workspace) html += '<div class="empty"><b>진행 중인 카드가 없어요</b><span>.plans/in-progress에 카드가 생기면 여기에 보여요.</span></div>'
    return html
  }
  html += '<nav class="tabs"><button data-filter="open" aria-pressed="' + (ui.filter !== 'all') + '">남은 작업</button><button data-filter="all" aria-pressed="' + (ui.filter === 'all') + '">전체</button></nav>'
  const towers = snapshot.cards.filter((card) => card.kind === 'control-tower')
  const plans = snapshot.cards.filter((card) => card.kind !== 'control-tower')
  html += towers.map((card) => cardSection(card, ui, now)).join('')
  if (plans.length) {
    const body = plans.map((card) => cardSection(card, ui, now)).join('')
    html += towers.length ? '<details class="plans"><summary>진행 중인 계획 카드 · ' + plans.length + '</summary>' + body + '</details>' : body
  }
  html += '<p class="note">갱신 ' + ago(snapshot.generatedAt, now) + '</p>'
  return html
}

