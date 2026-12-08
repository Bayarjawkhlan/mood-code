import { Trans } from '@lingui/react/macro'
import { cn } from '@/lib/utils'
import { MessageCircleQuestionMarkIcon, ShieldQuestionIcon } from 'lucide-react'
import { useNeedsApproval, useNeedsInput } from '../store'

type NeedsApprovalBadgeProps = { threadId: string; className?: string }

export const NeedsApprovalBadge = ({ threadId, className }: NeedsApprovalBadgeProps) => {
  const needsApproval = useNeedsApproval(threadId)
  const needsInput = useNeedsInput(threadId)

  if (!needsApproval && !needsInput) return null

  return (
    <span
      role='status'
      className={cn('inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-foreground', className)}
    >
      {needsInput ? (
        <>
          <MessageCircleQuestionMarkIcon className='size-3' />
          <Trans>Needs input</Trans>
        </>
      ) : (
        <>
          <ShieldQuestionIcon className='size-3' />
          <Trans>Needs approval</Trans>
        </>
      )}
    </span>
  )
}
