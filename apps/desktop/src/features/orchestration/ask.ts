import { isShared, worksFor } from '@/features/bots/caps'
import type { Project, Thread } from '@/features/workspace/types'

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

type Askable = { closed: ReadonlySet<string>; only: ReadonlySet<string> | null }

export const askableIn = (projects: ReadonlyArray<Project>, { closed, only }: Askable) =>
  projects.filter(({ id, environmentId }) => environmentId === undefined && !closed.has(id) && (only?.has(id) ?? true))

type Asked<T> = { project: T } | { refusal: string }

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
  if (!found)
    return { refusal: `There is no project "${wanted}" to ask. The Memory block lists the other projects of the user.` }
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
  return `[A question about the project ${project.name}, from the agent of the thread "${caller.title}" (${caller.id}), which works elsewhere. The project is in ${project.path}. You can only read, in that folder and in its memory notes, so change nothing and do no other work. ${notes} Then look in the code. Answer in a few sentences and name the files that show it. Say so when you do not find it, and never guess. Leave passwords, keys and tokens out. Your final reply is posted back to that thread.]\n\n${question}`
}
