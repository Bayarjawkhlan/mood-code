import { XIcon } from 'lucide-react'

import { NeedsApprovalBadge } from '@/features/sessions/components/needs-approval-badge'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { cn } from '@/lib/utils'

type SplitHeaderProps = { sessionId: string; isFocused: boolean; showFocus: boolean; onClose: () => void }

export const SplitHeader = ({ sessionId, isFocused, showFocus, onClose }: SplitHeaderProps) => {
  const title = useWorkspace((state) => state.sessions.find((session) => session.id === sessionId)?.title ?? null)
  const project = useWorkspace((state) => {
    const projectId = state.sessions.find((session) => session.id === sessionId)?.projectId ?? null
    return state.projects.find((candidate) => candidate.id === projectId) ?? null
  })

  return (
    <div
      className={cn(
        'flex h-7 shrink-0 items-center gap-1.5 border-b pr-1 pl-2.5 text-xs text-muted-foreground',
        isFocused && 'text-foreground',
        isFocused && showFocus && 'ring-1 ring-ring ring-inset'
      )}
    >
      <ProjectAvatar project={project} size="xs" />
      <span title={title ?? undefined} className="min-w-0 flex-1 truncate">
        {title ?? 'Session not found'}
      </span>
      <NeedsApprovalBadge sessionId={sessionId} />
      <button
        type="button"
        data-split-close
        aria-label="Close split"
        title="Close split"
        onClick={onClose}
        className="icon-action"
      >
        <XIcon />
      </button>
    </div>
  )
}
