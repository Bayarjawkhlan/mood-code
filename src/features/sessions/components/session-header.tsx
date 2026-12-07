import { Link, useNavigate } from '@tanstack/react-router'
import { BotIcon, ChevronDownIcon, ChevronLeftIcon, MessageCircleQuestionIcon, MessageSquareIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useSplits } from '@/features/splits/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { SubSession } from '@/features/workspace/types'
import { runningSubagents, useSessionLocation } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { SessionActionsMenu } from './session-actions-menu'
import { SubSessionStatusBadge } from './sub-session-status'

type SessionHeaderProps = {
  sessionId: string
  subSessions: Array<SubSession>
  subSessionId?: string
  // Splits can show sessions of different projects, so each one names its own.
  showTitle?: boolean
  className?: string
  onFork?: () => void
}

export const SessionHeader = ({
  sessionId,
  subSessions,
  subSessionId,
  showTitle = false,
  className,
  onFork
}: SessionHeaderProps) => {
  const navigate = useNavigate()

  const location = useSessionLocation(sessionId)
  const title = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId)?.title ?? '')
  const isFocused = useSplits((state) => state.splits[state.focused]?.sessionId === sessionId)

  const current = subSessions.find((sub) => sub.id === subSessionId)
  const count = subSessions.length
  const running = runningSubagents({ subSessions })
  const showsSubSessions = current !== undefined || count > 0 || !showTitle
  return (
    <div className={cn('flex h-9 shrink-0 items-center gap-1 px-3', className)}>
      {showTitle ? (
        <span className="mr-1 flex min-w-0 flex-1 items-center gap-1.5 text-[0.875rem]">
          <ProjectAvatar project={location?.project ?? null} size="sm" />
          <span className="max-w-32 shrink-0 truncate text-muted-foreground">{location?.name ?? 'No project'}</span>
          <span className="text-muted-foreground/60">/</span>
          {current ? (
            <>
              <Link
                to="/sessions/$sessionId"
                params={{ sessionId }}
                className="max-w-40 shrink-0 truncate text-muted-foreground hover:text-foreground"
              >
                {title}
              </Link>
              <span className="text-muted-foreground/60">/</span>
            </>
          ) : null}
          <span className={cn('truncate font-medium', isFocused ? 'text-foreground' : 'text-muted-foreground')}>
            {current ? (current.kind === 'side' ? 'Side question' : current.title) : title}
          </span>
        </span>
      ) : null}
      {current && !showTitle ? (
        <Button variant="ghost" size="xs" asChild className="text-muted-foreground">
          <Link to="/sessions/$sessionId" params={{ sessionId }} className="text-[0.8125rem]">
            <ChevronLeftIcon />
            Main chat
          </Link>
        </Button>
      ) : null}
      {showsSubSessions ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              disabled={count === 0}
              className="min-w-0 shrink text-[0.8125rem] text-muted-foreground"
            >
              <span className="truncate">
                {count === 0 ? 'No sub-sessions' : `Sub-sessions · ${count}`}
                {running > 0 ? ` · ${running} running` : null}
              </span>
              {count > 0 ? <ChevronDownIcon /> : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-80">
            <DropdownMenuItem onSelect={() => void navigate({ to: '/sessions/$sessionId', params: { sessionId } })}>
              <MessageSquareIcon />
              <span className="truncate">Main chat</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Sub-sessions</DropdownMenuLabel>
              {subSessions.map((sub) => {
                const Icon = sub.kind === 'side' ? MessageCircleQuestionIcon : BotIcon
                return (
                  <DropdownMenuItem
                    key={sub.id}
                    onSelect={() =>
                      void navigate({
                        to: '/sessions/$sessionId/$subSessionId',
                        params: { sessionId, subSessionId: sub.id }
                      })
                    }
                  >
                    <Icon />
                    <span className="min-w-0 flex-1 truncate">{sub.title}</span>
                    <SubSessionStatusBadge status={sub.status} />
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {showTitle ? null : <div className="flex-1" />}
      <SessionActionsMenu sessionId={sessionId} location={location} onFork={onFork} />
    </div>
  )
}
