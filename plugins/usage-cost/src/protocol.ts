// The panel <-> worker contract.

export type Tokens = { input: number; cached: number; cacheWrite: number; output: number }

/** requests: API calls made with the model. */
export type ModelCost = { model: string; usd: number; tokens: Tokens; priced: boolean; requests: number; cacheSavingsUsd?: number; listRates?: ListRates }

/** Published base API rates in USD per million tokens, separate from the estimate. */
export type ListRates = { input: number; cached: number; output: number }

/** tokens: input (cache included) plus output. cached: input tokens read from cache. */
export type ModelShare = { model: string; usd: number; requests: number; tokens: number; turns: number; input: number; cached: number; cacheSavingsUsd?: number }

export type SessionCost = {
  agent: 'codex' | 'claude'
  id: string
  title: string | null
  cwd: string | null
  /** The project folder name, worktrees folded into their repository. */
  project: string
  /** The model and reasoning effort of the session's latest call, e.g. gpt-6.2-sol · medium. */
  model: string | null
  effort: string | null
  /** Cost inside the period. */
  usd: number
  /** Cost inside the period per model, subagents included, largest first. */
  byModel: ModelShare[]
  /** Inside the period: prompts the user sent, and API calls made (subagents included). */
  turns: number
  requests: number
  /** Inside the period: input (cache included) plus output tokens, subagents included. */
  tokens: number
  /** Cost of the whole session as far as it was read (the last 14 days of activity). */
  total: number
  lastAt: number
  subagents: number
}

export type PeriodCost = { usd: number; byModel: ModelCost[]; sessions: SessionCost[] }

export type PeriodKey = 'today' | 'yesterday' | 'week' | 'all'

export type TurnModelCost = { model: string; effort: string | null; usd: number; requests: number; priced: boolean; input: number; cached: number; cacheSavingsUsd?: number }
export type TurnCost = { at: number; usd: number; requests: number; models: TurnModelCost[]; promptPreview?: string }
export type SessionTurns = { turns: TurnCost[]; unassigned: TurnModelCost[] }

/** One local day, every session added together. */
export type DayCost = { day: string; usd: number; turns: number; requests: number; byModel: ModelShare[] }

export type CostSnapshot = {
  generatedAt: number
  day: string
  workspace: { name: string; path: string } | null
  /** The session the status bar shows: Orca's terminal agent in the focused workspace, else its newest. */
  current: (SessionCost & { today: number; how: 'terminal' | 'newest' }) | null
  /** today and yesterday: local calendar days. week: the last 7 days. all: everything read. */
  periods: Record<PeriodKey, PeriodCost>
  /** The last 14 local days, oldest first, including days with no use. */
  days: DayCost[]
  rate: { krw: number; source: string; fetchedAt: number } | null
  unpriced: string[]
  error: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'cost.snapshot': { output: CostSnapshot }
    'cost.refresh': { output: CostSnapshot }
    /** One local day (YYYY-MM-DD) inside the read range, every session in it. */
    'cost.day': { input: { day: string }; output: PeriodCost }
    'cost.turns': { input: { agent: SessionCost['agent']; id: string; period: PeriodKey | 'date'; day: string | null }; output: SessionTurns }
  }
  interface PluginPanelEvents {
    /** Lightweight notification so panel push stays under Orca's 256 KiB event payload limit. */
    'cost.changed': { generatedAt: number; day: string }
  }
}

