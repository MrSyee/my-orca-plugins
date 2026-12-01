// Cost panel glue: asks the worker for snapshots and redraws on change.
import { dayWindow, render } from './render.js'

const root = document.getElementById('app')
let snapshot = null
const saved = (key, fallback) => {
  try {
    return localStorage.getItem(key) || fallback
  } catch {
    return fallback
  }
}
const remember = (key, value) => {
  try {
    localStorage.setItem(key, value)
  } catch {}
}
const ui = { tab: saved('tab', 'days'), period: saved('period', 'today'), measure: saved('measure', 'usd'), sort: saved('sort', 'usd'), dayEnd: null, day: null, openProjects: [] }

function draw() {
  root.innerHTML = render(snapshot, ui)
}

async function load(name) {
  try {
    snapshot = await orca.plugin.request(name)
  } catch (error) {
    if (!snapshot) root.innerHTML = '<main class="body"><div class="alert">' + String(error?.message ?? error) + '</div></main>'
    return
  }
  draw()
}

root.addEventListener('click', (event) => {
  const target = event.target.closest('button')
  if (!target) return
  if (target.dataset.tab) {
    ui.tab = target.dataset.tab
    remember('tab', ui.tab)
    draw()
  } else if (target.dataset.measure) {
    ui.measure = target.dataset.measure
    remember('measure', ui.measure)
    draw()
  } else if (target.dataset.sort) {
    ui.sort = target.dataset.sort
    remember('sort', ui.sort)
    draw()
  } else if (target.dataset.shift) {
    const days = snapshot?.days ?? []
    const { end } = dayWindow(days, ui)
    // Move a whole page of days; the window clamps at either end.
    ui.dayEnd = end + Number(target.dataset.shift) * 5
    ui.dayEnd = dayWindow(days, ui).end
    ui.day = null
    draw()
  } else if (target.dataset.day) {
    ui.day = target.dataset.day
    draw()
  } else if (target.dataset.project) {
    ui.openProjects = [...ui.openProjects, target.dataset.project]
    draw()
  } else if (target.dataset.period) {
    ui.period = target.dataset.period
    ui.openProjects = []
    remember('period', ui.period)
    draw()
  } else if (target.dataset.refresh !== undefined) {
    void load('cost.refresh')
  }
})

orca.plugin.on('cost.changed', (next) => {
  snapshot = next
  draw()
})
setInterval(draw, 30_000)
draw()
void load('cost.snapshot')

