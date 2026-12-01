import { assert, test } from 'orca/testing'
import { cardBar, escape, render, stageBar } from './render.js'

const NOW = Date.parse('2026-11-30T05:00:00Z')

const snapshot = {
  workspace: { name: 'platform-poc', branch: 'main', path: '/repo' },
  generatedAt: NOW - 3000,
  error: null,
  alerts: [{ tone: 'danger', cardId: 't', taskKey: '1', title: '<멈춘 작업>', body: '마지막 턴이 중단됐어요.' }],
  cards: [
    {
      id: 't',
      title: '외부 API Engine',
      kind: 'control-tower',
      path: '/repo/.plans/in-progress/t.md',
      source: null,
      updated: '2026-11-30',
      branch: null,
      copies: 1,
      counts: { total: 3, finished: 1, working: 1, attention: 1, todo: 0 },
      tasks: [
        { key: '0', title: '끝난 작업', checked: true, stage: 'done', invalidStage: null, sessionRef: null, session: null, card: null, mr: null, blocked: null, model: null, branch: null, finished: true, unrecorded: null },
        {
          key: '1',
          title: '리뷰 중',
          checked: false,
          stage: 'review',
          invalidStage: null,
          sessionRef: 'codex:01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81',
          session: { agent: 'codex', id: 'x', state: 'working', title: null, model: 'gpt-6.2-sol medium', lastActivityAt: NOW - 5000, turnStartedAt: NOW - 600000, lastMessage: '테스트 중', reportedStage: null, recent: ['$ go test'] },
          card: null,
          mr: '!229',
          blocked: null,
          model: null,
          branch: 'codex/x',
          finished: false,
          unrecorded: null
        },
        { key: '2', title: '승인 대기', checked: false, stage: 'gate2', invalidStage: null, sessionRef: null, session: null, card: null, mr: null, blocked: '사용자 승인', model: null, branch: null, finished: false, unrecorded: null }
      ]
    }
  ]
}

test('escapes text from cards and sessions', () => {
  assert.equal(escape('<a href="x">&'), '&lt;a href=&quot;x&quot;&gt;&amp;')
  assert.ok(render(snapshot, { filter: 'open', opened: null }, NOW).includes('&lt;멈춘 작업&gt;'))
})

test('colours each passed stage and marks the current one', () => {
  const bar = stageBar('review')
  assert.equal((bar.match(/class="step hue-/g) ?? []).length, 5)
  assert.equal((bar.match(/step empty/g) ?? []).length, 4)
  assert.ok(bar.includes('step hue-pink now'))
  assert.ok(bar.includes('step hue-lavender'))
})

test('stacks finished, working and attention shares', () => {
  const bar = cardBar({ total: 4, finished: 2, working: 1, attention: 1, todo: 0 })
  assert.ok(bar.includes('hue-mint" style="width:50.00%"'))
  assert.ok(bar.includes('hue-sky" style="width:25.00%"'))
  assert.ok(bar.includes('hue-peach" style="width:25.00%"'))
  assert.equal(cardBar({ total: 0, finished: 0, working: 0, attention: 0, todo: 0 }), '')
})

test('hides finished tasks until the all tab, and opens a task detail', () => {
  const open = render(snapshot, { filter: 'open', opened: null }, NOW)
  assert.ok(!open.includes('끝난 작업'))
  assert.ok(open.includes('완료한 작업 1개는 숨겼어요.'))
  assert.ok(open.includes('작업 중'))
  assert.ok(open.includes('⏸ 사용자 승인'))
  const all = render(snapshot, { filter: 'all', opened: 't/1' }, NOW)
  assert.ok(all.includes('끝난 작업'))
  assert.ok(all.includes('세션 codex:01a22a07 · gpt-6.2-sol medium'))
  assert.ok(all.includes('이번 턴 10분째'))
  assert.ok(all.includes('$ go test'))
})

test('shows an empty state for a workspace without cards', () => {
  const html = render({ ...snapshot, cards: [], alerts: [] }, { filter: 'open', opened: null }, NOW)
  assert.ok(html.includes('진행 중인 카드가 없어요'))
})

