import { Link, useNavigate } from '@tanstack/react-router'
import {
  BotIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  GitForkIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  MoreHorizontalIcon
} from 'lucide-react'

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
import type { Session } from '@/features/workspace/types'

import { SubSessionStatusBadge } from './sub-session-status'

type SessionHeaderProps = {
  session: Session
  subSessionId?: string
  onFork?: () => void
}

export const SessionHeader = ({ session, subSessionId, onFork }: SessionHeaderProps) => {
  const navigate = useNavigate()

  const current = session.subSessions.find((sub) => sub.id === subSessionId)
  const count = session.subSessions.length
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 px-3">
      {current ? (
        <Button variant="ghost" size="xs" asChild className="text-muted-foreground">
          <Link to="/sessions/$sessionId" params={{ sessionId: session.id }}>
            <ChevronLeftIcon />
            Main chat
          </Link>
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="xs" disabled={count === 0} className="min-w-0 text-muted-foreground">
            <span className="truncate">
              {current ? current.title : count === 0 ? 'No sub-sessions' : `Sub-sessions · ${count}`}
            </span>
            {count > 0 ? <ChevronDownIcon /> : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          <DropdownMenuItem
            onSelect={() => void navigate({ to: '/sessions/$sessionId', params: { sessionId: session.id } })}
          >
            <MessageSquareIcon />
            <span className="truncate">Main chat</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Sub-sessions</DropdownMenuLabel>
            {session.subSessions.map((sub) => {
              const Icon = sub.kind === 'side' ? MessageCircleQuestionIcon : BotIcon
              return (
                <DropdownMenuItem
                  key={sub.id}
                  onSelect={() =>
                    void navigate({
                      to: '/sessions/$sessionId/$subSessionId',
                      params: { sessionId: session.id, subSessionId: sub.id }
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
      <div className="flex-1" />
      {onFork ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="Session actions" className="text-muted-foreground">
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem onSelect={onFork}>
              <GitForkIcon />
              Fork session
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}
