// Copied from shared/ by scripts/sync-shared.mjs. Edit shared/, not this file.
// Locating and reading agent session files. Read-only.
import * as fs from 'node:fs/promises'
import path from 'node:path'

export type AgentRoots = { codexHome: string; claudeHome: string }

/** Reads the last bytes of a file; cut is true when the read started mid-file. */
export async function readTail(file: string, size: number, bytes: number): Promise<{ text: string; cut: boolean }> {
  const start = Math.max(0, size - bytes)
  return { text: await readRange(file, start, size), cut: start > 0 }
}

/** Reads bytes [start, end) of a file as UTF-8. */
export async function readRange(file: string, start: number, end: number): Promise<string> {
  if (end <= start) return ''
  const handle = await fs.open(file, 'r')
  try {
    const buffer = new Uint8Array(end - start)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
    return new TextDecoder().decode(buffer.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

export async function walkJsonl(dir: string, depth: number, found: (file: string) => void): Promise<void> {
  if (depth > 5) return
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) await walkJsonl(file, depth + 1, found)
    else if (entry.name.endsWith('.jsonl')) found(file)
  }
}

const CODEX_ID = /-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i

/** The session id a Codex rollout file name ends with. */
export function codexIdOf(file: string): string | null {
  const match = CODEX_ID.exec(file)
  return match ? match[1].toLowerCase() : null
}

/**
 * Codex rollouts written at or after since. A rollout lives in the folder of the day its session
 * started, and a long session keeps writing there for days, so the folder date is not enough.
 * Folder modification times are not reliable either, so every file is stat'ed; the walk is cached
 * for rescanMs because the tree only grows.
 */
export async function codexFilesSince(codexHome: string, since: number, rescanMs = 60_000): Promise<string[]> {
  const now = Date.now()
  let listing = codexListings.get(codexHome)
  if (!listing || now - listing.at > rescanMs) {
    const files: string[] = []
    await walkJsonl(path.join(codexHome, 'sessions'), 0, (file) => files.push(file))
    listing = { at: now, files }
    codexListings.set(codexHome, listing)
  }
  const recent: string[] = []
  for (const file of listing.files) {
    try {
      if ((await fs.stat(file)).mtimeMs >= since) recent.push(file)
    } catch {
      // Removed or archived since the walk.
    }
  }
  return recent
}

const codexListings = new Map<string, { at: number; files: string[] }>()

/** Every Claude Code transcript, one folder per project. */
export async function claudeFiles(claudeHome: string): Promise<string[]> {
  const root = path.join(claudeHome, 'projects')
  const files: string[] = []
  let projects: string[]
  try {
    projects = await fs.readdir(root)
  } catch {
    return files
  }
  for (const project of projects) {
    let names: string[]
    try {
      names = await fs.readdir(path.join(root, project))
    } catch {
      continue
    }
    for (const name of names) if (name.endsWith('.jsonl')) files.push(path.join(root, project, name))
  }
  return files
}

