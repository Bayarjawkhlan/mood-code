import { ShieldQuestionIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

import { useNeedsApproval } from '../store'

type NeedsApprovalBadgeProps = { sessionId: string; className?: string }

export const NeedsApprovalBadge = ({ sessionId, className }: NeedsApprovalBadgeProps) => {
  const needsApproval = useNeedsApproval(sessionId)

  if (!needsApproval) return null

  return (
    <span
      role="status"
      className={cn('inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-foreground', className)}
    >
      <ShieldQuestionIcon className="size-3" />
      Needs approval
    </span>
  )
}
