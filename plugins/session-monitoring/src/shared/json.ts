// Copied from shared/ by scripts/sync-shared.mjs. Edit shared/, not this file.
// Defensive JSON helpers for session lines.

export function parseJson(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function timeOf(record: Record<string, unknown>): number | null {
  const at = asString(record.timestamp)
  if (!at) return null
  const ms = Date.parse(at)
  return Number.isFinite(ms) ? ms : null
}

/** Splits text into lines and drops the first, which a mid-file read may have cut. */
export function wholeLines(text: string, cutFirst: boolean): string[] {
  const lines = text.split('\n')
  if (cutFirst) lines.shift()
  return lines.filter((line) => line.trim().length > 0)
}

