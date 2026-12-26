import type { CommandOf, ComposerTarget, Outcome } from '@mood-code/protocol'
import { DEFAULT_FILE_SEARCH_LIMIT, MAX_FILE_SEARCH_LIMIT, MAX_FILE_SEARCH_QUERY_CHARS } from '@mood-code/protocol'
import type { ComposerCommand } from '@/features/composer/types'
import { commandName } from '@/features/composer/utils'
import { useProviders } from '@/features/models/store'
import { useSkills } from '@/features/skills/store'
import { loadSkills } from '@/features/skills/utils'
import { askForSuggestedPrompts, suggestedPrompts } from '@/features/suggested-prompts/utils'
import { offersSideQuestion } from '@/features/threads/actions'
import { cliEntries, composerEntries } from '@/features/threads/composer-entries'
import {
  isSessionOpen,
  moveQueued,
  projectThreadChoice,
  removeQueued,
  sendQueuedNow,
  threadChoice,
  threadRootIn,
  updateQueued
} from '@/features/threads/utils'
import { pluginEntries } from '@/features/user-plugins/prompts'
import { useUserPlugins } from '@/features/user-plugins/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import { matchFiles, phoneEntries, slashName, slashProblem, toCommandViews, toQueueViews } from './composer-views'
import { CATALOG_WAIT_MS, FILE_LIST_KEPT_MS, SKILLS_WAIT_MS } from './constants'
import { errorText, failure, localThread, noProject, noThread, ok, projectOf } from './lookup'

type ComposerCommandOf = CommandOf<
  | 'listComposerCommands'
  | 'readComposerCommand'
  | 'searchFiles'
  | 'getSuggestedPrompts'
  | 'listQueued'
  | 'editQueued'
  | 'removeQueued'
  | 'moveQueued'
  | 'sendQueuedNow'
>

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

// Also waits for a load the desktop's own composer started; undefined when there is none after the wait.
const loadedCatalog = async (instanceId: string) => {
  const read = () => useProviders.getState().catalogs[instanceId]
  if (read()) return read()
  void useProviders.getState().loadCatalog(instanceId)
  let stop: () => void = () => undefined
  const settled = new Promise<void>((resolve) => {
    const check = () => {
      if (read() || useProviders.getState().catalogLoads[instanceId]?.status !== 'loading') resolve()
    }
    stop = useProviders.subscribe(check)
    check()
  })
  await Promise.race([settled, wait(CATALOG_WAIT_MS)])
  stop()
  return read()
}

type Menu = { entries: Array<ComposerCommand>; isComplete: boolean }

const threadMenu = async (thread: Thread): Promise<Menu> => {
  const catalog = await loadedCatalog(threadChoice(thread).instanceId)
  const entries = composerEntries({
    isLocal: true,
    hasSideQuestion: offersSideQuestion(thread),
    cli: cliEntries(catalog),
    plugins: pluginEntries(useUserPlugins.getState().plugins)
  })
  return { entries, isComplete: catalog !== undefined }
}

const newThreadMenu = async (instanceId: string): Promise<Menu> => {
  const catalog = await loadedCatalog(instanceId)
  const entries = composerEntries({ isLocal: true, hasSideQuestion: false, cli: cliEntries(catalog), plugins: [] })
  return { entries, isComplete: catalog !== undefined }
}

const menuOf = async (target: ComposerTarget): Promise<Menu | Outcome> => {
  if (target.type === 'thread') {
    const thread = localThread(target.threadId)
    return thread ? threadMenu(thread) : noThread(target.threadId)
  }
  const project = target.projectId === undefined ? null : projectOf(target.projectId)
  if (project === undefined) return noProject(target.projectId ?? '')
  const instanceId = target.providerId ?? projectThreadChoice(project, Date.now()).instanceId
  if (!useProviders.getState().instances.some((instance) => instance.id === instanceId && instance.enabled)) {
    return failure('badRequest', 'That account is not available on this computer.')
  }
  return newThreadMenu(instanceId)
}

const isOutcome = (value: Menu | Outcome): value is Outcome => 'status' in value

// Null lets the prompt through. The menu decides, so a phone sends no more than what it was offered.
const checked = async (text: string, menu: () => Promise<Menu>) => {
  if (slashName(text) === null) return null
  const { entries, isComplete } = await menu()
  const problem = slashProblem(text, entries)
  if (problem === null) return null
  return problem.isUnknown && !isComplete
    ? failure('invalidState', 'The agent has not said which commands it has yet. Try again in a moment.')
    : failure('badRequest', problem.message)
}

export const threadPromptRefusal = (thread: Thread, text: string) => checked(text, () => threadMenu(thread))

export const newThreadPromptRefusal = (instanceId: string, text: string) =>
  checked(text, () => newThreadMenu(instanceId))

const skillNames = async () => {
  if (useSkills.getState().scan === null) await Promise.race([loadSkills(), wait(SKILLS_WAIT_MS)])
  return new Set(
    (useSkills.getState().scan?.skills ?? []).map(({ name, source }) =>
      source.type === 'plugin' ? `${source.pluginName}:${name}` : name
    )
  )
}

let listing: { root: string; at: number; files: Promise<Array<string>> } | null = null

// Every key on the phone is a search, so the folder is not walked for each of them.
const filesIn = (root: string) => {
  if (listing?.root !== root || Date.now() - listing.at > FILE_LIST_KEPT_MS) {
    listing = { root, at: Date.now(), files: ipc.listFiles(root) }
  }
  return listing.files
}

const searchFiles = async ({ target, query, limit }: CommandOf<'searchFiles'>): Promise<Outcome> => {
  if (query.length > MAX_FILE_SEARCH_QUERY_CHARS) return failure('badRequest', 'That search is too long.')
  let root: string | null
  if (target.type === 'thread') {
    const thread = localThread(target.threadId)
    if (!thread) return noThread(target.threadId)
    root = threadRootIn(useWorkspace.getState().projects, thread)
  } else {
    if (target.projectId === undefined) return ok({ type: 'searchFiles', files: [], hasMore: false })
    const project = projectOf(target.projectId)
    if (!project) return noProject(target.projectId)
    root = project.path
  }
  if (root === null) return ok({ type: 'searchFiles', files: [], hasMore: false })
  const wanted = Math.min(Math.max(limit ?? DEFAULT_FILE_SEARCH_LIMIT, 1), MAX_FILE_SEARCH_LIMIT)
  try {
    return ok({ type: 'searchFiles', ...matchFiles(await filesIn(root), query.trim(), wanted) })
  } catch (error) {
    listing = null
    return failure('invalidState', errorText(error))
  }
}

const gone = () => failure('notFound', 'That prompt was already sent or removed.')

const handleQueueCommand = async (
  thread: Thread,
  command: CommandOf<'editQueued' | 'removeQueued' | 'moveQueued' | 'sendQueuedNow'>
): Promise<Outcome> => {
  const queued = () => localThread(thread.id)?.queue.find((item) => item.id === command.queuedId)
  if (!queued()) return gone()
  switch (command.type) {
    case 'editQueued': {
      const text = command.text.trim()
      if (text === '') return failure('badRequest', 'The prompt is empty.')
      const refusal = await threadPromptRefusal(thread, text)
      if (refusal) return refusal
      const item = queued()
      if (!item) return gone()
      updateQueued(thread.id, item, text)
      return ok({ type: 'editQueued' })
    }
    case 'removeQueued':
      removeQueued(thread.id, command.queuedId)
      return ok({ type: 'removeQueued' })
    case 'moveQueued':
      moveQueued(thread.id, command.queuedId, command.beforeId)
      return ok({ type: 'moveQueued' })
    case 'sendQueuedNow':
      sendQueuedNow(thread.id, command.queuedId)
      return ok({ type: 'sendQueuedNow' })
  }
}

export const handleComposerCommand = async (command: ComposerCommandOf): Promise<Outcome> => {
  switch (command.type) {
    case 'listComposerCommands': {
      const [menu, skills] = await Promise.all([menuOf(command.target), skillNames()])
      if (isOutcome(menu)) return menu
      return ok({ type: 'listComposerCommands', commands: toCommandViews(menu.entries, skills) })
    }
    case 'readComposerCommand': {
      const menu = await menuOf(command.target)
      if (isOutcome(menu)) return menu
      const insert = phoneEntries(menu.entries).find((entry) => commandName(entry) === command.name)?.insert
      if (!insert) return failure('notFound', `/${command.name} has no text to insert.`)
      try {
        return ok({ type: 'readComposerCommand', text: await insert() })
      } catch (error) {
        return failure('invalidState', errorText(error))
      }
    }
    case 'searchFiles':
      return searchFiles(command)
    case 'getSuggestedPrompts': {
      const thread = localThread(command.threadId)
      if (!thread) return noThread(command.threadId)
      const prompts = suggestedPrompts(thread.id)
      askForSuggestedPrompts(thread.id, isSessionOpen(thread.id))
      return ok({ type: 'getSuggestedPrompts', prompts })
    }
    case 'listQueued': {
      const thread = localThread(command.threadId)
      return thread ? ok({ type: 'listQueued', queue: toQueueViews(thread.queue) }) : noThread(command.threadId)
    }
    case 'editQueued':
    case 'removeQueued':
    case 'moveQueued':
    case 'sendQueuedNow': {
      const thread = localThread(command.threadId)
      return thread ? handleQueueCommand(thread, command) : noThread(command.threadId)
    }
  }
}
