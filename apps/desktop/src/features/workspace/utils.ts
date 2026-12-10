import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { useEffect, useMemo } from 'react'
import { toast } from 'sonner'
import { useAddProject, useEnvironments } from '@/features/environments/store'
import {
  isRemoteThread,
  refuseOnRemote,
  remoteMarkUnread,
  remoteSettle,
  remoteSnooze
} from '@/features/environments/utils'
import { NEW_THREAD_PROJECT } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import type { ThreadTimes } from '@/features/settings/types'
import { offerWorktreeCleanup } from '@/features/worktrees/utils'
import { DAY, compactAge, formatClock, formatDate, isSameDay } from '@/lib/dates'
import { formattingLocale } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { sliceWhole } from '@/lib/utils'
import { NO_PROJECT, PROJECT_COLORS, PROJECT_INITIALS_MAX, SNOOZE_UNITS, WEEKDAYS } from './constants'
import { projectIdOfKey, useProjectIcons, useWorkspace, worktreeOfKey } from './store'
import type {
  ActiveLocation,
  Project,
  ProjectChoice,
  ProjectColor,
  ProjectColorId,
  ProjectIconId,
  ProjectId,
  SnoozeChoice,
  SnoozeDay,
  SnoozePreset,
  SnoozeUnit,
  Thread,
  ThreadBucket
} from './types'

export const threadBucket = (thread: Thread, now: number): ThreadBucket => {
  if (thread.archivedAt !== null) return 'archived'
  if (thread.settledAt !== null) return 'settled'
  if (thread.snoozedUntil !== null && thread.snoozedUntil > now) return 'snoozed'
  return 'active'
}

export const titleFromPrompt = (prompt: string) => {
  const line = prompt.trim().split('\n')[0] ?? ''
  return line.length > 60 ? `${sliceWhole(line, 57)}…` : line || t`New thread`
}

export const activityTime = (timestamp: number, now: number, format: ThreadTimes) => {
  if (format === 'relative') return compactAge(timestamp, now) ?? t`now`
  return isSameDay(timestamp, now) ? formatClock(timestamp) : formatDate(timestamp, DAY)
}

export const formatDuration = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return t`${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const restSeconds = seconds % 60
  if (minutes < 60) return t`${minutes}m ${restSeconds}s`
  const hours = Math.floor(minutes / 60)
  const restMinutes = minutes % 60
  return t`${hours}h ${restMinutes}m`
}

export const lastActivityAt = (thread: Thread) => thread.lastTurnEndedAt ?? thread.updatedAt

export const listOrderAt = (thread: Thread) => thread.turnStartedAt ?? lastActivityAt(thread)

const MINUTE_MS = 60_000

// The largest unit that divides the duration evenly: 90 stays minutes, 120 is 2 hours.
export const splitSnoozeMinutes = (minutes: number) => {
  const unit = [...SNOOZE_UNITS].reverse().find((candidate) => minutes % candidate.minutes === 0) ?? SNOOZE_UNITS[0]
  return { amount: minutes / unit.minutes, unit }
}

export const snoozeUnitLabel = (unit: SnoozeUnit, amount: number) => {
  switch (unit) {
    case 'minutes':
      return plural(amount, { one: 'minute', other: 'minutes' })
    case 'hours':
      return plural(amount, { one: 'hour', other: 'hours' })
    case 'days':
      return plural(amount, { one: 'day', other: 'days' })
  }
}

const durationLabel = (minutes: number) => {
  const { amount, unit } = splitSnoozeMinutes(minutes)
  switch (unit.id) {
    case 'minutes':
      return plural(amount, { one: 'In # minute', other: 'In # minutes' })
    case 'hours':
      return plural(amount, { one: 'In # hour', other: 'In # hours' })
    case 'days':
      return plural(amount, { one: 'In # day', other: 'In # days' })
  }
}

// 2023-01-01 was a Sunday, so day N of that week is WEEKDAYS[N].
const weekdayName = (day: (typeof WEEKDAYS)[number]) =>
  new Intl.DateTimeFormat(formattingLocale(), { weekday: 'long' }).format(new Date(2023, 0, 1 + WEEKDAYS.indexOf(day)))

export const snoozeDayLabel = (day: SnoozeDay) => {
  if (day === 'today') return t`Today`
  if (day === 'tomorrow') return t`Tomorrow`
  return weekdayName(day)
}

const snoozeDaysAhead = (day: SnoozeDay, now: Date) => {
  if (day === 'today') return 0
  if (day === 'tomorrow') return 1
  return (WEEKDAYS.indexOf(day) - now.getDay() + 7) % 7 || 7
}

const isNextWeek = (day: SnoozeDay, daysAhead: number) => daysAhead > 1 && day === 'monday'

// T3 Code's labels follow the real gap in days, so a Monday option on a Sunday reads "Tomorrow".
const atLabel = (day: SnoozeDay, hour: number, daysAhead: number) => {
  if (daysAhead === 0) return hour < 12 ? t`This morning` : hour < 17 ? t`This afternoon` : t`This evening`
  if (daysAhead === 1) return t`Tomorrow`
  if (isNextWeek(day, daysAhead)) return t`Next week`
  const weekday = snoozeDayLabel(day)
  return daysAhead === 7 ? t`Next ${weekday}` : weekday
}

const dayAndTime = (date: Date) => `${formatDate(date, { weekday: 'short' })} ${formatClock(date)}`

export const snoozePresetId = (preset: SnoozePreset) =>
  preset.kind === 'after' ? `after:${preset.minutes}` : `at:${preset.day}:${preset.time}`

// Null for a Today option whose time has passed.
export const resolveSnoozePreset = (preset: SnoozePreset, now: Date): SnoozeChoice | null => {
  if (preset.kind === 'after') {
    const wake = new Date(now.getTime() + preset.minutes * MINUTE_MS)
    const when = isSameDay(wake, now) ? formatClock(wake) : dayAndTime(wake)
    return { id: snoozePresetId(preset), preset, label: durationLabel(preset.minutes), when, until: wake.getTime() }
  }
  const [hour = 0, minute = 0] = preset.time.split(':').map(Number)
  const daysAhead = snoozeDaysAhead(preset.day, now)
  // Calendar days, not 24-hour steps, so a daylight saving change does not move the wake to another day.
  const wake = new Date(now)
  wake.setDate(wake.getDate() + daysAhead)
  wake.setHours(hour, minute, 0, 0)
  if (wake.getTime() <= now.getTime()) return null
  const label = atLabel(preset.day, hour, daysAhead)
  const when = isNextWeek(preset.day, daysAhead) ? dayAndTime(wake) : formatClock(wake)
  return { id: snoozePresetId(preset), preset, label, when, until: wake.getTime() }
}

// The snooze menu: soonest first, one entry per wake minute.
export const snoozeChoices = (presets: ReadonlyArray<SnoozePreset>, now: Date) => {
  const wakeMinute = (choice: SnoozeChoice) => Math.floor(choice.until / MINUTE_MS)
  const seen = new Set<number>()
  return presets
    .map((preset) => resolveSnoozePreset(preset, now))
    .filter((choice): choice is SnoozeChoice => choice !== null)
    .sort((a, b) => wakeMinute(a) - wakeMinute(b))
    .filter((choice) => {
      if (seen.has(wakeMinute(choice))) return false
      seen.add(wakeMinute(choice))
      return true
    })
}

// A duration counts from the pick; a set time keeps the time the menu showed.
export const snoozeChoiceUntil = (choice: SnoozeChoice) =>
  choice.preset.kind === 'after' ? Date.now() + choice.preset.minutes * MINUTE_MS : choice.until

// A pin only means something in the active list, so parking a thread takes its pin away.
export const setThreadPinned = (id: string, pinned: boolean) => {
  if (isRemoteThread(id)) return refuseOnRemote()
  useWorkspace
    .getState()
    .placeThread(id, pinned ? { pinnedAt: Date.now(), settledAt: null, snoozedUntil: null } : { pinnedAt: null })
}

export const settleThread = (id: string, settled: boolean) => {
  if (isRemoteThread(id)) return remoteSettle(id, settled)
  useWorkspace.getState().placeThread(id, settled ? { settledAt: Date.now(), pinnedAt: null } : { settledAt: null })
}

export const snoozeThread = (id: string, until: number | null) => {
  if (isRemoteThread(id)) return remoteSnooze(id, until)
  useWorkspace
    .getState()
    .placeThread(id, until === null ? { snoozedUntil: null } : { snoozedUntil: until, pinnedAt: null })
}

// The mark shows at once; a remote environment's next update carries its own answer.
export const setThreadUnread = (id: string, unread: boolean) => {
  if (useWorkspace.getState().threads.find((thread) => thread.id === id)?.unread === unread) return
  useWorkspace.getState().placeThread(id, { unread })
  if (isRemoteThread(id)) remoteMarkUnread(id, unread)
}

export const setThreadArchived = (id: string, archived: boolean) => {
  if (isRemoteThread(id)) return refuseOnRemote()
  useWorkspace.getState().placeThread(id, archived ? { archivedAt: Date.now(), pinnedAt: null } : { archivedAt: null })
  if (archived) offerWorktreeCleanup(id)
}

export const runningSubagents = (thread: Pick<Thread, 'subThreads'>) =>
  thread.subThreads.filter((sub) => sub.kind === 'subagent' && sub.status === 'running').length

export const subagentsRunningLabel = (count: number) =>
  plural(count, { one: '# subagent running', other: '# subagents running' })

export const helpersRunningLabel = (subagents: number, subThreads: number) => {
  const threads = plural(subThreads, { one: '# sub-thread running', other: '# sub-threads running' })
  if (subThreads === 0) return subagentsRunningLabel(subagents)
  if (subagents === 0) return threads
  const agents = subagentsRunningLabel(subagents)
  return t`${agents}, ${threads}`
}

export const projectInitials = (name: string) => {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.length >= 2) return `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}`.toUpperCase()
  const word = words[0] ?? name
  return `${word.slice(0, 1).toUpperCase()}${word.slice(1, 2).toLowerCase()}`
}

export const cleanInitials = (text: string) =>
  Array.from(text.replace(/[^\p{L}\p{N}]/gu, ''))
    .slice(0, PROJECT_INITIALS_MAX)
    .join('')

export const projectShortName = (project: Pick<Project, 'name' | 'initials'>) =>
  // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- empty initials fall back too
  project.initials ? project.initials : projectInitials(project.name)

const hashedColor = (id: string): ProjectColor => {
  let hash = 0
  for (const char of id) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
  return PROJECT_COLORS[hash % PROJECT_COLORS.length] ?? PROJECT_COLORS[0]
}

export const projectColor = (project: Pick<Project, 'id' | 'color'>): ProjectColor =>
  PROJECT_COLORS.find((color) => color.id === project.color) ?? hashedColor(project.id)

// 55% over the surface; text stays at 5.3:1 or more on every theme's surfaces (spec `desktop/0017`).
export const projectTileStyle = (color: ProjectColor) => {
  const tint = (hex: string) => `color-mix(in srgb, ${hex} 55%, transparent)`
  return {
    backgroundColor: `light-dark(${tint(color.light)}, ${tint(color.dark)})`,
    color: `light-dark(color-mix(in srgb, ${color.light} 40%, black), #ffffff)`
  }
}

const colorUses = (projects: Array<Project>) => {
  const uses = new Map<ProjectColorId, number>(PROJECT_COLORS.map((color) => [color.id, 0]))
  for (const project of projects) {
    if (project.color) uses.set(project.color, (uses.get(project.color) ?? 0) + 1)
  }
  return uses
}

const leastUsedColors = (uses: Map<ProjectColorId, number>) => {
  const fewest = Math.min(...uses.values())
  return PROJECT_COLORS.filter((color) => uses.get(color.id) === fewest)
}

const hueDistance = (a: ProjectColor, b: ProjectColor) => {
  const steps = Math.abs(PROJECT_COLORS.indexOf(a) - PROJECT_COLORS.indexOf(b))
  return Math.min(steps, PROJECT_COLORS.length - steps)
}

const newProjectColor = (): ProjectColorId => {
  const uses = colorUses(useWorkspace.getState().projects)
  const used = PROJECT_COLORS.filter((color) => (uses.get(color.id) ?? 0) > 0)
  const spread = (color: ProjectColor) =>
    Math.min(PROJECT_COLORS.length, ...used.map((other) => hueDistance(color, other)))
  const choices = leastUsedColors(uses)
  const widest = Math.max(...choices.map(spread))
  const farthest = choices.filter((color) => spread(color) === widest)
  return (farthest[Math.floor(Math.random() * farthest.length)] ?? PROJECT_COLORS[0]).id
}

// Steps of 5 through the 12 hue-ordered colours jump about 150°, so a taken colour gives way to a distant one.
const COLOR_STEP = 5

// Projects saved before colours get one on load: the hashed colour, or the first least used one after it.
export const assignMissingColors = (projects: Array<Project>) => {
  const uses = colorUses(projects)
  return projects.map((project) => {
    if (project.color) return project
    const choices = leastUsedColors(uses)
    const start = PROJECT_COLORS.indexOf(hashedColor(project.id))
    const ordered = PROJECT_COLORS.map(
      (_, step) => PROJECT_COLORS[(start + step * COLOR_STEP) % PROJECT_COLORS.length] ?? PROJECT_COLORS[0]
    )
    const color = ordered.find((candidate) => choices.includes(candidate)) ?? hashedColor(project.id)
    uses.set(color.id, (uses.get(color.id) ?? 0) + 1)
    return { ...project, color: color.id }
  })
}

// Archived projects stay out of every picker until restored in Settings → Projects.
export const localProjects = (projects: Array<Project>) =>
  projects.filter((project) => project.environmentId === undefined)

export const paletteProjects = (projects: Array<Project>) =>
  projects
    .filter((project) => project.archived !== true)
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) || (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.name.localeCompare(b.name)
    )

export const findProject = (projects: Array<Project>, choice: ProjectChoice | null) =>
  choice === null || choice === NO_PROJECT ? null : (projects.find((project) => project.id === choice) ?? null)

export const useActiveProject = () =>
  useWorkspace((state) => {
    const id = projectIdOfKey(state, state.activeProjectKey)
    return state.projects.find((project) => project.id === id && project.environmentId === undefined) ?? null
  })

// The folder of the project in front: a worktree's own folder when a worktree thread put it there.
export const useActiveProjectRoot = () =>
  useWorkspace(
    (state) =>
      worktreeOfKey(state.threads, state.activeProjectKey)?.worktree?.path ??
      state.projects.find((project) => project.id === state.activeProjectKey && project.environmentId === undefined)
        ?.path ??
      null
  )

const projectLocation = (project: Project): ActiveLocation => ({
  key: project.id,
  root: project.path,
  name: project.name,
  project,
  ...(project.environmentId !== undefined && { environmentId: project.environmentId })
})

const worktreeLocation = (project: Project, path: string, branch: string): ActiveLocation => ({
  key: path,
  root: path,
  name: project.name,
  project,
  branch
})

export const useActiveLocation = (): ActiveLocation | null => {
  const { t } = useLingui()
  const key = useWorkspace((state) => state.activeProjectKey)
  const project = useWorkspace((state) => state.projects.find((item) => item.id === key) ?? null)
  const worktreeBranch = useWorkspace((state) => worktreeOfKey(state.threads, key)?.worktree?.branch ?? null)
  const worktreeProject = useWorkspace((state) =>
    findProject(state.projects, worktreeOfKey(state.threads, key)?.projectId ?? null)
  )
  return useMemo(() => {
    if (project) return projectLocation(project)
    if (key !== null && worktreeProject && worktreeBranch !== null) {
      return worktreeLocation(worktreeProject, key, worktreeBranch)
    }
    return key === null ? null : { key, root: key, name: t`No project`, project: null }
  }, [key, project, worktreeProject, worktreeBranch, t])
}

export const useThreadLocation = (threadId: string): ActiveLocation | null => {
  const { t } = useLingui()
  const projectId = useWorkspace((state) => state.threads.find((item) => item.id === threadId)?.projectId ?? null)
  const scratchPath = useWorkspace((state) => state.threads.find((item) => item.id === threadId)?.scratchPath ?? null)
  const worktreePath = useWorkspace(
    (state) => state.threads.find((item) => item.id === threadId)?.worktree?.path ?? null
  )
  const worktreeBranch = useWorkspace(
    (state) => state.threads.find((item) => item.id === threadId)?.worktree?.branch ?? null
  )
  const project = useWorkspace((state) => findProject(state.projects, projectId))
  return useMemo(() => {
    // The thread card's Reveal in Finder and Copy path act on this Mac's disk.
    if (project?.environmentId !== undefined) return null
    if (project && worktreePath !== null && worktreeBranch !== null) {
      return worktreeLocation(project, worktreePath, worktreeBranch)
    }
    if (project) return projectLocation(project)
    return projectId === null && scratchPath !== null
      ? { key: scratchPath, root: scratchPath, name: t`No project`, project: null }
      : null
  }, [project, projectId, scratchPath, worktreePath, worktreeBranch, t])
}

export const useScratchLocation = () =>
  useWorkspace((state) => {
    const viewing = state.threads.find((thread) => thread.id === state.viewingThreadId)
    if (viewing?.projectId === null && viewing.scratchPath) return viewing.scratchPath
    const latest = state.threads
      .filter((thread) => thread.projectId === null && thread.scratchPath !== null)
      .reduce<Thread | null>((best, thread) => (best && listOrderAt(best) >= listOrderAt(thread) ? best : thread), null)
    return latest?.scratchPath ?? null
  })

// Where a new thread starts when nothing was picked (Settings → Threads → Project); null is no project.
export const useDefaultThreadProject = () => {
  const activeProject = useActiveProject()
  const setting = useSettings((state) => state.newThreadProject)
  const fixed = useWorkspace(
    (state) => state.projects.find((project) => project.id === setting && project.archived !== true) ?? null
  )
  if (setting === NEW_THREAD_PROJECT.none) return null
  return fixed ?? activeProject
}

export const useDraftProject = () => {
  const defaultProject = useDefaultThreadProject()
  const choice = useWorkspace((state) => state.draftProject ?? state.projectFilter)
  const chosen = useWorkspace((state) => findProject(state.projects, choice))
  return choice === null ? defaultProject : chosen
}

const saveProjectImage = async (projectId: ProjectId, dataUrl: string) => {
  const path = await ipc.saveProjectIcon(projectId, dataUrl)
  useProjectIcons.getState().remember(path, dataUrl)
  return path
}

const iconReads = new Set<string>()

const readProjectImage = async (projectId: ProjectId, path: string) => {
  if (iconReads.has(path)) return
  iconReads.add(path)
  try {
    const dataUrl = await ipc.readProjectIcon(projectId)
    if (dataUrl) useProjectIcons.getState().remember(path, dataUrl)
  } catch (error) {
    console.error('Could not read the project image', error)
  }
}

export const useProjectImageUrl = (project: Project | null) => {
  const image = project?.image ?? null
  const cached = useProjectIcons((state) => (image === null ? null : (state.dataUrls[image] ?? null)))

  const projectId = project?.id ?? null
  useEffect(() => {
    if (projectId !== null && image !== null && cached === null && !image.startsWith('data:')) {
      void readProjectImage(projectId, image)
    }
  }, [projectId, image, cached])

  return image?.startsWith('data:') ? image : cached
}

const iconLookups = new Set<string>()

const loadProjectIcon = async (project: Project) => {
  if (iconLookups.has(project.id)) return
  iconLookups.add(project.id)
  try {
    const found = await ipc.projectIcon(project.path)
    const current = useWorkspace.getState().projects.find((item) => item.id === project.id)
    if (!current) return
    // An image the user picked while the lookup ran wins over the found one.
    const image = found && current.image === null ? await saveProjectImage(project.id, found.dataUrl) : undefined
    useWorkspace.getState().updateProject(project.id, { ...(image ? { image } : {}), imageCheckedAt: Date.now() })
  } catch (error) {
    console.error('Could not look up the project icon', error)
  } finally {
    iconLookups.delete(project.id)
  }
}

export const detectProjectIcon = async (project: Project) => {
  try {
    const found = await ipc.projectIcon(project.path)
    if (!found) {
      toast(t`No icon found in ${project.name}`)
      return
    }
    const image = await saveProjectImage(project.id, found.dataUrl)
    useWorkspace.getState().updateProject(project.id, { image, icon: null, imageCheckedAt: Date.now() })
    toast(t`Using ${found.path}`)
  } catch (error) {
    toast.error(String(error))
  }
}

export const lookUpMissingProjectIcons = () => {
  for (const project of useWorkspace.getState().projects) {
    if (project.image === null && project.imageCheckedAt === null && project.environmentId === undefined) {
      void loadProjectIcon(project)
    }
  }
}

export const addProjectAt = (path: string) => {
  const { project, isNew } = useWorkspace.getState().addProject(path, newProjectColor())
  if (isNew) void loadProjectIcon(project)
  if (!project.archived) return project
  useWorkspace.getState().updateProject(project.id, { archived: false })
  return { ...project, archived: false }
}

export const pickLocalProjectFolder = async () => {
  const selected = await open({ directory: true, multiple: false, title: t`Add project folder` })
  return typeof selected === 'string' ? addProjectAt(selected) : null
}

// With another environment the user first says which machine the folder is on.
export const pickProjectFolder = (): Promise<Project | null> =>
  useEnvironments.getState().environments.length === 0 ? pickLocalProjectFolder() : useAddProject.getState().ask()

export const setProjectArchived = (project: Project, archived: boolean) => {
  const workspace = useWorkspace.getState()
  workspace.updateProject(project.id, { archived })
  if (!archived) return
  if (workspace.projectFilter === project.id) workspace.setProjectFilter(null)
  if (workspace.draftProject === project.id) workspace.setDraftProject(null)
}

export const chooseProjectIcon = (project: Project, icon: ProjectIconId) =>
  useWorkspace.getState().updateProject(project.id, { icon })

export const removeProject = (project: Project) => {
  useWorkspace.getState().removeProject(project.id)
  ipc
    .removeProjectIcon(project.id)
    .catch((error: unknown) => console.error('Could not remove the project image', error))
}

export const changeProjectImage = async (project: Project) => {
  const selected = await open({
    multiple: false,
    title: t`Image for ${project.name}`,
    defaultPath: project.path,
    filters: [{ name: t`Images`, extensions: ['svg', 'png', 'ico', 'jpg', 'jpeg', 'webp'] }]
  })
  if (typeof selected !== 'string') return
  try {
    const image = await saveProjectImage(project.id, await ipc.imageDataUrl(selected))
    useWorkspace.getState().updateProject(project.id, { image, icon: null })
  } catch (error) {
    toast.error(String(error))
  }
}

// Marked as checked so the startup lookup does not bring the image back.
export const removeProjectImage = async (project: Project) => {
  useWorkspace.getState().updateProject(project.id, { image: null, icon: null, imageCheckedAt: Date.now() })
  try {
    await ipc.removeProjectIcon(project.id)
  } catch (error) {
    console.error('Could not remove the project image', error)
  }
}

export const projectRootOf = (path: string) =>
  useWorkspace
    .getState()
    .projects.filter((project) => path.startsWith(`${project.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0]?.path ?? null
