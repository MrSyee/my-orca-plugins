// Worker: sums today's token cost from Codex and Claude Code session files every few seconds,
// shows the focused session's cost in the status bar and posts the snapshot to open panels.
import os from 'node:os'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { claudeFiles, codexFilesSince, type AgentRoots } from './shared/files'
import { asString, parseJson } from './shared/json'
import * as fs from 'node:fs/promises'
import { money } from './core/format'
import { fetchJson, isFresh, parseRate, RATE_URL, storedRate, type Fetcher, type Rate } from './core/rate'
import { dayAt, dayOf, lastDays, rollUp, type Rollup } from './core/totals'
import { readUsage, type FileUsage } from './core/usage'
import type { CostSnapshot, PeriodCost, SessionCost } from './protocol'

const TICK_MS = 10_000
const STATUS_ITEM = 'cost'
const ALL = { start: 0, end: Number.MAX_SAFE_INTEGER }
const invalid = (message: string) => Object.assign(new Error(message), { code: 'invalid_params' })

function checkedDay(key: string, offsetHours: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || Number.isNaN(Date.parse(key))) throw invalid('day must be YYYY-MM-DD')
  const day = dayAt(key, offsetHours)
  if (dayOf(day.start, offsetHours).key !== key) throw invalid('invalid calendar day')
  return day
}

function periodWindows(day: ReturnType<typeof dayOf>) {
  return { today: day, yesterday: { start: lastDays(day, 2).start, end: day.start }, week: lastDays(day, 7), all: ALL }
}
const RATE_KEY = 'rate'
/** The status bar shows the current session's all-time cost, so sessions touched in this window are read whole. */
const RECENT_MS = 14 * 86_400_000
const DAILY_DAYS = 14
/** An Orca terminal session idle longer than this yields to a busier session in the same folder. */
const TERMINAL_STALE_MS = 30 * 60_000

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

async function discoverExtraRoots(dir: string | undefined): Promise<AgentRoots[]> {
  if (!dir) return []
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      codexHome: path.join(dir, entry.name, 'codex'),
      claudeHome: path.join(dir, entry.name, 'claude')
    }))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const titleCaches = new Map<string, { mtime: number; titles: Map<string, string> }>()

async function codexTitles(codexHomes: string[]): Promise<Map<string, string>> {
  const merged = new Map<string, string>()
  for (const codexHome of codexHomes) {
    const file = path.join(codexHome, 'session_index.jsonl')
    try {
      const stat = await fs.stat(file)
      let cached = titleCaches.get(file)
      if (!cached || cached.mtime !== stat.mtimeMs) {
        const titles = new Map<string, string>()
        for (const line of (await fs.readFile(file, 'utf8')).split('\n')) {
          const record = parseJson(line)
          const id = asString(record?.id)
          const name = asString(record?.thread_name)
          if (id && name) titles.set(id, name)
        }
        cached = { mtime: stat.mtimeMs, titles }
        titleCaches.set(file, cached)
      }
      for (const [id, name] of cached.titles) merged.set(id, name)
    } catch {
      // Missing or unreadable index in this root.
    }
  }
  return merged
}

export type MonitorOptions = { roots?: AgentRoots; extraRootsDir?: string; fetcher?: Fetcher; rateTimeoutMs?: number; offsetHours?: number; now?: () => number }

const hostDeadline = () => ({ signal: AbortSignal.timeout(3000) })

export function createCostMonitor(orca: OrcaWorkerApi, options: MonitorOptions = {}) {
  const roots = options.roots ?? defaultRoots()
  const extraRootsDir = options.extraRootsDir ?? (options.roots ? undefined : defaultRemoteRootsDir())
  const fetcher = options.fetcher ?? fetchJson
  const offsetHours = options.offsetHours ?? -new Date().getTimezoneOffset() / 60
  const clock = options.now ?? Date.now
  let rate: Rate | null = null
  let rateTried = 0
  let last: CostSnapshot | null = null
  let lastJson = ''
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let running: Promise<CostSnapshot> | null = null
  /** The last read, so a picked day is summed without reading the files again. */
  let lastRollup: Rollup | null = null

  async function ensureRate(now: number): Promise<void> {
    if (isFresh(rate, now) || now - rateTried < 3_600_000) return
    rateTried = now
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('rate timeout')), options.rateTimeoutMs ?? 8000)
    })
    try {
      if (!rate) rate = storedRate(await Promise.race([orca.storage.get(RATE_KEY), deadline]))
      if (isFresh(rate, now)) return
      const fetched = parseRate(await Promise.race([fetcher(RATE_URL), deadline]), now)
      if (!fetched) throw new Error('KRW rate missing in the response')
      rate = fetched
      await Promise.race([orca.storage.set(RATE_KEY, fetched), deadline])
    } catch (error) {
      orca.log('rate fetch failed: ' + messageOf(error))
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  async function focused(): Promise<{ name: string; path: string; workspaceId: string | null } | null> {
    try {
      const context = await orca.host.call('workspace.readContext', undefined, hostDeadline())
      if (!context) return null
      const { workspaces } = await orca.host.call('workspace.list', undefined, hostDeadline())
      const chosen =
        (context.workspaceId ? workspaces.find((entry) => entry.id === context.workspaceId) : undefined) ??
        workspaces.find((entry) => entry.name === context.displayName && (entry.branch ?? '') === (context.branch ?? ''))
      if (!chosen) return null
      return { name: chosen.project?.trim() || chosen.name, path: chosen.path, workspaceId: chosen.id }
    } catch {
      return null
    }
  }

  async function terminalSessionIds(workspaceId: string | null): Promise<string[]> {
    if (!workspaceId || !orca.host.has('agents.list')) return []
    try {
      const { agents } = await orca.host.call('agents.list', { workspaceId }, hostDeadline())
      return agents
        .filter((agent) => agent.sessionId)
        .sort((a, b) => b.stateStartedAt - a.stateStartedAt)
        .map((agent) => String(agent.sessionId))
    } catch {
      return []
    }
  }

  async function readAll(now: number, allRoots: AgentRoots[]): Promise<FileUsage[]> {
    const usages: FileUsage[] = []
    for (const root of allRoots) {
      for (const file of await codexFilesSince(root.codexHome, now - RECENT_MS)) {
        const usage = await readUsage(file, 'codex')
        if (usage) usages.push(usage)
      }
      for (const file of await claudeFiles(root.claudeHome)) {
        try {
          if (now - (await fs.stat(file)).mtimeMs > RECENT_MS) continue
        } catch {
          continue
        }
        const usage = await readUsage(file, 'claude')
        if (usage) usages.push(usage)
      }
    }
    return usages
  }

  function under(cwd: string | null, root: string): boolean {
    if (!cwd) return false
    const base = root.replace(/\/+$/, '')
    return cwd === base || cwd.startsWith(base + '/')
  }

  async function build(): Promise<CostSnapshot> {
    const now = clock()
    const day = dayOf(now, offsetHours)
    await ensureRate(now)
    const workspace = await focused()
    const allRoots = [roots, ...(await discoverExtraRoots(extraRootsDir))]
    let usages: FileUsage[]
    try {
      usages = await readAll(now, allRoots)
    } catch (error) {
      lastRollup = null
      const empty: PeriodCost = { usd: 0, byModel: [], sessions: [] }
      return { generatedAt: now, day: day.key, workspace, current: null, periods: { today: empty, yesterday: empty, week: empty, all: empty }, days: [], rate, unpriced: [], error: '세션 기록을 읽지 못했어요: ' + messageOf(error) }
    }
    const rollup = rollUp(usages, await codexTitles(allRoots.map((root) => root.codexHome)))
    lastRollup = rollup
    const windows = periodWindows(day)
    const periods = { today: rollup.period(windows.today), yesterday: rollup.period(windows.yesterday), week: rollup.period(windows.week), all: rollup.period(windows.all) }

    let current: CostSnapshot['current'] = null
    if (workspace) {
      const sessionOf = (key: string): SessionCost | null =>
        periods.all.sessions.find((session) => session.agent + ':' + session.id === key) ?? null
      const todayOf = (key: string): number =>
        periods.today.sessions.find((session) => session.agent + ':' + session.id === key)?.usd ?? 0
      let terminal: SessionCost | null = null
      for (const sessionId of await terminalSessionIds(workspace.workspaceId)) {
        const hit = usages.find((usage) => usage.id === sessionId)
        if (!hit) continue
        terminal = sessionOf(rollup.topOf(hit.agent, hit.id))
        if (terminal) break
      }
      const newest = periods.all.sessions
        .filter((session) => under(session.cwd, workspace.path))
        .sort((a, b) => b.lastAt - a.lastAt)[0] ?? null
      // Prefer the Orca terminal session unless it went quiet and another session here is busier.
      const pick =
        terminal && (now - terminal.lastAt < TERMINAL_STALE_MS || !newest || newest.lastAt <= terminal.lastAt)
          ? { session: terminal, how: 'terminal' as const }
          : newest
            ? { session: newest, how: 'newest' as const }
            : null
      if (pick) {
        const key = pick.session.agent + ':' + pick.session.id
        current = { ...pick.session, usd: pick.session.total, today: todayOf(key), how: pick.how }
      }
    }
    return { generatedAt: now, day: day.key, workspace, current, periods, days: rollup.daily(day, DAILY_DAYS), rate, unpriced: rollup.unpriced, error: null }
  }

  async function publish(snapshot: CostSnapshot): Promise<void> {
    const json = JSON.stringify({ ...snapshot, generatedAt: 0, current: snapshot.current && { ...snapshot.current, lastAt: 0 } })
    if (json === lastJson) return
    lastJson = json
    orca.panels.post('cost.changed', { generatedAt: snapshot.generatedAt, day: snapshot.day })
    const krw = snapshot.rate?.krw ?? null
    const current = snapshot.current
    const today = snapshot.periods.today.usd
    const text = current ? '이 세션 ' + money(current.usd, krw) : '오늘 ' + money(today, krw)
    const tooltip = [
      current ? (current.title ?? current.id) + (current.how === 'newest' ? ' (이 작업공간의 최근 세션)' : '') : null,
      '오늘 전체 ' + money(today, krw),
      'API 정가 환산 · 실제 청구와 달라요'
    ]
      .filter(Boolean)
      .join('\n')
    try {
      await orca.host.call('statusBar.update', { id: STATUS_ITEM, visible: true, text, tooltip, tone: 'neutral' }, hostDeadline())
    } catch (error) {
      orca.log('statusBar.update failed: ' + messageOf(error))
    }
  }

  function refresh(): Promise<CostSnapshot> {
    if (running) return running
    running = (async () => {
      try {
        const snapshot = await build()
        last = snapshot
        await publish(snapshot)
        return snapshot
      } finally {
        running = null
      }
    })()
    return running
  }

  async function tick(): Promise<void> {
    try {
      await refresh()
    } catch (error) {
      orca.log('refresh failed: ' + messageOf(error))
    }
    if (!stopped) timer = setTimeout(() => void tick(), TICK_MS)
  }

  const disposables = [
    orca.panels.handle('cost.snapshot', async () => last ?? (await refresh())),
    orca.panels.handle('cost.refresh', async () => refresh()),
    orca.panels.handle('cost.day', async (input) => {
      const day = checkedDay(typeof input?.day === 'string' ? input.day : '', offsetHours)
      if (!lastRollup) await refresh()
      return lastRollup ? lastRollup.period(day) : { usd: 0, byModel: [], sessions: [] }
    }),
    orca.panels.handle('cost.turns', async (input) => {
      if ((input?.agent !== 'codex' && input?.agent !== 'claude') || typeof input.id !== 'string' || !input.id) throw invalid('session is required')
      if (!lastRollup || !last) await refresh()
      const windows = periodWindows(dayOf(last?.generatedAt ?? clock(), offsetHours))
      const period = input.period
      const window = period === 'date' ? checkedDay(typeof input.day === 'string' ? input.day : '', offsetHours)
        : period === 'today' || period === 'yesterday' || period === 'week' || period === 'all' ? windows[period] : null
      if (!window) throw invalid('invalid period')
      if (!lastRollup) throw new Error('session usage unavailable')
      return lastRollup.turns(input.agent + ':' + input.id, window)
    }),
    orca.commands.register('cost.toggle', async () => {
      await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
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

let active: ReturnType<typeof createCostMonitor> | null = null

export default function activate(orca: OrcaWorkerApi): void {
  active = createCostMonitor(orca)
  void active.tick()
}

export function deactivate(): void {
  active?.stop()
  active = null
}

