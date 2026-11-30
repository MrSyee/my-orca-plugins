import { assert, test } from 'orca/testing'
import { plainText, reportedStageOf } from './text'
import { parseSessionRef } from './sessions'

test('reads the STAGE line a dev-order worker puts first', () => {
  assert.equal(reportedStageOf('STAGE: review\n리뷰 반영을 마쳤어요.'), 'review')
  assert.equal(reportedStageOf('**STAGE: gate2**\n머지 승인을 요청해요.'), 'gate2')
  assert.equal(reportedStageOf('\nSTAGE: merged'), 'merged')
  assert.equal(reportedStageOf('STAGE: unknown'), null)
  assert.equal(reportedStageOf('본문 중간의 STAGE: review는 보고가 아니에요.'), null)
  assert.equal(reportedStageOf(null), null)
})

test('parses session references', () => {
  assert.deepEqual(parseSessionRef('codex:01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81'), {
    agent: 'codex',
    id: '01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81'
  })
  assert.deepEqual(parseSessionRef('claude: fa1786ff-d8a2-4303-a62b-fb46c48a9490 (리뷰어)'), {
    agent: 'claude',
    id: 'fa1786ff-d8a2-4303-a62b-fb46c48a9490'
  })
  assert.deepEqual(parseSessionRef('01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81'), {
    agent: 'codex',
    id: '01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81'
  })
  assert.equal(parseSessionRef(''), null)
  assert.equal(parseSessionRef(null), null)
})

test('turns a Markdown message into plain text', () => {
  assert.equal(plainText('[MR !230](https://gitlab/x)를 **머지**했어요. `abc`'), 'MR !230를 머지했어요. abc')
})

