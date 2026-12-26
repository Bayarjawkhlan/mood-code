import type { RunStatus } from '@/features/schedules/types'
import type { ChannelRequest, GithubRequest, ServiceRequest } from '@/lib/ipc'
import { isRecord, numberOr, oneOf, parseList, stringOr } from '@/lib/parse'
import { parseItem } from './board'
import { parseLook } from './look'
import { useBots } from './store'
import type { ByBot } from './store'
import { parseSuggestion } from './suggestions'
import { parseTriggerForm } from './trigger-form'
import type { FileDraft, TriggerRun } from './types'
import { isEventRun } from './views'

const RUN_STATUSES: ReadonlyArray<RunStatus> = ['queued', 'running', 'done', 'failed', 'timedOut', 'stopped', 'skipped']

const hasBasics = (raw: Record<string, unknown>) =>
  typeof raw.id === 'string' &&
  typeof raw.botId === 'string' &&
  typeof raw.url === 'string' &&
  typeof raw.prompt === 'string' &&
  typeof raw.access === 'string' &&
  typeof raw.reply === 'boolean'

const isGithubRequest = (raw: unknown): raw is GithubRequest =>
  isRecord(raw) && hasBasics(raw) && raw.source === undefined && typeof raw.repo === 'string'

const isServiceRequest = (raw: unknown): raw is ServiceRequest =>
  isRecord(raw) &&
  hasBasics(raw) &&
  (raw.source === 'linear' || raw.source === 'slack') &&
  typeof raw.personId === 'string' &&
  typeof raw.about === 'string' &&
  typeof raw.reference === 'string'

const isRequest = (raw: unknown): raw is ChannelRequest => isGithubRequest(raw) || isServiceRequest(raw)

const parseRun = (raw: unknown, triggerId: string): TriggerRun | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.botId !== 'string') return null
  const startedAt = numberOr(raw.startedAt, Date.now())
  const saved = RUN_STATUSES.find((status) => status === raw.status) ?? 'failed'
  const request = isRequest(raw.request) ? raw.request : null
  const kind = oneOf(raw.kind, ['schedule', 'github', 'linear', 'slack', 'test'], 'schedule')
  // The event of a run that never ended is gone, so nothing can send it again.
  const isLost = isEventRun({ kind }) && request === null && (saved === 'queued' || saved === 'running')
  const status = isLost ? 'stopped' : saved
  return {
    id: raw.id,
    botId: raw.botId,
    triggerId,
    threadId: stringOr(raw.threadId, null),
    kind,
    dueAt: numberOr(raw.dueAt, startedAt),
    startedAt,
    endedAt: numberOr(raw.endedAt, isLost ? startedAt : null),
    status,
    late: raw.late === true,
    reason: stringOr(raw.reason, null),
    request,
    requestId: stringOr(raw.requestId, null),
    detail: stringOr(raw.detail, null),
    url: stringOr(raw.url, null),
    failedTries: numberOr(raw.failedTries, 0),
    retryAt: numberOr(raw.retryAt, null),
    isStuck: false,
    costUsd: numberOr(raw.costUsd, null),
    tokens: numberOr(raw.tokens, null)
  }
}

const parseByKey = <T>(raw: unknown, parse: (item: unknown, key: string) => T | null) =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).map(([key, list]) => [key, parseList(list, (item) => parse(item, key))])
  )

const parseFileDraft = (raw: unknown): FileDraft | null =>
  isRecord(raw) && typeof raw.base === 'string' && typeof raw.text === 'string'
    ? { base: raw.base, text: raw.text }
    : null

const parseDrafts = <T>(raw: unknown, parse: (item: unknown) => T | null): ByBot<T> =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).flatMap(([botId, drafts]) => {
      const mine = Object.entries(isRecord(drafts) ? drafts : {}).flatMap(([key, item]) => {
        const draft = parse(item)
        return draft === null ? [] : [[key, draft] as const]
      })
      return mine.length === 0 ? [] : [[botId, Object.fromEntries(mine)] as const]
    })
  )

export const hydrateBots = (data: unknown) => {
  if (!isRecord(data)) return
  const seen = isRecord(data.suggestionsSeenAt) ? data.suggestionsSeenAt : {}
  useBots.setState({
    runs: parseByKey(data.runs, parseRun),
    waiting: parseList(data.waiting, (raw) => (isGithubRequest(raw) ? raw : null)),
    items: parseList(data.items, parseItem),
    suggestions: parseByKey(data.suggestions, parseSuggestion),
    looks: parseByKey(data.looks, parseLook),
    suggestionsSeenAt: Object.fromEntries(
      Object.entries(seen).flatMap(([botId, at]) => (typeof at === 'number' ? [[botId, at]] : []))
    ),
    fileDrafts: parseDrafts(data.fileDrafts, parseFileDraft),
    triggerDrafts: parseDrafts(data.triggerDrafts, parseTriggerForm)
  })
}
