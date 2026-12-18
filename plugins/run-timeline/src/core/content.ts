// Reads the full content of one step (or a turn's prompt) back from the session file, on demand.
// Only the lines the step points at are read, so the timeline itself stays small.
import { readRange } from '../shared/files'
import { asRecord, asString, parseJson } from '../shared/json'
import type { Agent, ContentPart, Source, Step, StepContent } from '../protocol'

/** Longest text sent to the panel per part; the rest is cut and the full length reported. */
export const PART_LIMIT = 60_000

async function lineAt(file: string, at: [number, number]): Promise<Record<string, unknown> | null> {
  return parseJson(await readRange(file, at[0], at[0] + at[1]))
}

function part(label: string, value: string, code: boolean): ContentPart {
  if (value.length <= PART_LIMIT) return { label, text: value, code }
  return { label, text: value.slice(0, PART_LIMIT), code, total: value.length }
}

/** Text of a content array (Codex input_text/output_text, Claude text blocks) or a plain string. */
export function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return value === undefined || value === null ? '' : JSON.stringify(value, null, 2)
  return value
    .map((item) => {
      const block = asRecord(item)
      if (!block) return ''
      const text = asString(block.text)
      if (text !== null) return text
      if (block.type === 'input_image' || block.type === 'image') return '[이미지]'
      return JSON.stringify(block)
    })
    .filter(Boolean)
    .join('\n')
}

/** A tool's arguments: a JSON string is pretty-printed, and a lone code or cmd field shown as is. */
export function argumentsOf(value: unknown): string {
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      return value
    }
  }
  const record = asRecord(parsed)
  if (record) {
    const keys = Object.keys(record)
    for (const key of ['cmd', 'code', 'command', 'input']) {
      if (typeof record[key] === 'string' && keys.length === 1) return record[key] as string
    }
  }
  return typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2)
}

function codexContent(step: Step, start: Record<string, unknown> | null, end: Record<string, unknown> | null): ContentPart[] {
  const payload = asRecord(start?.payload)
  if (!payload) return []
  if (step.kind === 'tool') {
    const parts = [part('입력', argumentsOf(payload.arguments ?? payload.input ?? payload.action ?? ''), true)]
    const output = asRecord(end?.payload)?.output
    if (output !== undefined) parts.push(part('출력', textOf(output), true))
    return parts
  }
  if (step.kind === 'thinking') {
    const summary = textOf(payload.summary)
    const content = textOf(payload.content)
    return [part('생각 요약', summary || content, false)]
  }
  return [part('응답', textOf(payload.content ?? payload.message), false)]
}

function claudeContent(step: Step, src: Source, start: Record<string, unknown> | null, end: Record<string, unknown> | null): ContentPart[] {
  const blocks = asRecord(start?.message)?.content
  const block = Array.isArray(blocks) && src.block !== undefined ? asRecord(blocks[src.block]) : null
  if (!block) return []
  if (step.kind === 'tool') {
    const parts = [part('입력', argumentsOf(block.input ?? ''), true)]
    const results = asRecord(end?.message)?.content
    const result = Array.isArray(results) ? results.map(asRecord).find((item) => item?.tool_use_id === src.id) : null
    if (result) parts.push(part('출력', textOf(result.content), true))
    return parts
  }
  if (step.kind === 'thinking') return [part('생각', asString(block.thinking) ?? '(암호화되어 볼 수 없어요)', false)]
  return [part('응답', asString(block.text) ?? '', false)]
}

export async function stepContent(file: string, agent: Agent, step: Step): Promise<StepContent> {
  const src = step.src
  const title = step.name
  if (!src) return { title, parts: [], note: '이 단계의 원문 위치가 기록되지 않았어요.' }
  const start = await lineAt(file, src.start)
  const end = src.end ? await lineAt(file, src.end) : null
  const parts = (agent === 'codex' ? codexContent(step, start, end) : claudeContent(step, src, start, end)).filter((item) => item.text)
  let note: string | null = null
  if (step.kind === 'tool' && step.end === null) note = '아직 실행 중이라 출력이 없어요.'
  else if (!parts.length) note = step.kind === 'thinking' ? '이 모델은 생각 내용을 기록하지 않았어요.' : '기록된 내용이 없어요.'
  return { title, parts, note }
}

export async function promptContent(file: string, agent: Agent, src: [number, number] | undefined): Promise<StepContent> {
  if (!src) return { title: '요청', parts: [], note: '요청 원문이 기록되지 않았어요.' }
  const record = await lineAt(file, src)
  const payload = asRecord(record?.payload)
  const value = agent === 'claude'
    ? asRecord(record?.message)?.content
    : payload?.type === 'user_message' ? payload.message : asRecord(payload?.item)?.content
  const text = textOf(value).trim()
  return { title: '요청', parts: text ? [part('요청 전문', text, false)] : [], note: text ? null : '기록된 내용이 없어요.' }
}
