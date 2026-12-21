// Turns one Codex or Claude Code session file into turns and timed steps (tool calls, thinking,
// responses). Read-only; a file is re-read only from where the last read stopped.
import * as fs from 'node:fs/promises'
import { readRange } from '../shared/files'
import { asRecord, asString, parseJson, timeOf } from '../shared/json'
import { costOf, priceOf } from './prices'
import type { Agent, Source, Step, Tokens, Usage } from '../protocol'

/** promptSrc is the line holding the full prompt. */
export type Turn = { start: number; end: number | null; prompt: string; promptSrc?: [number, number]; steps: Step[]; usages: Usage[] }

export type Run = {
  file: string
  agent: Agent
  id: string
  parent: string | null
  cwd: string | null
  title: string | null
  turns: Turn[]
  lastAt: number
}

type Cursor = {
  size: number
  offset: number
  run: Run
  /** When the last record of the open turn was written; thinking and responses run from here. */
  mark: number
  /** Open tool calls by call id. */
  open: Map<string, Step>
  codexTurnId: string | null
  /** Index of the first step the next model call has not claimed yet. */
  unclaimed: number
  model: string | null
  /** Codex: true once token_usage_record lines appear; then token_count is not used. */
  hasUsageRecords: boolean
  /** Codex fallback: the last cumulative total, to turn totals into per-call usage. */
  lastTotal: number
  /** Claude Code writes one line per content block of a message; its usage is counted once. */
  lastMessage: string | null
  /** The line being read: [byte offset, byte length]. */
  line: [number, number]
}

const cursors = new Map<string, Cursor>()

function oneLine(content: unknown): string {
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.map(asRecord).filter((block) => block?.type === 'text' || block?.type === 'input_text').map((block) => asString(block?.text) ?? '').join(' ')
    : ''
  // Codex desktop puts attachment notes before the request itself.
  const request = text.split('## My request:').at(-1) ?? text
  const plain = request.replace(/\s+/gu, ' ').trim()
  const prefix = plain.match(/^.{1,120}/u)?.[0] ?? ''
  return prefix.length < plain.length ? prefix + '…' : prefix
}

function openTurn(cursor: Cursor): Turn | null {
  const turn = cursor.run.turns.at(-1)
  return turn && turn.end === null ? turn : null
}

function startTurn(cursor: Cursor, at: number, prompt: string, promptSrc?: [number, number]): Turn {
  closeTurn(cursor, at)
  const turn: Turn = { start: at, end: null, prompt, promptSrc, steps: [], usages: [] }
  cursor.run.turns.push(turn)
  cursor.mark = at
  cursor.unclaimed = 0
  return turn
}

function closeTurn(cursor: Cursor, at: number): void {
  const turn = openTurn(cursor)
  if (!turn) return
  for (const step of turn.steps) if (step.end === null) step.end = at
  cursor.open.clear()
  turn.end = at
}

/** A step that ran from the last record until at, such as thinking or writing a reply. */
function spanStep(cursor: Cursor, kind: Step['kind'], at: number, block?: number): void {
  const turn = openTurn(cursor)
  if (!turn) return
  turn.steps.push({ kind, name: kind, start: Math.min(cursor.mark, at), end: at, src: { start: cursor.line, block } })
  cursor.mark = at
}

function startTool(cursor: Cursor, id: string | null, name: string, at: number, block?: number): void {
  const turn = openTurn(cursor)
  if (!turn) return
  const step: Step = { kind: 'tool', name, start: at, end: null, src: { start: cursor.line, block, id: id ?? undefined } }
  turn.steps.push(step)
  if (id) cursor.open.set(id, step)
  cursor.mark = at
}

function endTool(cursor: Cursor, id: string | null, at: number, error: boolean): void {
  const step = id ? cursor.open.get(id) : undefined
  if (!step || !id) return
  cursor.open.delete(id)
  step.end = Math.max(step.start, at)
  if (error) step.error = true
  if (step.src) step.src.end = cursor.line
  cursor.mark = at
}

/** Gives one model call's usage to the steps it produced since the previous call. */
function claim(cursor: Cursor, model: string, tokens: Tokens, sameCall = false): void {
  const turn = openTurn(cursor)
  if (!turn || (tokens.input === 0 && tokens.output === 0)) return
  let usage = turn.usages.at(-1)
  if (!sameCall || !usage) {
    const price = priceOf(model, {}, tokens.input)
    usage = { model, tokens, usd: price ? costOf(tokens, price) : null }
    turn.usages.push(usage)
  }
  const call = turn.usages.length
  for (const step of turn.steps.slice(cursor.unclaimed)) {
    step.call = call
    step.usage = usage
  }
  cursor.unclaimed = turn.steps.length
}

function codexTokens(value: unknown): Tokens | null {
  const usage = asRecord(value)
  if (!usage) return null
  const n = (key: string) => (typeof usage[key] === 'number' ? (usage[key] as number) : 0)
  return { input: n('input_tokens'), cached: n('cached_input_tokens'), cacheWrite: n('cache_write_input_tokens'), output: n('output_tokens') }
}

const FAILED_EXIT = /(?:exited with code|Exit code:?)\s*([1-9]\d*)/

function codexLine(cursor: Cursor, record: Record<string, unknown>, at: number | null): void {
  const payload = asRecord(record.payload)
  if (!payload) return
  const type = asString(payload.type)
  if (record.type === 'session_meta') {
    // Forked and subagent rollouts repeat the parent's meta later; only the first is theirs.
    if (cursor.run.id) return
    cursor.run.id = asString(payload.id) ?? ''
    cursor.run.parent = asString(payload.parent_thread_id)
    cursor.run.cwd = asString(payload.cwd)
    return
  }
  if (record.type === 'turn_context') {
    cursor.model = asString(payload.model) ?? cursor.model
    return
  }
  // Newer Codex writes one record per model call; older Codex only token_count with last usage.
  if (record.type === 'token_usage_record') {
    cursor.hasUsageRecords = true
    const tokens = codexTokens(payload.usage)
    if (tokens) claim(cursor, asString(payload.model) ?? cursor.model ?? 'unknown', tokens)
    return
  }
  if (!at) return
  if (record.type === 'event_msg') {
    if (type === 'token_count') {
      const info = asRecord(payload.info)
      const total = asRecord(info?.total_token_usage)?.total_tokens
      // token_count repeats the same totals at times; only a grown total is a new call.
      if (typeof total === 'number' && total !== cursor.lastTotal && !cursor.hasUsageRecords) {
        cursor.lastTotal = total
        const tokens = codexTokens(info?.last_token_usage)
        if (tokens) claim(cursor, cursor.model ?? 'unknown', tokens)
      }
    } else if (type === 'task_started') {
      startTurn(cursor, at, '')
      cursor.codexTurnId = asString(payload.turn_id)
    } else if (type === 'task_complete' || type === 'turn_aborted') {
      const id = asString(payload.turn_id)
      if (!id || !cursor.codexTurnId || id === cursor.codexTurnId) closeTurn(cursor, at)
    } else if (type === 'user_message' || (type === 'item_completed' && asRecord(payload.item)?.type === 'UserMessage')) {
      const turn = openTurn(cursor)
      const id = asString(payload.turn_id)
      if (turn && !turn.prompt && (!id || id === cursor.codexTurnId)) {
        turn.prompt = oneLine(type === 'user_message' ? payload.message : asRecord(payload.item)?.content)
        turn.promptSrc = cursor.line
      }
    }
    return
  }
  if (record.type !== 'response_item') return
  if (type === 'function_call' || type === 'custom_tool_call' || type === 'local_shell_call' || type === 'web_search_call') {
    startTool(cursor, asString(payload.call_id), asString(payload.name) ?? type.replace(/_call$/, ''), at)
  } else if (type === 'function_call_output' || type === 'custom_tool_call_output' || type === 'local_shell_call_output') {
    const output = payload.output
    const head = typeof output === 'string' ? output.slice(0, 300) : ''
    endTool(cursor, asString(payload.call_id), at, FAILED_EXIT.test(head))
  } else if (type === 'reasoning') {
    spanStep(cursor, 'thinking', at)
  } else if (type === 'agent_message' || (type === 'message' && payload.role === 'assistant')) {
    spanStep(cursor, 'response', at)
  }
}

function claudeLine(cursor: Cursor, record: Record<string, unknown>, at: number | null): void {
  if (!cursor.run.id) cursor.run.id = asString(record.sessionId) ?? ''
  if (!cursor.run.cwd) cursor.run.cwd = asString(record.cwd)
  if (record.type === 'ai-title') {
    cursor.run.title = asString(record.aiTitle) ?? cursor.run.title
    return
  }
  // Subagent work in the same file belongs to its Task call, not to the main timeline.
  if (!at || record.isSidechain === true) return
  const content = asRecord(record.message)?.content
  const blocks = Array.isArray(content) ? content.map(asRecord).filter((block) => block !== null) : []
  if (record.type === 'user') {
    if (record.isMeta === true) return
    const results = blocks.filter((block) => block.type === 'tool_result')
    for (const block of results) endTool(cursor, asString(block.tool_use_id), at, block.is_error === true)
    if (results.length) return
    const prompt = oneLine(content)
    if (prompt && !/^<(?:system-reminder|local-command-(?:caveat|stdout|stderr)|task-notification|command-)/u.test(prompt)) startTurn(cursor, at, prompt, cursor.line)
    return
  }
  if (record.type !== 'assistant') return
  const message = asRecord(record.message)
  const raw = Array.isArray(content) ? content : []
  for (const [index, value] of raw.entries()) {
    const block = asRecord(value)
    if (block?.type === 'tool_use') startTool(cursor, asString(block.id), asString(block.name) ?? 'tool', at, index)
    else if (block?.type === 'thinking' || block?.type === 'redacted_thinking') spanStep(cursor, 'thinking', at, index)
    else if (block?.type === 'text') spanStep(cursor, 'response', at, index)
  }
  const usage = asRecord(message?.usage)
  const model = asString(message?.model)
  if (usage && model && model !== '<synthetic>') {
    const id = asString(message?.id) ?? asString(record.uuid)
    const n = (key: string) => (typeof usage[key] === 'number' ? (usage[key] as number) : 0)
    const cached = n('cache_read_input_tokens')
    const cacheWrite = n('cache_creation_input_tokens')
    claim(cursor, model, { input: n('input_tokens') + cached + cacheWrite, cached, cacheWrite, output: n('output_tokens') }, id !== null && id === cursor.lastMessage)
    cursor.lastMessage = id
  }
  if (message?.stop_reason === 'end_turn') closeTurn(cursor, at)
}

/** Reads what was appended to a session file since the last call. */
export async function readRun(file: string, agent: Agent): Promise<Run | null> {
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
      run: { file, agent, id: claudeId, parent: null, cwd: null, title: null, turns: [], lastAt: 0 },
      mark: 0,
      open: new Map(),
      codexTurnId: null,
      unclaimed: 0,
      model: null,
      hasUsageRecords: false,
      lastTotal: -1,
      lastMessage: null,
      line: [0, 0]
    }
    cursors.set(file, cursor)
  }
  if (stat.size > cursor.offset) {
    const text = await readRange(file, cursor.offset, stat.size)
    // Keep a trailing partial line for the next read.
    const end = text.lastIndexOf('\n')
    if (end >= 0) {
      const chunk = text.slice(0, end + 1)
      const encoder = new TextEncoder()
      let position = cursor.offset
      for (const line of chunk.slice(0, -1).split('\n')) {
        const bytes = encoder.encode(line).length
        cursor.line = [position, bytes]
        position += bytes + 1
        const record = line.trim() ? parseJson(line) : null
        if (!record) continue
        const at = timeOf(record)
        if (agent === 'codex') codexLine(cursor, record, at)
        else claudeLine(cursor, record, at)
        if (at && at > cursor.run.lastAt) cursor.run.lastAt = at
      }
      cursor.offset = position
    }
  }
  cursor.size = stat.size
  return cursor.run.id ? cursor.run : null
}

/** The open turn's steps, with the gap since the last record shown as thinking still in progress. */
export function liveSteps(run: Run, turnIndex: number): Step[] {
  const turn = run.turns[turnIndex]
  if (!turn) return []
  const steps = turn.steps.slice()
  if (turn.end === null && !steps.some((step) => step.end === null)) {
    const from = Math.max(turn.start, steps.at(-1)?.end ?? turn.start)
    steps.push({ kind: 'thinking', name: 'thinking', start: from, end: null })
  }
  return steps
}

/** For tests. */
export function resetRuns(): void {
  cursors.clear()
}
