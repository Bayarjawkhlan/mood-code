import type { BotRing, BotView, ProjectView, ThreadSummary } from '@mood-code/protocol'

import type { ThreadSorting } from '@/connection/storage'
import { isHidden } from '@/features/projects/utils'
import { type ThreadRing, mostUrgentRing, splitThreads } from '@/features/threads/utils'

export type DrawerPage = 'inbox' | 'threads' | 'jobs' | 'schedules' | 'pulls' | 'issues' | 'simulators'

type Heading = 'pinned' | 'projects' | 'loose'

export type DrawerRow =
  | { type: 'page'; page: DrawerPage }
  | { type: 'heading'; heading: Heading }
  | { type: 'botsHeading'; count: number; needsYou: number; ring: BotRing; open: boolean }
  | { type: 'bot'; bot: BotView }
  | { type: 'project'; project: ProjectView; count: number; ring: ThreadRing; open: boolean }
  | { type: 'thread'; thread: ThreadSummary; nested: boolean }
  | { type: 'pinned'; thread: ThreadSummary; project: ProjectView | undefined }
  | { type: 'settledHeading'; count: number; open: boolean }
  | { type: 'settled'; thread: ThreadSummary }
  | { type: 'hiddenHeading'; count: number; open: boolean }
  | { type: 'hiddenProject'; project: ProjectView }
  | { type: 'noMatch' }
  | { type: 'messages' }

type Input = {
  pages: readonly DrawerPage[]
  bots: readonly BotView[]
  botsFolded: boolean
  projects: readonly ProjectView[]
  threads: Record<string, ThreadSummary>
  query: string
  sorting: ThreadSorting
  foldedProjects: readonly string[]
  settledOpen: boolean
  hideSettled: boolean
  hiddenOpen: boolean
  canSearchMessages: boolean
}

const threadRow =
  (nested: boolean) =>
  (thread: ThreadSummary): DrawerRow => ({ type: 'thread', thread, nested })

const BOT_RINGS: readonly BotRing[] = ['needsYou', 'working']

function botRows({ bots, botsFolded }: Input, query: string): DrawerRow[] {
  const found = bots.filter(({ name, handle }) => `${name}\n@${handle}`.toLowerCase().includes(query))
  if (found.length === 0) return []
  const open = query !== '' || !botsFolded
  const needsYou = found.reduce((sum, bot) => sum + bot.needsYou, 0)
  const ring = BOT_RINGS.find((candidate) => found.some((bot) => bot.ring === candidate)) ?? 'idle'
  return [
    { type: 'botsHeading', count: found.length, needsYou, ring, open },
    ...(open ? found.map((bot): DrawerRow => ({ type: 'bot', bot })) : [])
  ]
}

// A search opens every group it finds something in, hidden projects included, and leaves the saved folds alone.
export function drawerRows(input: Input): DrawerRow[] {
  const { pages, projects, threads, sorting, foldedProjects, settledOpen, hideSettled, hiddenOpen } = input
  const query = input.query.trim().toLowerCase()
  const searching = query !== ''
  const { active, settled } = splitThreads(threads, { projectId: null, environment: null, query: '' }, sorting)
  const titleMatches = (thread: ThreadSummary) => thread.title.toLowerCase().includes(query)

  const known = new Map(projects.map((project) => [project.id, project]))
  const pinnedRows = active.flatMap((thread): DrawerRow[] => {
    const project = known.get(thread.projectId ?? '')
    const isFound = titleMatches(thread) || project?.name.toLowerCase().includes(query)
    return thread.pinned && isFound ? [{ type: 'pinned', thread, project }] : []
  })
  const byProject = new Map<string, ThreadSummary[]>()
  const loose: ThreadSummary[] = []
  for (const thread of active) {
    if (thread.pinned) continue
    if (thread.projectId === null || !known.has(thread.projectId)) {
      loose.push(thread)
      continue
    }
    const siblings = byProject.get(thread.projectId)
    if (siblings) siblings.push(thread)
    else byProject.set(thread.projectId, [thread])
  }

  const folded = new Set(foldedProjects)
  const projectRows = projects
    .filter((project) => searching || !isHidden(project))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned))
    .flatMap((project): DrawerRow[] => {
      const all = byProject.get(project.id) ?? []
      const nameMatches = project.name.toLowerCase().includes(query)
      const shown = nameMatches ? all : all.filter(titleMatches)
      if (!nameMatches && shown.length === 0) return []
      const open = searching || !folded.has(project.id)
      return [
        { type: 'project', project, count: shown.length, ring: mostUrgentRing(shown), open },
        ...(open ? shown.map(threadRow(true)) : [])
      ]
    })
  const looseRows = loose.filter(titleMatches).map(threadRow(false))
  const settledFound = settled.filter(titleMatches)
  const showSettled = settledFound.length > 0 && (searching || !hideSettled)
  const settledShown = searching || settledOpen

  const hidden = searching ? [] : projects.filter(isHidden)
  const hiddenRows: DrawerRow[] =
    hidden.length === 0
      ? []
      : [
          { type: 'hiddenHeading', count: hidden.length, open: hiddenOpen },
          ...(hiddenOpen ? hidden.map((project): DrawerRow => ({ type: 'hiddenProject', project })) : [])
        ]

  const pageRows = searching ? [] : pages.map((page): DrawerRow => ({ type: 'page', page }))
  const rows: DrawerRow[] = [
    ...pageRows,
    ...botRows(input, query),
    ...withHeading('pinned', pinnedRows),
    ...withHeading('projects', projectRows),
    ...withHeading('loose', looseRows),
    ...(showSettled
      ? [
          { type: 'settledHeading', count: settledFound.length, open: settledShown } as const,
          ...(settledShown ? settledFound.map((thread): DrawerRow => ({ type: 'settled', thread })) : [])
        ]
      : []),
    ...hiddenRows
  ]
  if (!searching) return rows
  const found: DrawerRow[] = rows.length === 0 ? [{ type: 'noMatch' }] : rows
  return input.canSearchMessages ? [...found, { type: 'messages' }] : found
}

function withHeading(heading: Heading, rows: DrawerRow[]): DrawerRow[] {
  return rows.length === 0 ? [] : [{ type: 'heading', heading }, ...rows]
}

export function drawerRowKey(row: DrawerRow) {
  switch (row.type) {
    case 'page':
      return `page:${row.page}`
    case 'heading':
      return `heading:${row.heading}`
    case 'bot':
      return `bot:${row.bot.id}`
    case 'project':
    case 'hiddenProject':
      return `${row.type}:${row.project.id}`
    case 'thread':
    case 'pinned':
    case 'settled':
      return row.thread.id
    case 'botsHeading':
    case 'settledHeading':
    case 'hiddenHeading':
    case 'messages':
    case 'noMatch':
      return row.type
  }
}

export function toggleFolded(folded: readonly string[], projectId: string) {
  return folded.includes(projectId) ? folded.filter((id) => id !== projectId) : [...folded, projectId]
}
