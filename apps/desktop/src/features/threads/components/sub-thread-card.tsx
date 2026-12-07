import { Trans } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { BotIcon, ChevronRightIcon, MessageCircleQuestionIcon } from 'lucide-react'

import type { SubThread } from '@/features/workspace/types'

import { SubThreadStatusBadge } from './sub-thread-status'

type SubThreadCardProps = { threadId: string; subThread: SubThread }

export const SubThreadCard = ({ threadId, subThread }: SubThreadCardProps) => {
  const Icon = subThread.kind === 'side' ? MessageCircleQuestionIcon : BotIcon
  return (
    <Link
      to="/threads/$threadId/$subThreadId"
      params={{ threadId, subThreadId: subThread.id }}
      className="group/card flex items-start gap-2.5 rounded-lg border bg-card/60 px-3 py-2 text-sm hover:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">
            {subThread.kind === 'side' ? <Trans>Side question</Trans> : subThread.title}
          </span>
          <SubThreadStatusBadge status={subThread.status} />
        </div>
        {subThread.description ? (
          <p className="line-clamp-2 text-xs text-muted-foreground">{subThread.description}</p>
        ) : null}
      </div>
      <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground opacity-0 group-hover/card:opacity-100" />
    </Link>
  )
}
