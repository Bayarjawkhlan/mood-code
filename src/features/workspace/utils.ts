import { useParams } from '@tanstack/react-router'
import { open } from '@tauri-apps/plugin-dialog'
import { useEffect, useMemo } from 'react'
import { toast } from 'sonner'

import type { TimeFormat } from '@/features/settings/types'
import { ipc } from '@/lib/ipc'

import { NO_PROJECT, PROJECT_COLORS, PROJECT_INITIALS_MAX } from './constants'
import { useProjectIcons, useWorkspace } from './store'
import type {
  ActiveLocation,
  Project,
  ProjectChoice,
  ProjectColor,
  ProjectColorId,
  ProjectIconId,
  ProjectId,
  Session,
  SessionBucket,
  SnoozeOption
} from './types'

export const sessionBucket = (session: Session, now: number): SessionBucket => {
  if (session.archivedAt !== null) return 'archived'
  if (session.settledAt !== null) return 'settled'
  if (session.snoozedUntil !== null && session.snoozedUntil > now) return 'snoozed'
  return 'active'
}

export const titleFromPrompt = (prompt: string) => {
  const line = prompt.trim().split('\n')[0] ?? ''
  return line.length > 60 ? `${line.slice(0, 57)}…` : line || 'New session'
}

export const relativeTime = (timestamp: number, now: number) => {
  const minutes = Math.floor((now - timestamp) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

export const activityTime = (timestamp: number, now: number, format: TimeFormat) => {
  if (format === 'relative') return relativeTime(timestamp, now)
  const date = new Date(timestamp)
  return date.toDateString() === new Date(now).toDateString()
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export const formatDuration = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export const formatDateTime = (timestamp: number) =>
  new Date(timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export const lastActivityAt = (session: Session) => session.lastTurnEndedAt ?? session.updatedAt

export const listOrderAt = (session: Session) => session.turnStartedAt ?? lastActivityAt(session)

const HOUR_MS = 60 * 60 * 1000

const nextMorning = (from: Date, days: number) => {
  const date = new Date(from)
  date.setDate(date.getDate() + days)
  date.setHours(9, 0, 0, 0)
  return date.getTime()
}

export const snoozeUntil = (option: SnoozeOption, now: Date) => {
  switch (option) {
    case 'hour':
      return now.getTime() + HOUR_MS
    case 'threeHours':
      return now.getTime() + 3 * HOUR_MS
    case 'tomorrow':
      return nextMorning(now, 1)
    case 'monday':
      return nextMorning(now, (8 - now.getDay()) % 7 || 7)
  }
}

// A pin only means something in the active list, so parking a session takes its pin away.
export const setSessionPinned = (id: string, pinned: boolean) =>
  useWorkspace
    .getState()
    .placeSession(id, pinned ? { pinnedAt: Date.now(), settledAt: null, snoozedUntil: null } : { pinnedAt: null })

export const settleSession = (id: string, settled: boolean) =>
  useWorkspace.getState().placeSession(id, settled ? { settledAt: Date.now(), pinnedAt: null } : { settledAt: null })

export const snoozeSession = (id: string, option: SnoozeOption | null) =>
  useWorkspace
    .getState()
    .placeSession(
      id,
      option === null ? { snoozedUntil: null } : { snoozedUntil: snoozeUntil(option, new Date()), pinnedAt: null }
    )

export const setSessionArchived = (id: string, archived: boolean) =>
  useWorkspace.getState().placeSession(id, archived ? { archivedAt: Date.now(), pinnedAt: null } : { archivedAt: null })

export const runningSubagents = (session: Pick<Session, 'subSessions'>) =>
  session.subSessions.filter((sub) => sub.kind === 'subagent' && sub.status === 'running').length

export const subagentsRunningLabel = (count: number) =>
  `${count} ${count === 1 ? 'subagent' : 'subagents'} running`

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
  project.initials ? project.initials : projectInitials(project.name)

const hashedColor = (id: string): ProjectColor => {
  let hash = 0
  for (const char of id) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
  return PROJECT_COLORS[hash % PROJECT_COLORS.length] ?? PROJECT_COLORS[0]
}

export const projectColor = (project: Pick<Project, 'id' | 'color'>): ProjectColor =>
  PROJECT_COLORS.find((color) => color.id === project.color) ?? hashedColor(project.id)

// 55% over the surface; text stays at 5.3:1 or more on every theme's surfaces (spec `_root/0017`).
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

export const newProjectColor = (): ProjectColorId => {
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
export const paletteProjects = (projects: Array<Project>) =>
  projects
    .filter((project) => project.archived !== true)
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) ||
        a.name.localeCompare(b.name)
    )

export const findProject = (projects: Array<Project>, choice: ProjectChoice | null) =>
  choice === null || choice === NO_PROJECT ? null : (projects.find((project) => project.id === choice) ?? null)

export const useActiveSessionId = () => {
  const params = useParams({ strict: false })
  const lastSessionId = useWorkspace((state) => state.lastSessionId)
  return params.sessionId ?? lastSessionId
}

export const useActiveProject = () =>
  useWorkspace((state) => state.projects.find((project) => project.id === state.activeProjectKey) ?? null)

export const useActiveLocation = (): ActiveLocation | null => {
  const key = useWorkspace((state) => state.activeProjectKey)
  const project = useActiveProject()
  return useMemo(() => {
    if (project) return { key: project.id, root: project.path, name: project.name, project }
    return key === null ? null : { key, root: key, name: 'No project', project: null }
  }, [key, project])
}

export const useSessionLocation = (sessionId: string): ActiveLocation | null => {
  const projectId = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId)?.projectId ?? null)
  const scratchPath = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId)?.scratchPath ?? null)
  const project = useWorkspace((state) => findProject(state.projects, projectId))
  return useMemo(() => {
    if (project) return { key: project.id, root: project.path, name: project.name, project }
    return projectId === null && scratchPath !== null
      ? { key: scratchPath, root: scratchPath, name: 'No project', project: null }
      : null
  }, [project, projectId, scratchPath])
}

export const useScratchLocation = () =>
  useWorkspace((state) => {
    const viewing = state.sessions.find((session) => session.id === state.viewingSessionId)
    if (viewing?.projectId === null && viewing.scratchPath) return viewing.scratchPath
    const latest = state.sessions
      .filter((session) => session.projectId === null && session.scratchPath !== null)
      .reduce<Session | null>(
        (best, session) => (best && listOrderAt(best) >= listOrderAt(session) ? best : session),
        null
      )
    return latest?.scratchPath ?? null
  })

export const useDraftProject = () => {
  const activeProject = useActiveProject()
  const choice = useWorkspace((state) => state.draftProject ?? state.projectFilter)
  const chosen = useWorkspace((state) => findProject(state.projects, choice))
  return choice === null ? activeProject : chosen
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
      toast(`No icon found in ${project.name}`)
      return
    }
    const image = await saveProjectImage(project.id, found.dataUrl)
    useWorkspace.getState().updateProject(project.id, { image, icon: null, imageCheckedAt: Date.now() })
    toast(`Using ${found.path}`)
  } catch (error) {
    toast.error(String(error))
  }
}

export const lookUpMissingProjectIcons = () => {
  for (const project of useWorkspace.getState().projects) {
    if (project.image === null && project.imageCheckedAt === null) void loadProjectIcon(project)
  }
}

export const pickProjectFolder = async () => {
  const selected = await open({ directory: true, multiple: false, title: 'Add project folder' })
  if (typeof selected !== 'string') return null
  const { project, isNew } = useWorkspace.getState().addProject(selected, newProjectColor())
  if (isNew) void loadProjectIcon(project)
  if (project.archived) useWorkspace.getState().updateProject(project.id, { archived: false })
  return project
}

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
    title: `Image for ${project.name}`,
    defaultPath: project.path,
    filters: [{ name: 'Images', extensions: ['svg', 'png', 'ico', 'jpg', 'jpeg', 'webp'] }]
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
