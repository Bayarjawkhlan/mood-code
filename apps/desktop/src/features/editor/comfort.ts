import type { Extension } from '@codemirror/state'
import { emmetKeys } from '@/features/snippets/emmet'
import { snippetSessions } from '@/features/snippets/session'
import { bracketColors } from './bracket-colors'
import { indentGuides } from './indent-guides'
import { linkedTags } from './linked-tags'
import { watchSettings } from './live-setting'
import { selectionSteps } from './selection-steps'
import { whitespaceMarks } from './whitespace'

export const comfortFeatures = (path: string): Extension => [
  watchSettings,
  indentGuides,
  bracketColors,
  whitespaceMarks,
  selectionSteps,
  linkedTags,
  snippetSessions,
  emmetKeys(path)
]
