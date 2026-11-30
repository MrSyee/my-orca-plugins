// Shared snapshot fixtures for panel tests and check scenarios.
import type { CardView, SessionLive, Snapshot, TaskView } from './protocol'

const NOW = Date.now()
const MINUTE = 60_000

function session(state: SessionLive['state'], minutesAgo: number, extra: Partial<SessionLive> = {}): SessionLive {
  return {
    agent: 'codex',
    id: '01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81',
    state,
    title: 'AIPLATFORM-4359 revision 루프 수정',
    model: 'gpt-6.2-sol medium',
    lastActivityAt: NOW - minutesAgo * MINUTE,
    turnStartedAt: state === 'working' ? NOW - 12 * MINUTE : null,
    lastMessage: null,
    reportedStage: null,
    recent: [],
    ...extra
  }
}

function task(key: number, title: string, fields: Partial<TaskView>): TaskView {
  return {
    key: String(key),
    title,
    checked: false,
    stage: 'todo',
    invalidStage: null,
    sessionRef: null,
    session: null,
    card: null,
    mr: null,
    blocked: null,
    model: null,
    branch: null,
    finished: false,
    unrecorded: null,
    ...fields
  }
}

const done = (key: number, title: string, mr: string): TaskView =>
  task(key, title, { checked: true, stage: 'done', finished: true, mr })

export const towerTasks: TaskView[] = [
  done(0, 'AIPLATFORM-4351 overload manager', '!225'),
  done(1, 'AIPLATFORM-4352 요청 크기 정책 결정', '!226'),
  done(2, 'AIPLATFORM-4350 model alias · Agent (MR1)', '!227'),
  task(3, 'AIPLATFORM-4350 model alias · Server (MR2)', {
    stage: 'merged',
    mr: '!228',
    sessionRef: 'codex:01a20644-7386-74d3-82c9-c2a98d87ce53',
    session: session('aborted', 36, {
      id: '01a20644-7386-74d3-82c9-c2a98d87ce53',
      title: 'LM gateway 역할과 외부 엔진 사용에 대한 R&D 리서치',
      model: 'claude-opus-5.5 high',
      lastMessage: 'dev-alpha 테스트 스크립트를 파일로 쓰려던 단계가 중단돼서 여기서 멈췄어요.'
    }),
    blocked: 'dev-alpha alias 검증이 남았어요'
  }),
  task(4, 'AIPLATFORM-4359 revision 루프 수정 (migration 084)', {
    stage: 'implementing',
    sessionRef: 'codex:01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81',
    session: session('working', 0, {
      reportedStage: 'mr',
      lastMessage: 'MR 변경 설명을 explain-diff로 만들고 있어요.',
      recent: ['$ go test ./control/...', 'edit 084_exclude_order.sql', 'tool send_message_to_thread']
    }),
    unrecorded: 'mr',
    branch: 'codex/binding-model-alias-server',
    model: 'gpt-6.2-sol medium',
    card: '/repo/.plans/in-progress/2026-11-30-revision-loop.md'
  }),
  task(5, 'AIPLATFORM-4355 alias p99 최적화', { stage: 'todo' }),
  task(6, 'v0.3.0 릴리스', { stage: 'gate2', blocked: '사용자가 직접 진행해요' })
]

export const tower: CardView = {
  id: '2026-11-23-external-engine',
  title: '외부 API Engine · OpenAI 호환',
  kind: 'control-tower',
  path: '/repo/.plans/in-progress/2026-11-23-external-engine.md',
  source: 'AIPLATFORM-4086',
  updated: '2026-11-30',
  branch: null,
  copies: 1,
  tasks: towerTasks,
  counts: { total: 7, finished: 3, working: 0, attention: 3, todo: 1 }
}

export const plan: CardView = {
  id: '2026-11-11-gateway-overview-tab',
  title: 'Gateway 상세 개요 탭',
  kind: 'plan',
  path: '/repo/.plans/in-progress/2026-11-11-gateway-overview-tab.md',
  source: null,
  updated: '2026-11-11',
  branch: 'codex/gateway-overview',
  copies: 4,
  tasks: [done(0, 'T1: 개요 데이터 함수', ''), task(1, 'T2: 개요 화면과 탭 연결', { checked: false, stage: null })],
  counts: { total: 2, finished: 1, working: 0, attention: 0, todo: 1 }
}

export const snapshot: Snapshot = {
  workspace: { name: 'platform-poc', branch: 'main', path: '/repo' },
  generatedAt: NOW,
  cards: [tower, plan],
  alerts: [
    { tone: 'warning', cardId: tower.id, taskKey: '4', title: 'AIPLATFORM-4359 revision 루프 수정 (migration 084)', body: '워커는 mr를 보고했는데 카드는 implementing예요.' },
    { tone: 'danger', cardId: tower.id, taskKey: '3', title: 'AIPLATFORM-4350 model alias · Server (MR2)', body: '마지막 턴이 중단됐어요.' }
  ],
  error: null
}

export const empty: Snapshot = {
  workspace: { name: 'agent-dashboard', branch: 'main', path: '/repo2' },
  generatedAt: NOW,
  cards: [],
  alerts: [],
  error: null
}

