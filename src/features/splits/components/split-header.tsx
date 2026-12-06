import { ClockIcon, XIcon } from 'lucide-react'

import { useSchedules } from '@/features/schedules/store'
import { NeedsApprovalBadge } from '@/features/sessions/components/needs-approval-badge'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { cn } from '@/lib/utils'

import type { SplitPage } from '../types'

type SplitHeaderProps = {
  sessionId: string
  page: SplitPage | undefined
  isFocused: boolean
  showFocus: boolean
  onClose: () => void
}

export const SplitHeader = ({ sessionId, page, isFocused, showFocus, onClose }: SplitHeaderProps) => {
  const sessionTitle = useWorkspace(
    (state) => state.sessions.find((session) => session.id === sessionId)?.title ?? null
  )
  const scheduleName = useSchedules((state) =>
    page?.kind === 'schedule'
      ? (state.schedules.find((schedule) => schedule.id === page.scheduleId)?.name ?? 'Schedule not found')
      : null
  )
  const project = useWorkspace((state) => {
    const projectId = state.sessions.find((session) => session.id === sessionId)?.projectId ?? null
    return state.projects.find((candidate) => candidate.id === projectId) ?? null
  })

  const title = page ? (page.kind === 'schedules' ? 'Schedules' : scheduleName) : sessionTitle
  return (
    <div
      className={cn(
        'flex h-7 shrink-0 items-center gap-1.5 border-b pr-1 pl-2.5 text-xs text-muted-foreground',
        isFocused && 'text-foreground',
        isFocused && showFocus && 'ring-1 ring-ring ring-inset'
      )}
    >
      {page ? <ClockIcon aria-hidden className="size-3.5 shrink-0" /> : <ProjectAvatar project={project} size="xs" />}
      <span title={title ?? undefined} className="min-w-0 flex-1 truncate">
        {title ?? 'Session not found'}
      </span>
      <NeedsApprovalBadge sessionId={sessionId} />
      <IconTooltip label="Close split">
        <button
          type="button"
          data-split-close
          aria-label="Close split"
          onClick={onClose}
          className="icon-action"
        >
          <XIcon />
        </button>
      </IconTooltip>
    </div>
  )
}
