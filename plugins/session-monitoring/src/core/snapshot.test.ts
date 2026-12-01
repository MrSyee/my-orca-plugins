import { assert, test } from 'orca/testing'
import type { SessionLive } from '../protocol'
import type { FoundCard } from './board'
import { parseCard } from './card'
import { assemble, buildCards, statusLine } from './snapshot'

const NOW = Date.parse('2026-11-30T03:00:00.000Z')

const TOWER = parseCard(
  [
    '---',
    'id: tower',
    'title: 외부 API Engine',
    'kind: control-tower',
    'updated: 2026-11-30',
    '---',
    '## Tasks',
    '- [x] Task: 끝난 작업',
    '  - Stage: done',
    '- [ ] Task: 리뷰 중',
    '  - Stage: implementing',
    '  - Session: codex:aaaaaaaa-0000-0000-0000-000000000001',
    '  - Card: ./issue.md',
    '- [ ] Task: 멈춘 작업',
    '  - Stage: merged',
    '  - Session: codex:aaaaaaaa-0000-0000-0000-000000000002',
    '- [ ] Task: 승인 대기',
    '  - Stage: gate2',
    '- [ ] Task: 아직 시작 전',
    '  - Stage: todo'
  ].join('\n')
)
const PLAN = parseCard(['---', 'id: plan', 'title: 일반 카드', 'updated: 2026-11-29', '---', '## Tasks', '- [x] 하나', '- [ ] 둘'].join('\n'))

const found: FoundCard[] = [
  { path: '/repo/.plans/in-progress/plan.md', root: '/repo', mtime: 1, card: PLAN, copies: 1 },
  { path: '/repo/.plans/in-progress/tower.md', root: '/repo', mtime: 1, card: TOWER, copies: 2 }
]

function live(id: string, state: SessionLive['state'], reportedStage: SessionLive['reportedStage'] = null): SessionLive {
  return { agent: 'codex', id, state, title: null, model: null, lastActivityAt: NOW, turnStartedAt: null, lastMessage: null, reportedStage, recent: [] }
}

const sessions: Record<string, SessionLive> = {
  'aaaaaaaa-0000-0000-0000-000000000001': live('aaaaaaaa-0000-0000-0000-000000000001', 'working', 'review'),
  'aaaaaaaa-0000-0000-0000-000000000002': live('aaaaaaaa-0000-0000-0000-000000000002', 'aborted')
}

test('joins cards with their sessions and orders control-tower cards first', async () => {
  const cards = await buildCards(found, async (ref) => sessions[ref.id])
  assert.deepEqual(cards.map((card) => card.kind), ['control-tower', 'plan'])

  const tower = cards[0]
  assert.equal(tower.copies, 2)
  assert.deepEqual(tower.counts, { total: 5, finished: 1, working: 0, attention: 3, todo: 1 })

  const reviewing = tower.tasks[1]
  assert.equal(reviewing.session?.state, 'working')
  assert.equal(reviewing.unrecorded, 'review', 'the worker reported a later stage than the card')
  assert.equal(reviewing.card, '/repo/.plans/in-progress/issue.md')

  const plan = cards[1]
  assert.deepEqual(plan.counts, { total: 2, finished: 1, working: 0, attention: 0, todo: 1 })
})

test('raises alerts and a status line', async () => {
  const cards = await buildCards(found, async (ref) => sessions[ref.id])
  const snapshot = assemble({ name: 'platform-poc', branch: 'main', path: '/repo' }, cards, NOW)
  assert.deepEqual(
    snapshot.alerts.map((alert) => [alert.tone, alert.title]),
    [
      ['warning', '리뷰 중'],
      ['danger', '멈춘 작업']
    ]
  )
  assert.deepEqual(statusLine(snapshot), { text: '1/5 · ! 3', tone: 'danger', tooltip: '외부 API Engine' })
})

test('flags a card whose tasks are all finished but which is still in progress', async () => {
  const finished = parseCard(['---', 'id: old', 'title: 끝난 카드', '---', '## Tasks', '- [x] 하나', '- [x] 둘'].join('\n'))
  const cards = await buildCards([{ path: '/repo/.plans/in-progress/old.md', root: '/repo', mtime: 1, card: finished, copies: 1 }], async (ref) => sessions[ref.id])
  const snapshot = assemble(null, cards, NOW)
  assert.deepEqual(snapshot.alerts.map((alert) => alert.body), ['모든 작업이 끝났는데 카드가 아직 in-progress에 있어요.'])
})

