// The panel <-> worker contract.

export type Agent = 'codex' | 'claude'
export type StepKind = 'tool' | 'thinking' | 'response'
export type RunState = 'running' | 'stalled' | 'idle'

/** input includes cached and cacheWrite tokens. */
export type Tokens = { input: number; cached: number; cacheWrite: number; output: number }

/** One model call. usd is null when the model has no known price. */
export type Usage = { model: string; tokens: Tokens; usd: number | null }

/**
 * One bar on the timeline. end is null while the step still runs. usage is the model call that
 * produced this step; steps from the same call share it and carry the same call number.
 */
export type Step = { kind: StepKind; name: string; start: number; end: number | null; error?: boolean; call?: number; usage?: Usage }

export type TurnSummary = {
  index: number
  start: number
  /** null while the turn is open. */
  end: number | null
  prompt: string
  steps: number
  tools: number
  errors: number
  /** Model calls in the turn and their summed tokens and cost (null when none is priced). */
  calls: number
  tokens: Tokens
  usd: number | null
}

export type SessionSummary = {
  /** "local" or the mirror folder name under ~/.orca/remote-usage, e.g. gpu102. */
  host: string
  agent: Agent
  id: string
  title: string | null
  cwd: string | null
  project: string
  parent: string | null
  state: RunState
  turns: number
  startedAt: number
  lastAt: number
  /** What the open turn is doing, e.g. exec_command. */
  now: string | null
}

export type SessionRef = { host: string; agent: Agent; id: string }

export type SessionDetail = SessionSummary & { turnList: TurnSummary[]; lastSteps: Step[] }

export type TimelineSnapshot = {
  generatedAt: number
  hosts: string[]
  sessions: SessionSummary[]
  /** The session that runs in, or last worked in, the focused workspace. */
  focused: SessionRef | null
  error: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'timeline.snapshot': { output: TimelineSnapshot }
    'timeline.refresh': { output: TimelineSnapshot }
    'timeline.session': { input: SessionRef; output: SessionDetail }
    'timeline.turn': { input: SessionRef & { turn: number }; output: Step[] }
  }
  interface PluginPanelEvents {
    'timeline.changed': { generatedAt: number }
  }
}
