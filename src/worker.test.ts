import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as main from './worker'

test('answers that no workspace is focused', async () => {
  const host = mockHost({ results: { 'workspace.readContext': null } })
  const worker = await mountWorker(main, { host })
  const answer = await worker.request('monitor.snapshot')
  assert.equal(answer.workspace, null)
  assert.equal(answer.error, '선택한 작업공간이 없어요.')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('reads the focused workspace cards from disk', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'osm-'))
  await fs.mkdir(path.join(root, '.plans', 'in-progress'), { recursive: true })
  await fs.writeFile(
    path.join(root, '.plans', 'in-progress', '2026-11-30-demo.md'),
    ['---', 'id: 2026-11-30-demo', 'title: 데모', 'kind: control-tower', '---', '## Tasks', '- [x] 하나', '  - Stage: done', '- [ ] 둘', '  - Stage: review'].join('\n'),
    'utf8'
  )
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }],
        truncated: false
      },
      'statusBar.update': { ok: true }
    }
  })
  const worker = await mountWorker(main, { host })
  const answer = await worker.request('monitor.refresh')
  assert.equal(answer.error, null)
  assert.equal(answer.cards.length, 1)
  assert.equal(answer.cards[0].kind, 'control-tower')
  assert.deepEqual(answer.cards[0].counts, { total: 2, finished: 1, working: 1, attention: 0, todo: 0 })
  const bar = host.callsOf('statusBar.update').at(-1) as { text?: string }
  assert.equal(bar.text, '1/2 · ● 1')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

