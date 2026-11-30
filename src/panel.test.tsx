import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { empty, snapshot } from './fixtures'

test('draws the control-tower card, its alerts and open tasks', async () => {
  const host = mockHost({ requests: { 'monitor.snapshot': snapshot } })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '외부 API Engine · OpenAI 호환' }))
  assert.ok(view.summary().includes('Callout danger "AIPLATFORM-4350 model alias · Server (MR2)"'))
  assert.ok(view.find({ text: 'AIPLATFORM-4359 revision 루프 수정 (migration 084)' }))
  assert.equal(view.find({ text: 'AIPLATFORM-4351 overload manager' }), null, 'finished tasks are hidden by default')
  assert.ok(view.find({ text: '완료한 작업 3개는 숨겼어요.' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('opens a task to show its session detail', async () => {
  const host = mockHost({ requests: { 'monitor.snapshot': snapshot } })
  const view = await mount(panel, { host })
  await view.press({ label: '펼치기: AIPLATFORM-4359 revision 루프 수정 (migration 084)' })
  assert.ok(view.find({ text: '워커 보고 mr · 카드 implementing' }))
  assert.ok(view.find({ text: '$ go test ./control/...' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('follows snapshots the worker posts', async () => {
  const host = mockHost({ requests: { 'monitor.snapshot': empty } })
  const view = await mount(panel, { host })
  assert.ok(view.summary().includes('EmptyState "진행 중인 카드가 없어요"'))
  await view.post('monitor.changed', snapshot)
  assert.ok(view.find({ text: '외부 API Engine · OpenAI 호환' }))
  await view.unmount()
})

