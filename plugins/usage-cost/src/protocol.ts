// The panel <-> worker contract.

export type Tokens = { input: number; cached: number; cacheWrite: number; output: number }

export type ModelCost = { model: string; usd: number; tokens: Tokens; priced: boolean }

export type SessionCost = {
  agent: 'codex' | 'claude'
  id: string
  title: string | null
  cwd: string | null
  usd: number
  lastAt: number
  subagents: number
}

export type CostSnapshot = {
  generatedAt: number
  day: string
  workspace: { name: string; path: string } | null
  /** The session the status bar shows: Orca's terminal agent in the focused workspace, else its newest. */
  current: (SessionCost & { today: number; how: 'terminal' | 'newest' }) | null
  today: { usd: number; byModel: ModelCost[]; sessions: SessionCost[] }
  rate: { krw: number; source: string; fetchedAt: number } | null
  unpriced: string[]
  error: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'cost.snapshot': { output: CostSnapshot }
    'cost.refresh': { output: CostSnapshot }
  }
  interface PluginPanelEvents {
    'cost.changed': CostSnapshot
  }
}

