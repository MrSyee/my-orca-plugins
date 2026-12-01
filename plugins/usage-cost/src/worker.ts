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
import { dayOf, sumUsage } from './core/totals'
import { readUsage, type FileUsage } from './core/usage'
import type { CostSnapshot, SessionCost } from './protocol'

const TICK_MS = 10_000
const STATUS_ITEM = 'cost'
const RATE_KEY = 'rate'
/** The status bar shows the current session's all-time cost, so sessions touched in this window are read whole. */
const RECENT_MS = 14 * 86_400_000

export function defaultRoots(): AgentRoots {
  const home = os.homedir()
  return {
    codexHome: process.env.CODEX_HOME || path.join(home, '.codex'),
    claudeHome: process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

let titleCache: { mtime: number; titles: Map<string, string> } | null = null

async function codexTitles(codexHome: string): Promise<Map<string, string>> {
  const file = path.join(codexHome, 'session_index.jsonl')
  try {
    const stat = await fs.stat(file)
    if (titleCache?.mtime === stat.mtimeMs) return titleCache.titles
    const titles = new Map<string, string>()
    for (const line of (await fs.readFile(file, 'utf8')).split('\n')) {
      const record = parseJson(line)
      const id = asString(record?.id)
      const name = asString(record?.thread_name)
      if (id && name) titles.set(id, name)
    }
    titleCache = { mtime: stat.mtimeMs, titles }
    return titles
  } catch {
    return new Map()
  }
}

export type MonitorOptions = { roots?: AgentRoots; fetcher?: Fetcher; offsetHours?: number; now?: () => number }

export function createCostMonitor(orca: OrcaWorkerApi, options: MonitorOptions = {}) {
  const roots = options.roots ?? defaultRoots()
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

  async function ensureRate(now: number): Promise<void> {
    if (!rate) rate = storedRate(await orca.storage.get(RATE_KEY))
    if (isFresh(rate, now) || now - rateTried < 3_600_000) return
    rateTried = now
    try {
      const fetched = parseRate(await fetcher(RATE_URL), now)
      if (!fetched) throw new Error('KRW rate missing in the response')
      rate = fetched
      await orca.storage.set(RATE_KEY, fetched)
    } catch (error) {
      orca.log('rate fetch failed: ' + messageOf(error))
    }
  }

  async function focused(): Promise<{ name: string; path: string; workspaceId: string | null } | null> {
    try {
      const context = await orca.host.call('workspace.readContext')
      if (!context) return null
      const { workspaces } = await orca.host.call('workspace.list')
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
      const { agents } = await orca.host.call('agents.list', { workspaceId })
      return agents
        .filter((agent) => agent.sessionId)
        .sort((a, b) => b.stateStartedAt - a.stateStartedAt)
        .map((agent) => String(agent.sessionId))
    } catch {
      return []
    }
  }

  async function readAll(now: number): Promise<FileUsage[]> {
    const usages: FileUsage[] = []
    for (const file of await codexFilesSince(roots.codexHome, now - RECENT_MS)) {
      const usage = await readUsage(file, 'codex')
      if (usage) usages.push(usage)
    }
    for (const file of await claudeFiles(roots.claudeHome)) {
      try {
        if (now - (await fs.stat(file)).mtimeMs > RECENT_MS) continue
      } catch {
        continue
      }
      const usage = await readUsage(file, 'claude')
      if (usage) usages.push(usage)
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
    let usages: FileUsage[]
    try {
      usages = await readAll(now)
    } catch (error) {
      return { generatedAt: now, day: day.key, workspace, current: null, today: { usd: 0, byModel: [], sessions: [] }, rate, unpriced: [], error: '세션 기록을 읽지 못했어요: ' + messageOf(error) }
    }
    const totals = sumUsage(usages, day, await codexTitles(roots.codexHome))

    let current: CostSnapshot['current'] = null
    if (workspace) {
      const findTop = (key: string): SessionCost | null => {
        const [agent, id] = key.split(':')
        const file = usages.find((usage) => usage.agent === agent && usage.id === id)
        if (!file) return null
        const today = totals.today.sessions.find((session) => session.agent + ':' + session.id === key)
        return today ?? { agent: file.agent, id: file.id, title: file.title, cwd: file.cwd, usd: 0, lastAt: file.rows.at(-1)?.at ?? 0, subagents: 0 }
      }
      for (const sessionId of await terminalSessionIds(workspace.workspaceId)) {
        const hit = usages.find((usage) => usage.id === sessionId)
        if (!hit) continue
        const key = totals.topOf(hit.agent, hit.id)
        const session = findTop(key)
        if (session) {
          current = { ...session, usd: totals.sessionTotals.get(key) ?? 0, today: session.usd, how: 'terminal' }
          break
        }
      }
      if (!current) {
        const newest = usages
          .filter((usage) => !usage.parent && under(usage.cwd, workspace.path) && usage.rows.length)
          .sort((a, b) => (b.rows.at(-1)?.at ?? 0) - (a.rows.at(-1)?.at ?? 0))[0]
        if (newest) {
          const key = newest.agent + ':' + newest.id
          const session = findTop(key)
          if (session) current = { ...session, usd: totals.sessionTotals.get(key) ?? 0, today: session.usd, how: 'newest' }
        }
      }
    }
    return { generatedAt: now, day: day.key, workspace, current, today: totals.today, rate, unpriced: totals.unpriced, error: null }
  }

  async function publish(snapshot: CostSnapshot): Promise<void> {
    const json = JSON.stringify({ ...snapshot, generatedAt: 0, current: snapshot.current && { ...snapshot.current, lastAt: 0 } })
    if (json === lastJson) return
    lastJson = json
    orca.panels.post('cost.changed', snapshot)
    const krw = snapshot.rate?.krw ?? null
    const current = snapshot.current
    const text = current ? '이 세션 ' + money(current.usd, krw) : '오늘 ' + money(snapshot.today.usd, krw)
    const tooltip = [
      current ? (current.title ?? current.id) + (current.how === 'newest' ? ' (이 작업공간의 최근 세션)' : '') : null,
      '오늘 전체 ' + money(snapshot.today.usd, krw),
      'API 정가 환산 · 실제 청구와 달라요'
    ]
      .filter(Boolean)
      .join('\n')
    try {
      await orca.host.call('statusBar.update', { id: STATUS_ITEM, visible: true, text, tooltip, tone: 'neutral' })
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

