// The Session Monitoring sidebar panel. The worker reads cards and sessions; this file only draws.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  set,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  Text,
  type PanelContext,
  type Tone
} from 'orca'
import type { CardView, LiveState, Snapshot, Stage, TaskView } from './protocol'

const data = atom<Snapshot | null>(null)
const failed = atom<string | null>(null)
const filter = atom('filter', 'open', { persist: 'plugin' })
const opened = atom<string | null>(null)

/** Stages a task passes through on its way to done; dropped sits outside the bar. */
const TRACK: readonly Stage[] = ['planning', 'gate1', 'implementing', 'mr', 'review', 'gate2', 'merged', 'verified', 'done']

const STATE_TEXT: Record<LiveState, string> = {
  working: '작업 중',
  stalled: '멈춤 의심',
  idle: '대기',
  aborted: '중단됨',
  missing: '기록 없음'
}

const STATE_TONE: Record<LiveState, Tone> = {
  working: 'success',
  stalled: 'danger',
  idle: 'neutral',
  aborted: 'danger',
  missing: 'warning'
}

async function load(name: 'monitor.snapshot' | 'monitor.refresh'): Promise<void> {
  try {
    set(data, await plugin.request(name))
    set(failed, null)
  } catch (error) {
    set(failed, error instanceof Error ? error.message : String(error))
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('monitor.changed', (snapshot) => set(data, snapshot)))
  void load('monitor.snapshot')
}

function stageTone(task: TaskView): Tone {
  if (task.finished) return 'success'
  if (task.invalidStage || task.blocked) return 'warning'
  if (task.stage === 'gate1' || task.stage === 'gate2') return 'warning'
  if (!task.stage || task.stage === 'todo') return 'neutral'
  return 'accent'
}

function stageLabel(task: TaskView): string {
  if (task.invalidStage) return task.invalidStage + '?'
  if (task.stage) return task.stage
  return task.checked ? 'done' : 'todo'
}

/** Orca's Progress takes a percent from 0 to 100. */
function stageProgress(stage: Stage | null): number | null {
  if (!stage || stage === 'todo' || stage === 'dropped') return null
  return Math.round(((TRACK.indexOf(stage) + 1) / TRACK.length) * 100)
}

function shortId(ref: string): string {
  const [agent, id] = ref.includes(':') ? ref.split(':') : ['codex', ref]
  return agent + ':' + id.trim().slice(0, 8)
}

function TaskDetail({ task }: { task: TaskView }) {
  const session = task.session
  return (
    <Box paddingX="sm" paddingY="xs" radius="sm" background="muted">
      <Stack gap="xs">
        {task.sessionRef ? (
          <Text size="xs" muted>
            세션 {shortId(task.sessionRef)}
            {session?.title ? ' · ' + session.title : ''}
            {session?.model ? ' · ' + session.model : task.model ? ' · ' + task.model : ''}
          </Text>
        ) : (
          <Text size="xs" muted>
            카드에 세션이 적혀 있지 않아요.
          </Text>
        )}
        {task.branch ? (
          <Text size="xs" muted truncate>
            브랜치 {task.branch}
          </Text>
        ) : null}
        {task.mr ? (
          <Text size="xs" muted truncate>
            MR {task.mr}
          </Text>
        ) : null}
        {task.unrecorded ? (
          <Text size="xs" tone="warning">
            워커 보고 {task.unrecorded} · 카드 {task.stage}
          </Text>
        ) : null}
        {task.blocked ? (
          <Text size="xs" tone="warning">
            막힘: {task.blocked}
          </Text>
        ) : null}
        {session?.lastMessage ? <Text size="sm">{session.lastMessage}</Text> : null}
        {session?.recent.length ? (
          <Stack gap="none">
            {session.recent.map((line, index) => (
              <Text key={String(index) + line} size="xs" muted truncate>
                {line}
              </Text>
            ))}
          </Stack>
        ) : null}
        {task.card ? (
          <Row>
            <Button size="xs" variant="ghost" icon="file-text" onPress={() => void plugin.request('monitor.openCard', { path: task.card ?? '' })}>
              이슈 카드 열기
            </Button>
          </Row>
        ) : null}
      </Stack>
    </Box>
  )
}

function TaskRow({ card, task }: { card: CardView; task: TaskView }) {
  const key = card.id + '/' + task.key
  const isOpen = read(opened) === key
  const progress = stageProgress(task.stage)
  const session = task.session
  return (
    <Stack gap="xs">
      <Box paddingX="xs" paddingY="xs" radius="sm" background={isOpen ? 'muted' : 'none'}>
        <Stack gap="xs">
          <Row justify="between" align="center" gap="xs">
            <IconButton
              icon={isOpen ? 'collapse' : 'expand'}
              label={(isOpen ? '접기: ' : '펼치기: ') + task.title}
              variant="ghost"
              size="xs"
              onPress={() => set(opened, isOpen ? null : key)}
            />
            <Box grow shrink minWidth={0}>
              <Text size="sm" truncate>
                {task.title}
              </Text>
            </Box>
            <Box shrink={false}>
              <Badge tone={stageTone(task)}>{stageLabel(task)}</Badge>
            </Box>
          </Row>
          {progress !== null && !task.finished ? <Progress label={task.title + ' 단계'} labelHidden value={progress} /> : null}
          {session && !task.finished ? (
            <Row gap="xs" align="center">
              <Box shrink={false}>
                <Badge tone={STATE_TONE[session.state]}>{STATE_TEXT[session.state]}</Badge>
              </Box>
              {session.lastActivityAt ? (
                <Box shrink={false}>
                  <Text size="xs" muted>
                    <RelativeTime at={session.lastActivityAt} format="short" />
                  </Text>
                </Box>
              ) : null}
              {session.lastMessage ? (
                <Box grow shrink minWidth={0}>
                  <Text size="xs" muted truncate>
                    {session.lastMessage}
                  </Text>
                </Box>
              ) : null}
            </Row>
          ) : null}
        </Stack>
      </Box>
      {isOpen ? <TaskDetail task={task} /> : null}
    </Stack>
  )
}

function CardSection({ card, showFinished }: { card: CardView; showFinished: boolean }) {
  const { counts } = card
  const tasks = showFinished ? card.tasks : card.tasks.filter((task) => !task.finished)
  const hidden = card.tasks.length - tasks.length
  return (
    <Box padding="sm" radius="md" border background="card">
      <Stack gap="sm">
        <Stack gap="xs">
          <Row justify="between" align="center" gap="xs">
            <Box grow shrink minWidth={0}>
              <Text weight="semibold" truncate>
                {card.title}
              </Text>
            </Box>
            <Box shrink={false}>
              <Text size="xs" muted>
                {counts.finished + '/' + counts.total}
              </Text>
            </Box>
          </Row>
          <Row gap="xs" wrap>
            {card.kind === 'control-tower' ? <Badge tone="accent">control-tower</Badge> : null}
            {counts.working ? <Badge tone="success">진행 {counts.working}</Badge> : null}
            {counts.attention ? <Badge tone="warning">확인 필요 {counts.attention}</Badge> : null}
            {counts.todo ? <Badge>대기 {counts.todo}</Badge> : null}
            {card.copies > 1 ? (
              <Text size="xs" muted>
                사본 {card.copies}개 중 하나
              </Text>
            ) : null}
          </Row>
          {counts.total ? <Progress label={card.title + ' 진행률'} labelHidden value={Math.round((counts.finished / counts.total) * 100)} /> : null}
        </Stack>
        {tasks.length ? (
          <Stack gap="none">
            {tasks.map((task) => (
              <TaskRow key={task.key} card={card} task={task} />
            ))}
          </Stack>
        ) : (
          <Text size="xs" muted>
            {card.tasks.length ? '남은 작업이 없어요.' : '작업 체크리스트가 없어요.'}
          </Text>
        )}
        {hidden ? (
          <Text size="xs" muted>
            {'완료한 작업 ' + hidden + '개는 숨겼어요.'}
          </Text>
        ) : null}
        <Row>
          <Button size="xs" variant="ghost" icon="file-text" onPress={() => void plugin.request('monitor.openCard', { path: card.path })}>
            카드 열기
          </Button>
        </Row>
      </Stack>
    </Box>
  )
}

function Alerts({ snapshot }: { snapshot: Snapshot }) {
  if (!snapshot.alerts.length) return null
  const shown = snapshot.alerts.slice(0, 4)
  const rest = snapshot.alerts.length - shown.length
  return (
    <Stack gap="xs">
      {shown.map((alert, index) => (
        <Callout key={String(index) + alert.taskKey} tone={alert.tone} title={alert.title}>
          {alert.body}
        </Callout>
      ))}
      {rest ? (
        <Text size="xs" muted>
          알림 {rest}개가 더 있어요.
        </Text>
      ) : null}
    </Stack>
  )
}

function Cards({ snapshot, showFinished }: { snapshot: Snapshot; showFinished: boolean }) {
  const towers = snapshot.cards.filter((card) => card.kind === 'control-tower')
  const plans = snapshot.cards.filter((card) => card.kind === 'plan')
  return (
    <Stack gap="sm">
      {towers.map((card) => (
        <CardSection key={card.path} card={card} showFinished={showFinished} />
      ))}
      {plans.length ? (
        towers.length ? (
          <Collapsible title={'진행 중인 계획 카드 · ' + plans.length} defaultOpen={false}>
            <Stack gap="sm">
              {plans.map((card) => (
                <CardSection key={card.path} card={card} showFinished={showFinished} />
              ))}
            </Stack>
          </Collapsible>
        ) : (
          plans.map((card) => <CardSection key={card.path} card={card} showFinished={showFinished} />)
        )
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const snapshot = read(data)
  const error = read(failed)
  if (!snapshot) {
    return error ? (
      <Callout tone="danger" title="불러오지 못했어요">
        {error}
      </Callout>
    ) : (
      <Skeleton shape="text" lines={4} label="불러오는 중" />
    )
  }
  const showFinished = read(filter) === 'all'
  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Stack gap="none">
          <Heading level={3}>Session Monitoring</Heading>
          {snapshot.workspace ? (
            <Text size="xs" muted truncate>
              {snapshot.workspace.name}
              {snapshot.workspace.branch ? ' · ' + snapshot.workspace.branch : ''}
            </Text>
          ) : null}
        </Stack>
        <Button size="xs" variant="ghost" icon="refresh" tooltip="지금 다시 읽기" onPress={() => void load('monitor.refresh')}>
          새로고침
        </Button>
      </Row>
      {snapshot.error ? <Callout tone="warning">{snapshot.error}</Callout> : null}
      {error ? <Callout tone="danger">{error}</Callout> : null}
      <Alerts snapshot={snapshot} />
      {snapshot.cards.length ? (
        <Tabs label="보기" value={showFinished ? 'all' : 'open'} onChange={(value) => set(filter, value)}>
          <Tab value="open" label="남은 작업">
            <Cards snapshot={snapshot} showFinished={false} />
          </Tab>
          <Tab value="all" label="전체">
            <Cards snapshot={snapshot} showFinished />
          </Tab>
        </Tabs>
      ) : snapshot.workspace ? (
        <EmptyState icon="file-text" title="진행 중인 카드가 없어요" description=".plans/in-progress에 카드가 생기면 여기에 보여요." />
      ) : null}
      <Text size="xs" muted>
        갱신 <RelativeTime at={snapshot.generatedAt} format="short" />
      </Text>
    </Stack>
  )
}

