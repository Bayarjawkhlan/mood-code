import type { KeyCombo } from '@/features/shortcuts/types'

import type { SCRIPT_ICONS } from './constants'

export type ScriptIconId = (typeof SCRIPT_ICONS)[number]['id']

export type ProjectScript = {
  id: string
  name: string
  icon: ScriptIconId
  command: string
  shortcut: KeyCombo | null
}

export type ScriptRunStatus = 'running' | 'stopping' | 'idle'

export type ScriptRun = { tabId: string; paneId: string; status: ScriptRunStatus }

export type ScriptDraft = Omit<ProjectScript, 'id'>
