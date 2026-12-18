// HTML panel glue: asks the worker for data and redraws. Rendering lives in render.js.
import { SHOWN, nextShown, refOf, render } from './render.js'

const root = document.getElementById('app')
let snapshot = null
let detail = null
const ui = { selected: null, picker: false, host: 'all', allIdle: false, openTurn: null, steps: null, shown: SHOWN, followLatest: true, openStep: null, content: null, promptTurn: null, promptContent: null }

function draw() {
  // Keep the reader's scroll inside open text while the panel redraws.
  const scrolls = [...root.querySelectorAll('.content pre, .content .prose')].map((el) => el.scrollTop)
  root.innerHTML = render(snapshot, ui, detail)
  root.querySelectorAll('.content pre, .content .prose').forEach((el, i) => { el.scrollTop = scrolls[i] ?? 0 })
}

function selectedRef() {
  const [host, agent, id] = (ui.selected ?? '').split('|')
  return id ? { host, agent, id } : null
}

function closeContent() {
  ui.openStep = null
  ui.content = null
  ui.promptTurn = null
  ui.promptContent = null
}

/** Asks for one step's (or a prompt's) full text; a later click wins over a slower answer. */
async function loadContent(turn, step) {
  const ref = selectedRef()
  if (!ref) return
  const asked = ui.selected + '|' + turn + '|' + step
  const current = () => ui.selected + '|' + ui.openTurn + '|' + (step === null ? null : ui.openStep)
  let content
  try {
    content = await orca.plugin.request('timeline.content', { ...ref, turn, step })
  } catch (error) {
    content = { parts: [], note: null, error: '원문을 읽지 못했어요: ' + String(error?.message ?? error) }
  }
  if (current() !== asked) return
  if (step === null) {
    ui.promptTurn = turn
    ui.promptContent = content
  } else ui.content = content
  draw()
}

function ensurePrompt() {
  const turn = detail?.turnList[ui.openTurn]
  if (ui.openTurn === null || ui.promptTurn === ui.openTurn || !turn?.prompt) return
  ui.promptTurn = ui.openTurn
  ui.promptContent = null
  void loadContent(ui.openTurn, null)
}

async function loadDetail() {
  const ref = selectedRef()
  if (!ref) return
  const asked = ui.selected
  try {
    const next = await orca.plugin.request('timeline.session', ref)
    if (asked !== ui.selected) return
    detail = next
    // Follow the newest turn until the user opens another one.
    if (ui.followLatest && next.turnList.length && ui.openTurn !== next.turnList.length - 1) {
      ui.openTurn = next.turnList.length - 1
      ui.openStep = null
      ui.content = null
      ui.promptTurn = null
      ui.promptContent = null
    }
    if (ui.openTurn === next.turnList.length - 1) ui.steps = next.lastSteps
    else if (ui.openTurn !== null) ui.steps = await orca.plugin.request('timeline.turn', { ...ref, turn: ui.openTurn })
  } catch {
    detail = null
  }
  ensurePrompt()
  draw()
}

async function load(name) {
  try {
    snapshot = await orca.plugin.request(name)
  } catch (error) {
    root.innerHTML = '<div class="alert">' + String(error?.message ?? error) + '</div>'
    return
  }
  if (!snapshot.sessions.some((s) => refOf(s) === ui.selected)) {
    const first = snapshot.focused ?? snapshot.sessions.find((s) => s.state === 'running') ?? snapshot.sessions[0]
    ui.selected = first ? refOf(first) : null
    detail = null
  }
  draw()
  await loadDetail()
}

root.addEventListener('click', (event) => {
  if (event.target.closest('[data-close]')) {
    ui.openStep = null
    ui.content = null
    return draw()
  }
  // Inside open text, clicks select text rather than close it.
  if (event.target.closest('.content')) return
  const row = event.target.closest('[data-step]')
  if (row) {
    const index = Number(row.dataset.step)
    ui.openStep = ui.openStep === index ? null : index
    ui.content = null
    if (ui.openStep !== null) void loadContent(ui.openTurn, index)
    return draw()
  }
  const target = event.target.closest('button')
  if (!target) return
  const data = target.dataset
  if (data.picker !== undefined) ui.picker = !ui.picker
  else if (data.pick) {
    closeContent()
    ui.selected = data.pick
    ui.picker = false
    ui.followLatest = true
    ui.openTurn = null
    ui.steps = null
    ui.shown = SHOWN
    detail = null
    void loadDetail()
  } else if (data.host) ui.host = data.host
  else if (data.allidle !== undefined) ui.allIdle = true
  else if (data.refresh !== undefined) return void load('timeline.refresh')
  else if (data.more !== undefined) ui.shown = nextShown(ui.shown)
  else if (data.turn !== undefined) {
    const turn = Number(data.turn)
    ui.openStep = null
    ui.content = null
    ui.openTurn = ui.openTurn === turn ? null : turn
    ui.followLatest = detail !== null && ui.openTurn === detail.turnList.length - 1
    ui.steps = null
    ui.shown = SHOWN
    ui.promptTurn = null
    ui.promptContent = null
    ensurePrompt()
    void loadDetail()
  }
  draw()
})

orca.plugin.on('timeline.changed', () => void load('timeline.snapshot'))
// Live bars and durations grow between worker updates.
setInterval(() => {
  if (detail?.state === 'running') draw()
}, 1000)
draw()
void load('timeline.snapshot')
