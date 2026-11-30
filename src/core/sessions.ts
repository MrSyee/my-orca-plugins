// Reads one Codex or Claude Code session by id and reports what it is doing now.
// Only file reads; nothing is written and no agent is contacted.
import * as fs from 'node:fs/promises'
import path from 'node:path'
import type { LiveState, SessionLive } from '../protocol'
import { asRecord, asString, oneLine, parseJson, plainText, reportedStageOf, timeOf, wholeLines } from './text'

export type SessionRoots = { codexHome: string; claudeHome: string }
export type SessionRef = { agent: 'codex' | 'claude'; id: string }

/** A turn still open after this long without a new record counts as stalled. */
export const STALL_MS = 20 * 60 * 1000
const TAIL_STEPS = [512 * 1024, 4 * 1024 * 1024]
const RECENT = 4

/** "codex:<id>", "claude:<id>" or a bare id (Codex). Extra words after the id are ignored. */
export function parseSessionRef(value: string | null): SessionRef | null {
  if (!value) return null
  const match = /^(?:(codex|claude)\s*:\s*)?([0-9a-zA-Z][0-9a-zA-Z-]{7,})/i.exec(value.trim())
  if (!match) return null
  const agent = (match[1]?.toLowerCase() ?? 'codex') as 'codex' | 'claude'
  return { agent, id: match[2] }
}

async function readTail(file: string, size: number, bytes: number): Promise<{ text: string; cut: boolean }> {
  const start = Math.max(0, size - bytes)
  const handle = await fs.open(file, 'r')
  try {
    const buffer = new Uint8Array(size - start)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
    return { text: new TextDecoder().decode(buffer.subarray(0, bytesRead)), cut: start > 0 }
  } finally {
    await handle.close()
  }
}

// ----- locating files -----------------------------------------------------------------------

type CodexIndex = { scannedAt: number; files: Map<string, string> }
const codexIndexes = new Map<string, CodexIndex>()
const RESCAN_MS = 30_000

async function walk(dir: string, depth: number, found: (file: string) => void): Promise<void> {
  if (depth > 5) return
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(file, depth + 1, found)
    else if (entry.name.endsWith('.jsonl')) found(file)
  }
}

async function codexFileFor(codexHome: string, id: string): Promise<string | null> {
  const now = Date.now()
  const key = id.toLowerCase()
  const index = codexIndexes.get(codexHome)
  const hit = index?.files.get(key)
  if (hit) return hit
  // A new session appears in the next scan; do not walk the tree on every miss.
  if (index && now - index.scannedAt < RESCAN_MS) return null
  const files = new Map<string, string>()
  await walk(path.join(codexHome, 'sessions'), 0, (file) => {
    const match = /-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(file)
    if (match) files.set(match[1].toLowerCase(), file)
  })
  codexIndexes.set(codexHome, { scannedAt: now, files })
  return files.get(key) ?? null
}

async function claudeFileFor(claudeHome: string, id: string): Promise<string | null> {
  const root = path.join(claudeHome, 'projects')
  let projects: string[]
  try {
    projects = await fs.readdir(root)
  } catch {
    return null
  }
  for (const project of projects) {
    const file = path.join(root, project, id + '.jsonl')
    try {
      if ((await fs.stat(file)).isFile()) return file
    } catch {
      // Not in this project.
    }
  }
  return null
}

// ----- titles -------------------------------------------------------------------------------

let titleCache: { file: string; mtime: number; titles: Map<string, string> } | null = null

async function codexTitle(codexHome: string, id: string): Promise<string | null> {
  const file = path.join(codexHome, 'session_index.jsonl')
  try {
    const stat = await fs.stat(file)
    if (!titleCache || titleCache.file !== file || titleCache.mtime !== stat.mtimeMs) {
      const titles = new Map<string, string>()
      for (const line of (await fs.readFile(file, 'utf8')).split('\n')) {
        const record = parseJson(line)
        const key = asString(record?.id)
        const name = asString(record?.thread_name)
        if (key && name) titles.set(key, name)
      }
      titleCache = { file, mtime: stat.mtimeMs, titles }
    }
    return titleCache.titles.get(id) ?? null
  } catch {
    return null
  }
}

// ----- parsing ------------------------------------------------------------------------------

type Turn = { state: 'open' | 'complete' | 'aborted'; startedAt: number | null }

function textOfContent(content: unknown): string | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  const parts: string[] = []
  for (const block of content) {
    const record = asRecord(block)
    const text = asString(record?.text)
    if (text) parts.push(text)
  }
  return parts.length ? parts.join('\n') : null
}

function commandText(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.length) return asString(value[value.length - 1])
  return null
}

export type ParsedSession = Omit<SessionLive, 'agent' | 'id' | 'title'> & { title: string | null }

function liveState(turn: Turn | null, lastActivityAt: number | null, now: number): LiveState {
  if (!turn) return lastActivityAt && now - lastActivityAt < STALL_MS ? 'working' : 'idle'
  if (turn.state === 'aborted') return 'aborted'
  if (turn.state === 'complete') return 'idle'
  return lastActivityAt && now - lastActivityAt > STALL_MS ? 'stalled' : 'working'
}

/** Parses the tail of a Codex rollout file. */
export function parseCodex(lines: string[], now: number): ParsedSession & { sawTurn: boolean } {
  let turn = null as Turn | null
  let lastActivityAt: number | null = null
  let lastMessage: string | null = null
  let lastFinal: string | null = null
  let reportedStage: ParsedSession['reportedStage'] = null
  let model: string | null = null
  const recent: string[] = []

  for (const line of lines) {
    const record = parseJson(line)
    if (!record) continue
    const at = timeOf(record)
    if (at) lastActivityAt = at
    const payload = asRecord(record.payload)
    if (!payload) continue
    if (record.type === 'turn_context') {
      const name = asString(payload.model)
      const effort = asString(payload.effort) ?? asString(payload.reasoning_effort)
      if (name) model = effort ? name + ' ' + effort : name
      continue
    }
    if (record.type !== 'event_msg') continue
    switch (payload.type) {
      case 'task_started':
        turn = { state: 'open', startedAt: at }
        break
      case 'task_complete': {
        turn = { state: 'complete', startedAt: turn?.startedAt ?? null }
        const final = asString(payload.last_agent_message)
        if (final) {
          lastFinal = final
          lastMessage = final
          reportedStage = reportedStageOf(final) ?? reportedStage
        }
        break
      }
      case 'turn_aborted':
        turn = { state: 'aborted', startedAt: turn?.startedAt ?? null }
        break
      case 'item_completed': {
        const item = asRecord(payload.item)
        if (!item) break
        if (item.type === 'AgentMessage') {
          const text = textOfContent(item.content)
          if (text) lastMessage = text
        } else if (item.type === 'CommandExecution') {
          const command = commandText(item.command)
          if (command) {
            const exit = typeof item.exit_code === 'number' && item.exit_code !== 0 ? ' (exit ' + item.exit_code + ')' : ''
            recent.push('$ ' + oneLine(command, 120) + exit)
          }
        } else if (item.type === 'McpToolCall') {
          const tool = asString(item.tool)
          if (tool) recent.push('tool ' + tool)
        } else if (item.type === 'FileChange') {
          const changes = asRecord(item.changes)
          const names = changes ? Object.keys(changes).map((file) => path.basename(file)) : []
          if (names.length) recent.push('edit ' + names.slice(0, 3).join(', '))
        }
        break
      }
    }
  }
  return {
    state: liveState(turn, lastActivityAt, now),
    sawTurn: turn !== null,
    title: null,
    model,
    lastActivityAt,
    turnStartedAt: turn?.state === 'open' ? turn.startedAt : null,
    lastMessage: lastMessage ? oneLine(plainText(lastMessage)) : lastFinal ? oneLine(plainText(lastFinal)) : null,
    reportedStage,
    recent: recent.slice(-RECENT)
  }
}

/** Parses the tail of a Claude Code transcript. */
export function parseClaude(lines: string[], now: number): ParsedSession & { sawTurn: boolean } {
  let lastActivityAt: number | null = null
  let lastMessage: string | null = null
  let reportedStage: ParsedSession['reportedStage'] = null
  let model: string | null = null
  let title: string | null = null
  let turn = null as Turn | null
  const recent: string[] = []

  for (const line of lines) {
    const record = parseJson(line)
    if (!record) continue
    if (record.type === 'ai-title') {
      title = asString(record.aiTitle) ?? title
      continue
    }
    if (record.type !== 'user' && record.type !== 'assistant') continue
    const at = timeOf(record)
    if (at) lastActivityAt = at
    const message = asRecord(record.message)
    if (!message) continue
    if (record.type === 'user') {
      const isPrompt = typeof message.content === 'string'
      if (isPrompt || !turn || turn.state !== 'open') turn = { state: 'open', startedAt: isPrompt ? at : (turn?.startedAt ?? at) }
      continue
    }
    model = asString(message.model) ?? model
    const content = Array.isArray(message.content) ? message.content : []
    for (const block of content) {
      const part = asRecord(block)
      if (!part) continue
      if (part.type === 'text') {
        const text = asString(part.text)
        if (text) {
          lastMessage = text
          reportedStage = reportedStageOf(text) ?? reportedStage
        }
      } else if (part.type === 'tool_use') {
        const input = asRecord(part.input)
        const detail = asString(input?.command) ?? asString(input?.description) ?? asString(input?.file_path)
        recent.push(asString(part.name) + (detail ? ' ' + oneLine(detail, 100) : ''))
      }
    }
    const stop = asString(message.stop_reason)
    if (stop === 'end_turn' || stop === 'stop_sequence') turn = { state: 'complete', startedAt: turn?.startedAt ?? null }
    else if (!turn || turn.state !== 'open') turn = { state: 'open', startedAt: at }
  }
  return {
    state: liveState(turn, lastActivityAt, now),
    sawTurn: turn !== null,
    title,
    model,
    lastActivityAt,
    turnStartedAt: turn?.state === 'open' ? turn.startedAt : null,
    lastMessage: lastMessage ? oneLine(plainText(lastMessage)) : null,
    reportedStage,
    recent: recent.slice(-RECENT)
  }
}

// ----- entry point --------------------------------------------------------------------------

type CacheEntry = { mtime: number; size: number; at: number; value: SessionLive }
const cache = new Map<string, CacheEntry>()

function missing(ref: SessionRef): SessionLive {
  return {
    agent: ref.agent,
    id: ref.id,
    state: 'missing',
    title: null,
    model: null,
    lastActivityAt: null,
    turnStartedAt: null,
    lastMessage: null,
    reportedStage: null,
    recent: []
  }
}

/** The live view of one session; files are re-read only after they change. */
export async function readSession(ref: SessionRef, roots: SessionRoots, now = Date.now()): Promise<SessionLive> {
  const file = ref.agent === 'codex' ? await codexFileFor(roots.codexHome, ref.id) : await claudeFileFor(roots.claudeHome, ref.id)
  if (!file) return missing(ref)
  let stat
  try {
    stat = await fs.stat(file)
  } catch {
    return missing(ref)
  }
  const key = ref.agent + ':' + file
  const cached = cache.get(key)
  // Stall depends on the clock, so a quiet working session is re-judged at least once a minute.
  if (cached && cached.mtime === stat.mtimeMs && cached.size === stat.size && now - cached.at < 60_000) return cached.value

  let parsed: (ParsedSession & { sawTurn: boolean }) | null = null
  for (const bytes of TAIL_STEPS) {
    const { text, cut } = await readTail(file, stat.size, bytes)
    const lines = wholeLines(text, cut)
    parsed = ref.agent === 'codex' ? parseCodex(lines, now) : parseClaude(lines, now)
    if (parsed.sawTurn || !cut) break
  }
  if (!parsed) return missing(ref)
  if (!parsed.lastActivityAt) parsed.lastActivityAt = stat.mtimeMs
  const title = ref.agent === 'codex' ? await codexTitle(roots.codexHome, ref.id) : parsed.title
  const value: SessionLive = { agent: ref.agent, id: ref.id, ...parsed, title }
  delete (value as Partial<{ sawTurn: boolean }>).sawTurn
  cache.set(key, { mtime: stat.mtimeMs, size: stat.size, at: now, value })
  return value
}

/** For tests: forget cached files and indexes. */
export function resetSessionCaches(): void {
  cache.clear()
  codexIndexes.clear()
  titleCache = null
}

