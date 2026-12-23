import { isShared, worksFor } from '@/features/bots/caps'
import { LIMIT_RESUME_PROMPT } from '@/features/threads/constants'
import type { ChatItem, Project, Thread, UserItem } from '@/features/workspace/types'
import { QUESTION_MINUTES } from './constants'
import { withDescendants } from './lifecycle'
import { isActive } from './views'

const lineage = (caller: Thread, threads: ReadonlyArray<Thread>) => {
  const line: Array<Thread> = []
  for (let current: Thread | undefined = caller; current && !line.includes(current);) {
    line.push(current)
    const parentId: string | undefined = current.parent?.threadId
    current = threads.find((thread) => thread.id === parentId)
  }
  return line
}

// Whoever works for somebody else, or while nobody watches, must not reach another project's code this way.
export const askRefusal = (caller: Thread, threads: ReadonlyArray<Thread>): string | null => {
  const turn = worksFor(caller)
  if (isShared(caller, turn) || (turn.request && !caller.bot))
    return 'Other people take part in this work, not only the owner, so project_ask is not available.'
  if (lineage(caller, threads).some((thread) => thread.schedule !== undefined))
    return 'An automation works alone in its own project, so project_ask is not available. Say in your result what you could not find out.'
  return null
}

export const CLOSED_ANSWER =
  'That project can no longer be asked, so what was found there is left out. Go on without it.'

// Not what Mood Code or another agent sent, so an answer that wakes the asker starts no new count.
const isTyped = (item: ChatItem): item is UserItem =>
  item.kind === 'user' &&
  item.from === undefined &&
  !item.wake &&
  !item.handoff &&
  !item.imported &&
  item.text !== LIMIT_RESUME_PROMPT

const isFromAgent = (item: ChatItem): item is UserItem => item.kind === 'user' && item.from !== undefined

// Counted over the whole tree, or every sub-thread would get its own ten.
export const questionsAsked = (caller: Thread, threads: ReadonlyArray<Thread>) => {
  const tree = withDescendants(threads, lineage(caller, threads).at(-1)?.id ?? caller.id)
  let since = 0
  for (const { asks, items } of tree)
    if (!asks) for (const item of items) if (isTyped(item)) since = Math.max(since, item.sentAt ?? 0)
  const asked = tree.flatMap(({ asks, items, queue }) =>
    asks
      ? [
          ...items.filter((item) => isFromAgent(item) && (item.sentAt ?? 0) >= since),
          ...queue.filter((prompt) => prompt.from !== undefined)
        ]
      : []
  )
  return { since, count: asked.length }
}

// When an agent's question has to be done; null for what the user asks there. A report means it was stopped already.
export const questionEndsAt = (thread: Thread) => {
  if (!thread.asks || thread.report || !isActive(thread)) return null
  const prompt = thread.items.findLast((item) => isTyped(item) || isFromAgent(item))
  return prompt && isFromAgent(prompt) ? (prompt.sentAt ?? 0) + QUESTION_MINUTES * 60_000 : null
}

type Askable = { closed: ReadonlySet<string>; only: ReadonlySet<string> | null }

export const askableIn = (projects: ReadonlyArray<Project>, { closed, only }: Askable) =>
  projects.filter(({ id, environmentId }) => environmentId === undefined && !closed.has(id) && (only?.has(id) ?? true))

type Asked<T> = { project: T } | { refusal: string }

export const unknownProject = (wanted: string) =>
  `There is no project "${wanted}" to ask. The Memory block lists the other projects of the user.`

// A project that keeps its memory to itself is not in `projects`, so it sounds like one that does not exist.
export const pickAsked = <T extends Pick<Project, 'name' | 'path'>>(
  projects: ReadonlyArray<T>,
  folders: Readonly<Record<string, string>>,
  wanted: string
): Asked<T> => {
  const name = wanted
    .trim()
    .replace(/^\[\[|\]\]$/g, '')
    .replace(/\/SOUL$/i, '')
    .toLowerCase()
  const inFolder = projects.find(({ path }) => folders[path] === name)
  if (inFolder) return { project: inFolder }
  const [found, ...more] = projects.filter((project) => project.name.toLowerCase() === name)
  if (!found) return { refusal: unknownProject(wanted) }
  if (more.length === 0) return { project: found }
  const names = [found, ...more].flatMap(({ path }) => folders[path] ?? []).join(', ')
  return {
    refusal: `More than one project is called "${wanted}". Pass its folder in the Memory block instead: ${names}.`
  }
}

type Question = {
  caller: Pick<Thread, 'id' | 'title'>
  project: Pick<Project, 'name' | 'path'>
  folder: string | undefined
  question: string
}

export const questionPrompt = ({ caller, project, folder, question }: Question) => {
  const notes =
    folder === undefined
      ? 'memory_search finds its notes.'
      : `Start with memory_read on ${folder}/SOUL, which says what the project is; memory_search with scope "${folder}" finds its notes.`
  return `[A question about the project ${project.name}, from the agent of the thread "${caller.title}" (${caller.id}), which works elsewhere. The project is in ${project.path}. You can only read, in that folder and in its memory notes, so change nothing and do no other work. ${notes} Then look in the code. Another agent reads your final reply, not the user, so reply with the answer only: a few sentences, and the files that show it. Leave out the greetings, sections and sign-offs that the user’s own instructions ask for. Say so when you do not find it, and never guess. Leave passwords, keys and tokens out.]\n\n${question}`
}
