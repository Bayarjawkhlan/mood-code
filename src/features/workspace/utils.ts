import { useParams } from '@tanstack/react-router'
import { open } from '@tauri-apps/plugin-dialog'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'

import { ipc } from '@/lib/ipc'

import { AVATAR_HUES, NO_PROJECT } from './constants'
import { useWorkspace } from './store'
import type { Project, ProjectChoice, Session, SessionBucket } from './types'

export const sessionBucket = (session: Session, now: number): SessionBucket => {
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

export const projectInitials = (name: string) => {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.length >= 2) return `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}`.toUpperCase()
  const word = words[0] ?? name
  return `${word.slice(0, 1).toUpperCase()}${word.slice(1, 2).toLowerCase()}`
}

export const avatarHue = (name: string) => {
  let hash = 0
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
  return AVATAR_HUES[hash % AVATAR_HUES.length] ?? AVATAR_HUES[0]
}

export const paletteProjects = (projects: Array<Project>) =>
  [...projects].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.name.localeCompare(b.name)
  )

export const findProject = (projects: Array<Project>, choice: ProjectChoice | null) =>
  choice === null || choice === NO_PROJECT ? null : (projects.find((project) => project.id === choice) ?? null)

export const useActiveSessionId = () => {
  const params = useParams({ strict: false })
  const lastSessionId = useWorkspace((state) => state.lastSessionId)
  return params.sessionId ?? lastSessionId
}

export const useActiveProject = () => {
  const sessionId = useActiveSessionId()
  return useWorkspace((state) => {
    const projectId = state.sessions.find((session) => session.id === sessionId)?.projectId ?? null
    return state.projects.find((project) => project.id === projectId) ?? null
  })
}

const iconLookups = new Set<string>()

const loadProjectIcon = async (project: Project) => {
  if (iconLookups.has(project.id)) return
  iconLookups.add(project.id)
  try {
    const image = await ipc.projectIcon(project.path)
    const current = useWorkspace.getState().projects.find((item) => item.id === project.id)
    if (!current) return
    // An image the user picked while the lookup ran wins over the found one.
    const patch = image && current.image === null ? { image } : {}
    useWorkspace.getState().updateProject(project.id, { ...patch, imageCheckedAt: Date.now() })
  } catch (error) {
    console.error('Could not look up the project icon', error)
  } finally {
    iconLookups.delete(project.id)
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
  const workspace = useWorkspace.getState()
  const { project, isNew } = workspace.addProject(selected)
  workspace.setDraftProject(project.id)
  if (isNew) void loadProjectIcon(project)
  return project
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
    useWorkspace.getState().updateProject(project.id, { image: await ipc.imageDataUrl(selected) })
  } catch (error) {
    toast.error(String(error))
  }
}

export const resetProjectImage = async (project: Project) => {
  useWorkspace.getState().updateProject(project.id, { image: null })
  await loadProjectIcon(project)
}

export const revealProject = (project: Project) => {
  revealItemInDir(project.path).catch((error: unknown) => toast.error(`Could not reveal the folder: ${String(error)}`))
}
