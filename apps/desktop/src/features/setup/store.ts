import { create } from 'zustand'
import type { ProjectId } from '@/features/workspace/types'
import { isRecord, oneOf, stringOr } from '@/lib/parse'
import { SETUP_STEPS } from './constants'
import type { FolderScan, SetupSnapshot } from './types'

type SetupStore = SetupSnapshot & {
  // The page the setup was opened from; Close goes back there.
  returnTo: string | null
  scan: FolderScan | null
  // Language plugins whose install was asked for and has not ended.
  installing: ReadonlyArray<string>
  // Tabs with a command started in the setup.
  terminalIds: ReadonlyArray<string>
  shownTerminalId: string | null
  isTerminalOpen: boolean
}

// Done unless a new install says otherwise: whoever has any state at all never sees the setup by itself.
export const useSetup = create<SetupStore>()(() => ({
  isDone: true,
  step: SETUP_STEPS[0].id,
  projectId: null,
  languages: null,
  returnTo: null,
  scan: null,
  installing: [],
  terminalIds: [],
  shownTerminalId: null,
  isTerminalOpen: true
}))

export const PERSISTED_SETUP_KEYS = ['isDone', 'step', 'projectId', 'languages'] as const

export const setupSnapshot = (): SetupSnapshot => {
  const { isDone, step, projectId, languages } = useSetup.getState()
  return { isDone, step, projectId, languages }
}

export const startFirstSetup = () => useSetup.setState({ isDone: false, step: SETUP_STEPS[0].id })

const STEP_IDS = SETUP_STEPS.map((step) => step.id)

export const hydrateSetup = (raw: unknown) => {
  if (!isRecord(raw)) return
  useSetup.setState({
    isDone: raw.isDone !== false,
    step: oneOf(raw.step, STEP_IDS, SETUP_STEPS[0].id),
    projectId: stringOr(raw.projectId, null) as ProjectId | null,
    languages: Array.isArray(raw.languages) ? raw.languages.filter((id) => typeof id === 'string') : null
  })
}
