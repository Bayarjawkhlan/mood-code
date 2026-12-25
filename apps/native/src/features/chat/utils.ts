import { msg, plural } from '@lingui/core/macro'
import type { ChatItemView, SubThreadStatus, SubThreadView, TurnChanges } from '@mood-code/protocol'
import { isLargeMessage, splitWork } from '@mood-code/protocol/tools'

import type { Translate } from '@/locales/i18n'

import { type RunItem, isRunItem } from './tool-runs'

export type UserItem = Extract<ChatItemView, { kind: 'user' }>

export type SubagentItem = Extract<ChatItemView, { kind: 'subThread' }>

export type ChatRow =
  | { kind: 'item'; id: string; item: ChatItemView }
  | { kind: 'subagents'; id: string; members: SubagentItem[] }
  | { kind: 'run'; id: string; items: RunItem[] }
  | { kind: 'work'; id: string; durationMs: number | null; rows: ChatRow[] }
  | { kind: 'changes'; id: string; changes: TurnChanges }

function isSubagent(item: ChatItemView): item is SubagentItem {
  return item.kind === 'subThread' && item.subKind === 'subagent'
}

// Rows oldest first. A run and a group are keyed by their oldest member, so the key holds while newer ones join.
function segmentRows(items: readonly ChatItemView[]): ChatRow[] {
  const rows: ChatRow[] = []
  let subagents: SubagentItem[] = []
  const flush = () => {
    const [oldest] = subagents
    if (subagents.length > 1 && oldest) rows.push({ kind: 'subagents', id: oldest.id, members: subagents })
    else for (const item of subagents) rows.push({ kind: 'item', id: item.id, item })
    subagents = []
  }
  for (const item of items) {
    if (isSubagent(item)) {
      subagents.push(item)
      continue
    }
    flush()
    const last = rows.at(-1)
    if (!isRunItem(item)) rows.push({ kind: 'item', id: item.id, item })
    else if (last?.kind === 'run') last.items.push(item)
    else rows.push({ kind: 'run', id: item.id, items: [item] })
  }
  flush()
  return rows
}

const isLargeReply = (item: ChatItemView) => item.kind === 'assistant' && isLargeMessage(item.text)

// The desktop marks a prompt whose finished turn folds; everything before the turn's last reply goes under it.
function turnRows(prompt: ChatItemView | null, items: readonly ChatItemView[]): ChatRow[] {
  const fold = prompt?.kind === 'user' ? prompt.workFold : undefined
  const head = prompt ? segmentRows([prompt]) : []
  const reply = items.findLastIndex((item) => item.kind === 'assistant')
  if (!prompt || !fold || reply <= 0) return [...head, ...segmentRows(items)]
  let isFirstFold = true
  const work = splitWork(items.slice(0, reply), isLargeReply).flatMap((piece): ChatRow[] => {
    if (piece.kind === 'open') return segmentRows([piece.item])
    const isFirst = isFirstFold
    isFirstFold = false
    return [
      {
        kind: 'work',
        id: isFirst ? `work-${prompt.id}` : `work-${piece.items[0]?.id}`,
        durationMs: isFirst ? (fold.durationMs ?? null) : null,
        rows: segmentRows(piece.items)
      }
    ]
  })
  return [...head, ...work, ...segmentRows(items.slice(reply))]
}

// The desktop also reports a turn that changed nothing, which needs no card.
function changesRow(prompt: ChatItemView | null): ChatRow[] {
  const changes = prompt?.kind === 'user' ? prompt.turnChanges : undefined
  return prompt && changes && changes.files > 0 ? [{ kind: 'changes', id: `changes-${prompt.id}`, changes }] : []
}

// Takes and returns the inverted list's order, newest first; rows inside a run, group or fold are oldest first.
export function chatRows(newestFirst: readonly ChatItemView[]): ChatRow[] {
  const rows: ChatRow[] = []
  let prompt: ChatItemView | null = null
  let items: ChatItemView[] = []
  for (const item of newestFirst.slice().reverse()) {
    if (item.kind !== 'user') {
      items.push(item)
      continue
    }
    rows.push(...turnRows(prompt, items), ...changesRow(prompt))
    prompt = item
    items = []
  }
  rows.push(...turnRows(prompt, items), ...changesRow(prompt))
  return rows.reverse()
}

// `newestFirst` is the inverted list's rows; the current turn is everything before its newest prompt.
export function firstTurnSubagentIndex(newestFirst: readonly ChatRow[]): number | null {
  let found: number | null = null
  for (const [index, row] of newestFirst.entries()) {
    if (row.kind === 'item' && row.item.kind === 'user') break
    if (row.kind === 'subagents' || (row.kind === 'item' && isSubagent(row.item))) found = index
  }
  return found
}

const SUMMARY_ORDER: SubThreadStatus[] = ['running', 'done', 'failed', 'stopped']

export function subagentCounts(members: readonly SubagentItem[]) {
  return SUMMARY_ORDER.map((status) => ({
    status,
    count: members.filter((member) => member.status === status).length
  })).filter(({ count }) => count > 0)
}

export function subagentCountText(t: Translate, status: SubThreadStatus, count: number) {
  switch (status) {
    case 'running':
      return t(msg`${plural(count, { one: '# working', other: '# working' })}`)
    case 'done':
      return t(msg`${plural(count, { one: '# done', other: '# done' })}`)
    case 'failed':
      return t(msg`${plural(count, { one: '# failed', other: '# failed' })}`)
    case 'stopped':
      return t(msg`${plural(count, { one: '# stopped', other: '# stopped' })}`)
  }
}

export function subagentsLabel(t: Translate, count: number) {
  return t(msg`${plural(count, { one: '# subagent', other: '# subagents' })}`)
}

export function subagentGroupLabel(t: Translate, members: readonly SubagentItem[]) {
  const label = subagentsLabel(t, members.length)
  const summary = subagentCounts(members)
    .map(({ status, count }) => subagentCountText(t, status, count))
    .join(', ')
  return t(msg`${label}: ${summary}`)
}

// Status comes from the chat item, which updates live; times come from the thread detail, which may lag behind.
export function subagentElapsed(status: SubThreadStatus, view: SubThreadView | undefined, now: number) {
  if (!view) return null
  if (status === 'running') return now - view.createdAt
  return view.endedAt === null ? null : view.endedAt - view.createdAt
}

export function subagentGroupElapsed(
  members: readonly SubagentItem[],
  views: ReadonlyMap<string, SubThreadView>,
  now: number
) {
  const times = members.map((member) => views.get(member.subThreadId))
  if (times.some((view) => view === undefined)) return null
  const known = times.filter((view) => view !== undefined)
  const start = Math.min(...known.map((view) => view.createdAt))
  if (members.some((member) => member.status === 'running')) return now - start
  const ends = known.map((view) => view.endedAt)
  if (ends.some((end) => end === null)) return null
  return Math.max(...ends.map((end) => end ?? start)) - start
}
