// Cost panel glue: asks the worker for snapshots and redraws on change.
import { render } from './render.js'

const root = document.getElementById('app')
let snapshot = null
const ui = { allSessions: false }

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
  if (target.dataset.more !== undefined) {
    ui.allSessions = true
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

