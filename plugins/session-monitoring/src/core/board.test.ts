import { assert, test } from 'orca/testing'
import type { CardFile } from './board'
import { pickCanonical } from './board'
import { parseCard } from './card'

function file(root: string, updated: string, mtime: number, worktree?: string): CardFile {
  const lines = ['---', 'id: 2026-11-11-gateway-overview-tab', 'updated: ' + updated]
  if (worktree) lines.push('worktree: ' + worktree)
  lines.push('---', '# 개요 탭')
  return { path: root + '/.plans/in-progress/2026-11-11-gateway-overview-tab.md', root, mtime, card: parseCard(lines.join('\n')) }
}

test('keeps the copy living in the worktree its frontmatter names', () => {
  const owner = '/repo/.worktrees/gateway-overview'
  const picked = pickCanonical([
    file('/repo', '2026-11-11', 3, owner),
    file(owner, '2026-11-11', 1, owner),
    file('/repo/.worktrees/other', '2026-11-11', 2, owner)
  ])
  assert.equal(picked.length, 1)
  assert.equal(picked[0].root, owner)
  assert.equal(picked[0].copies, 3)
})

test('without an owner, keeps the newest updated date, then the newest file', () => {
  const byDate = pickCanonical([file('/a', '2026-11-12', 1), file('/b', '2026-11-11', 9)])
  assert.equal(byDate[0].root, '/a')
  const byTime = pickCanonical([file('/a', '2026-11-12', 1), file('/b', '2026-11-12', 9)])
  assert.equal(byTime[0].root, '/b')
})

