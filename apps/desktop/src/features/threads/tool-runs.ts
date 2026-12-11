import { plural, t } from '@lingui/core/macro'
import { isLargeMessage, runParts, splitWork, toolCallInfo } from '@mood-code/protocol/tools'
import type { RunPart, ToolCallInfo } from '@mood-code/protocol/tools'
import { simulatorCall } from '@/features/simulators/tool-call'
import type { ChatItem, SubThread, ThinkingItem, ToolItem, UserItem } from '@/features/workspace/types'
import type { ToolEdit } from '@/lib/ipc'
import type { TranscriptRow } from './types'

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

const segmentRows = (items: ReadonlyArray<ChatItem>, byId: ReadonlyMap<string, SubThread>) => {
  const rows: Array<TranscriptRow> = []
  for (const item of items) {
    const last = rows.at(-1)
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
const AFTER_REPLY: ReadonlySet<ChatItem['kind']> = new Set(['notice', 'memory', 'threadResult', 'handoff'])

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

// `isRunning` is about the last turn: it is the one still running.
export const transcriptRows = (
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>,
  isRunning: boolean
): Array<TranscriptRow> => {
  const byId = new Map(subThreads.map((sub) => [sub.id, sub]))
  const turns = turnsOf(items)
  return turns.flatMap((turn, index) => {
    const prompt = turn.prompt
    const split = workSplit(turn, isRunning && index === turns.length - 1)
    if (!split || !prompt) return segmentRows(prompt ? [prompt, ...turn.items] : turn.items, byId)
    let isFirstFold = true
    const work = splitWork(split.work, isLargeReply).flatMap((piece): Array<TranscriptRow> => {
      if (piece.kind === 'open') return segmentRows([piece.item], byId)
      const isFirst = isFirstFold
      isFirstFold = false
      return [
        {
          kind: 'work',
          id: isFirst ? `work-${prompt.id}` : `work-${piece.items[0]?.id}`,
          durationMs: isFirst ? (prompt.turn?.durationMs ?? null) : null,
          costUsd: isFirst ? (prompt.turn?.costUsd ?? null) : null,
          rows: segmentRows(piece.items, byId)
        }
      ]
    })
    return [...segmentRows([prompt], byId), ...work, ...segmentRows(split.rest, byId)]
  })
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

const joinParts = (texts: ReadonlyArray<string>) => {
  const [first, ...others] = texts
  if (first === undefined) return ''
  const last = others.pop()
  if (last === undefined) return first
  let head = first
  for (const text of others) head = t`${head}, ${text}`
  return t`${head} and ${last}`
}

const upperFirst = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

// "Used Sentry, ran 2 commands and changed 1 file"; thoughts are not counted.
export const runSentence = (calls: ReadonlyArray<ToolCallInfo>) => upperFirst(joinParts(runParts(calls).map(partText)))

const baseName = (path: string) => path.split(/[\\/]/).findLast(Boolean) ?? path

// What a still running call is doing, for the end of its run summary.
export const liveText = (call: ToolCallInfo) => {
  const { target, title } = call
  const name = baseName(target)
  switch (call.action) {
    case 'run':
      return t`Running ${target}`
    case 'read':
    case 'list':
      return t`Reading ${name}`
    case 'edit':
    case 'write':
    case 'delete':
    case 'move':
      return t`Editing ${name}`
    case 'search':
      return t`Searching ${target}`
    case 'fetch':
      return t`Fetching ${target}`
    case 'webSearch':
      return t`Searching the web for ${target}`
    case 'todo':
      return t`Updating the to-do list`
    case 'agent':
      return t`Starting an agent`
    case 'mcp': {
      const server = call.server?.name ?? 'MCP'
      return t`Using ${server}: ${title}`
    }
    case 'other':
      return t`Using ${title}`
  }
}

// The verb before a row's argument; null for a command, whose row shows the command alone.
export const rowVerb = (call: ToolCallInfo) => {
  switch (call.action) {
    case 'run':
      return null
    case 'read':
      return t`Read`
    case 'list':
      return t`Listed`
    case 'edit':
      return t`Edited`
    case 'write':
      return t`Wrote`
    case 'delete':
      return t`Deleted`
    case 'move':
      return t`Moved`
    case 'search':
      return t`Searched`
    case 'fetch':
      return t`Fetched`
    case 'webSearch':
      return t`Searched the web`
    case 'todo':
      return t`Updated the to-do list`
    case 'agent':
      return t`Agent`
    case 'mcp':
      return `${call.server?.name ?? 'MCP'} · ${call.title}`
    case 'other':
      return upperFirst(call.title)
  }
}
