import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { toast } from 'sonner'

import { deleteSession } from '@/features/sessions/utils'
import { useSettings } from '@/features/settings/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice, Session } from '@/features/workspace/types'
import { formatDateTime, lastActivityAt, relativeTime } from '@/features/workspace/utils'

import { ALL_PROJECTS_VALUE, NO_PROJECT_VALUE } from './constants'

export const projectItemValue = (project: Project) => `${project.name} ${project.path} ${project.id}`

export const filterItemValue = (filter: ProjectChoice | null, project: Project | null) => {
  if (filter === null) return ALL_PROJECTS_VALUE
  if (filter === NO_PROJECT) return NO_PROJECT_VALUE
  return project ? projectItemValue(project) : ALL_PROJECTS_VALUE
}

const turnLabel = (session: Session) => {
  if (session.turnStartedAt !== null) return 'running'
  switch (session.lastTurnStatus) {
    case null:
    case 'done':
      return null
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped'
  }
}

export const sessionRowLabel = (session: Session, projectName: string, now: number) => {
  const age = relativeTime(lastActivityAt(session), now)
  const activity = session.turnStartedAt !== null ? null : age === 'now' ? 'just now' : `${age} ago`
  return [session.title, projectName, session.unread ? 'unread' : null, turnLabel(session), activity]
    .filter((part) => part !== null)
    .join(', ')
}

// Formatting a date for every row on every render is wasted work; the tooltip is filled in on hover instead.
export const showDateTitle = (timestamp: number) => (event: React.PointerEvent<HTMLElement>) => {
  event.currentTarget.title = formatDateTime(timestamp)
}

export const useStartDraft = () => {
  const navigate = useNavigate()
  return useCallback(
    (choice: ProjectChoice) => {
      const workspace = useWorkspace.getState()
      workspace.setDraftProject(choice)
      workspace.setDraftOpen(true)
      if (choice !== NO_PROJECT) workspace.setActiveProjectKey(choice)
      workspace.setPaletteOpen(false)
      void navigate({ to: '/' })
    },
    [navigate]
  )
}

export const copyToClipboard = (text: string, label: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    (error: unknown) => toast.error(`Could not copy: ${String(error)}`)
  )

export const requestDeleteSession = (sessionId: string, openConfirm: () => void) => {
  if (useSettings.getState().confirmDeleteSession) openConfirm()
  else deleteSession(sessionId)
}
