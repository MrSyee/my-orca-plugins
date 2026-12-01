// The panel <-> worker contract. src/panel.tsx and src/worker.ts both read it.

/** plan-board Progress Tracking stages, in order. */
export const STAGES = [
  'todo',
  'planning',
  'gate1',
  'implementing',
  'mr',
  'review',
  'gate2',
  'merged',
  'verified',
  'done',
  'dropped'
] as const
export type Stage = (typeof STAGES)[number]

/** working: a turn is running. stalled: a turn is open but silent too long. idle: the last turn ended.
 *  aborted: the last turn was interrupted. missing: no session file was found. */
export type LiveState = 'working' | 'stalled' | 'idle' | 'aborted' | 'missing'

export type SessionLive = {
  agent: 'codex' | 'claude'
  id: string
  state: LiveState
  title: string | null
  model: string | null
  lastActivityAt: number | null
  turnStartedAt: number | null
  lastMessage: string | null
  /** The stage the worker last reported with a first-line STAGE: value. */
  reportedStage: Stage | null
  recent: string[]
}

export type TaskView = {
  key: string
  title: string
  checked: boolean
  stage: Stage | null
  /** A Stage value outside the table, kept as written. */
  invalidStage: string | null
  sessionRef: string | null
  session: SessionLive | null
  card: string | null
  mr: string | null
  blocked: string | null
  model: string | null
  branch: string | null
  finished: boolean
  /** The session reported a later stage than the card records. */
  unrecorded: Stage | null
}

export type CardCounts = { total: number; finished: number; working: number; attention: number; todo: number }

export type CardView = {
  id: string
  title: string
  kind: 'control-tower' | 'plan'
  path: string
  source: string | null
  updated: string | null
  branch: string | null
  copies: number
  tasks: TaskView[]
  counts: CardCounts
}

export type Alert = { tone: 'danger' | 'warning'; cardId: string; taskKey: string; title: string; body: string }

export type Snapshot = {
  workspace: { name: string; branch: string | null; path: string } | null
  generatedAt: number
  cards: CardView[]
  alerts: Alert[]
  error: string | null
}

declare module 'orca' {
  interface PluginRequests {
    /** Reads the focused workspace's in-progress plan cards and the sessions they name. */
    'monitor.snapshot': { output: Snapshot }
    /** Reads again now instead of waiting for the next tick. */
    'monitor.refresh': { output: Snapshot }
    /** Opens a card file in Orca's editor. */
    'monitor.openCard': { input: { path: string }; output: { opened: boolean } }
  }
  interface PluginPanelEvents {
    /** Posted to open panels whenever the snapshot changes. */
    'monitor.changed': Snapshot
  }
}

