import type { I18n, MessageDescriptor, Messages } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { DEFAULT_LABELS, type ViewerLabels } from '@mood-code/viewers/labels'

const MESSAGES: { [Key in keyof ViewerLabels]: (value: never) => MessageDescriptor } = {
  loading: () => msg`Loading…`,
  search: () => msg`Search rows`,
  noRows: () => msg`No rows`,
  rows: (count: number) => msg`${plural(count, { one: '# row', other: '# rows' })}`,
  someRows: (count: number) => msg`${plural(count, { one: 'At least # row', other: 'At least # rows' })}`,
  cutRows: (count: number) =>
    msg`${plural(count, { one: 'First # row of a longer file', other: 'First # rows of a longer file' })}`,
  sortBy: (column: string) => msg`Sort by ${column}`,
  column: (number: number) => msg`Column ${number}`,
  table: () => msg`Table`,
  noTables: () => msg`This database has no tables.`,
  play: () => msg`Play animation`,
  pause: () => msg`Pause animation`,
  wireframe: () => msg`Wireframe`,
  grid: () => msg`Floor grid`,
  resetView: () => msg`Reset view`,
  triangles: (count: number) => msg`${plural(count, { one: '# triangle', other: '# triangles' })}`,
  size: (size: string) => msg`Size ${size}`,
  modelFailed: (reason: string) => msg`Could not show the model: ${reason}`,
  compressedModel: () => msg`This model is compressed with Draco, Meshopt or KTX2, which has no preview yet.`,
  noWebgl: () => msg`This phone cannot draw 3D here.`,
  diagramFailed: (reason: string) => msg`Could not draw the diagram: ${reason}`,
  notebookFailed: () => msg`This file is not a notebook that can be read. The code view shows its text.`,
  emptyNotebook: () => msg`This notebook has no cells.`,
  output: () => msg`Output`,
  fontFailed: () => msg`This font cannot be read.`,
  zoomIn: () => msg`Zoom in`,
  zoomOut: () => msg`Zoom out`,
  failed: (reason: string) => msg`Could not read it: ${reason}`
}

const entries = Object.entries(MESSAGES) as [keyof ViewerLabels, (value: string | number) => MessageDescriptor][]

// The viewers run in a web view with a Lingui of its own. It gets only the messages it shows.
export function viewerMessages(i18n: I18n): Messages {
  return Object.fromEntries(
    entries.flatMap(([, message]) => {
      const { id } = message(0)
      const text = i18n.messages[id]
      return text === undefined ? [] : [[id, text]]
    })
  )
}

export function viewerLabels(i18n: I18n): ViewerLabels {
  return Object.fromEntries(
    entries.map(([key, message]) => [
      key,
      typeof DEFAULT_LABELS[key] === 'function'
        ? (value: string | number) => i18n._(message(value))
        : i18n._(message(0))
    ])
  ) as ViewerLabels
}
