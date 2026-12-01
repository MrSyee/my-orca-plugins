// Finds the in-progress plan cards of a repository: the checkout, plus every Git worktree,
// keeping one copy of a card that branches have copied into several worktrees.
import { execFile } from 'node:child_process'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { parseCard, type ParsedCard } from './card'

export type CardFile = {
  path: string
  /** The checkout the file was read from. */
  root: string
  mtime: number
  card: ParsedCard
}

export type FoundCard = CardFile & { copies: number }

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 5_000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      resolve(error ? null : stdout)
    })
  })
}

/** The workspace folder, then the other worktrees of its repository. */
export async function checkoutsOf(workspacePath: string): Promise<string[]> {
  const listed = await git(workspacePath, ['worktree', 'list', '--porcelain'])
  const roots = [workspacePath]
  if (listed) {
    for (const line of listed.split('\n')) {
      if (!line.startsWith('worktree ')) continue
      const root = line.slice('worktree '.length).trim()
      if (root && !roots.includes(root)) roots.push(root)
    }
  }
  return roots
}

type Cached = { mtime: number; card: ParsedCard }
const parsed = new Map<string, Cached>()

export async function readCards(root: string): Promise<CardFile[]> {
  const dir = path.join(root, '.plans', 'in-progress')
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return []
  }
  const cards: CardFile[] = []
  for (const name of names.filter((entry) => entry.endsWith('.md')).sort()) {
    const file = path.join(dir, name)
    try {
      const stat = await fs.stat(file)
      if (!stat.isFile()) continue
      let entry = parsed.get(file)
      if (!entry || entry.mtime !== stat.mtimeMs) {
        entry = { mtime: stat.mtimeMs, card: parseCard(await fs.readFile(file, 'utf8')) }
        parsed.set(file, entry)
      }
      cards.push({ path: file, root, mtime: stat.mtimeMs, card: entry.card })
    } catch {
      // A card removed between listing and reading.
    }
  }
  return cards
}

function idOf(file: CardFile): string {
  return file.card.frontmatter.id || path.basename(file.path, '.md')
}

function samePath(left: string, right: string): boolean {
  return path.resolve(left) === path.resolve(right)
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * One copy per card id. A copy living in the worktree its frontmatter names wins; otherwise the
 * newest frontmatter updated date, then the newest file.
 */
export function pickCanonical(files: CardFile[]): FoundCard[] {
  const groups = new Map<string, CardFile[]>()
  for (const file of files) {
    const id = idOf(file)
    const group = groups.get(id)
    if (group) group.push(file)
    else groups.set(id, [file])
  }
  const result: FoundCard[] = []
  for (const group of groups.values()) {
    const owned = group.filter((file) => file.card.frontmatter.worktree && samePath(file.card.frontmatter.worktree, file.root))
    const pool = owned.length ? owned : group
    const best = [...pool].sort((left, right) => {
      const byDate = compareText(right.card.frontmatter.updated ?? '', left.card.frontmatter.updated ?? '')
      return byDate !== 0 ? byDate : right.mtime - left.mtime
    })[0]
    result.push({ ...best, copies: group.length })
  }
  return result
}

export async function findCards(workspacePath: string): Promise<FoundCard[]> {
  const files: CardFile[] = []
  for (const root of await checkoutsOf(workspacePath)) files.push(...(await readCards(root)))
  return pickCanonical(files)
}

