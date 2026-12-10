import { msg, plural } from '@lingui/core/macro'
import type { ChatItemView, SubThreadStatus, SubThreadView } from '@mood-code/protocol'

import type { Translate } from '@/locales/i18n'

export type SubagentItem = Extract<ChatItemView, { kind: 'subThread' }>

export type ChatRow =
  | { kind: 'item'; id: string; item: ChatItemView }
  | { kind: 'subagents'; id: string; members: SubagentItem[] }

function isSubagent(item: ChatItemView): item is SubagentItem {
  return item.kind === 'subThread' && item.subKind === 'subagent'
}

// A group is keyed by its oldest member so its row keeps its key while newer subagents join it.
export function chatRows(newestFirst: readonly ChatItemView[]): ChatRow[] {
  const rows: ChatRow[] = []
  let run: SubagentItem[] = []
  const flush = () => {
    const members = run.slice().reverse()
    const [oldest] = members
    if (members.length > 1 && oldest) rows.push({ kind: 'subagents', id: oldest.id, members })
    else for (const item of run) rows.push({ kind: 'item', id: item.id, item })
    run = []
  }
  for (const item of newestFirst) {
    if (isSubagent(item)) {
      run.push(item)
      continue
    }
    flush()
    rows.push({ kind: 'item', id: item.id, item })
  }
  flush()
  return rows
}

// `newestFirst` is the inverted list's rows; the current turn is everything before its newest prompt.
export function firstTurnSubagentIndex(newestFirst: readonly ChatRow[]): number | null {
  let found: number | null = null
  for (const [index, row] of newestFirst.entries()) {
    if (row.kind === 'item' && row.item.kind === 'user') break
    if (row.kind === 'subagents' || isSubagent(row.item)) found = index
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
