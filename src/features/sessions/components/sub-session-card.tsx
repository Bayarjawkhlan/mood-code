import { Link } from '@tanstack/react-router'
import { BotIcon, ChevronRightIcon, MessageCircleQuestionIcon } from 'lucide-react'

import type { SubSession } from '@/features/workspace/types'

import { SubSessionStatusBadge } from './sub-session-status'

type SubSessionCardProps = { sessionId: string; subSession: SubSession }

export const SubSessionCard = ({ sessionId, subSession }: SubSessionCardProps) => {
  const Icon = subSession.kind === 'side' ? MessageCircleQuestionIcon : BotIcon
  return (
    <Link
      to="/sessions/$sessionId/$subSessionId"
      params={{ sessionId, subSessionId: subSession.id }}
      className="group/card flex items-start gap-2.5 rounded-lg border bg-card/60 px-3 py-2 text-sm hover:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">
            {subSession.kind === 'side' ? 'Side question' : subSession.title}
          </span>
          <SubSessionStatusBadge status={subSession.status} />
        </div>
        {subSession.description ? (
          <p className="line-clamp-2 text-xs text-muted-foreground">{subSession.description}</p>
        ) : null}
      </div>
      <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground opacity-0 group-hover/card:opacity-100" />
    </Link>
  )
}
