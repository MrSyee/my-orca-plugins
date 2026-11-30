// Parses a plan-board card: frontmatter and the task checklist with its Progress Tracking lines.
import type { Stage } from '../protocol'
import { isStage } from './text'

export type ParsedTask = {
  title: string
  checked: boolean
  stage: Stage | null
  invalidStage: string | null
  session: string | null
  card: string | null
  mr: string | null
  blocked: string | null
  model: string | null
  branch: string | null
}

export type ParsedCard = {
  frontmatter: Record<string, string>
  title: string
  tasks: ParsedTask[]
}

const FIELD = /^\s+[-*]\s+(Stage|Session|Card|MR|Blocked|Model|Branch)\s*:\s*(.*)$/i
const TASK = /^[-*]\s+\[([ xX])\]\s+(.+)$/
const TASK_SECTION = /^##\s+(tasks|작업|tasks?\s*\/|할 일)/i

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'") && trimmed.endsWith(trimmed[0])) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseFrontmatter(lines: string[]): { data: Record<string, string>; bodyStart: number } {
  if (lines[0]?.trim() !== '---') return { data: {}, bodyStart: 0 }
  const data: Record<string, string> = {}
  for (let index = 1; index < lines.length; index++) {
    const line = lines[index]
    if (line.trim() === '---') return { data, bodyStart: index + 1 }
    const match = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (match) data[match[1]] = unquote(match[2])
  }
  return { data: {}, bodyStart: 0 }
}

/** A field value; empty, "-" and placeholder values such as "<issue card path>" count as unset. */
function valueOf(raw: string): string | null {
  const value = unquote(raw.replace(/\s+$/, ''))
  if (!value || value === '-' || value === '—' || /^<.*>$/.test(value)) return null
  return value
}

function taskLines(body: string[]): number[] {
  const sectionStart = body.findIndex((line) => TASK_SECTION.test(line))
  if (sectionStart === -1) {
    return body.flatMap((line, index) => (TASK.test(line) ? [index] : []))
  }
  const indexes: number[] = []
  for (let index = sectionStart + 1; index < body.length; index++) {
    if (/^##\s/.test(body[index])) break
    if (TASK.test(body[index])) indexes.push(index)
  }
  return indexes
}

export function parseCard(text: string): ParsedCard {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const { data, bodyStart } = parseFrontmatter(lines)
  const body = lines.slice(bodyStart)
  const heading = body.find((line) => /^#\s+/.test(line))
  const title = data.title || (heading ? heading.replace(/^#\s+/, '').trim() : '')

  const tasks: ParsedTask[] = []
  for (const start of taskLines(body)) {
    const match = TASK.exec(body[start])
    if (!match) continue
    const task: ParsedTask = {
      title: match[2].replace(/^Task\s*:\s*/i, '').trim(),
      checked: match[1] !== ' ',
      stage: null,
      invalidStage: null,
      session: null,
      card: null,
      mr: null,
      blocked: null,
      model: null,
      branch: null
    }
    for (let index = start + 1; index < body.length; index++) {
      const line = body[index]
      if (!/^\s/.test(line) && line.trim()) break
      const field = FIELD.exec(line)
      if (!field) continue
      const value = valueOf(field[2])
      switch (field[1].toLowerCase()) {
        case 'stage': {
          const stage = value?.toLowerCase() ?? null
          if (stage && isStage(stage)) task.stage = stage
          else if (stage) task.invalidStage = value
          break
        }
        case 'session':
          task.session = value
          break
        case 'card':
          task.card = value
          break
        case 'mr':
          task.mr = value
          break
        case 'blocked':
          task.blocked = value
          break
        case 'model':
          task.model = value
          break
        case 'branch':
          task.branch = value
          break
      }
    }
    tasks.push(task)
  }
  return { frontmatter: data, title, tasks }
}

