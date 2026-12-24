import { jobOfThread } from '@/features/jobs/store'
import { useProviders } from '@/features/models/store'
import { refOf } from '@/features/models/utils'
import { useSettings } from '@/features/settings/store'
import { commitInstanceOf, hasSmallModel } from '@/features/settings/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Thread, TurnStatus, UserItem } from '@/features/workspace/types'
import { titleFromPrompt } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { TitleRequest } from '@/lib/ipc'
import { useTitleRequests } from './store'

const MIN_WORDS = 4
const LINK = /\b[a-z][a-z\d+.-]*:\/\/\S+/gi
const ATTACHMENT = /(?:^|\s)@(?:"[^"]*"|\S+)/g

const words = new Intl.Segmenter(undefined, { granularity: 'word' })

// Stops at MIN_WORDS: a pasted log can be megabytes long.
const countWords = (text: string) => {
  let count = 0
  for (const part of words.segment(text)) {
    if (part.isWordLike) count += 1
    if (count === MIN_WORDS) break
  }
  return count
}

export const saysTooLittle = (prompt: string) => {
  let references = 0
  const rest = [LINK, ATTACHMENT].reduce(
    (text, pattern) =>
      text.replace(pattern, () => {
        references += 1
        return ' '
      }),
    prompt
  )
  const count = countWords(rest)
  return count === 0 || count + references < MIN_WORDS
}

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

// A thread that runs on another computer sends nothing to a CLI on this one, not even its prompt.
const canBeRetitled = (thread: Thread) =>
  thread.parent === undefined &&
  thread.helper === undefined &&
  thread.asks === undefined &&
  thread.bot === undefined &&
  thread.schedule === undefined &&
  thread.imported === undefined &&
  thread.environmentId === undefined &&
  thread.runsOn === undefined &&
  jobOfThread(thread.id) === null &&
  useWorkspace.getState().projects.find((project) => project.id === thread.projectId)?.mirror !== true

const ownInstance = ({ agent, choice }: Thread) => {
  const { instances } = useProviders.getState()
  if (choice) return instances.find((instance) => instance.id === choice.instanceId)
  const { defaultAgent, defaultInstance } = useSettings.getState()
  return commitInstanceOf(agent, agent === defaultAgent ? defaultInstance : '', instances)
}

// Null when the thread's own agent has no small model and no other one is picked.
const titleWriter = (thread: Thread): Pick<TitleRequest, 'account' | 'model'> | null => {
  const { titleAgent, titleInstance, titleModel } = useSettings.getState()
  const picked =
    titleAgent === 'default'
      ? undefined
      : commitInstanceOf(titleAgent, titleInstance, useProviders.getState().instances)
  if (picked) return { account: refOf(picked), model: titleModel === '' ? null : titleModel }
  const own = ownInstance(thread)
  return own && hasSmallModel(own.kind) ? { account: refOf(own), model: null } : null
}

const promptsOf = (items: ReadonlyArray<ChatItem>) =>
  items.filter((item): item is UserItem => item.kind === 'user' && !item.wake && !item.handoff)

export const promptsForNewTitle = (items: ReadonlyArray<ChatItem>) => {
  const prompts = promptsOf(items)
  return [...prompts.slice(0, 1), ...prompts.slice(1).slice(-2)]
    .map((prompt) => prompt.text)
    .filter((text) => text.trim() !== '')
}

// Null unless the turn that just ended gave the thread's first answer. What a turn said before it was cut off is none.
export const firstAnswerOf = (items: ReadonlyArray<ChatItem>) => {
  const isAnswer = (item: ChatItem) => item.kind === 'assistant' && item.text.trim() !== ''
  const asked = items.findLastIndex((item) => item.kind === 'user')
  let wasCutOff = false
  for (const item of items.slice(0, asked)) {
    if (item.kind === 'user') wasCutOff = item.turn !== undefined && item.turn.status !== 'done'
    else if (!wasCutOff && isAnswer(item)) return null
  }
  const answer = items.slice(asked + 1).findLast(isAnswer)
  return answer?.kind === 'assistant' ? answer.text : null
}

const writeTitle = async (threadId: string, prompts: Array<string>, answer: string | null) => {
  const thread = findThread(threadId)
  const writer = thread && canBeRetitled(thread) ? titleWriter(thread) : null
  if (!thread || !writer) return
  const requestId = newId()
  useTitleRequests.getState().start(threadId, requestId)
  try {
    const title = await ipc.threadTitle({ ...writer, prompts, answer })
    const current = findThread(threadId)
    const isLatest = useTitleRequests.getState().byThread[threadId] === requestId
    // Another title by now means somebody named the thread while this one was written.
    if (!isLatest || current?.title !== thread.title || !canBeRetitled(current)) return
    useWorkspace.getState().updateThread(threadId, { title })
  } catch (error) {
    console.error('Could not write a thread title', error)
  } finally {
    useTitleRequests.getState().finish(threadId, requestId)
  }
}

export const writeTitleOfPrompt = (threadId: string, prompt: string) => {
  if (!useSettings.getState().threadTitles || saysTooLittle(prompt)) return
  void writeTitle(threadId, [prompt], null)
}

export const writeTitleOfAnswer = (threadId: string, status: TurnStatus) => {
  const thread = findThread(threadId)
  if (!thread || status !== 'done' || !useSettings.getState().threadTitles) return
  const prompt = thread.items.find((item) => item.kind === 'user')?.text
  // Only the title Mood Code made from the prompt is replaced, so a name given meanwhile stays.
  if (prompt === undefined || !saysTooLittle(prompt) || thread.title !== titleFromPrompt(prompt)) return
  const answer = firstAnswerOf(thread.items)
  if (answer !== null) void writeTitle(threadId, prompt.trim() === '' ? [] : [prompt], answer)
}

export const writeNewTitle = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread || useTitleRequests.getState().byThread[threadId] !== undefined) return
  const prompts = promptsForNewTitle(thread.items)
  if (prompts.length > 0) void writeTitle(threadId, prompts, null)
}

// `blocked` when no account can write one, or the thread has no prompt to write it from.
export const newTitleState = (thread: Thread): 'none' | 'blocked' | 'ready' => {
  if (!canBeRetitled(thread)) return 'none'
  return titleWriter(thread) !== null && promptsForNewTitle(thread.items).length > 0 ? 'ready' : 'blocked'
}
