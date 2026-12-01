// Small text helpers shared by the parsers.
import { STAGES, type Stage } from '../protocol'

export function oneLine(text: string, limit = 240): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? flat.slice(0, limit - 1) + '…' : flat
}

/** Agent messages are Markdown; keep link labels and drop markup so a one-line preview reads. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#+s+/gm, '')
}

export function isStage(value: string): value is Stage {
  return (STAGES as readonly string[]).includes(value)
}

export function stageIndex(stage: Stage): number {
  return STAGES.indexOf(stage)
}

/** The stage a worker message reports on one of its first lines, as in "STAGE: review". */
export function reportedStageOf(message: string | null): Stage | null {
  if (!message) return null
  const lines = message.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 3)
  for (const line of lines) {
    const match = /^\**STAGE\**\s*:\s*\**\s*([a-z0-9]+)/i.exec(line)
    if (match) {
      const value = match[1].toLowerCase()
      return isStage(value) ? value : null
    }
  }
  return null
}

