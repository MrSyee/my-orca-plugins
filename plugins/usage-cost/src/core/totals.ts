// Sums usage rows into per-period totals, per model and per top-level session.
import type { DayCost, ModelCost, ModelShare, PeriodCost, SessionCost, SessionTurns, Tokens, TurnCost, TurnModelCost } from '../protocol'
import { cacheSavingsOf, costOf, listRatesOf, normalizeModel, priceOf, type Price } from './prices'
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

/** The local calendar day with the given key (YYYY-MM-DD), for a UTC offset in hours. */
export function dayAt(key: string, offsetHours: number): Day {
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

/**
 * The project a folder belongs to, worktrees folded into their repository:
 * /repo/.worktrees/x, ~/.codex/worktrees/<id>/repo and ~/orca/workspaces/repo/<branch> all read as repo.
 */
export function projectOf(cwd: string | null): string {
  if (!cwd) return '(폴더 없음)'
  const parts = cwd.replace(/\/+$/, '').split('/')
  const marker = parts.findIndex((part) => part === '.worktrees' || part === '.claude-worktrees')
  if (marker > 0) return parts[marker - 1]
  const codex = parts.findIndex((part, index) => part === 'worktrees' && parts[index - 1] === '.codex')
  if (codex >= 0 && parts[codex + 2]) return parts[codex + 2]
  const orca = parts.findIndex((part, index) => part === 'workspaces' && parts[index - 1] === 'orca')
  if (orca >= 0 && parts[orca + 1]) return parts[orca + 1]
  return parts.at(-1) || cwd
}

const shares = (map: Map<string, ModelShare>): ModelShare[] => [...map.values()].sort((a, b) => b.usd - a.usd)

const shareOf = (map: Map<string, ModelShare>, model: string): ModelShare => {
  const entry = map.get(model) ?? { model, usd: 0, requests: 0, tokens: 0, turns: 0, input: 0, cached: 0 }
  map.set(model, entry)
  return entry
}

function addShare(map: Map<string, ModelShare>, row: { model: string; usd: number; tokens: Tokens; cacheSavingsUsd?: number }): void {
  const entry = shareOf(map, row.model)
  entry.usd += row.usd
  entry.requests += 1
  entry.tokens += tokensOf(row.tokens)
  entry.input += row.tokens.input
  entry.cached += row.tokens.cached
  addSavings(entry, row.cacheSavingsUsd)
}

function addSavings(entry: { cacheSavingsUsd?: number }, savings: number | undefined): void {
  if (savings !== undefined) entry.cacheSavingsUsd = (entry.cacheSavingsUsd ?? 0) + savings
}

const tokensOf = (tokens: Tokens) => tokens.input + tokens.output

export type Rollup = {
  /** agent:id of the top-level session a file belongs to; subagents fold into their parent. */
  topOf: (agent: string, id: string) => string
  /** Cost of every read row per top-level session, whatever its date. */
  sessionTotals: Map<string, number>
  unpriced: string[]
  period: (window: Window) => PeriodCost
  turns: (key: string, window: Window) => SessionTurns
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
      const price = priceOf(row.model, overrides, row.tokens.input)
      if (!price) unpriced.add(normalizeModel(row.model))
      return { ...row, model: normalizeModel(row.model), usd: price ? costOf(row.tokens, price) : 0, priced: price !== null,
        cacheSavingsUsd: price ? cacheSavingsOf(row.tokens, price) : undefined }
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
    const sessionModels = new Map<string, Map<string, ModelShare>>()
    const subagents = new Map<string, number>()
    let usd = 0
    for (const { file, top, rows } of priced) {
      const topFile = byKey.get(top) ?? file
      let touched = false
      for (const row of rows) {
        if (row.at < window.start || row.at >= window.end) continue
        touched = true
        usd += row.usd
        const listRates = listRatesOf(row.model)
        const model = models.get(row.model) ?? { model: row.model, usd: 0, tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0 }, priced: row.priced, requests: 0, ...(listRates ? { listRates } : {}) }
        model.usd += row.usd
        model.requests += 1
        add(model.tokens, row.tokens)
        addSavings(model, row.cacheSavingsUsd)
        models.set(row.model, model)
        const session = sessions.get(top) ?? {
          agent: topFile.agent,
          id: topFile.id,
          title: titles.get(topFile.id) ?? topFile.title,
          cwd: topFile.cwd,
          project: projectOf(topFile.cwd),
          model: latest.get(top)?.model ?? null,
          effort: latest.get(top)?.effort ?? null,
          usd: 0,
          byModel: [],
          turns: 0,
          requests: 0,
          tokens: 0,
          total: sessionTotals.get(top) ?? 0,
          lastAt: 0,
          subagents: 0
        }
        session.usd += row.usd
        session.requests += 1
        session.tokens += tokensOf(row.tokens)
        session.lastAt = Math.max(session.lastAt, row.at)
        sessions.set(top, session)
        const perModel = sessionModels.get(top) ?? new Map<string, ModelShare>()
        addShare(perModel, row)
        sessionModels.set(top, perModel)
      }
      if (touched && file.parent) subagents.set(top, (subagents.get(top) ?? 0) + 1)
    }
    // Turns are the user's prompts, so only the top-level session's own count.
    for (const [top, session] of sessions) {
      const perModel = sessionModels.get(top) ?? new Map<string, ModelShare>()
      for (const turn of byKey.get(top)?.turns ?? []) {
        if (turn.at < window.start || turn.at >= window.end) continue
        session.turns += 1
        shareOf(perModel, turn.model ?? session.model ?? '(모델 없음)').turns += 1
      }
    }
    for (const [top, count] of subagents) {
      const session = sessions.get(top)
      if (session) session.subagents = count
    }
    for (const [top, perModel] of sessionModels) {
      const session = sessions.get(top)
      if (session) session.byModel = shares(perModel)
    }
    return {
      usd,
      byModel: [...models.values()].sort((a, b) => b.usd - a.usd),
      sessions: [...sessions.values()].sort((a, b) => b.usd - a.usd)
    }
  }

  function daily(today: Day, count: number): DayCost[] {
    const first = today.start - (count - 1) * 86_400_000
    const days: { day: string; usd: number; turns: number; requests: number; models: Map<string, ModelShare> }[] = []
    for (let index = 0; index < count; index++) {
      // Day keys count back from today's local date.
      const label = new Date(Date.parse(today.key + 'T00:00:00Z') - (count - 1 - index) * 86_400_000).toISOString().slice(0, 10)
      days.push({ day: label, usd: 0, turns: 0, requests: 0, models: new Map() })
    }
    for (const { file, rows } of priced) {
      for (const row of rows) {
        if (row.at < first || row.at >= today.end) continue
        const entry = days[Math.floor((row.at - first) / 86_400_000)]
        entry.usd += row.usd
        entry.requests += 1
        addShare(entry.models, row)
      }
      // Subagent prompts come from their parent, not the user.
      if (file.parent && byKey.has(file.agent + ':' + file.parent)) continue
      for (const turn of file.turns ?? []) {
        if (turn.at < first || turn.at >= today.end) continue
        const entry = days[Math.floor((turn.at - first) / 86_400_000)]
        entry.turns += 1
        shareOf(entry.models, turn.model ?? latest.get(file.agent + ':' + file.id)?.model ?? '(모델 없음)').turns += 1
      }
    }
    return days.map((entry) => ({ day: entry.day, usd: entry.usd, turns: entry.turns, requests: entry.requests, byModel: shares(entry.models) }))
  }

  function turns(key: string, window: Window): SessionTurns {
    const rootTurns = byKey.get(key)?.turns ?? []
    const inWindow = (at: number) => at >= window.start && at < window.end
    const buckets = new Map<number, { turn: TurnCost; models: Map<string, TurnModelCost> }>()
    const unassigned = new Map<string, TurnModelCost>()
    function bucketOf(index: number) {
      const existing = buckets.get(index)
      if (existing) return existing
      const { at, promptPreview } = rootTurns[index]
      const bucket = { turn: { at, usd: 0, requests: 0, models: [], ...(promptPreview ? { promptPreview } : {}) }, models: new Map<string, TurnModelCost>() }
      buckets.set(index, bucket)
      return bucket
    }
    // Include prompts without calls, and overnight turns with calls inside this window.
    rootTurns.forEach((turn, index) => {
      if (inWindow(turn.at)) bucketOf(index)
    })
    for (const { file, top, rows } of priced) {
      if (top !== key) continue
      const own = file.agent + ':' + file.id === key
      for (const row of rows) {
        if (!inWindow(row.at)) continue
        // A parent session ID alone doesn't identify the turn that spawned a worker.
        const bucket = own && row.turnIndex !== undefined && rootTurns[row.turnIndex] ? bucketOf(row.turnIndex) : null
        const models = bucket?.models ?? unassigned
        const id = JSON.stringify([row.model, row.effort])
        const model = models.get(id) ?? { model: row.model, effort: row.effort, usd: 0, requests: 0, priced: row.priced, input: 0, cached: 0 }
        model.usd += row.usd
        model.requests += 1
        model.input += row.tokens.input
        model.cached += row.tokens.cached
        addSavings(model, row.cacheSavingsUsd)
        models.set(id, model)
        if (bucket) {
          bucket.turn.usd += row.usd
          bucket.turn.requests += 1
        }
      }
    }
    const ordered = (models: Map<string, TurnModelCost>) => [...models.values()].sort((a, b) => b.usd - a.usd || b.requests - a.requests)
    return {
      turns: [...buckets.values()].map(({ turn, models }) => ({ ...turn, models: ordered(models) })).sort((a, b) => b.at - a.at),
      unassigned: ordered(unassigned)
    }
  }

  return { topOf, sessionTotals, unpriced: [...unpriced].sort(), period, daily, turns }
}

