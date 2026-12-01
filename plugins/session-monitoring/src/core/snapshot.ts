// Joins plan cards with the sessions they name into what the panel draws.
import path from 'node:path'
import type { Alert, CardCounts, CardView, SessionLive, Snapshot, Stage, TaskView } from '../protocol'
import type { FoundCard } from './board'
import { parseSessionRef } from './sessions'
import { stageIndex } from './text'

export type SessionReader = (ref: { agent: 'codex' | 'claude'; id: string }) => Promise<SessionLive>

const FINISHED: readonly Stage[] = ['done', 'dropped']

function isFinished(task: { stage: Stage | null; checked: boolean }): boolean {
  return task.stage ? FINISHED.includes(task.stage) : task.checked
}

/** A later stage the worker reported than the card records. */
function unrecordedStage(stage: Stage | null, session: SessionLive | null): Stage | null {
  const reported = session?.reportedStage
  if (!reported || !stage || FINISHED.includes(stage)) return null
  return stageIndex(reported) > stageIndex(stage) ? reported : null
}

function needsAttention(task: TaskView): boolean {
  if (task.finished) return false
  if (task.blocked || task.invalidStage || task.unrecorded) return true
  if (task.stage === 'gate1' || task.stage === 'gate2') return true
  return task.session?.state === 'stalled' || task.session?.state === 'aborted'
}

function countsOf(tasks: TaskView[]): CardCounts {
  const counts: CardCounts = { total: tasks.length, finished: 0, working: 0, attention: 0, todo: 0 }
  for (const task of tasks) {
    if (task.finished) counts.finished++
    else if (needsAttention(task)) counts.attention++
    else if (task.session?.state === 'working') counts.working++
    else if (!task.stage || task.stage === 'todo') counts.todo++
    else counts.working++
  }
  return counts
}

function resolveCardLink(cardPath: string, link: string | null): string | null {
  if (!link) return null
  const clean = link.replace(/^\[.*?\]\((.*)\)$/, '$1')
  return clean.startsWith('/') ? clean : path.resolve(path.dirname(cardPath), clean)
}

function alertsOf(card: CardView): Alert[] {
  const alerts: Alert[] = []
  if (card.counts.total > 0 && card.counts.finished === card.counts.total) {
    alerts.push({
      cardId: card.id,
      taskKey: '',
      tone: 'warning',
      title: card.title,
      body: '모든 작업이 끝났는데 카드가 아직 in-progress에 있어요.'
    })
  }
  for (const task of card.tasks) {
    if (task.finished) continue
    const name = task.title
    const base = { cardId: card.id, taskKey: task.key }
    if (task.session?.state === 'stalled') {
      alerts.push({ ...base, tone: 'danger', title: name, body: '턴이 열린 채로 20분 넘게 기록이 없어요.' })
    } else if (task.session?.state === 'aborted') {
      alerts.push({ ...base, tone: 'danger', title: name, body: '마지막 턴이 중단됐어요.' })
    } else if (task.session?.state === 'missing') {
      alerts.push({ ...base, tone: 'warning', title: name, body: '카드에 적힌 세션 기록을 찾지 못했어요.' })
    }
    if (task.unrecorded) {
      alerts.push({ ...base, tone: 'warning', title: name, body: '워커는 ' + task.unrecorded + '를 보고했는데 카드는 ' + task.stage + '예요.' })
    }
    if (task.invalidStage) {
      alerts.push({ ...base, tone: 'warning', title: name, body: 'Stage 값 ' + task.invalidStage + '는 정해진 값이 아니에요.' })
    }
    if (task.blocked) {
      alerts.push({ ...base, tone: 'warning', title: name, body: '막힘: ' + task.blocked })
    }
  }
  return alerts
}

export async function buildCards(found: FoundCard[], readSession: SessionReader): Promise<CardView[]> {
  const cards: CardView[] = []
  for (const file of found) {
    const { card } = file
    const tasks: TaskView[] = []
    for (const [index, task] of card.tasks.entries()) {
      const ref = parseSessionRef(task.session)
      const session = ref ? await readSession(ref) : null
      const view: TaskView = {
        key: String(index),
        title: task.title,
        checked: task.checked,
        stage: task.stage,
        invalidStage: task.invalidStage,
        sessionRef: task.session,
        session,
        card: resolveCardLink(file.path, task.card),
        mr: task.mr,
        blocked: task.blocked,
        model: task.model,
        branch: task.branch,
        finished: false,
        unrecorded: null
      }
      view.finished = isFinished(view)
      view.unrecorded = unrecordedStage(task.stage, session)
      tasks.push(view)
    }
    const kind = card.frontmatter.kind === 'control-tower' ? 'control-tower' : 'plan'
    cards.push({
      id: card.frontmatter.id || path.basename(file.path, '.md'),
      title: card.title || path.basename(file.path, '.md'),
      kind,
      path: file.path,
      source: card.frontmatter.source || null,
      updated: card.frontmatter.updated || null,
      branch: card.frontmatter.branch || null,
      copies: file.copies,
      tasks,
      counts: countsOf(tasks)
    })
  }
  // Control-tower cards first, then the most recently updated.
  return cards.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'control-tower' ? -1 : 1
    const a = right.updated ?? ''
    const b = left.updated ?? ''
    return a < b ? -1 : a > b ? 1 : 0
  })
}

export function assemble(
  workspace: Snapshot['workspace'],
  cards: CardView[],
  now: number,
  error: string | null = null
): Snapshot {
  return { workspace, generatedAt: now, cards, alerts: cards.flatMap(alertsOf), error }
}

/** The status bar line for the first control-tower card, or the first card. */
export function statusLine(snapshot: Snapshot): { text: string; tone: 'neutral' | 'warning' | 'danger'; tooltip: string } | null {
  const card = snapshot.cards[0]
  if (!card || card.counts.total === 0) return null
  const danger = snapshot.alerts.some((alert) => alert.cardId === card.id && alert.tone === 'danger')
  const flags = [card.counts.working ? '● ' + card.counts.working : '', card.counts.attention ? '! ' + card.counts.attention : '']
    .filter(Boolean)
    .join(' ')
  return {
    text: card.counts.finished + '/' + card.counts.total + (flags ? ' · ' + flags : ''),
    tone: danger ? 'danger' : card.counts.attention ? 'warning' : 'neutral',
    tooltip: card.title
  }
}

