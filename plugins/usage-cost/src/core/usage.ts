// Turns session files into dated, per-model token rows. Read-only; files are re-read only from
// where the last read stopped.
import * as fs from 'node:fs/promises'
import { readRange } from '../shared/files'
import { asNumber, asRecord, asString, parseJson, timeOf, wholeLines } from '../shared/json'
import type { Tokens } from '../protocol'

/** effort is the reasoning effort the call ran with (low, medium, high, ...), when recorded. */
export type UsageRow = { at: number; model: string; effort: string | null; tokens: Tokens; turnIndex?: number }

/** A prompt the user sent, and the model that answered it (null until a call is seen). */
export type Turn = { at: number; model: string | null; promptPreview?: string }

export type FileUsage = {
  agent: 'codex' | 'claude'
  id: string
  parent: string | null
  cwd: string | null
  title: string | null
  rows: UsageRow[]
  /** When the user started each conversation turn (one prompt and the work it triggered). */
  turns: Turn[]
}

type Cursor = {
  size: number
  offset: number
  usage: FileUsage
  /** Codex: the cumulative totals of the last token_count, to turn totals into deltas. */
  last: Tokens & { total: number }
  model: string | null
  effort: string | null
  activeTurn: number | undefined
  codexTurnId: string | null
  seenMessages: Set<string>
}

const cursors = new Map<string, Cursor>()
const ZERO = { input: 0, cached: 0, cacheWrite: 0, output: 0, total: 0 }

function promptPreview(content: unknown): string | undefined {
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.map(asRecord).filter((block) => block?.type === 'text').map((block) => asString(block?.text) ?? '').join(' ')
    : ''
  const plain = text.replace(/\s+/gu, ' ').trim()
  if (!plain) return undefined
  const prefix = plain.match(/^.{1,96}/u)?.[0] ?? ''
  return prefix.length < plain.length ? prefix + '…' : prefix
}

function codexTotals(value: unknown): (Tokens & { total: number }) | null {
  const usage = asRecord(value)
  if (!usage) return null
  return {
    input: asNumber(usage.input_tokens),
    cached: asNumber(usage.cached_input_tokens),
    cacheWrite: asNumber(usage.cache_write_input_tokens),
    output: asNumber(usage.output_tokens),
    total: asNumber(usage.total_tokens)
  }
}

function codexLine(cursor: Cursor, record: Record<string, unknown>): void {
  const payload = asRecord(record.payload)
  if (!payload) return
  if (record.type === 'session_meta') {
    // Forked and subagent rollouts repeat the parent's meta later; only the first is theirs.
    if (cursor.usage.id) return
    cursor.usage.id = asString(payload.id) ?? ''
    cursor.usage.parent = asString(payload.parent_thread_id)
    cursor.usage.cwd = asString(payload.cwd)
    return
  }
  if (record.type === 'turn_context') {
    cursor.model = asString(payload.model) ?? cursor.model
    cursor.effort = asString(payload.effort) ?? asString(payload.reasoning_effort) ?? cursor.effort
    return
  }
  if (record.type === 'event_msg' && payload.type === 'task_started') {
    const at = timeOf(record)
    cursor.activeTurn = at ? cursor.usage.turns.length : undefined
    cursor.codexTurnId = asString(payload.turn_id)
    if (at) cursor.usage.turns.push({ at, model: cursor.model })
    return
  }
  if (record.type === 'event_msg' && (payload.type === 'task_complete' || payload.type === 'turn_aborted')) {
    const id = asString(payload.turn_id)
    if (!id || !cursor.codexTurnId || id === cursor.codexTurnId) cursor.activeTurn = undefined
    return
  }
  if (record.type === 'event_msg' && cursor.activeTurn !== undefined) {
    const item = asRecord(payload.item)
    const id = asString(payload.turn_id)
    const content = payload.type === 'user_message' ? payload.message : payload.type === 'item_completed' && item?.type === 'UserMessage' ? item.content : undefined
    // Keep the initiating input; later steering messages need not be the cause of earlier usage.
    if (content !== undefined && (!id || id === cursor.codexTurnId)) {
      const turn = cursor.usage.turns[cursor.activeTurn]
      turn.promptPreview ??= promptPreview(content) ?? ''
    }
  }
  if (record.type !== 'event_msg' || payload.type !== 'token_count') return
  const info = asRecord(payload.info)
  const total = codexTotals(info?.total_token_usage)
  if (!total) return
  let delta: Tokens
  if (cursor.last.total > 0 && total.total >= cursor.last.total) {
    delta = {
      input: total.input - cursor.last.input,
      cached: total.cached - cursor.last.cached,
      cacheWrite: total.cacheWrite - cursor.last.cacheWrite,
      output: total.output - cursor.last.output
    }
  } else {
    // The first count can include prior history, and compaction can reset totals.
    // Charge only this call, but keep the full counter as the next baseline.
    const last = codexTotals(info?.last_token_usage) ?? total
    delta = { input: last.input, cached: last.cached, cacheWrite: last.cacheWrite, output: last.output }
  }
  cursor.last = total
  const at = timeOf(record)
  if (at && (delta.input > 0 || delta.output > 0) && cursor.model) {
    // A turn opened before its turn_context named the model takes the model of its first call.
    const turn = cursor.activeTurn === undefined ? undefined : cursor.usage.turns[cursor.activeTurn]
    if (turn && turn.model === null) turn.model = cursor.model
    cursor.usage.rows.push({ at, model: cursor.model, effort: cursor.effort, tokens: delta, turnIndex: cursor.activeTurn })
  }
}

function claudeLine(cursor: Cursor, record: Record<string, unknown>): void {
  if (!cursor.usage.id) cursor.usage.id = asString(record.sessionId) ?? ''
  if (!cursor.usage.cwd) cursor.usage.cwd = asString(record.cwd)
  if (record.type === 'ai-title') {
    cursor.usage.title = asString(record.aiTitle) ?? cursor.usage.title
    return
  }
  // Claude Code logs each API request's parameters; the effort sits in output_config.
  if (record.type === 'api-request') {
    const params = asRecord(record.params)
    cursor.effort = asString(asRecord(params?.output_config)?.effort) ?? cursor.effort
    return
  }
  if (record.type === 'user') {
    // A typed prompt, not a tool result fed back or a subagent's own prompt.
    if (record.isSidechain === true || record.isMeta === true) return
    const content = asRecord(record.message)?.content
    const typed = typeof content === 'string' || (Array.isArray(content) && content.some((block) => asRecord(block)?.type === 'text'))
    const at = timeOf(record)
    if (typed && at) {
      cursor.activeTurn = cursor.usage.turns.length
      const turn: Turn = { at, model: null }
      if (!Array.isArray(content) || !content.some((block) => asRecord(block)?.type === 'tool_result')) {
        const preview = promptPreview(content)
        if (preview && !/^<(?:system-reminder|local-command-(?:caveat|stdout|stderr)|task-notification)\b/u.test(preview)) turn.promptPreview = preview
      }
      cursor.usage.turns.push(turn)
    }
    return
  }
  if (record.type !== 'assistant') return
  const message = asRecord(record.message)
  const usage = asRecord(message?.usage)
  const model = asString(message?.model)
  if (!message || !usage || !model || model === '<synthetic>') return
  // One API message is written once per content block with the same usage; count it once.
  const id = asString(message.id) ?? asString(record.uuid)
  if (id) {
    if (cursor.seenMessages.has(id)) return
    cursor.seenMessages.add(id)
  }
  const cached = asNumber(usage.cache_read_input_tokens)
  const cacheWrite = asNumber(usage.cache_creation_input_tokens)
  const tokens = { input: asNumber(usage.input_tokens) + cached + cacheWrite, cached, cacheWrite, output: asNumber(usage.output_tokens) }
  const at = timeOf(record)
  if (at && (tokens.input > 0 || tokens.output > 0)) {
    const turnIndex = record.isSidechain === true ? undefined : cursor.activeTurn
    const turn = turnIndex === undefined ? undefined : cursor.usage.turns[turnIndex]
    if (turn && turn.model === null) turn.model = model
    cursor.usage.rows.push({ at, model, effort: cursor.effort, tokens, turnIndex })
  }
}

/** Reads what was appended to a session file since the last call. */
export async function readUsage(file: string, agent: 'codex' | 'claude'): Promise<FileUsage | null> {
  let stat
  try {
    stat = await fs.stat(file)
  } catch {
    cursors.delete(file)
    return null
  }
  let cursor = cursors.get(file)
  if (!cursor || stat.size < cursor.size) {
    const claudeId = agent === 'claude' ? (file.split('/').pop() ?? '').replace(/\.jsonl$/, '') : ''
    cursor = {
      size: 0,
      offset: 0,
      usage: { agent, id: claudeId, parent: null, cwd: null, title: null, rows: [], turns: [] },
      last: { ...ZERO },
      model: null,
      effort: null,
      activeTurn: undefined,
      codexTurnId: null,
      seenMessages: new Set()
    }
    cursors.set(file, cursor)
  }
  if (stat.size > cursor.offset) {
    const text = await readRange(file, cursor.offset, stat.size)
    // Keep a trailing partial line for the next read.
    const end = text.lastIndexOf('\n')
    if (end >= 0) {
      const chunk = text.slice(0, end + 1)
      cursor.offset += new TextEncoder().encode(chunk).length
      for (const line of wholeLines(chunk, false)) {
        const record = parseJson(line)
        if (!record) continue
        if (agent === 'codex') codexLine(cursor, record)
        else claudeLine(cursor, record)
      }
    }
  }
  cursor.size = stat.size
  return cursor.usage.id ? cursor.usage : null
}

/** For tests. */
export function resetUsage(): void {
  cursors.clear()
}

