// Worker: reads the focused workspace's plan cards and the sessions they name, every few
// seconds, and pushes the result to open panels and the status bar. It only reads files.
import os from 'node:os'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { findCards } from './core/board'
import { readSession, type SessionRoots } from './core/sessions'
import { assemble, buildCards, statusLine } from './core/snapshot'
import type { Snapshot } from './protocol'

const TICK_MS = 5_000
const STATUS_ITEM = 'monitor'

export function defaultRoots(): SessionRoots {
  const home = os.homedir()
  return {
    codexHome: process.env.CODEX_HOME || path.join(home, '.codex'),
    claudeHome: process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')
  }
}

type Workspace = { id: string; name: string; branch: string | null; path: string }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createMonitor(orca: OrcaWorkerApi, roots: SessionRoots = defaultRoots()) {
  let workspace: Workspace | null = null
  let last: Snapshot | null = null
  let lastJson = ''
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let running: Promise<Snapshot> | null = null

  async function focused(): Promise<Workspace | null> {
    const context = await orca.host.call('workspace.readContext')
    if (!context) return null
    const { workspaces } = await orca.host.call('workspace.list')
    const local = workspaces.filter((entry) => entry.hostId === null || entry.hostId === 'local')
    const byId = context.workspaceId ? local.find((entry) => entry.id === context.workspaceId) : undefined
    const byName = local.find((entry) => entry.name === context.displayName && (entry.branch ?? '') === (context.branch ?? ''))
    const chosen = byId ?? byName
    // A main checkout is named after its branch; the project name reads better.
    const name = chosen?.project?.trim() || chosen?.name
    return chosen && name ? { id: chosen.id, name, branch: chosen.branch, path: chosen.path } : null
  }

  async function build(): Promise<Snapshot> {
    const now = Date.now()
    try {
      workspace = await focused()
    } catch (error) {
      return assemble(null, [], now, 'Orca에서 작업공간 정보를 읽지 못했어요: ' + messageOf(error))
    }
    if (!workspace) return assemble(null, [], now, '선택한 작업공간이 없어요.')
    const view = { name: workspace.name, branch: workspace.branch, path: workspace.path }
    try {
      const found = await findCards(workspace.path)
      const cards = await buildCards(found, (ref) => readSession(ref, roots, now))
      return assemble(view, cards, now)
    } catch (error) {
      return assemble(view, [], now, '카드를 읽지 못했어요: ' + messageOf(error))
    }
  }

  async function publish(snapshot: Snapshot): Promise<void> {
    const json = JSON.stringify({ ...snapshot, generatedAt: 0 })
    if (json === lastJson) return
    lastJson = json
    orca.panels.post('monitor.changed', snapshot)
    const line = statusLine(snapshot)
    try {
      await orca.host.call(
        'statusBar.update',
        line ? { id: STATUS_ITEM, visible: true, ...line } : { id: STATUS_ITEM, visible: false }
      )
    } catch (error) {
      orca.log('statusBar.update failed: ' + messageOf(error))
    }
  }

  function refresh(): Promise<Snapshot> {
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
    orca.panels.handle('monitor.snapshot', async () => last ?? (await refresh())),
    orca.panels.handle('monitor.refresh', async () => refresh()),
    orca.panels.handle('monitor.openCard', async ({ path: file }) => {
      if (!workspace) return { opened: false }
      const base = workspace.path.replace(/\/+$/, '')
      if (!file.startsWith(base + '/')) return { opened: false }
      await orca.host.call('editor.open', { workspaceId: workspace.id, path: file.slice(base.length + 1) })
      return { opened: true }
    }),
    orca.commands.register('monitor.toggle', async () => {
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

let active: ReturnType<typeof createMonitor> | null = null

export default function activate(orca: OrcaWorkerApi): void {
  active = createMonitor(orca)
  void active.tick()
}

export function deactivate(): void {
  active?.stop()
  active = null
}

