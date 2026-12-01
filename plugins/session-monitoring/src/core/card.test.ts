import { assert, test } from 'orca/testing'
import { parseCard } from './card'

const TOWER = [
  '---',
  'id: 2026-11-23-external-engine',
  'title: 외부 API Engine',
  'kind: control-tower',
  'status: in-progress',
  'source: AIPLATFORM-4086',
  'updated: 2026-11-30',
  '---',
  '',
  '# 외부 API Engine',
  '',
  '## Scope',
  '- [ ] 이 체크박스는 Tasks 절 밖이라 세지 않아요',
  '',
  '## Tasks',
  '- [x] Task: AIPLATFORM-4351 overload manager',
  '  - Stage: done',
  '  - Session: codex:01a21c61-7199-7f62-8022-1e1ae1229dfd',
  '  - MR: !225',
  '- [ ] Task: AIPLATFORM-4359 revision 루프 수정',
  '  - Stage: implementing',
  '  - Session: codex:01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81',
  '  - Card: ../in-progress/2026-11-30-revision-loop.md',
  '  - Model: gpt-6.2-sol medium',
  '  - Branch: codex/binding-model-alias-server',
  '- [ ] Task: v0.3.0 릴리스',
  '  - Stage: todo',
  '  - Session:',
  '  - Card: <issue card path>',
  '  - Blocked: 사용자가 직접 진행해요',
  '- [ ] Task: 잘못 적은 단계',
  '  - Stage: Testing',
  '',
  '## Progress Log',
  '- [ ] 로그의 체크박스도 세지 않아요'
].join('\n')

test('reads frontmatter and the Progress Tracking lines of each task', () => {
  const card = parseCard(TOWER)
  assert.equal(card.frontmatter.kind, 'control-tower')
  assert.equal(card.title, '외부 API Engine')
  assert.equal(card.tasks.length, 4)

  const [done, working, todo, invalid] = card.tasks
  assert.equal(done.checked, true)
  assert.equal(done.stage, 'done')
  assert.equal(done.title, 'AIPLATFORM-4351 overload manager')
  assert.equal(done.mr, '!225')

  assert.equal(working.stage, 'implementing')
  assert.equal(working.session, 'codex:01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81')
  assert.equal(working.card, '../in-progress/2026-11-30-revision-loop.md')
  assert.equal(working.model, 'gpt-6.2-sol medium')
  assert.equal(working.branch, 'codex/binding-model-alias-server')

  assert.equal(todo.session, null, 'an empty value is unset')
  assert.equal(todo.card, null, 'a template placeholder is unset')
  assert.equal(todo.blocked, '사용자가 직접 진행해요')

  assert.equal(invalid.stage, null)
  assert.equal(invalid.invalidStage, 'Testing')
})

test('reads a plain plan card without Progress Tracking lines', () => {
  const card = parseCard(
    [
      '---',
      'id: 2026-11-11-gateway-overview-tab',
      'title: Gateway 상세 개요 탭',
      'status: in-progress',
      '---',
      '# Gateway 상세 개요 탭',
      '## 작업',
      '- [x] T1: 개요 데이터 함수와 단위 테스트',
      '  - 완료 기준: AC-02',
      '- [ ] T2: 개요 화면과 탭 연결'
    ].join('\n')
  )
  assert.equal(card.frontmatter.kind, undefined)
  assert.deepEqual(
    card.tasks.map((task) => [task.title, task.checked, task.stage]),
    [
      ['T1: 개요 데이터 함수와 단위 테스트', true, null],
      ['T2: 개요 화면과 탭 연결', false, null]
    ]
  )
})

test('falls back to the heading and to every checkbox when there is no task section', () => {
  const card = parseCard('# 메모\n- [ ] 하나\n- [x] 둘\n')
  assert.equal(card.title, '메모')
  assert.equal(card.tasks.length, 2)
})

