import type { EditorDiagnostic, LspCodeAction, LspCommand, LspDiagnostic, LspPosition, LspTextEdit } from './types'

export type ActionGroup = 'fix' | 'refactor' | 'source'

export const isOfKind = (kind: string | undefined, wanted: string) =>
  kind === wanted || kind?.startsWith(`${wanted}.`) === true

// An older form: only a command, with its name where an action has an object.
export const asAction = (item: LspCodeAction | LspCommand): LspCodeAction =>
  typeof item.command === 'string'
    ? { title: item.title, command: { ...(item as LspCommand) } }
    : (item as LspCodeAction)

export const groupOfAction = ({ kind }: LspCodeAction): ActionGroup => {
  if (isOfKind(kind, 'refactor')) return 'refactor'
  return isOfKind(kind, 'source') ? 'source' : 'fix'
}

// A command no server announced would need something of another editor.
export const canRun = (action: LspCodeAction, commands: ReadonlyArray<string>, canResolve: boolean) => {
  if (action.disabled) return false
  if (action.edit || (canResolve && action.data !== undefined)) return true
  return action.command !== undefined && commands.includes(action.command.command)
}

const GROUP_ORDER: Record<ActionGroup, number> = { fix: 0, refactor: 1, source: 2 }

export const inMenuOrder = <Item extends { action: LspCodeAction }>(items: ReadonlyArray<Item>) => {
  const seen = new Set<string>()
  return items
    .filter(({ action }) => {
      const key = `${action.kind ?? ''} ${action.title}`
      return !seen.has(key) && Boolean(seen.add(key))
    })
    .toSorted(
      (a, b) =>
        GROUP_ORDER[groupOfAction(a.action)] - GROUP_ORDER[groupOfAction(b.action)] ||
        Number(b.action.isPreferred === true) - Number(a.action.isPreferred === true)
    )
}

const QUOTED = /(['"`‘“])(?:(?!['"`’”]).)*['"`’”]/g

// “Remove unused 'a'” and “Remove unused 'b'” are one kind of fix.
export const fixKey = (title: string) => title.replace(QUOTED, '…').replace(/\d+/g, '0')

// Some servers offer their own “Delete all unused declarations”. No kind or flag tells, only the English title.
export const isForAllTitle = (title: string) => /\b(all|every)\b/i.test(title.replace(QUOTED, ''))

export const isSameProblem = (a: LspDiagnostic, b: LspDiagnostic) =>
  a.code !== undefined && a.code === b.code && a.source === b.source

const isBefore = (a: LspPosition, b: LspPosition) => a.line < b.line || (a.line === b.line && a.character < b.character)

const isSameSpot = (a: LspPosition, b: LspPosition) => a.line === b.line && a.character === b.character

const isEmptyEdit = ({ range }: LspTextEdit) => isSameSpot(range.start, range.end)

const overlaps = (a: LspTextEdit, b: LspTextEdit) => {
  if (isEmptyEdit(a) && isEmptyEdit(b)) return false
  return isBefore(a.range.start, b.range.end) && isBefore(b.range.start, a.range.end)
}

const isSameEdit = (a: LspTextEdit, b: LspTextEdit) =>
  a.newText === b.newText && isSameSpot(a.range.start, b.range.start) && isSameSpot(a.range.end, b.range.end)

// Fixes worked out one by one from the same text. One that touches what an earlier one changes is left for another go.
export const mergedFixes = (fixes: ReadonlyArray<ReadonlyArray<LspTextEdit>>) => {
  const edits: Array<LspTextEdit> = []
  let done = 0
  for (const fix of fixes) {
    const fresh = fix.filter((edit) => !edits.some((own) => isSameEdit(own, edit)))
    if (fresh.some((edit) => edits.some((own) => overlaps(own, edit)))) continue
    edits.push(...fresh)
    done++
  }
  return { edits, done }
}

export const diagnosticsIn = (items: ReadonlyArray<EditorDiagnostic>, from: number, to: number) =>
  items.filter((item) => item.from <= to && from <= item.to)
