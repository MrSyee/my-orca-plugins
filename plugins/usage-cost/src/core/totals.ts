// Sums usage rows into today's totals, per model and per top-level session.
import type { CostSnapshot, ModelCost, SessionCost, Tokens } from '../protocol'
import { costOf, normalizeModel, priceOf, type Price } from './prices'
import type { FileUsage } from './usage'

export type Day = { key: string; start: number; end: number }

/** The local calendar day containing now, for a UTC offset in hours. */
export function dayOf(now: number, offsetHours: number): Day {
  const shifted = new Date(now + offsetHours * 3_600_000)
  const key = shifted.toISOString().slice(0, 10)
  const start = Date.parse(key + 'T00:00:00Z') - offsetHours * 3_600_000
  return { key, start, end: start + 86_400_000 }
}

const add = (into: Tokens, from: Tokens) => {
  into.input += from.input
  into.cached += from.cached
  into.cacheWrite += from.cacheWrite
  into.output += from.output
}

export type Totals = Pick<CostSnapshot, 'today' | 'unpriced'> & {
  /** All-time cost per top-level session key (agent:id), subagents included. */
  sessionTotals: Map<string, number>
  topOf: (agent: string, id: string) => string
}

export function sumUsage(
  files: FileUsage[],
  day: Day,
  titles: Map<string, string>,
  overrides: Record<string, Price> = {}
): Totals {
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

  const models = new Map<string, ModelCost>()
  const sessions = new Map<string, SessionCost>()
  const sessionTotals = new Map<string, number>()
  const unpriced = new Set<string>()
  let usd = 0

  for (const file of files) {
    const top = topOf(file.agent, file.id)
    const topFile = byKey.get(top) ?? file
    for (const row of file.rows) {
      const price = priceOf(row.model, overrides)
      const cost = price ? costOf(row.tokens, price) : 0
      if (!price) unpriced.add(normalizeModel(row.model))
      sessionTotals.set(top, (sessionTotals.get(top) ?? 0) + cost)
      if (row.at < day.start || row.at >= day.end) continue
      usd += cost
      const name = normalizeModel(row.model)
      const model = models.get(name) ?? { model: name, usd: 0, tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0 }, priced: price !== null }
      model.usd += cost
      add(model.tokens, row.tokens)
      models.set(name, model)
      const session = sessions.get(top) ?? {
        agent: topFile.agent,
        id: topFile.id,
        title: titles.get(topFile.id) ?? topFile.title,
        cwd: topFile.cwd,
        usd: 0,
        lastAt: 0,
        subagents: 0
      }
      session.usd += cost
      session.lastAt = Math.max(session.lastAt, row.at)
      sessions.set(top, session)
    }
  }
  for (const file of files) {
    if (!file.parent) continue
    const session = sessions.get(topOf(file.agent, file.id))
    if (session && file.rows.some((row) => row.at >= day.start && row.at < day.end)) session.subagents++
  }
  return {
    today: {
      usd,
      byModel: [...models.values()].sort((a, b) => b.usd - a.usd),
      sessions: [...sessions.values()].sort((a, b) => b.usd - a.usd)
    },
    unpriced: [...unpriced].sort(),
    sessionTotals,
    topOf
  }
}

