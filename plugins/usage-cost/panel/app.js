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
const ui = { tab: saved('tab', 'days'), period: saved('period', 'today'), date: null, month: null, dayCost: null, measure: saved('measure', 'usd'), sort: saved('sort', 'usd'), dayEnd: null, day: null, openProjects: [] }

let hovered = ''

function draw() {
  root.innerHTML = render(snapshot, ui)
  showDetail(hovered)
}

/** Asks the worker for one day's sessions; a later pick wins over a slower earlier answer. */
async function loadDay(day) {
  try {
    const period = await orca.plugin.request('cost.day', { day })
    if (ui.date === day) {
      ui.dayCost = { day, period }
      draw()
    }
  } catch (error) {
    if (ui.date === day) root.insertAdjacentHTML('afterbegin', '<div class="alert">' + String(error?.message ?? error) + '</div>')
  }
}

async function load(name) {
  try {
    snapshot = await orca.plugin.request(name)
  } catch (error) {
    if (!snapshot) root.innerHTML = '<main class="body"><div class="alert">' + String(error?.message ?? error) + '</div></main>'
    return
  }
  draw()
  pickDefaultDate()
}

root.addEventListener('click', (event) => {
  const target = event.target.closest('button')
  if (!target) return
  if (target.dataset.tab) {
    ui.tab = target.dataset.tab
    remember('tab', ui.tab)
    draw()
  } else if (target.dataset.date) {
    ui.date = target.dataset.date
    ui.openProjects = []
    draw()
    void loadDay(ui.date)
  } else if (target.dataset.month) {
    ui.month = target.dataset.month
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
    pickDefaultDate()
  } else if (target.dataset.refresh !== undefined) {
    void load('cost.refresh')
  }
})

// Hovering a donut slice shows that model's figures beside the donut; leaving restores the day.
// Redraws keep the hover: the model under the pointer stays enlarged and detailed.
function showDetail(model) {
  hovered = model
  const details = [...root.querySelectorAll('.donut-sum .detail')]
  const known = details.some((detail) => detail.dataset.detail === model)
  for (const detail of details) detail.classList.toggle('shown', detail.dataset.detail === (known ? model : ''))
  for (const item of root.querySelectorAll('.slice, .pick')) item.classList.toggle('active', known && item.dataset.model === model)
  root.querySelector('.donut')?.classList.toggle('hovering', known && model !== '')
}
// A donut slice and its row in the list below both point at the same model.
const HOVERABLE = '.slice, .pick'
root.addEventListener('mouseover', (event) => {
  const item = event.target.closest?.(HOVERABLE)
  if (item) showDetail(item.dataset.model)
})
root.addEventListener('mouseout', (event) => {
  if (event.target.closest?.(HOVERABLE) && !event.relatedTarget?.closest?.(HOVERABLE)) showDetail('')
})

orca.plugin.on('cost.changed', (next) => {
  snapshot = next
  draw()
  // A picked day that is still going on (today) keeps up with new usage.
  if (ui.period === 'date' && ui.date === snapshot.day) void loadDay(ui.date)
})

/** 날짜별 opens on today until another day is picked. */
function pickDefaultDate() {
  if (ui.period !== 'date' || ui.date || !snapshot?.day) return
  ui.date = snapshot.day
  draw()
  void loadDay(ui.date)
}
setInterval(draw, 30_000)
draw()
void load('cost.snapshot')

