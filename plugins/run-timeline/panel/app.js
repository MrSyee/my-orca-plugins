// HTML panel glue: asks the worker for data and redraws. Rendering lives in render.js.
import { SHOWN, nextShown, refOf, render } from './render.js'

const root = document.getElementById('app')
let snapshot = null
let detail = null
const ui = { selected: null, picker: false, host: 'all', allIdle: false, openTurn: null, steps: null, shown: SHOWN, followLatest: true, pinned: null }

function draw() {
  root.innerHTML = render(snapshot, ui, detail)
}

function selectedRef() {
  const [host, agent, id] = (ui.selected ?? '').split('|')
  return id ? { host, agent, id } : null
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
    if (ui.followLatest && next.turnList.length) ui.openTurn = next.turnList.length - 1
    if (ui.openTurn === next.turnList.length - 1) ui.steps = next.lastSteps
    else if (ui.openTurn !== null) ui.steps = await orca.plugin.request('timeline.turn', { ...ref, turn: ui.openTurn })
  } catch {
    detail = null
  }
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
  // A click pins a step's card so it stays while the panel redraws.
  const row = event.target.closest('[data-step]')
  if (row) {
    const index = Number(row.dataset.step)
    ui.pinned = ui.pinned === index ? null : index
    return draw()
  }
  const target = event.target.closest('button')
  if (!target) return
  const data = target.dataset
  ui.pinned = null
  if (data.picker !== undefined) ui.picker = !ui.picker
  else if (data.pick) {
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
    ui.openTurn = ui.openTurn === turn ? null : turn
    ui.followLatest = detail !== null && ui.openTurn === detail.turnList.length - 1
    ui.steps = null
    ui.shown = SHOWN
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
