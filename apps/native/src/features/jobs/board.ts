import type { JobBoardState, JobCard, JobColumn, JobGroup, JobStageView, ThreadSummary } from '@mood-code/protocol'

export const JOB_COLUMNS = ['pending', 'waiting', 'implementing', 'done'] as const satisfies readonly JobColumn[]

const GROUP_ORDER: readonly (JobGroup | null)[] = [
  null,
  'needsYou',
  'wave',
  'planned',
  'paused',
  'toReview',
  'finished'
]

export type BoardRow =
  | { type: 'heading'; key: string; group: JobGroup; wave: number; count: string }
  | { type: 'card'; key: string; card: JobCard }

type FinishedPages = { read: number; hasMore: boolean }

const compareCards = (a: JobCard, b: JobCard) =>
  a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2] - b.sort[2] || (a.id < b.id ? -1 : 1)

const inProject = (card: JobCard, projectId: string | null) => projectId === null || card.projectId === projectId

const countText = (count: number, hasMore: boolean) => (hasMore ? `${count}+` : String(count))

type Filter = { projectId: string | null; finished: FinishedPages | undefined; total: number | null }

// A finished job can reach the phone before the ones between it and the list have been read. It waits for them.
function shownFinished(cards: readonly JobCard[], finished: FinishedPages | undefined) {
  return finished?.hasMore ? cards.slice(0, finished.read) : cards
}

export function boardRows(cards: readonly JobCard[], column: JobColumn, filter: Filter): BoardRow[] {
  const groups = new Map<string, { group: JobGroup | null; wave: number; cards: JobCard[] }>()
  for (const card of cards) {
    if (card.column !== column || !inProject(card, filter.projectId)) continue
    const wave = card.group === 'wave' ? (card.wave ?? 0) : 0
    const key = `${card.group ?? ''}:${wave}`
    const known = groups.get(key)
    if (known) known.cards.push(card)
    else groups.set(key, { group: card.group, wave, cards: [card] })
  }
  return [...groups]
    .sort(([, a], [, b]) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.wave - b.wave)
    .flatMap(([key, { group, wave, cards: found }]): BoardRow[] => {
      const sorted = found.sort(compareCards)
      const isFinished = group === 'finished'
      const shown = isFinished ? shownFinished(sorted, filter.finished) : sorted
      const count =
        isFinished && filter.total !== null
          ? String(filter.total)
          : countText(shown.length, isFinished && filter.finished?.hasMore === true)
      return [
        ...(group === null ? [] : [{ type: 'heading' as const, key, group, wave, count }]),
        ...shown.map((card): BoardRow => ({ type: 'card', key: card.id, card }))
      ]
    })
}

export type ColumnCounts = Record<JobColumn, string>

export function columnCounts(
  board: JobBoardState | null,
  cards: readonly JobCard[],
  { projectId, hasMore }: { projectId: string | null; hasMore: boolean }
): ColumnCounts {
  if (board && projectId === null) {
    const { pending, waiting, implementing, toReview, finished } = board.counts
    return {
      pending: String(pending),
      waiting: String(waiting),
      implementing: String(implementing),
      done: String(toReview + finished)
    }
  }
  const count = (column: JobColumn) =>
    cards.filter((card) => card.column === column && inProject(card, projectId)).length
  return {
    pending: String(count('pending')),
    waiting: String(count('waiting')),
    implementing: String(count('implementing')),
    done: countText(count('done'), hasMore)
  }
}

export type FoundRow = { type: 'column'; key: string; column: JobColumn } | { type: 'card'; key: string; card: JobCard }

// What the phone knows matches at once; `ids` are the matches the desktop found in every job.
export function foundRows(
  cards: Record<string, JobCard>,
  query: string,
  { ids, projectId }: { ids: readonly string[]; projectId: string | null }
): FoundRow[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return []
  const fromDesktop = new Set(ids)
  const found = Object.values(cards)
    .filter((card) => inProject(card, projectId))
    .filter((card) => fromDesktop.has(card.id) || card.title.toLowerCase().includes(needle))
    .sort(compareCards)
  return JOB_COLUMNS.flatMap((column): FoundRow[] => {
    const inside = found.filter((card) => card.column === column)
    if (inside.length === 0) return []
    return [
      { type: 'column', key: `column:${column}`, column },
      ...inside.map((card): FoundRow => ({ type: 'card', key: card.id, card }))
    ]
  })
}

// The stage a job stands at, or null while it has not begun and once all of it is over.
export function stageNow(stages: readonly JobStageView[]) {
  return stages.find(({ state }) => state === 'stuck' || state === 'now') ?? null
}

export function hasBegun(stages: readonly JobStageView[]) {
  return stages.some(({ state }) => state !== 'ahead' && state !== 'skipped')
}

export function needsYou(cards: Record<string, JobCard>) {
  return Object.values(cards)
    .filter((card) => card.group === 'needsYou')
    .sort(compareCards)
}

// The desktop makes a job of a project's own chat: not of a bot's, a schedule's run or one that runs elsewhere.
export const canMakeJob = ({ projectId, bot, scheduleId, environmentName }: ThreadSummary) =>
  projectId !== null && !bot && scheduleId === undefined && !environmentName
