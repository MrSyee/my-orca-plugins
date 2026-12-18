// Worker: reads recent Codex and Claude Code session files, on this machine and in mirrors of other
// machines (~/.orca/remote-usage/<host>), and serves each session's turns and timed steps to the panel.
import os from 'node:os'
import path from 'node:path'
import * as fs from 'node:fs/promises'
import type { OrcaWorkerApi } from 'orca/worker'
import { claudeFiles, codexFilesSince, type AgentRoots } from './shared/files'
import { asString, parseJson } from './shared/json'
import { liveSteps, readRun, type Run } from './core/run'
import { promptContent, stepContent } from './core/content'
import type { RunState, SessionDetail, SessionRef, SessionSummary, Step, StepContent, TimelineSnapshot, Tokens, Usage } from './protocol'

const TICK_MS = 5_000
/** Sessions touched in this window are listed. */
const RECENT_MS = 2 * 86_400_000
/** An open turn with no new record for this long counts as stalled. */
export const STALL_MS = 20 * 60_000
const STEP_LIMIT = 400
const invalid = (message: string) => Object.assign(new Error(message), { code: 'invalid_params' })

export type HostRoots = AgentRoots & { host: string }

export function defaultRoots(): AgentRoots {
  const home = os.homedir()
  return {
    codexHome: process.env.CODEX_HOME || path.join(home, '.codex'),
    claudeHome: process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')
  }
}

export function defaultRemoteRootsDir(): string {
  return process.env.ORCA_REMOTE_USAGE_DIR || path.join(os.homedir(), '.orca', 'remote-usage')
}

/** Each folder under dir is one other machine's mirrored codex/ and claude/ folders. */
async function remoteRoots(dir: string | undefined): Promise<HostRoots[]> {
  if (!dir) return []
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({ host: entry.name, codexHome: path.join(dir, entry.name, 'codex'), claudeHome: path.join(dir, entry.name, 'claude') }))
  } catch {
    return []
  }
}

const titleCaches = new Map<string, { mtime: number; titles: Map<string, string> }>()

async function codexTitles(codexHome: string): Promise<Map<string, string>> {
  const file = path.join(codexHome, 'session_index.jsonl')
  try {
    const stat = await fs.stat(file)
    const cached = titleCaches.get(file)
    if (cached && cached.mtime === stat.mtimeMs) return cached.titles
    const titles = new Map<string, string>()
    for (const line of (await fs.readFile(file, 'utf8')).split('\n')) {
      const record = parseJson(line)
      const id = asString(record?.id)
      const name = asString(record?.thread_name)
      if (id && name) titles.set(id, name)
    }
    titleCaches.set(file, { mtime: stat.mtimeMs, titles })
    return titles
  } catch {
    return new Map()
  }
}

export function stateOf(run: Run, now: number): RunState {
  const turn = run.turns.at(-1)
  if (!turn || turn.end !== null) return 'idle'
  return now - run.lastAt > STALL_MS ? 'stalled' : 'running'
}

function projectOf(cwd: string | null): string {
  if (!cwd) return '-'
  const parts = cwd.replace(/\/+$/, '').split('/')
  const worktrees = parts.lastIndexOf('.worktrees')
  if (worktrees > 0) return parts[worktrees - 1]
  return parts.at(-1) || '-'
}

function summaryOf(host: string, run: Run, title: string | null, now: number): SessionSummary {
  const state = stateOf(run, now)
  const last = run.turns.at(-1)
  const current = state === 'idle' || !last ? null : liveSteps(run, run.turns.length - 1).at(-1)?.name ?? null
  return {
    host,
    agent: run.agent,
    id: run.id,
    title: title ?? run.title ?? run.turns.find((turn) => turn.prompt)?.prompt ?? null,
    cwd: run.cwd,
    project: projectOf(run.cwd),
    parent: run.parent,
    state,
    turns: run.turns.length,
    startedAt: run.turns[0]?.start ?? run.lastAt,
    lastAt: run.lastAt,
    now: current
  }
}

const keyOf = (ref: SessionRef) => ref.host + '|' + ref.agent + '|' + ref.id

/** Steps for the panel: numbered within their turn, without file positions. */
function panelSteps(run: Run, turn: number): Step[] {
  return liveSteps(run, turn)
    .map((step, index) => {
      const { src: _src, ...rest } = step
      return { ...rest, index }
    })
    .slice(-STEP_LIMIT)
}

function sumOf(usages: Usage[]): { tokens: Tokens; usd: number | null } {
  const tokens = { input: 0, cached: 0, cacheWrite: 0, output: 0 }
  let usd: number | null = null
  for (const usage of usages) {
    tokens.input += usage.tokens.input
    tokens.cached += usage.tokens.cached
    tokens.cacheWrite += usage.tokens.cacheWrite
    tokens.output += usage.tokens.output
    if (usage.usd !== null) usd = (usd ?? 0) + usage.usd
  }
  return { tokens, usd }
}

export type TimelineOptions = { roots?: AgentRoots; remoteDir?: string; now?: () => number }

export function createTimeline(orca: OrcaWorkerApi, options: TimelineOptions = {}) {
  const local = options.roots ?? defaultRoots()
  const remoteDir = options.remoteDir ?? (options.roots ? undefined : defaultRemoteRootsDir())
  const clock = options.now ?? Date.now
  let runs = new Map<string, { host: string; run: Run; title: string | null }>()
  let last: TimelineSnapshot | null = null
  let lastJson = ''
  let running: Promise<TimelineSnapshot> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  async function readHost(roots: HostRoots, now: number, into: typeof runs): Promise<void> {
    const titles = await codexTitles(roots.codexHome)
    for (const file of await codexFilesSince(roots.codexHome, now - RECENT_MS)) {
      const run = await readRun(file, 'codex')
      if (run) into.set(keyOf({ host: roots.host, agent: 'codex', id: run.id }), { host: roots.host, run, title: titles.get(run.id) ?? null })
    }
    for (const file of await claudeFiles(roots.claudeHome)) {
      try {
        if (now - (await fs.stat(file)).mtimeMs > RECENT_MS) continue
      } catch {
        continue
      }
      const run = await readRun(file, 'claude')
      if (run) into.set(keyOf({ host: roots.host, agent: 'claude', id: run.id }), { host: roots.host, run, title: null })
    }
  }

  async function focusedRef(sessions: SessionSummary[]): Promise<SessionRef | null> {
    try {
      const context = await orca.host.call('workspace.readContext')
      if (!context?.workspaceId) return null
      const { workspaces } = await orca.host.call('workspace.list')
      const workspace = workspaces.find((entry) => entry.id === context.workspaceId)
      if (orca.host.has('agents.list')) {
        const { agents } = await orca.host.call('agents.list', { workspaceId: context.workspaceId })
        for (const agent of agents.sort((a, b) => b.stateStartedAt - a.stateStartedAt)) {
          const hit = sessions.find((session) => session.id === String(agent.sessionId ?? ''))
          if (hit) return hit
        }
      }
      const base = workspace?.path.replace(/\/+$/, '')
      if (!base) return null
      return sessions.find((session) => session.host === 'local' && (session.cwd === base || session.cwd?.startsWith(base + '/'))) ?? null
    } catch {
      return null
    }
  }

  async function build(): Promise<TimelineSnapshot> {
    const now = clock()
    const hosts = [{ host: 'local', ...local }, ...(await remoteRoots(remoteDir))]
    const next = new Map<string, { host: string; run: Run; title: string | null }>()
    let error: string | null = null
    for (const roots of hosts) {
      try {
        await readHost(roots, now, next)
      } catch (cause) {
        error = roots.host + ' 세션을 읽지 못했어요: ' + (cause instanceof Error ? cause.message : String(cause))
      }
    }
    runs = next
    const sessions = [...next.values()]
      .map((entry) => summaryOf(entry.host, entry.run, entry.title, now))
      .sort((a, b) => b.lastAt - a.lastAt)
    const focused = await focusedRef(sessions)
    return {
      generatedAt: now,
      hosts: hosts.map((roots) => roots.host),
      sessions,
      focused: focused && { host: focused.host, agent: focused.agent, id: focused.id },
      error
    }
  }

  function refresh(): Promise<TimelineSnapshot> {
    if (running) return running
    running = (async () => {
      try {
        const snapshot = await build()
        last = snapshot
        const json = JSON.stringify({ ...snapshot, generatedAt: 0 })
        // Running sessions change every tick; panels redraw their live bars themselves.
        if (json !== lastJson || snapshot.sessions.some((session) => session.state === 'running')) {
          lastJson = json
          orca.panels.post('timeline.changed', { generatedAt: snapshot.generatedAt })
        }
        return snapshot
      } finally {
        running = null
      }
    })()
    return running
  }

  function find(input: unknown): { host: string; run: Run; title: string | null } {
    const ref = input as Partial<SessionRef> | undefined
    if (!ref || typeof ref.host !== 'string' || typeof ref.id !== 'string' || (ref.agent !== 'codex' && ref.agent !== 'claude')) throw invalid('session is required')
    const entry = runs.get(keyOf({ host: ref.host, agent: ref.agent, id: ref.id }))
    if (!entry) throw Object.assign(new Error('session not found'), { code: 'not_found' })
    return entry
  }

  async function tick(): Promise<void> {
    try {
      await refresh()
    } catch (error) {
      orca.log('refresh failed: ' + (error instanceof Error ? error.message : String(error)))
    }
    if (!stopped) timer = setTimeout(() => void tick(), TICK_MS)
  }

  const disposables = [
    orca.panels.handle('timeline.snapshot', async () => last ?? (await refresh())),
    orca.panels.handle('timeline.refresh', async () => refresh()),
    orca.panels.handle('timeline.session', async (input): Promise<SessionDetail> => {
      if (!last) await refresh()
      const entry = find(input)
      const now = clock()
      const { run } = entry
      return {
        ...summaryOf(entry.host, run, entry.title, now),
        turnList: run.turns.map((turn, index) => ({
          index,
          start: turn.start,
          end: turn.end,
          prompt: turn.prompt,
          steps: turn.steps.length,
          tools: turn.steps.filter((step) => step.kind === 'tool').length,
          errors: turn.steps.filter((step) => step.error).length,
          calls: turn.usages.length,
          ...sumOf(turn.usages)
        })),
        lastSteps: run.turns.length ? panelSteps(run, run.turns.length - 1) : []
      }
    }),
    orca.panels.handle('timeline.turn', async (input) => {
      if (!last) await refresh()
      const { run } = find(input)
      const turn = (input as { turn?: unknown } | undefined)?.turn
      if (typeof turn !== 'number' || !Number.isInteger(turn) || !run.turns[turn]) throw invalid('invalid turn')
      return panelSteps(run, turn)
    }),
    orca.panels.handle('timeline.content', async (input): Promise<StepContent> => {
      if (!last) await refresh()
      const { run } = find(input)
      const ask = input as { turn?: unknown; step?: unknown } | undefined
      const turn = typeof ask?.turn === 'number' && Number.isInteger(ask.turn) ? run.turns[ask.turn] : undefined
      if (!turn) throw invalid('invalid turn')
      if (ask?.step === null || ask?.step === undefined) return promptContent(run.file, run.agent, turn.promptSrc)
      if (typeof ask.step !== 'number' || !Number.isInteger(ask.step)) throw invalid('invalid step')
      const step = turn.steps[ask.step]
      // Only an open turn has the live thinking step past its recorded ones.
      if (!step && turn.end === null && ask.step === turn.steps.length) return { title: 'thinking', parts: [], note: '모델이 아직 다음 행동을 정하는 중이에요.' }
      if (!step) throw invalid('invalid step')
      return stepContent(run.file, run.agent, step)
    })
  ]

  return {
    tick,
    refresh,
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      for (const disposable of disposables) disposable.dispose()
    }
  }
}

let active: ReturnType<typeof createTimeline> | null = null

export default function activate(orca: OrcaWorkerApi): void {
  active = createTimeline(orca)
  void active.tick()
}

export function deactivate(): void {
  active?.stop()
  active = null
}
