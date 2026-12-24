import { create } from 'zustand'
import type { ProjectId } from '@/features/workspace/types'
import { isRecord, oneOf, stringOr } from '@/lib/parse'
import { SETUP_STEPS } from './constants'
import type { FolderScan, SetupSnapshot } from './types'

type SetupStore = SetupSnapshot & {
  // The page the setup was opened from; Close goes back there.
  returnTo: string | null
  scan: FolderScan | null
  // Tabs with a command started by a button of the setup.
  terminalIds: ReadonlyArray<string>
  // The bottom panel before the first of them; null while there is none.
  wasPanelOpen: boolean | null
  shownTerminalId: string | null
  isTerminalOpen: boolean
}

// Done unless a new install says otherwise: whoever has any state at all never sees the setup by itself.
export const useSetup = create<SetupStore>()(() => ({
  isDone: true,
  isLeft: false,
  step: SETUP_STEPS[0].id,
  projectId: null,
  pickedIds: [],
  languages: null,
  installing: [],
  returnTo: null,
  scan: null,
  terminalIds: [],
  wasPanelOpen: null,
  shownTerminalId: null,
  isTerminalOpen: true
}))

export const PERSISTED_SETUP_KEYS = [
  'isDone',
  'isLeft',
  'step',
  'projectId',
  'pickedIds',
  'languages',
  'installing'
] as const

export const setupSnapshot = (): SetupSnapshot => {
  const { isDone, isLeft, step, projectId, pickedIds, languages, installing } = useSetup.getState()
  return { isDone, isLeft, step, projectId, pickedIds, languages, installing }
}

export const startFirstSetup = () => useSetup.setState({ isDone: false, step: SETUP_STEPS[0].id })

const strings = (raw: unknown) => (Array.isArray(raw) ? raw.filter((id) => typeof id === 'string') : [])

const STEP_IDS = SETUP_STEPS.map((step) => step.id)

export const hydrateSetup = (raw: unknown) => {
  if (!isRecord(raw)) return
  useSetup.setState({
    isDone: raw.isDone !== false,
    isLeft: raw.isLeft === true,
    step: oneOf(raw.step, STEP_IDS, SETUP_STEPS[0].id),
    projectId: stringOr(raw.projectId, null) as ProjectId | null,
    pickedIds: strings(raw.pickedIds),
    languages: Array.isArray(raw.languages) ? strings(raw.languages) : null,
    installing: strings(raw.installing)
  })
}
