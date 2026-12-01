// Sums usage rows into per-period totals, per model and per top-level session.
import type { DayCost, ModelCost, PeriodCost, SessionCost, Tokens } from '../protocol'
import { costOf, normalizeModel, priceOf, type Price } from './prices'
import type { FileUsage } from './usage'

export type Day = { key: string; start: number; end: number }
export type Window = { start: number; end: number }

/** The local calendar day containing now, for a UTC offset in hours. */
export function dayOf(now: number, offsetHours: number): Day {
  const shifted = new Date(now + offsetHours * 3_600_000)
  const key = shifted.toISOString().slice(0, 10)
  const start = Date.parse(key + 'T00:00:00Z') - offsetHours * 3_600_000
  return { key, start, end: start + 86_400_000 }
}

/** The days days ending with today, as one window. */
export function lastDays(day: Day, days: number): Window {
  return { start: day.start - (days - 1) * 86_400_000, end: day.end }
}

const add = (into: Tokens, from: Tokens) => {
  into.input += from.input
  into.cached += from.cached
  into.cacheWrite += from.cacheWrite
  into.output += from.output
}

export type Rollup = {
  /** agent:id of the top-level session a file belongs to; subagents fold into their parent. */
  topOf: (agent: string, id: string) => string
  /** Cost of every read row per top-level session, whatever its date. */
  sessionTotals: Map<string, number>
  unpriced: string[]
  period: (window: Window) => PeriodCost
  /** count local days ending with today, every session added together. */
  daily: (today: Day, count: number) => DayCost[]
}

export function rollUp(files: FileUsage[], titles: Map<string, string>, overrides: Record<string, Price> = {}): Rollup {
  const byKey = new Map(files.map((file) => [file.agent + ':' + file.id, file]))
  const topOf = (agent: string, id: string): string => {
    let key = agent + ':' + id
    for (let hops = 0; hops < 10; hops++) {
      const parent = byKey.get(key)?.parent
      if (!parent || !byKey.has(agent + ':' + parent)) break
      key = agent + ':' + parent
    }
    return key
  }

  // Price every row once.
  const unpriced = new Set<string>()
  const priced = files.map((file) => ({
    file,
    top: topOf(file.agent, file.id),
    rows: file.rows.map((row) => {
      const price = priceOf(row.model, overrides)
      if (!price) unpriced.add(normalizeModel(row.model))
      return { ...row, model: normalizeModel(row.model), usd: price ? costOf(row.tokens, price) : 0, priced: price !== null }
    })
  }))

  const sessionTotals = new Map<string, number>()
  // The top-level session's own latest call names its model; subagents may run another one.
  const latest = new Map<string, { at: number; model: string; effort: string | null }>()
  for (const { file, top, rows } of priced) {
    for (const row of rows) sessionTotals.set(top, (sessionTotals.get(top) ?? 0) + row.usd)
    const last = rows.at(-1)
    const own = file.agent + ':' + file.id === top
    if (own && last && (latest.get(top)?.at ?? -1) < last.at) latest.set(top, { at: last.at, model: last.model, effort: last.effort })
  }

  function period(window: Window): PeriodCost {
    const models = new Map<string, ModelCost>()
    const sessions = new Map<string, SessionCost>()
    const sessionModels = new Map<string, Map<string, number>>()
    const subagents = new Map<string, number>()
    let usd = 0
    for (const { file, top, rows } of priced) {
      const topFile = byKey.get(top) ?? file
      let touched = false
      for (const row of rows) {
        if (row.at < window.start || row.at >= window.end) continue
        touched = true
        usd += row.usd
        const model = models.get(row.model) ?? { model: row.model, usd: 0, tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0 }, priced: row.priced }
        model.usd += row.usd
        add(model.tokens, row.tokens)
        models.set(row.model, model)
        const session = sessions.get(top) ?? {
          agent: topFile.agent,
          id: topFile.id,
          title: titles.get(topFile.id) ?? topFile.title,
          cwd: topFile.cwd,
          model: latest.get(top)?.model ?? null,
          effort: latest.get(top)?.effort ?? null,
          usd: 0,
          byModel: [],
          total: sessionTotals.get(top) ?? 0,
          lastAt: 0,
          subagents: 0
        }
        session.usd += row.usd
        session.lastAt = Math.max(session.lastAt, row.at)
        sessions.set(top, session)
        const perModel = sessionModels.get(top) ?? new Map<string, number>()
        perModel.set(row.model, (perModel.get(row.model) ?? 0) + row.usd)
        sessionModels.set(top, perModel)
      }
      if (touched && file.parent) subagents.set(top, (subagents.get(top) ?? 0) + 1)
    }
    for (const [top, count] of subagents) {
      const session = sessions.get(top)
      if (session) session.subagents = count
    }
    for (const [top, perModel] of sessionModels) {
      const session = sessions.get(top)
      if (session) session.byModel = [...perModel].map(([model, usd]) => ({ model, usd })).sort((a, b) => b.usd - a.usd)
    }
    return {
      usd,
      byModel: [...models.values()].sort((a, b) => b.usd - a.usd),
      sessions: [...sessions.values()].sort((a, b) => b.usd - a.usd)
    }
  }

  function daily(today: Day, count: number): DayCost[] {
    const first = today.start - (count - 1) * 86_400_000
    const days: { day: string; usd: number; models: Map<string, number> }[] = []
    for (let index = 0; index < count; index++) {
      // Day keys count back from today's local date.
      const label = new Date(Date.parse(today.key + 'T00:00:00Z') - (count - 1 - index) * 86_400_000).toISOString().slice(0, 10)
      days.push({ day: label, usd: 0, models: new Map() })
    }
    for (const { rows } of priced) {
      for (const row of rows) {
        if (row.at < first || row.at >= today.end) continue
        const entry = days[Math.floor((row.at - first) / 86_400_000)]
        entry.usd += row.usd
        entry.models.set(row.model, (entry.models.get(row.model) ?? 0) + row.usd)
      }
    }
    return days.map((entry) => ({
      day: entry.day,
      usd: entry.usd,
      byModel: [...entry.models].map(([model, usd]) => ({ model, usd })).sort((a, b) => b.usd - a.usd)
    }))
  }

  return { topOf, sessionTotals, unpriced: [...unpriced].sort(), period, daily }
}

