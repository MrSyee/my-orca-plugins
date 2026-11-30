// HTML panel glue: asks the worker for snapshots and redraws on change. Rendering lives in render.js.
import { render } from './render.js'

const root = document.getElementById('app')
let snapshot = null
const ui = { filter: localStorage.getItem('filter') === 'all' ? 'all' : 'open', opened: null }

function draw() {
  root.innerHTML = render(snapshot, ui)
}

async function load(name) {
  try {
    snapshot = await orca.plugin.request(name)
  } catch (error) {
    snapshot = snapshot ?? { workspace: null, cards: [], alerts: [], generatedAt: Date.now(), error: String(error?.message ?? error) }
  }
  draw()
}

root.addEventListener('click', (event) => {
  const target = event.target.closest('button')
  if (!target) return
  if (target.dataset.toggle !== undefined) {
    ui.opened = ui.opened === target.dataset.toggle ? null : target.dataset.toggle
    draw()
  } else if (target.dataset.filter) {
    ui.filter = target.dataset.filter
    try {
      localStorage.setItem('filter', ui.filter)
    } catch {}
    draw()
  } else if (target.dataset.open) {
    void orca.plugin.request('monitor.openCard', { path: target.dataset.open })
  } else if (target.dataset.refresh !== undefined) {
    void load('monitor.refresh')
  }
})

orca.plugin.on('monitor.changed', (next) => {
  snapshot = next
  draw()
})
// Relative times stay current between worker updates.
setInterval(draw, 30_000)
draw()
void load('monitor.snapshot')

