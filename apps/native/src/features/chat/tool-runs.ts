import { msg, plural } from '@lingui/core/macro'
import type { ChatItemView } from '@mood-code/protocol'
import { runParts, toolCallInfo } from '@mood-code/protocol/tools'
import type { RunPart, ToolAction, ToolCallInfo } from '@mood-code/protocol/tools'

import type { IconName } from '@/components/icon'
import type { Translate } from '@/locales/i18n'

export type ToolItem = Extract<ChatItemView, { kind: 'tool' }>
export type ThinkingItem = Extract<ChatItemView, { kind: 'thinking' }>
export type RunItem = ToolItem | ThinkingItem

export const ACTION_ICONS: Record<ToolAction, IconName> = {
  run: 'terminal',
  read: 'docText',
  list: 'folder',
  edit: 'pencil',
  write: 'pencil',
  delete: 'pencil',
  move: 'pencil',
  search: 'search',
  fetch: 'globe',
  webSearch: 'globe',
  todo: 'checklist',
  agent: 'subagent',
  mcp: 'plug',
  other: 'wrench'
}

export function isRunItem(item: ChatItemView): item is RunItem {
  return item.kind === 'tool' || item.kind === 'thinking'
}

export function callInfo(item: ToolItem): ToolCallInfo {
  return toolCallInfo(item.name, item.detail)
}

export function runCalls(items: readonly RunItem[]) {
  return items.filter((item): item is ToolItem => item.kind === 'tool').map(callInfo)
}

function partText(t: Translate, part: RunPart) {
  const { count } = part
  switch (part.key) {
    case 'command':
      return t(msg`${plural(count, { one: 'ran # command', other: 'ran # commands' })}`)
    case 'read':
      return t(msg`${plural(count, { one: 'read # file', other: 'read # files' })}`)
    case 'list':
      return t(msg`${plural(count, { one: 'listed # folder', other: 'listed # folders' })}`)
    case 'edit':
      return t(msg`${plural(count, { one: 'changed # file', other: 'changed # files' })}`)
    case 'search':
      return t(msg`${plural(count, { one: 'searched # time', other: 'searched # times' })}`)
    case 'fetch':
      return t(msg`${plural(count, { one: 'fetched # page', other: 'fetched # pages' })}`)
    case 'webSearch':
      return t(msg`${plural(count, { one: 'searched the web', other: 'searched the web # times' })}`)
    case 'todo':
      return t(msg`updated the to-do list`)
    case 'agent':
      return t(msg`${plural(count, { one: 'started # agent', other: 'started # agents' })}`)
    case 'mcp': {
      const server = part.server?.name ?? 'MCP'
      return t(msg`used ${server}`)
    }
    case 'other':
      return t(msg`${plural(count, { one: 'used # tool', other: 'used # tools' })}`)
  }
}

function joinParts(t: Translate, texts: readonly string[]) {
  const [first, ...others] = texts
  if (first === undefined) return ''
  const last = others.pop()
  if (last === undefined) return first
  let head = first
  for (const text of others) head = t(msg`${head}, ${text}`)
  return t(msg`${head} and ${last}`)
}

function upperFirst(text: string) {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1)
}

// "Used Sentry, ran 2 commands and changed 1 file"; thoughts are not counted.
export function runSentence(t: Translate, calls: readonly ToolCallInfo[]) {
  return upperFirst(
    joinParts(
      t,
      runParts(calls).map((part) => partText(t, part))
    )
  )
}

function baseName(path: string) {
  return path.split(/[\\/]/).findLast(Boolean) ?? path
}

export function liveText(t: Translate, call: ToolCallInfo) {
  const { target, title } = call
  const name = baseName(target)
  switch (call.action) {
    case 'run':
      return t(msg`Running ${target}`)
    case 'read':
    case 'list':
      return t(msg`Reading ${name}`)
    case 'edit':
    case 'write':
    case 'delete':
    case 'move':
      return t(msg`Editing ${name}`)
    case 'search':
      return t(msg`Searching ${target}`)
    case 'fetch':
      return t(msg`Fetching ${target}`)
    case 'webSearch':
      return t(msg`Searching the web for ${target}`)
    case 'todo':
      return t(msg`Updating the to-do list`)
    case 'agent':
      return t(msg`Starting an agent`)
    case 'mcp': {
      const server = call.server?.name ?? 'MCP'
      return t(msg`Using ${server}: ${title}`)
    }
    case 'other':
      return t(msg`Using ${title}`)
  }
}

// The verb before a row's argument; null for a command, whose row shows the command alone.
export function rowVerb(t: Translate, call: ToolCallInfo) {
  switch (call.action) {
    case 'run':
      return null
    case 'read':
      return t(msg`Read`)
    case 'list':
      return t(msg`Listed`)
    case 'edit':
      return t(msg`Edited`)
    case 'write':
      return t(msg`Wrote`)
    case 'delete':
      return t(msg`Deleted`)
    case 'move':
      return t(msg`Moved`)
    case 'search':
      return t(msg`Searched`)
    case 'fetch':
      return t(msg`Fetched`)
    case 'webSearch':
      return t(msg`Searched the web`)
    case 'todo':
      return t(msg`Updated the to-do list`)
    case 'agent':
      return t(msg`Agent`)
    case 'mcp':
      return `${call.server?.name ?? 'MCP'} · ${call.title}`
    case 'other':
      return upperFirst(call.title)
  }
}
