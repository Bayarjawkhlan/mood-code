import type { Extension } from '@codemirror/state'
import { blameColumn } from './blame-gutter'
import { blameOfLine } from './blame-line'
import { changesInFile } from './change-panel'
import { commitTooltip } from './commit-tooltip'
import { conflictMarks } from './conflict-marks'

export const gitInFile = (path: string): Extension => [
  changesInFile(path),
  blameOfLine(path),
  blameColumn(path),
  commitTooltip,
  conflictMarks(path)
]
