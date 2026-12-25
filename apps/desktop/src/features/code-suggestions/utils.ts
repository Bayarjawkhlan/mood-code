import { t } from '@lingui/core/macro'
import { useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { mainFolderOf, projectRootOf } from '@/features/workspace/project-root'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { formattingLocale, translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { SuggestionFailure, SuggestionHeldBack, SuggestionProvider } from '@/lib/ipc'
import { PROVIDERS } from './constants'
import { FRESH } from './rules'
import type { WhyNot } from './rules'
import { setupOf } from './setup'
import { useCodeSuggestions } from './store'

const isOff = ({ codeSuggestions }: Project) => codeSuggestions === false

// The project a file belongs to when suggestions are off in it. A worktree follows its project.
export const offProjectOf = (path: string) => {
  const root = projectRootOf(path)
  if (root === null) return null
  const folder = mainFolderOf(root) ?? root
  return useWorkspace.getState().projects.find((project) => project.path === folder && isOff(project)) ?? null
}

export const offFoldersFor = (path: string) =>
  projectRootOf(path) === null
    ? useWorkspace
        .getState()
        .projects.filter(isOff)
        .map((project) => project.path)
    : []

export const offProjectIds = (projects: ReadonlyArray<Project>): Array<string> =>
  projects.filter(isOff).map(({ id }) => id)

export const withOffProjects = (projects: Array<Project>, ids: ReadonlyArray<string>) =>
  projects.some((project) => isOff(project) !== ids.includes(project.id))
    ? projects.map((project) => ({ ...project, codeSuggestions: !ids.includes(project.id) }))
    : projects

const setupText = (settings: Settings) => JSON.stringify(setupOf(settings))

// By value: a change of any setting in another window brings new objects.
export const hasNewSetup = (settings: Settings, previous: Settings) => setupText(settings) !== setupText(previous)

const startAfresh = () => useCodeSuggestions.getState().setHealth(() => FRESH)

useSettings.subscribe((state, previous) => {
  if (hasNewSetup(state, previous)) startAfresh()
})

const loadKeys = () =>
  ipc
    .codeSuggestionKeys()
    .then((keys) => useCodeSuggestions.getState().setKeys(keys))
    .catch((error: unknown) => console.error('Could not read which providers have a key', error))

export const watchSuggestionKeys = () => {
  void loadKeys()
  const stop = ipc.onCodeSuggestionKeysChanged(() => {
    startAfresh()
    void loadKeys()
  })
  return () => void stop.then((unlisten) => unlisten())
}

const changeKey = async (change: () => Promise<void>) => {
  try {
    await change()
  } catch (error) {
    return String(error)
  }
  startAfresh()
  await loadKeys()
  ipc
    .codeSuggestionKeysChanged()
    .catch((error: unknown) => console.error('Could not tell the other windows about the key', error))
  return null
}

// Both resolve to what went wrong, or null.
export const saveKey = (provider: SuggestionProvider, address: string | null, key: string) =>
  changeKey(() => ipc.codeSuggestionKeySave(provider, address, key))

export const removeKey = (provider: SuggestionProvider) => changeKey(() => ipc.codeSuggestionKeyRemove(provider))

export const providerName = (provider: SuggestionProvider) => translate(PROVIDERS[provider].name)

export const secondsText = (ms: number) => {
  const seconds = new Intl.NumberFormat(formattingLocale(), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  }).format(ms / 1000)
  return t`${seconds} s`
}

export const failureText = (failure: SuggestionFailure, provider: SuggestionProvider) => {
  const name = providerName(provider)
  switch (failure.type) {
    case 'noKey':
      return t`There is no key for ${name}.`
    case 'keyUnreadable':
      return t`Your system did not give Mood Code the key for ${name}.`
    case 'keyRefused':
      return t`${name} did not accept the key.`
    case 'notFound':
      return t`${name} does not know this model, or the address is wrong.`
    case 'tooMany':
      return t`${name} takes no more requests for now. A rate or spending limit is reached.`
    case 'noContact':
      return t`Mood Code could not reach ${name}.`
    case 'timedOut':
      return t`${name} took too long to answer.`
    case 'refused':
      return t`${name} refused the request.`
  }
}

export const failureDetail = (failure: SuggestionFailure) => ('message' in failure ? failure.message : null)

export const heldBackText = (why: SuggestionHeldBack) => {
  switch (why) {
    case 'file':
      return t`Nothing was sent, because files like this one often hold keys and passwords.`
    case 'secret':
      return t`Nothing was sent, because the code near the cursor looks like it holds a key or a password.`
    case 'project':
      return t`AI suggestions are off for this project`
  }
}

export const whyNotText = (why: WhyNot) => {
  switch (why) {
    case 'everywhere':
      return t`AI suggestions are off`
    case 'project':
      return t`AI suggestions are off for this project`
    case 'notSetUp':
      return t`Set up AI suggestions in Settings → Editor first`
    case 'notHere':
    case 'notByItself':
      return null
  }
}
