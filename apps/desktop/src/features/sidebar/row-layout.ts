import type { ChatItem } from '@/features/workspace/types'
import { isRecord, oneOf } from '@/lib/parse'

export const ROW_LINES = ['top', 'middle', 'bottom'] as const

export type RowLine = (typeof ROW_LINES)[number]

// Default order in the Hidden tray too.
export const ROW_ITEMS = [
  'title',
  'time',
  'pin',
  'pullRequest',
  'subAgents',
  'branch',
  'project',
  'agent',
  'computer',
  'changes'
] as const

export type RowItem = (typeof ROW_ITEMS)[number]

export type RowSlot = RowItem | 'space'

export const ROW_FORMS = {
  title: ['one', 'two'],
  branch: ['auto', 'always'],
  project: ['tile', 'name'],
  agent: ['logo', 'model']
} as const

export type FormItem = keyof typeof ROW_FORMS

export type RowForms = { [K in FormItem]: (typeof ROW_FORMS)[K][number] }

// An item on no line is hidden, so one this version does not know about yet starts there.
export type RowLayout = Record<RowLine, ReadonlyArray<RowSlot>> & { forms: RowForms; sameHeight: boolean }

export type RowPlace = { line: RowLine; index: number }

export const MAX_SPACES = 6

const DEFAULT_FORMS: RowForms = { title: 'one', branch: 'auto', project: 'tile', agent: 'logo' }

export const ROW_PRESETS = {
  one: {
    top: ['title', 'pin', 'pullRequest', 'subAgents', 'time'],
    middle: ['branch'],
    bottom: [],
    forms: DEFAULT_FORMS,
    sameHeight: false
  },
  two: {
    top: ['title', 'pin', 'time'],
    middle: ['agent', 'branch', 'space', 'changes', 'pullRequest', 'subAgents'],
    bottom: [],
    forms: { ...DEFAULT_FORMS, branch: 'always' },
    sameHeight: false
  },
  card: {
    top: ['title', 'pin'],
    middle: ['branch', 'space', 'changes'],
    bottom: ['agent', 'computer', 'space', 'subAgents', 'pullRequest', 'time'],
    forms: { title: 'two', branch: 'always', project: 'tile', agent: 'model' },
    sameHeight: false
  }
} as const satisfies Record<string, RowLayout>

export type RowPreset = keyof typeof ROW_PRESETS

export const DEFAULT_ROW_LAYOUT: RowLayout = ROW_PRESETS.one

const isRowItem = (value: unknown): value is RowItem => ROW_ITEMS.some((id) => id === value)

const spacesIn = (layout: Record<RowLine, ReadonlyArray<RowSlot>>) =>
  ROW_LINES.reduce((count, line) => count + layout[line].filter((slot) => slot === 'space').length, 0)

export const canAddSpace = (layout: RowLayout) => spacesIn(layout) < MAX_SPACES

export const parseRowLayout = (raw: unknown): RowLayout => {
  if (!isRecord(raw)) return DEFAULT_ROW_LAYOUT
  const seen = new Set<RowItem>()
  let spaces = 0
  const parseLine = (line: unknown) => {
    const slots: Array<RowSlot> = []
    for (const slot of Array.isArray(line) ? line : []) {
      if (slot === 'space' && spaces < MAX_SPACES) {
        spaces += 1
        slots.push(slot)
      } else if (isRowItem(slot) && !seen.has(slot)) {
        seen.add(slot)
        slots.push(slot)
      }
    }
    return slots
  }
  const lines = { top: parseLine(raw.top), middle: parseLine(raw.middle), bottom: parseLine(raw.bottom) }
  // Without one readable item it was never a layout.
  if (seen.size === 0) return DEFAULT_ROW_LAYOUT
  const forms = isRecord(raw.forms) ? raw.forms : {}
  return {
    ...lines,
    top: seen.has('title') ? lines.top : ['title', ...lines.top],
    forms: {
      title: oneOf(forms.title, ROW_FORMS.title, DEFAULT_FORMS.title),
      branch: oneOf(forms.branch, ROW_FORMS.branch, DEFAULT_FORMS.branch),
      project: oneOf(forms.project, ROW_FORMS.project, DEFAULT_FORMS.project),
      agent: oneOf(forms.agent, ROW_FORMS.agent, DEFAULT_FORMS.agent)
    },
    sameHeight: raw.sameHeight === true
  }
}

export const placeOf = (layout: RowLayout, item: RowItem): RowPlace | null => {
  for (const line of ROW_LINES) {
    const index = layout[line].indexOf(item)
    if (index !== -1) return { line, index }
  }
  return null
}

export const hiddenItems = (layout: RowLayout) => ROW_ITEMS.filter((item) => placeOf(layout, item) === null)

const slotAt = (layout: RowLayout, { line, index }: RowPlace) => layout[line][index]

const without = (layout: RowLayout, { line, index }: RowPlace): RowLayout => ({
  ...layout,
  [line]: layout[line].filter((_, at) => at !== index)
})

const inserted = (layout: RowLayout, slot: RowSlot, { line, index }: RowPlace): RowLayout => {
  const slots = [...layout[line]]
  slots.splice(Math.max(0, Math.min(index, slots.length)), 0, slot)
  return { ...layout, [line]: slots }
}

// `to.index` counts the line without the moved item.
export const moveSlot = (layout: RowLayout, from: RowPlace, to: RowPlace): RowLayout => {
  const slot = slotAt(layout, from)
  return slot === undefined ? layout : inserted(without(layout, from), slot, to)
}

export const showItem = (layout: RowLayout, item: RowItem, to: RowPlace): RowLayout => {
  const from = placeOf(layout, item)
  return from ? moveSlot(layout, from, to) : inserted(layout, item, to)
}

export const hideSlot = (layout: RowLayout, from: RowPlace): RowLayout =>
  slotAt(layout, from) === 'title' ? layout : without(layout, from)

export const addSpace = (layout: RowLayout, line: RowLine): RowLayout =>
  canAddSpace(layout) ? inserted(layout, 'space', { line, index: layout[line].length }) : layout

export const setForm = (layout: RowLayout, item: FormItem, form: string): RowLayout => {
  const options: ReadonlyArray<string> = ROW_FORMS[item]
  return options.includes(form) ? { ...layout, forms: { ...layout.forms, [item]: form } } : layout
}

export const sameLayout = (a: RowLayout, b: RowLayout) =>
  a.sameHeight === b.sameHeight &&
  ROW_LINES.every(
    (line) => a[line].length === b[line].length && a[line].every((slot, index) => slot === b[line][index])
  ) &&
  a.forms.title === b.forms.title &&
  a.forms.branch === b.forms.branch &&
  a.forms.project === b.forms.project &&
  a.forms.agent === b.forms.agent

export const presetOf = (layout: RowLayout): RowPreset | null =>
  (Object.keys(ROW_PRESETS) as Array<RowPreset>).find((id) =>
    sameLayout({ ...ROW_PRESETS[id], sameHeight: layout.sameHeight }, layout)
  ) ?? null

// `beside` are the items after the title that stand at the end of the whole row, centred over all its lines.
export type RowPlan = { lines: Array<ReadonlyArray<RowSlot>>; beside: ReadonlyArray<RowSlot> }

export const planRow = (layout: RowLayout, shown: ReadonlySet<RowItem>): RowPlan => {
  const lines = ROW_LINES.flatMap((line) => {
    const slots = layout[line].filter((slot) => slot === 'space' || shown.has(slot))
    if (slots.some((slot) => slot !== 'space')) return [slots]
    return layout.sameHeight && layout[line].some((slot) => slot !== 'space') ? [[]] : []
  })
  const [first = [], ...rest] = lines
  const title = first.indexOf('title')
  // A Space anywhere means the lines are meant to reach the end of the row on their own.
  if (title === -1 || lines.some((line) => line.includes('space'))) return { lines, beside: [] }
  return { lines: [first.slice(0, title + 1), ...rest], beside: first.slice(title + 1) }
}

export type LineChanges = { added: number; removed: number }

export const changedLines = (items: ReadonlyArray<ChatItem>): LineChanges | null => {
  let added = 0
  let removed = 0
  for (const item of items) {
    if (item.kind !== 'tool' || item.isError) continue
    added += item.added ?? 0
    removed += item.removed ?? 0
  }
  return added + removed > 0 ? { added, removed } : null
}

export const CARD_LINES = ['origin', 'project', 'branch', 'computer', 'agent', 'subAgents', 'pullRequests'] as const

export type CardLineId = (typeof CARD_LINES)[number]

export type CardLinePref = { id: CardLineId; shown: boolean }

export const DEFAULT_CARD_LINES: ReadonlyArray<CardLinePref> = CARD_LINES.map((id) => ({ id, shown: true }))

export const parseCardLines = (raw: unknown): ReadonlyArray<CardLinePref> => {
  if (!Array.isArray(raw)) return DEFAULT_CARD_LINES
  const lines: Array<CardLinePref> = []
  for (const entry of raw) {
    const id = isRecord(entry) ? oneOf(entry.id, CARD_LINES, null) : null
    if (id !== null && !lines.some((line) => line.id === id)) lines.push({ id, shown: entry.shown !== false })
  }
  if (lines.length === 0) return DEFAULT_CARD_LINES
  const missing = CARD_LINES.filter((id) => !lines.some((line) => line.id === id))
  return [...lines, ...missing.map((id) => ({ id, shown: false }))]
}

export const moveCardLine = (lines: ReadonlyArray<CardLinePref>, id: CardLineId, to: number) => {
  const line = lines.find((entry) => entry.id === id)
  if (!line) return lines
  const rest = lines.filter((entry) => entry.id !== id)
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, line)
  return rest
}
