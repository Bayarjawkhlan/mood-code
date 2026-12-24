import { plural, t } from '@lingui/core/macro'
import { isLargeMessage, runParts, splitWork, toolCallInfo } from '@mood-code/protocol/tools'
import type { RunPart, ToolCallInfo, WorkPiece } from '@mood-code/protocol/tools'
import { simulatorCall } from '@/features/simulators/tool-call'
import type { ChatItem, SubThread, ThinkingItem, ToolItem, UserItem } from '@/features/workspace/types'
import type { ToolEdit } from '@/lib/ipc'
import type { LedgerTurn, TranscriptRow } from './types'

// Above this many line pairs the counts fall back to the lines left after the common start and end.
const MAX_DIFF_CELLS = 4_000_000

const linesOf = (text: string) => {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

const commonLines = (a: Array<string>, b: Array<string>) => {
  let previous = new Uint32Array(b.length + 1)
  let current = new Uint32Array(b.length + 1)
  for (const line of a) {
    for (let index = 0; index < b.length; index += 1) {
      current[index + 1] =
        line === b[index] ? (previous[index] ?? 0) + 1 : Math.max(previous[index + 1] ?? 0, current[index] ?? 0)
    }
    ;[previous, current] = [current, previous]
  }
  return previous[b.length] ?? 0
}

export const countLineChanges = (oldText: string, newText: string) => {
  let a = linesOf(oldText)
  let b = linesOf(newText)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1
  a = a.slice(start, a.length - end)
  b = b.slice(start, b.length - end)
  const common = a.length * b.length > MAX_DIFF_CELLS ? 0 : commonLines(a, b)
  return { added: b.length - common, removed: a.length - common }
}

// Missing when an edit was too big to keep, so the counts would be wrong.
export const editCounts = (edits: ReadonlyArray<ToolEdit>): { added?: number; removed?: number } => {
  let added = 0
  let removed = 0
  for (const edit of edits) {
    if (edit.oldText === null || edit.newText === null) return {}
    const counts = countLineChanges(edit.oldText, edit.newText)
    added += counts.added
    removed += counts.removed
  }
  return { added, removed }
}

export type RunItem = ToolItem | ThinkingItem

const isRunItem = (item: ChatItem): item is RunItem =>
  item.kind === 'thinking' || (item.kind === 'tool' && simulatorCall(item.name, item.detail, item.output) === null)

const CREATED_SUB_THREAD = /^Created sub-thread (\S+) /

// The id comes from the reply text `createSubThread` writes in `features/orchestration/utils.ts`.
export const childThreadId = (item: ChatItem) =>
  item.kind === 'tool' && /(?:thread_create|project_ask)$/.test(item.name) && !item.isError
    ? (CREATED_SUB_THREAD.exec(item.output ?? '')?.[1] ?? null)
    : null

const segmentRows = (items: ReadonlyArray<ChatItem>, byId: ReadonlyMap<string, SubThread>) => {
  const rows: Array<TranscriptRow> = []
  for (const item of items) {
    const last = rows.at(-1)
    const childId = childThreadId(item)
    if (childId !== null) {
      if (last?.kind === 'childThreads') last.threadIds.push(childId)
      else rows.push({ kind: 'childThreads', id: item.id, threadIds: [childId] })
      continue
    }
    if (isRunItem(item)) {
      if (last?.kind === 'run') last.items.push(item)
      else rows.push({ kind: 'run', id: item.id, items: [item] })
      continue
    }
    const subThread = item.kind === 'subThread' ? byId.get(item.subThreadId) : undefined
    if (subThread?.kind === 'subagent' && last?.kind === 'subagents') {
      last.subThreads.push(subThread)
    } else if (subThread?.kind === 'subagent') {
      rows.push({ kind: 'subagents', id: item.id, subThreads: [subThread] })
    } else {
      rows.push({ kind: 'item', item, subThread })
    }
  }
  return rows
}

type Turn = { prompt: UserItem | null; items: Array<ChatItem> }

const turnsOf = (items: ReadonlyArray<ChatItem>) => {
  const turns: Array<Turn> = [{ prompt: null, items: [] }]
  for (const item of items) {
    if (item.kind === 'user') turns.push({ prompt: item, items: [] })
    else turns.at(-1)?.items.push(item)
  }
  return turns.filter((turn) => turn.prompt !== null || turn.items.length > 0)
}

// Only notices and memory lines may follow the final reply; anything else means the turn has no clear answer.
const AFTER_REPLY: ReadonlySet<ChatItem['kind']> = new Set([
  'notice',
  'memory',
  'threadResult',
  'threadQuestion',
  'threadHandoff',
  'automationProposal',
  'handoff'
])

const isLargeReply = (item: ChatItem) => item.kind === 'assistant' && isLargeMessage(item.text)

type WorkSplit = { work: Array<ChatItem>; rest: Array<ChatItem> }

// What folds under "Worked for…": the running turn, a failed one and one that asked the user something stay open.
const workSplit = (turn: Turn, isRunning: boolean): WorkSplit | null => {
  if (isRunning || turn.prompt === null || turn.prompt.turn?.status === 'failed') return null
  const asked = turn.items.some(
    (item) => item.kind === 'questions' || (item.kind === 'notice' && item.tone === 'error')
  )
  if (asked) return null
  const reply = turn.items.findLastIndex((item) => item.kind === 'assistant')
  if (reply <= 0) return null
  const rest = turn.items.slice(reply)
  if (!rest.slice(1).every((item) => AFTER_REPLY.has(item.kind))) return null
  return { work: turn.items.slice(0, reply), rest }
}

// The prompts whose finished turn folds, by id: only turns with a recorded end, so the running one never does.
export const workFolds = (items: ReadonlyArray<ChatItem>) => {
  const folds = new Map<string, { durationMs: number }>()
  for (const turn of turnsOf(items)) {
    const record = turn.prompt?.turn
    if (turn.prompt && record && workSplit(turn, false)) folds.set(turn.prompt.id, { durationMs: record.durationMs })
  }
  return folds
}

const toolsIn = (items: ReadonlyArray<ChatItem>) => items.filter((item): item is ToolItem => item.kind === 'tool')

const turnRows = (turn: Turn, isRunning: boolean, byId: ReadonlyMap<string, SubThread>): Array<TranscriptRow> => {
  const prompt = turn.prompt
  const split = workSplit(turn, isRunning)
  if (!split || !prompt) return segmentRows(turn.items, byId)
  // Subagents and sub-threads stay out of the fold: they keep running after the turn ends.
  const panelOf = (item: ChatItem) => {
    if (childThreadId(item) !== null) return 'childThreads'
    return item.kind === 'subThread' && byId.get(item.subThreadId)?.kind === 'subagent' ? 'subagents' : null
  }
  const sameGroup = (piece: WorkPiece<ChatItem> | undefined, panel: string | null) =>
    panel !== null && piece?.kind === 'open' && panelOf(piece.item) === panel
  let isFirstFold = true
  const waitsForUser = ({ kind }: ChatItem) =>
    kind === 'threadQuestion' || kind === 'threadHandoff' || kind === 'automationProposal'
  const pieces = splitWork(split.work, (item) => isLargeReply(item) || waitsForUser(item) || panelOf(item) !== null)
  const work = pieces.flatMap((piece, index): Array<TranscriptRow> => {
    if (piece.kind === 'open') {
      const panel = panelOf(piece.item)
      if (sameGroup(pieces[index - 1], panel)) return []
      const group = [piece.item]
      for (const next of pieces.slice(index + 1)) {
        if (!sameGroup(next, panel) || next.kind !== 'open') break
        group.push(next.item)
      }
      return segmentRows(group, byId)
    }
    const isFirst = isFirstFold
    isFirstFold = false
    return [
      {
        kind: 'work',
        id: isFirst ? `work-${prompt.id}` : `work-${piece.items[0]?.id}`,
        durationMs: isFirst ? (prompt.turn?.durationMs ?? null) : null,
        tools: toolsIn(piece.items),
        rows: segmentRows(piece.items, byId)
      }
    ]
  })
  return [...work, ...segmentRows(split.rest, byId)]
}

// `isRunning` is about the last turn: it is the one still running. Turns are numbered from the first prompt.
export const ledgerTurns = (
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>,
  isRunning: boolean
): Array<LedgerTurn> => {
  const byId = new Map(subThreads.map((sub) => [sub.id, sub]))
  const turns = turnsOf(items)
  let number = 0
  return turns.map((turn, index) => {
    const isLive = isRunning && index === turns.length - 1
    if (turn.prompt) number += 1
    return {
      id: turn.prompt?.id ?? `lead-${turn.items[0]?.id}`,
      number: turn.prompt ? number : null,
      prompt: turn.prompt,
      isRunning: isLive,
      tools: toolsIn(turn.items),
      rows: turnRows(turn, isLive, byId)
    }
  })
}

export const lineTotals = (tools: ReadonlyArray<ToolItem>) => {
  let added = 0
  let removed = 0
  let isCounted = false
  for (const tool of tools) {
    if (tool.added === undefined || tool.removed === undefined) continue
    added += tool.added
    removed += tool.removed
    isCounted = true
  }
  return isCounted ? { added, removed } : null
}

export const callInfo = (item: ToolItem): ToolCallInfo => toolCallInfo(item.name, item.detail)

const partText = (part: RunPart) => {
  const { count } = part
  switch (part.key) {
    case 'command':
      return plural(count, { one: 'ran # command', other: 'ran # commands' })
    case 'read':
      return plural(count, { one: 'read # file', other: 'read # files' })
    case 'list':
      return plural(count, { one: 'listed # folder', other: 'listed # folders' })
    case 'edit':
      return plural(count, { one: 'changed # file', other: 'changed # files' })
    case 'search':
      return plural(count, { one: 'searched # time', other: 'searched # times' })
    case 'fetch':
      return plural(count, { one: 'fetched # page', other: 'fetched # pages' })
    case 'webSearch':
      return plural(count, { one: 'searched the web', other: 'searched the web # times' })
    case 'todo':
      return t`updated the to-do list`
    case 'agent':
      return plural(count, { one: 'started # agent', other: 'started # agents' })
    case 'mcp': {
      const server = part.server?.name ?? 'MCP'
      return t`used ${server}`
    }
    case 'other':
      return plural(count, { one: 'used # tool', other: 'used # tools' })
  }
}

const runningText = (part: RunPart) => {
  const { count } = part
  switch (part.key) {
    case 'command':
      return plural(count, { one: 'running # command', other: 'running # commands' })
    case 'read':
    case 'list':
      return plural(count, { one: 'reading # file', other: 'reading # files' })
    case 'edit':
      return plural(count, { one: 'editing # file', other: 'editing # files' })
    case 'search':
    case 'webSearch':
      return t`searching`
    case 'fetch':
      return plural(count, { one: 'fetching # page', other: 'fetching # pages' })
    case 'agent':
      return plural(count, { one: 'running # agent', other: 'running # agents' })
    case 'mcp': {
      const server = part.server?.name ?? 'MCP'
      return t`using ${server}`
    }
    case 'todo':
    case 'other':
      return plural(count, { one: 'running # tool', other: 'running # tools' })
  }
}

const upperFirst = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

// Finished calls first, still running ones last; thoughts are not counted.
const workParts = (tools: ReadonlyArray<ToolItem>) => {
  const done = tools.filter((tool) => tool.output !== null).map(callInfo)
  const running = tools.filter((tool) => tool.output === null).map(callInfo)
  return [...runParts(done).map(partText), ...runParts(running).map(runningText)]
}

export const liveSummary = (tools: ReadonlyArray<ToolItem>) => upperFirst(workParts(tools).join(' · '))

// `duration` is already formatted; null on turns saved before their length was recorded.
export const workedSummary = (duration: string | null, tools: ReadonlyArray<ToolItem>) => {
  const parts = workParts(tools)
  if (duration === null) return parts.length > 0 ? upperFirst(parts.join(' · ')) : t`Show the work`
  return [t`Worked ${duration}`, ...parts].join(' · ')
}

// Null when the kind tag and the target already say what ran.
export const rowLabel = (call: ToolCallInfo) => {
  switch (call.action) {
    case 'todo':
      return t`Updated the to-do list`
    case 'mcp':
      return `${call.server?.name ?? 'MCP'} · ${call.title}`
    case 'other':
      return call.title
    case 'run':
    case 'read':
    case 'list':
    case 'edit':
    case 'write':
    case 'delete':
    case 'move':
    case 'search':
    case 'fetch':
    case 'webSearch':
    case 'agent':
      return null
  }
}

export const formatTimer = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

// Sub-cent turns keep four places, so a cheap turn does not read as free.
export const formatCost = (usd: number) => `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`
